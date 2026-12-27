/**
 * M5 许可与二进制逐项审计：清单来自 harness/plugins/advanced.json，书面结论同步
 * docs/advanced-license-audit.md 与 NOTICE。审计 blocked 的能力一律不加载。
 */
import { AppError } from '../server/errors.js';
import { auditEntryFor, type AdvancedConfig, type CapabilityConfig, type LicenseAuditEntry } from './advancedConfig.js';

export interface LicenseAuditView {
  entries: LicenseAuditEntry[];
  blocked: string[];
  sdkConclusion: LicenseAuditEntry | null;
  binaryAssets: AdvancedConfig['binaryAssets'];
  /** 全部条目均非 blocked 才为 true；默认配置为 false（未通过则不加载）。 */
  allCleared: boolean;
}

export function auditAdvancedLicenses(config: AdvancedConfig): LicenseAuditView {
  const entries = config.licenseAudit.map((a) => ({ ...a }));
  const blocked = entries.filter((e) => e.status === 'blocked').map((e) => e.capability);
  const sdkConclusion = entries.find((e) => e.kind === 'sdk' && e.separateAudit) ?? null;
  return {
    entries,
    blocked,
    sdkConclusion,
    binaryAssets: config.binaryAssets.map((a) => ({ ...a })),
    allCleared: blocked.length === 0,
  };
}

/** 未通过许可审计的能力不加载；返回明确错误码，不静默退化、不伪造实现。 */
export function assertLicenseApproved(config: AdvancedConfig, capability: CapabilityConfig): void {
  const entry = auditEntryFor(config, capability.id);
  if (entry.status === 'blocked') {
    throw new AppError('ADVANCED_LICENSE_PENDING', `${capability.id}：${entry.conclusion}`);
  }
}

/** 合规门禁用的静态结论：默认不加载、出网总闸关闭、SDK 单独审计条目齐备。 */
export interface AdvancedComplianceAudit {
  ok: boolean;
  scanned: number;
  problems: string[];
  entries: number;
  blocked: number;
  sdkSeparateAudit: boolean;
  defaultDisabled: boolean;
  outboundDisabled: boolean;
}

export function auditAdvancedCompliance(
  config: AdvancedConfig,
  visibility: { enabled: string[]; network: string },
): AdvancedComplianceAudit {
  const problems: string[] = [];
  const view = auditAdvancedLicenses(config);
  const sdkSeparateAudit = view.sdkConclusion !== null && Boolean(view.sdkConclusion?.conclusion.trim());
  const defaultDisabled = visibility.enabled.length === 0;
  const outboundDisabled = visibility.network === 'disabled';
  const scanned = config.capabilities.length + config.binaryAssets.length + config.licenseAudit.length;
  if (!sdkSeparateAudit) problems.push('微信桥 SDK 缺少单独许可审计书面结论');
  if (!defaultDisabled) problems.push('高级能力默认启用清单非空，违反默认不加载');
  if (!outboundDisabled) problems.push('出网总闸未关闭，违反默认不加载');
  for (const cap of config.capabilities) {
    const entry = auditEntryFor(config, cap.id);
    if (cap.binaries.length && !entry.conclusion.trim()) problems.push(`二进制许可结论缺失：${cap.id}`);
    if (entry.status === 'approved' && cap.binaries.length) {
      problems.push(`二进制能力在许可未随包核实前不得标为 approved：${cap.id}`);
    }
  }
  return {
    ok: problems.length === 0,
    scanned,
    problems,
    entries: view.entries.length,
    blocked: view.blocked.length,
    sdkSeparateAudit,
    defaultDisabled,
    outboundDisabled,
  };
}
