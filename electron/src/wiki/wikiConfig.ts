/**
 * M3 配置层：三档检索组合、ctx.tools 插件清单、executor 查表名、ctx.skills 手册索引与高风险规则。
 * 配置强校验在装配阶段完成；运行时只按 id 查表，不写按工具 id / 档名的分支。
 */
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../server/errors.js';
import type { ToolSchema } from '../bridge/pluginRegistry.js';

export interface WikiTierConfig {
  id: string;
  label: string;
  plugins: string[];
  limit: number;
}

export interface WikiToolConfig {
  id: string;
  form: string;
  executor: string;
  input: ToolSchema;
}

export interface WikiSkillConfig {
  id: string;
  scope: string;
  path: string;
  priority: number;
  enabled: boolean;
}

export interface WikiRiskRules {
  highRiskPatchKeys: string[];
  highRiskBodyChars: number;
  requirePassageForEverySource: boolean;
}

export interface WikiConfig {
  tiers: WikiTierConfig[];
  tools: WikiToolConfig[];
  executors: string[];
  skills: WikiSkillConfig[];
  riskRules: WikiRiskRules;
}

export const WIKI_FORMS = ['retrieval', 'proposal', 'audit'] as const;

export function loadWikiConfig(root: string): WikiConfig {
  const file = path.join(root, 'harness', 'plugins', 'wiki.json');
  if (!fs.existsSync(file)) throw new AppError('INVALID_ARGUMENT', '缺少 harness/plugins/wiki.json');
  const c = JSON.parse(fs.readFileSync(file, 'utf8')) as WikiConfig;
  if (!Array.isArray(c.tiers) || !c.tiers.length) throw new AppError('INVALID_ARGUMENT', 'wiki 三档配置缺失');
  if (!Array.isArray(c.tools) || !c.tools.length) throw new AppError('INVALID_ARGUMENT', 'wiki 工具清单缺失');
  if (!Array.isArray(c.executors) || !c.executors.length) throw new AppError('INVALID_ARGUMENT', 'wiki executor 查表缺失');
  if (!Array.isArray(c.skills)) throw new AppError('INVALID_ARGUMENT', 'wiki skills 配置缺失');
  if (!c.riskRules || !Array.isArray(c.riskRules.highRiskPatchKeys)) throw new AppError('INVALID_ARGUMENT', 'wiki 风险规则缺失');

  const toolIds = new Set<string>();
  for (const t of c.tools) {
    if (!/^[a-z][a-z0-9-]*$/.test(t.id) || toolIds.has(t.id)) {
      throw new AppError('INVALID_ARGUMENT', `wiki 工具 id 不规范或重复：${t.id}`);
    }
    toolIds.add(t.id);
    if (!(WIKI_FORMS as readonly string[]).includes(t.form)) {
      throw new AppError('INVALID_ARGUMENT', `wiki 工具形态未声明：${t.form}`);
    }
    if (!c.executors.includes(t.executor)) {
      throw new AppError('INVALID_ARGUMENT', `wiki 执行形态未登记：${t.executor}`);
    }
    if (t.input?.type !== 'object') throw new AppError('INVALID_ARGUMENT', `wiki 工具 ${t.id} 缺少 input Schema`);
  }

  const tierIds = new Set<string>();
  for (const t of c.tiers) {
    if (!/^[a-z][a-z0-9-]*$/.test(t.id) || tierIds.has(t.id)) {
      throw new AppError('INVALID_ARGUMENT', `wiki 档位 id 不规范或重复：${t.id}`);
    }
    tierIds.add(t.id);
    if (!Number.isInteger(t.limit) || t.limit < 1 || t.limit > 50) {
      throw new AppError('INVALID_ARGUMENT', `wiki 档位 limit 不合法：${t.id}`);
    }
    if (!Array.isArray(t.plugins) || !t.plugins.length) {
      throw new AppError('INVALID_ARGUMENT', `wiki 档位未挂插件：${t.id}`);
    }
    for (const id of t.plugins) {
      if (!toolIds.has(id)) throw new AppError('INVALID_ARGUMENT', `wiki 档位 ${t.id} 挂了未登记插件：${id}`);
      const t2 = c.tools.find((x) => x.id === id);
      if (t2?.form !== 'retrieval') throw new AppError('INVALID_ARGUMENT', `wiki 档位 ${t.id} 只能挂检索插件`);
    }
  }

  const skillIds = new Set<string>();
  for (const s of c.skills) {
    if (!/^[a-z][a-z0-9-]*$/.test(s.id) || skillIds.has(s.id)) {
      throw new AppError('INVALID_ARGUMENT', `wiki skill id 不规范或重复：${s.id}`);
    }
    skillIds.add(s.id);
    if (!Number.isInteger(s.priority)) throw new AppError('INVALID_ARGUMENT', `wiki skill 优先级非法：${s.id}`);
    if (!fs.existsSync(path.join(root, s.path))) throw new AppError('INVALID_ARGUMENT', `wiki skill 手册不存在：${s.path}`);
  }
  return c;
}

/** 按档名查表；未启用 / 被 deny 的档返回 NOT_ENABLED，不静默退化到默认档。 */
export function resolveTier(config: WikiConfig, enabled: string[], deny: string[], requested?: string): WikiTierConfig {
  const id = requested && requested.length ? requested : '';
  const tier = config.tiers.find((t) => t.id === id);
  if (!tier) throw new AppError('INVALID_ARGUMENT', `检索档位未登记：${id || '(未指定)'}`);
  if (deny.includes(tier.id) || !enabled.includes(tier.id)) {
    throw new AppError('NOT_ENABLED', `检索档位未开放：${tier.id}`);
  }
  return tier;
}

/** 最小 JSON Schema 子集：required + type；不引入 zod 等新依赖。 */
export function checkWikiParams(schema: ToolSchema, params: Record<string, unknown>): string[] {
  const problems: string[] = [];
  for (const key of schema.required ?? []) {
    if (params[key] === undefined || params[key] === null) problems.push(`缺少参数：${key}`);
  }
  for (const [key, value] of Object.entries(params)) {
    const spec = schema.properties[key];
    if (!spec) { problems.push(`未登记参数：${key}`); continue; }
    const actual = spec.type === 'array' ? (Array.isArray(value) ? 'array' : typeof value)
      : spec.type === 'object' ? (value && typeof value === 'object' && !Array.isArray(value) ? 'object' : typeof value)
        : typeof value;
    if (actual !== spec.type) problems.push(`${key} 类型应为 ${spec.type}`);
  }
  return problems;
}
