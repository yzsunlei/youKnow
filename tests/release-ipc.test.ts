import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { IpcRegistry, M5_ENABLED_DOMAINS, M6_ENABLED_DOMAINS, type IpcDomain } from '../electron/src/server/ipc.js';
import { createReleaseContext } from '../electron/src/release/releaseService.js';
import { registerReleaseDomains } from '../electron/src/release/handlers.js';
import { createSourceNotesContext, registerSourceNotesDomains } from '../electron/src/source/handlers.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');
const dirs: string[] = [];
const opened: { close(): void }[] = [];

function assemble(enabledDomains: readonly IpcDomain[] = M6_ENABLED_DOMAINS) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-relipc-'));
  dirs.push(tmp);
  const workspaceDir = path.join(tmp, 'workspace');
  fs.mkdirSync(path.join(workspaceDir, 'sessions'), { recursive: true });
  const backupDir = path.join(workspaceDir, 'backup');
  fs.mkdirSync(backupDir, { recursive: true });
  const dbFile = path.join(workspaceDir, 'youknow.db');
  fs.writeFileSync(dbFile, '');
  const db = createSqliteDriver(dbFile);
  opened.push(db);
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir, dbPath: dbFile, now: () => 1700000000000 });
  const r = new IpcRegistry({ enabledDomains });
  const ctx = createReleaseContext(db, { root, workspaceDir });
  registerReleaseDomains(r, ctx);
  registerSourceNotesDomains(r, createSourceNotesContext(db));
  return { db, r, workspaceDir };
}

afterEach(() => {
  // Windows 下被打开的数据库文件无法删除：先关闭所有连接再清理临时目录。
  for (const db of opened.splice(0)) {
    try { db.close(); } catch { /* 测试内已关闭 */ }
  }
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

interface StatusView {
  readOnly: boolean;
  config: { settingsKeys: string[]; ciLanes: string[]; upgradeGate: string[] };
  policy: { enabled: string[]; defaultStrategy: string; network: string };
  gate: { ok: boolean; installerArtifact: string; releaseAllowed: boolean; validationRecord: boolean };
  update: { channel: string; artifact: string; networkUsed: boolean };
  upgrade: { steps: unknown[]; releaseAllowed: boolean };
}

describe('10 域装配：真实 SQLite + 真实 IPC 的发行闭环', () => {
  it('设置 / 用量 / 状态 / 备份 / 工作区 / 回收站 / 更新探针全部走统一响应', async () => {
    const { db, r } = assemble();
    const get = await r.invoke('settings:get', {});
    expect(get.errCode).toBe(0);
    expect(get.data).toMatchObject({ defaults: { 'update-policy': 'disabled' } });
    expect((await r.invoke('settings:set', { key: 'theme', value: 'dark' })).errCode).toBe(0);
    expect((await r.invoke('settings:set', { key: 'unknown', value: 1 })).errCode).toBe('INVALID_ARGUMENT');
    expect((await r.invoke('settings:get', { key: 'theme' })).data).toMatchObject({ row: { value: 'dark' } });

    expect((await r.invoke('usage:detail', { by: 'model' })).data).toMatchObject({ by: 'model', costUnit: 'cost_micro' });
    expect((await r.invoke('usage:detail', { by: 'region' })).errCode).toBe('INVALID_ARGUMENT');

    const status = await r.invoke('release:status', {});
    expect(status.errCode).toBe(0);
    const s = status.data as StatusView;
    expect(s.readOnly).toBe(true);
    expect(s.config.settingsKeys).toHaveLength(7);
    expect(s.config.ciLanes).toHaveLength(8);
    expect(s.config.upgradeGate).toHaveLength(5);
    expect(s.policy.enabled).toHaveLength(7);
    expect(s.policy.defaultStrategy).toBe('disabled');
    expect(s.policy.network).toBe('disabled');
    expect(s.gate).toMatchObject({ ok: true, installerArtifact: 'not-built', releaseAllowed: false, validationRecord: true });
    expect(s.update).toMatchObject({ channel: 'none', artifact: 'not-built', networkUsed: false });
    expect(s.upgrade.steps).toHaveLength(5);
    expect(JSON.stringify(s)).not.toContain('sk-');

    const backup = await r.invoke('release:backup', {});
    expect(backup.errCode).toBe(0);
    expect(backup.data).toMatchObject({ verify: { ok: true, checkedIndexes: 0 } });
    expect((await r.invoke('release:restore', {})).errCode).toBe('INVALID_ARGUMENT');
    expect((await r.invoke('release:restore', { name: '../escape' })).errCode).toBe('INVALID_ARGUMENT');

    expect((await r.invoke('release:workspaces', {})).errCode).toBe(0);
    expect((await r.invoke('release:trash', { action: 'add', id: 'tr-1', kind: 'note', refId: 'n1', title: '演示' })).errCode).toBe(0);
    expect((await r.invoke('release:trash', { action: 'restore', id: 'tr-1' })).errCode).toBe(0);
    expect((await r.invoke('release:update', { action: 'check' })).errCode).toBe('UPDATE_CHANNEL_UNAVAILABLE');
    expect((await r.invoke('release:update', { action: 'gate' })).data).toMatchObject({ checklist: { releaseAllowed: false } });
    expect((await r.invoke('release:health', {})).data).toMatchObject({
      readOnly: true, outboundUsed: false, gateOk: true, releaseAllowed: false, noCredentials: true,
    });
    db.close();
  });

  it('M5 未开放 settings / release 域返回 NOT_ENABLED，既有域不受影响', async () => {
    const { db, r } = assemble(M5_ENABLED_DOMAINS);
    expect((await r.invoke('settings:get', {})).errCode).toBe('NOT_ENABLED');
    expect((await r.invoke('release:status', {})).errCode).toBe('NOT_ENABLED');
    expect((await r.invoke('usage:detail', { by: 'day' })).errCode).toBe(0);
    expect((await r.invoke('source:list', { workspaceId: 'ws-1' })).errCode).toBe(0);
    db.close();
  });

  it('M6 开放域清单只比 M5 多 settings / release', () => {
    expect(M6_ENABLED_DOMAINS).toEqual([...M5_ENABLED_DOMAINS, 'settings', 'release']);
  });
});
