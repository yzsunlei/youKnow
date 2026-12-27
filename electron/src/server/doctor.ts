import fs from 'node:fs';
import path from 'node:path';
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
  nativeCheck?: () => { available: boolean; detail: string };
  exists?: (p: string) => boolean;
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
  const pnpmVersion = deps.pnpmVersion === undefined ? null : deps.pnpmVersion;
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

  return {
    ok: problems.length === 0 && errCode === 0,
    errCode,
    problems: [...problems, ...comboProblems],
    node: { current: nodeVersion, required: combo.node, ok: nodeOk },
    pnpm: { current: pnpmVersion, required: combo.pnpm, ok: pnpmOk },
    dsh: { pinned: dshPinned, checksum: harness.checksum, installed: dshInstalled, ok: dshOk },
    nativeModule: { name: 'better-sqlite3', ...nativeModule },
    workspace: { dir: config.workspaceDir, exists: exists(config.workspaceDir) },
    env: { ...envCheck, telemetryDisabled: env.DSH_TELEMETRY_DISABLED === '1' },
    runtimeCombo: { consistent: comboProblems.length === 0, problems: comboProblems },
  };
}
