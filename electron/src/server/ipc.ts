import { AppError, fail, ok, toResponse, type ErrorCode, type Response } from './errors.js';

/** 按域注册 + preload 白名单；通道名恒为 `<域>:<动作>`。 */
export const IPC_DOMAINS = {
  system: ['doctor'],
  compliance: ['check'],
  chat: ['start', 'cancel', 'resume', 'fork', 'replay'],
  source: ['import', 'list', 'remove'],
  notes: ['save', 'list'],
  artifacts: ['run', 'list', 'preview'],
  wiki: ['search', 'propose', 'decide'],
  agents: ['save', 'list'],
  settings: ['get', 'set'],
  usage: ['summary'],
} as const;

export type IpcDomain = keyof typeof IPC_DOMAINS;
export type IpcChannel = `${IpcDomain}:${string}`;

/** M0 已开放的域；其它域返回 NOT_ENABLED，不抛未捕获异常。 */
export const M0_ENABLED_DOMAINS: readonly IpcDomain[] = ['system', 'compliance'];

export type Handler = (payload: unknown) => unknown | Promise<unknown>;

export interface IpcOptions {
  enabledDomains?: readonly IpcDomain[];
}

export class IpcRegistry {
  private readonly handlers = new Map<string, Handler>();
  readonly enabledDomains: readonly IpcDomain[];

  constructor(options: IpcOptions = {}) {
    this.enabledDomains = options.enabledDomains ?? M0_ENABLED_DOMAINS;
  }

  static channel(domain: IpcDomain, action: string): IpcChannel {
    return `${domain}:${action}` as IpcChannel;
  }

  register(domain: IpcDomain, action: string, handler: Handler): void {
    const allowed = IPC_DOMAINS[domain] as readonly string[];
    if (!allowed.includes(action)) throw new AppError('INVALID_ARGUMENT', `未登记的动作：${domain}:${action}`);
    const channel = IpcRegistry.channel(domain, action);
    if (this.handlers.has(channel)) throw new Error(`IPC 通道重复注册：${channel}`);
    this.handlers.set(channel, handler);
  }

  channels(): string[] {
    return [...this.handlers.keys()];
  }

  /** 唯一调用入口：未注册通道 / 未开放域都不泄露堆栈与路由清单。 */
  async invoke(channel: string, payload: unknown = null): Promise<Response<unknown>> {
    if (!/^[a-z]+:[a-z-]+$/.test(channel)) return fail('INVALID_ARGUMENT');
    const domain = channel.split(':')[0] as IpcDomain;
    if (!(domain in IPC_DOMAINS)) return fail('INVALID_ARGUMENT');
    if (!this.enabledDomains.includes(domain)) return fail('NOT_ENABLED');
    const handler = this.handlers.get(channel);
    if (!handler) return fail('NOT_ENABLED');
    return toResponse(() => handler(payload));
  }
}

/** preload 暴露面：仅白名单方法，无 fs / 原始 ipcRenderer / shell / 任意 pnpm 参数。 */
export interface PreloadApi {
  invoke(channel: string, payload?: unknown): Promise<Response<unknown>>;
  on?(event: string, listener: (payload: unknown) => void): () => void;
}

export function createPreloadApi(
  invokeRaw: (channel: string, payload?: unknown) => unknown | Promise<unknown>,
): PreloadApi {
  return {
    invoke: async (channel, payload) => {
      try {
        const result = await invokeRaw(channel, payload);
        return (result ?? ok(null)) as Response<unknown>;
      } catch {
        return fail('INTERNAL_ERROR');
      }
    },
  };
}

/** 校验暴露的 API 面不含越权能力。 */
export function assertPreloadSurface(api: object): { ok: boolean; forbidden: string[] } {
  const forbiddenKeys = ['fs', 'ipcRenderer', 'shell', 'child_process', 'spawn', 'exec', 'require', 'process'];
  const forbidden = Object.keys(api).filter((k) => forbiddenKeys.includes(k));
  return { ok: forbidden.length === 0, forbidden };
}

export function errorCodeOf(response: Response<unknown>): 0 | ErrorCode {
  return response.errCode;
}
