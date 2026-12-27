/**
 * M4 配置层：四级 Skill scope、自制内置 Agent / Skill、MCP 每服务器连接插件、
 * 子代理工具面剔除清单、健康检查项与 executor 查表名。
 * 配置强校验在装配阶段完成；运行时只按 id / executor 名查表，不写按能力名 / Agent id 的分支。
 */
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../server/errors.js';

export const SKILL_LAYERS = ['host', 'scope'] as const;
export type SkillLayer = (typeof SKILL_LAYERS)[number];
export const MCP_TRANSPORTS = ['http', 'sse'] as const;
export type McpTransport = (typeof MCP_TRANSPORTS)[number];
export const MCP_UNSUPPORTED_IDS = [
  'prompt-templates', 'elicitation', 'task-based-execution', 'resource-subscription',
] as const;

export interface AgentCapabilityConfig { id: string; executor: string }
export interface SkillScopeConfig { id: string; layer: SkillLayer; priority: number; path: string }
export interface BuiltinAgentConfig {
  id: string; name: string; prompt: string; model: string; skills: string[]; tools: string[];
}
export interface AgentSkillConfig {
  id: string; scope: string; path: string; priority: number; enabled: boolean;
}
export interface McpServerConfig {
  id: string; transport: McpTransport; endpoint: string;
  credentialRef?: string; tools: string[]; enabled: boolean;
}
export interface McpUnsupportedConfig { id: string; hint: string }
export interface SubagentConfig {
  activation: string; excludedGlobalTools: string[]; scopedStatePlugins: string[];
}

export interface AgentConfig {
  capabilities: AgentCapabilityConfig[];
  skillScopes: SkillScopeConfig[];
  builtinAgents: BuiltinAgentConfig[];
  skills: AgentSkillConfig[];
  mcpServers: McpServerConfig[];
  mcpUnsupported: McpUnsupportedConfig[];
  subagent: SubagentConfig;
  bindableTools: string[];
  healthChecks: string[];
  executors: string[];
}

const ID_RE = /^[a-z][a-z0-9-]*$/;

function isIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((x) => typeof x === 'string' && ID_RE.test(x));
}

function uniqueIds(list: string[]): boolean {
  return new Set(list).size === list.length;
}

