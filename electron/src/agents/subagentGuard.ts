/**
 * SubagentActivation 工具面收敛：强制剔除全局自管理类工具，
 * Compaction / Goal / Todo / Plan / Schedule / Jobs 协作状态插件按 scope 生效。
 * 剔除清单来自配置，不写按工具 id 的运行时分支。
 */
import { AppError } from '../server/errors.js';
import type { AgentConfig } from './agentConfig.js';

export interface ScopedStatePlugin { id: string; scope: string }
export interface SubagentActivation {
  agentId: string;
  activation: 'SubagentActivation';
  scope: string;
  tools: string[];
  excluded: string[];
  statePlugins: ScopedStatePlugin[];
}

export interface SubagentInput {
  agentId: string;
  toolIds: string[];
  scope?: string;
}

function defaultScope(config: AgentConfig): string {
  const scope = config.skillScopes.find((s) => s.layer === 'scope');
  if (!scope) throw new AppError('INVALID_ARGUMENT', '缺少 scope 层定义');
  return scope.id;
}

export function activateSubagent(config: AgentConfig, input: SubagentInput): SubagentActivation {
  if (!input.agentId?.trim()) throw new AppError('INVALID_ARGUMENT', 'agentId 不合法');
  if (!Array.isArray(input.toolIds)) throw new AppError('INVALID_ARGUMENT', '工具面必须是数组');
  const scope = input.scope?.trim() || defaultScope(config);
  const exists = config.skillScopes.some((s) => s.id === scope);
  if (!exists) throw new AppError('INVALID_ARGUMENT', `Subagent scope 未登记：${scope}`);
  const denied = new Set(config.subagent.excludedGlobalTools);
  const tools = input.toolIds.filter((id) => !denied.has(id));
  const excluded = input.toolIds.filter((id) => denied.has(id));
  return {
    agentId: input.agentId, activation: 'SubagentActivation', scope, tools, excluded,
    statePlugins: config.subagent.scopedStatePlugins.map((id) => ({ id, scope })),
  };
}

/** 服务层可再次断言：交给子代理的工具面不含任何全局自管理类工具。 */
export function assertToolSurface(config: AgentConfig, tools: string[]): void {
  const leaked = tools.filter((id) => config.subagent.excludedGlobalTools.includes(id));
  if (leaked.length) throw new AppError('INVALID_ARGUMENT', `子代理工具面含全局自管理类工具：${leaked.join(', ')}`);
}
