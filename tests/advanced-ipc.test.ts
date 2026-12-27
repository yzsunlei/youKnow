import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { createAdvancedContext } from '../electron/src/advanced/advancedService.js';
import { registerAdvancedDomain } from '../electron/src/advanced/handlers.js';
import { createSourceNotesContext, registerSourceNotesDomains } from '../electron/src/source/handlers.js';
import { IpcRegistry, M4_ENABLED_DOMAINS, M5_ENABLED_DOMAINS, type IpcDomain } from '../electron/src/server/ipc.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function assemble(enabledDomains: readonly IpcDomain[] = M5_ENABLED_DOMAINS) {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  const r = new IpcRegistry({ enabledDomains });
  const advanced = createAdvancedContext(db, { root });
  registerAdvancedDomain(r, advanced);
  const sourceCtx = createSourceNotesContext(db);
  registerSourceNotesDomains(r, sourceCtx);
  return { db, r };
}

interface ListView {
  readOnly: boolean;
  capabilities: { capabilityId: string; status: string; network: string; licenseAudit: string }[];
  activeIds: string[];
  pluginIds: string[];
  deniedIds: string[];
  executors: string[];
  stateSchemas: string[];
  necessarySkills: string[];
  network: { master: string; disabled: boolean; gateway: { listening: boolean; onlyLoopback: boolean; canClose: boolean } };
  licenseAudit: {
    entries: { id: string; status: string; separateAudit: boolean }[];
    blocked: string[]; sdkConclusion: { id: string } | null;
  };
  growthProfile: { upload: boolean; dataSources: string[] };
  selfManage: { settingsKeys: string[]; settings: unknown[] };
}

describe('08 域装配：真实 SQLite + 真实 IPC 的默认不加载与边界闭环', () => {
  it('默认 8 项全部未启用、无插件、出网总闸关闭、许可审计可举证', async () => {
    const { db, r } = assemble();
    const res = await r.invoke('advanced:list', {});
    expect(res.errCode).toBe(0);
    const v = res.data as ListView;
    expect(v.readOnly).toBe(true);
    expect(v.capabilities).toHaveLength(8);
    expect(v.capabilities.map((c) => c.capabilityId)).toEqual([
      'document-office', 'media-asr', 'kbp-external', 'local-gateway',
      'url-import', 'growth-profile', 'app-selfmanage', 'wechat-bridge',
    ]);
    expect(v.capabilities.every((c) => c.status === 'disabled')).toBe(true);
    expect(v.activeIds).toEqual([]);
    expect(v.pluginIds).toEqual([]);
    expect(v.deniedIds).toHaveLength(8);
    expect(v.executors).toHaveLength(8);
    expect(v.stateSchemas).toEqual(['advanced-state-1']);
    expect(v.necessarySkills).toEqual(['advanced-operations']);
    expect(v.network).toMatchObject({ master: 'disabled', disabled: true });
    expect(v.network.gateway).toEqual({ onlyLoopback: true, canClose: true, listening: false, bind: null });
    expect(v.licenseAudit.entries).toHaveLength(8);
    expect(v.licenseAudit.blocked).toHaveLength(6);
    expect(v.licenseAudit.sdkConclusion?.id).toBe('la-08');
    expect(v.growthProfile.upload).toBe(false);
    expect(v.selfManage.settings).toEqual([]);
    const text = JSON.stringify(v);
    expect(text).not.toContain('sk-');
    expect(text).not.toContain('"credentialRef"');
    expect(text).not.toContain('https://');
    db.close();
  });

  it('未启用能力调用返回明确错误码，健康检查只读且无凭据', async () => {
    const { db, r } = assemble();
    expect((await r.invoke('advanced:invoke', { capabilityId: 'wechat-bridge' })).errCode)
      .toBe('ADVANCED_CAPABILITY_NOT_ENABLED');
    expect((await r.invoke('advanced:invoke', { capabilityId: 'unknown' })).errCode).toBe('INVALID_ARGUMENT');
    expect((await r.invoke('advanced:invoke', {})).errCode).toBe('INVALID_ARGUMENT');
    const health = await r.invoke('advanced:health', {});
    expect(health.errCode).toBe(0);
    expect(health.data).toMatchObject({
      readOnly: true, capabilities: 8, active: 0, loadedPlugins: 0, deniedPlugins: 8,
      outboundDisabled: true, noCredentials: true, m1ClosureUnaffected: true,
    });
    db.close();
  });

  it('M4 未开放 advanced 域返回 NOT_ENABLED，整体裁剪不影响既有域', async () => {
    const { db, r } = assemble(M4_ENABLED_DOMAINS);
    expect((await r.invoke('advanced:list', {})).errCode).toBe('NOT_ENABLED');
    expect((await r.invoke('source:list', { workspaceId: 'default' })).errCode).toBe(0);
    db.close();
  });

  it('断网 / 关闭全部高级能力时 M1 闭环仍全部可用', async () => {
    const { db, r } = assemble();
    const imported = await r.invoke('source:import', {
      workspaceId: 'ws-1', path: 'event.md', content: '事件溯源：日志即真源。',
    });
    expect(imported.errCode).toBe(0);
    const pack = await r.invoke('source:search', { workspaceId: 'ws-1', query: '事件溯源' });
    expect(pack.errCode).toBe(0);
    expect((pack.data as { citations: unknown[] }).citations.length).toBeGreaterThan(0);
    expect((await r.invoke('notes:save', { workspaceId: 'ws-1', title: 'n', body: 'b' })).errCode).toBe(0);
    expect((await r.invoke('notes:list', { workspaceId: 'ws-1' })).errCode).toBe(0);
    expect((await r.invoke('advanced:health', {})).errCode).toBe(0);
    db.close();
  });
});
