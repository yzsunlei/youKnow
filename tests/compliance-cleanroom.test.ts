import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FORBIDDEN_PATTERNS, scanCleanRoom } from '../electron/src/compliance/cleanRoom.js';

const root = path.resolve(import.meta.dirname, '..');

describe('clean-room 资产门禁', () => {
  it('真实工程无禁用资产命中', () => {
    const r = scanCleanRoom(root, ['electron/src/server/errors.ts', 'harness/VERSION', 'package.json']);
    expect(r.ok).toBe(true);
    expect(r.hits).toEqual([]);
    expect(r.scanned).toBe(3);
  });

  it('命中禁用清单即拒绝并给出具体文件清单', () => {
    const r = scanCleanRoom(root, [
      'vendor/Reviva/prompts/PROMPT.md',
      'assets/template.pptx',
      'bin/officecli.exe',
      'docs/images/icon.png',
      'runtime/python-embedded/python.exe',
      'electron/src/server/errors.ts',
    ]);
    expect(r.ok).toBe(false);
    expect(r.errCode).toBe('BORROW_REGISTER_MISSING');
    expect(r.hits.map((h) => h.file)).toHaveLength(5);
    expect(r.hits.map((h) => h.why).join(' ')).toContain('officecli');
    expect(r.hits.map((h) => h.why).join(' ')).toContain('PPT 模板');
    expect(r.hits.map((h) => h.file)).not.toContain('electron/src/server/errors.ts');
  });

  it('登记 / 文档 / 门禁自身允许提及来源项目名', () => {
    const r = scanCleanRoom(root, [
      'LICENSES/borrowed-designs.md', 'NOTICE', 'README.md', 'docs/m0-spike.md',
      'scripts/lint-check.mjs', 'electron/src/compliance/cleanRoom.ts', 'tests/compliance-cleanroom.test.ts',
    ]);
    expect(r.ok).toBe(true);
  });

  it('禁用模式覆盖源码、二进制、模板资产与 vendored 目录', () => {
    expect(FORBIDDEN_PATTERNS.length).toBeGreaterThanOrEqual(7);
    expect(FORBIDDEN_PATTERNS.some((p) => p.re.test('vendored/lib/x.js'))).toBe(true);
  });
});
