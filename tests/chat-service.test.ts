import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HarnessDriver, type ProcessHandle } from '../electron/src/bridge/harnessDriver.js';
import { assertNoEventBody } from '../electron/src/bridge/sessionLogSync.js';
import { runMigrations } from '../electron/src/db/migrations.js';
import { ChatService } from '../electron/src/chat/chatService.js';
import { deriveMessages } from '../electron/src/chat/sessionEvents.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

interface Frame { event: string; payload: unknown }

function setup() {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  const frames: Frame[] = [];
  const handle: ProcessHandle = {
    alive: () => true, sendFrame: () => {}, endStdin: () => {}, signal: () => {},
  };
  const driver = new HarnessDriver({ profile: 'sdk', root, processHandle: handle });
  let counter = 0;
  const service = new ChatService({
    db, dshVersion: '0.2.2-rc.5', driver,
    now: () => 1700000000000,
    idFactory: () => `s-${++counter}`,
    emit: (event, payload) => { frames.push({ event, payload }); },
  });
  return { db, driver, service, frames };
}

function index(db: ReturnType<typeof createSqliteDriver>, sessionId: string): Record<string, unknown> {
  return db.prepare('SELECT * FROM session_index WHERE session_id = ?').get(sessionId) as Record<string, unknown>;
}

describe('chat 服务与五通道业务实现', () => {
  it('chat:start 创建会话、追加 user-message、经驱动发送 session/prompt', async () => {
    const { db, driver, service } = setup();
    const { sessionId } = await service.start({ workspaceId: 'ws-1', prompt: '讲讲事件溯源' });
    expect(sessionId).toBe('s-1');
    expect(service.header(sessionId).status).toBe('running');
    expect(service.events(sessionId).map((e) => e.type)).toEqual(['user-message']);
    expect(driver.stdoutFrames.at(-1)).toContain('"method":"session/prompt"');
    await expect(service.start({ workspaceId: 'ws-1', prompt: 'x', apiKey: 'sk-secret' })).rejects.toThrow(/凭据/);
    db.close();
  });

  it('内核事件落日志 + 单通道流式；model-visible ⟺ logged，交接面只存 7 字段', async () => {
    const { db, service, frames } = setup();
    const { sessionId } = await service.start({ workspaceId: 'ws-1', prompt: 'A' });
    service.ingestKernelEvent(sessionId, { type: 'text-delta', text: '回答' });
    service.ingestKernelEvent(sessionId, { type: 'reasoning-delta', text: '思考' });
    service.ingestKernelEvent(sessionId, { type: 'tool-call', callId: 'c1', name: 'search', args: { q: 'x' } });
    service.ingestKernelEvent(sessionId, { type: 'tool-result', callId: 'c1', result: '命中' });
    service.ingestKernelEvent(sessionId, { type: 'turn/end' });

    const events = service.events(sessionId);
    expect(events.map((e) => e.type)).toEqual([
      'user-message', 'tool-call', 'tool-result', 'turn/end', 'assistant-message', 'reasoning',
    ]);
    const view = service.replay({ sessionId });
    expect(view.messages).toEqual(deriveMessages(events));
    expect(view.toolCards[0]).toMatchObject({ callId: 'c1', status: 'done', result: '命中' });
    expect(view.steps).toHaveLength(6);

    const chunks = frames.filter((f) => f.event === 'agent:chunk');
    expect(chunks.map((f) => (f.payload as { type: string }).type)).toEqual([
      'text-delta', 'reasoning-delta', 'tool-call-delta', 'tool-result',
    ]);
    expect(frames.some((f) => f.event === 'session:synced')).toBe(true);

    const row = index(db, sessionId);
    expect(row.event_count).toBe(6);
    expect(row.log_fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(() => assertNoEventBody(row)).not.toThrow();
    expect(service.header(sessionId).status).toBe('idle');
    expect(service.groups()[0]).toMatchObject({ groupId: 'ws-1' });
    db.close();
  });

  it('chat:cancel 只经 cancelGuard 收敛：关进程 + 事务回滚 + UI 复位，无半截状态', async () => {
    const { db, driver, service } = setup();
    const { sessionId } = await service.start({ workspaceId: 'ws-1', prompt: 'A' });
    service.ingestKernelEvent(sessionId, { type: 'text-delta', text: '未完成' });
    const before = db.prepare('SELECT COUNT(*) AS n FROM session_index').get() as { n: number };
    const result = await service.cancel({ sessionId });
    expect(result.steps).toEqual(['close-runtime', 'rollback-transaction', 'reset-ui']);
    expect(driver.isClosed).toBe(true);
    expect(service.header(sessionId).status).toBe('closed');
    const after = db.prepare('SELECT COUNT(*) AS n FROM session_index').get() as { n: number };
    expect(after.n).toBe(before.n); // 未提交的交接面写入被回滚
    expect(service.events(sessionId).some((e) => e.type === 'assistant-message')).toBe(false);
    db.close();
  });

  it('chat:resume 修复最后一个被中断轮次，不发送新输入', async () => {
    const { db, driver, service } = setup();
    const { sessionId } = await service.start({ workspaceId: 'ws-1', prompt: 'A' });
    service.ingestKernelEvent(sessionId, { type: 'text-delta', text: '半截' });
    const r = await service.resume({ sessionId });
    expect(r.repaired).toBe(true);
    expect(driver.stdoutFrames.at(-1)).toContain('"method":"session/resume"');
    expect(service.events(sessionId).at(-1)?.type).toBe('turn/end');
    expect(service.header(sessionId).status).toBe('idle');
    expect(index(db, sessionId).event_count).toBeGreaterThan(0);
    db.close();
  });

  it('崩溃恢复只丢弃物理尾部撕裂行，并修复被中断轮次', async () => {
    const { db, service } = setup();
    const { sessionId } = await service.start({ workspaceId: 'ws-1', prompt: 'A' });
    service.ingestKernelEvent(sessionId, { type: 'tool-call', callId: 'c1', name: 'x', args: {} });
    const jsonl = service.events(sessionId).map((e) => JSON.stringify(e)).join('\n') + '\n'
      + '{"seq":3,"sessionId":"s-1","type":"tool';
    const r = service.recover(sessionId, jsonl);
    expect(r.tornTail).toBe(true);
    expect(r.repaired).toBe(true);
    expect(r.eventCount).toBeGreaterThan(2);
    expect(service.warnings.join(' ')).toContain('物理尾部撕裂行');
    db.close();
  });

  it('chat:fork 复制前缀并记录继承数；日志冲突以日志为准并告警', async () => {
    const { db, service } = setup();
    const { sessionId } = await service.start({ workspaceId: 'ws-1', prompt: 'A' });
    service.ingestKernelEvent(sessionId, { type: 'turn/end' });
    const fork = service.fork({ sessionId, seq: 1 });
    expect(fork.inheritedEventCount).toBe(1);
    expect(service.header(fork.sessionId).parentId).toBe(sessionId);
    expect(service.events(fork.sessionId).map((e) => e.seq)).toEqual([1]);
    expect(index(db, fork.sessionId).session_id).toBe(fork.sessionId);

    db.prepare('UPDATE session_index SET log_fingerprint = ? WHERE session_id = ?').run('stale', sessionId);
    service.ingestKernelEvent(sessionId, { type: 'turn/end' });
    expect(service.warnings.join(' ')).toContain('以日志为准重建派生视图');
    expect(index(db, sessionId).log_fingerprint).not.toBe('stale');
    db.close();
  });
});
