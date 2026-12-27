import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { importSource, listSources, parseSource, removeSource } from '../electron/src/source/importer.js';
import { decodePdfLiteral, extractTextFromContent, parsePdfText } from '../electron/src/source/pdfText.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function db() {
  const d = createSqliteDriver();
  runMigrations({ db: d, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  return d;
}

/** 最小未加密 PDF：一个未压缩内容流，带 (text) Tj 文本算子。 */
function pdf(text: string): Buffer {
  const content = `BT (${text}) Tj ET`;
  return Buffer.from(`%PDF-1.4\n1 0 obj<</Length ${content.length}>>\nstream\n${content}\nendstream\nendobj\n%%EOF`, 'latin1');
}

describe('资料导入（业务事实源）', () => {
  it('md / txt 原生解析，写 source_files 与 document_chunks（seq / anchor / meta_json）', () => {
    const d = db();
    const r = importSource(d, {
      workspaceId: 'ws-1', path: 'D:/notes/event.md', title: '事件溯源笔记',
      content: '# 事件溯源\n\nSessionEvent 只追加，日志即真源。\n\n压缩只做遮蔽，不删原始历史。',
      licenseNote: '自撰，MIT',
    });
    expect(r.chunkCount).toBe(3);
    expect(r.duplicate).toBe(false);
    const row = d.prepare('SELECT * FROM source_files WHERE id = ?').get(r.sourceId) as Record<string, unknown>;
    expect(row).toMatchObject({ kind: 'md', title: '事件溯源笔记', license_note: '自撰，MIT' });
    expect(String(row.content_hash)).toMatch(/^[a-f0-9]{64}$/);
    const chunks = d.prepare('SELECT * FROM document_chunks WHERE source_id = ? ORDER BY seq').all(r.sourceId) as Record<string, unknown>[];
    expect(chunks.map((c) => c.seq)).toEqual([1, 2, 3]);
    expect(chunks[0]?.anchor).toBe('#p1');
    expect(JSON.parse(String(chunks[0]?.meta_json))).toMatchObject({ chars: expect.any(Number) });
    expect(listSources(d, 'ws-1')).toHaveLength(1);
    d.close();
  });

  it('内容哈希去重：重复导入返回既有 sourceId，无重复切块', () => {
    const d = db();
    const content = '同一份资料内容';
    const a = importSource(d, { workspaceId: 'ws-1', path: 'a.txt', content });
    const b = importSource(d, { workspaceId: 'ws-1', path: 'b.txt', content });
    expect(b.sourceId).toBe(a.sourceId);
    expect(b.duplicate).toBe(true);
    expect(b.chunkCount).toBe(0);
    expect(b.warnings.join(' ')).toContain('已去重');
    expect((d.prepare('SELECT COUNT(*) AS n FROM source_files').get() as { n: number }).n).toBe(1);
    expect((d.prepare('SELECT COUNT(*) AS n FROM document_chunks').get() as { n: number }).n).toBe(a.chunkCount);
    // 不同工作区各自一份
    const c = importSource(d, { workspaceId: 'ws-2', path: 'c.txt', content });
    expect(c.duplicate).toBe(false);
    d.close();
  });

  it('pdf 纯 JS 文本层解析可拿页码；anchor 带 #page', () => {
    const pages = parsePdfText(pdf('Page one text'));
    expect(pages.pages).toHaveLength(1);
    expect(pages.pages[0]).toMatchObject({ page: 1, text: 'Page one text' });
    expect(pages.warnings.join(' ')).toContain('页码按内容流出现顺序推断');
    expect(extractTextFromContent('BT (A) Tj [(B) (C)] TJ ET')).toBe('A B C');
    expect(decodePdfLiteral('a\\nb\\(c\\)')).toBe('a\nb(c)');
    const d = db();
    const r = importSource(d, { workspaceId: 'ws-1', path: 'doc.pdf', content: pdf('Hello PDF text layer') });
    const chunk = d.prepare('SELECT * FROM document_chunks WHERE source_id = ?').get(r.sourceId) as Record<string, unknown>;
    expect(chunk?.anchor).toContain('#page1');
    expect(JSON.parse(String(chunk?.meta_json))).toMatchObject({ page: 1 });
    expect(parseSource('txt', Buffer.from('x'))).toMatchObject({ chunks: [{ seq: 1, text: 'x' }] });
    d.close();
  });

  it('扫描件 / 加密 PDF / 不支持编码返回 SOURCE_PARSE_UNSUPPORTED 且不产生半成品', () => {
    const d = db();
    const cases: [string, Buffer][] = [
      ['scan.pdf', Buffer.from('%PDF-1.4\nstream\nBT ET\nendstream\n%%EOF', 'latin1')],
      ['enc.pdf', Buffer.from('%PDF-1.4\n/Encrypt 5 0 R\nstream\nBT (x) Tj ET\nendstream\n%%EOF', 'latin1')],
      ['lzw.pdf', Buffer.from('%PDF-1.4\n/LZWDecode\nstream\nBT (x) Tj ET\nendstream\n%%EOF', 'latin1')],
      ['bad.txt', Buffer.from([0xff, 0xfe, 0xfd])],
      ['empty.txt', Buffer.from('  \n\n  ', 'utf8')],
    ];
    for (const [file, content] of cases) {
      expect(() => importSource(d, { workspaceId: 'ws-1', path: file, content }))
        .toThrow(/SOURCE_PARSE_UNSUPPORTED|资料无法解析/);
    }
    expect((d.prepare('SELECT COUNT(*) AS n FROM source_files').get() as { n: number }).n).toBe(0);
    expect((d.prepare('SELECT COUNT(*) AS n FROM document_chunks').get() as { n: number }).n).toBe(0);
    expect(() => importSource(d, { workspaceId: 'ws-1', path: 'x.docx', content: 'x' })).toThrow(/不支持的资料类型/);
    d.close();
  });

  it('source:remove 级联删切块，笔记与其它来源不受影响', () => {
    const d = db();
    const a = importSource(d, { workspaceId: 'ws-1', path: 'a.md', content: 'A 内容' });
    const b = importSource(d, { workspaceId: 'ws-1', path: 'b.md', content: 'B 内容' });
    removeSource(d, a.sourceId);
    expect((d.prepare('SELECT COUNT(*) AS n FROM document_chunks WHERE source_id = ?').get(a.sourceId) as { n: number }).n).toBe(0);
    expect(listSources(d, 'ws-1').map((r) => r.id)).toEqual([b.sourceId]);
    d.close();
  });
});
