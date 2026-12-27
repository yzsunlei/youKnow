/** 05 域装配：只做通道注册与参数转发，业务逻辑在 artifactService / toolPlugins 内。 */
import { AppError } from '../server/errors.js';
import type { IpcRegistry } from '../server/ipc.js';
import { listArtifacts, previewArtifact, runArtifact, type ArtifactContext } from './artifactService.js';

export function registerArtifactsDomain(registry: IpcRegistry, ctx: ArtifactContext): void {
  registry.register('artifacts', 'run', (payload) => runArtifact(ctx, payload));
  registry.register('artifacts', 'list', (payload) => {
    const p = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as Record<string, unknown> : {};
    // 工具清单随 patch 的显隐 / 排序一并下发，前端不写按工具 id 的显隐分支。
    return {
      items: listArtifacts(ctx, typeof p.workspaceId === 'string' ? p.workspaceId : 'default'),
      tools: ctx.plugins.tools.map((t) => ({ id: t.id, form: t.form, preview: t.preview, dangerous: t.dangerous })),
    };
  });
  registry.register('artifacts', 'preview', (payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new AppError('INVALID_ARGUMENT', '产物 id 不合法');
    }
    return previewArtifact(ctx, payload);
  });
}
