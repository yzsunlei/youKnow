/**
 * 对话服务：单 Agent 会话生命周期 + 五个 `chat:*` 通道的业务实现。
 *
 * 硬约束：
 * - 模型可见历史恒由 SessionEvent 日志派生，业务库只存 session_index 指针 / 指纹 / 事件数。
 * - 取消复用 02 的 CancelGuard（关闭 SDK 进程 + 事务回滚 + UI 复位），不另造取消实现。
 * - resume 只修复最后一个被中断轮次，不发送新输入；崩溃恢复只丢弃物理尾部撕裂行。
 * - 日志与索引不一致时以日志为准并告警，不允许人工补写日志。
 */
import type { HarnessDriver } from '../bridge/harnessDriver.js';
import { CancelGuard } from '../bridge/cancelGuard.js';
import { MANUAL_LOG_WRITE_FORBIDDEN, syncSession, type SyncResult } from '../bridge/sessionLogSync.js';
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import { EVENT_CHANNELS } from '../server/ipc.js';
import type { AgentChunk } from './chunkDispatch.js';
import { createCredentialSeam, type CredentialSeam, type ProviderConfigStore } from './providerConfig.js';
import {
  detectCompactionLock, forkPrefix, readJsonl, replayView, SessionLog,
  type ReplayView, type SessionEvent, type SessionEventType,
} from './sessionEvents.js';

export type SessionStatus = 'running' | 'idle' | 'closed';

export interface SessionHeader {
  sessionId: string;
  groupId: string;
  parentId?: string;
  inheritedEventCount: number;
  status: SessionStatus;
  createdAt: number;
}

export interface KernelEvent {
  type: string;
  text?: string;
  callId?: string;
  name?: string;
  args?: unknown;
  result?: unknown;
}

export interface ChatServiceDeps {
  db: DbLike;
  dshVersion: string;
  profile?: string;
  driver?: HarnessDriver;
  seam?: CredentialSeam;
  providers?: ProviderConfigStore;
  now?: () => number;
  idFactory?: () => string;
  emit?: (event: string, payload: unknown) => void;
  warn?: (message: string) => void;
  logPath?: (sessionId: string) => string;
  /** 04 的上下文包 seam：带引用追问时注入，不在 03 里硬编码检索分支。 */
  contextPackProvider?: (query: string, workspaceId: string) => unknown | Promise<unknown>;
}

interface SessionState {
  header: SessionHeader;
  log: SessionLog;
  streamText: string;
  streamReasoning: string;
  pendingSync: boolean;
}

export interface StartResult { sessionId: string }
export interface GroupView { groupId: string; sessions: SessionHeader[] }
export interface CancelResult { sessionId: string; steps: string[] }

/** 内核持久事实 → 会话事件；delta 只推展示层，回合末才落一条持久事实。 */
const PERSISTENT_EVENT_MAP: Record<string, SessionEventType> = {
  'tool-call': 'tool-call',
  'tool-result': 'tool-result',
  'turn/end': 'turn/end',
  'compaction/start': 'compaction/start',
  'compaction/end': 'compaction/end',
  'compaction-summary': 'compaction-summary',
};

export class ChatService {
  private readonly states = new Map<string, SessionState>();
  private readonly now: () => number;
  private readonly idFactory: () => string;
  private readonly emit: (event: string, payload: unknown) => void;
  private readonly warn: (message: string) => void;
  private readonly seam: CredentialSeam;
  private seq = 0;
  readonly warnings: string[] = [];

  constructor(private readonly deps: ChatServiceDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.idFactory = deps.idFactory ?? (() => {
      this.seq += 1;
      return `s-${String(this.now())}-${this.seq}`;
    });
    this.emit = deps.emit ?? (() => {});
    this.warn = deps.warn ?? ((message) => { this.warnings.push(message); });
    this.seam = deps.seam ?? createCredentialSeam();
  }

  get credentialSeam(): CredentialSeam { return this.seam; }

  private state(sessionId: string): SessionState {
    const state = this.states.get(sessionId);
    if (!state) throw new AppError('SESSION_LOG_MISSING', '会话不存在或日志缺失');
    return state;
  }

