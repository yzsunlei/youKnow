import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { ensureBook, listPages, listProposals } from '../electron/src/wiki/bookService.js';
import { importSource, removeSource } from '../electron/src/source/importer.js';
import { runPageLint } from '../electron/src/wiki/lint.js';
import { runSemanticAudit } from '../electron/src/wiki/semanticAudit.js';
import { auditWiki, createWikiContext, decideWiki, proposeWiki } from '../electron/src/wiki/wikiService.js';
import { AppError } from '../electron/src/server/errors.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');
const WS = 'ws-1';

function assemble() {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  const ctx = createWikiContext(db, { root });
  ensureBook(db, { id: 'bk-main', name: '主知识库', workspaceId: WS });
  const { sourceId } = importSource(db, {
    workspaceId: WS, path: 'a.md',
    content: '事件溯源：SessionEvent 只追加，日志即真源。\n\n压缩只做遮蔽，不删原始事件。\n\n业务事实源只在业务库。',
  });
  const passageIds = (db.prepare('SELECT id FROM document_chunks WHERE source_id = ? ORDER BY seq').all(sourceId) as { id: string }[])
    .map((r) => r.id);
  return { db, ctx, sourceId, passageIds };
}

function base(passageIds: string[], sourceId: string) {
  return {
    pageId: 'pg-1', bookId: 'bk-main', workspaceId: WS,
    patch: { body: '事件溯源：SessionEvent 只追加，日志即真源。' },
    sourceIds: [sourceId], passageIds: [passageIds[0] as string],
  };
}

async function expectSourceMissing(ctx: ReturnType<typeof assemble>['ctx'], payload: Record<string, unknown>): Promise<void> {
  try {
    await proposeWiki(ctx, payload);
    expect.unreachable('应当抛 PROPOSAL_SOURCE_MISSING');
  } catch (e) {
    expect((e as AppError).code).toBe('PROPOSAL_SOURCE_MISSING');
  }
}

