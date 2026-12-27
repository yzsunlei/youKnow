/** 07 域装配：只做通道注册与参数转发，业务逻辑在 agentService / agentPlugins 内。 */
import type { IpcRegistry } from '../server/ipc.js';
import {
  agentHealth, invokeAgentTool, listAgents, mcpActions, saveAgent, skillActions,
  type AgentContext,
} from './agentService.js';

export function registerAgentsDomain(registry: IpcRegistry, ctx: AgentContext): void {
  registry.register('agents', 'save', (payload) => saveAgent(ctx, payload));
  registry.register('agents', 'list', (payload) => listAgents(ctx, payload));
  registry.register('agents', 'health', () => agentHealth(ctx));
  registry.register('agents', 'skills', (payload) => skillActions(ctx, payload));
  registry.register('agents', 'mcp', (payload) => mcpActions(ctx, payload));
  registry.register('agents', 'invoke', (payload) => invokeAgentTool(ctx, payload));
}