  private emitChunk(chunk: AgentChunk): void {
    this.emit(EVENT_CHANNELS[0], chunk);
  }

  private sync(state: SessionState): SyncResult {
    const result = syncSession(this.deps.db, {
      sessionId: state.header.sessionId,
      workspaceId: state.header.groupId,
      dshVersion: this.deps.dshVersion,
      profile: this.deps.profile ?? 'sdk',
      logPath: this.deps.logPath?.(state.header.sessionId) ?? `sessions/${state.header.sessionId}.jsonl`,
      logText: state.log.text(),
      eventCount: state.log.events.length,
      lastSeq: state.log.events[state.log.events.length - 1]?.seq ?? 0,
      syncedAt: this.now(),
    });
    state.pendingSync = false;
    if (!result.ok) this.warn(result.warning ?? '会话日志与索引不一致，已以日志为准重建派生视图');
    this.emit(EVENT_CHANNELS[4], {
      sessionId: state.header.sessionId,
      eventCount: state.log.events.length,
      fingerprint: result.fingerprint,
    });
    return result;
  }

  /** `chat:start`：创建会话、追加 user-message 持久事实、经驱动发送 session/prompt。 */
  async start(raw: unknown): Promise<StartResult> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AppError('INVALID_ARGUMENT', 'chat:start 参数不合法');
    const p = raw as Record<string, unknown>;
    const prompt = typeof p.prompt === 'string' ? p.prompt.trim() : '';
    const groupId = typeof p.workspaceId === 'string' && p.workspaceId ? p.workspaceId : 'default';
    if (!prompt) throw new AppError('INVALID_ARGUMENT', 'prompt 不能为空');
    if (p.apiKey !== undefined || p.key !== undefined) throw new AppError('INVALID_ARGUMENT', '请求不得携带凭据字段');

    const sessionId = this.idFactory();
    const log = new SessionLog(sessionId, this.now);
    log.append('user-message', { text: prompt });
    const header: SessionHeader = {
      sessionId, groupId, inheritedEventCount: 0, status: 'running', createdAt: this.now(),
    };
    const state: SessionState = { header, log, streamText: '', streamReasoning: '', pendingSync: true };
    this.states.set(sessionId, state);

    // 带引用追问：经 04 的上下文包 seam 构造，call/result 作为持久事实入日志（时序 §11.3）。
    const citationQuery = typeof p.citationQuery === 'string' ? p.citationQuery.trim() : '';
    let pack: unknown = null;
    if (citationQuery && this.deps.contextPackProvider) {
      pack = await this.deps.contextPackProvider(citationQuery, groupId);
      if (pack) {
        this.ingestKernelEvent(sessionId, {
          type: 'tool-call', callId: 'search-context', name: 'search-context', args: { query: citationQuery },
        });
        this.ingestKernelEvent(sessionId, { type: 'tool-result', callId: 'search-context', result: pack });
      }
    }

