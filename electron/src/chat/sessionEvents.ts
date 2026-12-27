/**
 * 会话事件溯源：日志即真源。
 *
 * 纪律（技术文档 §5、规格 03 Requirement「模型可见内容全部来自日志」）：
 * - Session 不存消息列表，只追加 SessionEvent；产生消息的事件类型构成 Surface。
 * - 压缩 / fork 只追加事件，原始历史一条都不删；surfaceOp: replace 只做遮蔽。
 * - 崩溃恢复克制：JSONL 只丢弃物理尾部被撕裂的那一行；未知事件类型被拒绝。
 * - 业务库不写事件正文（由 bridge/sessionLogSync 只同步指针 / 指纹 / 事件数）。
 */
import { AppError } from '../server/errors.js';

export const SESSION_EVENT_TYPES = [
  'user-message', 'assistant-message', 'reasoning',
  'tool-call', 'tool-result',
  'compaction/start', 'compaction/end', 'compaction-summary', 'turn/end',
] as const;
export type SessionEventType = (typeof SESSION_EVENT_TYPES)[number];

/** 能进入 Surface（模型可见历史）的事件类型；展示层卡片 / 时间线不在此列。 */
export const SURFACE_MESSAGE_TYPES: readonly SessionEventType[] = [
  'user-message', 'assistant-message', 'reasoning', 'tool-call', 'tool-result', 'compaction-summary',
];

export interface SurfaceSpan {
  op: 'replace';
  startSeq: number;
  endSeq: number;
}

export interface SessionEvent {
  seq: number;
  sessionId: string;
  type: SessionEventType;
  ts: number;
  payload: Record<string, unknown>;
  /** 仅压缩摘要事件携带：把 [startSeq, endSeq] 跨度遮蔽出 Surface，原始事件仍在日志里。 */
  surface?: SurfaceSpan;
}

export interface MessageView {
  seq: number;
  role: 'user' | 'assistant' | 'reasoning' | 'tool-call' | 'tool-result' | 'summary';
  text: string;
  eventType: SessionEventType;
}

export interface ToolCard {
  callId: string;
  name: string;
  args: unknown;
  result: unknown;
  status: 'pending' | 'done';
  seq: number;
}

export interface StepView {
  seq: number;
  type: SessionEventType;
  label: string;
  ts: number;
}

export interface ReplayView {
  sessionId: string;
  fromSeq: number;
  toSeq: number;
  eventCount: number;
  messages: MessageView[];
  toolCards: ToolCard[];
  steps: StepView[];
  compactionLock: { stuck: boolean; atSeq: number | null };
}

export function isSessionEventType(value: unknown): value is SessionEventType {
  return typeof value === 'string' && (SESSION_EVENT_TYPES as readonly string[]).includes(value);
}

/** 逐条校验事件；未知类型一律拒绝，不给旧格式「可忽略」语义。 */
export function validateEvent(value: unknown): SessionEvent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError('SESSION_LOG_MISSING', '会话日志中存在非对象事件');
  }
  const e = value as Partial<SessionEvent>;
  if (!isSessionEventType(e.type)) throw new AppError('SESSION_LOG_MISSING', '会话日志含未知事件类型');
  if (!Number.isInteger(e.seq) || (e.seq as number) < 1) throw new AppError('SESSION_LOG_MISSING', '事件 seq 非法');
  if (typeof e.sessionId !== 'string' || !e.sessionId) throw new AppError('SESSION_LOG_MISSING', '事件缺少 sessionId');
  if (!Number.isInteger(e.ts)) throw new AppError('SESSION_LOG_MISSING', '事件时间戳非法');
  if (!e.payload || typeof e.payload !== 'object' || Array.isArray(e.payload)) {
    throw new AppError('SESSION_LOG_MISSING', '事件载荷非法');
  }
  if (e.surface && (e.surface.op !== 'replace' || !Number.isInteger(e.surface.startSeq) || !Number.isInteger(e.surface.endSeq))) {
    throw new AppError('SESSION_LOG_MISSING', '事件 surface 跨度非法');
  }
  return e as SessionEvent;
}

export interface JsonlReadResult {
  events: SessionEvent[];
  tornTail: boolean;
}

/**
 * 读取 JSONL：只丢弃物理尾部被撕裂的那一行；中间行错误或未知类型直接拒绝。
 * 不做「人工补写日志」，恢复后的日志就是被截断的物理尾部。
 */
export function readJsonl(text: string): JsonlReadResult {
  const lines = text.split(/\r?\n/).filter((line, i, all) => line.trim() !== '' || i < all.length - 1);
  const events: SessionEvent[] = [];
  let tornTail = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] as string;
    if (line.trim() === '') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      if (i === lines.length - 1) { tornTail = true; break; }
      throw new AppError('SESSION_LOG_MISSING', `会话日志第 ${i + 1} 行损坏`);
    }
    const event = validateEvent(parsed);
    if (event.seq !== events.length + 1) throw new AppError('SESSION_LOG_MISSING', '会话日志 seq 不连续');
    events.push(event);
  }
  return { events, tornTail };
}

export function serializeJsonl(events: readonly SessionEvent[]): string {
  return events.map((e) => JSON.stringify(e)).join('\n') + (events.length ? '\n' : '');
}

/** 压缩锁：有 start 无 end 视为遗留锁，可检测但不能声称压缩已完成。 */
export function detectCompactionLock(events: readonly SessionEvent[]): { stuck: boolean; atSeq: number | null } {
  let open: number | null = null;
  for (const e of events) {
    if (e.type === 'compaction/start') open = e.seq;
    if (e.type === 'compaction/end') open = null;
  }
  return open === null ? { stuck: false, atSeq: null } : { stuck: true, atSeq: open };
}

