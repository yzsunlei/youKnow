import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runComplianceCheck } from '../electron/src/compliance/check.js';
import { auditLicenses, parseNotice } from '../electron/src/compliance/licenseScan.js';
import { registerComplianceDomain } from '../electron/src/compliance/handlers.js';
import { IpcRegistry } from '../electron/src/server/ipc.js';

const root = path.resolve(import.meta.dirname, '..');

describe('compliance:check 门禁', () => {
  it('真实工程通过全部门禁', () => {
    const r = runComplianceCheck(root);
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.errCode).toBe(0);
    expect(r.checks.borrowRegister.coverage).toBe(1);
    expect(r.checks.cleanRoom.hits).toEqual([]);
    expect(r.checks.versionPin.ok).toBe(true);
    expect(r.checks.patchScope.ok).toBe(true);
    expect(r.checks.env.telemetryDisabled).toBe(true);
    expect(r.checks.releaseGate.ok).toBe(true);
    expect(r.checks.releaseGate.releaseAllowed).toBe(false);
    expect(r.checks.releaseGate.installerArtifact).toBe('not-built');
    expect(r.checks.releaseGate.validationRecord).toBe(true);
  });

  it('NOTICE 逐项登记依赖与许可，版本一致', () => {
    const a = auditLicenses(root);
    expect(a.ok).toBe(true);
    expect(a.dependencies.length).toBeGreaterThanOrEqual(9);
    expect(a.noticeRows.some((r) => r.component === 'DeepSeek Harness (dsh)')).toBe(true);
    expect(parseNotice(fs.readFileSync(path.join(root, 'NOTICE'), 'utf8')).length).toBeGreaterThan(10);
  });

  it('版本漂移 / 登记缺失时返回对应错误码并阻断合并', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-cc-'));
    fs.writeFileSync(path.join(d, 'desktop-runtime.json'), JSON.stringify({ dsh: '0.3.0-rc.1' }));
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ license: 'MIT', dependencies: {}, devDependencies: {} }));
    fs.mkdirSync(path.join(d, 'harness'));
    fs.writeFileSync(path.join(d, 'harness', 'VERSION'), 'version=0.3.0-rc.1\n');
    const r = runComplianceCheck(d, { DSH_TELEMETRY_DISABLED: '1' });
    expect(r.ok).toBe(false);
    expect(r.errCode).toBe('BORROW_REGISTER_MISSING');
    expect(r.problems.join(' ')).toContain('缺少 LICENSES');
    expect(r.problems.join(' ')).toContain('[版本]');
    fs.rmSync(d, { recursive: true, force: true });
  });

  it('compliance:check 通道按域注册且返回统一响应', async () => {
    const registry = new IpcRegistry();
    registerComplianceDomain(registry, root);
    const res = await registry.invoke('compliance:check');
    expect(res.errCode).toBe(0);
    expect((res.data as { ok: boolean }).ok).toBe(true);
  });
});
