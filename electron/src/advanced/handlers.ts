/** 08 域装配：只做通道注册与参数转发，业务逻辑在 advancedService / advancedPlugins 内。 */
import type { IpcRegistry } from '../server/ipc.js';
import { advancedHealth, invokeCapability, listCapabilities, type AdvancedContext } from './advancedService.js';

export function registerAdvancedDomain(registry: IpcRegistry, ctx: AdvancedContext): void {
  registry.register('advanced', 'list', () => listCapabilities(ctx));
  registry.register('advanced', 'invoke', (payload) => invokeCapability(ctx, payload));
  registry.register('advanced', 'health', () => advancedHealth(ctx));
}
