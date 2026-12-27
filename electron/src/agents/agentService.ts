/**
 * M4 业务入口：自定义 Agent 保存、列表、健康检查、Skill 管理、MCP 连接与外部工具调用。
 * 全部经 02 的 pluginRegistry 三段 waterfall 或明确的服务层状态机；返回结构不含凭据。
 */
import { AppError } from '../server/errors.js';
import type { DbLike } from '../db/connection.js';
import { createAgentRuntime, isCapabilityEnabled, type AgentRuntime, type AgentRuntimeDeps } from './agentRuntime.js';
import { createAgentPluginAssembly, AGENT_PLUGIN_SCHEMAS, type AgentPluginAssembly } from './agentPlugins.js';
import { agentExecutorIds } from './agentPlugins.js';
import { listAgentProfiles } from './agentProfiles.js';
import { listSkills } from '../wiki/bookService.js';
import { assertNoSecretFields, healthProbeIds, runHealthProbes } from './healthProbes.js';

export interface AgentContext {
  runtime: AgentRuntime;
  assembly: AgentPluginAssembly;
}

export function createAgentContext(db: DbLike, deps: AgentRuntimeDeps): AgentContext {
  const runtime = createAgentRuntime(db, deps);
  return { runtime, assembly: createAgentPluginAssembly(runtime) };
}

function objectOf(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown> : {};
}

function str(p: Record<string, unknown>, key: string, fallback = ''): string {
  return typeof p[key] === 'string' ? p[key] as string : fallback;
}

/** 只挑出 Schema 声明的键并只传实际给出的值，避免严格校验把 undefined 当自由文本。 */
function declaredParams(schemaName: string, p: Record<string, unknown>): Record<string, unknown> {
  const schema = AGENT_PLUGIN_SCHEMAS[schemaName];
  if (!schema) return {};
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(schema.properties)) {
    if (p[key] !== undefined) out[key] = p[key];
  }
  return out;
}

async function waterfall(ctx: AgentContext, executorName: string, capability: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!isCapabilityEnabled(ctx.runtime, capability)) {
    throw new AppError('NOT_ENABLED', `生态能力未开放：${capability}`);
  }
  const res = await ctx.assembly.registry.runWaterfall(executorName, { workspaceId: 'default' }, params);
  if (res.denied) throw new AppError('APPROVAL_REJECTED', res.reason ?? '生态插件被 guard 拒绝');
  return res.result as Record<string, unknown>;
}

export async function saveAgent(ctx: AgentContext, payload: unknown): Promise<Record<string, unknown>> {
  const p = objectOf(payload);
  const result = await waterfall(ctx, 'agent-profile-save', 'builtin-agents', declaredParams('agent-profile-save', p));
  assertNoSecretFields(result, ctx.runtime);
  return result;
}

export interface AgentListView {
  agents: ReturnType<typeof listAgentProfiles>;
  capabilities: { id: string; executor: string; enabled: boolean }[];
  ecosystem: AgentRuntime['ecosystem'];
  skills: ReturnType<AgentRuntime['skillIndex']['snapshot']>;
  skillIndexRows: { id: string; scope: string; path: string; priority: number; enabled: number }[];
  mcp: { plugins: unknown[]; probes: unknown[]; tools: string[]; unsupported: unknown[] };
  subagent: { excludedGlobalTools: string[]; scopedStatePlugins: string[] };
  executors: string[];
  healthChecks: string[];
}

export function listAgents(ctx: AgentContext, payload: unknown): AgentListView {
  const p = objectOf(payload);
  const rt = ctx.runtime;
  const view: AgentListView = {
    agents: listAgentProfiles(rt.db, rt.config, str(p, 'workspaceId', 'default') || 'default'),
    capabilities: rt.config.capabilities.map((c) => ({ ...c, enabled: isCapabilityEnabled(rt, c.id) })),
    ecosystem: rt.ecosystem,
    skills: rt.skillIndex.snapshot(),
    skillIndexRows: listSkills(rt.db),
    mcp: {
      plugins: rt.mcp.connectionPlugins(), probes: rt.mcp.probes(),
      tools: rt.mcp.toolIds(), unsupported: rt.mcp.capabilityNotices(),
    },
    subagent: {
      excludedGlobalTools: [...rt.config.subagent.excludedGlobalTools],
      scopedStatePlugins: [...rt.config.subagent.scopedStatePlugins],
    },
    executors: agentExecutorIds(),
    healthChecks: healthProbeIds(),
  };
  assertNoSecretFields(view, rt);
  return view;
}

