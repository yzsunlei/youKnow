import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runDoctor } from '../electron/src/server/doctor.js';
import { auditReleaseGate } from '../electron/src/release/releaseGate.js';
import { loadReleaseConfig } from '../electron/src/release/releaseConfig.js';
import { assertUpdateCheck, updateStatus, upgradeChecklist } from '../electron/src/release/updatePolicy.js';
import { readReleasePolicy } from '../electron/src/bridge/patchGovernance.js';

const root = path.resolve(import.meta.dirname, '..');
const dirs: string[] = [];

const FILES = [
  'harness/plugins/release.json', 'harness/profiles/cordis.patch.yml', 'harness/VERSION',
  'build/ci-lanes.json', 'build/installer-manifest.json', 'desktop-runtime.json',
  'README.md', 'docs/patch-coverage.md', 'docs/m6-release-validation.md',
];

function fixture(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-gate-'));
  dirs.push(d);
  for (const rel of FILES) {
    const dest = path.join(d, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(root, rel), dest);
  }
  return d;
}

function editJson(d: string, rel: string, mutate: (data: Record<string, unknown>) => void): void {
  const file = path.join(d, rel);
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  mutate(data);
  fs.writeFileSync(file, JSON.stringify(data));
}

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('10 发行门禁、升级五步与如实披露', () => {
  it('真实工程全量复核通过，且如实标注不可发版', () => {
    const gate = auditReleaseGate(root);
    expect(gate.ok).toBe(true);
    expect(gate.errCode).toBe(0);
    expect(gate.problems).toEqual([]);
    expect(gate.settingsKeys).toHaveLength(7);
    expect(gate.ciLanes).toHaveLength(8);
    expect(gate.upgradeGate).toHaveLength(5);
    expect(gate.policy.enabled).toHaveLength(7);
    expect(gate.policy.network).toBe('disabled');
    expect(gate.combo.consistent).toBe(true);
    expect(gate.combo.checksum).toBeTruthy();
    expect(gate.disclosure.missing).toEqual([]);
    expect(gate.disclosure.unenabledMarked).toBe(true);
    expect(gate.installerArtifact).toBe('not-built');
    expect(gate.releaseAllowed).toBe(false);
    expect(gate.releaseReason).toContain('安装包回归');
    expect(gate.validationRecord).toBe(true);
  });

  it('影子工程复现门禁通过；安装包版本、CI 顺序、披露与留档变异均被阻断', () => {
    expect(auditReleaseGate(fixture()).ok).toBe(true);

    let d = fixture();
    editJson(d, 'build/installer-manifest.json', (data) => {
      const payload = data.payload as { id: string; version?: string }[];
      const entry = payload.find((p) => p.id === 'dsh');
      if (entry) entry.version = '9.9.9';
    });
    expect(auditReleaseGate(d).problems.join(' ')).toContain('安装包 payload dsh 版本与组合清单不一致');
    expect(auditReleaseGate(d).errCode).toBe('RELEASE_GATE_BLOCKED');

    d = fixture();
    editJson(d, 'build/ci-lanes.json', (data) => { (data.lanes as unknown[]).reverse(); });
    expect(auditReleaseGate(d).problems.join(' ')).toContain('lane 顺序');

    d = fixture();
    fs.writeFileSync(path.join(d, 'README.md'), fs.readFileSync(path.join(d, 'README.md'), 'utf8').replaceAll('未启用', '已交付'));
    expect(auditReleaseGate(d).problems.join(' ')).toContain('README 覆盖矩阵未标注');

    d = fixture();
    fs.rmSync(path.join(d, 'docs', 'm6-release-validation.md'));
    expect(auditReleaseGate(d).problems.join(' ')).toContain('缺少全量复核与升级演练留档');

    d = fixture();
    fs.writeFileSync(path.join(d, 'harness', 'profiles', 'cordis.patch.yml'),
      fs.readFileSync(path.join(d, 'harness', 'profiles', 'cordis.patch.yml'), 'utf8')
        .replace(/(releasePolicy:[\s\S]*?)network: disabled/, '$1network: enabled'));
    expect(auditReleaseGate(d).problems.join(' ')).toContain('发行侧出网面必须关闭');
  });

  it('升级五步门禁默认不放行；注入前四步证据后仍因安装包 not-built 阻断', () => {
    const config = loadReleaseConfig(root);
    const checklist = upgradeChecklist(config);
    expect(checklist.steps.map((s) => s.done)).toEqual([false, false, false, false, false]);
    expect(checklist.missing).toHaveLength(5);
    expect(checklist.releaseAllowed).toBe(false);
    const partial = upgradeChecklist(config, {
      'update-version-pin': true, 'full-regression': true,
      'session-log-recheck': true, 'register-and-notice': true,
    });
    expect(partial.missing).toEqual(['installer-regression']);
    expect(partial.releaseAllowed).toBe(false);
    expect(partial.note).toContain('缺一不发版');
  });

  it('更新渠道 none：状态为本地 seam，检查更新返回 UPDATE_CHANNEL_UNAVAILABLE', () => {
    const config = loadReleaseConfig(root);
    const policy = readReleasePolicy(root);
    expect(updateStatus(config, policy)).toMatchObject({
      channel: 'none', artifact: 'not-built', checked: false, networkUsed: false, source: 'local-seam',
    });
    expect(() => assertUpdateCheck(config, policy)).toThrow(/更新渠道未启用/);
  });

  it('system:doctor 给出可操作提示、8 项结构化诊断与 dsh doctor seam 状态', () => {
    const report = runDoctor({
      root, env: { YOUKNOW_WORKSPACE: 'D:\\ws' }, nodeVersion: '24.9.0',
      pnpmVersion: '11.28.5', nativeCheck: () => ({ available: true, detail: 'ok' }),
      exists: () => true,
    });
    expect(report.checks.map((c) => c.name)).toEqual([
      'node', 'pnpm', 'dsh', 'nativeModule', 'workspace', 'env', 'telemetry', 'runtimeCombo',
    ]);
    expect(report.hints.join(' ')).toContain('DSH_TELEMETRY_DISABLED');
    expect(report.dshDoctor).toMatchObject({ invoked: false, source: 'local-seam', available: false });
    expect(report.dshDoctor.note).toContain('未执行真实 dsh doctor 进程');
  });
});
