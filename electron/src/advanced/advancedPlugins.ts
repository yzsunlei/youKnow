/**
 * 配置驱动的 M5 能力插件：capabilities 每条声明一个 executor 名，运行时查表分发，
 * pre / execute / post-execute 三段 waterfall 与 ToolGuard 沿用 02 的 PluginRegistry。
 * 默认不加载：未启用能力只登记 guard 拒绝，不注册插件、不产生进程 / 端口 / 出网请求。
 * 本文件没有 switch(capability)，也没有按能力 id 的分支。
 */
import { defineTool, PluginRegistry, type ToolContext, type ToolDefinition, type ToolSchema } from '../bridge/pluginRegistry.js';
import { AppError } from '../server/errors.js';
import type { DbLike } from '../db/connection.js';
import { capabilityState, isCapabilityActive, type AdvancedRuntime } from './capabilityRuntime.js';
import { buildGrowthProfile, assertNoForbiddenLabels } from './growthProfile.js';
import { applySelfManage } from './selfManage.js';

export interface AdvancedDeps {
  db: DbLike;
  rt: AdvancedRuntime;
}

export type AdvancedExecutor = (deps: AdvancedDeps, params: Record<string, unknown>) => Record<string, unknown>;

/** 八类原子能力查表；新增同类能力只加配置 + 在此表登记一个 executor，不改分支。 */
export const ADVANCED_EXECUTORS: Record<string, AdvancedExecutor> = {
  'document-parse': (_deps, p) => ({
    capabilityId: 'document-office', handled: true, source: 'local-seam',
    parsed: false, binariesUsed: [], networkUsed: false,
    hint: String(p.hint ?? '未引入 OfficeCLI 类二进制与内置 Python，OCR 不伪造实现；M1 纯 JS PDF 文本层仍可用'),
  }),
  'media-asr': (_deps, p) => ({
    capabilityId: 'media-asr', handled: true, source: 'local-seam',
    decoded: false, transcribed: false, binariesUsed: [], networkUsed: false,
    hint: String(p.hint ?? '未引入音视频解码二进制与 ASR 模型，不做模拟转写'),
  }),
  'kbp-query': (_deps, p) => ({
    capabilityId: 'kbp-external', handled: true, source: 'local-seam',
    outbound: false, hits: [], networkUsed: false,
    hint: String(p.hint ?? '自定义 HTTP 外部知识库未接线，出网总闸关闭时不发起请求'),
  }),
  'gateway-serve': (_deps, p) => ({
    capabilityId: 'local-gateway', handled: true, source: 'local-seam',
    listening: false, bind: '127.0.0.1', canClose: true, publicPort: false,
    hint: String(p.hint ?? '本地网关仅绑本机地址，本模块不创建真实监听，可完全关闭且不残留端口'),
  }),
  'url-import': (_deps, p) => ({
    capabilityId: 'url-import', handled: true, source: 'local-seam',
    imported: false, outbound: false, networkUsed: false,
    hint: String(p.hint ?? 'URL 导入未接线，出网总闸关闭时不发起请求'),
  }),
  'profile-build': (deps, _p) => {
    const view = buildGrowthProfile(deps.db, deps.rt.config);
    assertNoForbiddenLabels(view, deps.rt.config);
    return view as unknown as Record<string, unknown>;
  },
  'selfmanage-apply': (deps, p) => applySelfManage(deps.db, deps.rt.config, p, deps.rt.now) as unknown as Record<string, unknown>,
  'wechat-bridge': (_deps, p) => ({
    capabilityId: 'wechat-bridge', handled: true, source: 'local-seam',
    connected: false, sdkLoaded: false, outbound: false, networkUsed: false,
    hint: String(p.hint ?? '微信桥 SDK 单独许可审计未通过，未引入、未加载、不发起连接'),
  }),
};

export function advancedExecutorIds(): string[] {
  return Object.keys(ADVANCED_EXECUTORS);
}

export function runAdvancedExecutor(name: string, deps: AdvancedDeps, params: Record<string, unknown>): Record<string, unknown> {
  const executor = ADVANCED_EXECUTORS[name];
  if (!executor) throw new AppError('INVALID_ARGUMENT', `高级能力 executor 未登记：${name}`);
  return executor(deps, params);
}

