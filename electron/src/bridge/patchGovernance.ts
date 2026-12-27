import fs from 'node:fs';
import path from 'node:path';
import type { ErrorCode } from '../server/errors.js';

/** 配置层叠加顺序（有序 bundles → profile 自身 patch → $DSH_HOME 级 patch → --patch）。 */
export const CONFIG_LAYERS = ['bundles', 'profile-patch', 'home-patch', '--patch'] as const;

export function applyPatch<T extends Record<string, unknown>>(base: T, patch: Record<string, unknown>): T {
  // 整块覆盖而非深合并：patch 里出现的 key 直接替换整块
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) result[key] = value;
  return result as T;
}

export interface ConfigDump {
  layers: readonly string[];
  patchFile: string;
  keys: string[];
  documented: boolean;
}

export function dumpConfig(root: string): ConfigDump {
  const patchFile = path.join(root, 'harness', 'profiles', 'cordis.patch.yml');
  const keys = fs.existsSync(patchFile)
    ? fs.readFileSync(patchFile, 'utf8').split(/\r?\n/)
      .filter((l) => /^[a-zA-Z]/.test(l) && l.includes(':'))
      .map((l) => l.split(':')[0] as string)
    : [];
  return {
    layers: CONFIG_LAYERS,
    patchFile: path.relative(root, patchFile),
    keys,
    documented: fs.existsSync(path.join(root, 'docs', 'patch-coverage.md')),
  };
}

export function checkPatchScope(root: string): { ok: boolean; errCode: 0 | ErrorCode; problems: string[] } {
  const problems: string[] = [];
  const doc = path.join(root, 'docs', 'patch-coverage.md');
  if (!fs.existsSync(doc)) {
    return { ok: false, errCode: 'PATCH_SCOPE_UNDOCUMENTED', problems: ['缺少 docs/patch-coverage.md 覆盖范围文档'] };
  }
  const text = fs.readFileSync(doc, 'utf8');
  if (!text.includes('cordis.patch.yml')) problems.push('覆盖范围文档未登记 cordis.patch.yml');
  for (const layer of CONFIG_LAYERS) {
    if (!text.includes(layer)) problems.push(`覆盖范围文档未写明配置层：${layer}`);
  }
  return {
    ok: problems.length === 0,
    errCode: problems.length ? 'PATCH_SCOPE_UNDOCUMENTED' : 0,
    problems,
  };
}
