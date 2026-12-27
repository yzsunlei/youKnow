/** 06 域装配：只做通道注册与参数转发，业务逻辑在 wikiService / wikiPlugins 内。 */
import type { IpcRegistry } from '../server/ipc.js';
import { auditWiki, decideWiki, listWiki, proposeWiki, searchWiki, type WikiContext } from './wikiService.js';

export function registerWikiDomain(registry: IpcRegistry, ctx: WikiContext): void {
  registry.register('wiki', 'search', (payload) => searchWiki(ctx, payload));
  registry.register('wiki', 'propose', (payload) => proposeWiki(ctx, payload));
  registry.register('wiki', 'decide', (payload) => decideWiki(ctx, payload));
  registry.register('wiki', 'list', (payload) => listWiki(ctx, payload));
  registry.register('wiki', 'audit', (payload) => auditWiki(ctx, payload));
}

/** 03 的 contextPackProvider seam：默认档检索产物作为上下文包入会话日志的 tool-result 事件。 */
export async function contextPackForChat(ctx: WikiContext, query: string, workspaceId: string): Promise<unknown> {
  return searchWiki(ctx, { query, workspaceId });
}
