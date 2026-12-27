/** 03 域装配：只做通道注册与参数转发，业务逻辑在 chatService / usage 内。 */
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import type { IpcRegistry } from '../server/ipc.js';
import { usageSummary } from '../usage/modelCalls.js';
import { ChatService, type ChatServiceDeps } from './chatService.js';
import { assertNoSecretLeak, createCredentialSeam, ProviderConfigStore, validateProviderConfig } from './providerConfig.js';

export interface ChatContext {
  service: ChatService;
  providers: ProviderConfigStore;
}

/** 由主进程在 services/ipc 装配阶段创建；测试可注入 DbLike 与 emit。 */
export function createChatContext(db: DbLike, overrides: Partial<ChatServiceDeps> = {}): ChatContext {
  const seam = overrides.seam ?? createCredentialSeam();
  const providers = new ProviderConfigStore(seam);
  const service = new ChatService({ db, seam, providers, dshVersion: '0.2.2-rc.5', ...overrides });
  return { service, providers };
}

export function registerChatDomain(registry: IpcRegistry, ctx: ChatContext): void {
  registry.register('chat', 'start', (payload) => ctx.service.start(payload));
  registry.register('chat', 'cancel', (payload) => ctx.service.cancel(payload));
  registry.register('chat', 'resume', (payload) => ctx.service.resume(payload));
  registry.register('chat', 'fork', (payload) => ctx.service.fork(payload));
  registry.register('chat', 'replay', (payload) => {
    const view = ctx.service.replay(payload);
    return { ...view, groups: ctx.service.groups() };
  });

  // 模型配置面板：配置与凭据分离，返回前二次兜底扫描，杜绝 Key 进前端渲染数据。
  registry.register('providers', 'save', (payload) => {
    const p = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as Record<string, unknown> : {};
    const secret = typeof p.secret === 'string' ? p.secret : undefined;
    const config = validateProviderConfig(p.config ?? p);
    const pub = ctx.providers.save(config, secret);
    assertNoSecretLeak(pub, ctx.service.credentialSeam);
    return pub;
  });
  registry.register('providers', 'list', () => {
    const list = ctx.providers.list();
    assertNoSecretLeak(list, ctx.service.credentialSeam);
    return list;
  });
}

export function registerUsageDomain(registry: IpcRegistry, db: DbLike): void {
  registry.register('usage', 'summary', (payload) => {
    const p = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as Record<string, unknown> : {};
    const from = typeof p.from === 'number' ? p.from : 0;
    const to = typeof p.to === 'number' ? p.to : 4102444800000; // 2100-01-01，避免无效日期
    if (!Number.isInteger(from) || !Number.isInteger(to)) throw new AppError('INVALID_ARGUMENT', 'from / to 必须是整数');
    return usageSummary(db, from, to);
  });
}
