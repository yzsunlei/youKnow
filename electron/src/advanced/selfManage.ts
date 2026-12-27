/**
 * M5 应用自管理：只写 v004 已有的 settings 表白名单键，
 * 不改 dsh 核心包、harness/VERSION、profile 可执行包与 node_modules。
 */
import { AppError } from '../server/errors.js';
import type { DbLike } from '../db/connection.js';
import type { AdvancedConfig } from './advancedConfig.js';

export interface SelfManageResult {
  key: string;
  written: true;
  target: 'settings';
  updatedAt: number;
}

function objectOf(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown> : {};
}

export function applySelfManage(
  db: DbLike, config: AdvancedConfig, payload: unknown, now: () => number,
): SelfManageResult {
  const p = objectOf(payload);
  const key = typeof p.key === 'string' ? p.key : '';
  if (!config.selfManage.settingsKeys.includes(key)) {
    throw new AppError('INVALID_ARGUMENT', `自管理键不在白名单内：${key || '(未指定)'}`);
  }
  // 显式 target 只允许 settings；命中禁止目标一律拒绝，不落到文件 / 核心包写入。
  if (p.target !== undefined) {
    const target = String(p.target);
    if (target !== 'settings' || config.selfManage.forbiddenTargets.some((t) => target.includes(t))) {
      throw new AppError('INVALID_ARGUMENT', '自管理不得写入 dsh 核心包 / profile 可执行包等禁止目标');
    }
  }
  for (const t of config.selfManage.forbiddenTargets) {
    if (key.includes(t)) throw new AppError('INVALID_ARGUMENT', `自管理键命中禁止目标：${t}`);
  }
  const ts = now();
  db.prepare('INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)')
    .run(key, JSON.stringify(p.value ?? null), ts);
  return { key, written: true, target: 'settings', updatedAt: ts };
}

export function listSettings(db: DbLike): { key: string; value: unknown; updatedAt: number }[] {
  const rows = db.prepare('SELECT key, value_json, updated_at FROM settings ORDER BY key').all() as {
    key: string; value_json: string; updated_at: number;
  }[];
  return rows.map((r) => {
    let value: unknown = null;
    try { value = JSON.parse(r.value_json) as unknown; } catch { value = null; }
    return { key: r.key, value, updatedAt: r.updated_at };
  });
}
