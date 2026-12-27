/**
 * M5 配置层：八项高级能力按价值顺序登记，每项声明 executor、ctx.tools 插件、必要 Skill、
 * 出网面、本机绑定、依赖二进制、许可审计条目与状态 Schema。
 * 配置强校验在装配阶段完成；运行时只按 id / executor 名查表，不写按能力名的分支。
 * 本模块默认不加载，不得被 03–07 反向依赖。
 */
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../server/errors.js';
import type { ArtifactSchema } from '../artifacts/schemaRegistry.js';

export const NETWORK_MODES = ['none', 'localhost', 'outbound'] as const;
export type NetworkMode = (typeof NETWORK_MODES)[number];
export const AUDIT_STATUSES = ['approved', 'blocked', 'not-required'] as const;
export type AuditStatus = (typeof AUDIT_STATUSES)[number];
export const AUDIT_KINDS = ['binary', 'sdk', 'network', 'local'] as const;
export type AuditKind = (typeof AUDIT_KINDS)[number];
export const CAPABILITY_STATUSES = [
  'enabled', 'disabled', 'denied', 'license-pending', 'outbound-disabled',
] as const;
export type CapabilityStatus = (typeof CAPABILITY_STATUSES)[number];

export interface CapabilityConfig {
  id: string;
  order: number;
  executor: string;
  plugins: string[];
  skills: string[];
  network: NetworkMode;
  bind?: string;
  binaries: string[];
  licenseAudit: string;
  stateSchema: string;
}
export interface BinaryAssetConfig {
  id: string; kind: 'binary' | 'sdk'; packaging: string; license: string;
  redistribution: string; requiredBy: string[];
}
export interface LicenseAuditEntry {
  id: string; capability: string; component: string; kind: AuditKind;
  status: AuditStatus; separateAudit: boolean; conclusion: string;
}
export interface GrowthProfileConfig {
  dataSources: string[]; forbiddenLabels: string[]; upload: boolean;
}
export interface SelfManageConfig {
  settingsKeys: string[]; forbiddenTargets: string[];
}
export interface AdvancedConfig {
  capabilities: CapabilityConfig[];
  executors: string[];
  networkModes: NetworkMode[];
  bindAllowlist: string[];
  stateSchemas: string[];
  binaryAssets: BinaryAssetConfig[];
  licenseAudit: LicenseAuditEntry[];
  growthProfile: GrowthProfileConfig;
  selfManage: SelfManageConfig;
}

const ID_RE = /^[a-z][a-z0-9-]*$/;

function isIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((x) => typeof x === 'string' && ID_RE.test(x));
}

function uniqueIds(list: string[]): boolean {
  return new Set(list).size === list.length;
}

function bad(message: string): never {
  throw new AppError('INVALID_ARGUMENT', `高级能力配置强校验失败：${message}`);
}

