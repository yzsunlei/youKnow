/**
 * M6 全量备份与恢复：业务库 + 会话日志目录一起纳入备份范围。
 * 会话日志是留痕真源，session_index 只存指针与指纹；恢复后用日志内容重算指纹与索引比对，可举证校验。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import { fingerprint } from '../bridge/sessionLogSync.js';
import type { ReleaseConfig } from './releaseConfig.js';

export interface BackupPaths {
  dbPath: string;
  sessionsDir: string;
  backupDir: string;
}

export interface BackupFileEntry {
  file: string;
  sha256: string;
  fingerprint: string;
  bytes: number;
}

export interface BackupIndexEntry {
  sessionId: string;
  logPath: string;
  logFingerprint: string | null;
}

export interface BackupManifest {
  schemaVersion: 'backup-1';
  name: string;
  createdAt: number;
  source: 'local-seam';
  sessionsDir: string;
  db: { file: string; sha256: string; bytes: number };
  sessions: BackupFileEntry[];
  indexes: BackupIndexEntry[];
}

export interface BackupResult {
  name: string;
  dir: string;
  manifestPath: string;
  manifest: BackupManifest;
}

interface IndexRow { session_id: string; log_path: string | null; log_fingerprint: string | null }

function sha256Of(file: string): string {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function sessionFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.jsonl')).map((e) => e.name).sort();
}

/** 全量备份：db + sessions 单层 JSONL + 索引指针清单，全部落在一个带时间戳的备份目录。 */
export function createFullBackup(
  db: DbLike, config: ReleaseConfig, paths: BackupPaths, now: () => number = () => Date.now(),
): BackupResult {
  const ts = now();
  const name = `${config.backup.namePrefix}-${ts}`;
  const dir = path.join(paths.backupDir, name);
  fs.mkdirSync(dir, { recursive: true });

  const dbTarget = path.join(dir, config.backup.dbFile);
  if (fs.existsSync(paths.dbPath)) fs.copyFileSync(paths.dbPath, dbTarget);
  else fs.writeFileSync(dbTarget, '');

  const targetSessions = path.join(dir, config.backup.sessionsDir);
  fs.mkdirSync(targetSessions, { recursive: true });
  const sessions: BackupFileEntry[] = [];
  for (const file of sessionFiles(paths.sessionsDir)) {
    const src = path.join(paths.sessionsDir, file);
    const dest = path.join(targetSessions, file);
    fs.copyFileSync(src, dest);
    const text = fs.readFileSync(dest, 'utf8');
    sessions.push({ file, sha256: sha256Of(dest), fingerprint: fingerprint(text), bytes: Buffer.byteLength(text, 'utf8') });
  }

  const indexes: BackupIndexEntry[] = (db.prepare(
    'SELECT session_id, log_path, log_fingerprint FROM session_index ORDER BY session_id',
  ).all() as IndexRow[]).map((r) => ({
    sessionId: r.session_id,
    logPath: r.log_path ? path.basename(r.log_path) : '',
    logFingerprint: r.log_fingerprint,
  }));

  const manifest: BackupManifest = {
    schemaVersion: 'backup-1', name, createdAt: ts, source: 'local-seam',
    sessionsDir: config.backup.sessionsDir,
    db: { file: config.backup.dbFile, sha256: sha256Of(dbTarget), bytes: fs.statSync(dbTarget).size },
    sessions, indexes,
  };
  const manifestPath = path.join(dir, config.backup.manifest);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return { name, dir, manifestPath, manifest };
}

export function readBackupManifest(manifestPath: string): BackupManifest {
  if (!fs.existsSync(manifestPath)) throw new AppError('BACKUP_VERIFY_FAILED', '备份清单缺失');
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest;
  if (m.schemaVersion !== 'backup-1') throw new AppError('BACKUP_VERIFY_FAILED', '备份清单版本不支持');
  return m;
}

export interface VerifyResult {
  ok: true;
  checkedSessions: number;
  checkedIndexes: number;
  comparedWithDb: boolean;
  note: string;
}

