/** 按域注册 IPC；本文件只做装配，不写业务逻辑。 */
import { ipcMain } from 'electron';
import type { DbLike } from '../../../../electron/src/db/connection.js';
import { IpcRegistry, M1_ENABLED_DOMAINS } from '../../../../electron/src/server/ipc.js';
import { registerSystemDomain } from '../../../../electron/src/server/doctorHandlers.js';
import { registerComplianceDomain } from '../../../../electron/src/compliance/handlers.js';
import { createChatContext, registerChatDomain, registerUsageDomain } from '../../../../electron/src/chat/handlers.js';

export function createIpcRegistry(
  db: DbLike,
  options: { emit?: (event: string, payload: unknown) => void } = {},
): IpcRegistry {
  const registry = new IpcRegistry({ enabledDomains: M1_ENABLED_DOMAINS });
  registerSystemDomain(registry);
  registerComplianceDomain(registry);
  const ctx = createChatContext(db, { emit: options.emit });
  registerChatDomain(registry, ctx);
  registerUsageDomain(registry, db);
  return registry;
}

export function attachIpc(registry: IpcRegistry): void {
  for (const channel of registry.channels()) {
    ipcMain.handle(channel, (_event, payload: unknown) => registry.invoke(channel, payload));
  }
}