export interface AgentHealthView {
  readOnly: true;
  capabilities: string[];
  probes: ReturnType<typeof runHealthProbes>;
  noCredentials: true;
}

export function agentHealth(ctx: AgentContext): AgentHealthView {
  const rt = ctx.runtime;
  const view: AgentHealthView = {
    readOnly: true,
    capabilities: rt.config.capabilities.filter((c) => isCapabilityEnabled(rt, c.id)).map((c) => c.id),
    probes: runHealthProbes(rt),
    noCredentials: true,
  };
  assertNoSecretFields(view, rt);
  return view;
}

/** Skill 管理：snapshot 经 waterfall 重取；change 只发无 diff 通知；创建 / 导入 / AI 生成为本地草稿 seam。 */
export async function skillActions(ctx: AgentContext, payload: unknown): Promise<Record<string, unknown>> {
  const p = objectOf(payload);
  const action = str(p, 'action');
  const rt = ctx.runtime;
  if (action === 'snapshot') {
    const result = await waterfall(ctx, 'skill-snapshot', 'skill-discovery', declaredParams('skill-snapshot', p));
    return result;
  }
  if (action === 'change') {
    const notice = rt.skillIndex.change();
    return { ...notice, diffIncluded: false, hint: 'skills/change 不带 diff，消费方须重新 snapshot() 重取' };
  }
  if (action === 'create' || action === 'import' || action === 'generate') {
    const name = str(p, 'name', 'self-made-skill');
    const draft = {
      id: name, scope: rt.ecosystem.defaultScope, body: str(p, 'body'),
      aiGenerated: action === 'generate', persisted: false,
      hint: 'M4 为本地确定性草稿 seam，不调用模型、不写 skill_index；正式登记只改配置 + 自制手册',
    };
    assertNoSecretFields(draft, rt);
    return draft;
  }
  throw new AppError('INVALID_ARGUMENT', `Skill 动作未登记：${action || '(未指定)'}`);
}

/** MCP：每服务器一个连接插件；不支持项明确返回 MCP_CAPABILITY_UNSUPPORTED。 */
export async function mcpActions(ctx: AgentContext, payload: unknown): Promise<Record<string, unknown>> {
  const p = objectOf(payload);
  const action = str(p, 'action');
  const rt = ctx.runtime;
  let result: Record<string, unknown>;
  if (action === 'list') {
    result = {
      plugins: rt.mcp.connectionPlugins(), probes: rt.mcp.probes(),
      tools: rt.mcp.toolIds(), unsupported: rt.mcp.capabilityNotices(),
    };
  } else if (action === 'connect') {
    result = await waterfall(ctx, 'mcp-connect', 'mcp-manager', declaredParams('mcp-connect', p));
  } else if (action === 'probe') {
    result = { probes: rt.mcp.probes() };
  } else if (action === 'tools') {
    result = { tools: rt.mcp.toolIds() };
  } else if (action === 'capability') {
    rt.mcp.assertSupported(str(p, 'capability'));
    result = {};
  } else {
    throw new AppError('INVALID_ARGUMENT', `MCP 动作未登记：${action || '(未指定)'}`);
  }
  assertNoSecretFields(result, rt);
  return result;
}

/** 经 MCP 贡献的普通 Harness 工具调用；本地确定性 seam，不发起真实网络请求。 */
export function invokeAgentTool(ctx: AgentContext, payload: unknown): Record<string, unknown> {
  const p = objectOf(payload);
  const toolId = str(p, 'toolId');
  if (!toolId) throw new AppError('INVALID_ARGUMENT', 'toolId 不合法');
  if (ctx.runtime.config.subagent.excludedGlobalTools.includes(toolId)) {
    throw new AppError('INVALID_ARGUMENT', `全局自管理类工具不可调用：${toolId}`);
  }
  const result = ctx.runtime.mcp.invoke(toolId, p.params);
  assertNoSecretFields(result, ctx.runtime);
  return result;
}
