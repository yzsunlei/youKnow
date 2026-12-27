import { describe, expect, it } from 'vitest';
import { AppError } from '../electron/src/server/errors.js';
import {
  LLM_ADAPTERS, ProviderConfigStore, assertNoSecretLeak, createCredentialSeam,
  sanitizeProviderError, toPublicConfig, validateProviderConfig,
} from '../electron/src/chat/providerConfig.js';

const SECRET = 'sk-abcdefgh1234567890';

function store() {
  const seam = createCredentialSeam();
  return { seam, providers: new ProviderConfigStore(seam) };
}

describe('模型配置与凭据 seam', () => {
  it('两类 provider 经 ctx.llm 适配器 seam 校验', () => {
    expect(Object.keys(LLM_ADAPTERS)).toEqual(['openai-compatible', 'local']);
    expect(validateProviderConfig({ id: 'local-1', kind: 'local', label: '本机', model: 'qwen' }).kind).toBe('local');
    expect(validateProviderConfig({ id: 'openai-1', kind: 'openai-compatible', label: '自建', model: 'gpt', baseUrl: 'https://api.example.com' }).kind)
      .toBe('openai-compatible');
    expect(() => validateProviderConfig({ id: 'x', kind: 'local', label: '', model: 'm' })).toThrow(AppError);
    expect(() => validateProviderConfig({ id: 'x', kind: 'openai-compatible', label: 'a', model: 'm' })).toThrow(/baseUrl/);
    expect(() => validateProviderConfig({ id: 'BAD ID', kind: 'local', label: 'a', model: 'm' })).toThrow(AppError);
  });

  it('Key 只进凭据 seam：配置、前端渲染数据、调用描述均不含明文', () => {
    const { seam, providers } = store();
    const pub = providers.save({
      id: 'openai-1', kind: 'openai-compatible', label: '自建', model: 'gpt', baseUrl: 'https://api.example.com',
    }, SECRET);
    expect(pub).toEqual({
      id: 'openai-1', kind: 'openai-compatible', label: '自建', model: 'gpt',
      baseUrl: 'https://api.example.com', hasCredential: true,
    });
    expect(seam.resolve('cred-openai-1')).toBe(SECRET);
    expect(JSON.stringify(providers.get('openai-1'))).not.toContain(SECRET);
    expect(JSON.stringify(providers.list())).not.toContain(SECRET);
    expect(JSON.stringify(providers.descriptor('openai-1'))).not.toContain(SECRET);
    expect(providers.descriptor('openai-1')).toMatchObject({ auth: 'credential-seam', model: 'gpt' });
    assertNoSecretLeak(pub, seam);
    assertNoSecretLeak(providers.list(), seam);
    expect(() => assertNoSecretLeak({ apiKey: SECRET }, seam)).toThrow(AppError);
    expect(() => assertNoSecretLeak({ credentialRef: 'cred-openai-1' }, seam)).toThrow(AppError);
  });

  it('本地模型无需凭据；未配置凭据的 OpenAI-compatible 被拒绝', () => {
    const { providers } = store();
    providers.save({ id: 'local-1', kind: 'local', label: '本机', model: 'qwen' });
    expect(providers.descriptor('local-1')).toMatchObject({ auth: 'none', endpoint: 'http://127.0.0.1:11434' });
    providers.save({ id: 'openai-1', kind: 'openai-compatible', label: '自建', model: 'gpt', baseUrl: 'https://api.example.com' });
    expect(() => providers.descriptor('openai-1')).toThrow(/凭据/);
  });

  it('调用失败提示不含 Key / Bearer / 绝对路径', () => {
    const seam = createCredentialSeam();
    seam.store('cred-1', SECRET);
    const raw = `请求失败 Authorization: Bearer ${SECRET} at C:\\Users\\me\\secret.cfg with ${SECRET}`;
    const safe = sanitizeProviderError(raw, seam);
    expect(safe).not.toContain(SECRET);
    expect(safe).not.toContain('C:\\Users');
    expect(safe).toContain('***');
    expect(toPublicConfig({ id: 'x', kind: 'local', label: 'x', model: 'm', credentialRef: 'cred-1' }, seam))
      .toMatchObject({ hasCredential: true });
    expect('credentialRef' in toPublicConfig({ id: 'x', kind: 'local', label: 'x', model: 'm' }, seam)).toBe(false);
  });
});
