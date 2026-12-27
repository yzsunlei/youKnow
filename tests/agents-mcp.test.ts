import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAgentConfig } from '../electron/src/agents/agentConfig.js';
import { McpManager } from '../electron/src/agents/mcpManager.js';
import { AppError } from '../electron/src/server/errors.js';

const root = path.resolve(import.meta.dirname, '..');
const config = loadAgentConfig(root);

describe('M4 ctx.mcpManager：每服务器连接插件与不支持项', () => {
  it('每台服务器一个连接插件，工具作为普通 Harness 工具，返回不含凭据', () => {
    const manager = new McpManager(config);
    const plugins = manager.connectionPlugins();
    expect(plugins).toHaveLength(config.mcpServers.length);
    expect(plugins.map((p) => p.serverId)).toEqual(config.mcpServers.map((s) => s.id));
    expect(plugins.every((p) => p.manager === 'ctx.mcpManager')).toBe(true);
    expect(plugins.map((p) => p.transport)).toEqual(['http', 'sse']);
    expect(manager.toolIds()).toEqual([
      'external-notes-lookup', 'external-notes-append', 'external-library-search',
    ]);
    const text = JSON.stringify({ plugins, probes: manager.probes(), tools: manager.toolIds() });
    for (const server of config.mcpServers) {
      expect(text).not.toContain(server.endpoint);
      expect(text).not.toContain(server.credentialRef ?? '__no_ref__');
    }
    expect(text).not.toContain('"credentialRef"');
  });

  it('四项不支持能力逐条登记，assertSupported 明确返回 MCP_CAPABILITY_UNSUPPORTED', () => {
    const manager = new McpManager(config);
    const notices = manager.capabilityNotices();
    expect(notices.map((n) => n.capability)).toEqual([
      'prompt-templates', 'elicitation', 'task-based-execution', 'resource-subscription',
    ]);
    expect(notices.every((n) => n.supported === false && n.errCode === 'MCP_CAPABILITY_UNSUPPORTED')).toBe(true);
    expect(notices.every((n) => n.hint.length > 0)).toBe(true);
    for (const id of notices.map((n) => n.capability)) {
      try {
        manager.assertSupported(id);
        throw new Error('不应放行不支持能力');
      } catch (e) {
        expect((e as AppError).code).toBe('MCP_CAPABILITY_UNSUPPORTED');
        expect((e as Error).message).toContain('不受支持');
      }
    }
    try { manager.assertSupported('unknown-capability'); } catch (e) {
      expect((e as AppError).code).toBe('MCP_CAPABILITY_UNSUPPORTED');
    }
  });

  it('connect 幂等、probe 只给 hasCredential 布尔、invoke 为本地确定性 seam', () => {
    const manager = new McpManager(config);
    const first = manager.connect('local-notes-http');
    const second = manager.connect('local-notes-http');
    expect(first).toEqual(second);
    expect(first.connected).toBe(true);
    expect(JSON.stringify(first)).not.toContain('http://');
    const probe = manager.probe('local-notes-http');
    expect(probe).toEqual({
      serverId: 'local-notes-http', transport: 'http', connected: true,
      toolCount: 2, hasCredential: true,
    });
    const result = manager.invoke('external-notes-lookup', { query: '事件溯源', limit: 2 });
    expect(result).toMatchObject({
      toolId: 'external-notes-lookup', serverId: 'local-notes-http',
      transport: 'http', handled: true, source: 'local-seam',
    });
    expect(result.params).toEqual(['limit', 'query']);
    expect(() => manager.invoke('unknown-tool', {})).toThrow(AppError);
    expect(() => manager.connect('unknown-server')).toThrow(AppError);
  });

  it('探测失败的服务器不贡献工具且调用返回 NOT_ENABLED', () => {
    const manager = new McpManager(config, { probe: (id) => id !== 'local-notes-http' });
    expect(manager.probe('local-notes-http').connected).toBe(false);
    expect(manager.toolIds()).not.toContain('external-notes-lookup');
    expect(manager.toolIds()).toContain('external-library-search');
    try { manager.invoke('external-notes-lookup', {}); } catch (e) {
      expect((e as AppError).code).toBe('NOT_ENABLED');
    }
  });
});
