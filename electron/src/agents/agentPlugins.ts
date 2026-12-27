/**
 * 配置驱动的 M4 能力插件：capabilities 的每条声明一个 executor 名，运行时查表分发，
 * pre / execute / post-execute 三段 waterfall 与 ToolGuard 沿用 02 的 PluginRegistry。
 * 本文件没有 switch(capability) 或按 Agent id 的分支。
 */
import { defineTool, PluginRegistry, type ToolContext, type ToolDefinition, type ToolSchema } from '../bridge/pluginRegistry.js';
import { AppError } from '../server/errors.js';
import type { AgentRuntime } from './agentRuntime.js';
import { isCapabilityEnabled } from './agentRuntime.js';
import { saveAgentProfile } from './agentProfiles.js';
import { runHealthProbes } from './healthProbes.js';
import { activateSubagent } from './subagentGuard.js';

export type AgentExecutor = (rt: AgentRuntime, params: Record<string, unknown>) => Record<string, unknown>;

/** 五类原子能力查表；新增同类能力只加配置 + 在此表登记一个 executor，不改分支。 */
export const AGENT_EXECUTORS: Record<string, AgentExecutor> = {
  'agent-profile-save': (rt, p) => saveAgentProfile(rt.db, rt.config, p, rt.now()) as unknown as Record<string, unknown>,
  'skill-snapshot': (rt) => rt.skillIndex.snapshot() as unknown as Record<string, unknown>,
  'mcp-connect': (rt, p) => ({
    plugin: rt.mcp.connect(String(p.serverId ?? '')), tools: rt.mcp.toolIds(),
  }),
  'subagent-activate': (rt, p) => activateSubagent(rt.config, {
    agentId: String(p.agentId ?? ''),
    toolIds: Array.isArray(p.toolIds) ? p.toolIds.filter((x): x is string => typeof x === 'string') : [],
    ...(typeof p.scope === 'string' ? { scope: p.scope } : {}),
  }) as unknown as Record<string, unknown>,
  'health-probe': (rt) => ({ probes: runHealthProbes(rt) }),
};

export function agentExecutorIds(): string[] {
  return Object.keys(AGENT_EXECUTORS);
}

export function runAgentExecutor(name: string, rt: AgentRuntime, params: Record<string, unknown>): Record<string, unknown> {
  const executor = AGENT_EXECUTORS[name];
  if (!executor) throw new AppError('INVALID_ARGUMENT', `生态 executor 未登记：${name}`);
  return executor(rt, params);
}

/** 每个 executor 的入参 Schema 查表；与 AGENT_EXECUTORS 一一对应。 */
export const AGENT_PLUGIN_SCHEMAS: Record<string, ToolSchema> = {
  'agent-profile-save': {
    type: 'object',
    properties: {
      id: { type: 'string' }, name: { type: 'string' }, prompt: { type: 'string' },
      model: { type: 'string' }, skills: { type: 'array' }, tools: { type: 'array' },
    },
    required: ['id', 'name', 'prompt', 'model'],
  },
  'skill-snapshot': { type: 'object', properties: { action: { type: 'string' } } },
  'mcp-connect': { type: 'object', properties: { serverId: { type: 'string' } }, required: ['serverId'] },
  'subagent-activate': {
    type: 'object',
    properties: { agentId: { type: 'string' }, toolIds: { type: 'array' }, scope: { type: 'string' } },
    required: ['agentId', 'toolIds'],
  },
  'health-probe': { type: 'object', properties: { id: { type: 'string' } } },
};

/** 最小 JSON Schema 子集：required + type；不引入 zod 等新依赖。 */
export function checkAgentParams(schema: ToolSchema, params: Record<string, unknown>): string[] {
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

export interface AgentPluginAssembly {
  registry: PluginRegistry;
  config: AgentRuntime['config'];
  ecosystem: AgentRuntime['ecosystem'];
  pluginIds: string[];
}

export function createAgentPluginAssembly(rt: AgentRuntime): AgentPluginAssembly {
  const registry = new PluginRegistry();
  const pluginIds: string[] = [];
  for (const capability of rt.config.capabilities) {
    const executorName = capability.executor;
    if (!isCapabilityEnabled(rt, capability.id)) {
      registry.guardRef.deny(executorName, `patch agentEcosystem 未开放能力：${capability.id}`);
      continue;
    }
    const schema = AGENT_PLUGIN_SCHEMAS[executorName];
    if (!schema) throw new AppError('INVALID_ARGUMENT', `生态 executor 缺入参 Schema：${executorName}`);
    const definition = defineTool<Record<string, unknown>, Record<string, unknown>>({
      id: executorName,
      schema,
      pre(_ctx: ToolContext, params) {
        const problems = checkAgentParams(schema, params);
        if (problems.length) throw new AppError('INVALID_ARGUMENT', problems.slice(0, 3).join('；'));
        return params;
      },
      execute(_ctx, params) {
        return runAgentExecutor(executorName, rt, params);
      },
      postExecute(_ctx, result) {
        if (!result || typeof result !== 'object' || Array.isArray(result)) {
          throw new AppError('INVALID_ARGUMENT', `插件 ${executorName} 未产出结果对象`);
        }
        return result;
      },
    });
    registry.register(definition as unknown as ToolDefinition<unknown, Record<string, unknown>>, {
      reviewed: true, reviewedBy: 'M4',
    });
    pluginIds.push(executorName);
  }
  return { registry, config: rt.config, ecosystem: rt.ecosystem, pluginIds };
}