/** 已完成的压缩摘要（有配对 start/end）才允许遮蔽 Surface。 */
function effectiveSummaries(events: readonly SessionEvent[]): SessionEvent[] {
  const completeSeqs: number[] = [];
  let startSeq: number | null = null;
  for (const e of events) {
    if (e.type === 'compaction/start') startSeq = e.seq;
    if (e.type === 'compaction/end' && startSeq !== null) {
      completeSeqs.push(e.seq);
      startSeq = null;
    }
  }
  // end 之前最后一条 compaction-summary 属于本次已完成的压缩
  return events.filter((e) => e.type === 'compaction-summary'
    && completeSeqs.some((endSeq) => endSeq > e.seq));
}

function shadowedSeqs(events: readonly SessionEvent[]): Set<number> {
  const shadowed = new Set<number>();
  for (const summary of effectiveSummaries(events)) {
    if (!summary.surface) continue;
    for (let seq = summary.surface.startSeq; seq <= summary.surface.endSeq; seq += 1) shadowed.add(seq);
  }
  return shadowed;
}

function messageRole(type: SessionEventType): MessageView['role'] {
  switch (type) {
    case 'user-message': return 'user';
    case 'assistant-message': return 'assistant';
    case 'reasoning': return 'reasoning';
    case 'tool-call': return 'tool-call';
    case 'tool-result': return 'tool-result';
    default: return 'summary';
  }
}

function textOf(e: SessionEvent): string {
  const raw = e.payload.text ?? e.payload.content ?? e.payload.summary ?? '';
  return typeof raw === 'string' ? raw : JSON.stringify(raw);
}

/** 模型看到的历史 = deriveMessages(surface(日志))；前端渲染同样由此派生，不另存副本。 */
export function deriveMessages(events: readonly SessionEvent[]): MessageView[] {
  const shadowed = shadowedSeqs(events);
  return [...events]
    .sort((a, b) => a.seq - b.seq)
    .filter((e) => (SURFACE_MESSAGE_TYPES as readonly SessionEventType[]).includes(e.type) && !shadowed.has(e.seq))
    .map((e) => ({ seq: e.seq, role: messageRole(e.type), text: textOf(e), eventType: e.type }));
}

/** 工具卡片由原始 call/result 事件推导，不另存消息副本。 */
export function deriveToolCards(events: readonly SessionEvent[]): ToolCard[] {
  const cards = new Map<string, ToolCard>();
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    if (e.type === 'tool-call') {
      const callId = String(e.payload.callId ?? '');
      if (!callId) continue;
      cards.set(callId, {
        callId, name: String(e.payload.name ?? 'tool'), args: e.payload.args ?? null,
        result: null, status: 'pending', seq: e.seq,
      });
    } else if (e.type === 'tool-result') {
      const callId = String(e.payload.callId ?? '');
      const card = cards.get(callId);
      if (card) { card.result = e.payload.result ?? null; card.status = 'done'; }
    }
  }
  return [...cards.values()];
}

export function deriveSteps(events: readonly SessionEvent[]): StepView[] {
  return events.map((e) => ({ seq: e.seq, type: e.type, label: textOf(e).slice(0, 80) || e.type, ts: e.ts }));
}

export function replayView(events: readonly SessionEvent[], fromSeq?: number, toSeq?: number): ReplayView {
  const all = [...events].sort((a, b) => a.seq - b.seq);
  const from = fromSeq ?? 1;
  const to = toSeq ?? (all[all.length - 1]?.seq ?? 0);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
    throw new AppError('INVALID_ARGUMENT', 'fromSeq / toSeq 不合法');
  }
  const window = all.filter((e) => e.seq >= from && e.seq <= to);
  return {
    sessionId: all[0]?.sessionId ?? '',
    fromSeq: from,
    toSeq: to,
    eventCount: window.length,
    messages: deriveMessages(window),
    toolCards: deriveToolCards(window),
    steps: deriveSteps(window),
    compactionLock: detectCompactionLock(window),
  };
}

/** fork = 复制到某个 seq 的事件前缀；新会话的 seq 从 1 连续重排，继承数写入 SessionHeader。 */
export function forkPrefix(
  events: readonly SessionEvent[],
  seq: number | undefined,
  newSessionId: string,
): { events: SessionEvent[]; inheritedEventCount: number } {
  const all = [...events].sort((a, b) => a.seq - b.seq);
  const cut = seq ?? (all[all.length - 1]?.seq ?? 0);
  if (!Number.isInteger(cut) || cut < 0 || cut > (all[all.length - 1]?.seq ?? 0)) {
    throw new AppError('INVALID_ARGUMENT', 'fork 的 seq 超出范围');
  }
  const prefix = all.filter((e) => e.seq <= cut);
  return {
    events: prefix.map((e, i) => ({ ...e, sessionId: newSessionId, seq: i + 1 })),
    inheritedEventCount: prefix.length,
  };
}

/** append-only 会话日志：只追加，不提供删除 / 改写接口。 */
export class SessionLog {
  readonly events: SessionEvent[] = [];
  constructor(readonly sessionId: string, private readonly now: () => number = () => Date.now()) {}

  append(type: SessionEventType, payload: Record<string, unknown>, surface?: SurfaceSpan): SessionEvent {
    const event: SessionEvent = {
      seq: this.events.length + 1, sessionId: this.sessionId, type, ts: this.now(), payload,
      ...(surface ? { surface } : {}),
    };
    this.events.push(event);
    return event;
  }

  load(events: readonly SessionEvent[]): void {
    this.events.length = 0;
    for (const e of events) this.events.push(validateEvent(e));
  }

  text(): string { return serializeJsonl(this.events); }
  messages(): MessageView[] { return deriveMessages(this.events); }
  toolCards(): ToolCard[] { return deriveToolCards(this.events); }
}
