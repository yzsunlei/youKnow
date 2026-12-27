/**
 * ctx.mcpManager 唯一 MCP 管理面：每服务器一个连接插件，其工具作为普通 Harness 工具被 Agent 调用。
 * 纪律：不发布 / 不依赖全局 ctx.mcp；不支持项返回明确提示；返回结构不含 endpoint 与凭据引用。
 * M4 为本地确定性连接 / 探测 seam，不发起真实网络请求（如实披露）。
 */
import { AppError } from '../server/errors.js';
import type { AgentConfig, McpTransport } from './agentConfig.js';

export interface ConnectionPlugin {
  serverId: string;
  transport: McpTransport;
  toolIds: string[];
  connected: boolean;
  manager: 'ctx.mcpManager';
}

export interface McpProbe {
  serverId: string;
  transport: McpTransport;
  connected: boolean;
  toolCount: number;
  /** 只给布尔值，不给凭据引用名或 endpoint。 */
  hasCredential: boolean;
}

export interface CapabilityNotice {
  capability: string;
  supported: false;
  errCode: 'MCP_CAPABILITY_UNSUPPORTED';
  hint: string;
}

export class McpManager {
  private readonly connections = new Map<string, ConnectionPlugin>();

  constructor(
    private readonly config: AgentConfig,
    private readonly deps: { probe?: (serverId: string) => boolean } = {},
  ) {
    for (const server of config.mcpServers) {
      const ok = server.enabled && (deps.probe?.(server.id) ?? true);
      this.connections.set(server.id, {
        serverId: server.id, transport: server.transport, toolIds: [...server.tools],
        connected: ok, manager: 'ctx.mcpManager',
      });
    }
  }

  /** 每服务器一个连接插件；数量恒等于配置里的服务器数。 */
  connectionPlugins(): ConnectionPlugin[] {
    return [...this.connections.values()].map((c) => ({ ...c, toolIds: [...c.toolIds] }));
  }

  connect(serverId: string): ConnectionPlugin {
    const plugin = this.connections.get(serverId);
    const server = this.config.mcpServers.find((s) => s.id === serverId);
    if (!plugin || !server) throw new AppError('INVALID_ARGUMENT', `MCP 服务器未登记：${serverId}`);
    if (!server.enabled) throw new AppError('NOT_ENABLED', `MCP 服务器未启用：${serverId}`);
    plugin.connected = server.enabled && (this.deps.probe?.(serverId) ?? true);
    return { ...plugin, toolIds: [...plugin.toolIds] };
  }

  /** MCP 贡献的普通 Harness 工具；未连接服务器不贡献工具。 */
  toolIds(): string[] {
    const ids: string[] = [];
    for (const plugin of this.connections.values()) {
      if (plugin.connected) ids.push(...plugin.toolIds);
    }
    return ids;
  }

  probe(serverId: string): McpProbe {
    const plugin = this.connections.get(serverId);
    const server = this.config.mcpServers.find((s) => s.id === serverId);
    if (!plugin || !server) throw new AppError('INVALID_ARGUMENT', `MCP 服务器未登记：${serverId}`);
    return {
      serverId, transport: server.transport, connected: plugin.connected,
      toolCount: plugin.toolIds.length, hasCredential: !!server.credentialRef,
    };
  }

  probes(): McpProbe[] {
    return this.config.mcpServers.map((s) => this.probe(s.id));
  }

  /** 四项不支持能力在配置里逐条登记，前端可如实展示，不伪造实现。 */
  capabilityNotices(): CapabilityNotice[] {
    return this.config.mcpUnsupported.map((u) => ({
      capability: u.id, supported: false, errCode: 'MCP_CAPABILITY_UNSUPPORTED', hint: u.hint,
    }));
  }

  /** 请求任一不支持项（提示词模板 / 人工征询 / 基于任务的执行 / 资源订阅）都明确拒绝。 */
  assertSupported(capability: string): never {
    const item = this.config.mcpUnsupported.find((u) => u.id === capability);
    const hint = item?.hint ?? `MCP 能力不受支持：${capability || '(未指定)'}；不伪造实现或静默忽略`;
    throw new AppError('MCP_CAPABILITY_UNSUPPORTED', hint);
  }

  /** 本地确定性调用 seam：只回报工具归属与入参摘要，不出网、不含凭据。 */
  invoke(toolId: string, params: unknown): Record<string, unknown> {
    const plugin = [...this.connections.values()].find((c) => c.toolIds.includes(toolId));
    if (!plugin) throw new AppError('INVALID_ARGUMENT', `MCP 工具未登记：${toolId}`);
    if (!plugin.connected) throw new AppError('NOT_ENABLED', `MCP 服务器未连接：${plugin.serverId}`);
    const p = params && typeof params === 'object' && !Array.isArray(params)
      ? params as Record<string, unknown> : {};
    return {
      toolId, serverId: plugin.serverId, transport: plugin.transport,
      handled: true, params: Object.keys(p).sort(), source: 'local-seam',
    };
  }
}
