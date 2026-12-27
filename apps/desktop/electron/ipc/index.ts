/** 按域注册 IPC；本文件只做装配，不写业务逻辑。 */
import { ipcMain } from 'electron';
import type { DbLike } from '../../../../electron/src/db/connection.js';
import { IpcRegistry, M6_ENABLED_DOMAINS } from '../../../../electron/src/server/ipc.js';
import { registerSystemDomain } from '../../../../electron/src/server/doctorHandlers.js';
import { registerComplianceDomain } from '../../../../electron/src/compliance/handlers.js';
import { createChatContext, registerChatDomain, registerUsageDomain } from '../../../../electron/src/chat/handlers.js';
import { createSourceNotesContext, registerSourceNotesDomains } from '../../../../electron/src/source/handlers.js';
import { createArtifactContext } from '../../../../electron/src/artifacts/artifactService.js';
import { registerArtifactsDomain } from '../../../../electron/src/artifacts/handlers.js';
import { createWikiContext } from '../../../../electron/src/wiki/wikiService.js';
import { contextPackForChat, registerWikiDomain } from '../../../../electron/src/wiki/handlers.js';
import { createAgentContext } from '../../../../electron/src/agents/agentService.js';
import { registerAgentsDomain } from '../../../../electron/src/agents/handlers.js';
import { createAdvancedContext } from '../../../../electron/src/advanced/advancedService.js';
import { registerAdvancedDomain } from '../../../../electron/src/advanced/handlers.js';
import { createReleaseContext } from '../../../../electron/src/release/releaseService.js';
import { registerReleaseDomains } from '../../../../electron/src/release/handlers.js';

export function createIpcRegistry(
  db: DbLike,
  options: { emit?: (event: string, payload: unknown) => void; root?: string } = {},
): IpcRegistry {
  const root = options.root ?? process.cwd();
  const registry = new IpcRegistry({ enabledDomains: M6_ENABLED_DOMAINS });
  registerSystemDomain(registry);
  registerComplianceDomain(registry, root);

  const sourceCtx = createSourceNotesContext(db);
  registerSourceNotesDomains(registry, sourceCtx);

  // 06 先同步 wiki 手册到 skill_index，07 再同步自制手册与内置 Agent，避免同 id 不同版本冲突。
  const wikiCtx = createWikiContext(db, { root });
  registerWikiDomain(registry, wikiCtx);
  const agentCtx = createAgentContext(db, { root });
  registerAgentsDomain(registry, agentCtx);

  const ctx = createChatContext(db, {
    emit: options.emit,
    // 技术文档 §11.3：chat:start 的带引用追问走 wiki:search 工具插件，call/result 入会话日志。
    contextPackProvider: (query, workspaceId) => contextPackForChat(wikiCtx, query, workspaceId),
  });
  registerChatDomain(registry, ctx);
  registerUsageDomain(registry, db);

  const artifacts = createArtifactContext(db, { root, emit: options.emit });
  registerArtifactsDomain(registry, artifacts);

  // 08 最后装配：默认 advancedCapabilities.enabled 为空，仅登记 guard 拒绝，不加载任何插件。
  const advanced = createAdvancedContext(db, { root });
  registerAdvancedDomain(registry, advanced);

  // 10 最后装配：发行工具链只读状态与受控本地动作，不加载 M5 未启用能力、不接更新服务器。
  const release = createReleaseContext(db, { root });
  registerReleaseDomains(registry, release);
  return registry;
}

export function attachIpc(registry: IpcRegistry): void {
  for (const channel of registry.channels()) {
    ipcMain.handle(channel, (_event, payload: unknown) => registry.invoke(channel, payload));
  }
}
