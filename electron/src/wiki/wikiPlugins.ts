/**
 * 配置驱动的 ctx.tools 插件登记 + executor 查表分发。
 * 每个插件在 wiki.json 里声明 executor 名，运行时按名查表，不写 switch(toolId)；
 * pre / execute / post-execute 三段 waterfall 与 ToolGuard 全部沿用 02 的 PluginRegistry。
 */
import type { WikiTierVisibility } from '../bridge/patchGovernance.js';
import { checkPatchScope, readWikiTiers } from '../bridge/patchGovernance.js';
import { defineTool, PluginRegistry, type ToolContext, type ToolDefinition } from '../bridge/pluginRegistry.js';
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import type { RetrievalState } from './contextPack.js';
import { runPageLint } from './lint.js';
import { submitProposal } from './proposeUpdate.js';
import { citationAnchor, expandNeighbours, lexicalScan } from './retriever.js';
import { runSemanticAudit } from './semanticAudit.js';
import { checkWikiParams, loadWikiConfig, type WikiConfig } from './wikiConfig.js';

export interface WikiExecutorDeps {
  db: DbLike;
  config: WikiConfig;
  now?: () => number;
}

export type WikiExecutor = (deps: WikiExecutorDeps, params: Record<string, unknown>) => Record<string, unknown>;

/** 六类原子能力查表；新增同类插件只加配置 + 在此表登记一个 executor，不改分支。 */
export const WIKI_EXECUTORS: Record<string, WikiExecutor> = {
  'lexical-scan': (d, p) => lexicalScan(d.db, p as unknown as RetrievalState) as unknown as Record<string, unknown>,
  'context-expand': (d, p) => expandNeighbours(d.db, p as unknown as RetrievalState) as unknown as Record<string, unknown>,
  'citation-anchor': (d, p) => citationAnchor(d.db, p as unknown as RetrievalState) as unknown as Record<string, unknown>,
  'proposal-gate': (d, p) => submitProposal(d.db, d.config, {
    pageId: String(p.pageId ?? ''), bookId: String(p.bookId ?? ''),
    workspaceId: String(p.workspaceId ?? 'default'),
    patch: (p.patch && typeof p.patch === 'object' && !Array.isArray(p.patch)
      ? p.patch : {}) as Record<string, unknown>,
    sourceIds: p.sourceIds, passageIds: p.passageIds,
    ...(typeof p.risk === 'string' ? { risk: p.risk } : {}),
  }, d.now?.()) as unknown as Record<string, unknown>,
  'page-lint': (d, p) => runPageLint(d.db, {
    ...(typeof p.bookId === 'string' ? { bookId: p.bookId } : {}),
    ...(typeof p.pageId === 'string' ? { pageId: p.pageId } : {}),
  }) as unknown as Record<string, unknown>,
  'semantic-audit': (d, p) => runSemanticAudit(d.db, {
    ...(typeof p.bookId === 'string' ? { bookId: p.bookId } : {}),
    ...(typeof p.pageId === 'string' ? { pageId: p.pageId } : {}),
  }) as unknown as Record<string, unknown>,
};

export function wikiExecutorIds(): string[] {
  return Object.keys(WIKI_EXECUTORS);
}

export function runWikiExecutor(name: string, deps: WikiExecutorDeps, params: Record<string, unknown>): Record<string, unknown> {
  const executor = WIKI_EXECUTORS[name];
  if (!executor) throw new AppError('INVALID_ARGUMENT', `wiki 执行形态未登记：${name}`);
  return executor(deps, params);
}

/** 只挑出已声明的键做 pre 校验，检索链内部累积字段（rows / steps …）不视为自由文本参数。 */
function declaredParams(config: WikiConfig, toolId: string, params: Record<string, unknown>): Record<string, unknown> {
  const schema = config.tools.find((t) => t.id === toolId)?.input;
  if (!schema) return {};
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(schema.properties)) {
    if (params[key] !== undefined) out[key] = params[key];
  }
  return out;
}

export interface WikiPluginAssembly {
  registry: PluginRegistry;
  config: WikiConfig;
  tiers: WikiTierVisibility;
}

export function createWikiPluginAssembly(deps: { root: string; db: DbLike; now?: () => number }): WikiPluginAssembly {
  const scope = checkPatchScope(deps.root);
  if (!scope.ok) throw new AppError('PATCH_SCOPE_UNDOCUMENTED', scope.problems.join('；'));
  const config = loadWikiConfig(deps.root);
  const tiers = readWikiTiers(deps.root);
  if (!tiers.defaultTier || !tiers.enabled.includes(tiers.defaultTier)) {
    throw new AppError('INVALID_ARGUMENT', 'wikiTiers.default 必须是 enabled 中的档位');
  }
  const registry = new PluginRegistry();
  for (const tool of config.tools) {
    const definition = defineTool<Record<string, unknown>, Record<string, unknown>>({
      id: tool.id,
      schema: tool.input,
      pre(ctx: ToolContext, params) {
        const problems = checkWikiParams(tool.input, declaredParams(config, tool.id, params));
        if (problems.length) throw new AppError('INVALID_ARGUMENT', problems.slice(0, 3).join('；'));
        return { ...params, workspaceId: params.workspaceId ?? ctx.workspaceId ?? 'default' };
      },
      execute(_ctx, params) {
        return runWikiExecutor(tool.executor, { db: deps.db, config, now: deps.now }, params);
      },
      postExecute(_ctx, result) {
        if (!result || typeof result !== 'object' || Array.isArray(result)) {
          throw new AppError('INVALID_ARGUMENT', `插件 ${tool.id} 未产出结果对象`);
        }
        return result;
      },
    });
    registry.register(definition as unknown as ToolDefinition<unknown, unknown>, { reviewed: true, reviewedBy: 'M3' });
  }
  return { registry, config, tiers };
}