/** 八项能力固定按价值顺序 1..8；新增同类能力只加配置，不改运行时分支。 */
export function loadAdvancedConfig(root: string): AdvancedConfig {
  const file = path.join(root, 'harness', 'plugins', 'advanced.json');
  if (!fs.existsSync(file)) bad('缺少 harness/plugins/advanced.json');
  const c = JSON.parse(fs.readFileSync(file, 'utf8')) as AdvancedConfig;

  if (!Array.isArray(c.capabilities) || !c.capabilities.length) bad('能力清单缺失');
  const ids = c.capabilities.map((x) => x.id);
  if (!isIdList(ids) || !uniqueIds(ids)) bad('能力 id 不规范或重复');
  for (let i = 0; i < c.capabilities.length; i++) {
    const cap = c.capabilities[i] as CapabilityConfig;
    if (cap.order !== i + 1) bad(`能力价值顺序必须连续递增：${cap.id}`);
    if (!(NETWORK_MODES as readonly string[]).includes(cap.network)) bad(`出网面未声明：${cap.id}`);
    if (!isIdList(cap.plugins) || !cap.plugins.length) bad(`ctx.tools 插件清单不规范：${cap.id}`);
    if (!isIdList(cap.skills) || !cap.skills.length) bad(`必要 Skill 清单不规范：${cap.id}`);
    if (!isIdList(cap.binaries)) bad(`二进制清单不规范：${cap.id}`);
    if (typeof cap.licenseAudit !== 'string' || !ID_RE.test(cap.licenseAudit)) bad(`许可审计条目不规范：${cap.id}`);
    if (typeof cap.stateSchema !== 'string' || !ID_RE.test(cap.stateSchema)) bad(`状态 Schema 未登记：${cap.id}`);
    // 本地网关仅绑本机地址；其它出网面不得声明 bind，避免公网暴露端口。
    if (cap.network === 'localhost') {
      if (typeof cap.bind !== 'string' || !(c.bindAllowlist ?? []).includes(cap.bind)) {
        bad(`本地能力必须绑本机地址且在白名单内：${cap.id}`);
      }
    } else if (cap.bind !== undefined) bad(`非 localhost 能力不得声明 bind：${cap.id}`);
    for (const skill of cap.skills) {
      if (!fs.existsSync(path.join(root, 'harness', 'plugins', 'skills', `${skill}.md`))) {
        bad(`必要 Skill 手册不存在：${skill}`);
      }
    }
  }

  if (!Array.isArray(c.executors) || !isIdList(c.executors) || !uniqueIds(c.executors)) {
    bad('executor 查表缺失或不规范');
  }
  const executorIds = new Set(c.executors);
  for (const cap of c.capabilities) {
    if (!executorIds.has(cap.executor)) bad(`能力 ${cap.id} 的 executor 未登记：${cap.executor}`);
  }
  // 允许同类能力复用同一 executor 形态：新增能力只加配置，运行时查表与分支零改动。
  for (const name of c.executors) {
    if (!c.capabilities.some((x) => x.executor === name)) bad(`executor 查表项未被任何能力引用：${name}`);
  }

  if (!Array.isArray(c.networkModes) || c.networkModes.length !== NETWORK_MODES.length
    || !c.networkModes.every((m, i) => m === NETWORK_MODES[i])) bad('出网面枚举必须与清单一致');
  if (!Array.isArray(c.bindAllowlist) || !c.bindAllowlist.length
    || !c.bindAllowlist.every((b) => b === '127.0.0.1' || b === '::1')) {
    bad('本机绑定白名单只允许回环地址');
  }
  if (!Array.isArray(c.stateSchemas) || !isIdList(c.stateSchemas) || !uniqueIds(c.stateSchemas)) {
    bad('状态 Schema 清单不规范');
  }
  for (const cap of c.capabilities) {
    if (!c.stateSchemas.includes(cap.stateSchema)) bad(`状态 Schema 未登记：${cap.stateSchema}`);
  }

  if (!Array.isArray(c.binaryAssets)) bad('二进制 / SDK 清单缺失');
  const assetIds = c.binaryAssets.map((a) => a.id);
  if (!isIdList(assetIds) || !uniqueIds(assetIds)) bad('二进制 / SDK id 不规范或重复');
  const assetSet = new Set(assetIds);
  for (const a of c.binaryAssets) {
    if (a.kind !== 'binary' && a.kind !== 'sdk') bad(`二进制种类未声明：${a.id}`);
    if (!a.packaging?.trim() || !a.license?.trim() || !a.redistribution?.trim()) {
      bad(`二进制打包 / 许可 / 再分发义务未记录：${a.id}`);
    }
    if (!isIdList(a.requiredBy)) bad(`二进制引用清单不规范：${a.id}`);
  }
  for (const cap of c.capabilities) {
    for (const id of cap.binaries) {
      if (!assetSet.has(id)) bad(`能力 ${cap.id} 引用了未登记二进制：${id}`);
    }
  }
  for (const a of c.binaryAssets) {
    for (const id of a.requiredBy) {
      const cap = c.capabilities.find((x) => x.id === id);
      if (!cap || !cap.binaries.includes(a.id)) bad(`二进制 ${a.id} 的 requiredBy 与能力清单不一致：${id}`);
    }
  }

  if (!Array.isArray(c.licenseAudit) || c.licenseAudit.length !== c.capabilities.length) {
    bad('许可审计条目必须与能力一一对应');
  }
  const auditIds = c.licenseAudit.map((a) => a.id);
  if (!isIdList(auditIds) || !uniqueIds(auditIds)) bad('许可审计条目 id 不规范或重复');
  for (const cap of c.capabilities) {
    const entry = c.licenseAudit.find((a) => a.id === cap.licenseAudit);
    if (!entry) { bad(`能力 ${cap.id} 的许可审计条目未登记`); }
    if ((entry as LicenseAuditEntry).capability !== cap.id) bad(`许可审计条目归属不一致：${cap.id}`);
  }
  for (const a of c.licenseAudit) {
    if (!(AUDIT_STATUSES as readonly string[]).includes(a.status)) bad(`审计状态未声明：${a.id}`);
    if (!(AUDIT_KINDS as readonly string[]).includes(a.kind)) bad(`审计种类未声明：${a.id}`);
    if (!a.conclusion?.trim()) bad(`审计书面结论缺失：${a.id}`);
    if (typeof a.separateAudit !== 'boolean') bad(`单独审计标记缺失：${a.id}`);
    if (!c.capabilities.some((x) => x.id === a.capability)) bad(`审计条目指向未登记能力：${a.id}`);
    // SDK 必须单独审计；微信桥 SDK 未通过前不加载。
    if (a.kind === 'sdk' && !a.separateAudit) bad(`SDK 许可审计必须单独留档：${a.id}`);
  }
  for (const a of c.binaryAssets) {
    if (a.kind === 'sdk' && !c.licenseAudit.some((e) => e.component === a.id && e.separateAudit)) {
      bad(`SDK 资产缺少单独许可审计条目：${a.id}`);
    }
  }

  const gp = c.growthProfile;
  // 数据源是业务表名（小写下划线），与能力 / executor 的短横线 id 规范不同。
  if (!gp || !Array.isArray(gp.dataSources) || !gp.dataSources.length
    || !gp.dataSources.every((d) => typeof d === 'string' && /^[a-z][a-z0-9_]*$/.test(d))) {
    bad('成长画像本机数据源缺失');
  }
  if (!Array.isArray(gp.forbiddenLabels) || !gp.forbiddenLabels.length
    || !gp.forbiddenLabels.every((l) => typeof l === 'string' && l.trim())) bad('禁用标签清单缺失');
  if (gp.upload !== false) bad('成长画像必须禁止上传');

  const sm = c.selfManage;
  if (!sm || !isIdList(sm.settingsKeys) || !sm.settingsKeys.length) bad('自管理 settings 白名单缺失');
  if (!Array.isArray(sm.forbiddenTargets) || !sm.forbiddenTargets.length
    || !sm.forbiddenTargets.every((t) => typeof t === 'string' && t.trim())) bad('自管理禁止写入目标缺失');
  return c;
}

