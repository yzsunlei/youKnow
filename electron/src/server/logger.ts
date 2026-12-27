import fs from 'node:fs';
import path from 'node:path';
import type { DbLike } from '../db/connection.js';

/** 唯一写日志入口的脱敏钩子：密钥 / Bearer / 绝对路径一律替换为 ***。 */
export function redact(text: string): string {
  return text
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '***')
    .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***')
    .replace(/[A-Za-z]:\\[^\s"'，,;)}\]]*/g, '***')
    .replace(/(?<![\w])\/[^\s"'，,;)}\]]+\/[^\s"'，,;)}\]]+/g, '***');
}

export interface LoggerOptions {
  logDir: string;
  now?: () => Date;
}

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  /** audit_log 只记录动作，不记录正文。 */
  audit(db: DbLike, actor: string, action: string, target?: string): void;
  currentFile(): string;
}

function dayStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function createLogger(options: LoggerOptions): Logger {
  const { logDir } = options;
  const now = options.now ?? (() => new Date());
  fs.mkdirSync(logDir, { recursive: true });
  const file = path.join(logDir, `youknow-${dayStamp(now())}.log`);

  const write = (level: string, message: string): void => {
    const line = `[${now().toISOString()}] ${level} ${redact(message)}\n`;
    fs.appendFileSync(file, line, 'utf8');
  };

  return {
    info: (message) => write('INFO', message),
    warn: (message) => write('WARN', message),
    error: (message) => write('ERROR', message),
    audit: (db, actor, action, target) => {
      db.prepare(
        'INSERT INTO audit_log (id, actor, action, target, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(`audit-${now().getTime()}-${Math.random().toString(36).slice(2, 8)}`, actor, action, target ?? null, null, now().getTime());
    },
    currentFile: () => file,
  };
}
