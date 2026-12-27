import fs from 'node:fs';
import path from 'node:path';
import type { ErrorCode } from '../server/errors.js';

/** 配置层叠加顺序（有序 bundles → profile 自身 patch → $DSH_HOME 级 patch → --patch）。 */
export const CONFIG_LAYERS = ['bundles', 'profile-patch', 'home-patch', '--patch'] as const;

export function applyPatch<T extends Record<string, unknown>>(base: T, patch: Record<string, unknown>): T {
  // 整块覆盖而非深合并：patch 里出现的 key 直接替换整块
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) result[key] = value;
  return result as T;
}

/** 只取顶层键（行首为字母且含冒号），缩进的子键不视为整块键。 */
export function patchKeys(root: string): string[] {
  const patchFile = path.join(root, 'harness', 'profiles', 'cordis.patch.yml');
  if (!fs.existsSync(patchFile)) return [];
  return fs.readFileSync(patchFile, 'utf8').split(/\r?\n/)
    .filter((l) => /^[a-zA-Z]/.test(l) && l.includes(':'))
    .map((l) => l.split(':')[0] as string);
}

export interface ConfigDump {
  layers: readonly string[];
  patchFile: string;
  keys: string[];
  documented: boolean;
}

export function dumpConfig(root: string): ConfigDump {
  const patchFile = path.join(root, 'harness', 'profiles', 'cordis.patch.yml');
  return {
    layers: CONFIG_LAYERS,
    patchFile: path.relative(root, patchFile),
    keys: patchKeys(root),
    documented: fs.existsSync(path.join(root, 'docs', 'patch-coverage.md')),
  };
}

export function checkPatchScope(root: string): { ok: boolean; errCode: 0 | ErrorCode; problems: string[] } {
  const problems: string[] = [];
  const doc = path.join(root, 'docs', 'patch-coverage.md');
  if (!fs.existsSync(doc)) {
    return { ok: false, errCode: 'PATCH_SCOPE_UNDOCUMENTED', problems: ['缺少 docs/patch-coverage.md 覆盖范围文档'] };
  }
  const text = fs.readFileSync(doc, 'utf8');
  if (!text.includes('cordis.patch.yml')) problems.push('覆盖范围文档未登记 cordis.patch.yml');
  for (const layer of CONFIG_LAYERS) {
    if (!text.includes(layer)) problems.push(`覆盖范围文档未写明配置层：${layer}`);
  }
  // 整块覆盖的每一个顶层键都必须在覆盖表登记，否则无法判断它替换了什么。
  for (const key of patchKeys(root)) {
    if (!text.includes(`\`${key}\``)) problems.push(`覆盖范围文档未登记 patch 键：${key}`);
  }
  return {
    ok: problems.length === 0,
    errCode: problems.length ? 'PATCH_SCOPE_UNDOCUMENTED' : 0,
    problems,
  };
}

export interface ToolVisibility {
  enabled: string[];
  order: string[];
  deny: string[];
}

const VISIBILITY_KEYS = ['enabled', 'order', 'deny'] as const;

function parseInlineList(line: string): string[] {
  const match = /\[([^\]]*)\]/.exec(line);
  if (!match?.[1]) return [];
  return match[1].split(',').map((s) => s.trim()).filter(Boolean);
}

export interface WikiTierVisibility {
  enabled: string[];
  defaultTier: string;
  deny: string[];
}

/** 三档检索的启用组合 / 默认档 / 拒绝档只由 patch 的 wikiTiers 整块给出。 */
export function readWikiTiers(root: string): WikiTierVisibility {
  const patchFile = path.join(root, 'harness', 'profiles', 'cordis.patch.yml');
  const result: WikiTierVisibility = { enabled: [], defaultTier: '', deny: [] };
  if (!fs.existsSync(patchFile)) return result;
  const lines = fs.readFileSync(patchFile, 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => /^wikiTiers:/.test(l));
  if (start < 0) return result;
  for (const line of lines.slice(start + 1)) {
    if (/^[a-zA-Z]/.test(line)) break;
    const m = /^\s+([a-zA-Z]+):\s*(.*)$/.exec(line);
    if (!m?.[1]) continue;
    const key = m[1];
    if (key === 'enabled' || key === 'deny') result[key] = parseInlineList(line);
    else if (key === 'default') result.defaultTier = (m[2] ?? '').trim();
  }
  return result;
}

export interface AgentEcosystemVisibility {
  enabled: string[];
  defaultScope: string;
  deny: string[];
}

