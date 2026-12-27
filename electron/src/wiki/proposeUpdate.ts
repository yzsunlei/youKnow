/**
 * 提案制状态机：wiki:propose 是写页唯一入口，approved 才合入 kb_pages。
 * 缺 / 悬空来源返回 PROPOSAL_SOURCE_MISSING 且不写页；驳回只留痕，不做「AI 自动重写直到通过」。
 */
import { withTransaction, type DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import { assertSourceRefs } from './citation.js';
import type { WikiConfig, WikiRiskRules } from './wikiConfig.js';

export interface PatchEnvelope {
  bookId: string;
  workspaceId: string;
  highRisk: boolean;
  patch: Record<string, unknown>;
}

export interface SubmitParams {
  pageId: string;
  bookId: string;
  workspaceId: string;
  patch: Record<string, unknown>;
  sourceIds: unknown;
  passageIds: unknown;
  risk?: string;
}

export interface SubmitResult {
  proposalId: string;
  status: 'pending';
  highRisk: boolean;
  pageWritten: false;
  steps: string[];
}

export function isHighRisk(rules: WikiRiskRules, patch: Record<string, unknown>, risk?: string): boolean {
  if (risk === 'high') return true;
  if (Object.keys(patch).some((k) => rules.highRiskPatchKeys.includes(k))) return true;
  return typeof patch.body === 'string' && patch.body.length > rules.highRiskBodyChars;
}

export function submitProposal(
  db: DbLike,
  config: WikiConfig,
  params: SubmitParams,
  now = Date.now(),
): SubmitResult {
  if (!params.pageId || !/^[a-z][a-z0-9-]*$/.test(params.pageId)) {
    throw new AppError('INVALID_ARGUMENT', 'pageId 不合法');
  }
  const book = db.prepare('SELECT id, workspace_id FROM kb_books WHERE id = ?')
    .get(params.bookId) as { id: string; workspace_id: string } | undefined;
  if (!book || book.workspace_id !== params.workspaceId) {
    throw new AppError('INVALID_ARGUMENT', `知识库不存在：${params.bookId}`);
  }
  if (!params.patch || typeof params.patch !== 'object' || Array.isArray(params.patch)) {
    throw new AppError('INVALID_ARGUMENT', 'patch 必须是对象');
  }
  // 强校验发生在任何写库之前；失败时不写 kb_pages，也不留待审提案。
  const refs = assertSourceRefs(db, params.sourceIds, params.passageIds, config.riskRules);
  const highRisk = isHighRisk(config.riskRules, params.patch, params.risk);
  const envelope: PatchEnvelope = {
    bookId: params.bookId, workspaceId: params.workspaceId, highRisk, patch: params.patch,
  };
  const id = `prp-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  db.prepare('INSERT INTO kb_proposals (id, page_id, patch_json, source_ids_json, passage_ids_json, status, reason, decided_at, created_at) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, params.pageId, JSON.stringify(envelope), JSON.stringify(refs.sourceIds),
      JSON.stringify(refs.passageIds), 'pending', null, null, now);
  return { proposalId: id, status: 'pending', highRisk, pageWritten: false, steps: ['source-check', 'queued'] };
}

export interface DecideParams {
  proposalId: string;
  decision: string;
  reason?: string;
}

export interface DecideResult {
  proposalId: string;
  status: 'approved' | 'rejected';
  pageWritten: boolean;
  reason: string;
  decidedAt: number;
}

export function decideProposal(db: DbLike, config: WikiConfig, params: DecideParams, now = Date.now()): DecideResult {
  if (!params.proposalId) throw new AppError('INVALID_ARGUMENT', 'proposalId 不合法');
  if (params.decision !== 'approved' && params.decision !== 'rejected') {
    throw new AppError('INVALID_ARGUMENT', 'decision 只能是 approved / rejected');
  }
  const row = db.prepare('SELECT * FROM kb_proposals WHERE id = ?').get(params.proposalId) as {
    id: string; page_id: string; patch_json: string; source_ids_json: string;
    passage_ids_json: string; status: string;
  } | undefined;
  if (!row) throw new AppError('INVALID_ARGUMENT', '提案不存在');
  if (row.status !== 'pending') throw new AppError('INVALID_ARGUMENT', `提案已决定：${row.status}`);
  const reason = params.reason ?? '';

  if (params.decision === 'rejected') {
    db.prepare('UPDATE kb_proposals SET status = ?, reason = ?, decided_at = ? WHERE id = ?')
      .run('rejected', reason, now, row.id);
    return { proposalId: row.id, status: 'rejected', pageWritten: false, reason, decidedAt: now };
  }

  let envelope: PatchEnvelope;
  try { envelope = JSON.parse(row.patch_json) as PatchEnvelope; }
  catch { throw new AppError('INVALID_ARGUMENT', '提案内容损坏'); }
  // 合入前复核来源：资料可能在排队期间被删除，绝不把悬空引用写进页面。
  const refs = assertSourceRefs(db, JSON.parse(row.source_ids_json) as unknown,
    JSON.parse(row.passage_ids_json) as unknown, config.riskRules);
  const patch = envelope.patch ?? {};
  const title = typeof patch.title === 'string' ? patch.title : row.page_id;
  const body = typeof patch.body === 'string' ? patch.body : '';

  withTransaction(db, () => {
    const existing = db.prepare('SELECT id FROM kb_pages WHERE id = ?').get(row.page_id);
    if (existing) {
      db.prepare('UPDATE kb_pages SET title = ?, body = ?, source_ids_json = ?, passage_ids_json = ?, updated_at = ? WHERE id = ?')
        .run(title, body, JSON.stringify(refs.sourceIds), JSON.stringify(refs.passageIds), now, row.page_id);
    } else {
      db.prepare('INSERT INTO kb_pages (id, book_id, title, body, source_ids_json, passage_ids_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(row.page_id, envelope.bookId, title, body, JSON.stringify(refs.sourceIds), JSON.stringify(refs.passageIds), now);
    }
    db.prepare('UPDATE kb_proposals SET status = ?, reason = ?, decided_at = ? WHERE id = ?')
      .run('approved', reason, now, row.id);
  });
  return { proposalId: row.id, status: 'approved', pageWritten: true, reason, decidedAt: now };
}