describe('M3 提案制状态机', () => {
  it('缺 / 空 / 悬空来源一律 PROPOSAL_SOURCE_MISSING，不写 kb_pages 也不留待审提案', async () => {
    const { db, ctx, sourceId, passageIds } = assemble();
    const p = base(passageIds, sourceId);
    await expectSourceMissing(ctx, { ...p, sourceIds: undefined });
    await expectSourceMissing(ctx, { ...p, passageIds: undefined });
    await expectSourceMissing(ctx, { ...p, sourceIds: [] });
    await expectSourceMissing(ctx, { ...p, passageIds: [] });
    await expectSourceMissing(ctx, { ...p, sourceIds: ['src-missing'] });
    await expectSourceMissing(ctx, { ...p, passageIds: ['chk-missing'] });
    // 每个来源都必须有对应切块
    const { sourceId: other } = importSource(db, {
      workspaceId: WS, path: 'b.md', content: '另一份资料：提案制要求来源必填。',
    });
    await expectSourceMissing(ctx, { ...p, sourceIds: [sourceId, other] });
    expect(listPages(db)).toEqual([]);
    expect(listProposals(db)).toEqual([]);
    db.close();
  });

  it('高风险提案进审核队列，pending 下页面不变；仅 approved 才合入', async () => {
    const { db, ctx, sourceId, passageIds } = assemble();
    const p = base(passageIds, sourceId);
    const high = await proposeWiki(ctx, { ...p, risk: 'high' });
    expect(high).toMatchObject({ status: 'pending', highRisk: true, pageWritten: false });
    expect((high as { steps: string[] }).steps).toEqual(['source-check', 'queued']);
    expect(listPages(db)).toEqual([]);
    expect(listProposals(db)[0]?.status).toBe('pending');

    const decided = decideWiki(ctx, { proposalId: (high as { proposalId: string }).proposalId, decision: 'approved', reason: '人工核对来源' });
    expect(decided.status).toBe('approved');
    expect(decided.pageWritten).toBe(true);
    const page = listPages(db)[0];
    expect(page?.id).toBe('pg-1');
    expect(JSON.parse(page?.source_ids_json as string)).toEqual([sourceId]);
    expect(JSON.parse(page?.passage_ids_json as string)).toEqual([passageIds[0]]);
    const proposal = listProposals(db)[0];
    expect(proposal?.status).toBe('approved');
    expect(proposal?.reason).toBe('人工核对来源');
    expect(proposal?.decided_at).toBeTypeOf('number');
    // 已决定提案不可重复决定
    expect(() => decideWiki(ctx, { proposalId: proposal?.id, decision: 'approved' })).toThrow('提案已决定');
    db.close();
  });

  it('驳回记录原因与时间、不写页、不触发自动重写', async () => {
    const { db, ctx, sourceId, passageIds } = assemble();
    const proposal = await proposeWiki(ctx, base(passageIds, sourceId)) as { proposalId: string };
    const r = decideWiki(ctx, { proposalId: proposal.proposalId, decision: 'rejected', reason: '依据不足' });
    expect(r).toMatchObject({ status: 'rejected', pageWritten: false, reason: '依据不足' });
    expect(r.decidedAt).toBeTypeOf('number');
    expect(listPages(db)).toEqual([]);
    expect(listProposals(db)).toHaveLength(1); // 没有自动重写出来的新提案
    expect(listProposals(db)[0]?.reason).toBe('依据不足');
    expect(() => decideWiki(ctx, { proposalId: proposal.proposalId, decision: 'nonsense' })).toThrow('decision 只能是');
    db.close();
  });

  it('合入前复核来源：排队期间资料被删则拒绝写页', async () => {
    const { db, ctx, sourceId, passageIds } = assemble();
    const proposal = await proposeWiki(ctx, base(passageIds, sourceId)) as { proposalId: string };
    removeSource(db, sourceId);
    try {
      decideWiki(ctx, { proposalId: proposal.proposalId, decision: 'approved' });
      expect.unreachable('应当拒绝合入');
    } catch (e) {
      expect((e as AppError).code).toBe('PROPOSAL_SOURCE_MISSING');
    }
    expect(listPages(db)).toEqual([]);
    expect(listProposals(db)[0]?.status).toBe('pending');
    db.close();
  });

  it('Lint / 语义审计只读：产出结果但 kb_pages 前后完全一致', async () => {
    const { db, ctx, sourceId, passageIds } = assemble();
    const proposal = await proposeWiki(ctx, base(passageIds, sourceId)) as { proposalId: string };
    decideWiki(ctx, { proposalId: proposal.proposalId, decision: 'approved' });
    const before = JSON.stringify(listPages(db));

    const lint = runPageLint(db);
    expect(lint).toMatchObject({ toolId: 'wiki-lint', readOnly: true, scanned: 1 });
    const audit = runSemanticAudit(db);
    expect(audit).toMatchObject({ toolId: 'wiki-semantic-audit', readOnly: true, scanned: 1 });
    expect(JSON.stringify(listPages(db))).toBe(before);

    const view = await auditWiki(ctx, { workspaceId: WS, bookId: 'bk-main' });
    expect(view.readOnly).toBe(true);
    expect(view.pagesUnchanged).toBe(true);
    expect(view.results).toHaveLength(2);
    expect(view.results.every((r) => r.readOnly === true)).toBe(true);
    expect(JSON.stringify(listPages(db))).toBe(before);
    db.close();
  });

  it('语义审计对无依据正文给出 unsupported-claim，但仍不改页', async () => {
    const { db, ctx, sourceId, passageIds } = assemble();
    const proposal = await proposeWiki(ctx, {
      ...base(passageIds, sourceId), risk: 'high',
      patch: { body: '这段话完全与来源无关，是模型自行编造的结论。' },
    }) as { proposalId: string };
    decideWiki(ctx, { proposalId: proposal.proposalId, decision: 'approved' });
    const before = JSON.stringify(listPages(db));
    const result = runSemanticAudit(db);
    expect(result.findings.some((f) => f.code === 'unsupported-claim')).toBe(true);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(listPages(db))).toBe(before);
    db.close();
  });

  it('页面强校验字段缺失时 Lint 报 missing-sources / broken-passage', async () => {
    const { db, ctx, sourceId, passageIds } = assemble();
    const proposal = await proposeWiki(ctx, base(passageIds, sourceId)) as { proposalId: string };
    decideWiki(ctx, { proposalId: proposal.proposalId, decision: 'approved' });
    db.prepare('UPDATE kb_pages SET source_ids_json = ?, passage_ids_json = ? WHERE id = ?')
      .run('[]', JSON.stringify(['chk-missing']), 'pg-1');
    const lint = runPageLint(db);
    expect(lint.problems.map((x) => x.code)).toContain('missing-sources');
    expect(lint.problems.map((x) => x.code)).toContain('broken-passage');
    expect(lint.ok).toBe(false);
    db.close();
  });
});
