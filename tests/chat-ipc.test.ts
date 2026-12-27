import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { createChatContext, registerChatDomain, registerUsageDomain } from '../electron/src/chat/handlers.js';
import {
  EVENT_CHANNELS, IpcRegistry, M0_ENABLED_DOMAINS, M1_ENABLED_DOMAINS, assertPreloadSurface, createPreloadApi,
} from '../electron/src/server/ipc.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function registry() {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  const ctx = createChatContext(db);
  const r = new IpcRegistry({ enabledDomains: M1_ENABLED_DOMAINS });
  registerChatDomain(r, ctx);
  registerUsageDomain(r, db);
  return { db, r, ctx };
}

describe('03 域装配与事件通道', () => {
  it('M1 在 M0 基础上开放 chat / usage / providers / source / notes', () => {
    expect(M0_ENABLED_DOMAINS).toEqual(['system', 'compliance']);
    expect(M1_ENABLED_DOMAINS).toEqual(['system', 'compliance', 'chat', 'usage', 'providers', 'source', 'notes']);
    expect(EVENT_CHANNELS).toContain('agent:chunk');
  });

  it('五个 chat 通道按统一响应工作，未开放域仍返回 NOT_ENABLED', async () => {
    const { db, r } = registry();
    const started = await r.invoke('chat:start', { workspaceId: 'ws-1', prompt: 'A' });
    expect(started.errCode).toBe(0);
    const sessionId = (started.data as { sessionId: string }).sessionId;
    for (const [channel, payload] of [
      ['chat:resume', { sessionId }],
      ['chat:fork', { sessionId }],
      ['chat:replay', { sessionId }],
      ['chat:cancel', { sessionId }],
    ] as const) {
      expect((await r.invoke(channel, payload)).errCode).toBe(0);
    }
    expect((await r.invoke('usage:summary', {})).errCode).toBe(0);
    expect((await r.invoke('wiki:search')).errCode).toBe('NOT_ENABLED');
    expect(r.channels()).toContain('chat:start');
    db.close();
  });

  it('providers:save / list 返回值恒不含 Key 与凭据引用', async () => {
    const { db, r } = registry();
    const saved = await r.invoke('providers:save', {
      config: { id: 'o1', kind: 'openai-compatible', label: '自建', model: 'gpt', baseUrl: 'https://api.example.com' },
      secret: 'sk-abcdefgh1234567890',
    });
    expect(saved.errCode).toBe(0);
    expect(JSON.stringify(saved.data)).not.toContain('sk-');
    expect(JSON.stringify(saved.data)).not.toContain('credentialRef');
    expect((saved.data as { hasCredential: boolean }).hasCredential).toBe(true);
    const list = await r.invoke('providers:list', {});
    expect(list.errCode).toBe(0);
    expect((list.data as unknown[]).length).toBe(1);
    db.close();
  });

  it('preload 的 on 只接受白名单事件，暴露面仍无越权能力', () => {
    const subscribed: string[] = [];
    const api = createPreloadApi(
      () => ({ errCode: 0, errMsg: '', data: null }),
      (event) => { subscribed.push(event); return () => {}; },
    );
    api.on?.('agent:chunk', () => {});
    api.on?.('evil:channel', () => {});
    expect(subscribed).toEqual(['agent:chunk']);
    expect(assertPreloadSurface(api).ok).toBe(true);
    expect(createPreloadApi(() => null).on).toBeUndefined();
  });
});
