import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { syncSession } from '../electron/src/bridge/sessionLogSync.js';
import { createFullBackup, readBackupManifest, restoreFullBackup, verifyFullBackup, type BackupPaths } from '../electron/src/release/fullBackup.js';
import { loadReleaseConfig } from '../electron/src/release/releaseConfig.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');
const dirs: string[] = [];
const logText = '{"type":"user_message","seq":1,"text":"事件溯源"}\n{"type":"assistant_message","seq":2,"text":"日志即真源"}\n';

function codeOf(fn: () => unknown): string {
  try { fn(); return ''; } catch (e) { return (e as { code?: string }).code ?? ''; }
}

function fixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-backup-'));
  dirs.push(tmp);
  const workspaceDir = path.join(tmp, 'workspace');
  const sessionsDir = path.join(workspaceDir, 'sessions');
  const backupDir = path.join(workspaceDir, 'backup');
  fs.mkdirSync(sessionsDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });
  const dbPath = path.join(workspaceDir, 'youknow.db');
  fs.writeFileSync(dbPath, '');
  const db = createSqliteDriver(dbPath);
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir, dbPath });
  const logPath = path.join(sessionsDir, 'session-1.jsonl');
  fs.writeFileSync(logPath, logText);
  syncSession(db, {
    sessionId: 's-1', workspaceId: 'ws-main', dshVersion: '0.2.2-rc.5', profile: 'youknow',
    logPath, logText, eventCount: 2, syncedAt: 1700000000000,
  });
  const paths: BackupPaths = { dbPath, sessionsDir, backupDir };
  const config = loadReleaseConfig(root);
  return { tmp, db, paths, config, logPath };
}

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('10 全量备份、指纹校验与恢复演练', () => {
  it('备份包含业务库 + 会话日志目录 + 索引指纹清单，校验可通过', () => {
    const { db, paths, config } = fixture();
    const result = createFullBackup(db, config, paths, () => 1700000001000);
    expect(result.name).toBe('youknow-full-1700000001000');
    const m = readBackupManifest(result.manifestPath);
    expect(m.schemaVersion).toBe('backup-1');
    expect(m.source).toBe('local-seam');
    expect(m.db.file).toBe('youknow.db');
    expect(m.sessions).toHaveLength(1);
    expect(m.sessions[0]?.file).toBe('session-1.jsonl');
    expect(m.sessions[0]?.fingerprint).toHaveLength(64);
    expect(m.indexes).toEqual([{ sessionId: 's-1', logPath: 'session-1.jsonl', logFingerprint: m.sessions[0]?.fingerprint }]);
    expect(fs.existsSync(path.join(result.dir, 'sessions', 'session-1.jsonl'))).toBe(true);
    expect(fs.existsSync(path.join(result.dir, 'youknow.db'))).toBe(true);
    const verify = verifyFullBackup(result.manifestPath, db);
    expect(verify).toMatchObject({ ok: true, checkedSessions: 1, checkedIndexes: 1, comparedWithDb: true });
    db.close();
  });

  it('篡改会话日志或污染索引指纹返回 BACKUP_VERIFY_FAILED', () => {
    const { db, paths, config } = fixture();
    const result = createFullBackup(db, config, paths, () => 1700000002000);
    const backupLog = path.join(result.dir, 'sessions', 'session-1.jsonl');
    fs.writeFileSync(backupLog, `${logText}{"type":"tampered"}\n`);
    expect(codeOf(() => verifyFullBackup(result.manifestPath, db))).toBe('BACKUP_VERIFY_FAILED');
    fs.writeFileSync(backupLog, logText);
    expect(verifyFullBackup(result.manifestPath, db).ok).toBe(true);
    db.prepare("UPDATE session_index SET log_fingerprint = 'stale' WHERE session_id = 's-1'").run();
    expect(codeOf(() => verifyFullBackup(result.manifestPath, db))).toBe('BACKUP_VERIFY_FAILED');
    db.close();
  });

  it('恢复前保护性备份、只接受合法备份名，恢复后重开库可再校验指纹', () => {
    const { db, paths, config } = fixture();
    const result = createFullBackup(db, config, paths, () => 1700000003000);
    expect(codeOf(() => restoreFullBackup(config, paths, '../escape', () => 1700000004000))).toBe('INVALID_ARGUMENT');
    expect(codeOf(() => restoreFullBackup(config, paths, 'youknow-full-not-a-number', () => 1700000004000))).toBe('INVALID_ARGUMENT');
    db.prepare("UPDATE session_index SET log_fingerprint = 'stale' WHERE session_id = 's-1'").run();
    db.close();
    const restored = restoreFullBackup(config, paths, result.name, () => 1700000004000);
    expect(restored.dbRestored).toBe(true);
    expect(restored.sessionsRestored).toEqual(['session-1.jsonl']);
    expect(restored.protectiveBackup).toMatch(/youknow-prerestore-\d+\.sqlite$/);
    expect(fs.existsSync(restored.protectiveBackup as string)).toBe(true);
    const reopened = createSqliteDriver(paths.dbPath);
    expect(verifyFullBackup(result.manifestPath, reopened).comparedWithDb).toBe(true);
    reopened.close();
  });
});
