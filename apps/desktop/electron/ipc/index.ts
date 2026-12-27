/** 按域注册 IPC；本文件只做装配，不写业务逻辑。 */
import { ipcMain } from 'electron';
import type { DbLike } from '../../../../electron/src/db/connection.js';
import { IpcRegistry, M2_ENABLED_DOMAINS } from '../../../../electron/src/server/ipc.js';
import { registerSystemDomain } from '../../../../electron/src/server/doctorHandlers.js';
import { registerComplianceDomain } from '../../../../electron/src/compliance/handlers.js';
import { createChatContext, registerChatDomain, registerUsageDomain } from '../../../../electron/src/chat/handlers.js';
import { createSourceNotesContext, registerSourceNotesDomains } from '../../../../electron/src/source/handlers.js';
import { SEARCH_TOOL_ID } from '../../../../electron/src/source/retrieval.js';
import { createArtifactContext } from '../../../../electron/src/artifacts/artifactService.js';
import { registerArtifactsDomain } from '../../../../electron/src/artifacts/handlers.js';

export function createIpcRegistry(
  db: DbLike,
  options: { emit?: (event: string, payload: unknown) => void; root?: string } = {},
): IpcRegistry {
  const root = options.root ?? process.cwd();
  const registry = new IpcRegistry({ enabledDomains: M2_ENABLED_DOMAINS });
  registerSystemDomain(registry);
  registerComplianceDomain(registry, root);

  const sourceCtx = createSourceNotesContext(db);
  registerSourceNotesDomains(registry, sourceCtx);

  const ctx = createChatContext(db, {
    emit: options.emit,
    contextPackProvider: async (query, workspaceId) => {
      // 04 的检索插件经 02 的 pluginRegistry 三段 waterfall 执行，03 不写检索分支。
      const result = await sourceCtx.plugins.runWaterfall(SEARCH_TOOL_ID, { workspaceId }, { query, workspaceId });
      return result.denied ? null : result.result;
    },
  });
  registerChatDomain(registry, ctx);
  registerUsageDomain(registry, db);

  const artifacts = createArtifactContext(db, { root, emit: options.emit });
  registerArtifactsDomain(registry, artifacts);
  return registry;
}

export function attachIpc(registry: IpcRegistry): void {
  for (const channel of registry.channels()) {
    ipcMain.handle(channel, (_event, payload: unknown) => registry.invoke(channel, payload));
  }
}
