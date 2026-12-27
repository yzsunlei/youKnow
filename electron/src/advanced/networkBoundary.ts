/**
 * M5 出网面与本机边界：总闸由 advancedCapabilities.network 决定（默认 disabled），
 * 本地网关仅绑回环地址，可完全关闭且不残留监听；所有出网能力须显式放行。
 */
import { readAdvancedCapabilities } from '../bridge/patchGovernance.js';
import { AppError } from '../server/errors.js';
import type { AdvancedConfig, CapabilityConfig } from './advancedConfig.js';

export interface NetworkBoundary {
  master: string;
  disabled: boolean;
}

export function readNetworkBoundary(root: string): NetworkBoundary {
  const v = readAdvancedCapabilities(root);
  const master = v.network || 'disabled';
  return { master, disabled: master !== 'enabled' };
}

/** none 只用本机数据；localhost / outbound 在总闸关闭时一律拒绝，不静默降级为本地 seam。 */
export function assertNetworkAllowed(boundary: NetworkBoundary, cap: CapabilityConfig): void {
  if (cap.network !== 'none' && boundary.disabled) {
    throw new AppError('ADVANCED_OUTBOUND_DISABLED', `${cap.id} 需要 ${cap.network} 出网面，但总闸为 ${boundary.master}`);
  }
}

/** 本地能力再复核一次本机绑定：不向公网暴露端口。 */
export function assertLoopbackBind(config: AdvancedConfig, cap: CapabilityConfig): void {
  if (cap.network !== 'localhost') return;
  if (!cap.bind || !config.bindAllowlist.includes(cap.bind)) {
    throw new AppError('ADVANCED_OUTBOUND_DISABLED', `${cap.id} 未绑本机回环地址`);
  }
}

export interface GatewayAudit {
  onlyLoopback: boolean;
  canClose: boolean;
  /** 本模块为本地确定性 seam，不创建真实监听；可举证「未启用项不产生端口」。 */
  listening: boolean;
  bind: string | null;
}

export function auditGateway(config: AdvancedConfig, boundary: NetworkBoundary): GatewayAudit {
  const gateway = config.capabilities.find((c) => c.network === 'localhost');
  const bind = gateway?.bind ?? null;
  return {
    onlyLoopback: !gateway || (config.bindAllowlist.includes(gateway.bind ?? '') && !gateway.bind?.startsWith('0.0.0.0')),
    canClose: true,
    listening: false,
    bind: boundary.disabled ? null : bind,
  };
}
