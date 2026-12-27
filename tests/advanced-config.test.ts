import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPatchScope, dumpConfig, readAdvancedCapabilities } from '../electron/src/bridge/patchGovernance.js';
import { runMigrations } from '../electron/src/db/migrations.js';
import { loadAdvancedConfig, loadStateSchema } from '../electron/src/advanced/advancedConfig.js';
import { advancedExecutorIds } from '../electron/src/advanced/advancedPlugins.js';
import { createAdvancedContext } from '../electron/src/advanced/advancedService.js';
import { AppError } from '../electron/src/server/errors.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function fixture(mutate?: (dir: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-adv-'));
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'harness', 'profiles'), { recursive: true });
  fs.cpSync(path.join(root, 'harness', 'plugins'), path.join(dir, 'harness', 'plugins'), { recursive: true });
  fs.copyFileSync(path.join(root, 'docs', 'patch-coverage.md'), path.join(dir, 'docs', 'patch-coverage.md'));
  fs.copyFileSync(path.join(root, 'harness', 'profiles', 'cordis.patch.yml'), path.join(dir, 'harness', 'profiles', 'cordis.patch.yml'));
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  mutate?.(dir);
  return { dir, db };
}

function cleanup(f: ReturnType<typeof fixture>): void {
  f.db.close();
  fs.rmSync(f.dir, { recursive: true, force: true });
}

function editConfig(dir: string, fn: (c: Record<string, unknown>) => void): void {
  const file = path.join(dir, 'harness', 'plugins', 'advanced.json');
  const c = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  fn(c);
  fs.writeFileSync(file, JSON.stringify(c, null, 2));
}

function editPatch(dir: string, fn: (text: string) => string): void {
  const file = path.join(dir, 'harness', 'profiles', 'cordis.patch.yml');
  fs.writeFileSync(file, fn(fs.readFileSync(file, 'utf8')));
}

const DEFAULT_BLOCK = '  enabled: []\n  deny: []\n  network: disabled';

