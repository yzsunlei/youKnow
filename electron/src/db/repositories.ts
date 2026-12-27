import type { DbLike } from './connection.js';

/** 允许 Repository 访问的表白名单；渲染进程不直接接触连接。 */
export const TABLES = [
  'workspaces', 'source_files', 'document_chunks', 'notes', 'session_index',
  'model_calls', 'audit_log', 'artifacts', 'prompt_versions', 'usage_daily',
  'kb_books', 'kb_pages', 'kb_proposals', 'agent_profiles', 'skill_index', 'settings',
] as const;

export type TableName = (typeof TABLES)[number];
export type Row = Record<string, unknown>;

export class SqlRepository {
  constructor(private readonly db: DbLike, readonly table: TableName) {
    if (!(TABLES as readonly string[]).includes(table)) throw new Error(`未登记的表：${table}`);
  }

  insert(row: Row): void {
    const keys = Object.keys(row);
    const sql = `INSERT INTO ${this.table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`;
    this.db.prepare(sql).run(...keys.map((k) => row[k]));
  }

  findById(id: string): Row | undefined {
    return this.db.prepare(`SELECT * FROM ${this.table} WHERE id = ?`).get(id) as Row | undefined;
  }

  list(where?: { column: string; value: unknown }): Row[] {
    if (!where) return this.db.prepare(`SELECT * FROM ${this.table}`).all() as Row[];
    if (!/^[a-z_]+$/.test(where.column)) throw new Error('非法列名');
    return this.db.prepare(`SELECT * FROM ${this.table} WHERE ${where.column} = ?`).all(where.value) as Row[];
  }

  remove(id: string): void {
    this.db.prepare(`DELETE FROM ${this.table} WHERE id = ?`).run(id);
  }
}

export function createRepositories(db: DbLike): Record<TableName, SqlRepository> {
  const entries = TABLES.map((table) => [table, new SqlRepository(db, table)] as const);
  return Object.fromEntries(entries) as Record<TableName, SqlRepository>;
}
