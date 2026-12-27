import fs from 'node:fs';
import path from 'node:path';
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';

export interface PromptVersion {
  id: string;
  toolId: string;
  purpose: string;
  version: number;
  body: string;
  params: Record<string, unknown>;
}

interface PromptRow {
  id: string; tool_id: string; purpose: string; version: number; body: string; params_json: string | null;
}

/** 读取自制提示词版本配置：只追加，version 单调递增，正文与 params 不得改写。 */
export function loadPromptVersions(root: string): PromptVersion[] {
  const file = path.join(root, 'harness', 'plugins', 'prompts', 'creation.json');
  if (!fs.existsSync(file)) return [];
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { versions: PromptVersion[] };
  const seen = new Set<string>();
  for (const v of parsed.versions) {
    const key = `${v.toolId}/${v.purpose}/${v.version}`;
    if (seen.has(key)) throw new AppError('INVALID_ARGUMENT', `提示词版本重复：${key}`);
    seen.add(key);
  }
  return parsed.versions;
}

/** 只追加同步到 prompt_versions；库中已有版本被改写时拒绝，保证历史任务可重放。 */
export function syncPromptVersions(db: DbLike, versions: PromptVersion[]): number {
  let added = 0;
  for (const v of versions) {
    const existing = db.prepare('SELECT * FROM prompt_versions WHERE id = ?').get(v.id) as PromptRow | undefined;
    if (existing) {
      const unchanged = existing.tool_id === v.toolId && existing.purpose === v.purpose
        && existing.version === v.version && existing.body === v.body
        && (existing.params_json ?? '') === JSON.stringify(v.params);
      if (!unchanged) throw new AppError('INVALID_ARGUMENT', `历史提示词版本被改写：${v.id}`);
      continue;
    }
    db.prepare('INSERT INTO prompt_versions (id, tool_id, purpose, version, body, params_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(v.id, v.toolId, v.purpose, v.version, v.body, JSON.stringify(v.params), Date.now());
    added += 1;
  }
  return added;
}

export function getPromptVersion(db: DbLike, toolId: string, purpose: string, version: number): PromptVersion {
  const row = db.prepare('SELECT * FROM prompt_versions WHERE tool_id = ? AND purpose = ? AND version = ?')
    .get(toolId, purpose, version) as PromptRow | undefined;
  if (!row) throw new AppError('PROMPT_VERSION_MISSING', `提示词版本缺失：${toolId}/${purpose}/v${version}`);
  return {
    id: row.id, toolId: row.tool_id, purpose: row.purpose, version: row.version,
    body: row.body, params: row.params_json ? JSON.parse(row.params_json) as Record<string, unknown> : {},
  };
}

export function listPromptVersions(db: DbLike): PromptVersion[] {
  const rows = db.prepare('SELECT * FROM prompt_versions ORDER BY tool_id, purpose, version').all() as PromptRow[];
  return rows.map((r) => ({
    id: r.id, toolId: r.tool_id, purpose: r.purpose, version: r.version,
    body: r.body, params: r.params_json ? JSON.parse(r.params_json) as Record<string, unknown> : {},
  }));
}
