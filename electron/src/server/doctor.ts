import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { createRequire } from 'node:module';
import { checkEnv, readConfig, type EnvCheckResult } from './config.js';
import { redact } from './logger.js';
import { verifyPin } from '../bridge/versionPin.js';
import type { ErrorCode } from './errors.js';

export interface DoctorDeps {
  env?: NodeJS.ProcessEnv;
  root?: string;
  nodeVersion?: string;
  pnpmVersion?: string | null;
  pnpmProbe?: () => string | null;
  nativeCheck?: () => { available: boolean; detail: string };
  exists?: (p: string) => boolean;
}

export interface DoctorCheckItem {
  name: string;
  ok: boolean;
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  errCode: 0 | ErrorCode;
  problems: string[];
  node: { current: string; required: string; ok: boolean };
  pnpm: { current: string | null; required: string; ok: boolean };
  dsh: { pinned: string; checksum: string | null; installed: string | null; ok: boolean };
  nativeModule: { name: string; available: boolean; detail: string };
  workspace: { dir: string; exists: boolean };
  env: EnvCheckResult & { telemetryDisabled: boolean };
  runtimeCombo: { consistent: boolean; problems: string[] };
  /** M6：不明确项给出可操作提示，不把假定写成结论。 */
  hints: string[];
  checks: DoctorCheckItem[];
  /** M6：dsh doctor 类环境诊断的接入状态，本地 seam，不执行真实 dsh 进程。 */
  dshDoctor: { invoked: false; source: 'local-seam'; available: boolean; note: string };
}

function compare(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map((n) => Number(n) || 0);
  const pb = b.replace(/^v/, '').split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

export function readRuntimeCombo(root: string): {
  electron: string; node: string; pnpm: string; betterSqlite3: string; dsh: string;
} {
  const raw = JSON.parse(fs.readFileSync(path.join(root, 'desktop-runtime.json'), 'utf8')) as Record<string, string>;
  return {
    electron: raw.electron ?? '', node: raw.node ?? '', pnpm: raw.pnpm ?? '',
    betterSqlite3: raw.betterSqlite3 ?? '', dsh: raw.dsh ?? '',
  };
}

/** 真实探测 pnpm 版本；未安装、执行超时或输出异常一律返回 null，不把假定写成结论。 */
const defaultPnpmRunner = (cmd: string, args: string[]): string => {
  const opts: ExecFileSyncOptionsWithStringEncoding = {
    encoding: 'utf8', timeout: 8000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
  };
  // Windows 下 pnpm 多为 .cmd/sh shim，直接 execFile 会 ENOENT/EINVAL；固定命令串经 cmd.exe 解析（无外部输入）。
  if (process.platform === 'win32') {
    return execFileSync('cmd.exe', ['/d', '/s', '/c', [cmd, ...args].join(' ')], opts);
  }
  return execFileSync(cmd, args, opts);
};

export function probePnpmVersion(
  runner: (cmd: string, args: string[]) => string = defaultPnpmRunner,
): string | null {
  try {
    const first = runner('pnpm', ['-v']).split(/\r?\n/)[0]?.trim() ?? '';
    const matched = /^v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/.exec(first);
    return matched?.[1] ?? null;
  } catch {
    return null;
  }
}

/** 读 harness/VERSION：`version=0.2.2-rc.5` + `sha256=...`（全项目唯一来源，由模块 02 产出）。 */
export function readHarnessVersion(root: string): { version: string | null; checksum: string | null } {
  const file = path.join(root, 'harness', 'VERSION');
  if (!fs.existsSync(file)) return { version: null, checksum: null };
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const get = (key: string): string | null => lines.find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1) ?? null;
  return { version: get('version'), checksum: get('sha256') };
}

