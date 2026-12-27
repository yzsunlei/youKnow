import { describe, expect, it } from 'vitest';
import { CANCEL_BOUNDARY_NOTE, CancelGuard } from '../electron/src/bridge/cancelGuard.js';
import { MANUAL_LOG_WRITE_FORBIDDEN, SESSION_INDEX_COLUMNS, assertNoEventBody, fingerprint, syncSession } from '../electron/src/bridge/sessionLogSync.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

function sessionDb() {
  const db = createSqliteDriver();
  db.exec(`CREATE TABLE session_index (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, session_id TEXT NOT NULL,
    dsh_version TEXT NOT NULL, profile TEXT NOT NULL, log_path TEXT,
    log_fingerprint TEXT, event_count INTEGER DEFAULT 0, last_seq INTEGER,
    synced_at INTEGER, created_at INTEGER, UNIQUE(session_id))`);
  return db;
}

const input = (logText: string, eventCount = 2) => ({
  sessionId: 's1', workspaceId: 'w1', dshVersion: '0.2.2-rc.5', profile: 'youknow',
  logPath: 'D:\\dsh\\sessions\\s1.jsonl', logText, eventCount, syncedAt: 1700000000000,
});

describe('会话日志唯一交接面', () => {
  it('只写 7 个字段，事件正文不入库', () => {
    const db = sessionDb();
    const r = syncSession(db, input('{"type":"user","text":"hi"}\n'));
    expect(r.ok).toBe(true);
    expect(r.fingerprint).toBe(fingerprint('{"type":"user","text":"hi"}\n'));
    expect(SESSION_INDEX_COLUMNS).toEqual([
      'session_id', 'dsh_version', 'profile', 'log_path', 'log_fingerprint', 'event_count', 'synced_at',
    ]);
    const row = db.prepare('SELECT * FROM session_index WHERE session_id = ?').get('s1') as Record<string, unknown>;
    expect(row.log_fingerprint).toBe(r.fingerprint);
    expect(row.event_count).toBe(2);
    expect(Object.keys(row).sort()).not.toContain('messages');
    expect(() => assertNoEventBody(row)).not.toThrow();
    expect(() => assertNoEventBody({ ...row, messages: [] })).toThrow('不得存事件正文');
    expect(MANUAL_LOG_WRITE_FORBIDDEN).toBe(true);
    db.close();
  });

  it('指纹不一致时以日志为准并告警，返回 SESSION_LOG_CONFLICT，不人工补写日志', () => {
    const db = sessionDb();
    syncSession(db, input('line-a\n'));
    const r = syncSession(db, input('line-a\nline-b\n', 3));
    expect(r.errCode).toBe('SESSION_LOG_CONFLICT');
    expect(r.warning).toContain('不允许人工补写日志');
    const row = db.prepare('SELECT * FROM session_index WHERE session_id = ?').get('s1') as { log_fingerprint: string; event_count: number };
    expect(row.log_fingerprint).toBe(fingerprint('line-a\nline-b\n'));
    expect(row.event_count).toBe(3);
    db.close();
  });

  it('同一指纹重复同步不产生冲突', () => {
    const db = sessionDb();
    syncSession(db, input('line-a\n'));
    expect(syncSession(db, input('line-a\n')).ok).toBe(true);
    expect((db.prepare('SELECT * FROM session_index').all() as unknown[])).toHaveLength(1);
    db.close();
  });
});

describe('cancelGuard 取消语义', () => {
  it('关闭进程 → 事务回滚 → UI 复位，且幂等', async () => {
    const calls: string[] = [];
    const guard = new CancelGuard({
      closeRuntime: async () => { calls.push('close'); },
      rollback: () => { calls.push('rollback'); },
      resetUi: () => { calls.push('reset'); },
    });
    expect(await guard.cancel()).toEqual(['close-runtime', 'rollback-transaction', 'reset-ui']);
    expect(calls).toEqual(['close', 'rollback', 'reset']);
    await guard.cancel();
    expect(calls).toHaveLength(3);
    expect(guard.isCancelled).toBe(true);
    expect(CANCEL_BOUNDARY_NOTE).toContain('不提供逐提示词取消');
  });
});
