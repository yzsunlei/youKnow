import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkBorrowRegister, parseRegister } from '../electron/src/compliance/borrowRegister.js';

const root = path.resolve(import.meta.dirname, '..');

function fixture(mutate?: (dir: string) => void): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-reg-'));
  fs.mkdirSync(path.join(d, 'LICENSES'));
  fs.mkdirSync(path.join(d, 'electron', 'src', 'server'), { recursive: true });
  fs.writeFileSync(path.join(d, 'LICENSE'), 'MIT License');
  fs.writeFileSync(path.join(d, 'NOTICE'), 'notice');
  fs.writeFileSync(path.join(d, 'electron', 'src', 'server', 'serviceAssembly.ts'), '');
  const row = (id: string, landing: string, copied = '否') =>
    `| ${id} | 借鉴点 | 来源 | 位置 | ${landing} | ${copied} |`;
  fs.writeFileSync(path.join(d, 'LICENSES', 'borrowed-designs.md'), [
    '# 借鉴设计登记', '| 编号 | 借鉴点 | 来源项目 | 来源位置 | 本仓库落点 | 是否复制代码 |',
    '| --- | --- | --- | --- | --- | --- |',
    row('D01', '`electron/src/server/serviceAssembly.ts`'),
    row('D02', '`electron/src/server/ipc.ts`（概念层）'),
    row('D03', '概念层，非代码'),
    row('D04', '`electron/src/bridge/approvalBridge.ts`（概念层）'),
    row('D05', '概念层，非代码'),
  ].join('\n'));
  mutate?.(d);
  return d;
}

describe('借鉴登记门禁', () => {
  it('解析 pyEdu 表格格式，M6 登记 D01–D22 且落点覆盖率 100%', () => {
    const r = checkBorrowRegister(root);
    expect(r.entries.map((e) => e.id)).toEqual([
      'D01', 'D02', 'D03', 'D04', 'D05', 'D06', 'D07', 'D08',
      'D09', 'D10', 'D11', 'D12', 'D13', 'D14', 'D15', 'D16',
      'D17', 'D18', 'D19', 'D20', 'D21', 'D22',
    ]);
    expect(r.coverage).toBe(1);
    expect(r.entries.every((e) => e.copied === '否')).toBe(true);
    expect(r.ok).toBe(true);
    expect(r.errCode).toBe(0);
    expect(parseRegister(fs.readFileSync(path.join(root, 'LICENSES', 'borrowed-designs.md'), 'utf8'))).toHaveLength(22);
  });

  it('出现「是」或编号断裂时阻断合并', () => {
    let d = fixture((dir) => {
      const f = path.join(dir, 'LICENSES', 'borrowed-designs.md');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('| D01 | 借鉴点 | 来源 | 位置 | `electron/src/server/serviceAssembly.ts` | 否 |', '| D01 | 借鉴点 | 来源 | 位置 | `electron/src/server/serviceAssembly.ts` | 是 |'));
    });
    let r = checkBorrowRegister(d);
    expect(r.errCode).toBe('BORROW_REGISTER_MISSING');
    expect(r.problems.join(' ')).toContain('必须为「否」');
    fs.rmSync(d, { recursive: true, force: true });

    d = fixture((dir) => {
      const f = path.join(dir, 'LICENSES', 'borrowed-designs.md');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('| D03 |', '| D09 |'));
    });
    r = checkBorrowRegister(d);
    expect(r.problems.join(' ')).toContain('编号不连续');
    fs.rmSync(d, { recursive: true, force: true });
  });

  it('缺少登记表 / LICENSE / NOTICE 时返回 BORROW_REGISTER_MISSING', () => {
    const d = fixture((dir) => fs.rmSync(path.join(dir, 'NOTICE')));
    expect(checkBorrowRegister(d).errCode).toBe('BORROW_REGISTER_MISSING');
    fs.rmSync(d, { recursive: true, force: true });
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-reg-empty-'));
    expect(checkBorrowRegister(empty).problems.join(' ')).toContain('缺少 LICENSES');
    fs.rmSync(empty, { recursive: true, force: true });
  });
});
