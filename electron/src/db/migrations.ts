import fs from 'node:fs';
import path from 'node:path';
import { AppError, type ErrorCode } from '../server/errors.js';
import { withTransaction, type DbLike } from './connection.js';

export interface Migration {
  version: string;
  file: string;
  sql: string;
}

export interface MigrationOptions {
  db: DbLike;
  migrationsDir: string;
  backupDir: string;
  /** 业务库文件路径；存在时迁移前自动备份。 */
  dbPath?: string;
  now?: () => number;
}

export interface MigrationResult {
  applied: string[];
  backupPaths: string[];
  fromVersion: string;
  toVersion: string;
}

const VERSION_RE = /^v(\d{3})_[\w-]+\.sql$/;

/** 从 MIGRATIONS.json 索引加载迁移，校验 v001 起连续递增（只追加）。 */
export function loadMigrations(dir: string): Migration[] {
  const index = JSON.parse(fs.readFileSync(path.join(dir, 'MIGRATIONS.json'), 'utf8')) as { versions: string[] };
  const files = index.versions;
  return files.map((file, i) => {
    const match = VERSION_RE.exec(file);
    if (!match || Number(match[1]) !== i + 1) {
      throw new AppError('INVALID_ARGUMENT', `迁移文件名或序号不合规：${file}`);
    }
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    return { version: `v${match[1]}`, file, sql };
  });
}

function hasSchemaMigrations(db: DbLike): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'")
    .get() as { name: string } | undefined;
  return row !== undefined;
}

export function appliedVersions(db: DbLike): string[] {
  if (!hasSchemaMigrations(db)) return [];
  return (db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as { version: string }[]).map(
    (r) => r.version,
  );
}

/** 版本护栏：业务库版本高于代码支持时拒绝写入，不静默降级为「成功但未持久化」。 */
export function assertVersionGuard(db: DbLike, migrations: Migration[]): void {
  const max = migrations.at(-1)?.version ?? 'v000';
  const tooHigh = appliedVersions(db).filter((v) => v > max);
  if (tooHigh.length > 0) {
    throw new AppError('SCHEMA_VERSION_TOO_HIGH', `业务库版本 ${tooHigh.join(',')} 高于本程序支持的 ${max}，请升级程序后再打开，未写入任何数据`);
  }
}

function backup(dbPath: string | undefined, backupDir: string, oldVersion: string, now: number): string | null {
  if (!dbPath || !fs.existsSync(dbPath)) return null;
  fs.mkdirSync(backupDir, { recursive: true });
  const target = path.join(backupDir, `youknow-${oldVersion}-${now}.sqlite`);
  fs.copyFileSync(dbPath, target);
  return target;
}

/** 顺序迁移：每步独立事务、迁移前自动备份、失败可回滚。 */
export function runMigrations(options: MigrationOptions): MigrationResult {
  const { db, migrationsDir, backupDir } = options;
  const nowFn = options.now ?? (() => Date.now());
  const migrations = loadMigrations(migrationsDir);
  assertVersionGuard(db, migrations);

  const applied = new Set(appliedVersions(db));
  const result: MigrationResult = {
    applied: [],
    backupPaths: [],
    fromVersion: [...applied].sort().at(-1) ?? 'v000',
    toVersion: migrations.at(-1)?.version ?? 'v000',
  };

  for (const migration of migrations) {
    if (applied.has(migration.version)) continue;
    const oldVersion = [...applied].sort().at(-1) ?? 'v000';
    const backupPath = backup(options.dbPath, backupDir, oldVersion, nowFn());
    if (backupPath) result.backupPaths.push(backupPath);
    withTransaction(db, () => {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        migration.version,
        nowFn(),
      );
    });
    applied.add(migration.version);
    result.applied.push(migration.version);
  }
  return result;
}

/** 把底层 SQLite 异常转成统一错误码，避免堆栈与路径外泄。 */
export function migrationErrorCode(error: unknown): ErrorCode {
  if (error instanceof AppError) return error.code;
  return 'INTERNAL_ERROR';
}
