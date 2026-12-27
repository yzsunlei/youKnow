import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger, redact } from '../electron/src/server/logger.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-log-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('日志脱敏与按天分文件', () => {
  it('密钥 / Bearer / 绝对路径写日志前替换为 ***', () => {
    const text = 'GET with sk-abcdefgh123456 and Bearer eyJhbGciOiJIUzI1NiJ9 at C:\\Users\\Administrator\\key.txt';
    expect(redact(text)).not.toContain('sk-abcdefgh123456');
    expect(redact(text)).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(redact(text)).not.toContain('C:\\Users');
    expect(redact(text)).toContain('***');
  });

  it('假密钥与绝对路径落盘后磁盘上无法检出原文', () => {
    const d = tmp();
    const logger = createLogger({ logDir: d, now: () => new Date('2026-12-27T08:00:00Z') });
    logger.info('provider key=sk-abcdefgh123456 Authorization: Bearer tok_abcdefgh');
    logger.error('读取 C:\\Users\\Administrator\\secret.txt 失败');
    const content = fs.readFileSync(logger.currentFile(), 'utf8');
    expect(logger.currentFile()).toContain('youknow-2026-12-27.log');
    expect(content).toContain('***');
    expect(content).not.toContain('sk-abcdefgh123456');
    expect(content).not.toContain('tok_abcdefgh');
    expect(content).not.toContain('C:\\Users');
  });

  it('audit_log 只记录动作，不记录正文与 detail_json', () => {
    const db = createSqliteDriver();
    db.exec('CREATE TABLE audit_log (id TEXT PRIMARY KEY, actor TEXT, action TEXT, target TEXT, detail_json TEXT, created_at INTEGER)');
    const logger = createLogger({ logDir: tmp() });
    logger.audit(db, 'user', 'session:start', 'sess-1');
    const rows = db.prepare('SELECT * FROM audit_log').all() as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.action).toBe('session:start');
    expect(rows[0]?.detail_json).toBeNull();
    expect(Object.keys(rows[0] ?? {})).not.toContain('body');
    db.close();
  });
});
