/**
 * M4 运行时对象：把配置、patch 可见性、Skill 索引、MCP 管理器与业务库组装成一处，
 * 供 executor 查表 / 健康探针 / 域服务共享；运行时只按 id 查表，不写能力分支。
 */
import { checkPatchScope, readAgentEcosystem, type AgentEcosystemVisibility } from '../bridge/patchGovernance.js';
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import { syncSkills } from '../wiki/bookService.js';
import { loadAgentConfig, type AgentConfig } from './agentConfig.js';
import { McpManager } from './mcpManager.js';
import { SkillIndex } from './skillDiscovery.js';
import { syncBuiltinAgents } from './agentProfiles.js';

export interface AgentRuntime {
  db: DbLike;
  root: string;
  config: AgentConfig;
  ecosystem: AgentEcosystemVisibility;
  skillIndex: SkillIndex;
  mcp: McpManager;
  now: () => number;
}

export interface AgentRuntimeDeps {
  root: string;
  now?: () => number;
  mcpProbe?: (serverId: string) => boolean;
}

export function createAgentRuntime(db: DbLike, deps: AgentRuntimeDeps): AgentRuntime {
  const scope = checkPatchScope(deps.root);
  if (!scope.ok) throw new AppError('PATCH_SCOPE_UNDOCUMENTED', scope.problems.join('；'));
  const config = loadAgentConfig(deps.root);
  const ecosystem = readAgentEcosystem(deps.root);
  const capabilityIds = config.capabilities.map((c) => c.id);
  if (!ecosystem.defaultScope || !config.skillScopes.some((s) => s.id === ecosystem.defaultScope)) {
    throw new AppError('INVALID_ARGUMENT', 'agentEcosystem.default 必须是已登记的 skill scope');
  }
  if (ecosystem.enabled.some((id) => !capabilityIds.includes(id))) {
    throw new AppError('INVALID_ARGUMENT', 'agentEcosystem.enabled 含未登记能力');
  }
  if (ecosystem.deny.some((id) => !capabilityIds.includes(id))) {
    throw new AppError('INVALID_ARGUMENT', 'agentEcosystem.deny 含未登记能力');
  }
  const now = deps.now ?? (() => Date.now());
  syncSkills(db, config.skills, now());
  syncBuiltinAgents(db, config.builtinAgents, now());
  return {
    db, root: deps.root, config, ecosystem, now,
    skillIndex: new SkillIndex(config, deps.root, now),
    mcp: new McpManager(config, { probe: deps.mcpProbe }),
  };
}

/** 能力显隐只按 patch 查表：enabled 命中且未被 deny 才挂载。 */
export function isCapabilityEnabled(rt: AgentRuntime, capabilityId: string): boolean {
  return rt.ecosystem.enabled.includes(capabilityId) && !rt.ecosystem.deny.includes(capabilityId);
}
