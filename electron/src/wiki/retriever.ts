/**
 * 三档检索的原子步骤：词面扫描 → 相邻切块扩窗 → citation 锚点回指。
 * 三档的挂载组合由 harness/plugins/wiki.json 的 tiers 与 patch 的 wikiTiers 整块决定；
 * 本文件不含 switch(tier)，每档按配置里的 plugins 序列依次经 02 的 waterfall 执行。
 */
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import { chunkRows, rowsToCitations, type ChunkRow } from './citation.js';
import type { RetrievalState } from './contextPack.js';

const CHUNK_SELECT = 'SELECT c.id, c.source_id, c.seq, c.text, c.anchor, s.title, s.workspace_id '
  + 'FROM document_chunks c JOIN source_files s ON s.id = c.source_id';

function scoreText(text: string, query: string): number {
  const lower = text.toLowerCase();
  return query.toLowerCase().split(/[\s,，。、；;：:]+/).filter(Boolean)
    .reduce((acc, token) => acc + (lower.includes(token) ? 1 : 0), 0);
}

/** bookId 只作范围标签：校验知识库存在，来源仍复用 04 的 document_chunks，不新造关联表。 */
function assertBook(db: DbLike, bookId: string, workspaceId: string): void {
  if (!bookId) return;
  const row = db.prepare('SELECT id, workspace_id FROM kb_books WHERE id = ?').get(bookId) as
    { id: string; workspace_id: string } | undefined;
  if (!row || row.workspace_id !== workspaceId) throw new AppError('INVALID_ARGUMENT', `知识库不存在：${bookId}`);
}

export function lexicalScan(db: DbLike, state: RetrievalState): RetrievalState {
  if (!state.query.trim()) throw new AppError('INVALID_ARGUMENT', 'query 不能为空');
  if (state.bookId) assertBook(db, state.bookId, state.workspaceId);
  const rows = db.prepare(`${CHUNK_SELECT} WHERE s.workspace_id = ?`).all(state.workspaceId) as ChunkRow[];
  const ranked = rows
    .map((row) => ({ row, s: scoreText(row.text, state.query) }))
    .sort((a, b) => b.s - a.s || a.row.seq - b.row.seq || a.row.id.localeCompare(b.row.id))
    .slice(0, state.limit)
    .map(({ row }) => row);
  return { ...state, rows: ranked, steps: [...state.steps, 'lexical-scan'] };
}

/** 同一来源的相邻 seq 扩窗；按 id 去重且总条数不超过档位 limit。 */
export function expandNeighbours(db: DbLike, state: RetrievalState): RetrievalState {
  if (!state.rows.length) return { ...state, steps: [...state.steps, 'context-expand'] };
  const wanted = new Set<string>();
  for (const row of state.rows) {
    const neighbours = db.prepare(`${CHUNK_SELECT} WHERE c.source_id = ? AND c.seq IN (?, ?)`)
      .all(row.source_id, row.seq - 1, row.seq + 1) as ChunkRow[];
    for (const n of neighbours) wanted.add(n.id);
  }
  const seen = new Set(state.rows.map((r) => r.id));
  const additions = chunkRows(db, [...wanted].filter((id) => !seen.has(id)))
    .sort((a, b) => a.seq - b.seq || a.id.localeCompare(b.id))
    .slice(0, Math.max(0, state.limit - state.rows.length));
  return { ...state, rows: [...state.rows, ...additions], steps: [...state.steps, 'context-expand'] };
}

/** 锚点回指：按已选切块生成 citations，逐条校验能定位到来源与切块。 */
export function citationAnchor(db: DbLike, state: RetrievalState): RetrievalState {
  const citations = rowsToCitations(state.rows);
  // 复核每条锚点都可回指；悬空引用不静默通过。
  const resolved = citations.length ? chunkRows(db, citations.map((c) => c.passageId)) : [];
  if (resolved.length !== citations.length) {
    throw new AppError('INVALID_ARGUMENT', 'citation 锚点无法回指到业务库切块');
  }
  return {
    ...state, citations, citationsResolved: true,
    steps: [...state.steps, 'citation-anchor'],
  };
}