export function loadAgentConfig(root: string): AgentConfig {
  const file = path.join(root, 'harness', 'plugins', 'agents.json');
  if (!fs.existsSync(file)) throw new AppError('INVALID_ARGUMENT', '缺少 harness/plugins/agents.json');
  const c = JSON.parse(fs.readFileSync(file, 'utf8')) as AgentConfig;

  if (!Array.isArray(c.capabilities) || !c.capabilities.length) throw new AppError('INVALID_ARGUMENT', '生态能力清单缺失');
  const capabilityIds = c.capabilities.map((x) => x.id);
  if (!isIdList(capabilityIds) || !uniqueIds(capabilityIds)) {
    throw new AppError('INVALID_ARGUMENT', '生态能力 id 不规范或重复');
  }
  if (!Array.isArray(c.executors) || !c.executors.length || !isIdList(c.executors) || !uniqueIds(c.executors)) {
    throw new AppError('INVALID_ARGUMENT', '生态 executor 查表缺失或不规范');
  }
  for (const cap of c.capabilities) {
    if (!c.executors.includes(cap.executor)) {
      throw new AppError('INVALID_ARGUMENT', `生态能力 ${cap.id} 的 executor 未登记：${cap.executor}`);
    }
  }

  // 四级优先级：宿主层 + scope 层，数字越小越优先，严格递增避免同义档位。
  if (!Array.isArray(c.skillScopes) || c.skillScopes.length !== 4) {
    throw new AppError('INVALID_ARGUMENT', 'skillScopes 必须为四级');
  }
  const scopeIds = c.skillScopes.map((s) => s.id);
  if (!isIdList(scopeIds) || !uniqueIds(scopeIds)) throw new AppError('INVALID_ARGUMENT', 'skill scope id 不规范或重复');
  let lastPriority = 0;
  const hostLayers = new Set<string>();
  for (const scope of c.skillScopes) {
    if (!(SKILL_LAYERS as readonly string[]).includes(scope.layer)) {
      throw new AppError('INVALID_ARGUMENT', `skill scope 层未声明：${scope.id}`);
    }
    if (!Number.isInteger(scope.priority) || scope.priority <= lastPriority) {
      throw new AppError('INVALID_ARGUMENT', `skill scope 优先级必须严格递增：${scope.id}`);
    }
    lastPriority = scope.priority;
    if (!scope.path.trim()) throw new AppError('INVALID_ARGUMENT', `skill scope 路径为空：${scope.id}`);
    hostLayers.add(scope.layer);
  }
  if (hostLayers.size !== SKILL_LAYERS.length) throw new AppError('INVALID_ARGUMENT', 'skillScopes 必须同时含宿主层与 scope 层');

  if (!Array.isArray(c.builtinAgents) || c.builtinAgents.length < 3 || c.builtinAgents.length > 5) {
    throw new AppError('INVALID_ARGUMENT', '内置 Agent 必须为自制 3~5 个');
  }
  const agentIds = c.builtinAgents.map((a) => a.id);
  if (!isIdList(agentIds) || !uniqueIds(agentIds)) throw new AppError('INVALID_ARGUMENT', '内置 Agent id 不规范或重复');
  for (const a of c.builtinAgents) {
    if (!a.name?.trim() || !a.prompt?.trim() || !a.model?.trim()) {
      throw new AppError('INVALID_ARGUMENT', `内置 Agent 配置不完整：${a.id}`);
    }
    if (!isIdList(a.skills) || !isIdList(a.tools)) {
      throw new AppError('INVALID_ARGUMENT', `内置 Agent 绑定清单不规范：${a.id}`);
    }
  }

  if (!Array.isArray(c.skills)) throw new AppError('INVALID_ARGUMENT', '自制 Skill 清单缺失');
  const skillIds = c.skills.map((s) => s.id);
  if (!isIdList(skillIds) || !uniqueIds(skillIds)) throw new AppError('INVALID_ARGUMENT', '自制 Skill id 不规范或重复');
  for (const s of c.skills) {
    if (!scopeIds.includes(s.scope)) throw new AppError('INVALID_ARGUMENT', `Skill scope 未登记：${s.scope}`);
    if (!Number.isInteger(s.priority) || typeof s.enabled !== 'boolean') {
      throw new AppError('INVALID_ARGUMENT', `Skill 优先级 / 开关不合法：${s.id}`);
    }
    if (!fs.existsSync(path.join(root, s.path))) throw new AppError('INVALID_ARGUMENT', `Skill 手册不存在：${s.path}`);
  }
  // 内置 Agent 只能绑定自制 Skill，绝不绑定外部内置资产。
  for (const a of c.builtinAgents) {
    for (const id of a.skills) {
      if (!skillIds.includes(id)) throw new AppError('INVALID_ARGUMENT', `内置 Agent ${a.id} 绑定了未登记 Skill：${id}`);
    }
  }

  // 自定义工具绑定白名单：能力差异用配置表达，运行时只按此查表。
  if (!isIdList(c.bindableTools) || !uniqueIds(c.bindableTools)) {
    throw new AppError('INVALID_ARGUMENT', 'bindableTools 白名单缺失或不规范');
  }
  const bindable = new Set(c.bindableTools);
  for (const a of c.builtinAgents) {
    for (const id of a.tools) {
      if (!bindable.has(id)) throw new AppError('INVALID_ARGUMENT', `内置 Agent ${a.id} 绑定了未登记工具：${id}`);
    }
  }
  for (const s of c.mcpServers) {
    for (const id of s.tools) {
      if (!bindable.has(id)) throw new AppError('INVALID_ARGUMENT', `MCP 服务器 ${s.id} 贡献了未登记工具：${id}`);
    }
  }

  if (!Array.isArray(c.mcpServers)) throw new AppError('INVALID_ARGUMENT', 'MCP 服务器清单缺失');
  const serverIds = c.mcpServers.map((s) => s.id);
  if (!isIdList(serverIds) || !uniqueIds(serverIds)) throw new AppError('INVALID_ARGUMENT', 'MCP 服务器 id 不规范或重复');
  for (const s of c.mcpServers) {
    if (!(MCP_TRANSPORTS as readonly string[]).includes(s.transport)) {
      throw new AppError('INVALID_ARGUMENT', `MCP transport 未声明：${s.transport}`);
    }
    if (typeof s.endpoint !== 'string' || !/^https?:\/\//.test(s.endpoint)) {
      throw new AppError('INVALID_ARGUMENT', `MCP endpoint 不合法：${s.id}`);
    }
    if (!isIdList(s.tools) || typeof s.enabled !== 'boolean') {
      throw new AppError('INVALID_ARGUMENT', `MCP 工具清单 / 开关不合法：${s.id}`);
    }
    if (s.credentialRef !== undefined && !ID_RE.test(s.credentialRef)) {
      throw new AppError('INVALID_ARGUMENT', `MCP 凭据引用名不规范：${s.id}`);
    }
  }

  if (!Array.isArray(c.mcpUnsupported) || c.mcpUnsupported.length !== MCP_UNSUPPORTED_IDS.length) {
    throw new AppError('INVALID_ARGUMENT', 'MCP 不支持项清单须完整登记四项');
  }
  const unsupportedIds = c.mcpUnsupported.map((u) => u.id);
  if (!isIdList(unsupportedIds) || !uniqueIds(unsupportedIds)) {
    throw new AppError('INVALID_ARGUMENT', 'MCP 不支持项 id 不规范或重复');
  }
  for (const id of MCP_UNSUPPORTED_IDS) {
    const item = c.mcpUnsupported.find((u) => u.id === id);
    if (!item || !item.hint?.trim()) throw new AppError('INVALID_ARGUMENT', `MCP 不支持项缺少提示：${id}`);
  }

  if (!c.subagent || !c.subagent.activation?.trim()) throw new AppError('INVALID_ARGUMENT', 'SubagentActivation 配置缺失');
  if (!isIdList(c.subagent.excludedGlobalTools) || !c.subagent.excludedGlobalTools.length) {
    throw new AppError('INVALID_ARGUMENT', '子代理剔除清单缺失');
  }
  if (!isIdList(c.subagent.scopedStatePlugins) || !c.subagent.scopedStatePlugins.length) {
    throw new AppError('INVALID_ARGUMENT', '协作状态插件清单缺失');
  }
  if (!Array.isArray(c.healthChecks) || !c.healthChecks.length || !isIdList(c.healthChecks)) {
    throw new AppError('INVALID_ARGUMENT', '健康检查项缺失');
  }
  return c;
}

