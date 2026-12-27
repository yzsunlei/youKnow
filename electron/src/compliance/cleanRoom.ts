import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { ErrorCode } from '../server/errors.js';

/** 命中即拒绝并给出具体文件清单；「否」改「是」须有书面授权凭证。 */
export const FORBIDDEN_PATTERNS = [
  { re: /reviva/i, why: 'Reviva 品牌 / 商标 / 源码' },
  { re: /officecli/i, why: 'officecli 二进制' },
  { re: /(^|\/)docs\/images\//i, why: '内置图标 docs/images' },
  { re: /\.(pptx?|potx)$/i, why: 'PPT 模板与动画素材' },
  { re: /python(\d+)?\.exe$|python-embedded|内置\s*Python/i, why: '内置 Python 发行包' },
  { re: /(^|\/)PROMPT(\.|$)/i, why: '内置 PROMPT / config' },
  { re: /(^|\/)vendored\//i, why: 'vendored 目录' },
] as const;

/** 登记 / 文档 / 门禁自身允许提及来源项目名，不参与资产扫描。 */
const EXCLUDED_PREFIXES = [
  'LICENSES/', 'NOTICE', 'README.md', 'docs/', 'scripts/lint-check.mjs',
  'electron/src/compliance/cleanRoom.ts', 'tests/',
];

export interface CleanRoomHit { file: string; why: string }
export interface CleanRoomResult {
  ok: boolean;
  errCode: 0 | ErrorCode;
  scanned: number;
  hits: CleanRoomHit[];
}

function trackedFiles(root: string): string[] | null {
  try {
    return execFileSync('git', ['ls-files'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).split(/\r?\n/).filter(Boolean);
  } catch {
    return null;
  }
}

function walk(dir: string, base: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = path.relative(base, abs).split(path.sep).join('/');
    if (['.git', 'node_modules', 'dist', 'backup'].includes(entry.name)) continue;
    if (entry.isDirectory()) walk(abs, base, out);
    else out.push(rel);
  }
  return out;
}

export function scanCleanRoom(root: string, files?: string[]): CleanRoomResult {
  const list = files ?? trackedFiles(root) ?? walk(root, root);
  const hits: CleanRoomHit[] = [];
  for (const file of list) {
    if (EXCLUDED_PREFIXES.some((p) => file === p || file.startsWith(p))) continue;
    for (const pattern of FORBIDDEN_PATTERNS) {
      if (pattern.re.test(file)) hits.push({ file, why: pattern.why });
    }
  }
  return {
    ok: hits.length === 0,
    errCode: hits.length ? 'BORROW_REGISTER_MISSING' : 0,
    scanned: list.length,
    hits,
  };
}
