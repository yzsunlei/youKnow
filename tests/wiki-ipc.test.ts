import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { createArtifactContext } from '../electron/src/artifacts/artifactService.js';
import { registerArtifactsDomain } from '../electron/src/artifacts/handlers.js';
import { createChatContext, registerChatDomain, registerUsageDomain } from '../electron/src/chat/handlers.js';
import { createSourceNotesContext, registerSourceNotesDomains } from '../electron/src/source/handlers.js';
import { ensureBook } from '../electron/src/wiki/bookService.js';
import { contextPackForChat, registerWikiDomain } from '../electron/src/wiki/handlers.js';
import { createWikiContext } from '../electron/src/wiki/wikiService.js';
import { IpcRegistry, M2_ENABLED_DOMAINS, M3_ENABLED_DOMAINS, type IpcDomain } from '../electron/src/server/ipc.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');
const WS = 'ws-1';

function assemble(enabledDomains: readonly IpcDomain[] = M3_ENABLED_DOMAINS) {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  const r = new IpcRegistry({ enabledDomains });
  const sourceCtx = createSourceNotesContext(db);
  registerSourceNotesDomains(r, sourceCtx);
  const wikiCtx = createWikiContext(db, { root });
  registerWikiDomain(r, wikiCtx);
  const chatCtx = createChatContext(db, {
    contextPackProvider: (query, workspaceId) => contextPackForChat(wikiCtx, query, workspaceId),
  });
  registerChatDomain(r, chatCtx);
  registerUsageDomain(r, db);
  const artifacts = createArtifactContext(db, { root });
  registerArtifactsDomain(r, artifacts);
  return { db, r, wikiCtx };
}

interface Pack { passageIds: string[]; citations: { passageId: string; anchor: string }[]; tier: string; steps: string[] }

describe('06 域装配：真实 SQLite + 真实 IPC 的端到端闭环', () => {
  it('导入资料 → 三档检索 → 提案 → 人工通过 → 只读审计 → 引用跳转', async () => {
    const { db, r } = assemble();
    ensureBook(db, { id: 'bk-main', name: '主知识库', workspaceId: WS });
    const imported = await r.invoke('source:import', {
      workspaceId: WS, path: 'a.md',
      content: '事件溯源：SessionEvent 只追加，日志即真源。\n\n压缩只做遮蔽，不删原始事件。',
    });
    const sourceId = (imported.data as { sourceId: string }).sourceId;

    const listed = await r.invoke('wiki:list', { workspaceId: WS });
    expect(listed.errCode).toBe(0);
    const list = listed.data as {
      snapshot: { books: { id: string }[]; pages: unknown[]; proposals: unknown[]; skills: { id: string }[] };
      tiers: { enabled: string[]; defaultTier: string };
      tools: { id: string }[]; executors: string[];
    };
    expect(list.snapshot.books.map((b) => b.id)).toEqual(['bk-main']);
    expect(list.snapshot.pages).toEqual([]);
    expect(list.snapshot.skills.map((s) => s.id)).toEqual(['wiki-maintenance']);
    expect(list.tiers.defaultTier).toBe('tier-cited');
    expect(list.tools).toHaveLength(6);
    expect(list.executors).toHaveLength(6);

    const searched = await r.invoke('wiki:search', { query: '事件溯源', workspaceId: WS, bookId: 'bk-main' });
    expect(searched.errCode).toBe(0);
    const pack = searched.data as Pack;
    expect(pack.tier).toBe('tier-cited');
    expect(pack.steps).toEqual(['lexical-scan', 'context-expand', 'citation-anchor']);
    expect(pack.citations.length).toBeGreaterThan(0);

    const proposed = await r.invoke('wiki:propose', {
      pageId: 'pg-1', bookId: 'bk-main', workspaceId: WS,
      patch: { body: '事件溯源：SessionEvent 只追加，日志即真源。', title: '事件溯源' },
      sourceIds: [sourceId], passageIds: [pack.passageIds[0]],
    });
    expect(proposed.errCode).toBe(0);
    const proposal = proposed.data as { proposalId: string; status: string; highRisk: boolean; pageWritten: boolean };
    expect(proposal.status).toBe('pending');
    expect(proposal.highRisk).toBe(true); // 命中 highRiskPatchKeys 的 title / body
    expect(proposal.pageWritten).toBe(false);
    expect(((await r.invoke('wiki:list', { workspaceId: WS })).data as typeof list).snapshot.pages).toEqual([]);

    const approved = await r.invoke('wiki:decide', { proposalId: proposal.proposalId, decision: 'approved', reason: '人工核对' });
    expect(approved.errCode).toBe(0);
    expect((approved.data as { pageWritten: boolean }).pageWritten).toBe(true);
    const after = (await r.invoke('wiki:list', { workspaceId: WS })).data as typeof list;
    expect(after.snapshot.pages).toHaveLength(1);
    expect(after.snapshot.proposals).toHaveLength(1);

    const audited = await r.invoke('wiki:audit', { workspaceId: WS, bookId: 'bk-main' });
    expect(audited.errCode).toBe(0);
    expect((audited.data as { readOnly: boolean; pagesUnchanged: boolean; results: unknown[] })).toMatchObject({
      readOnly: true, pagesUnchanged: true,
    });
    expect((audited.data as { results: unknown[] }).results).toHaveLength(2);

    const jump = await r.invoke('source:search', { workspaceId: WS, chunkIds: [pack.passageIds[0]], limit: 1 });
    expect((jump.data as { passageIds: string[] }).passageIds).toEqual([pack.passageIds[0]]);
    db.close();
  });

  it('M2 未开放 wiki 域返回 NOT_ENABLED；开放域下非法参数有明确错误码', async () => {
    const { db, r, wikiCtx } = assemble();
    ensureBook(db, { id: 'bk-main', name: '主知识库', workspaceId: WS });
    const m2 = new IpcRegistry({ enabledDomains: M2_ENABLED_DOMAINS });
    registerWikiDomain(m2, wikiCtx);
    expect((await m2.invoke('wiki:search', { query: '事件溯源' })).errCode).toBe('NOT_ENABLED');

    expect((await r.invoke('wiki:search', {})).errCode).toBe('INVALID_ARGUMENT');
    expect((await r.invoke('wiki:propose', { pageId: 'pg-1', bookId: 'bk-main', workspaceId: WS })).errCode)
      .toBe('PROPOSAL_SOURCE_MISSING');
    expect((await r.invoke('wiki:decide', { proposalId: 'x', decision: 'nonsense' })).errCode).toBe('INVALID_ARGUMENT');
    expect((await r.invoke('wiki:audit', { tools: ['wiki-not-exist'] })).errCode).toBe('INVALID_ARGUMENT');
    db.close();
  });
});
