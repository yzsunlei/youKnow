/**
 * M5 能力状态机：装配期按 patch 启用清单 / 许可审计 / 出网总闸逐项判定，
 * 未启用项只登记状态，不加载插件、不产生进程 / 端口 / 出网请求或依赖。
 * 判定只查表，不写按能力名的分支。
 */
import { readAdvancedCapabilities, type AdvancedCapabilitiesVisibility } from '../bridge/patchGovernance.js';
import { AppError } from '../server/errors.js';
import {
  auditEntryFor, loadAdvancedConfig, resolveCapability,
  type AdvancedConfig, type CapabilityConfig, type CapabilityStatus, type NetworkMode,
} from './advancedConfig.js';
import { readNetworkBoundary, type NetworkBoundary } from './networkBoundary.js';

export interface CapabilityState {
  capabilityId: string;
  status: CapabilityStatus;
  network: NetworkMode;
  licenseAudit: string;
  localOnly: boolean;
  detail: string;
}

export interface AdvancedRuntime {
  config: AdvancedConfig;
  visibility: AdvancedCapabilitiesVisibility;
  boundary: NetworkBoundary;
  states: CapabilityState[];
  activeIds: string[];
  now: () => number;
}

export interface AdvancedRuntimeDeps {
  root: string;
  now?: () => number;
}

export function createAdvancedRuntime(deps: AdvancedRuntimeDeps): AdvancedRuntime {
  const config = loadAdvancedConfig(deps.root);
  const visibility = readAdvancedCapabilities(deps.root);
  const boundary = readNetworkBoundary(deps.root);

  // enabled 清单里的 id 必须已登记；deny 亦然，避免 patch 拼错被静默忽略。
  for (const id of [...visibility.enabled, ...visibility.deny]) {
    if (!config.capabilities.some((c) => c.id === id)) {
      throw new AppError('INVALID_ARGUMENT', `advancedCapabilities 引用了未登记能力：${id}`);
    }
  }
  if (visibility.network && !['disabled', 'enabled'].includes(visibility.network)) {
    throw new AppError('INVALID_ARGUMENT', `出网总闸取值不合法：${visibility.network}`);
  }

  const states: CapabilityState[] = config.capabilities.map((cap) => {
    let status: CapabilityStatus;
    let detail: string;
    if (visibility.deny.includes(cap.id)) {
      status = 'denied'; detail = 'patch deny 显式拒绝';
    } else if (!visibility.enabled.includes(cap.id)) {
      status = 'disabled'; detail = '默认不加载 / 未启用';
    } else if (auditEntryFor(config, cap.id).status === 'blocked') {
      status = 'license-pending'; detail = '许可审计未通过，不加载';
    } else if (cap.network !== 'none' && boundary.disabled) {
      status = 'outbound-disabled'; detail = '出网总闸关闭';
    } else if (cap.network === 'localhost' && !config.bindAllowlist.includes(cap.bind ?? '')) {
      status = 'outbound-disabled'; detail = '本地绑定不合规';
    } else {
      status = 'enabled'; detail = '启用清单 + 许可审计 + 出网面三项均满足';
    }
    return {
      capabilityId: cap.id, status, network: cap.network,
      licenseAudit: cap.licenseAudit, localOnly: cap.network === 'none', detail,
    };
  });

  return {
    config, visibility, boundary, states,
    activeIds: states.filter((s) => s.status === 'enabled').map((s) => s.capabilityId),
    now: deps.now ?? (() => Date.now()),
  };
}

export function capabilityState(rt: AdvancedRuntime, id: string): CapabilityState {
  const state = rt.states.find((s) => s.capabilityId === id);
  if (!state) throw new AppError('INVALID_ARGUMENT', `能力状态未登记：${id}`);
  return state;
}

export function isCapabilityActive(rt: AdvancedRuntime, id: string): boolean {
  return rt.activeIds.includes(id);
}

/** 调用前统一判定，错误码与状态一一对应，不静默退化。 */
export function assertCapabilityActive(rt: AdvancedRuntime, id: string): CapabilityConfig {
  const cap = resolveCapability(rt.config, id);
  const state = capabilityState(rt, id);
  if (state.status === 'license-pending') {
    throw new AppError('ADVANCED_LICENSE_PENDING', auditEntryFor(rt.config, id).conclusion);
  }
  if (state.status === 'outbound-disabled') {
    throw new AppError('ADVANCED_OUTBOUND_DISABLED', `${id}：${state.detail}`);
  }
  if (state.status !== 'enabled') {
    throw new AppError('ADVANCED_CAPABILITY_NOT_ENABLED', `${id}：${state.detail}`);
  }
  return cap;
}