/** 状态 Schema 独立登记，不与 M2 产物 Schema 混用；文件名与 schemaVersion 必须一致。 */
export function loadStateSchema(root: string, name: string): ArtifactSchema {
  const file = path.join(root, 'harness', 'plugins', 'advanced', `${name}.json`);
  if (!fs.existsSync(file)) bad(`状态 Schema 文件不存在：${name}`);
  const schema = JSON.parse(fs.readFileSync(file, 'utf8')) as ArtifactSchema;
  if (schema.schemaVersion !== name) bad(`状态 Schema 版本与文件名不一致：${name}`);
  if (schema.type !== 'object') bad(`状态 Schema 顶层必须为 object：${name}`);
  return schema;
}

export function resolveCapability(config: AdvancedConfig, id: string): CapabilityConfig {
  const cap = config.capabilities.find((c) => c.id === id);
  if (!cap) bad(`能力未登记：${id || '(未指定)'}`);
  return cap as CapabilityConfig;
}

export function auditEntryFor(config: AdvancedConfig, capabilityId: string): LicenseAuditEntry {
  const cap = resolveCapability(config, capabilityId);
  const entry = config.licenseAudit.find((a) => a.id === cap.licenseAudit);
  if (!entry) bad(`能力许可审计条目未登记：${capabilityId}`);
  return entry as LicenseAuditEntry;
}
