/**
 * 笔记（规格 04 §4.2）：业务事实只在 better-sqlite3，不改会话日志。
 * 压缩遮蔽 / fork / 日志冲突重建都不会触碰 notes 表，session_id 关联保持稳定。
 */
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';

export interface NoteInput {
  id?: string;
  workspaceId: string;
  title: string;
  body: string;
  sessionId?: string;
  now?: number;
}

export interface NoteRow {
  id: string;
  workspaceId: string;
  title: string;
  body: string;
  sessionId: string | null;
  createdAt: number;
  updatedAt: number;
}

function map(row: Record<string, unknown>): NoteRow {
  return {
    id: String(row.id), workspaceId: String(row.workspace_id), title: String(row.title),
    body: String(row.body), sessionId: row.session_id === null ? null : String(row.session_id),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  };
}

/** upsert：新建或更新同一 id；只写 notes 表。 */
export function saveNote(db: DbLike, input: NoteInput): { noteId: string } {
  if (!input.workspaceId || !input.title.trim() || typeof input.body !== 'string') {
    throw new AppError('INVALID_ARGUMENT', '笔记 workspaceId / title / body 不合法');
  }
  const now = input.now ?? Date.now();
  const noteId = input.id ?? `note-${now}-${Math.random().toString(36).slice(2, 8)}`;
  const existing = db.prepare('SELECT created_at FROM notes WHERE id = ?').get(noteId) as
    | { created_at: number } | undefined;
  if (existing) {
    db.prepare('UPDATE notes SET workspace_id = ?, title = ?, body = ?, session_id = ?, updated_at = ? WHERE id = ?')
      .run(input.workspaceId, input.title, input.body, input.sessionId ?? null, now, noteId);
  } else {
    db.prepare('INSERT INTO notes (id, workspace_id, title, body, session_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(noteId, input.workspaceId, input.title, input.body, input.sessionId ?? null, now, now);
  }
  return { noteId };
}

export function listNotes(db: DbLike, workspaceId: string): NoteRow[] {
  const rows = db.prepare('SELECT * FROM notes WHERE workspace_id = ? ORDER BY updated_at DESC')
    .all(workspaceId) as Record<string, unknown>[];
  return rows.map(map);
}

export function getNote(db: DbLike, noteId: string): NoteRow | null {
  const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId) as Record<string, unknown> | undefined;
  return row ? map(row) : null;
}
