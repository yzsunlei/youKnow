import { createHash } from 'node:crypto';
import type { DbLike } from '../db/connection.js';
import type { ErrorCode } from '../server/errors.js';

/** 会话日志与业务库的唯一交接面：只存指针 / 指纹 / 事件数 / 同步时间，不存事件正文。 */
export const SESSION_INDEX_COLUMNS = [
  'session_id', 'dsh_version', 'profile', 'log_path', 'log_fingerprint', 'event_count', 'synced_at',
] as const;

/** 明确禁止人工补写会话日志：冲突时以日志为准，只重建派生视图。 */
export const MANUAL_LOG_WRITE_FORBIDDEN = true;

export interface SessionSyncInput {
  sessionId: string;
  workspaceId: string;
  dshVersion: string;
  profile: string;
  logPath: string;
  /** 原始 JSONL 文本，仅用于计算指纹，不入库。 */
  logText: string;
  eventCount: number;
  lastSeq?: number;
  syncedAt: number;
}

export interface SyncResult {
  ok: boolean;
  errCode: 0 | ErrorCode;
  fingerprint: string;
  warning?: string;
}

export function fingerprint(logText: string): string {
  return createHash('sha256').update(logText, 'utf8').digest('hex');
}

export function syncSession(db: DbLike, input: SessionSyncInput): SyncResult {
  const fp = fingerprint(input.logText);
  const existing = db.prepare('SELECT * FROM session_index WHERE session_id = ?').get(input.sessionId) as
    | { id: string; log_fingerprint: string | null }
    | undefined;

  const conflict = existing !== undefined && existing.log_fingerprint !== null && existing.log_fingerprint !== fp;
  const columns = SESSION_INDEX_COLUMNS.join(', ');
  const placeholders = SESSION_INDEX_COLUMNS.map(() => '?').join(', ');
  const values = [
    input.sessionId, input.dshVersion, input.profile, input.logPath, fp, input.eventCount, input.syncedAt,
  ];

  if (existing) {
    db.prepare(`UPDATE session_index SET ${SESSION_INDEX_COLUMNS.map((c) => `${c} = ?`).join(', ')} WHERE session_id = ?`)
      .run(...values, input.sessionId);
  } else {
    db.prepare(`INSERT INTO session_index (id, workspace_id, last_seq, ${columns}) VALUES (?, ?, ?, ${placeholders})`)
      .run(`si-${input.sessionId}`, input.workspaceId, input.lastSeq ?? null, ...values);
  }

  if (conflict) {
    return {
      ok: false,
      errCode: 'SESSION_LOG_CONFLICT',
      fingerprint: fp,
      warning: '会话日志与索引不一致，已以日志为准重建派生视图；不允许人工补写日志',
    };
  }
  return { ok: true, errCode: 0, fingerprint: fp };
}

/** 断言交接面字段未被扩展（防止有人把事件正文写进业务库）。 */
export function assertNoEventBody(row: Record<string, unknown>): void {
  const forbidden = ['messages', 'events', 'body', 'content', 'transcript', 'text'];
  const found = forbidden.filter((k) => k in row);
  if (found.length) throw new Error(`session_index 不得存事件正文字段：${found.join(', ')}`);
}
