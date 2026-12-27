import fs from 'node:fs';
import path from 'node:path';
import type { ErrorCode } from '../server/errors.js';

export interface NoticeRow {
  component: string;
  version: string;
  license: string;
  usage: string;
  redistribution: string;
}

export function parseNotice(text: string): NoticeRow[] {
  return text.split(/\r?\n/)
    .filter((l) => /^\|\s*[^|\s]/.test(l) && !l.includes('组件 |') && !/^\|\s*-{3,}/.test(l))
    .map((l) => {
      const c = l.split('|').slice(1, -1).map((x) => x.trim());
      return { component: c[0] ?? '', version: c[1] ?? '', license: c[2] ?? '', usage: c[3] ?? '', redistribution: c[4] ?? '' };
    })
    .filter((r) => r.component && r.component !== '组件');
}

export interface LicenseAudit {
  ok: boolean;
  errCode: 0 | ErrorCode;
  problems: string[];
  dependencies: { name: string; version: string }[];
  noticeRows: NoticeRow[];
  binaryAssets: string[];
}

const BINARY_RE = /\.(ttf|otf|woff2?|png|ico)$|ffmpeg|manim|pandoc/i;

function walk(dir: string, base: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (['.git', 'node_modules', 'dist', 'backup'].includes(entry.name)) continue;
    if (entry.isDirectory()) walk(abs, base, out);
    else out.push(path.relative(base, abs).split(path.sep).join('/'));
  }
  return out;
}

/** 每期合并前复用：npm 依赖、Electron、二进制 / 字体 / 图标的许可与再分发义务。 */
export function auditLicenses(root: string): LicenseAudit {
  const problems: string[] = [];
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>; devDependencies: Record<string, string>; license: string;
  };
  const dependencies = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })
    .map(([name, version]) => ({ name, version }));
  const noticeFile = path.join(root, 'NOTICE');
  const noticeText = fs.existsSync(noticeFile) ? fs.readFileSync(noticeFile, 'utf8') : '';
  const noticeRows = parseNotice(noticeText);
  const licenseText = fs.existsSync(path.join(root, 'LICENSE')) ? fs.readFileSync(path.join(root, 'LICENSE'), 'utf8') : '';

  if (pkg.license !== 'MIT') problems.push('package.json 许可不是 MIT');
  if (!licenseText.includes('MIT License')) problems.push('LICENSE 不是 MIT 正文');
  for (const dep of dependencies) {
    const row = noticeRows.find((r) => r.component.toLowerCase() === dep.name.toLowerCase());
    if (!row) problems.push(`NOTICE 未登记依赖：${dep.name}`);
    else if (row.version !== dep.version) problems.push(`NOTICE 版本不一致：${dep.name} ${row.version} ≠ ${dep.version}`);
  }
  if (!noticeRows.some((r) => r.component.includes('DeepSeek Harness'))) problems.push('NOTICE 未声明 dsh 内核');
  if (!noticeText.includes('自制资源')) problems.push('NOTICE 缺少自制资源登记段');

  const binaryAssets = walk(root, root).filter((f) => BINARY_RE.test(f));
  for (const asset of binaryAssets) {
    if (!noticeText.includes(path.basename(asset))) problems.push(`新增自制资源未写入 NOTICE：${asset}`);
  }
  return {
    ok: problems.length === 0,
    errCode: problems.length ? 'BORROW_REGISTER_MISSING' : 0,
    problems,
    dependencies,
    noticeRows,
    binaryAssets,
  };
}
