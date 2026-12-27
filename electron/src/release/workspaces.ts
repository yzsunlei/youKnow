/**
 * M6 多工作区：workspaces.is_active 单事务切换，会话目录按工作区隔离；
 * session_index 归属校验防止跨工作区会话混读，不改动会话日志真源。
 */
import path from 'node:path';
import { withTransaction, type DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import type { ReleaseConfig } from './releaseConfig.js';

export interface WorkspaceRow {
  id: string;
  name: string;
  rootPath: string;
  isActive: boolean;
}

interface RawWorkspace {
  id: string; name: string; root_path: string; is_active: number;
}

function toRow(r: RawWorkspace): WorkspaceRow {
  return { id: r.id, name: r.name, rootPath: r.root_path, isActive: r.is_active === 1 };
}

export function listWorkspaces(db: DbLike): WorkspaceRow[] {
  const rows = db.prepare('SELECT id, name, root_path, is_active FROM workspaces ORDER BY id').all() as RawWorkspace[];
  return rows.map(toRow);
}

export function activeWorkspace(db: DbLike): WorkspaceRow | null {
  const r = db.prepare('SELECT id, name, root_path, is_active FROM workspaces WHERE is_active = 1').get() as
    | RawWorkspace | undefined;
  return r ? toRow(r) : null;
}

/** 会话目录归属：每个工作区独立目录，不共用 $DSH_HOME/sessions 根下的日志文件。 */
export function sessionHomeFor(config: ReleaseConfig, workspaceId: string): string {
  if (!/^[a-z][a-z0-9-]*$/.test(workspaceId)) throw new AppError('INVALID_ARGUMENT', '工作区 id 不规范');
  return config.workspaces.sessionHomeTemplate.replace('<workspace>', workspaceId);
}

export function sessionHomeAbsolute(sessionsRoot: string, config: ReleaseConfig, workspaceId: string): string {
  return path.join(sessionsRoot, sessionHomeFor(config, workspaceId));
}

/** 单事务切换：清空其余 is_active 再置目标，失败回滚不产生多活动工作区。 */
export function switchWorkspace(db: DbLike, config: ReleaseConfig, workspaceId: string): WorkspaceRow {
  const target = db.prepare('SELECT id, name, root_path, is_active FROM workspaces WHERE id = ?')
    .get(workspaceId) as RawWorkspace | undefined;
  if (!target) throw new AppError('INVALID_ARGUMENT', '工作区不存在');
  withTransaction(db, () => {
    db.prepare('UPDATE workspaces SET is_active = 0').run();
    db.prepare('UPDATE workspaces SET is_active = 1 WHERE id = ?').run(workspaceId);
  });
  return { id: target.id, name: target.name, rootPath: target.root_path, isActive: true };
}

/** 会话归属校验：不一致返回 WORKSPACE_MISMATCH，绝不跨工作区读日志。 */
export function assertSessionOwnership(db: DbLike, workspaceId: string, sessionId: string): void {
  const r = db.prepare('SELECT workspace_id FROM session_index WHERE session_id = ?').get(sessionId) as
    | { workspace_id: string } | undefined;
  if (!r) throw new AppError('INVALID_ARGUMENT', '会话索引不存在');
  if (r.workspace_id !== workspaceId) throw new AppError('WORKSPACE_MISMATCH');
}
