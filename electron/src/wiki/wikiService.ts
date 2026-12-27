/**
 * M3 业务入口：三档检索、提案提交 / 人工决定、只读审计、列表快照。
 * 检索 / 提案 / 审计都经 02 的 pluginRegistry 三段 waterfall；决定动作属审核状态机，不做模型插件。
 */
import { AppError } from '../server/errors.js';
import type { DbLike } from '../db/connection.js';
import { wikiSnapshot, listPages, syncSkills } from './bookService.js';
import { initialState, toWikiPack, type RetrievalState, type WikiPack } from './contextPack.js';
import { decideProposal, type DecideResult } from './proposeUpdate.js';
import { resolveTier } from './wikiConfig.js';
import { createWikiPluginAssembly, wikiExecutorIds, type WikiPluginAssembly } from './wikiPlugins.js';

export interface WikiContext {
  db: DbLike;
  assembly: WikiPluginAssembly;
}

export function createWikiContext(db: DbLike, deps: { root: string; now?: () => number }): WikiContext {
  const assembly = createWikiPluginAssembly({ root: deps.root, db, now: deps.now });
  syncSkills(db, assembly.config.skills, deps.now?.());
  return { db, assembly };
}

function objectOf(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown> : {};
}

function str(p: Record<string, unknown>, key: string, fallback = ''): string {
  return typeof p[key] === 'string' ? p[key] as string : fallback;
}

/** 每档按配置里的 plugins 顺序执行 waterfall，前一步结果即后一步入参；不写 switch(tier)。 */
export async function searchWiki(ctx: WikiContext, payload: unknown): Promise<WikiPack> {
  const p = objectOf(payload);
  const query = str(p, 'query').trim();
  if (!query) throw new AppError('INVALID_ARGUMENT', 'query 不能为空');
  const { config, tiers, registry } = ctx.assembly;
  const tier = resolveTier(config, tiers.enabled, tiers.deny, str(p, 'tier') || tiers.defaultTier);
  const workspaceId = str(p, 'workspaceId', 'default') || 'default';
  const bookId = str(p, 'bookId');
  let state: RetrievalState = initialState({
    query, tier: tier.id, bookId, workspaceId, limit: tier.limit,
  });
  for (const pluginId of tier.plugins) {
    const res = await registry.runWaterfall(pluginId, { workspaceId }, state);
    if (res.denied) throw new AppError('APPROVAL_REJECTED', res.reason ?? '检索插件被 guard 拒绝');
    state = res.result as RetrievalState;
  }
  return toWikiPack(state);
}

export async function proposeWiki(ctx: WikiContext, payload: unknown): Promise<Record<string, unknown>> {
  const p = objectOf(payload);
  const workspaceId = str(p, 'workspaceId', 'default') || 'default';
  const params: Record<string, unknown> = {
    pageId: str(p, 'pageId'), bookId: str(p, 'bookId'), workspaceId,
    patch: p.patch && typeof p.patch === 'object' && !Array.isArray(p.patch) ? p.patch : {},
  };
  // 只传实际给出的来源字段；缺失交给 assertSourceRefs 返回 PROPOSAL_SOURCE_MISSING。
  if (p.sourceIds !== undefined) params.sourceIds = p.sourceIds;
  if (p.passageIds !== undefined) params.passageIds = p.passageIds;
  if (typeof p.risk === 'string') params.risk = p.risk;
  const res = await ctx.assembly.registry.runWaterfall('wiki-propose', { workspaceId }, params);
  if (res.denied) throw new AppError('APPROVAL_REJECTED', res.reason ?? '提案插件被 guard 拒绝');
  return res.result as Record<string, unknown>;
}

export function decideWiki(ctx: WikiContext, payload: unknown): DecideResult {
  const p = objectOf(payload);
  return decideProposal(ctx.db, ctx.assembly.config, {
    proposalId: str(p, 'proposalId'), decision: str(p, 'decision'),
    ...(typeof p.reason === 'string' ? { reason: p.reason } : {}),
  });
}

export interface WikiListView {
  snapshot: ReturnType<typeof wikiSnapshot>;
  tiers: { enabled: string[]; defaultTier: string; deny: string[] };
  tools: { id: string; form: string; executor: string }[];
  executors: string[];
}

export function listWiki(ctx: WikiContext, payload: unknown): WikiListView {
  const p = objectOf(payload);
  const { config, tiers } = ctx.assembly;
  return {
    snapshot: wikiSnapshot(ctx.db, str(p, 'workspaceId', 'default') || 'default'),
    tiers: { enabled: [...tiers.enabled], defaultTier: tiers.defaultTier, deny: [...tiers.deny] },
    tools: config.tools.map((t) => ({ id: t.id, form: t.form, executor: t.executor })),
    executors: wikiExecutorIds(),
  };
}

export interface WikiAuditView {
  readOnly: true;
  results: Record<string, unknown>[];
  pagesUnchanged: boolean;
}

/** 审计前后比对页面快照，服务层即可证明「只读不改页」，无需信任插件自述。 */
export async function auditWiki(ctx: WikiContext, payload: unknown): Promise<WikiAuditView> {
  const p = objectOf(payload);
  const workspaceId = str(p, 'workspaceId', 'default') || 'default';
  const ids = Array.isArray(p.tools)
    ? p.tools.filter((x): x is string => typeof x === 'string')
    : ['wiki-lint', 'wiki-semantic-audit'];
  const before = JSON.stringify(listPages(ctx.db));
  const results: Record<string, unknown>[] = [];
  for (const id of ids) {
    if (!ctx.assembly.registry.ids().includes(id)) {
      throw new AppError('INVALID_ARGUMENT', `审计插件未登记：${id}`);
    }
    const params: Record<string, unknown> = { workspaceId };
    if (typeof p.bookId === 'string') params.bookId = p.bookId;
    if (typeof p.pageId === 'string') params.pageId = p.pageId;
    const res = await ctx.assembly.registry.runWaterfall(id, { workspaceId }, params);
    if (res.denied) throw new AppError('APPROVAL_REJECTED', res.reason ?? '审计插件被 guard 拒绝');
    results.push(res.result as Record<string, unknown>);
  }
  return { readOnly: true, results, pagesUnchanged: JSON.stringify(listPages(ctx.db)) === before };
}
