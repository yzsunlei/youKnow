import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HarnessDriver, type ProcessHandle } from '../electron/src/bridge/harnessDriver.js';
import { runMigrations } from '../electron/src/db/migrations.js';
import { createChatContext, registerChatDomain, registerUsageDomain } from '../electron/src/chat/handlers.js';
import { createSourceNotesContext, registerSourceNotesDomains } from '../electron/src/source/handlers.js';
import { ensureBook } from '../electron/src/wiki/bookService.js';
import { chunkRows, resolveAnchors } from '../electron/src/wiki/citation.js';
import { contextPackForChat, registerWikiDomain } from '../electron/src/wiki/handlers.js';
import { createWikiContext } from '../electron/src/wiki/wikiService.js';
import { IpcRegistry, M3_ENABLED_DOMAINS } from '../electron/src/server/ipc.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');
const WS = 'ws-1';

function assemble() {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  const r = new IpcRegistry({ enabledDomains: M3_ENABLED_DOMAINS });
  const sourceCtx = createSourceNotesContext(db);
  registerSourceNotesDomains(r, sourceCtx);
  const wikiCtx = createWikiContext(db, { root });
  registerWikiDomain(r, wikiCtx);
  const handle: ProcessHandle = { alive: () => false, sendFrame: () => {}, endStdin: () => {}, signal: () => {} };
  const driver = new HarnessDriver({ profile: 'sdk', root, processHandle: handle });
  const chatCtx = createChatContext(db, {
    driver,
    contextPackProvider: (query, workspaceId) => contextPackForChat(wikiCtx, query, workspaceId),
  });
  registerChatDomain(r, chatCtx);
  registerUsageDomain(r, db);
  return { db, r, wikiCtx, driver };
}

interface Pack {
  query: string; tier: string; bookId: string; workspaceId: string;
  sourceIds: string[]; passageIds: string[]; anchors: string[];
  citations: { sourceId: string; passageId: string; anchor: string; title: string; text: string }[];
  chunkCount: number; steps: string[];
}

async function seed(r: IpcRegistry): Promise<string[]> {
  const ids: string[] = [];
  for (const [name, content] of [
    ['a.md', '事件溯源：SessionEvent 只追加，日志即真源。\n\n压缩只做遮蔽，不删原始事件。\n\n业务事实源只在业务库。'],
    ['b.md', '提案制要求来源与段落引用必填。\n\n无来源不得写页，高风险提案须人工审核。\n\ncitation 锚点回指到切块。'],
  ] as const) {
    const res = await r.invoke('source:import', { workspaceId: WS, path: name, content });
    expect(res.errCode).toBe(0);
    ids.push((res.data as { sourceId: string }).sourceId);
  }
  return ids;
}

describe('M3 三档检索与 citation 锚点回指', () => {
  it('三档按配置挂载组合执行，锚点均可定位到 source_files + document_chunks', async () => {
    const { db, r } = assemble();
    const sourceIds = await seed(r);
    const packs: Pack[] = [];
    for (const tier of ['tier-lexical', 'tier-context', 'tier-cited']) {
      const res = await r.invoke('wiki:search', { query: '事件溯源 提案制', tier, workspaceId: WS });
      expect(res.errCode).toBe(0);
      packs.push(res.data as Pack);
    }
    expect(packs.map((p) => p.tier)).toEqual(['tier-lexical', 'tier-context', 'tier-cited']);
    expect(packs[0]?.steps).toEqual(['lexical-scan']);
    expect(packs[1]?.steps).toEqual(['lexical-scan', 'context-expand']);
    expect(packs[2]?.steps).toEqual(['lexical-scan', 'context-expand', 'citation-anchor']);
    expect(packs[0]?.citations).toEqual([]); // lexical 档不生成 citation，由引用档负责
    expect((packs[2]?.citations.length ?? 0)).toBeGreaterThan(0);
    expect((packs[2]?.chunkCount ?? 0)).toBeGreaterThanOrEqual(packs[0]?.chunkCount ?? 0);

    const cited = packs[2] as Pack;
    expect(cited.passageIds).toHaveLength(cited.citations.length);
    expect(new Set(cited.anchors).size).toBeGreaterThan(0);
    const anchors = resolveAnchors(db, cited.passageIds);
    expect(anchors.every((a) => a.exists && a.sourceExists)).toBe(true);
    const rows = chunkRows(db, cited.passageIds);
    expect(rows).toHaveLength(cited.passageIds.length);
    expect(rows.every((row) => sourceIds.includes(row.source_id))).toBe(true);
    db.close();
  });

  it('引用与日志一致：上下文包入 tool-result 事件，跳转只按 passageId 查业务库', async () => {
    const { db, r, driver } = assemble();
    await seed(r);
    const started = await r.invoke('chat:start', {
      workspaceId: WS, prompt: '结合资料讲事件溯源', citationQuery: '事件溯源 提案制',
    });
    expect(started.errCode).toBe(0);
    expect(driver.stdoutFrames.at(-1)).toContain('"context"');
    const sessionId = (started.data as { sessionId: string }).sessionId;
    const replay = await r.invoke('chat:replay', { sessionId });
    const view = replay.data as {
      toolCards: { callId: string; result: Pack }[];
      steps: { type: string }[];
    };
    const card = view.toolCards.find((c) => c.callId === 'search-context');
    expect(card).toBeDefined();
    expect(card?.result.tier).toBe('tier-cited');
    expect(card?.result.citations.length).toBeGreaterThan(0);
    expect(view.steps.some((s) => s.type === 'tool-call')).toBe(true);
    expect(view.steps.some((s) => s.type === 'tool-result')).toBe(true);

    // 引用跳转不解析会话日志自由文本：只按 passageId 查业务库切块。
    const passageId = card?.result.passageIds[0] as string;
    const jump = await r.invoke('source:search', { workspaceId: WS, chunkIds: [passageId], limit: 1 });
    expect((jump.data as { passageIds: string[] }).passageIds).toEqual([passageId]);
    db.close();
  });

  it('档位未开放 / 档位未登记 / 知识库不存在都有明确错误码', async () => {
    const db = createSqliteDriver();
    runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
    const r = new IpcRegistry({ enabledDomains: M3_ENABLED_DOMAINS });
    const sourceCtx = createSourceNotesContext(db);
    registerSourceNotesDomains(r, sourceCtx);
    ensureBook(db, { id: 'bk-main', name: '主知识库', workspaceId: WS });
    const wikiCtx = createWikiContext(db, { root });
    registerWikiDomain(r, wikiCtx);
    await seed(r);

    expect((await r.invoke('wiki:search', { query: '事件溯源', tier: 'tier-unknown', workspaceId: WS })).errCode)
      .toBe('INVALID_ARGUMENT');
    expect((await r.invoke('wiki:search', { query: '', workspaceId: WS })).errCode).toBe('INVALID_ARGUMENT');
    expect((await r.invoke('wiki:search', { query: '事件溯源', bookId: 'bk-missing', workspaceId: WS })).errCode)
      .toBe('INVALID_ARGUMENT');
    const ok = await r.invoke('wiki:search', { query: '事件溯源', bookId: 'bk-main', workspaceId: WS });
    expect(ok.errCode).toBe(0);
    expect((ok.data as Pack).bookId).toBe('bk-main');
    db.close();
  });
});
