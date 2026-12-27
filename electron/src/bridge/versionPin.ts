import fs from 'node:fs';
import path from 'node:path';
import type { ErrorCode } from '../server/errors.js';

/** 钉版本与校验和：不跟随 latest / next，全项目唯一来源为 harness/VERSION。 */
export const PINNED_DSH_VERSION = '0.2.2-rc.5';
export const PINNED_SHA256 = '67da5a3c458f46cd278e0eec6ad0e3a44e99fd13087c6f11a1b362268900a52c';
export const PINNED_SHA1 = 'b540ae0577939a34c43fdc6bf44f034b2de040e5';

export interface PinInfo {
  version: string | null;
  sha256: string | null;
  sha1: string | null;
  integrity: string | null;
  tarball: string | null;
}

export interface PinCheck {
  ok: boolean;
  errCode: 0 | Extract<ErrorCode, 'DSH_VERSION_MISMATCH'>;
  problems: string[];
}

export function readPin(root: string): PinInfo {
  const file = path.join(root, 'harness', 'VERSION');
  if (!fs.existsSync(file)) return { version: null, sha256: null, sha1: null, integrity: null, tarball: null };
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const get = (key: string): string | null => lines.find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1) ?? null;
  return { version: get('version'), sha256: get('sha256'), sha1: get('sha1'), integrity: get('integrity'), tarball: get('tarball') };
}

/** 启动校验：版本 / 校验和 / desktop-runtime.json 组合不一致则拒绝启动内核。 */
export function verifyPin(root: string, actual?: { version?: string; sha256?: string }): PinCheck {
  const pin = readPin(root);
  const problems: string[] = [];
  if (pin.version !== PINNED_DSH_VERSION) problems.push(`钉版本漂移：${pin.version ?? '缺失'} ≠ ${PINNED_DSH_VERSION}`);
  if (pin.sha256 !== PINNED_SHA256) problems.push('sha256 校验和与钉值不一致');
  if (pin.sha1 !== PINNED_SHA1) problems.push('sha1 与 npm dist.shasum 不一致');
  if (!pin.integrity?.startsWith('sha512-')) problems.push('缺少 npm integrity');
  let comboDsh = '';
  try {
    comboDsh = (JSON.parse(fs.readFileSync(path.join(root, 'desktop-runtime.json'), 'utf8')) as { dsh: string }).dsh;
  } catch {
    problems.push('desktop-runtime.json 不可读');
  }
  if (comboDsh !== PINNED_DSH_VERSION) problems.push('desktop-runtime.json 与钉版本不一致');
  if (actual?.version && actual.version !== PINNED_DSH_VERSION) problems.push(`实际内核版本 ${actual.version} 与钉版本不一致`);
  if (actual?.sha256 && actual.sha256 !== PINNED_SHA256) problems.push('实际 tarball sha256 与钉值不一致');
  return { ok: problems.length === 0, errCode: problems.length ? 'DSH_VERSION_MISMATCH' : 0, problems };
}
