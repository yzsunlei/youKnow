import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assertVersionGuard, appliedVersions, loadMigrations, runMigrations } from '../electron/src/db/migrations.js';
import { createRepositories } from '../electron/src/db/repositories.js';
import { AppError } from '../electron/src/server/errors.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');
const migrationsDir = path.join(root, 'db', 'migrations');
const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-mig-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('迁移框架（真实 SQLite 演练）', () => {
  it('MIGRATIONS 索引按 v001 起连续递增', () => {
    const list = loadMigrations(migrationsDir);
    expect(list.map((m) => m.version)).toEqual(['v001', 'v002', 'v003', 'v004']);
    expect(list[0]?.file).toBe('v001_base.sql');
  });

  it('顺序执行 4 步、每步独立事务、迁移前自动备份', () => {
    const d = tmp();
    const dbFile = path.join(d, 'youknow.db');
    fs.writeFileSync(dbFile, '');
    const db = createSqliteDriver(dbFile);
    let tick = 1700000000000;
    const result = runMigrations({ db, migrationsDir, backupDir: path.join(d, 'backup'), dbPath: dbFile, now: () => ++tick });
    expect(result.applied).toEqual(['v001', 'v002', 'v003', 'v004']);
    expect(result.fromVersion).toBe('v000');
    expect(result.toVersion).toBe('v004');
    expect(appliedVersions(db)).toEqual(['v001', 'v002', 'v003', 'v004']);
    expect(result.backupPaths).toHaveLength(4);
    for (const p of result.backupPaths) {
      expect(p).toMatch(/youknow-v\d{3}-\d+\.sqlite$/);
      expect(fs.existsSync(p)).toBe(true);
    }
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[])
      .map((r) => r.name);
    expect(tables).toContain('session_index');
    expect(tables).toContain('audit_log');
    expect(tables).toContain('kb_proposals');
    expect(tables).toContain('settings');
    db.close();
  });

  it('重复执行不重复迁移', () => {
    const db = createSqliteDriver();
    runMigrations({ db, migrationsDir, backupDir: tmp() });
    expect(runMigrations({ db, migrationsDir, backupDir: tmp() }).applied).toEqual([]);
    db.close();
  });

  it('schema_migrations 高于代码支持时拒绝写入并给出可操作提示', () => {
    const db = createSqliteDriver();
    runMigrations({ db, migrationsDir, backupDir: tmp() });
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run('v099', Date.now());
    expect(() => assertVersionGuard(db, loadMigrations(migrationsDir))).toThrow(AppError);
    try {
      assertVersionGuard(db, loadMigrations(migrationsDir));
    } catch (e) {
      expect((e as AppError).code).toBe('SCHEMA_VERSION_TOO_HIGH');
      expect((e as Error).message).toContain('升级程序');
    }
    db.close();
  });

  it('某步失败时事务回滚，不留下半步状态，备份仍存在', () => {
    const d = tmp();
    const badDir = path.join(d, 'migrations');
    fs.mkdirSync(badDir, { recursive: true });
    fs.copyFileSync(path.join(migrationsDir, 'v001_base.sql'), path.join(badDir, 'v001_base.sql'));
    fs.writeFileSync(path.join(badDir, 'v002_broken.sql'), 'THIS IS NOT VALID SQL;');
    fs.writeFileSync(path.join(badDir, 'MIGRATIONS.json'), JSON.stringify({ versions: ['v001_base.sql', 'v002_broken.sql'] }));
    const dbFile = path.join(d, 'youknow.db');
    fs.writeFileSync(dbFile, '');
    const db = createSqliteDriver(dbFile);
    expect(() => runMigrations({ db, migrationsDir: badDir, backupDir: path.join(d, 'backup'), dbPath: dbFile })).toThrow();
    expect(appliedVersions(db)).toEqual(['v001']);
    expect(fs.readdirSync(path.join(d, 'backup'))).toHaveLength(2);
    db.close();
  });

  it('业务表经 Repository 访问，参数化查询防注入', () => {
    const db = createSqliteDriver();
    runMigrations({ db, migrationsDir, backupDir: tmp() });
    const repos = createRepositories(db);
    repos.workspaces.insert({ id: 'w1', name: '默认', root_path: 'D:\\ws', created_at: 1700000000000 });
    repos.notes.insert({ id: 'n1', workspace_id: 'w1', title: '笔记', body: '正文', created_at: 1700000000000 });
    expect(repos.notes.findById('n1')?.title).toBe('笔记');
    expect(repos.notes.list({ column: 'workspace_id', value: 'w1' })).toHaveLength(1);
    expect(() => repos.notes.list({ column: 'id; DROP TABLE notes', value: 'x' })).toThrow('非法列名');
    expect(() => new (repos.notes.constructor as new (db: unknown, t: string) => unknown)(db, 'sqlite_master')).toThrow();
    db.close();
  });
});
