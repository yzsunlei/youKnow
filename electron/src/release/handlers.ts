/** 10 域装配：只做通道注册与参数转发，业务逻辑在 releaseService / 各子模块内。 */
import type { IpcRegistry } from '../server/ipc.js';
import {
  releaseHealth, releaseStatus, releaseTrash, releaseUpdate, releaseWorkspaces,
  runReleaseBackup, runReleaseRestore, settingsGet, settingsSet, usageDetail,
  type ReleaseContext,
} from './releaseService.js';

export function registerReleaseDomains(registry: IpcRegistry, ctx: ReleaseContext): void {
  registry.register('settings', 'get', (payload) => settingsGet(ctx, payload));
  registry.register('settings', 'set', (payload) => settingsSet(ctx, payload));
  registry.register('usage', 'detail', (payload) => usageDetail(ctx, payload));
  registry.register('release', 'status', () => releaseStatus(ctx));
  registry.register('release', 'backup', () => runReleaseBackup(ctx));
  registry.register('release', 'restore', (payload) => runReleaseRestore(ctx, payload));
  registry.register('release', 'workspaces', (payload) => releaseWorkspaces(ctx, payload));
  registry.register('release', 'trash', (payload) => releaseTrash(ctx, payload));
  registry.register('release', 'update', (payload) => releaseUpdate(ctx, payload));
  registry.register('release', 'health', () => releaseHealth(ctx));
}
