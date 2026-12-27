/**
 * M1 最小 PDF 文本层解析（纯 JS + node:zlib，无第三方依赖 / 无 OCR / 无二进制）。
 *
 * 能力边界（如实披露）：
 * - 支持未加密、FlateDecode 或未压缩内容流里的 `(text) Tj` / `[...] TJ` 文本算子，按顺序推断页码。
 * - 不支持 /Encrypt、图像流编码、LZW/ASCII85/ASCIIHex、十六进制字符串与 ToUnicode CMAP 字体映射；
 *   命中即抛 `SOURCE_PARSE_UNSUPPORTED`，由导入器回滚，不写半成品记录。
 * - M5 高级能力可替换为 pdfjs-dist 之类成熟解析器；本文件只为最小闭环提供「可拿页码」的基础口径。
 */
import { inflateSync } from 'node:zlib';
import { AppError } from '../server/errors.js';

export interface PdfPage { page: number; text: string }
export interface PdfParseResult { pages: PdfPage[]; warnings: string[] }

const UNSUPPORTED_FILTERS = [
  '/LZWDecode', '/ASCII85Decode', '/ASCIIHexDecode', '/DCTDecode', '/JPXDecode',
  '/CCITTFaxDecode', '/RunLengthDecode', '/Crypt',
];

function unsupported(reason: string): AppError {
  return new AppError('SOURCE_PARSE_UNSUPPORTED', `资料无法解析：${reason}；M1 不引入 OCR`);
}

/** PDF 字符串字面量解码：转义 + 八进制；不做字体 CMAP 映射。 */
export function decodePdfLiteral(literal: string): string {
  let out = '';
  for (let i = 0; i < literal.length; i += 1) {
    const c = literal[i] as string;
    if (c !== '\\') { out += c; continue; }
    const next = literal[++i];
    if (next === undefined) break;
    if (next >= '0' && next <= '7') {
      let octal = next;
      while (octal.length < 3 && /[0-7]/.test(literal[i + 1] ?? '')) octal += literal[++i] as string;
      out += String.fromCharCode(parseInt(octal, 8));
      continue;
    }
    const map: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' };
    out += map[next] ?? next;
  }
  return out;
}

export function extractTextFromContent(content: string): string {
  const parts: string[] = [];
  for (const block of content.matchAll(/BT([\s\S]*?)ET/g)) {
    const body = block[1] ?? '';
    for (const m of body.matchAll(/\(((?:\\.|[^\\()])*)\)\s*Tj/g)) {
      parts.push(decodePdfLiteral(m[1] ?? ''));
    }
    for (const array of body.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) {
      for (const m of (array[1] ?? '').matchAll(/\(((?:\\.|[^\\()])*)\)/g)) {
        parts.push(decodePdfLiteral(m[1] ?? ''));
      }
    }
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

interface StreamHit { dict: string; data: Buffer }

function streams(raw: string): StreamHit[] {
  const hits: StreamHit[] = [];
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    const dict = raw.slice(Math.max(0, m.index - 400), m.index);
    hits.push({ dict, data: Buffer.from(raw.slice(start, end).replace(/\r?\n$/, ''), 'latin1') });
    re.lastIndex = end + 'endstream'.length;
  }
  return hits;
}

export function parsePdfText(buffer: Buffer): PdfParseResult {
  const raw = buffer.toString('latin1');
  if (!raw.startsWith('%PDF-')) throw unsupported('文件缺少 %PDF- 头');
  if (/\/Encrypt\b/.test(raw)) throw unsupported('加密 PDF');
  for (const filter of UNSUPPORTED_FILTERS) {
    if (raw.includes(filter)) throw unsupported(`PDF 流编码 ${filter} 不受支持`);
  }

  const pages: PdfPage[] = [];
  let sawTextOperator = false;
  for (const hit of streams(raw)) {
    let content: string;
    if (hit.dict.includes('/FlateDecode')) {
      try { content = inflateSync(hit.data).toString('latin1'); }
      catch { throw unsupported('FlateDecode 内容流损坏'); }
    } else {
      content = hit.data.toString('latin1');
    }
    if (/\b(Tj|TJ)\b/.test(content)) sawTextOperator = true;
    const text = extractTextFromContent(content);
    if (text) pages.push({ page: pages.length + 1, text });
  }
  if (!pages.length) {
    if (sawTextOperator && /<[0-9A-Fa-f\s]{8,}>/.test(raw)) throw unsupported('十六进制字符串 / 字体编码映射');
    throw unsupported('无文本层（扫描件或图片 PDF），M1 不引入 OCR');
  }
  for (const page of pages) {
    // 高位字节密度高说明缺 ToUnicode CMAP，M1 不猜字体编码。
    const high = [...page.text].filter((c) => c.charCodeAt(0) > 0x7e).length;
    if (page.text.length > 0 && high / page.text.length > 0.3) throw unsupported('字体编码 / ToUnicode CMAP 缺失');
  }
  return {
    pages,
    warnings: ['PDF 页码按内容流出现顺序推断（M1 简化口径，未解析 /Type /Page 对象树）'],
  };
}
