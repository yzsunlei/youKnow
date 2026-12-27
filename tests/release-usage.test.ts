import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { recordModelCall, usageSummary } from '../electron/src/usage/modelCalls.js';
import { loadReleaseConfig } from '../electron/src/release/releaseConfig.js';
import { usageBy } from '../electron/src/release/usageView.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function assemble() {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  const config = loadReleaseConfig(root);
  const base = 1735660800000; // 同一自然日（Asia/Shanghai 口径）
  const call = (id: string, model: string, purpose: string, costMicro: number) => recordModelCall(db, {
    id, purpose, modelName: model, tokensIn: 10, tokensOut: 5, cacheHit: false, costMicro, createdAt: base,
  });
  call('c1', 'model-a', 'chat', 1200);
  call('c2', 'model-a', 'chat', 800);
  call('c3', 'model-b', 'artifact', 500);
  return { db, config, base };
}

function codeOf(fn: () => unknown): string {
  try { fn(); return ''; } catch (e) { return (e as { code?: string }).code ?? ''; }
}

describe('10 用量与成本可视化', () => {
  it('按日 / 模型 / 用途分组，成本恒为整数微元且与 usageSummary 合计一致', () => {
    const { db, config, base } = assemble();
    const summary = usageSummary(db, base - 86400000, base + 86400000);
    expect(summary.totals.costMicro).toBe(2500);
    const byDay = usageBy(db, config, base - 86400000, base + 86400000, 'day');
    expect(byDay.costUnit).toBe('cost_micro');
    expect(byDay.groups).toHaveLength(1);
    expect(byDay.groups[0]?.costMicro).toBe(2500);
    const byModel = usageBy(db, config, base - 86400000, base + 86400000, 'model');
    expect(byModel.groups.map((g) => g.key)).toEqual(['model-a', 'model-b']);
    expect(byModel.groups[0]?.costMicro).toBe(2000);
    expect(byModel.groups[0]?.rows).toHaveLength(1);
    const byPurpose = usageBy(db, config, base - 86400000, base + 86400000, 'purpose');
    expect(byPurpose.groups.map((g) => g.key)).toEqual(['artifact', 'chat']);
    expect(byPurpose.totals).toEqual(summary.totals);
    expect(byPurpose.rows).toBe(2);
    for (const view of [byDay, byModel, byPurpose]) {
      expect(Number.isInteger(view.totals.costMicro)).toBe(true);
      expect(view.groups.reduce((a, g) => a + g.costMicro, 0)).toBe(view.totals.costMicro);
    }
    db.close();
  });

  it('未登记分组维度、非法时间区间均返回明确错误码', () => {
    const { db, config } = assemble();
    expect(codeOf(() => usageBy(db, config, 0, 4102444800000, 'region'))).toBe('INVALID_ARGUMENT');
    expect(codeOf(() => usageBy(db, config, 4102444800000, 0, 'day'))).toBe('INVALID_ARGUMENT');
    db.close();
  });
});
