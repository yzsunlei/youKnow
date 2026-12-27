/**
 * citation 锚点回指：任一引用按 passageId 定位到 document_chunks + source_files。
 * 引用跳转只查业务库，不解析会话日志自由文本；模型可见内容由会话日志派生（model-visible ⟺ logged）。
 */
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';

export interface ChunkRow {
  id: string; source_id: string; seq: number; text: string; anchor: string | null;
  title: string; workspace_id: string;
}

export interface Citation {
  sourceId: string;
  passageId: string;
  anchor: string;
  title: string;
  text: string;
}

export interface AnchorResolution extends Citation {
  seq: number;
  exists: boolean;
  sourceExists: boolean;
}

const CHUNK_SELECT = 'SELECT c.id, c.source_id, c.seq, c.text, c.anchor, s.title, s.workspace_id '
  + 'FROM document_chunks c JOIN source_files s ON s.id = c.source_id';

export function chunkRows(db: DbLike, passageIds: readonly string[]): ChunkRow[] {
  if (!passageIds.length) return [];
  const sql = `${CHUNK_SELECT} WHERE c.id IN (${passageIds.map(() => '?').join(', ')})`;
  return db.prepare(sql).all(...passageIds) as ChunkRow[];
}

export function rowsToCitations(rows: readonly ChunkRow[]): Citation[] {
  return rows.map((r) => ({
    sourceId: r.source_id, passageId: r.id, anchor: r.anchor ?? '',
    title: r.title, text: r.text,
  }));
}

/** 逐条回指：即便切块被删也返回 exists=false，供审计插件产出结果而不是抛异常。 */
export function resolveAnchors(db: DbLike, passageIds: readonly string[]): AnchorResolution[] {
  const rows = new Map(chunkRows(db, passageIds).map((r) => [r.id, r]));
  const sources = new Set((db.prepare('SELECT id FROM source_files').all() as { id: string }[]).map((r) => r.id));
  return passageIds.map((passageId) => {
    const row = rows.get(passageId);
    if (!row) {
      return {
        sourceId: '', passageId, anchor: '', title: '', text: '', seq: 0,
        exists: false, sourceExists: false,
      };
    }
    return {
      sourceId: row.source_id, passageId, anchor: row.anchor ?? '',
      title: row.title, text: row.text, seq: row.seq,
      exists: true, sourceExists: sources.has(row.source_id),
    };
  });
}

export interface SourceRefRules {
  requirePassageForEverySource: boolean;
}

/** 提案写入前的来源强校验：缺字段 / 悬空 id 一律 PROPOSAL_SOURCE_MISSING。 */
export function assertSourceRefs(
  db: DbLike,
  sourceIds: unknown,
  passageIds: unknown,
  rules: SourceRefRules,
): { sourceIds: string[]; passageIds: string[] } {
  const ids = (v: unknown): string[] =>
    Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x.length > 0)
      ? v as string[] : [];
  const sources = ids(sourceIds);
  const passages = ids(passageIds);
  if (!sources.length || !passages.length) {
    throw new AppError('PROPOSAL_SOURCE_MISSING', '提案缺少来源与段落引用');
  }
  const knownSources = new Set((db.prepare('SELECT id FROM source_files').all() as { id: string }[]).map((r) => r.id));
  if (sources.some((id) => !knownSources.has(id))) {
    throw new AppError('PROPOSAL_SOURCE_MISSING', '提案引用了不存在的来源');
  }
  const resolutions = resolveAnchors(db, passages);
  if (resolutions.some((r) => !r.exists || !r.sourceExists)) {
    throw new AppError('PROPOSAL_SOURCE_MISSING', '提案引用了无法回指的切块');
  }
  if (rules.requirePassageForEverySource) {
    const covered = new Set(resolutions.map((r) => r.sourceId));
    if (sources.some((id) => !covered.has(id))) {
      throw new AppError('PROPOSAL_SOURCE_MISSING', '每个来源都必须有对应切块引用');
    }
  }
  return { sourceIds: sources, passageIds: passages };
}