describe('M5 配置层：八项能力查表、默认不加载与强校验', () => {
  it('advanced.json 八项按价值顺序、executor 查表、patch 已文档化', () => {
    const c = loadAdvancedConfig(root);
    expect(c.capabilities.map((x) => [x.id, x.order])).toEqual([
      ['document-office', 1], ['media-asr', 2], ['kbp-external', 3], ['local-gateway', 4],
      ['url-import', 5], ['growth-profile', 6], ['app-selfmanage', 7], ['wechat-bridge', 8],
    ]);
    expect(c.capabilities.map((x) => x.executor)).toEqual(c.executors);
    expect(advancedExecutorIds()).toEqual(c.executors);
    expect(c.binaryAssets).toHaveLength(4);
    expect(c.licenseAudit).toHaveLength(8);
    expect(c.binaryAssets.filter((a) => a.kind === 'sdk')).toHaveLength(1);
    expect(c.networkModes).toEqual(['none', 'localhost', 'outbound']);
    expect(c.bindAllowlist).toEqual(['127.0.0.1', '::1']);
    expect(c.stateSchemas).toEqual(['advanced-state-1']);
    expect(loadStateSchema(root, 'advanced-state-1').schemaVersion).toBe('advanced-state-1');
    expect(readAdvancedCapabilities(root)).toEqual({ enabled: [], deny: [], network: 'disabled' });
    expect(dumpConfig(root).keys).toContain('advancedCapabilities');
    expect(checkPatchScope(root)).toEqual({ ok: true, errCode: 0, problems: [] });
  });

  it('默认配置八项全部未启用、无插件加载、guard 拒绝全部 executor', () => {
    const ctx = createAdvancedContext(createSqliteDriver(), { root });
    expect(ctx.runtime.states).toHaveLength(8);
    expect(ctx.runtime.states.every((s) => s.status === 'disabled')).toBe(true);
    expect(ctx.runtime.activeIds).toEqual([]);
    expect(ctx.assembly.pluginIds).toEqual([]);
    expect(ctx.assembly.deniedIds).toEqual(advancedExecutorIds());
  });

  it('新增 patch 顶层键未登记即 PATCH_SCOPE_UNDOCUMENTED', () => {
    const f = fixture((dir) => {
      fs.appendFileSync(path.join(dir, 'harness', 'profiles', 'cordis.patch.yml'), 'advancedExtra: value\n');
    });
    const r = checkPatchScope(f.dir);
    expect(r.errCode).toBe('PATCH_SCOPE_UNDOCUMENTED');
    expect(r.problems.join(' ')).toContain('advancedExtra');
    cleanup(f);
  });

  it('配置破坏在装配期拒绝，不静默退化', () => {
    const cases: ((dir: string) => void)[] = [
      (dir) => editConfig(dir, (c) => { (c.capabilities as { order: number }[])[3]!.order = 9; }),
      (dir) => editConfig(dir, (c) => { (c.capabilities as { executor: string }[])[0]!.executor = 'unknown-executor'; }),
      (dir) => editConfig(dir, (c) => { (c.capabilities as { network: string }[])[0]!.network = 'public'; }),
      (dir) => editConfig(dir, (c) => { delete (c.capabilities as Record<string, unknown>[])[3]!.bind; }),
      (dir) => editConfig(dir, (c) => { (c.capabilities as Record<string, unknown>[])[3]!.bind = '0.0.0.0'; }),
      (dir) => editConfig(dir, (c) => { (c.capabilities as Record<string, unknown>[])[0]!.bind = '127.0.0.1'; }),
      (dir) => editConfig(dir, (c) => { (c.capabilities as { skills: string[] }[])[0]!.skills = ['unknown-skill']; }),
      (dir) => editConfig(dir, (c) => { (c.capabilities as { binaries: string[] }[])[0]!.binaries = ['unknown-binary']; }),
      (dir) => editConfig(dir, (c) => { (c.capabilities as { licenseAudit: string }[])[0]!.licenseAudit = 'la-99'; }),
      (dir) => editConfig(dir, (c) => { (c.licenseAudit as { separateAudit: boolean }[])[7]!.separateAudit = false; }),
      (dir) => editConfig(dir, (c) => { (c.licenseAudit as { conclusion: string }[])[7]!.conclusion = ''; }),
      (dir) => editConfig(dir, (c) => { (c.growthProfile as { upload: boolean }).upload = true; }),
      (dir) => editConfig(dir, (c) => { (c.selfManage as { settingsKeys: string[] }).settingsKeys = []; }),
      (dir) => editConfig(dir, (c) => { c.stateSchemas = []; }),
      (dir) => editConfig(dir, (c) => { (c.bindAllowlist as string[]).push('0.0.0.0'); }),
      (dir) => editConfig(dir, (c) => { (c.executors as string[]).pop(); }),
      (dir) => editPatch(dir, (t) => t.replace(DEFAULT_BLOCK, '  enabled: [ghost-capability]\n  deny: []\n  network: disabled')),
      (dir) => editPatch(dir, (t) => t.replace(DEFAULT_BLOCK, '  enabled: []\n  deny: []\n  network: maybe')),
    ];
    for (const mutate of cases) {
      const f = fixture(mutate);
      expect(() => createAdvancedContext(f.db, { root: f.dir })).toThrow(AppError);
      cleanup(f);
    }
  });

  it('扩展验证：只加配置 + patch 放行即登记第 9 项，运行时 executor 查表零改动', () => {
    const f = fixture((dir) => {
      editConfig(dir, (c) => {
        (c.capabilities as unknown[]).push({
          id: 'local-archive', order: 9, executor: 'profile-build',
          plugins: ['local-archive-scan'], skills: ['advanced-operations'], network: 'none',
          binaries: [], licenseAudit: 'la-09', stateSchema: 'advanced-state-1',
        });
        (c.licenseAudit as unknown[]).push({
          id: 'la-09', capability: 'local-archive', component: 'local-db', kind: 'local',
          status: 'not-required', separateAudit: false, conclusion: '只用本机业务库，不引入第三方资产',
        });
      });
      editPatch(dir, (t) => t.replace(DEFAULT_BLOCK, '  enabled: [local-archive]\n  deny: []\n  network: disabled'));
    });
    expect(advancedExecutorIds()).toHaveLength(8);
    const ctx = createAdvancedContext(f.db, { root: f.dir });
    expect(ctx.runtime.states).toHaveLength(9);
    expect(ctx.runtime.activeIds).toEqual(['local-archive']);
    expect(ctx.assembly.pluginIds).toEqual(['profile-build']);
    cleanup(f);
  });

  it('deny 整块决定能力挂载，被 deny 的 executor 走 ToolGuard 单调拒绝', () => {
    const f = fixture((dir) => {
      editPatch(dir, (t) => t.replace(DEFAULT_BLOCK, '  enabled: [growth-profile]\n  deny: [growth-profile]\n  network: disabled'));
    });
    const ctx = createAdvancedContext(f.db, { root: f.dir });
    expect(ctx.runtime.states.find((s) => s.capabilityId === 'growth-profile')?.status).toBe('denied');
    expect(ctx.assembly.pluginIds).toEqual([]);
    expect(ctx.assembly.registry.guardRef.isDenied('profile-build')).toBe(true);
    cleanup(f);
  });
});
