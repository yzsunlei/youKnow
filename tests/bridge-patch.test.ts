import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONFIG_LAYERS, applyPatch, checkPatchScope, dumpConfig } from '../electron/src/bridge/patchGovernance.js';

const root = path.resolve(import.meta.dirname, '..');

describe('配置层 patch 治理', () => {
  it('叠加顺序固定：bundles → profile-patch → home-patch → --patch', () => {
    expect(CONFIG_LAYERS).toEqual(['bundles', 'profile-patch', 'home-patch', '--patch']);
  });

  it('整块覆盖而非深合并', () => {
    const base = { tools: { a: 1, b: 2 }, profile: 'old' };
    const result = applyPatch(base, { tools: { c: 3 } });
    expect(result.tools).toEqual({ c: 3 });
    expect(result.profile).toBe('old');
  });

  it('dump-config 给出组合树与 patch 键，覆盖范围已文档化', () => {
    const dump = dumpConfig(root);
    expect(dump.layers).toEqual([...CONFIG_LAYERS]);
    expect(dump.keys).toContain('sandbox');
    expect(dump.keys).toContain('approvalPolicy');
    expect(dump.documented).toBe(true);
    expect(checkPatchScope(root)).toEqual({ ok: true, errCode: 0, problems: [] });
  });

  it('缺少覆盖范围文档返回 PATCH_SCOPE_UNDOCUMENTED', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-patch-'));
    fs.mkdirSync(path.join(d, 'harness', 'profiles'), { recursive: true });
    fs.writeFileSync(path.join(d, 'harness', 'profiles', 'cordis.patch.yml'), 'sandbox: workspace-write\n');
    const r = checkPatchScope(d);
    expect(r.errCode).toBe('PATCH_SCOPE_UNDOCUMENTED');
    expect(r.problems.join(' ')).toContain('覆盖范围文档');
    fs.rmSync(d, { recursive: true, force: true });
  });
});
