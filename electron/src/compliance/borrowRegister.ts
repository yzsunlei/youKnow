import fs from 'node:fs';
import path from 'node:path';
import type { ErrorCode } from '../server/errors.js';

export interface BorrowEntry {
  id: string;
  point: string;
  source: string;
  location: string;
  landing: string;
  copied: string;
}

export interface RegisterCheck {
  ok: boolean;
  errCode: 0 | ErrorCode;
  coverage: number;
  entries: BorrowEntry[];
  problems: string[];
}

/** 解析 pyEdu 格式的登记表：编号 / 借鉴点 / 来源项目 / 来源位置 / 本仓库落点 / 是否复制代码。 */
export function parseRegister(text: string): BorrowEntry[] {
  return text.split(/\r?\n/)
    .filter((line) => /^\|\s*D\d{2,}\s*\|/.test(line))
    .map((line) => {
      const cells = line.split('|').slice(1, -1).map((c) => c.trim());
      return {
        id: cells[0] ?? '', point: cells[1] ?? '', source: cells[2] ?? '',
        location: cells[3] ?? '', landing: cells[4] ?? '', copied: cells[5] ?? '',
      };
    });
}

/** 覆盖率 100%、0 项「是」、LICENSE/NOTICE 齐备；不通过阻断合并。 */
export function checkBorrowRegister(root: string): RegisterCheck {
  const file = path.join(root, 'LICENSES', 'borrowed-designs.md');
  const problems: string[] = [];
  if (!fs.existsSync(file)) {
    return { ok: false, errCode: 'BORROW_REGISTER_MISSING', coverage: 0, entries: [], problems: ['缺少 LICENSES/borrowed-designs.md'] };
  }
  const entries = parseRegister(fs.readFileSync(file, 'utf8'));
  if (entries.length < 5) problems.push(`M0 起号应至少 5 条，实际 ${entries.length} 条`);
  entries.forEach((entry, i) => {
    if (entry.id !== `D${String(i + 1).padStart(2, '0')}`) problems.push(`编号不连续：${entry.id}`);
    if (entry.copied !== '否') problems.push(`「是否复制代码」必须为「否」：${entry.id} 为 ${entry.copied}`);
    if (!entry.landing) problems.push(`${entry.id} 缺少本仓库落点`);
    if (!entry.landing.includes('（概念层')) {
      const paths = [...entry.landing.matchAll(/`([^`]+)`/g)].map((m) => m[1] as string)
        // 只校验真正的仓库相对路径，忽略 `agent:chunk` 这类契约名
        .filter((p) => p.includes('/') && !p.includes(' '));
      for (const p of paths) {
        if (!fs.existsSync(path.join(root, p))) problems.push(`${entry.id} 落点不存在：${p}`);
      }
    }
  });
  if (!fs.existsSync(path.join(root, 'LICENSE'))) problems.push('缺少 LICENSE');
  if (!fs.existsSync(path.join(root, 'NOTICE'))) problems.push('缺少 NOTICE');
  const covered = entries.filter((e) => !problems.some((p) => p.startsWith(`${e.id} `)));
  const coverage = entries.length ? covered.length / entries.length : 0;
  if (coverage < 1) problems.push(`借鉴登记覆盖率 ${(coverage * 100).toFixed(0)}%，不足 100%`);
  return {
    ok: problems.length === 0,
    errCode: problems.length ? 'BORROW_REGISTER_MISSING' : 0,
    coverage,
    entries,
    problems,
  };
}
