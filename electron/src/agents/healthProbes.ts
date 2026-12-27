/**
 * 健康检查按 config.healthChecks 查表执行，每项只读且不暴露凭据。
 * 断言输出不含凭据字段名、endpoint 与任何凭据明文形态。
 */
import { AppError } from '../server/errors.js';
import { listSkills } from '../wiki/bookService.js';
import type { AgentRuntime } from './agentRuntime.js';
import { agentProfileCount } from './agentProfiles.js';
import { activateSubagent } from './subagentGuard.js';

export type HealthProbe = (rt: AgentRuntime) => Record<string, unknown>;

export const HEALTH_PROBES: Record<string, HealthProbe> = {
  'agent-profiles': (rt) => ({
    count: agentProfileCount(rt.db), builtin: rt.config.builtinAgents.length,
    bindableTools: rt.config.bindableTools.length,
  }),
  'skill-index': (rt) => {
    const snapshot = rt.skillIndex.snapshot();
    return {
      version: snapshot.version, count: snapshot.skills.length, changedAt: snapshot.changedAt,
      diffIncluded: snapshot.diffIncluded,
      registered: listSkills(rt.db).map((s) => ({
        id: s.id, scope: s.scope, priority: s.priority, enabled: s.enabled,
      })),
      scopes: rt.config.skillScopes.map((s) => ({ id: s.id, layer: s.layer, priority: s.priority })),
    };
  },
  'mcp-connections': (rt) => ({
    plugins: rt.mcp.connectionPlugins().length,
    probes: rt.mcp.probes(), tools: rt.mcp.toolIds(),
    unsupported: rt.mcp.capabilityNotices().map((n) => n.capability),
  }),
  'subagent-tool-surface': (rt) => {
    const activation = activateSubagent(rt.config, {
      agentId: 'health-probe', toolIds: [...rt.config.bindableTools, ...rt.config.subagent.excludedGlobalTools],
      scope: rt.ecosystem.defaultScope,
    });
    return {
      scope: activation.scope, excluded: activation.excluded,
      toolCount: activation.tools.length,
      statePlugins: activation.statePlugins.map((p) => p.id),
    };
  },
};

export function healthProbeIds(): string[] {
  return Object.keys(HEALTH_PROBES);
}

export interface HealthProbeResult { id: string; ok: boolean; detail: Record<string, unknown> }

export function runHealthProbes(rt: AgentRuntime): HealthProbeResult[] {
  return rt.config.healthChecks.map((id) => {
    const probe = HEALTH_PROBES[id];
    if (!probe) throw new AppError('INVALID_ARGUMENT', `健康检查项未登记：${id}`);
    const detail = probe(rt);
    assertNoSecretFields(detail, rt);
    return { id, ok: true, detail };
  });
}

/** 发往前端 / 日志的健康检查结果不得含凭据字段、endpoint 或凭据明文形态。 */
export function assertNoSecretFields(payload: unknown, rt: AgentRuntime): void {
  const text = JSON.stringify(payload ?? null);
  if (typeof text !== 'string') return;
  if (/"(apiKey|api_key|secret|token|authorization|credentialRef)"\s*:/i.test(text)) {
    throw new AppError('INVALID_ARGUMENT', '健康检查载荷含凭据字段');
  }
  if (/\bsk-[A-Za-z0-9]{6,}\b/.test(text)) {
    throw new AppError('INVALID_ARGUMENT', '健康检查载荷含凭据明文');
  }
  for (const server of rt.config.mcpServers) {
    if (text.includes(server.endpoint)) {
      throw new AppError('INVALID_ARGUMENT', '健康检查载荷含 MCP endpoint');
    }
  }
}
