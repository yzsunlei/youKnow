import { AppError, fail, ok, toResponse, type ErrorCode, type Response } from './errors.js';

/** 按域注册 + preload 白名单；通道名恒为 `<域>:<动作>`。 */
export const IPC_DOMAINS = {
  system: ['doctor'],
  compliance: ['check'],
  chat: ['start', 'cancel', 'resume', 'fork', 'replay'],
  source: ['import', 'list', 'remove', 'search'],
  notes: ['save', 'list'],
  artifacts: ['run', 'list', 'preview'],
  /** 06 的 list / audit 为本模块内新增动作：列表快照与只读审计，不引入新域。 */
  wiki: ['search', 'propose', 'decide', 'list', 'audit'],
  /** 07 的 health / skills / mcp / invoke 为本模块内新增动作，不引入新域。 */
  agents: ['save', 'list', 'health', 'skills', 'mcp', 'invoke'],
  /** 08 只读清单 / 能力调用 / 健康检查；默认不加载能力，开放域本身不产生进程 / 端口 / 出网。 */
  advanced: ['list', 'invoke', 'health'],
  /** 10 设置中心与用量分组；设置键白名单由 harness/plugins/release.json 声明。 */
  settings: ['get', 'set'],
  usage: ['summary', 'detail'],
  /** 10 发行能力：只读状态 / 备份恢复 / 工作区 / 回收站 / 更新与升级门禁 / 健康检查。 */
  release: ['status', 'backup', 'restore', 'workspaces', 'trash', 'update', 'health'],
  /** 03 模型配置面板专用域：配置与凭据分离，返回值恒不含 Key。 */
  providers: ['save', 'list'],
} as const;

export type IpcDomain = keyof typeof IPC_DOMAINS;
export type IpcChannel = `${IpcDomain}:${string}`;

/** M0 已开放的域；其它域返回 NOT_ENABLED，不抛未捕获异常。 */
export const M0_ENABLED_DOMAINS: readonly IpcDomain[] = ['system', 'compliance'];

/** M1 开放对话工作台、用量、模型配置、资料与笔记；其余域按各自里程碑开放。 */
export const M1_ENABLED_DOMAINS: readonly IpcDomain[] = [
  ...M0_ENABLED_DOMAINS, 'chat', 'usage', 'providers', 'source', 'notes',
];

/** M2 开放创作产物域；显隐与排序在 patch 层，不在开放域里写工具分支。 */
export const M2_ENABLED_DOMAINS: readonly IpcDomain[] = [...M1_ENABLED_DOMAINS, 'artifacts'];

/** M3 开放 Wiki 知识库域；三档挂载组合在 wikiTiers patch 层，不在开放域里写档位分支。 */
export const M3_ENABLED_DOMAINS: readonly IpcDomain[] = [...M2_ENABLED_DOMAINS, 'wiki'];

/** M4 开放 Agent 生态域；能力挂载与默认 scope 在 agentEcosystem patch 层，不写能力分支。 */
export const M4_ENABLED_DOMAINS: readonly IpcDomain[] = [...M3_ENABLED_DOMAINS, 'agents'];

/** M5 开放高级能力只读清单 / 调用 / 健康检查域；八项能力是否加载由 advancedCapabilities patch 决定，默认全不加载。 */
export const M5_ENABLED_DOMAINS: readonly IpcDomain[] = [...M4_ENABLED_DOMAINS, 'advanced'];

/** M6 开放设置中心与发行工具链域；已开放的 usage 域新增 detail 动作，不新增出网能力。 */
export const M6_ENABLED_DOMAINS: readonly IpcDomain[] = [...M5_ENABLED_DOMAINS, 'settings', 'release'];

/** 主进程 → 渲染进程的事件通道白名单；单通道流式，不引入独立 WebSocket 服务。 */
export const EVENT_CHANNELS = [
  'agent:chunk', 'approval:asked', 'approval:decided', 'artifact:ready', 'session:synced', 'compliance:alert',
] as const;
export type EventChannel = (typeof EVENT_CHANNELS)[number];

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
  subscribeRaw?: (event: string, listener: (payload: unknown) => void) => () => void,
): PreloadApi {
  const api: PreloadApi = {
    invoke: async (channel, payload) => {
      try {
        const result = await invokeRaw(channel, payload);
        return (result ?? ok(null)) as Response<unknown>;
      } catch {
        return fail('INTERNAL_ERROR');
      }
    },
  };
  if (subscribeRaw) {
    api.on = (event, listener) => {
      if (!(EVENT_CHANNELS as readonly string[]).includes(event)) return () => {};
      return subscribeRaw(event, listener);
    };
  }
  return api;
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
