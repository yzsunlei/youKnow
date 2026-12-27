/**
 * M5 业务入口：能力清单（只读）、能力调用（经 02 的三段 waterfall）与健康检查。
 * 默认不加载时只给状态与审计结论，不产生进程 / 端口 / 出网请求；出参恒不含凭据。
 */
import { AppError } from '../server/errors.js';
import type { DbLike } from '../db/connection.js';
import { createAdvancedRuntime, assertCapabilityActive, type AdvancedRuntime } from './capabilityRuntime.js';
import {
  ADVANCED_PLUGIN_SCHEMAS, createAdvancedPluginAssembly, advancedExecutorIds,
  type AdvancedDeps, type AdvancedPluginAssembly,
} from './advancedPlugins.js';
import { auditAdvancedLicenses, assertLicenseApproved, type LicenseAuditView } from './licenseAudit.js';
import { assertLoopbackBind, assertNetworkAllowed, auditGateway, type GatewayAudit } from './networkBoundary.js';
import { listSettings } from './selfManage.js';
import type { CapabilityState } from './capabilityRuntime.js';

export interface AdvancedContext {
  runtime: AdvancedRuntime;
  deps: AdvancedDeps;
  assembly: AdvancedPluginAssembly;
}

export interface AdvancedContextDeps {
  root: string;
  now?: () => number;
}

export function createAdvancedContext(db: DbLike, deps: AdvancedContextDeps): AdvancedContext {
  const runtime = createAdvancedRuntime({ root: deps.root, ...(deps.now ? { now: deps.now } : {}) });
  const inner: AdvancedDeps = { db, rt: runtime };
  return { runtime, deps: inner, assembly: createAdvancedPluginAssembly(inner) };
}

function objectOf(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown> : {};
}

function str(p: Record<string, unknown>, key: string, fallback = ''): string {
  return typeof p[key] === 'string' ? p[key] as string : fallback;
}

/** 只挑出 Schema 声明的键并只传实际给出的值，避免严格校验把 undefined 当自由文本。 */
function declaredParams(schemaName: string, p: Record<string, unknown>): Record<string, unknown> {
  const schema = ADVANCED_PLUGIN_SCHEMAS[schemaName];
  if (!schema) return {};
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(schema.properties)) {
    if (p[key] !== undefined) out[key] = p[key];
  }
  return out;
}

/** 出参不得含凭据字段、明文或远端地址形态；与 07 的门禁口径一致。 */
export function assertNoAdvancedSecrets(payload: unknown): void {
  const text = JSON.stringify(payload ?? null);
  if (typeof text !== 'string') return;
  if (/"(apiKey|api_key|secret|token|authorization|credentialRef)"\s*:/i.test(text)) {
    throw new AppError('INVALID_ARGUMENT', '高级能力载荷含凭据字段');
  }
  if (/\bsk-[A-Za-z0-9]{6,}\b/.test(text)) {
    throw new AppError('INVALID_ARGUMENT', '高级能力载荷含凭据明文');
  }
  if (/https?:\/\/(?!127\.0\.0\.1|localhost|\[::1\])/.test(text)) {
    throw new AppError('INVALID_ARGUMENT', '高级能力载荷含公网地址');
  }
}

export interface AdvancedListView {
  readOnly: true;
  capabilities: CapabilityState[];
  activeIds: string[];
  pluginIds: string[];
  deniedIds: string[];
  executors: string[];
  stateSchemas: string[];
  necessarySkills: string[];
  network: {
    master: string; disabled: boolean; modes: readonly string[];
    bindAllowlist: string[]; gateway: GatewayAudit;
  };
  licenseAudit: LicenseAuditView;
  growthProfile: { dataSources: string[]; forbiddenLabels: string[]; upload: boolean };
  selfManage: {
    settingsKeys: string[]; forbiddenTargets: string[];
    settings: ReturnType<typeof listSettings>;
  };
}

export function listCapabilities(ctx: AdvancedContext): AdvancedListView {
  const rt = ctx.runtime;
  const view: AdvancedListView = {
    readOnly: true,
    capabilities: rt.states.map((s) => ({ ...s })),
    activeIds: [...rt.activeIds],
    pluginIds: [...ctx.assembly.pluginIds],
    deniedIds: [...ctx.assembly.deniedIds],
    executors: advancedExecutorIds(),
    stateSchemas: [...rt.config.stateSchemas],
    necessarySkills: [...new Set(rt.config.capabilities.flatMap((c) => c.skills))],
    network: {
      master: rt.boundary.master, disabled: rt.boundary.disabled,
      modes: rt.config.networkModes, bindAllowlist: [...rt.config.bindAllowlist],
      gateway: auditGateway(rt.config, rt.boundary),
    },
    licenseAudit: auditAdvancedLicenses(rt.config),
    growthProfile: {
      dataSources: [...rt.config.growthProfile.dataSources],
      forbiddenLabels: [...rt.config.growthProfile.forbiddenLabels],
      upload: rt.config.growthProfile.upload,
    },
    selfManage: {
      settingsKeys: [...rt.config.selfManage.settingsKeys],
      forbiddenTargets: [...rt.config.selfManage.forbiddenTargets],
      settings: listSettings(ctx.deps.db),
    },
  };
  assertNoAdvancedSecrets(view);
  return view;
}

export async function invokeCapability(ctx: AdvancedContext, payload: unknown): Promise<Record<string, unknown>> {
  const p = objectOf(payload);
  const id = str(p, 'capabilityId');
  if (!id) throw new AppError('INVALID_ARGUMENT', 'capabilityId 不合法');
  const cap = assertCapabilityActive(ctx.runtime, id);
  assertLicenseApproved(ctx.runtime.config, cap);
  assertNetworkAllowed(ctx.runtime.boundary, cap);
  assertLoopbackBind(ctx.runtime.config, cap);
  const params = declaredParams(cap.executor, objectOf(p.params));
  const res = await ctx.assembly.registry.runWaterfall(cap.executor, { workspaceId: 'default' }, params);
  if (res.denied) throw new AppError('ADVANCED_CAPABILITY_NOT_ENABLED', res.reason ?? '高级能力插件被 guard 拒绝');
  const result = res.result as Record<string, unknown>;
  assertNoAdvancedSecrets(result);
  return result;
}

export interface AdvancedHealthView {
  readOnly: true;
  capabilities: number;
  active: number;
  loadedPlugins: number;
  deniedPlugins: number;
  networkMaster: string;
  outboundDisabled: boolean;
  gateway: GatewayAudit;
  licenseBlocked: string[];
  noCredentials: true;
  m1ClosureUnaffected: true;
}

export function advancedHealth(ctx: AdvancedContext): AdvancedHealthView {
  const rt = ctx.runtime;
  const view: AdvancedHealthView = {
    readOnly: true,
    capabilities: rt.states.length,
    active: rt.activeIds.length,
    loadedPlugins: ctx.assembly.pluginIds.length,
    deniedPlugins: ctx.assembly.deniedIds.length,
    networkMaster: rt.boundary.master,
    outboundDisabled: rt.boundary.disabled,
    gateway: auditGateway(rt.config, rt.boundary),
    licenseBlocked: auditAdvancedLicenses(rt.config).blocked,
    noCredentials: true,
    m1ClosureUnaffected: true,
  };
  assertNoAdvancedSecrets(view);
  return view;
}
