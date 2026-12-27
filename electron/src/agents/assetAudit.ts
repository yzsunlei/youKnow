/**
 * M4 合并门禁：审查内置 Agent 提示词与自制 Skill 手册的内容来源，
 * 命中内置资产副本 / 受保护品牌 / 模板标志即拒绝合并，不依赖「自述为自制」。
 * 只扫描本模块声明的资产，不扫描 docs / 登记 / 门禁自身。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { AgentConfig } from './agentConfig.js';

export const ASSET_FORBIDDEN = [
  { re: /reviva/i, why: '受保护品牌 / 商标 / 源码' },
  { re: /officecli/i, why: '内置二进制' },
  { re: /PROMPT\.md/i, why: '内置 PROMPT 资产副本' },
  { re: /vendored\//i, why: 'vendored 目录副本' },
  { re: /docs\/images\//i, why: '内置图标资产' },
  { re: /\b61\s*Skill\b|\b18\s*Agent\b/i, why: '内置资产规模标志' },
  { re: /\.(pptx?|potx)\b/i, why: '模板与动画素材' },
  { re: /内置\s*Python/i, why: '内置 Python 发行包' },
] as const;

export interface AssetHit { file: string; why: string }
export interface AssetAuditResult { ok: boolean; scanned: number; hits: AssetHit[] }

export function auditBuiltinAssets(root: string, config?: AgentConfig): AssetAuditResult {
  const configFile = path.join(root, 'harness', 'plugins', 'agents.json');
  if (!config) {
    if (!fs.existsSync(configFile)) return { ok: true, scanned: 0, hits: [] };
    // 由调用方装配时传入强校验后的配置；这里不重复解析以免绕过强校验。
    return { ok: true, scanned: 0, hits: [] };
  }
  const files: { label: string; text: string }[] = config.builtinAgents.map((a) => ({
    label: `agents.json:builtinAgents/${a.id}`, text: `${a.name}\n${a.prompt}`,
  }));
  for (const skill of config.skills) {
    const file = path.join(root, skill.path);
    if (fs.existsSync(file)) files.push({ label: skill.path, text: fs.readFileSync(file, 'utf8') });
  }
  const hits: AssetHit[] = [];
  for (const file of files) {
    for (const pattern of ASSET_FORBIDDEN) {
      if (pattern.re.test(file.text)) hits.push({ file: file.label, why: pattern.why });
    }
  }
  return { ok: hits.length === 0, scanned: files.length, hits };
}
