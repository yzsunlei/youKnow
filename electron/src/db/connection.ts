import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

/** 数据库最小接口：业务表只经 Repository 访问，渲染进程拿不到连接。 */
export interface StatementLike {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface DbLike {
  exec(sql: string): void;
  prepare(sql: string): StatementLike;
  close(): void;
}

export function createConnection(dbPath: string): DbLike {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db as unknown as DbLike;
}

/** 每步迁移独立事务；失败回滚，不留下半步状态。 */
export function withTransaction<T>(db: DbLike, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // 事务已由 SQLite 自行回滚，忽略二次回滚错误
    }
    throw error;
  }
}
