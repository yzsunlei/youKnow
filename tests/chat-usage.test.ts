import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { recordModelCall, usageSummary } from '../electron/src/usage/modelCalls.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function db() {
  const d = createSqliteDriver();
  runMigrations({ db: d, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  return d;
}

const t = 1735660800000; // 2025-01-01 UTC+8 附近，用于按日聚合

describe('基础用量统计', () => {
  it('记录模型调用并按日 / 模型 / 用途整数聚合', () => {
    const d = db();
    recordModelCall(d, { id: 'mc-1', sessionId: 's1', purpose: 'chat', modelName: 'm1', tokensIn: 10, tokensOut: 4, cacheHit: true, costMicro: 120, createdAt: t });
    recordModelCall(d, { id: 'mc-2', sessionId: 's1', purpose: 'chat', modelName: 'm1', tokensIn: 5, tokensOut: 6, cacheHit: false, costMicro: 80, createdAt: t + 3600_000 });
    const row = d.prepare('SELECT * FROM model_calls WHERE id = ?').get('mc-1') as Record<string, unknown>;
    expect(row).toMatchObject({ model_name: 'm1', tokens_in: 10, tokens_out: 4, cache_hit: 1, cost_micro: 120 });
    expect(Object.keys(row).some((k) => /apiKey|api_key|secret|authorization|credential|header/i.test(k))).toBe(false);
    const daily = d.prepare('SELECT * FROM usage_daily').all() as Record<string, unknown>[];
    expect(daily).toHaveLength(1);
    expect(daily[0]).toMatchObject({ tokens_in: 15, tokens_out: 10, cost_micro: 200 });
    d.close();
  });

  it('成本只接受整数微元，凭据字段一律拒绝', () => {
    const d = db();
    expect(() => recordModelCall(d, {
      id: 'mc-x', purpose: 'chat', modelName: 'm', tokensIn: 1, tokensOut: 1,
      cacheHit: false, costMicro: 0.5, createdAt: t,
    } as never)).toThrow();
    expect(() => recordModelCall(d, {
      id: 'mc-y', purpose: 'chat', modelName: 'm', tokensIn: 1, tokensOut: 1,
      cacheHit: false, costMicro: 1, createdAt: t, apiKey: 'sk-secret',
    } as never)).toThrow(/凭据字段/);
    d.close();
  });

  it('usage:summary 纯本地可查（断网可用），区间与合计正确', () => {
    const d = db();
    recordModelCall(d, { id: 'a', purpose: 'chat', modelName: 'm1', tokensIn: 3, tokensOut: 2, cacheHit: false, costMicro: 9, createdAt: t });
    recordModelCall(d, { id: 'b', purpose: 'note', modelName: 'm2', tokensIn: 7, tokensOut: 1, cacheHit: true, costMicro: 11, createdAt: t + 86400_000 });
    const all = usageSummary(d, 0, 4102444800000);
    expect(all.rows).toHaveLength(2);
    expect(all.totals).toEqual({ tokensIn: 10, tokensOut: 3, costMicro: 20 });
    const narrow = usageSummary(d, t, t);
    expect(narrow.rows).toHaveLength(1);
    expect(narrow.rows[0]?.model).toBe('m1');
    expect(() => usageSummary(d, t + 1, t)).toThrow();
    d.close();
  });
});
