/**
 * 基础检索与上下文包（规格 04 §4.3）：按 document_chunks 构造，携带 sourceIds / passageIds / anchor。
 * 检索能力以 `ctx.tools` 插件形式经 02 的 pluginRegistry 登记，不在外层写运行时分支；
 * 纯本地业务库查询，断网可用，不依赖会话日志自由文本。
 */
import { PluginRegistry, defineTool, type ToolContext, type ToolDefinition } from '../bridge/pluginRegistry.js';
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';

export interface Citation {
  sourceId: string;
  passageId: string;
  anchor: string;
  title: string;
  text: string;
}

export interface ContextPack {
  query: string;
  workspaceId: string;
  sourceIds: string[];
  passageIds: string[];
  anchors: string[];
  citations: Citation[];
  chunkCount: number;
  elapsedMs: number;
}

export interface RetrievalParams {
  query?: string;
  chunkIds?: string[];
  limit?: number;
  workspaceId?: string;
}

interface ChunkRow {
  id: string; source_id: string; seq: number; text: string; anchor: string | null;
  meta_json: string | null; title: string; workspace_id: string;
}

function score(text: string, query: string): number {
  if (!query) return 0;
  const lower = text.toLowerCase();
  const tokens = query.toLowerCase().split(/[\s,，。、；;：:]+/).filter((t) => t.length > 0);
  return tokens.reduce((acc, t) => acc + (lower.includes(t) ? 1 : 0), 0);
}

/** 构造上下文包；chunkIds 用于引用跳转时精确定位切块。 */
export function buildContextPack(db: DbLike, params: RetrievalParams): ContextPack {
  const started = Date.now();
  const workspaceId = params.workspaceId ?? 'default';
  const query = params.query ?? '';
  const limit = params.limit ?? 5;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new AppError('INVALID_ARGUMENT', 'limit 不合法');
  const chunkIds = params.chunkIds ?? [];
  let sql = 'SELECT c.id, c.source_id, c.seq, c.text, c.anchor, c.meta_json, s.title, s.workspace_id '
    + 'FROM document_chunks c JOIN source_files s ON s.id = c.source_id WHERE s.workspace_id = ?';
  const args: unknown[] = [workspaceId];
  if (chunkIds.length) {
    sql += ` AND c.id IN (${chunkIds.map(() => '?').join(', ')})`;
    args.push(...chunkIds);
  }
  const rows = db.prepare(sql).all(...args) as ChunkRow[];
  const ranked = rows
    .map((r) => ({ row: r, s: score(r.text, query) }))
    .sort((a, b) => b.s - a.s || a.row.seq - b.row.seq)
    .slice(0, limit)
    .map(({ row }) => row);
  const citations: Citation[] = ranked.map((r) => ({
    sourceId: r.source_id, passageId: r.id, anchor: r.anchor ?? '',
    title: r.title, text: r.text,
  }));
  return {
    query, workspaceId,
    sourceIds: [...new Set(ranked.map((r) => r.source_id))],
    passageIds: ranked.map((r) => r.id),
    anchors: ranked.map((r) => r.anchor ?? ''),
    citations,
    chunkCount: ranked.length,
    elapsedMs: Date.now() - started,
  };
}

export const SEARCH_TOOL_ID = 'search-context';

/** defineTool + JSON Schema DSL；三段 waterfall 由 pluginRegistry 执行。 */
export function createSearchTool(db: DbLike): ToolDefinition<RetrievalParams, ContextPack> {
  return defineTool<RetrievalParams, ContextPack>({
    id: SEARCH_TOOL_ID,
    schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '检索词' },
        chunkIds: { type: 'array', description: '引用跳转时精确定位切块' },
        limit: { type: 'number', description: '上下文包切块上限' },
        workspaceId: { type: 'string' },
      },
    },
    pre(ctx: ToolContext, params) {
      const merged: RetrievalParams = { ...params, workspaceId: params.workspaceId ?? ctx.workspaceId ?? 'default' };
      if (!merged.query?.trim() && !(merged.chunkIds?.length)) return null;
      return merged;
    },
    execute(_ctx, params) { return buildContextPack(db, params); },
    postExecute(_ctx, result) { return result; },
  });
}

/** 检索插件必须经审查登记；M1 只装这一个已审查工具。 */
export function createSearchPluginRegistry(db: DbLike): PluginRegistry {
  const registry = new PluginRegistry();
  registry.register(createSearchTool(db), { reviewed: true, reviewedBy: 'M1' });
  return registry;
}
