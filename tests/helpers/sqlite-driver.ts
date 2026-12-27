import { DatabaseSync } from 'node:sqlite';
import type { DbLike } from '../../electron/src/db/connection.js';

/**
 * 自测用真实 SQLite 驱动（Node 内置 node:sqlite），实现与生产 better-sqlite3 相同的 DbLike 契约。
 * 生产代码不依赖此文件；仅用于在没有 VS 构建工具链的环境里跑真实 SQL 迁移演练。
 */
export function createSqliteDriver(file = ':memory:'): DbLike {
  const db = new DatabaseSync(file);
  const raw = {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => {
      const stmt = db.prepare(sql);
      return {
        run: (...params: unknown[]) => stmt.run(...(params as never[])),
        get: (...params: unknown[]) => stmt.get(...(params as never[])),
        all: (...params: unknown[]) => stmt.all(...(params as never[])),
      };
    },
    close: () => db.close(),
  };
  return raw as unknown as DbLike;
}
