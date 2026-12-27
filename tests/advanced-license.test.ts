import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAdvancedConfig, resolveCapability, type AdvancedConfig } from '../electron/src/advanced/advancedConfig.js';
import { auditAdvancedCompliance, auditAdvancedLicenses, assertLicenseApproved } from '../electron/src/advanced/licenseAudit.js';
import { runComplianceCheck } from '../electron/src/compliance/check.js';
import { AppError } from '../electron/src/server/errors.js';

const root = path.resolve(import.meta.dirname, '..');
const config = loadAdvancedConfig(root);

function codeOf(fn: () => unknown): string {
  try { fn(); return ''; } catch (e) { return (e as AppError).code; }
}

describe('M5 二进制 / SDK 许可逐项审计', () => {
  it('清单 8 条、6 项 blocked、微信桥 SDK 单独书面结论', () => {
    const v = auditAdvancedLicenses(config);
    expect(v.entries).toHaveLength(8);
    expect(v.blocked).toEqual([
      'document-office', 'media-asr', 'kbp-external', 'local-gateway', 'url-import', 'wechat-bridge',
    ]);
    expect(v.allCleared).toBe(false);
    expect(v.sdkConclusion?.id).toBe('la-08');
    expect(v.sdkConclusion?.separateAudit).toBe(true);
    expect(v.sdkConclusion?.conclusion).toContain('未通过前不加载');
    expect(v.binaryAssets.map((a) => [a.id, a.kind])).toEqual([
      ['officecli', 'binary'], ['python-venv', 'binary'], ['ffmpeg', 'binary'], ['wechat-sdk', 'sdk'],
    ]);
    expect(v.binaryAssets.every((a) => a.packaging === '未引入' && a.redistribution === '禁止随包分发')).toBe(true);
  });

  it('blocked 能力不加载并返回 ADVANCED_LICENSE_PENDING，本机能力放行', () => {
    expect(codeOf(() => assertLicenseApproved(config, resolveCapability(config, 'wechat-bridge'))))
      .toBe('ADVANCED_LICENSE_PENDING');
    expect(codeOf(() => assertLicenseApproved(config, resolveCapability(config, 'media-asr'))))
      .toBe('ADVANCED_LICENSE_PENDING');
    expect(codeOf(() => assertLicenseApproved(config, resolveCapability(config, 'growth-profile')))).toBe('');
    expect(codeOf(() => assertLicenseApproved(config, resolveCapability(config, 'app-selfmanage')))).toBe('');
  });

  it('合规门禁：默认不加载 / 出网总闸关闭 / SDK 单独审计三项齐备', () => {
    const a = auditAdvancedCompliance(config, { enabled: [], network: 'disabled' });
    expect(a.ok).toBe(true);
    expect(a.problems).toEqual([]);
    expect(a.entries).toBe(8);
    expect(a.blocked).toBe(6);
    expect(a.sdkSeparateAudit).toBe(true);
    expect(a.defaultDisabled).toBe(true);
    expect(a.outboundDisabled).toBe(true);
    expect(runComplianceCheck(root).checks.advancedAudit.ok).toBe(true);
  });

  it('默认启用非空 / 总闸非 disabled / SDK 单独结论缺失都阻断', () => {
    expect(auditAdvancedCompliance(config, { enabled: ['growth-profile'], network: 'disabled' }).problems.join(' '))
      .toContain('默认启用清单非空');
    expect(auditAdvancedCompliance(config, { enabled: [], network: 'enabled' }).problems.join(' '))
      .toContain('出网总闸未关闭');
    const broken: AdvancedConfig = {
      ...config,
      licenseAudit: config.licenseAudit.map((e) => e.id === 'la-08' ? { ...e, conclusion: '' } : e),
    };
    expect(auditAdvancedCompliance(broken, { enabled: [], network: 'disabled' }).problems.join(' '))
      .toContain('微信桥 SDK 缺少单独许可审计书面结论');
  });

  it('二进制能力擅自标 approved 会被许可门禁拒绝', () => {
    const broken: AdvancedConfig = {
      ...config,
      licenseAudit: config.licenseAudit.map((e) => e.id === 'la-02' ? { ...e, status: 'approved' as const } : e),
    };
    const a = auditAdvancedCompliance(broken, { enabled: [], network: 'disabled' });
    expect(a.ok).toBe(false);
    expect(a.problems.join(' ')).toContain('不得标为 approved');
  });
});
