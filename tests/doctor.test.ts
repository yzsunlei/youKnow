import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { probePnpmVersion, readHarnessVersion, readRuntimeCombo, runDoctor } from '../electron/src/server/doctor.js';
import { PINNED_SHA1, PINNED_SHA256 } from '../electron/src/bridge/versionPin.js';

const dirs: string[] = [];
function fixture(dsh = '0.2.2-rc.5', withChecksum = true): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-doc-'));
  dirs.push(d);
  fs.writeFileSync(path.join(d, 'desktop-runtime.json'), JSON.stringify({
    electron: '38.7.2', node: '>=24.9.0', pnpm: '11.28.5', betterSqlite3: '12.4.1', dsh: '0.2.2-rc.5',
  }));
  fs.mkdirSync(path.join(d, 'harness'));
  fs.writeFileSync(path.join(d, 'harness', 'VERSION'),
    `version=${dsh}\n${withChecksum ? `sha256=${PINNED_SHA256}` : ''}\nsha1=${PINNED_SHA1}\n` +
    'integrity=sha512-cNbp12tLYLUTXaVli7zwwMjzmmEVCD1PRldg4oKtXM4+lFYckcaliMS2PU/FoThB4iAN/fKOSID0nrtRZU4Gjw==\n' +
    'tarball=https://registry.npmjs.org/@deepseek-ai/dsh/-/dsh-0.2.2-rc.5.tgz\n');
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const baseEnv = { YOUKNOW_WORKSPACE: 'D:\\ws', DSH_TELEMETRY_DISABLED: '1' };

describe('system:doctor 环境诊断', () => {
  it('返回 Node / pnpm / dsh 版本与校验和、原生模块、工作区、环境检查结果', () => {
    const root = fixture();
    const r = runDoctor({ root, env: baseEnv, nodeVersion: '24.9.0', pnpmVersion: '11.28.5', nativeCheck: () => ({ available: true, detail: 'ok' }) });
    expect(r.node).toEqual({ current: '24.9.0', required: '>=24.9.0', ok: true });
    expect(r.pnpm.ok).toBe(true);
    expect(r.dsh).toEqual({ pinned: '0.2.2-rc.5', checksum: PINNED_SHA256, installed: '0.2.2-rc.5', ok: true });
    expect(r.nativeModule.available).toBe(true);
    expect(r.workspace.dir).toBe('D:\\ws');
    expect(r.env.telemetryDisabled).toBe(true);
    expect(r.runtimeCombo.consistent).toBe(true);
    expect(r.checks.map((c) => c.name)).toEqual([
      'node', 'pnpm', 'dsh', 'nativeModule', 'workspace', 'env', 'telemetry', 'runtimeCombo',
    ]);
    expect(r.dshDoctor).toMatchObject({ invoked: false, source: 'local-seam' });
    expect(r.ok).toBe(true);
    expect(r.errCode).toBe(0);
  });

  it('内核版本漂移返回 DSH_VERSION_MISMATCH 并拒绝启动内核', () => {
    const r = runDoctor({ root: fixture('0.3.0-rc.1'), env: baseEnv, nodeVersion: '24.9.0', pnpmVersion: '11.28.5' });
    expect(r.errCode).toBe('DSH_VERSION_MISMATCH');
    expect(r.dsh.ok).toBe(false);
    expect(r.runtimeCombo.problems.join(' ')).toContain('不一致');
  });

  it('缺少校验和 / Node 版本不足 / 遥测未关 / 原生模块不可用均给出明确问题', () => {
    const r = runDoctor({
      root: fixture('0.2.2-rc.5', false),
      env: { YOUKNOW_WORKSPACE: 'D:\\ws' },
      nodeVersion: '22.23.4',
      pnpmVersion: null,
      nativeCheck: () => ({ available: false, detail: '缺少 VS 构建工具链' }),
    });
    expect(r.node.ok).toBe(false);
    expect(r.env.telemetryDisabled).toBe(false);
    expect(r.problems.join(' ')).toContain('校验和');
    expect(r.problems.join(' ')).toContain('原生模块不可用');
    expect(r.problems.join(' ')).toContain('DSH_TELEMETRY_DISABLED');
    expect(r.hints.join(' ')).toContain('DSH_TELEMETRY_DISABLED=1');
    expect(r.hints.join(' ')).toContain('ABI 137');
    expect(r.ok).toBe(false);
  });

  it('未注入 pnpm 版本时执行真实探测，探测不到不谎报通过', () => {
    const common = {
      root: fixture(), env: baseEnv, nodeVersion: '24.9.0',
      nativeCheck: () => ({ available: true, detail: 'ok' }),
    };
    expect(runDoctor({ ...common, pnpmProbe: () => '11.28.5' }).pnpm)
      .toEqual({ current: '11.28.5', required: '11.28.5', ok: true });
    const missing = runDoctor({ ...common, pnpmProbe: () => null });
    expect(missing.pnpm.ok).toBe(false);
    expect(missing.problems.join(' ')).toContain('pnpm 未安装');
  });

  it('probePnpmVersion 只接受规范版本号，噪声输出与执行异常返回 null', () => {
    expect(probePnpmVersion(() => '11.28.5\n')).toBe('11.28.5');
    expect(probePnpmVersion(() => 'v11.28.5')).toBe('11.28.5');
    expect(probePnpmVersion(() => 'Preparing pnpm@11.28.5 ...')).toBeNull();
    expect(probePnpmVersion(() => { throw new Error('ENOENT'); })).toBeNull();
  });

  it('readRuntimeCombo 与 readHarnessVersion 读取唯一来源', () => {
    const root = fixture();
    expect(readRuntimeCombo(root).dsh).toBe('0.2.2-rc.5');
    expect(readHarnessVersion(root)).toEqual({ version: '0.2.2-rc.5', checksum: PINNED_SHA256 });
  });
});
