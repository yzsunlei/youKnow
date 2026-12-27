/**
 * 模型配置 / 凭据 seam / `ctx.llm` 适配器 seam（规格 03 §3.2）。
 *
 * 纪律：Key 只在本机配置与凭据 seam 中存在；不进前端渲染数据、日志、错误提示与工具参数。
 * 本模块不发起真实模型请求 —— `prepare()` 只产出不含凭据的调用描述，由内核经 seam 取用。
 */
import { AppError } from '../server/errors.js';
import { redact } from '../server/logger.js';

export const PROVIDER_KINDS = ['openai-compatible', 'local'] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

/** 本机配置形态：只存引用名，绝不存密钥明文。 */
export interface ProviderConfig {
  id: string;
  kind: ProviderKind;
  label: string;
  model: string;
  baseUrl?: string;
  credentialRef?: string;
}

export interface PublicProviderConfig {
  id: string;
  kind: ProviderKind;
  label: string;
  model: string;
  baseUrl?: string;
  hasCredential: boolean;
}

export interface CredentialSeam {
  store(ref: string, secret: string): void;
  resolve(ref: string): string | undefined;
  has(ref: string): boolean;
  refs(): string[];
  secrets(): string[];
}

/** M1 凭据 seam：进程内存，不落日志 / 不进 IPC 返回；持久化属设置中心（10）。 */
export function createCredentialSeam(): CredentialSeam {
  const values = new Map<string, string>();
  return {
    store: (ref, secret) => { if (ref && secret) values.set(ref, secret); },
    resolve: (ref) => values.get(ref),
    has: (ref) => values.has(ref),
    refs: () => [...values.keys()],
    secrets: () => [...values.values()],
  };
}

export function validateProviderConfig(value: unknown): ProviderConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AppError('INVALID_ARGUMENT', '模型配置格式不合法');
  const c = value as Partial<ProviderConfig>;
  if (typeof c.id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(c.id)) throw new AppError('INVALID_ARGUMENT', 'provider id 不合法');
  if (!(PROVIDER_KINDS as readonly string[]).includes(c.kind as string)) throw new AppError('INVALID_ARGUMENT', 'provider 类型不合法');
  if (typeof c.label !== 'string' || !c.label.trim()) throw new AppError('INVALID_ARGUMENT', 'provider 名称不合法');
  if (typeof c.model !== 'string' || !c.model.trim()) throw new AppError('INVALID_ARGUMENT', '模型名不合法');
  if (c.kind === 'openai-compatible' && (typeof c.baseUrl !== 'string' || !/^https?:\/\//.test(c.baseUrl))) {
    throw new AppError('INVALID_ARGUMENT', 'OpenAI-compatible 需提供 http(s) baseUrl');
  }
  return {
    id: c.id, kind: c.kind as ProviderKind, label: c.label, model: c.model,
    ...(c.baseUrl ? { baseUrl: c.baseUrl } : {}),
    ...(c.credentialRef ? { credentialRef: c.credentialRef } : {}),
  };
}

/** 前端渲染数据：剥离凭据引用，只给 hasCredential 布尔值。 */
export function toPublicConfig(config: ProviderConfig, seam: CredentialSeam): PublicProviderConfig {
  return {
    id: config.id, kind: config.kind, label: config.label, model: config.model,
    ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
    hasCredential: config.credentialRef ? seam.has(config.credentialRef) : false,
  };
}

/** 断言任意发往前端 / 日志 / 工具参数的载荷不含凭据明文与凭据字段名值。 */
export function assertNoSecretLeak(payload: unknown, seam: CredentialSeam): void {
  const text = JSON.stringify(payload ?? null);
  if (typeof text !== 'string') return;
  if (seam.secrets().some((s) => s.length >= 6 && text.includes(s))) {
    throw new AppError('INVALID_ARGUMENT', '载荷含凭据明文');
  }
  if (/"(apiKey|api_key|secret|token|authorization|credentialRef)"\s*:/i.test(text)) {
    throw new AppError('INVALID_ARGUMENT', '载荷含凭据字段');
  }
}

/** 调用失败只返回错误码与可读原因，并二次清除凭据明文与绝对路径。 */
export function sanitizeProviderError(message: string, seam: CredentialSeam): string {
  let safe = redact(message);
  for (const secret of seam.secrets()) {
    if (secret.length >= 6) safe = safe.split(secret).join('***');
  }
  return safe.slice(0, 300);
}

export interface LlmCallDescriptor {
  provider: ProviderKind;
  model: string;
  endpoint: string;
  /** 恒为 seam 引用标记，不含凭据明文。 */
  auth: 'credential-seam' | 'none';
  reasoningEffort?: string;
  maxTokens?: number;
}

/** `ctx.llm` 适配器 seam：两类 provider 只经此接口进入内核，不写运行时分支。 */
export interface LlmAdapter {
  readonly kind: ProviderKind;
  prepare(config: ProviderConfig, seam: CredentialSeam): LlmCallDescriptor;
}

export const openAiCompatibleAdapter: LlmAdapter = {
  kind: 'openai-compatible',
  prepare(config, seam) {
    if (config.kind !== 'openai-compatible') throw new AppError('INVALID_ARGUMENT', '适配器类型不匹配');
    const hasKey = config.credentialRef ? seam.has(config.credentialRef) : false;
    if (!hasKey) throw new AppError('INVALID_ARGUMENT', '未配置凭据或凭据引用无效');
    return { provider: 'openai-compatible', model: config.model, endpoint: config.baseUrl ?? '', auth: 'credential-seam' };
  },
};

export const localAdapter: LlmAdapter = {
  kind: 'local',
  prepare(config) {
    if (config.kind !== 'local') throw new AppError('INVALID_ARGUMENT', '适配器类型不匹配');
    return { provider: 'local', model: config.model, endpoint: config.baseUrl ?? 'http://127.0.0.1:11434', auth: 'none' };
  },
};

export const LLM_ADAPTERS: Record<ProviderKind, LlmAdapter> = {
  'openai-compatible': openAiCompatibleAdapter,
  local: localAdapter,
};

/**
 * 本机配置仓：只存配置与引用名；密钥一律经 seam 单独保管。
 * M1 不做真实网络调用（端到端模型对话仍列在 Spike 未验证项）。
 */
export class ProviderConfigStore {
  private readonly configs = new Map<string, ProviderConfig>();

  constructor(private readonly seam: CredentialSeam) {}

  save(raw: unknown, secret?: string): PublicProviderConfig {
    const config = validateProviderConfig(raw);
    if (secret) {
      const ref = config.credentialRef ?? `cred-${config.id}`;
      this.seam.store(ref, secret);
      config.credentialRef = ref;
    }
    this.configs.set(config.id, config);
    return toPublicConfig(config, this.seam);
  }

  get(id: string): ProviderConfig | undefined { return this.configs.get(id); }

  list(): PublicProviderConfig[] {
    return [...this.configs.values()].map((c) => toPublicConfig(c, this.seam));
  }

  descriptor(id: string): LlmCallDescriptor {
    const config = this.configs.get(id);
    if (!config) throw new AppError('INVALID_ARGUMENT', '未找到模型配置');
    return LLM_ADAPTERS[config.kind].prepare(config, this.seam);
  }
}
