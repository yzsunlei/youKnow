/** 渲染进程唯一入口：contextBridge 只暴露白名单 invoke / on，不给 fs / 原始 IPC / shell / 任意 pnpm 参数。 */
import { contextBridge, ipcRenderer } from 'electron';
import { createPreloadApi, IPC_DOMAINS } from '../../../electron/src/server/ipc.js';

const allowed = new Set<string>(
  Object.entries(IPC_DOMAINS).flatMap(([domain, actions]) => actions.map((a) => `${domain}:${a}`)),
);

const api = createPreloadApi(
  (channel, payload) => {
    if (!allowed.has(channel)) return { errCode: 'INVALID_ARGUMENT', errMsg: '未注册的通道', data: null };
    return ipcRenderer.invoke(channel, payload);
  },
  (event, listener) => {
    const handler = (_sender: unknown, payload: unknown) => listener(payload);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  },
);

contextBridge.exposeInMainWorld('youknow', api);
