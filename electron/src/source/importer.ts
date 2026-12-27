/**
 * 资料导入（规格 04 §4.1）：md / txt 原生解析、pdf 纯 JS 文本层、内容哈希去重、切块入库。
 * 资料与切块是业务事实，只落 better-sqlite3；不写会话日志正文。
 * 解析失败 / 重复导入都在事务外判定，失败不产生半成品记录。
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { withTransaction, type DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import { parsePdfText } from './pdfText.js';

export const SOURCE_KINDS = ['md', 'txt', 'pdf'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

const CHUNK_SIZE = 600;

export interface ImportInput {
  workspaceId: string;
  path: string;
  /** 自测可注入内容，避免依赖真实文件。 */
  content?: Buffer | string;
  licenseNote?: string;
  title?: string;
}

export interface ImportResult {
  sourceId: string;
  warnings: string[];
  duplicate: boolean;
  chunkCount: number;
}

export interface ImporterOptions {
  now?: () => number;
}

interface ChunkDraft { seq: number; text: string; anchor: string; meta: Record<string, unknown> }

function kindOf(filePath: string): SourceKind {
  const ext = path.extname(filePath).toLowerCase().replace('.', '');
  if (!(SOURCE_KINDS as readonly string[]).includes(ext)) {
    throw new AppError('INVALID_ARGUMENT', `不支持的资料类型：${ext || '未知'}`);
  }
  return ext as SourceKind;
}

function splitText(text: string): string[] {
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const out: string[] = [];
  for (const p of paragraphs) {
    for (let i = 0; i < p.length; i += CHUNK_SIZE) out.push(p.slice(i, i + CHUNK_SIZE));
  }
  return out;
}

/** 类型识别 → 解析 → 切块草稿；任何不支持输入抛明确错误码，不触碰业务库。 */
export function parseSource(kind: SourceKind, content: Buffer): { chunks: ChunkDraft[]; warnings: string[] } {
  const warnings: string[] = [];
  const chunks: ChunkDraft[] = [];
  if (kind === 'pdf') {
    const pdf = parsePdfText(content);
    warnings.push(...pdf.warnings);
    for (const page of pdf.pages) {
      for (const [i, text] of splitText(page.text).entries()) {
        chunks.push({
          seq: chunks.length + 1, text, anchor: `#page${page.page}#p${i + 1}`,
          meta: { page: page.page, chars: text.length },
        });
      }
    }
    return { chunks, warnings };
  }
  // md / txt：按 UTF-8 解码；不支持编码给出明确边界而非乱码入库。
  const text = content.toString('utf8');
  if (text.includes('\uFFFD')) throw new AppError('SOURCE_PARSE_UNSUPPORTED', '资料无法解析：文本编码非 UTF-8；M1 不猜编码');
  for (const [i, part] of splitText(text).entries()) {
    chunks.push({ seq: chunks.length + 1, text: part, anchor: `#p${i + 1}`, meta: { chars: part.length, kind } });
  }
  if (!chunks.length) throw new AppError('SOURCE_PARSE_UNSUPPORTED', '资料无法解析：空文档或无可用文本');
  return { chunks, warnings };
}

function ensureWorkspace(db: DbLike, workspaceId: string, now: number): void {
  db.prepare('INSERT OR IGNORE INTO workspaces (id, name, root_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(workspaceId, workspaceId, '', now, now);
}

export function importSource(db: DbLike, input: ImportInput, options: ImporterOptions = {}): ImportResult {
  if (!input.workspaceId || !input.path) throw new AppError('INVALID_ARGUMENT', 'workspaceId / path 不能为空');
  const kind = kindOf(input.path);
  const content = input.content === undefined ? fs.readFileSync(input.path)
    : typeof input.content === 'string' ? Buffer.from(input.content, 'utf8') : input.content;
  const hash = createHash('sha256').update(content).digest('hex');

  const existing = db.prepare('SELECT id FROM source_files WHERE workspace_id = ? AND content_hash = ?')
    .get(input.workspaceId, hash) as { id: string } | undefined;
  if (existing) {
    return { sourceId: existing.id, duplicate: true, chunkCount: 0, warnings: ['内容哈希已存在，已去重并返回既有 sourceId'] };
  }

  const { chunks, warnings } = parseSource(kind, content);
  const now = options.now?.() ?? Date.now();
  // 唯一索引按 (workspace_id, content_hash)，同内容可在不同工作区各存一份；id 需带工作区派生标签避免主键冲突。
  const workspaceTag = createHash('sha256').update(input.workspaceId).digest('hex').slice(0, 6);
  const sourceId = `src-${workspaceTag}-${hash.slice(0, 12)}`;
  const title = input.title ?? path.basename(input.path);

  // 单事务写来源与切块；失败自动回滚，不留半成品。
  withTransaction(db, () => {
    ensureWorkspace(db, input.workspaceId, now);
    db.prepare('INSERT INTO source_files (id, workspace_id, kind, title, path, content_hash, license_note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(sourceId, input.workspaceId, kind, title, input.path, hash, input.licenseNote ?? null, now);
    for (const chunk of chunks) {
      db.prepare('INSERT INTO document_chunks (id, source_id, seq, text, anchor, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(`chk-${sourceId}-${chunk.seq}`, sourceId, chunk.seq, chunk.text, chunk.anchor,
          JSON.stringify(chunk.meta), now);
    }
  });
  return { sourceId, duplicate: false, chunkCount: chunks.length, warnings };
}

export function listSources(db: DbLike, workspaceId: string): Record<string, unknown>[] {
  return db.prepare('SELECT id, workspace_id, kind, title, path, content_hash, license_note, created_at FROM source_files WHERE workspace_id = ? ORDER BY created_at')
    .all(workspaceId) as Record<string, unknown>[];
}

/** 显式删切块再删来源（生产 foreign_keys=ON 下亦级联）；笔记不受影响。 */
export function removeSource(db: DbLike, sourceId: string): void {
  withTransaction(db, () => {
    db.prepare('DELETE FROM document_chunks WHERE source_id = ?').run(sourceId);
    db.prepare('DELETE FROM source_files WHERE id = ?').run(sourceId);
  });
}
