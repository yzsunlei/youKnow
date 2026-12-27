import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { syncSession } from '../electron/src/bridge/sessionLogSync.js';
import { loadReleaseConfig } from '../electron/src/release/releaseConfig.js';
import {
  activeWorkspace, assertSessionOwnership, listWorkspaces, sessionHomeFor, switchWorkspace,
} from '../electron/src/release/workspaces.js';
import { listTrash, moveToTrash, restoreFromTrash } from '../electron/src/release/recycleBin.js';
import { listSettings } from '../electron/src/release/settingsStore.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function codeOf(fn: () => unknown): string {
  try { fn(); return ''; } catch (e) { return (e as { code?: string }).code ?? ''; }
}

function assemble() {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  const config = loadReleaseConfig(root);
  for (const [id, name, active] of [['ws-main', '主', 1], ['ws-other', '次', 0]]) {
    db.prepare('INSERT INTO workspaces (id, name, root_path, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, name, `D:\\ws\\${id}`, active, 1700000000000, 1700000000000);
  }
  syncSession(db, {
    sessionId: 's-1', workspaceId: 'ws-main', dshVersion: '0.2.2-rc.5', profile: 'youknow',
    logPath: 'sessions/ws-main/s-1.jsonl', logText: '{}\n', eventCount: 1, syncedAt: 1700000000000,
  });
  return { db, config };
}

describe('10 多工作区归属与软删除回收站', () => {
  it('单事务切换 is_active，会话目录按工作区隔离', () => {
    const { db, config } = assemble();
    expect(activeWorkspace(db)?.id).toBe('ws-main');
    expect(sessionHomeFor(config, 'ws-main')).toBe('sessions/ws-main');
    const row = switchWorkspace(db, config, 'ws-other');
    expect(row).toMatchObject({ id: 'ws-other', isActive: true });
    expect(listWorkspaces(db).filter((w) => w.isActive)).toHaveLength(1);
    expect(activeWorkspace(db)?.id).toBe('ws-other');
    expect(codeOf(() => switchWorkspace(db, config, 'missing'))).toBe('INVALID_ARGUMENT');
    expect(codeOf(() => sessionHomeFor(config, '../escape'))).toBe('INVALID_ARGUMENT');
    db.close();
  });

  it('跨工作区会话读取返回 WORKSPACE_MISMATCH，不出现混读', () => {
    const { db, config } = assemble();
    expect(() => assertSessionOwnership(db, 'ws-main', 's-1')).not.toThrow();
    expect(codeOf(() => assertSessionOwnership(db, 'ws-other', 's-1'))).toBe('WORKSPACE_MISMATCH');
    expect(codeOf(() => assertSessionOwnership(db, 'ws-main', 'unknown'))).toBe('INVALID_ARGUMENT');
    switchWorkspace(db, config, 'ws-other');
    expect(codeOf(() => assertSessionOwnership(db, 'ws-other', 's-1'))).toBe('WORKSPACE_MISMATCH');
    db.close();
  });

  it('回收站是软删除：只登记引用，不删业务行与会话日志', () => {
    const { db, config } = assemble();
    db.prepare('INSERT INTO notes (id, workspace_id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('n1', 'ws-main', '笔记', '正文', 1700000000000, 1700000000000);
    expect(listTrash(db, config)).toEqual([]);
    const item = moveToTrash(db, config,
      { id: 'tr-1', kind: 'note', refId: 'n1', title: '笔记' }, () => 1700000000001);
    expect(item.deletedAt).toBe(1700000000001);
    expect(listTrash(db, config)).toHaveLength(1);
    expect(listSettings(db, config).map((r) => r.key)).toContain('recycle-bin');
    expect(db.prepare('SELECT title FROM notes WHERE id = ?').get('n1')).toEqual({ title: '笔记' });
    expect((db.prepare('SELECT COUNT(*) AS n FROM session_index').get() as { n: number }).n).toBe(1);
    expect(codeOf(() => moveToTrash(db, config,
      { id: 'tr-2', kind: 'note', refId: 'n1', title: '重复' }))).toBe('INVALID_ARGUMENT');
    expect(restoreFromTrash(db, config, 'missing')).toBeNull();
    expect(restoreFromTrash(db, config, 'tr-1')?.refId).toBe('n1');
    expect(listTrash(db, config)).toEqual([]);
    db.close();
  });
});
