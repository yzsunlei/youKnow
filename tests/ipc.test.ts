import { describe, expect, it } from 'vitest';
import { IPC_DOMAINS, IpcRegistry, M0_ENABLED_DOMAINS, assertPreloadSurface, createPreloadApi } from '../electron/src/server/ipc.js';
import { AppError } from '../electron/src/server/errors.js';

describe('IPC 白名单与统一契约', () => {
  it('通道按域登记，命名恒为 <域>:<动作>', () => {
    expect(IPC_DOMAINS.chat).toContain('start');
    expect(IPC_DOMAINS.compliance).toEqual(['check']);
    expect(IpcRegistry.channel('system', 'doctor')).toBe('system:doctor');
  });

  it('M0 只开放 system / compliance 域', () => {
    expect(M0_ENABLED_DOMAINS).toEqual(['system', 'compliance']);
  });

  it('注册与调用走统一响应信封', async () => {
    const r = new IpcRegistry();
    r.register('system', 'doctor', () => ({ ok: true }));
    expect(await r.invoke('system:doctor')).toEqual({ errCode: 0, errMsg: '', data: { ok: true } });
    expect(r.channels()).toEqual(['system:doctor']);
  });

  it('未注册通道 / 未开放域返回明确提示，不泄露路由清单与堆栈', async () => {
    const r = new IpcRegistry();
    expect((await r.invoke('chat:start')).errCode).toBe('NOT_ENABLED');
    expect((await r.invoke('system:unknown')).errCode).toBe('NOT_ENABLED');
    expect((await r.invoke('evil:channel')).errCode).toBe('INVALID_ARGUMENT');
    expect((await r.invoke('SYSTEM:DOCTOR')).errCode).toBe('INVALID_ARGUMENT');
  });

  it('业务异常转错误码且不白屏', async () => {
    const r = new IpcRegistry();
    r.register('compliance', 'check', () => { throw new AppError('BORROW_REGISTER_MISSING'); });
    const res = await r.invoke('compliance:check');
    expect(res.errCode).toBe('BORROW_REGISTER_MISSING');
    expect(res.errMsg.length).toBeGreaterThan(0);
    expect(res.data).toBeNull();
  });

  it('未登记动作禁止注册', () => {
    const r = new IpcRegistry();
    expect(() => r.register('system', 'exec', () => null)).toThrow(AppError);
    expect(() => r.register('system', 'doctor', () => null)).not.toThrow();
    expect(() => r.register('system', 'doctor', () => null)).toThrow('重复注册');
  });

  it('preload 暴露面不含 fs / ipcRenderer / shell / 任意 pnpm 参数', async () => {
    const api = createPreloadApi((channel) => ({ errCode: 0, errMsg: '', data: channel }));
    expect(assertPreloadSurface(api).ok).toBe(true);
    expect(assertPreloadSurface({ ...api, fs: {}, shell: {} }).forbidden).toEqual(['fs', 'shell']);
    expect(await api.invoke('system:doctor')).toEqual({ errCode: 0, errMsg: '', data: 'system:doctor' });
    const broken = createPreloadApi(() => { throw new Error('C:\\secret sk-abcdefgh123456'); });
    expect((await broken.invoke('system:doctor')).errCode).toBe('INTERNAL_ERROR');
  });
});
