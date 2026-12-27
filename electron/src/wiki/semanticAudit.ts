/**
 * 语义审计：只读工具插件，本地确定性核对「页面结论是否能在来源切块找到文本依据」。
 * M3 不调用模型、不做向量检索；审计结果不直接改写 kb_pages，修复须走新的提案。
 */
import type { DbLike } from '../db/connection.js';
import { listPages } from './bookService.js';
import { chunkRows } from './citation.js';

export interface AuditFinding { pageId: string; passageId: string; code: string; detail: string }
export interface SemanticAuditResult {
  toolId: 'wiki-semantic-audit';
  readOnly: true;
  scanned: number;
  checked: number;
  findings: AuditFinding[];
  ok: boolean;
  steps: string[];
}

function parseIds(text: string): string[] {
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}

/** 把切块文本切成可核查片段；长度过短的片段不参与判定，避免常见虚词误判为「有依据」。 */
function checkableFragments(text: string): string[] {
  return text.split(/[。；;，,！？!?\n]+/).map((s) => s.replace(/\s+/g, ''))
    .filter((s) => s.length >= 8).slice(0, 6);
}

export function runSemanticAudit(db: DbLike, params: { bookId?: string; pageId?: string } = {}): SemanticAuditResult {
  const pages = listPages(db, params.bookId).filter((p) => !params.pageId || p.id === params.pageId);
  const findings: AuditFinding[] = [];
  let checked = 0;
  const bodyCache = new Map<string, string>(pages.map((p) => [p.id, p.body.replace(/\s+/g, '')]));
  for (const page of pages) {
    const passageIds = parseIds(page.passage_ids_json);
    const rows = chunkRows(db, passageIds);
    if (rows.length !== passageIds.length) {
      findings.push({ pageId: page.id, passageId: '', code: 'broken-anchor', detail: '页面引用了失效切块' });
    }
    const body = bodyCache.get(page.id) ?? '';
    for (const id of passageIds) {
      const row = rows.find((r) => r.id === id);
      checked += 1;
      if (!row) continue;
      const fragments = checkableFragments(row.text);
      if (fragments.length && !fragments.some((f) => body.includes(f))) {
        findings.push({ pageId: page.id, passageId: id, code: 'unsupported-claim', detail: '页面正文找不到该切块的可核查依据片段' });
      }
    }
  }
  return {
    toolId: 'wiki-semantic-audit', readOnly: true, scanned: pages.length,
    checked, findings, ok: findings.length === 0, steps: ['audit-read', 'audit-report'],
  };
}
