import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { createAgentContext } from '../electron/src/agents/agentService.js';
import { registerAgentsDomain } from '../electron/src/agents/handlers.js';
import { createWikiContext } from '../electron/src/wiki/wikiService.js';
import { registerWikiDomain } from '../electron/src/wiki/handlers.js';
import { IpcRegistry, M3_ENABLED_DOMAINS, M4_ENABLED_DOMAINS, type IpcDomain } from '../electron/src/server/ipc.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function assemble(enabledDomains: readonly IpcDomain[] = M4_ENABLED_DOMAINS) {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  const r = new IpcRegistry({ enabledDomains });
  // 与主进程装配同序：06 先同步 wiki 手册，07 再同步自制手册与内置 Agent。
  const wikiCtx = createWikiContext(db, { root });
  registerWikiDomain(r, wikiCtx);
  const agentCtx = createAgentContext(db, { root });
  registerAgentsDomain(r, agentCtx);
  return { db, r, agentCtx };
}

interface ListView {
  agents: { id: string; builtin: boolean; skills: string[]; tools: string[] }[];
  capabilities: { id: string; enabled: boolean }[];
  skills: { version: number; diffIncluded: boolean; skills: { id: string }[] };
  skillIndexRows: { id: string }[];
  mcp: { plugins: unknown[]; probes: unknown[]; tools: string[]; unsupported: unknown[] };
  executors: string[];
  healthChecks: string[];
}

describe('07 域装配：真实 SQLite + 真实 IPC 的 Agent 生态闭环', () => {
  it('创建 Agent + 绑定自制 Skill + 经 MCP 接入外部工具并调用 + 健康检查', async () => {
    const { db, r } = assemble();

    const initial = await r.invoke('agents:list', { workspaceId: 'default' });
    expect(initial.errCode).toBe(0);
    const view = initial.data as ListView;
    expect(view.agents).toHaveLength(4);
    expect(view.agents.every((a) => a.builtin)).toBe(true);
    expect(view.capabilities).toHaveLength(5);
    expect(view.capabilities.every((c) => c.enabled)).toBe(true);
    expect(view.skills.skills.map((s) => s.id)).toEqual(['agent-authoring', 'study-workflow']);
    expect(view.skillIndexRows.map((s) => s.id)).toContain('wiki-maintenance');
    expect(view.mcp.plugins).toHaveLength(2);
    expect(view.mcp.unsupported).toHaveLength(4);
    expect(view.executors).toHaveLength(5);
    expect(view.healthChecks).toHaveLength(4);

    const saved = await r.invoke('agents:save', {
      id: 'my-coach', name: '我的教练', prompt: '自制提示词：按材料分步复盘。',
      model: 'local-default', skills: ['study-workflow'], tools: ['quiz', 'wiki-retrieve'],
    });
    expect(saved.errCode).toBe(0);
    expect(saved.data).toMatchObject({ agentId: 'my-coach', written: true });

    const connected = await r.invoke('agents:mcp', { action: 'connect', serverId: 'local-notes-http' });
    expect(connected.errCode).toBe(0);
    const conn = connected.data as { plugin: { serverId: string; connected: boolean }; tools: string[] };
    expect(conn.plugin).toMatchObject({ serverId: 'local-notes-http', connected: true });
    expect(conn.tools).toContain('external-notes-lookup');

    const invoked = await r.invoke('agents:invoke', {
      toolId: 'external-notes-lookup', params: { query: '事件溯源' },
    });
    expect(invoked.errCode).toBe(0);
    expect(invoked.data).toMatchObject({ handled: true, source: 'local-seam' });

    const health = await r.invoke('agents:health', {});
    expect(health.errCode).toBe(0);
    const hv = health.data as {
      readOnly: boolean; noCredentials: boolean;
      probes: { id: string; ok: boolean; detail: Record<string, unknown> }[];
    };
    expect(hv.readOnly).toBe(true);
    expect(hv.noCredentials).toBe(true);
    expect(hv.probes).toHaveLength(4);
    expect(hv.probes.every((p) => p.ok)).toBe(true);
    const text = JSON.stringify({ view, saved: saved.data, conn: connected.data, invoked: invoked.data, health: health.data });
    expect(text).not.toContain('http://127.0.0.1');
    expect(text).not.toContain('"credentialRef"');
    expect(text).not.toMatch(/sk-[A-Za-z0-9]{6,}/);

    const changed = await r.invoke('agents:skills', { action: 'change' });
    expect(changed.errCode).toBe(0);
    expect((changed.data as { changed: boolean }).changed).toBe(true);
    expect('diff' in (changed.data as object)).toBe(false);
    const snap = await r.invoke('agents:skills', { action: 'snapshot' });
    expect((snap.data as { version: number; diffIncluded: boolean })).toMatchObject({ version: 2, diffIncluded: false });

    const final = await r.invoke('agents:list', { workspaceId: 'default' });
    expect((final.data as ListView).agents).toHaveLength(5);
    db.close();
  });

  it('M3 未开放 agents 域返回 NOT_ENABLED；非法参数与不支持项有明确错误码', async () => {
    const { db, r, agentCtx } = assemble();
    const m3 = new IpcRegistry({ enabledDomains: M3_ENABLED_DOMAINS });
    registerAgentsDomain(m3, agentCtx);
    expect((await m3.invoke('agents:list', {})).errCode).toBe('NOT_ENABLED');

    expect((await r.invoke('agents:save', {})).errCode).toBe('INVALID_ARGUMENT');
    expect((await r.invoke('agents:save', {
      id: 'x', name: 'x', prompt: 'x', model: 'm', skills: ['unknown-skill'], tools: [],
    })).errCode).toBe('INVALID_ARGUMENT');
    expect((await r.invoke('agents:skills', { action: 'unknown' })).errCode).toBe('INVALID_ARGUMENT');
    expect((await r.invoke('agents:mcp', { action: 'connect', serverId: 'unknown' })).errCode).toBe('INVALID_ARGUMENT');
    expect((await r.invoke('agents:mcp', { action: 'capability', capability: 'prompt-templates' })).errCode)
      .toBe('MCP_CAPABILITY_UNSUPPORTED');
    expect((await r.invoke('agents:invoke', { toolId: 'mcp-manager' })).errCode).toBe('INVALID_ARGUMENT');
    expect((await r.invoke('agents:invoke', { toolId: 'unknown-tool' })).errCode).toBe('INVALID_ARGUMENT');
    db.close();
  });
});
