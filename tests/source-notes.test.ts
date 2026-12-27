import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { getNote, listNotes, saveNote } from '../electron/src/notes/notes.js';
import { ChatService } from '../electron/src/chat/chatService.js';
import { SessionLog } from '../electron/src/chat/sessionEvents.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function db() {
  const d = createSqliteDriver();
  runMigrations({ db: d, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  return d;
}

describe('笔记独立于会话生命周期', () => {
  it('notes:save / list 只写业务库，session_id 关联稳定', () => {
    const d = db();
    const { noteId } = saveNote(d, { workspaceId: 'ws-1', title: '心得', body: '# 学到的', sessionId: 's1', now: 1 });
    const list = listNotes(d, 'ws-1');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: noteId, title: '心得', body: '# 学到的', sessionId: 's1' });
    expect(getNote(d, noteId)?.updatedAt).toBe(1);
    saveNote(d, { id: noteId, workspaceId: 'ws-1', title: '心得', body: '修订', sessionId: 's1', now: 2 });
    expect(getNote(d, noteId)).toMatchObject({ body: '修订', createdAt: 1, updatedAt: 2 });
    expect(listNotes(d, 'ws-2')).toHaveLength(0);
    d.close();
  });

  it('会话压缩遮蔽 / fork / 日志变更后 notes 不变，只重建派生视图', async () => {
    const d = db();
    const { noteId } = saveNote(d, { workspaceId: 'ws-1', title: '笔记', body: '原文', sessionId: 's1', now: 1 });
    const before = JSON.stringify(getNote(d, noteId));

    const l = new SessionLog('s1', () => 1700000000000);
    l.append('user-message', { text: 'A' });
    l.append('assistant-message', { text: 'B' });
    l.append('compaction/start', {});
    l.append('compaction-summary', { text: '摘要' }, { op: 'replace', startSeq: 1, endSeq: 2 });
    l.append('compaction/end', {});
    expect(l.messages()).toHaveLength(1);

    const service = new ChatService({ db: d, dshVersion: '0.2.2-rc.5', now: () => 1700000000000 });
    const { sessionId } = await service.start({ workspaceId: 'ws-1', prompt: 'A' });
    service.fork({ sessionId });
    await service.resume({ sessionId });
    expect(JSON.stringify(getNote(d, noteId))).toBe(before);
    expect(listNotes(d, 'ws-1')).toHaveLength(1);
    d.close();
  });
});
