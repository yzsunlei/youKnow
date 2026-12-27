/**
 * 上下文包：与 04 的 ContextPack 字段兼容（sourceIds / passageIds / anchors / citations），
 * 便于 03 的 contextPackProvider seam 与「引用回指到日志事件」的验证复用同一结构。
 */
import type { Citation, ChunkRow } from './citation.js';

export interface RetrievalState {
  [key: string]: unknown;
  query: string;
  tier: string;
  bookId: string;
  workspaceId: string;
  limit: number;
  rows: ChunkRow[];
  citations: Citation[];
  citationsResolved: boolean;
  steps: string[];
  startedAt: number;
}

export interface WikiPack {
  query: string;
  tier: string;
  bookId: string;
  workspaceId: string;
  sourceIds: string[];
  passageIds: string[];
  anchors: string[];
  citations: Citation[];
  chunkCount: number;
  steps: string[];
  elapsedMs: number;
}

export function initialState(params: {
  query: string; tier: string; bookId: string; workspaceId: string; limit: number;
}): RetrievalState {
  return {
    query: params.query, tier: params.tier, bookId: params.bookId,
    workspaceId: params.workspaceId, limit: params.limit,
    rows: [], citations: [], citationsResolved: false, steps: [], startedAt: Date.now(),
  };
}

export function toWikiPack(state: RetrievalState): WikiPack {
  return {
    query: state.query, tier: state.tier, bookId: state.bookId, workspaceId: state.workspaceId,
    sourceIds: [...new Set(state.rows.map((r) => r.source_id))],
    passageIds: state.rows.map((r) => r.id),
    anchors: state.rows.map((r) => r.anchor ?? ''),
    citations: state.citations,
    chunkCount: state.rows.length,
    steps: [...state.steps],
    elapsedMs: Date.now() - state.startedAt,
  };
}
