/** Wiki 页面 Lint：只读工具插件，产出问题清单，绝不改写 kb_pages；修复须走新提案。 */
import type { DbLike } from '../db/connection.js';
import { listPages } from './bookService.js';
import { resolveAnchors } from './citation.js';

export interface AuditProblem { pageId: string; code: string; detail: string }
export interface LintResult {
  toolId: 'wiki-lint';
  readOnly: true;
  scanned: number;
  problems: AuditProblem[];
  ok: boolean;
  steps: string[];
}

function parseIds(text: string): string[] {
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}

export function runPageLint(db: DbLike, params: { bookId?: string; pageId?: string } = {}): LintResult {
  const pages = listPages(db, params.bookId).filter((p) => !params.pageId || p.id === params.pageId);
  const problems: AuditProblem[] = [];
  for (const page of pages) {
    const sourceIds = parseIds(page.source_ids_json);
    const passageIds = parseIds(page.passage_ids_json);
    if (!sourceIds.length || !passageIds.length) {
      problems.push({ pageId: page.id, code: 'missing-sources', detail: '页面缺少来源或段落引用' });
    }
    if (!page.body.trim()) problems.push({ pageId: page.id, code: 'empty-body', detail: '页面正文为空' });
    if (passageIds.length) {
      const anchors = resolveAnchors(db, passageIds);
      if (anchors.some((a) => !a.exists || !a.sourceExists)) {
        problems.push({ pageId: page.id, code: 'broken-passage', detail: '存在无法回指的段落锚点' });
      }
      const covered = new Set(anchors.filter((a) => a.exists).map((a) => a.sourceId));
      if (sourceIds.some((id) => !covered.has(id))) {
        problems.push({ pageId: page.id, code: 'source-mismatch', detail: '来源与段落锚点不一致' });
      }
    }
  }
  return {
    toolId: 'wiki-lint', readOnly: true, scanned: pages.length,
    problems, ok: problems.length === 0, steps: ['lint-read', 'lint-report'],
  };
}
