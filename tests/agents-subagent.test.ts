import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAgentConfig } from '../electron/src/agents/agentConfig.js';
import { activateSubagent, assertToolSurface } from '../electron/src/agents/subagentGuard.js';
import { AppError } from '../electron/src/server/errors.js';

const root = path.resolve(import.meta.dirname, '..');
const config = loadAgentConfig(root);

describe('M4 子代理工具面收敛与协作状态插件', () => {
  it('启动子代理强制剔除全局自管理类工具，其余工具保留', () => {
    const toolIds = [...config.bindableTools, ...config.subagent.excludedGlobalTools];
    const activation = activateSubagent(config, { agentId: 'sub-1', toolIds, scope: 'project-agents' });
    expect(activation.activation).toBe('SubagentActivation');
    expect(activation.scope).toBe('project-agents');
    expect(activation.excluded).toEqual(config.subagent.excludedGlobalTools);
    expect(activation.tools).toEqual(config.bindableTools);
    expect(activation.tools.some((id) => config.subagent.excludedGlobalTools.includes(id))).toBe(false);
    expect(() => assertToolSurface(config, activation.tools)).not.toThrow();
  });

  it('协作状态插件按 scope 生效，不同 scope 不共享全局自管理面', () => {
    const a = activateSubagent(config, { agentId: 'sub-1', toolIds: [], scope: 'project-agents' });
    const b = activateSubagent(config, { agentId: 'sub-2', toolIds: [], scope: 'user-agents' });
    expect(a.statePlugins.map((p) => p.id)).toEqual(config.subagent.scopedStatePlugins);
    expect(a.statePlugins.every((p) => p.scope === 'project-agents')).toBe(true);
    expect(b.statePlugins.every((p) => p.scope === 'user-agents')).toBe(true);
    expect(a.statePlugins.map((p) => p.id)).toEqual([
      'compaction', 'goal', 'todo', 'plan', 'schedule', 'jobs',
    ]);
  });

  it('未登记 scope 与含剔除项的二次断言都返回 INVALID_ARGUMENT', () => {
    expect(() => activateSubagent(config, { agentId: 'sub-1', toolIds: [], scope: 'unknown-scope' }))
      .toThrow(AppError);
    try {
      assertToolSurface(config, ['quiz', 'mcp-manager']);
      throw new Error('不应放行');
    } catch (e) {
      expect((e as AppError).code).toBe('INVALID_ARGUMENT');
    }
    expect(() => activateSubagent(config, { agentId: '', toolIds: [] })).toThrow(AppError);
  });
});