/** 每个 executor 的入参 Schema 查表；与 ADVANCED_EXECUTORS 一一对应。 */
export const ADVANCED_PLUGIN_SCHEMAS: Record<string, ToolSchema> = {
  'document-parse': { type: 'object', properties: { path: { type: 'string' }, hint: { type: 'string' } } },
  'media-asr': { type: 'object', properties: { path: { type: 'string' }, hint: { type: 'string' } } },
  'kbp-query': { type: 'object', properties: { query: { type: 'string' }, hint: { type: 'string' } } },
  'gateway-serve': { type: 'object', properties: { action: { type: 'string' }, hint: { type: 'string' } } },
  'url-import': { type: 'object', properties: { url: { type: 'string' }, hint: { type: 'string' } } },
  'profile-build': { type: 'object', properties: { workspaceId: { type: 'string' } } },
  'selfmanage-apply': {
    type: 'object',
    properties: { key: { type: 'string' }, value: { type: 'object' }, target: { type: 'string' } },
    required: ['key'],
  },
  'wechat-bridge': { type: 'object', properties: { action: { type: 'string' }, hint: { type: 'string' } } },
};

/** 最小 JSON Schema 子集：required + type；不引入新依赖。 */
export function checkAdvancedParams(schema: ToolSchema, params: Record<string, unknown>): string[] {
  const problems: string[] = [];
  for (const key of schema.required ?? []) {
    if (params[key] === undefined || params[key] === null) problems.push(`缺少参数：${key}`);
  }
  for (const [key, value] of Object.entries(params)) {
    const spec = schema.properties[key];
    if (!spec) { problems.push(`未登记参数：${key}`); continue; }
    const actual = spec.type === 'array' ? (Array.isArray(value) ? 'array' : typeof value)
      : spec.type === 'object' ? (value && typeof value === 'object' && !Array.isArray(value) ? 'object' : typeof value)
        : typeof value;
    if (actual !== spec.type) problems.push(`${key} 类型应为 ${spec.type}`);
  }
  return problems;
}

export interface AdvancedPluginAssembly {
  registry: PluginRegistry;
  pluginIds: string[];
  deniedIds: string[];
}

export function createAdvancedPluginAssembly(deps: AdvancedDeps): AdvancedPluginAssembly {
  const { rt } = deps;
  const registry = new PluginRegistry();
  const pluginIds: string[] = [];
  const registered = new Set<string>();
  for (const cap of rt.config.capabilities) {
    const executorName = cap.executor;
    if (!isCapabilityActive(rt, cap.id)) {
      registry.guardRef.deny(executorName, `advancedCapabilities 未开放：${cap.id} (${capabilityState(rt, cap.id).status})`);
      continue;
    }
    // 同类能力可复用 executor 形态，插件按 executor 名去重注册。
    if (registered.has(executorName)) continue;
    const schema = ADVANCED_PLUGIN_SCHEMAS[executorName];
    if (!schema) throw new AppError('INVALID_ARGUMENT', `高级能力 executor 缺入参 Schema：${executorName}`);
    const definition = defineTool<Record<string, unknown>, Record<string, unknown>>({
      id: executorName,
      schema,
      pre(_ctx: ToolContext, params) {
        const problems = checkAdvancedParams(schema, params);
        if (problems.length) throw new AppError('INVALID_ARGUMENT', problems.slice(0, 3).join('；'));
        return params;
      },
      execute(_ctx, params) {
        return runAdvancedExecutor(executorName, deps, params);
      },
      postExecute(_ctx, result) {
        if (!result || typeof result !== 'object' || Array.isArray(result)) {
          throw new AppError('INVALID_ARGUMENT', `插件 ${executorName} 未产出结果对象`);
        }
        return result;
      },
    });
    registry.register(definition as unknown as ToolDefinition<unknown, Record<string, unknown>>, {
      reviewed: true, reviewedBy: 'M5',
    });
    registered.add(executorName);
    pluginIds.push(executorName);
  }
  return { registry, pluginIds, deniedIds: registry.guardRef.deniedIds() };
}
