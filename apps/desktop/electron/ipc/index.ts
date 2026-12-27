/** 按域注册 IPC；本文件只做装配，不写业务逻辑。 */
import { ipcMain } from 'electron';
import { IpcRegistry } from '../../../../electron/src/server/ipc.js';
import { registerSystemDomain } from '../../../../electron/src/server/doctorHandlers.js';

export function createIpcRegistry(): IpcRegistry {
  const registry = new IpcRegistry();
  registerSystemDomain(registry);
  return registry;
}

export function attachIpc(registry: IpcRegistry): void {
  for (const channel of registry.channels()) {
    ipcMain.handle(channel, (_event, payload: unknown) => registry.invoke(channel, payload));
  }
}
