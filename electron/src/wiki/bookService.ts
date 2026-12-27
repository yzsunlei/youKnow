/**
 * 多知识库与页面 / 提案 / skill 索引的只读视图 + 最小写入口。
 * 写页唯一入口是 proposeUpdate 的 approved 分支；本文件不提供直接改 kb_pages 的公开方法。
 */
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import type { WikiSkillConfig } from './wikiConfig.js';

interface BookRow { id: string; workspace_id: string; name: string; created_at: number | null }
interface PageRow {
  id: string; book_id: string; title: string; body: string;
  source_ids_json: string; passage_ids_json: string; updated_at: number | null;
}
interface ProposalRow {
  id: string; page_id: string; patch_json: string; source_ids_json: string;
  passage_ids_json: string; status: string; reason: string | null;
  decided_at: number | null; created_at: number | null;
}
interface SkillRow {
  id: string; scope: string; path: string; priority: number; enabled: number; created_at: number | null;
}

export function ensureWorkspace(db: DbLike, workspaceId: string, now: number): void {
  db.prepare('INSERT OR IGNORE INTO workspaces (id, name, root_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(workspaceId, workspaceId, '', now, now);
}

/** 幂等建库：同名同 id 不重复写；workspace 先确保存在。 */
export function ensureBook(
  db: DbLike,
  input: { id: string; name: string; workspaceId: string },
  now = Date.now(),
): BookRow {
  if (!/^[a-z][a-z0-9-]*$/.test(input.id) || !input.name.trim()) {
    throw new AppError('INVALID_ARGUMENT', '知识库 id / name 不合法');
  }
  ensureWorkspace(db, input.workspaceId, now);
  db.prepare('INSERT OR IGNORE INTO kb_books (id, workspace_id, name, created_at) VALUES (?, ?, ?, ?)')
    .run(input.id, input.workspaceId, input.name, now);
  return db.prepare('SELECT * FROM kb_books WHERE id = ?').get(input.id) as BookRow;
}

export function listBooks(db: DbLike, workspaceId = 'default'): BookRow[] {
  return db.prepare('SELECT * FROM kb_books WHERE workspace_id = ? ORDER BY created_at, id').all(workspaceId) as BookRow[];
}

export function listPages(db: DbLike, bookId?: string): PageRow[] {
  const rows = bookId
    ? db.prepare('SELECT * FROM kb_pages WHERE book_id = ? ORDER BY updated_at, id').all(bookId)
    : db.prepare('SELECT * FROM kb_pages ORDER BY updated_at, id').all();
  return rows as PageRow[];
}

export function listProposals(db: DbLike, status?: string): ProposalRow[] {
  const rows = status
    ? db.prepare('SELECT * FROM kb_proposals WHERE status = ? ORDER BY created_at, id').all(status)
    : db.prepare('SELECT * FROM kb_proposals ORDER BY created_at, id').all();
  return rows as ProposalRow[];
}

export interface ProposalView {
  id: string; pageId: string; status: string; reason: string | null;
  decidedAt: number | null; createdAt: number | null;
  sourceIds: string[]; passageIds: string[];
  patch: Record<string, unknown>;
  highRisk: boolean;
}

function parseArray(text: string): string[] {
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}

export function toProposalView(row: ProposalRow): ProposalView {
  let patch: Record<string, unknown> = {};
  try { patch = JSON.parse(row.patch_json) as Record<string, unknown>; } catch { patch = {}; }
  return {
    id: row.id, pageId: row.page_id, status: row.status, reason: row.reason,
    decidedAt: row.decided_at, createdAt: row.created_at,
    sourceIds: parseArray(row.source_ids_json), passageIds: parseArray(row.passage_ids_json),
    patch, highRisk: patch.highRisk === true,
  };
}

/** ctx.skills 手册索引只追加同步；已有条目被改写即拒绝，与提示词版本纪律一致。 */
export function syncSkills(db: DbLike, skills: readonly WikiSkillConfig[], now = Date.now()): void {
  for (const skill of skills) {
    const existing = db.prepare('SELECT path, priority, enabled FROM skill_index WHERE id = ?')
      .get(skill.id) as { path: string; priority: number; enabled: number } | undefined;
    if (!existing) {
      db.prepare('INSERT INTO skill_index (id, scope, path, priority, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(skill.id, skill.scope, skill.path, skill.priority, skill.enabled ? 1 : 0, now);
    } else if (existing.path !== skill.path || existing.priority !== skill.priority
      || existing.enabled !== (skill.enabled ? 1 : 0)) {
      throw new AppError('INVALID_ARGUMENT', `skill 索引已有版本被改写：${skill.id}`);
    }
  }
}

export function listSkills(db: DbLike): SkillRow[] {
  return db.prepare('SELECT * FROM skill_index ORDER BY priority, id').all() as SkillRow[];
}

export interface WikiSnapshot {
  books: BookRow[];
  pages: PageRow[];
  proposals: ProposalView[];
  skills: SkillRow[];
}

export function wikiSnapshot(db: DbLike, workspaceId = 'default'): WikiSnapshot {
  const books = listBooks(db, workspaceId);
  const ids = new Set(books.map((b) => b.id));
  const pages = listPages(db).filter((p) => ids.has(p.book_id));
  // 审核队列必须包含尚未写页的 pending 提案，因此不过滤已有页面。
  return { books, pages, proposals: listProposals(db).map(toProposalView), skills: listSkills(db) };
}