    if (this.deps.driver) {
      const provider = typeof p.provider === 'string' ? p.provider : undefined;
      const descriptor = provider && this.deps.providers?.get(provider)
        ? this.deps.providers.descriptor(provider) : undefined;
      await this.deps.driver.send('session/prompt', {
        prompt, ...(descriptor ? { llm: descriptor } : {}), ...(pack ? { context: pack } : {}),
      });
    }
    return { sessionId };
  }

  /**
   * 接收内核 `session.event`：每个持久事实不过滤写入日志；delta 只走 `agent:chunk` 单通道流式。
   * 展示层状态变化不产生 SessionEvent。
   */
  ingestKernelEvent(sessionId: string, event: KernelEvent): void {
    const state = this.state(sessionId);
    if (!event || typeof event.type !== 'string') throw new AppError('INVALID_ARGUMENT', '内核事件格式不合法');
    const { type } = event;
    const persistent = PERSISTENT_EVENT_MAP[type];
    if (persistent) {
      const payload: Record<string, unknown> = { ...(event.text !== undefined ? { text: event.text } : {}) };
      if (type === 'tool-call' || type === 'tool-result') {
        payload.callId = event.callId ?? '';
        if (type === 'tool-call') { payload.name = event.name ?? 'tool'; payload.args = event.args ?? null; }
        else payload.result = event.result ?? null;
      }
      const written = state.log.append(persistent, payload);
      state.pendingSync = true;
      if (type === 'tool-call') {
        this.emitChunk({ sessionId, type: 'tool-call-delta', callId: event.callId, name: event.name, args: event.args });
      } else if (type === 'tool-result') {
        this.emitChunk({ sessionId, type: 'tool-result', callId: event.callId, result: event.result });
      }
      if (type === 'turn/end') this.finishTurn(state, written);
      return;
    }
    if (type === 'text-delta') {
      const text = typeof event.text === 'string' ? event.text : '';
      state.streamText += text;
      this.emitChunk({ sessionId, type: 'text-delta', text });
    } else if (type === 'reasoning-delta') {
      const text = typeof event.text === 'string' ? event.text : '';
      state.streamReasoning += text;
      this.emitChunk({ sessionId, type: 'reasoning-delta', text });
    }
  }

  /** 回合末把累积文本作为一条持久事实落日志，然后同步交接面。 */
  private finishTurn(state: SessionState, endEvent: SessionEvent): void {
    if (state.streamText) state.log.append('assistant-message', { text: state.streamText, turnEndSeq: endEvent.seq });
    if (state.streamReasoning) state.log.append('reasoning', { text: state.streamReasoning, turnEndSeq: endEvent.seq });
    state.streamText = '';
    state.streamReasoning = '';
    state.header.status = 'idle';
    this.sync(state);
  }

  /** `chat:cancel`：只经 CancelGuard 收敛，不另造取消实现。 */
  async cancel(raw: unknown): Promise<CancelResult> {
    const sessionId = sessionIdOf(raw);
    const state = this.state(sessionId);
    const guard = new CancelGuard({
      closeRuntime: async () => { await this.deps.driver?.close(); },
      rollback: () => {
        // 回滚未提交的业务库事务：丢弃本轮尚未 sync 的交接面写入，不留下半截索引。
        state.pendingSync = false;
        state.streamText = '';
        state.streamReasoning = '';
      },
      resetUi: () => {
        state.header.status = 'closed';
        this.emit(EVENT_CHANNELS[4], { sessionId, eventCount: state.log.events.length, fingerprint: null, reset: true });
      },
      log: (message) => { this.warn(message); },
    });
    const steps = await guard.cancel();
    return { sessionId, steps };
  }

  /** `chat:resume`：修复最后一个被中断轮次，不发送新输入。 */
  async resume(raw: unknown): Promise<{ sessionId: string; repaired: boolean }> {
    const sessionId = sessionIdOf(raw);
    const state = this.state(sessionId);
    const repaired = this.repairInterrupted(state);
    await this.deps.driver?.send('session/resume', { sessionId });
    state.header.status = 'idle';
    return { sessionId, repaired };
  }

  private repairInterrupted(state: SessionState): boolean {
    const events = state.log.events;
    const last = events[events.length - 1];
    const interrupted = last !== undefined && last.type !== 'turn/end';
    const lock = detectCompactionLock(events);
    if (lock.stuck) this.warn(`检测到压缩遗留锁（seq ${lock.atSeq}），未声称压缩完成`);
    if (interrupted) {
      if (state.streamText) state.log.append('assistant-message', { text: state.streamText, partial: true });
      if (state.streamReasoning) state.log.append('reasoning', { text: state.streamReasoning, partial: true });
      state.log.append('turn/end', { recovered: true });
      state.streamText = '';
      state.streamReasoning = '';
      this.sync(state);
    }
    return interrupted;
  }

  /**
   * 崩溃恢复：从 JSONL 重建日志，只丢弃物理尾部被撕裂的那一行，再修复被中断轮次。
   * 不允许人工补写日志（MANUAL_LOG_WRITE_FORBIDDEN）。
   */
  recover(sessionId: string, jsonl: string): { tornTail: boolean; repaired: boolean; eventCount: number } {
    if (MANUAL_LOG_WRITE_FORBIDDEN !== true) throw new AppError('INTERNAL_ERROR', '交接面规则被篡改');
    const read = readJsonl(jsonl);
    let state = this.states.get(sessionId);
    if (!state) {
      const log = new SessionLog(sessionId, this.now);
      log.load(read.events.map((e) => ({ ...e, sessionId })));
      state = {
        header: { sessionId, groupId: 'default', inheritedEventCount: 0, status: 'idle', createdAt: this.now() },
        log, streamText: '', streamReasoning: '', pendingSync: false,
      };
      this.states.set(sessionId, state);
    } else {
      state.log.load(read.events.map((e) => ({ ...e, sessionId })));
    }
    if (read.tornTail) this.warn('会话日志物理尾部撕裂行已丢弃，历史未人工补写');
    const repaired = this.repairInterrupted(state);
    return { tornTail: read.tornTail, repaired, eventCount: state.log.events.length };
  }

  /** `chat:fork`：复制事件前缀到新会话，SessionHeader 记录从父会话继承的事件数。 */
  fork(raw: unknown): { sessionId: string; inheritedEventCount: number } {
    const p = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const parentId = sessionIdOf(raw);
    const parent = this.state(parentId);
    const cut = p.seq === undefined ? undefined : p.seq;
    if (cut !== undefined && (!Number.isInteger(cut) || (cut as number) < 0)) {
      throw new AppError('INVALID_ARGUMENT', 'fork 的 seq 不合法');
    }
    const newSessionId = this.idFactory();
    const { events, inheritedEventCount } = forkPrefix(parent.log.events, cut as number | undefined, newSessionId);
    const log = new SessionLog(newSessionId, this.now);
    log.load(events);
    const header: SessionHeader = {
      sessionId: newSessionId, groupId: parent.header.groupId, parentId,
      inheritedEventCount, status: 'idle', createdAt: this.now(),
    };
    this.states.set(newSessionId, { header, log, streamText: '', streamReasoning: '', pendingSync: true });
    this.sync(this.states.get(newSessionId) as SessionState);
    return { sessionId: newSessionId, inheritedEventCount };
  }

  /** `chat:replay`：返回事件派生视图，可指定 fromSeq / toSeq。 */
  replay(raw: unknown): ReplayView {
    const p = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const sessionId = sessionIdOf(raw);
    const state = this.state(sessionId);
    const fromSeq = p.fromSeq === undefined ? undefined : p.fromSeq;
    const toSeq = p.toSeq === undefined ? undefined : p.toSeq;
    if ((fromSeq !== undefined && !Number.isInteger(fromSeq)) || (toSeq !== undefined && !Number.isInteger(toSeq))) {
      throw new AppError('INVALID_ARGUMENT', 'fromSeq / toSeq 必须是整数');
    }
    return replayView(state.log.events, fromSeq as number | undefined, toSeq as number | undefined);
  }

  /** 对话分组与分支：按 groupId 分组，parentId 表达 fork 分支。 */
  groups(): GroupView[] {
    const map = new Map<string, SessionHeader[]>();
    for (const { header } of this.states.values()) {
      const list = map.get(header.groupId) ?? [];
      list.push({ ...header });
      map.set(header.groupId, list);
    }
    return [...map.entries()].map(([groupId, sessions]) => ({ groupId, sessions }));
  }

  header(sessionId: string): SessionHeader { return { ...this.state(sessionId).header }; }
  events(sessionId: string): SessionEvent[] { return [...this.state(sessionId).log.events]; }
  sessionIds(): string[] { return [...this.states.keys()]; }
}

function sessionIdOf(raw: unknown): string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AppError('INVALID_ARGUMENT', '请求参数不合法');
  const id = (raw as Record<string, unknown>).sessionId;
  if (typeof id !== 'string' || !id) throw new AppError('INVALID_ARGUMENT', 'sessionId 不合法');
  return id;
}
