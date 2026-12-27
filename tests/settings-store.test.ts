import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { loadReleaseConfig } from '../electron/src/release/releaseConfig.js';
import { getSetting, listSettings, setSetting, settingsDefaults } from '../electron/src/release/settingsStore.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');
const dirs: string[] = [];

function assemble() {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  return { db, config: loadReleaseConfig(root) };
}

function codeOf(fn: () => unknown): string {
  try { fn(); return ''; } catch (e) { return (e as { code?: string }).code ?? ''; }
}

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('10 设置中心：白名单、强校验与凭据边界', () => {
  it('设置读写复用 v004 settings 表，默认值与配置一致', () => {
    const { db, config } = assemble();
    expect(listSettings(db, config)).toEqual([]);
    const defaults = settingsDefaults(config);
    expect(defaults['update-policy']).toBe('disabled');
    expect(defaults['tray-enabled']).toBe(false);
    expect(setSetting(db, config, 'theme', 'dark', () => 1700000000001)).toEqual({
      key: 'theme', value: 'dark', updatedAt: 1700000000001,
    });
    expect(getSetting(db, config, 'theme')?.value).toBe('dark');
    setSetting(db, config, 'accent', 'teal', () => 1700000000002);
    setSetting(db, config, 'onboarding-seen', true, () => 1700000000003);
    expect(listSettings(db, config).map((r) => r.key)).toEqual(['accent', 'onboarding-seen', 'theme']);
    setSetting(db, config, 'theme', 'system', () => 1700000000004);
    expect(listSettings(db, config)).toHaveLength(3);
    expect(getSetting(db, config, 'theme')?.value).toBe('system');
    db.close();
  });

  it('未登记键、非法枚举、凭据字段、CSS 脚本与远端资源一律拒绝', () => {
    const { db, config } = assemble();
    expect(codeOf(() => setSetting(db, config, 'api-key', 'sk-abc'))).toBe('INVALID_ARGUMENT');
    expect(codeOf(() => setSetting(db, config, 'theme', 'neon'))).toBe('INVALID_ARGUMENT');
    expect(codeOf(() => setSetting(db, config, 'accent', 'rose'))).toBe('INVALID_ARGUMENT');
    expect(codeOf(() => setSetting(db, config, 'update-policy', 'auto'))).toBe('INVALID_ARGUMENT');
    expect(codeOf(() => setSetting(db, config, 'tray-enabled', 'yes'))).toBe('INVALID_ARGUMENT');
    expect(codeOf(() => setSetting(db, config, 'custom-css', '<script>alert(1)</script>'))).toBe('INVALID_ARGUMENT');
    expect(codeOf(() => setSetting(db, config, 'custom-css', 'body{background:url(https://example.com/a.png)}'))).toBe('INVALID_ARGUMENT');
    expect(codeOf(() => setSetting(db, config, 'custom-css', '.hint { opacity: .8; }'.repeat(1000)))).toBe('INVALID_ARGUMENT');
    expect(codeOf(() => setSetting(db, config, 'recycle-bin', { secret: 'x' }))).toBe('INVALID_ARGUMENT');
    expect(listSettings(db, config)).toEqual([]);
    db.close();
  });

  it('合法自定义 CSS 与开关可落库，出参不含凭据', () => {
    const { db, config } = assemble();
    setSetting(db, config, 'custom-css', '.hint { opacity: .8; }', () => 1700000000005);
    setSetting(db, config, 'tray-enabled', true, () => 1700000000006);
    const text = JSON.stringify(listSettings(db, config));
    expect(text).not.toContain('sk-');
    expect(text).not.toContain('credentialRef');
    expect(text).toContain('custom-css');
    db.close();
  });

  it('只加配置扩展设置键与主题后，运行时查表零改动即可写入', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-settings-ext-'));
    dirs.push(d);
    fs.mkdirSync(path.join(d, 'harness', 'plugins'), { recursive: true });
    const config = JSON.parse(fs.readFileSync(path.join(root, 'harness', 'plugins', 'release.json'), 'utf8')) as Record<string, unknown>;
    (config.settingsKeys as string[]).push('font-scale');
    (config.appearance as Record<string, unknown>).themes = ['light', 'dark', 'system', 'sepia'];
    fs.writeFileSync(path.join(d, 'harness', 'plugins', 'release.json'), JSON.stringify(config));
    const extended = loadReleaseConfig(d);
    const { db } = assemble();
    expect(setSetting(db, extended, 'font-scale', 1.25, () => 1700000000007).value).toBe(1.25);
    expect(setSetting(db, extended, 'theme', 'sepia', () => 1700000000008).value).toBe('sepia');
    db.close();
  });
});
