import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CI_LANES, POLICY_CAPABILITIES, UPGRADE_GATE, loadReleaseConfig, releaseSettingsKeys,
} from '../electron/src/release/releaseConfig.js';
import { checkPatchScope, patchKeys, readReleasePolicy } from '../electron/src/bridge/patchGovernance.js';

const root = path.resolve(import.meta.dirname, '..');
const dirs: string[] = [];

function fixture(mutate?: (config: Record<string, unknown>) => void): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-relcfg-'));
  dirs.push(d);
  fs.mkdirSync(path.join(d, 'harness', 'plugins'), { recursive: true });
  const config = JSON.parse(fs.readFileSync(path.join(root, 'harness', 'plugins', 'release.json'), 'utf8')) as Record<string, unknown>;
  mutate?.(config);
  fs.writeFileSync(path.join(d, 'harness', 'plugins', 'release.json'), JSON.stringify(config));
  return d;
}

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('10 发行配置强校验与 patch 治理', () => {
  it('真实工程配置、CI lane 顺序、升级五步与 releasePolicy 均可举证', () => {
    const c = loadReleaseConfig(root);
    expect(c.schemaVersion).toBe('release-1');
    expect(releaseSettingsKeys(root)).toContain('recycle-bin');
    expect(releaseSettingsKeys(root)).toHaveLength(7);
    expect(c.usage.groupBy).toEqual(['day', 'model', 'purpose']);
    expect(c.usage.costUnit).toBe('cost_micro');
    expect(c.update).toMatchObject({ default: 'disabled', channel: 'none', artifact: 'not-built' });
    expect(c.ciLanes).toEqual([...CI_LANES]);
    expect(CI_LANES).toHaveLength(8);
    expect(UPGRADE_GATE).toEqual([
      'update-version-pin', 'full-regression', 'session-log-recheck', 'register-and-notice', 'installer-regression',
    ]);
    expect(POLICY_CAPABILITIES).toHaveLength(7);
    expect(readReleasePolicy(root)).toEqual({
      enabled: ['settings', 'usage', 'backup', 'workspaces', 'doctor', 'ci', 'installer'],
      defaultStrategy: 'disabled', deny: [], network: 'disabled',
    });
    expect(patchKeys(root)).toContain('releasePolicy');
    expect(checkPatchScope(root).ok).toBe(true);
  });

  it('白名单、CI 顺序、升级五步、备份口径、更新策略与披露清单变异均被拒绝', () => {
    const mutators: ((c: Record<string, unknown>) => void)[] = [
      (c) => { c.settingsKeys = ['theme', 'accent']; },
      (c) => { (c.ciLanes as string[]).reverse(); },
      (c) => { (c.upgradeGate as string[]).pop(); },
      (c) => { (c.backup as Record<string, unknown>).sessionsDir = 'sessions/../escape'; },
      (c) => { (c.update as Record<string, unknown>).default = 'manual'; },
      (c) => { (c.update as Record<string, unknown>).artifact = 'built'; },
      (c) => { (c.appearance as Record<string, unknown>).themes = ['light']; },
      (c) => { (c.appearance as Record<string, unknown>).customCssMaxBytes = 999999; },
      (c) => { (c.usage as Record<string, unknown>).costUnit = 'usd'; },
      (c) => { c.disclosure = ['0.2.2-rc.5']; },
      (c) => { (c.workspaces as Record<string, unknown>).sessionHomeTemplate = 'sessions'; },
    ];
    for (const mutate of mutators) {
      expect(() => loadReleaseConfig(fixture(mutate))).toThrow(/配置强校验失败/);
    }
  });

  it('配置即扩展：临时 root 只加配置即可扩展设置键与外观枚举，运行时文件零改动', () => {
    const d = fixture((c) => {
      (c.settingsKeys as string[]).push('font-scale');
      (c.appearance as Record<string, unknown>).themes = ['light', 'dark', 'system', 'sepia'];
      (c.appearance as Record<string, unknown>).accents = ['indigo', 'teal', 'amber', 'rose'];
    });
    const c = loadReleaseConfig(d);
    expect(c.settingsKeys).toContain('font-scale');
    expect(c.appearance.themes).toContain('sepia');
    expect(c.appearance.accents).toContain('rose');
    expect(c.ciLanes).toEqual([...CI_LANES]);
    expect(c.upgradeGate).toEqual([...UPGRADE_GATE]);
  });
});