export interface AgentProfileInput {
  id: string; name: string; prompt: string; model: string; skills: string[]; tools: string[];
}

/** 自定义 Agent 入参强校验；绑定清单只做形态校验，存在性由服务层按业务库 / 查表复核。 */
export function validateAgentProfile(value: unknown): AgentProfileInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError('INVALID_ARGUMENT', 'Agent 配置格式不合法');
  }
  const p = value as Record<string, unknown>;
  if (typeof p.id !== 'string' || !ID_RE.test(p.id)) throw new AppError('INVALID_ARGUMENT', 'Agent id 不合法');
  for (const key of ['name', 'prompt', 'model'] as const) {
    if (typeof p[key] !== 'string' || !(p[key] as string).trim()) {
      throw new AppError('INVALID_ARGUMENT', `Agent ${key} 不合法`);
    }
  }
  if (!isIdList(p.skills) || !isIdList(p.tools)) throw new AppError('INVALID_ARGUMENT', 'Agent 绑定清单不合法');
  return {
    id: p.id, name: p.name as string, prompt: p.prompt as string, model: p.model as string,
    skills: p.skills as string[], tools: p.tools as string[],
  };
}

/** 按 scope id 查表；未登记 / 被 deny 的 scope 返回明确错误，不静默退化。 */
export function resolveSkillScope(config: AgentConfig, scopeId: string): SkillScopeConfig {
  const scope = config.skillScopes.find((s) => s.id === scopeId);
  if (!scope) throw new AppError('INVALID_ARGUMENT', `Skill scope 未登记：${scopeId || '(未指定)'}`);
  return scope;
}
