import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAdvancedConfig, resolveCapability } from '../electron/src/advanced/advancedConfig.js';
import {
  assertLoopbackBind, assertNetworkAllowed, auditGateway, readNetworkBoundary,
} from '../electron/src/advanced/networkBoundary.js';
import { AppError } from '../electron/src/server/errors.js';

const root = path.resolve(import.meta.dirname, '..');
const config = loadAdvancedConfig(root);

function codeOf(fn: () => unknown): string {
  try { fn(); return ''; } catch (e) { return (e as AppError).code; }
}

describe('M5 出网面与本机边界', () => {
  it('默认出网总闸 disabled', () => {
    expect(readNetworkBoundary(root)).toEqual({ master: 'disabled', disabled: true });
  });

  it('总闸关闭时 none 放行、localhost / outbound 一律 ADVANCED_OUTBOUND_DISABLED', () => {
    const b = readNetworkBoundary(root);
    expect(codeOf(() => assertNetworkAllowed(b, resolveCapability(config, 'growth-profile')))).toBe('');
    expect(codeOf(() => assertNetworkAllowed(b, resolveCapability(config, 'local-gateway'))))
      .toBe('ADVANCED_OUTBOUND_DISABLED');
    expect(codeOf(() => assertNetworkAllowed(b, resolveCapability(config, 'kbp-external'))))
      .toBe('ADVANCED_OUTBOUND_DISABLED');
    expect(codeOf(() => assertNetworkAllowed(b, resolveCapability(config, 'url-import'))))
      .toBe('ADVANCED_OUTBOUND_DISABLED');
    expect(codeOf(() => assertNetworkAllowed(b, resolveCapability(config, 'wechat-bridge'))))
      .toBe('ADVANCED_OUTBOUND_DISABLED');
  });

  it('总闸开启只放开出网面，仍须能力启用与许可审计', () => {
    const b = { master: 'enabled', disabled: false };
    expect(codeOf(() => assertNetworkAllowed(b, resolveCapability(config, 'local-gateway')))).toBe('');
    expect(codeOf(() => assertNetworkAllowed(b, resolveCapability(config, 'kbp-external')))).toBe('');
    expect(codeOf(() => assertNetworkAllowed(b, resolveCapability(config, 'growth-profile')))).toBe('');
  });

  it('本地网关仅绑回环地址，非回环绑定被拒绝', () => {
    const gateway = resolveCapability(config, 'local-gateway');
    expect(gateway.bind).toBe('127.0.0.1');
    expect(codeOf(() => assertLoopbackBind(config, gateway))).toBe('');
    expect(codeOf(() => assertLoopbackBind(config, { ...gateway, bind: '0.0.0.0' })))
      .toBe('ADVANCED_OUTBOUND_DISABLED');
    expect(codeOf(() => assertLoopbackBind(config, { ...gateway, bind: undefined })))
      .toBe('ADVANCED_OUTBOUND_DISABLED');
  });

  it('网关审计：仅本机、可完全关闭、无真实监听、不暴露公网端口', () => {
    const g = auditGateway(config, readNetworkBoundary(root));
    expect(g).toEqual({ onlyLoopback: true, canClose: true, listening: false, bind: null });
    const on = auditGateway(config, { master: 'enabled', disabled: false });
    expect(on.bind).toBe('127.0.0.1');
    expect(on.listening).toBe(false);
  });
});