/** 内部一致性 + 可选与当前业务库的 session_index 指纹比对；不一致一律拒绝恢复。 */
export function verifyFullBackup(manifestPath: string, db?: DbLike): VerifyResult {
  const m = readBackupManifest(manifestPath);
  const dir = path.dirname(manifestPath);
  const dbFile = path.join(dir, m.db.file);
  if (!fs.existsSync(dbFile) || sha256Of(dbFile) !== m.db.sha256) {
    throw new AppError('BACKUP_VERIFY_FAILED', '备份业务库校验和不匹配');
  }
  const sessionDir = path.join(dir, m.sessionsDir);
  const byName = new Map(m.sessions.map((s) => [s.file, s]));
  for (const [file, entry] of byName) {
    const target = path.join(sessionDir, file);
    if (!fs.existsSync(target)) throw new AppError('BACKUP_VERIFY_FAILED', `备份会话日志缺失：${file}`);
    const text = fs.readFileSync(target, 'utf8');
    if (sha256Of(target) !== entry.sha256 || fingerprint(text) !== entry.fingerprint) {
      throw new AppError('BACKUP_VERIFY_FAILED', `备份会话日志指纹不匹配：${file}`);
    }
  }
  for (const idx of m.indexes) {
    if (!idx.logPath || !idx.logFingerprint) continue;
    const entry = byName.get(idx.logPath);
    if (!entry || entry.fingerprint !== idx.logFingerprint) {
      throw new AppError('BACKUP_VERIFY_FAILED', `会话索引与日志指纹不一致：${idx.sessionId}`);
    }
  }
  let comparedWithDb = false;
  if (db) {
    const rows = db.prepare('SELECT session_id, log_fingerprint FROM session_index ORDER BY session_id').all() as
      { session_id: string; log_fingerprint: string | null }[];
    for (const row of rows) {
      const idx = m.indexes.find((i) => i.sessionId === row.session_id);
      if (!idx || idx.logFingerprint !== row.log_fingerprint) {
        throw new AppError('BACKUP_VERIFY_FAILED', `恢复后 session_index 与备份指纹不一致：${row.session_id}`);
      }
    }
    comparedWithDb = true;
  }
  return {
    ok: true,
    checkedSessions: m.sessions.length,
    checkedIndexes: m.indexes.length,
    comparedWithDb,
    note: '业务库与会话日志一起纳入备份；指纹以会话日志内容为准，不以索引补写日志',
  };
}

export interface RestoreResult {
  name: string;
  dbRestored: boolean;
  sessionsRestored: string[];
  protectiveBackup: string | null;
}

/** 恢复前先做保护性备份；只接受备份目录下的合法名称，拒绝任意路径 / 目录穿越。 */
export function restoreFullBackup(
  config: ReleaseConfig, paths: BackupPaths, name: string, now: () => number = () => Date.now(),
): RestoreResult {
  if (!new RegExp(`^${config.backup.namePrefix}-\\d+$`).test(name)) {
    throw new AppError('INVALID_ARGUMENT', '备份名称不合法');
  }
  const dir = path.join(paths.backupDir, name);
  const manifestPath = path.join(dir, config.backup.manifest);
  const m = readBackupManifest(manifestPath);
  verifyFullBackup(manifestPath);

  let protectiveBackup: string | null = null;
  if (fs.existsSync(paths.dbPath)) {
    fs.mkdirSync(paths.backupDir, { recursive: true });
    protectiveBackup = path.join(paths.backupDir, `youknow-prerestore-${now()}.sqlite`);
    fs.copyFileSync(paths.dbPath, protectiveBackup);
  }
  fs.mkdirSync(path.dirname(paths.dbPath), { recursive: true });
  fs.copyFileSync(path.join(dir, m.db.file), paths.dbPath);
  fs.mkdirSync(paths.sessionsDir, { recursive: true });
  const restored: string[] = [];
  for (const entry of m.sessions) {
    fs.copyFileSync(path.join(dir, m.sessionsDir, entry.file), path.join(paths.sessionsDir, entry.file));
    restored.push(entry.file);
  }
  return { name, dbRestored: true, sessionsRestored: restored, protectiveBackup };
}
