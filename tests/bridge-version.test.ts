import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PINNED_DSH_VERSION, PINNED_SHA256, readPin, verifyPin } from '../electron/src/bridge/versionPin.js';

const root = path.resolve(import.meta.dirname, '..');

describe('钉版本与校验和', () => {
  it('harness/VERSION 是唯一来源，钉 0.2.2-rc.5 且校验和为实测值', () => {
    const pin = readPin(root);
    expect(pin.version).toBe('0.2.2-rc.5');
    expect(pin.sha256).toBe(PINNED_SHA256);
    expect(pin.sha256).toHaveLength(64);
    expect(pin.integrity).toMatch(/^sha512-/);
    expect(pin.tarball).toContain('dsh-0.2.2-rc.5.tgz');
  });

  it('版本组合一致时通过启动校验', () => {
    expect(verifyPin(root)).toEqual({ ok: true, errCode: 0, problems: [] });
    expect(verifyPin(root, { version: PINNED_DSH_VERSION, sha256: PINNED_SHA256 }).ok).toBe(true);
  });

  it('版本漂移 / 校验和不符返回 DSH_VERSION_MISMATCH', () => {
    const r = verifyPin(root, { version: '0.3.0-rc.1', sha256: '0'.repeat(64) });
    expect(r.errCode).toBe('DSH_VERSION_MISMATCH');
    expect(r.problems.join(' ')).toContain('实际内核版本');
    expect(r.problems.join(' ')).toContain('sha256');
  });

  it('VERSION 被改成 latest 或校验和被抹掉时拒绝启动内核', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-pin-'));
    fs.mkdirSync(path.join(d, 'harness'));
    fs.writeFileSync(path.join(d, 'desktop-runtime.json'), JSON.stringify({ dsh: '0.2.2-rc.5' }));
    fs.writeFileSync(path.join(d, 'harness', 'VERSION'), `version=latest\nsha256=${PINNED_SHA256}\n`);
    let r = verifyPin(d);
    expect(r.errCode).toBe('DSH_VERSION_MISMATCH');
    fs.writeFileSync(path.join(d, 'harness', 'VERSION'), `version=0.2.2-rc.5\n`);
    r = verifyPin(d);
    expect(r.errCode).toBe('DSH_VERSION_MISMATCH');
    expect(r.problems.join(' ')).toContain('校验和');
    fs.rmSync(d, { recursive: true, force: true });
  });
});
