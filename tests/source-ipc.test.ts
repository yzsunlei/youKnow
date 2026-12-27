import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HarnessDriver, type ProcessHandle } from '../electron/src/bridge/harnessDriver.js';
import { runMigrations } from '../electron/src/db/migrations.js';
import { createChatContext, registerChatDomain, registerUsageDomain } from '../electron/src/chat/handlers.js';
import { createSourceNotesContext, registerSourceNotesDomains } from '../electron/src/source/handlers.js';
import { SEARCH_TOOL_ID } from '../electron/src/source/retrieval.js';
import { IpcRegistry, M1_ENABLED_DOMAINS } from '../electron/src/server/ipc.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function assemble() {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  const r = new IpcRegistry({ enabledDomains: M1_ENABLED_DOMAINS });
  const sourceCtx = createSourceNotesContext(db);
  registerSourceNotesDomains(r, sourceCtx);
  const handle: ProcessHandle = { alive: () => false, sendFrame: () => {}, endStdin: () => {}, signal: () => {} };
  const driver = new HarnessDriver({ profile: 'sdk', root, processHandle: handle });
  const chatCtx = createChatContext(db, {
    driver,
    contextPackProvider: async (query, workspaceId) => {
      const result = await sourceCtx.plugins.runWaterfall(SEARCH_TOOL_ID, { workspaceId }, { query });
      return result.denied ? null : result.result;
    },
  });
  registerChatDomain(r, chatCtx);
  registerUsageDomain(r, db);
  return { db, r, driver };
}

describe('04 域装配与 M1 最小学习闭环', () => {
  it('资料 / 笔记 / 检索通道按统一响应工作，未开放域仍 NOT_ENABLED', async () => {
    const { db, r } = assemble();
    const imported = await r.invoke('source:import', {
      workspaceId: 'ws-1', path: 'a.md', content: '事件溯源：日志即真源。',
    });
    expect(imported.errCode).toBe(0);
    expect((await r.invoke('source:list', { workspaceId: 'ws-1' })).errCode).toBe(0);
    const pack = await r.invoke('source:search', { workspaceId: 'ws-1', query: '事件溯源' });
    expect(pack.errCode).toBe(0);
    expect((pack.data as { citations: unknown[] }).citations.length).toBeGreaterThan(0);
    expect((await r.invoke('source:search', { workspaceId: 'ws-1' })).errCode).toBe('INVALID_ARGUMENT'); // pre 拒绝
    expect((await r.invoke('notes:save', { workspaceId: 'ws-1', title: 'n', body: 'b' })).errCode).toBe(0);
    expect((await r.invoke('notes:list', { workspaceId: 'ws-1' })).errCode).toBe(0);
    expect((await r.invoke('source:remove', { sourceId: (imported.data as { sourceId: string }).sourceId })).errCode).toBe(0);
    expect((await r.invoke('artifacts:run')).errCode).toBe('NOT_ENABLED');
    db.close();
  });

  it('U1→U5 闭环：配置模型 → 导入资料 → 带引用追问 → 存笔记 → 下次接着问', async () => {
    const { db, r, driver } = assemble();

    // U1 配置模型（凭据不进返回值）
    const model = await r.invoke('providers:save', {
      config: { id: 'local-1', kind: 'local', label: '本机', model: 'qwen' },
    });
    expect(model.errCode).toBe(0);
    expect(JSON.stringify(model.data)).not.toContain('credentialRef');

    // U2 导入资料
    const imported = await r.invoke('source:import', {
      workspaceId: 'ws-1', path: 'event.md', content: '事件溯源：SessionEvent 只追加，日志即真源。\n\n压缩只做遮蔽。',
      licenseNote: '自撰，MIT',
    });
    expect(imported.errCode).toBe(0);

    // U3 带引用追问：上下文包经检索插件注入，call/result 入会话日志
    const started = await r.invoke('chat:start', {
      workspaceId: 'ws-1', prompt: '结合资料讲事件溯源', citationQuery: '事件溯源', provider: 'local-1',
    });
    expect(started.errCode).toBe(0);
    const sessionId = (started.data as { sessionId: string }).sessionId;
    expect(driver.stdoutFrames.at(-1)).toContain('"context"');
    const replay = await r.invoke('chat:replay', { sessionId });
    const view = replay.data as {
      toolCards: { callId: string; result: { citations: { passageId: string; anchor: string }[] } }[];
      messages: unknown[]; steps: unknown[];
    };
    const packCard = view.toolCards.find((c) => c.callId === 'search-context');
    expect(packCard).toBeDefined();
    expect(packCard?.result.citations.length).toBeGreaterThan(0);
    expect(view.messages.length).toBeGreaterThan(0);
    expect(view.steps.length).toBeGreaterThan(2);

    // 引用可回指到业务库切块
    const citation = packCard?.result.citations[0];
    const jump = await r.invoke('source:search', { workspaceId: 'ws-1', chunkIds: [citation?.passageId], limit: 1 });
    expect((jump.data as { passageIds: string[] }).passageIds).toEqual([citation?.passageId]);

    // U4 存笔记，关联 session_id
    const note = await r.invoke('notes:save', {
      workspaceId: 'ws-1', title: '学习心得', body: '# 事件溯源', sessionId,
    });
    expect(note.errCode).toBe(0);
    const notes = (await r.invoke('notes:list', { workspaceId: 'ws-1' })).data as { sessionId: string }[];
    expect(notes[0]?.sessionId).toBe(sessionId);

    // U5 下次接着问：resume + fork，笔记不受影响
    expect((await r.invoke('chat:resume', { sessionId })).errCode).toBe(0);
    const fork = await r.invoke('chat:fork', { sessionId });
    expect(fork.errCode).toBe(0);
    const notesAfter = (await r.invoke('notes:list', { workspaceId: 'ws-1' })).data as { sessionId: string }[];
    expect(notesAfter[0]?.sessionId).toBe(sessionId);
    expect((await r.invoke('usage:summary', {})).errCode).toBe(0);
    db.close();
  });

  it('导入失败返回明确错误码，不产生半成品记录', async () => {
    const { db, r } = assemble();
    const res = await r.invoke('source:import', {
      workspaceId: 'ws-1', path: 'scan.pdf', content: '%PDF-1.4\nstream\nBT ET\nendstream\n%%EOF',
    });
    expect(res.errCode).toBe('SOURCE_PARSE_UNSUPPORTED');
    expect(res.errMsg).toContain('资料无法解析');
    expect((await r.invoke('source:list', { workspaceId: 'ws-1' })).data).toEqual([]);
    db.close();
  });
});