export function runDoctor(deps: DoctorDeps = {}): DoctorReport {
  const env = deps.env ?? process.env;
  const root = deps.root ?? process.cwd();
  const exists = deps.exists ?? ((p: string) => fs.existsSync(p));
  const combo = readRuntimeCombo(root);
  const harness = readHarnessVersion(root);
  const config = readConfig(env, root);
  const envCheck = checkEnv(env);
  const nodeVersion = deps.nodeVersion ?? process.version.replace(/^v/, '');
  const pnpmVersion = deps.pnpmVersion === undefined
    ? (deps.pnpmProbe ?? probePnpmVersion)()
    : deps.pnpmVersion;
  const dshInstalled = harness.version;
  const dshPinned = combo.dsh || '0.2.2-rc.5';

  const nativeModule = deps.nativeCheck?.() ?? (() => {
    try {
      const require = createRequire(import.meta.url);
      const Driver = require('better-sqlite3') as new (file: string) => { close(): void };
      const probe = new Driver(':memory:');
      probe.close();
      return { available: true, detail: 'better-sqlite3 已加载（内存库探测通过）' };
    } catch (error) {
      return { available: false, detail: redact(error instanceof Error ? error.message : String(error)).slice(0, 200) };
    }
  })();
  const problems: string[] = [];
  const comboProblems: string[] = [];

  const nodeOk = compare(nodeVersion, combo.node.replace(/^>=/, '')) >= 0;
  if (!nodeOk) problems.push(`Node ${nodeVersion} 不满足要求 ${combo.node}`);
  const pnpmOk = pnpmVersion === combo.pnpm;
  if (!pnpmOk) problems.push(`pnpm ${pnpmVersion ?? '未安装'} 不满足要求 ${combo.pnpm}`);
  if (harness.version && harness.version !== dshPinned) comboProblems.push('harness/VERSION 与 desktop-runtime.json 的 dsh 版本不一致');
  if (!harness.checksum) comboProblems.push('harness/VERSION 缺少 sha256 校验和');
  const pinCheck = verifyPin(root);
  for (const problem of pinCheck.problems) {
    if (!comboProblems.includes(problem)) comboProblems.push(problem);
  }
  if (!envCheck.ok) problems.push(`环境变量前缀违规：${envCheck.violations.join(', ')}`);
  if (env.DSH_TELEMETRY_DISABLED !== '1') problems.push('DSH_TELEMETRY_DISABLED 未设为 1');
  if (!nativeModule.available) problems.push(`原生模块不可用：${nativeModule.detail}`);

  const dshOk = dshInstalled === dshPinned && Boolean(harness.checksum) && comboProblems.length === 0;
  const errCode: 0 | ErrorCode = dshOk ? 0 : 'DSH_VERSION_MISMATCH';

  const workspaceExists = exists(config.workspaceDir);
  const hints: string[] = [];
  if (!nodeOk) hints.push('启用独立工具链：source /c/Users/Administrator/.youknow/toolchain/env.sh（Node ≥ 24.9）');
  if (!pnpmOk) hints.push(`用 npm CLI 安装 pnpm@${combo.pnpm} 到独立 pnpm-home，勿用 corepack 代理隧道`);
  if (!harness.checksum) hints.push('补齐 harness/VERSION 的 sha256 校验和后再启动内核');
  if (!dshOk) hints.push('核对 harness/VERSION 与 desktop-runtime.json 的 dsh 版本，不匹配返回 DSH_VERSION_MISMATCH');
  if (!nativeModule.available) hints.push('安装与 Node 24 ABI 137 匹配的 better-sqlite3 prebuilt 后重跑 doctor');
  if (env.DSH_TELEMETRY_DISABLED !== '1') hints.push('导出 DSH_TELEMETRY_DISABLED=1 关闭远端会话日志上传');
  if (!envCheck.ok) hints.push(`清理非 YOUKNOW_ 前缀的业务配置变量：${envCheck.violations.join(', ')}`);
  if (!workspaceExists) hints.push('检查 YOUKNOW_WORKSPACE 指向的工作区目录是否存在且可写');
  if (!hints.length) hints.push('环境项均明确，无需处理；升级 dsh 时按升级五步门禁执行');

  const checks: DoctorCheckItem[] = [
    { name: 'node', ok: nodeOk, detail: `${nodeVersion} / ${combo.node}` },
    { name: 'pnpm', ok: pnpmOk, detail: `${pnpmVersion ?? '未安装'} / ${combo.pnpm}` },
    { name: 'dsh', ok: dshOk, detail: `${harness.version ?? '未安装'} / ${dshPinned}，校验和 ${harness.checksum ? '已登记' : '缺失'}` },
    { name: 'nativeModule', ok: nativeModule.available, detail: nativeModule.detail },
    { name: 'workspace', ok: workspaceExists, detail: config.workspaceDir },
    { name: 'env', ok: envCheck.ok, detail: envCheck.violations.join(', ') || '前缀合规' },
    { name: 'telemetry', ok: env.DSH_TELEMETRY_DISABLED === '1', detail: 'DSH_TELEMETRY_DISABLED' },
    { name: 'runtimeCombo', ok: comboProblems.length === 0, detail: comboProblems.join('; ') || '组合一致' },
  ];

  return {
    ok: problems.length === 0 && errCode === 0,
    errCode,
    problems: [...problems, ...comboProblems],
    node: { current: nodeVersion, required: combo.node, ok: nodeOk },
    pnpm: { current: pnpmVersion, required: combo.pnpm, ok: pnpmOk },
    dsh: { pinned: dshPinned, checksum: harness.checksum, installed: dshInstalled, ok: dshOk },
    nativeModule: { name: 'better-sqlite3', ...nativeModule },
    workspace: { dir: config.workspaceDir, exists: workspaceExists },
    env: { ...envCheck, telemetryDisabled: env.DSH_TELEMETRY_DISABLED === '1' },
    runtimeCombo: { consistent: comboProblems.length === 0, problems: comboProblems },
    hints,
    checks,
    dshDoctor: {
      invoked: false, source: 'local-seam', available: false,
      note: '未执行真实 dsh doctor 进程；内核为开发者预览版，接真实进程须先完成升级五步门禁与安装包回归',
    },
  };
}
