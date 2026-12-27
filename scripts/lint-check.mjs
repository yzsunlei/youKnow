/** 工程门禁：clean-room 关键字、错误码规范、环境变量前缀、前端依赖形态。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const problems = [];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const codeFiles = [
  ...walk(path.join(root, 'electron', 'src')),
  ...walk(path.join(root, 'apps', 'desktop')),
  ...walk(path.join(root, 'scripts')),
  ...walk(path.join(root, 'harness')),
  // 门禁实现本身要定义禁用词，不参与自身扫描（与 cleanRoom.ts 的排除口径一致）
].filter((p) => /\.(ts|mjs|js|vue|json|yml)$/.test(p)
  && p !== path.join(root, 'scripts', 'lint-check.mjs')
  && p !== path.join(root, 'electron', 'src', 'compliance', 'cleanRoom.ts'));

const forbidden = [
  { re: /ctx\.slots/, why: 'dsh Desktop/Web 的 React Client 插槽' },
  { re: /danger-full-access/, why: '禁用的沙箱模式' },
  { re: /\bReviva\b/, why: 'clean-room 禁止的受保护表达（登记文件与文档除外）' },
  { re: /from\s+['"]react['"]/, why: '前端须自研 Vue，不引入 React' },
  { re: /dsh-session-log-deepseek\s*[:=]\s*(?!['"]?disabled)/, why: '禁用远端会话日志上传' },
];

for (const file of codeFiles) {
  const text = fs.readFileSync(file, 'utf8');
  for (const rule of forbidden) {
    if (rule.re.test(text)) problems.push(`${path.relative(root, file)} 命中禁用模式：${rule.why}`);
  }
  if (/process\.env\.(?!YOUKNOW_|DSH_)/.test(text)) {
    problems.push(`${path.relative(root, file)} 使用了非 YOUKNOW_/DSH_ 环境变量`);
  }
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const deps = { ...pkg.dependencies, ...pkg.devDependencies };
if (deps['@deepseek-ai/dsh']) problems.push('dsh 不得作为 npm 依赖（应走 harness/ 接入层）');
if (deps.react || deps['react-dom']) problems.push('前端依赖不得包含 React');

const errorsFile = fs.readFileSync(path.join(root, 'electron', 'src', 'server', 'errors.ts'), 'utf8');
const codes = [...errorsFile.matchAll(/^\s*'([A-Z0-9_]+)',?$/gm)].map((m) => m[1]);
if (codes.length < 10) problems.push('错误码清单疑似缺失');
for (const code of codes) {
  if (!/^[A-Z][A-Z0-9_]*$/.test(code)) problems.push(`错误码命名不规范：${code}`);
}

if (problems.length) {
  for (const p of problems) console.error(`  ✗ ${p}`);
  console.error(`\nlint 未通过：${problems.length} 项`);
  process.exit(1);
}
console.log(`lint 通过：扫描 ${codeFiles.length} 个文件，${codes.length} 个错误码，无禁用模式`);