/** M4 生态能力挂载 / 默认 Skill scope / 拒绝能力只由 patch 的 agentEcosystem 整块给出。 */
export function readAgentEcosystem(root: string): AgentEcosystemVisibility {
  const patchFile = path.join(root, 'harness', 'profiles', 'cordis.patch.yml');
  const result: AgentEcosystemVisibility = { enabled: [], defaultScope: '', deny: [] };
  if (!fs.existsSync(patchFile)) return result;
  const lines = fs.readFileSync(patchFile, 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => /^agentEcosystem:/.test(l));
  if (start < 0) return result;
  for (const line of lines.slice(start + 1)) {
    if (/^[a-zA-Z]/.test(line)) break;
    const m = /^\s+([a-zA-Z]+):\s*(.*)$/.exec(line);
    if (!m?.[1]) continue;
    const key = m[1];
    if (key === 'enabled' || key === 'deny') result[key] = parseInlineList(line);
    else if (key === 'default') result.defaultScope = (m[2] ?? '').trim();
  }
  return result;
}

export interface AdvancedCapabilitiesVisibility {
  enabled: string[];
  deny: string[];
  network: string;
}

/** M5 八项高级能力的启用清单 / 拒绝清单 / 出网总闸只由 advancedCapabilities 整块给出；默认全空且关闭。 */
export function readAdvancedCapabilities(root: string): AdvancedCapabilitiesVisibility {
  const patchFile = path.join(root, 'harness', 'profiles', 'cordis.patch.yml');
  const result: AdvancedCapabilitiesVisibility = { enabled: [], deny: [], network: '' };
  if (!fs.existsSync(patchFile)) return result;
  const lines = fs.readFileSync(patchFile, 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => /^advancedCapabilities:/.test(l));
  if (start < 0) return result;
  for (const line of lines.slice(start + 1)) {
    if (/^[a-zA-Z]/.test(line)) break;
    const m = /^\s+([a-zA-Z]+):\s*(.*)$/.exec(line);
    if (!m?.[1]) continue;
    const key = m[1];
    if (key === 'enabled' || key === 'deny') result[key] = parseInlineList(line);
    else if (key === 'network') result.network = (m[2] ?? '').trim();
  }
  return result;
}

export interface ReleasePolicyVisibility {
  enabled: string[];
  defaultStrategy: string;
  deny: string[];
  network: string;
}

/** M6 发行能力挂载 / 默认更新策略 / 出网面只由 patch 的 releasePolicy 整块给出；默认不接更新服务器。 */
export function readReleasePolicy(root: string): ReleasePolicyVisibility {
  const patchFile = path.join(root, 'harness', 'profiles', 'cordis.patch.yml');
  const result: ReleasePolicyVisibility = { enabled: [], defaultStrategy: '', deny: [], network: '' };
  if (!fs.existsSync(patchFile)) return result;
  const lines = fs.readFileSync(patchFile, 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => /^releasePolicy:/.test(l));
  if (start < 0) return result;
  for (const line of lines.slice(start + 1)) {
    if (/^[a-zA-Z]/.test(line)) break;
    const m = /^\s+([a-zA-Z]+):\s*(.*)$/.exec(line);
    if (!m?.[1]) continue;
    const key = m[1];
    if (key === 'enabled' || key === 'deny') result[key] = parseInlineList(line);
    else if (key === 'default') result.defaultStrategy = (m[2] ?? '').trim();
    else if (key === 'network') result.network = (m[2] ?? '').trim();
  }
  return result;
}

/** 显隐与排序只由 patch 整块给出；不解析任意 YAML，只接受本工程声明的行内列表子集。 */
export function readToolVisibility(root: string): ToolVisibility {
  const patchFile = path.join(root, 'harness', 'profiles', 'cordis.patch.yml');
  const result: ToolVisibility = { enabled: [], order: [], deny: [] };
  if (!fs.existsSync(patchFile)) return result;
  const lines = fs.readFileSync(patchFile, 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => /^toolVisibility:/.test(l));
  if (start < 0) return result;
  for (const line of lines.slice(start + 1)) {
    if (/^[a-zA-Z]/.test(line)) break;
    const m = /^\s+([a-zA-Z]+):/.exec(line);
    if (!m?.[1]) continue;
    const key = m[1];
    if ((VISIBILITY_KEYS as readonly string[]).includes(key)) {
      result[key as keyof ToolVisibility] = parseInlineList(line);
    }
  }
  return result;
}
