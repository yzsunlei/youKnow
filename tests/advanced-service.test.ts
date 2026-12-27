import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { loadAdvancedConfig } from '../electron/src/advanced/advancedConfig.js';
import { assertNoForbiddenLabels, buildGrowthProfile, type GrowthProfileView } from '../electron/src/advanced/growthProfile.js';
import { applySelfManage, listSettings } from '../electron/src/advanced/selfManage.js';
import { advancedHealth, assertNoAdvancedSecrets, createAdvancedContext, listCapabilities } from '../electron/src/advanced/advancedService.js';
import { AppError } from '../electron/src/server/errors.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');
const config = loadAdvancedConfig(root);

function dbFixture() {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  return db;
}

function codeOf(fn: () => unknown): string {
  try { fn(); return ''; } catch (e) { return (e as AppError).code; }
}

describe('M5 画像与自管理边界', () => {
  it('成长画像只用本机业务库计数，无标签、不上传、不含禁用词', () => {
    const db = dbFixture();
    db.prepare('INSERT INTO notes (id, workspace_id, title, body, created_at, updated_at) VALUES (?,?,?,?,?,?)')
      .run('n1', 'default', '笔记', '正文', 1700000000000, 1700000000000);
    db.prepare('INSERT INTO session_index (id, workspace_id, session_id, dsh_version, profile) VALUES (?,?,?,?,?)')
      .run('si1', 'default', 's1', '0.2.2-rc.5', 'youknow');
    const view = buildGrowthProfile(db, config);
    expect(view.localOnly).toBe(true);
    expect(view.uploaded).toBe(false);
    expect(view.generatedLabels).toEqual([]);
    expect(view.sources).toEqual(config.growthProfile.dataSources);
    expect(view.counts.notes).toBe(1);
    expect(view.counts.session_index).toBe(1);
    expect(view.counts.usage_daily).toBe(0);
    expect(JSON.stringify(view)).not.toMatch(/人格|性格|疾病|诊断|医疗/);
    expect(codeOf(() => assertNoForbiddenLabels(view, config))).toBe('');
    db.close();
  });

  it('画像输出含禁用标签词时立即拒绝', () => {
    const broken = {
      localOnly: true, uploaded: false, sources: [], counts: {}, generatedLabels: [],
      extra: '疾病诊断',
    } as unknown as GrowthProfileView;
    expect(codeOf(() => assertNoForbiddenLabels(broken, config))).toBe('INVALID_ARGUMENT');
  });

  it('自管理只写 settings 白名单键，禁止目标与非法键被拒绝', () => {
    const db = dbFixture();
    let tick = 1700000000000;
    const now = () => ++tick;
    const r = applySelfManage(db, config, { key: 'theme', value: { mode: 'dark' } }, now);
    expect(r).toEqual({ key: 'theme', written: true, target: 'settings', updatedAt: r.updatedAt });
    expect(listSettings(db)).toEqual([{ key: 'theme', value: { mode: 'dark' }, updatedAt: r.updatedAt }]);
    expect(codeOf(() => applySelfManage(db, config, { key: 'unknown-key', value: {} }, now))).toBe('INVALID_ARGUMENT');
    expect(codeOf(() => applySelfManage(db, config, { key: 'theme', target: 'dsh-core', value: {} }, now)))
      .toBe('INVALID_ARGUMENT');
    expect(codeOf(() => applySelfManage(db, config, { key: 'theme', target: 'cordis.patch.yml', value: {} }, now)))
      .toBe('INVALID_ARGUMENT');
    expect(listSettings(db)).toHaveLength(1);
    db.close();
  });

  it('清单与健康检查出参不含凭据字段、明文或公网地址', () => {
    const db = dbFixture();
    const ctx = createAdvancedContext(db, { root });
    const list = listCapabilities(ctx);
    expect(list.readOnly).toBe(true);
    expect(list.activeIds).toEqual([]);
    expect(list.pluginIds).toEqual([]);
    expect(list.network.disabled).toBe(true);
    expect(list.network.gateway.listening).toBe(false);
    expect(codeOf(() => assertNoAdvancedSecrets(list))).toBe('');
    const health = advancedHealth(ctx);
    expect(health.active).toBe(0);
    expect(health.loadedPlugins).toBe(0);
    expect(health.m1ClosureUnaffected).toBe(true);
    expect(codeOf(() => assertNoAdvancedSecrets(health))).toBe('');
    expect(codeOf(() => assertNoAdvancedSecrets({ apiKey: 'sk-abcdefgh123456' }))).toBe('INVALID_ARGUMENT');
    expect(codeOf(() => assertNoAdvancedSecrets({ endpoint: 'https://example.com/api' }))).toBe('INVALID_ARGUMENT');
    db.close();
  });
});
