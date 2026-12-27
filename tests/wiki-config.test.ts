import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPatchScope, dumpConfig, readWikiTiers } from '../electron/src/bridge/patchGovernance.js';
import { runMigrations } from '../electron/src/db/migrations.js';
import { loadWikiConfig, resolveTier } from '../electron/src/wiki/wikiConfig.js';
import { createWikiPluginAssembly, wikiExecutorIds } from '../electron/src/wiki/wikiPlugins.js';
import { AppError } from '../electron/src/server/errors.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function fixture(mutate?: (dir: string, db: ReturnType<typeof createSqliteDriver>) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-wcfg-'));
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'harness', 'profiles'), { recursive: true });
  fs.cpSync(path.join(root, 'harness', 'plugins'), path.join(dir, 'harness', 'plugins'), { recursive: true });
  fs.copyFileSync(path.join(root, 'docs', 'patch-coverage.md'), path.join(dir, 'docs', 'patch-coverage.md'));
  fs.copyFileSync(path.join(root, 'harness', 'profiles', 'cordis.patch.yml'), path.join(dir, 'harness', 'profiles', 'cordis.patch.yml'));
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  mutate?.(dir, db);
  return { dir, db };
}

function cleanup(f: ReturnType<typeof fixture>): void {
  f.db.close();
  fs.rmSync(f.dir, { recursive: true, force: true });
}

function editConfig(dir: string, fn: (c: Record<string, unknown>) => void): void {
  const file = path.join(dir, 'harness', 'plugins', 'wiki.json');
  const c = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  fn(c);
  fs.writeFileSync(file, JSON.stringify(c, null, 2));
}

describe('M3 配置层：三档挂载组合与强校验', () => {
  it('wiki.json 三档 / 六工具 / 六 executor / 一 skill，patch 已文档化', () => {
    const c = loadWikiConfig(root);
    expect(c.tiers.map((t) => t.id)).toEqual(['tier-lexical', 'tier-context', 'tier-cited']);
    expect(c.tiers.map((t) => t.plugins.length)).toEqual([1, 2, 3]);
    expect(c.tools).toHaveLength(6);
    expect(c.executors).toHaveLength(6);
    expect(wikiExecutorIds()).toEqual(c.executors);
    expect(c.skills).toHaveLength(1);
    expect(readWikiTiers(root)).toEqual({
      enabled: ['tier-lexical', 'tier-context', 'tier-cited'], defaultTier: 'tier-cited', deny: [],
    });
    expect(dumpConfig(root).keys).toContain('wikiTiers');
    expect(checkPatchScope(root)).toEqual({ ok: true, errCode: 0, problems: [] });
  });

  it('新增 patch 顶层键未登记即 PATCH_SCOPE_UNDOCUMENTED', () => {
    const f = fixture((dir) => {
      fs.appendFileSync(path.join(dir, 'harness', 'profiles', 'cordis.patch.yml'), 'wikiExtra: value\n');
    });
    expect(checkPatchScope(f.dir).errCode).toBe('PATCH_SCOPE_UNDOCUMENTED');
    cleanup(f);
  });

  it('档位未启用 / 被 deny 返回 NOT_ENABLED，不静默退化到默认档', () => {
    const c = loadWikiConfig(root);
    const tiers = readWikiTiers(root);
    expect(resolveTier(c, tiers.enabled, tiers.deny, tiers.defaultTier).id).toBe('tier-cited');
    expect(() => resolveTier(c, tiers.enabled, tiers.deny)).toThrow('检索档位未登记');
    expect(() => resolveTier(c, ['tier-lexical'], [], 'tier-cited')).toThrow('检索档位未开放');
    expect(() => resolveTier(c, tiers.enabled, ['tier-cited'], 'tier-cited')).toThrow('检索档位未开放');
    try { resolveTier(c, ['tier-lexical'], [], 'tier-cited'); } catch (e) { expect((e as AppError).code).toBe('NOT_ENABLED'); }
    expect(() => resolveTier(c, tiers.enabled, [], 'tier-unknown')).toThrow('检索档位未登记');
  });

  it('配置缺 executor 查表 / 档位挂未登记插件 / skill 手册缺失都在装配期拒绝', () => {
    const cases: ((dir: string) => void)[] = [
      (dir) => editConfig(dir, (c) => { c.executors = []; }),
      (dir) => editConfig(dir, (c) => {
        (c.tiers as { plugins: string[] }[])[0]?.plugins.push('wiki-not-exist');
      }),
      (dir) => editConfig(dir, (c) => {
        const tools = c.tools as { executor: string }[];
        if (tools[0]) tools[0].executor = 'unknown-form';
      }),
      (dir) => fs.rmSync(path.join(dir, 'harness', 'plugins', 'skills', 'wiki-maintenance.md')),
    ];
    for (const mutate of cases) {
      const f = fixture((dir) => mutate(dir));
      expect(() => createWikiPluginAssembly({ root: f.dir, db: f.db })).toThrow(AppError);
      cleanup(f);
    }
  });

  it('扩展验证：只加配置 + patch 放行即登记新档，运行时 executor 查表零改动', () => {
    const f = fixture((dir) => {
      editConfig(dir, (c) => {
        (c.tiers as unknown[]).push({
          id: 'tier-extra', label: '扩展档', plugins: ['wiki-retrieve', 'wiki-cite'], limit: 4,
        });
      });
      const patch = path.join(dir, 'harness', 'profiles', 'cordis.patch.yml');
      fs.writeFileSync(patch, fs.readFileSync(patch, 'utf8')
        .replace('enabled: [tier-lexical, tier-context, tier-cited]', 'enabled: [tier-lexical, tier-context, tier-cited, tier-extra]')
        .replace('default: tier-cited', 'default: tier-extra'));
    });
    const assembly = createWikiPluginAssembly({ root: f.dir, db: f.db });
    expect(wikiExecutorIds()).toHaveLength(6);
    expect(assembly.registry.ids()).toHaveLength(6);
    expect(resolveTier(assembly.config, assembly.tiers.enabled, assembly.tiers.deny, assembly.tiers.defaultTier))
      .toMatchObject({ id: 'tier-extra', plugins: ['wiki-retrieve', 'wiki-cite'], limit: 4 });
    cleanup(f);
  });
});
