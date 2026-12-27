import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { loadAgentConfig } from '../electron/src/agents/agentConfig.js';
import { auditBuiltinAssets } from '../electron/src/agents/assetAudit.js';
import {
  agentHealth, createAgentContext, invokeAgentTool, listAgents, mcpActions, saveAgent, skillActions,
} from '../electron/src/agents/agentService.js';
import { runComplianceCheck } from '../electron/src/compliance/check.js';
import { AppError } from '../electron/src/server/errors.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function context() {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  return { db, ctx: createAgentContext(db, { root }) };
}

function codeOf(fn: () => unknown): string {
  try { fn(); return ''; } catch (e) { return (e as AppError).code ?? ''; }
}

describe('M4 服务层：内置 Agent 同步、自定义保存、健康检查与资产门禁', () => {
  it('createAgentContext 只追加同步内置 Agent 与自制 Skill，列表视图不含凭据', async () => {
    const { db, ctx } = context();
    const view = listAgents(ctx, {});
    expect(view.agents).toHaveLength(4);
    expect(view.agents.every((a) => a.builtin)).toBe(true);
    expect(view.capabilities.every((c) => c.enabled)).toBe(true);
    expect(view.skills.skills.map((s) => s.id)).toEqual(['agent-authoring', 'study-workflow']);
    expect(view.skillIndexRows.map((s) => s.id)).toEqual(['agent-authoring', 'study-workflow']);
    expect(view.mcp.plugins).toHaveLength(2);
    expect(view.mcp.unsupported).toHaveLength(4);
    expect(view.executors).toHaveLength(5);
    expect(view.healthChecks).toHaveLength(4);
    expect(view.ecosystem.defaultScope).toBe('project-agents');
    const text = JSON.stringify(view);
    for (const server of loadAgentConfig(root).mcpServers) expect(text).not.toContain(server.endpoint);
    expect(text).not.toContain('"credentialRef"');
    expect(text).not.toMatch(/sk-[A-Za-z0-9]{6,}/);
    db.close();
  });

  it('自定义 Agent 绑定自制 Skill 与白名单工具后写入，重复 / 越界一律拒绝', async () => {
    const { db, ctx } = context();
    const saved = await saveAgent(ctx, {
      id: 'my-coach', name: '我的教练', prompt: '自制提示词：按材料分步复盘。',
      model: 'local-default', skills: ['study-workflow'], tools: ['quiz', 'wiki-retrieve'],
    });
    expect(saved).toMatchObject({ agentId: 'my-coach', written: true });
    expect(listAgents(ctx, {}).agents).toHaveLength(5);
    await expect(saveAgent(ctx, { id: 'my-coach', name: 'x', prompt: 'x', model: 'm' })).rejects.toThrow(AppError);
    await expect(saveAgent(ctx, {
      id: 'study-coach', name: 'x', prompt: 'x', model: 'm', skills: [], tools: [],
    })).rejects.toThrow(/冲突/);
    await expect(saveAgent(ctx, { name: 'x', prompt: 'x', model: 'm' })).rejects.toThrow(/id/);
    await expect(saveAgent(ctx, {
      id: 'bad-skill', name: 'x', prompt: 'x', model: 'm', skills: ['unknown-skill'], tools: [],
    })).rejects.toThrow(/Skill/);
    await expect(saveAgent(ctx, {
      id: 'bad-tool', name: 'x', prompt: 'x', model: 'm', skills: [], tools: ['unknown-tool'],
    })).rejects.toThrow(/工具/);
    expect(listAgents(ctx, {}).agents).toHaveLength(5);
    db.close();
  });

  it('健康检查四项探针只读、不暴露凭据', () => {
    const { db, ctx } = context();
    const view = agentHealth(ctx);
    expect(view.readOnly).toBe(true);
    expect(view.noCredentials).toBe(true);
    expect(view.capabilities).toHaveLength(5);
    expect(view.probes.map((p) => p.id)).toEqual([
      'agent-profiles', 'skill-index', 'mcp-connections', 'subagent-tool-surface',
    ]);
    expect(view.probes.every((p) => p.ok)).toBe(true);
    const skill = view.probes.find((p) => p.id === 'skill-index');
    expect(skill?.detail.registered).toEqual([
      { id: 'agent-authoring', scope: 'project-agents', priority: 200, enabled: 1 },
      { id: 'study-workflow', scope: 'project-agents', priority: 200, enabled: 1 },
    ]);
    const mcp = view.probes.find((p) => p.id === 'mcp-connections');
    expect((mcp?.detail.unsupported as string[])).toHaveLength(4);
    const sub = view.probes.find((p) => p.id === 'subagent-tool-surface');
    expect((sub?.detail.statePlugins as string[])).toHaveLength(6);
    const text = JSON.stringify(view);
    expect(text).not.toContain('"credentialRef"');
    expect(text).not.toContain('http://127.0.0.1');
    db.close();
  });

  it('Skill 管理：snapshot 经 waterfall、change 无 diff、草稿 seam 不写索引', async () => {
    const { db, ctx } = context();
    const snap = await skillActions(ctx, { action: 'snapshot' });
    expect(snap.version).toBe(1);
    expect(snap.diffIncluded).toBe(false);
    const changed = await skillActions(ctx, { action: 'change' });
    expect(changed.changed).toBe(true);
    expect('diff' in changed).toBe(false);
    expect((await skillActions(ctx, { action: 'snapshot' })).version).toBe(2);
    for (const action of ['create', 'import', 'generate']) {
      const draft = await skillActions(ctx, { action, name: 'draft-skill' });
      expect(draft.persisted).toBe(false);
      expect(draft.aiGenerated).toBe(action === 'generate');
    }
    expect(listAgents(ctx, {}).skillIndexRows).toHaveLength(2);
    await expect(skillActions(ctx, { action: 'unknown' })).rejects.toThrow(AppError);
    db.close();
  });

  it('MCP 动作与不支持项错误码、外部工具调用 seam', async () => {
    const { db, ctx } = context();
    const listed = await mcpActions(ctx, { action: 'list' });
    expect((listed.plugins as unknown[])).toHaveLength(2);
    expect((listed.unsupported as unknown[])).toHaveLength(4);
    const connected = await mcpActions(ctx, { action: 'connect', serverId: 'local-notes-http' });
    expect((connected.plugin as { connected: boolean }).connected).toBe(true);
    expect((connected.tools as string[])).toContain('external-notes-lookup');
    await expect(mcpActions(ctx, { action: 'capability', capability: 'resource-subscription' }))
      .rejects.toMatchObject({ code: 'MCP_CAPABILITY_UNSUPPORTED' });
    const invoked = invokeAgentTool(ctx, { toolId: 'external-notes-lookup', params: { query: 'x' } });
    expect(invoked).toMatchObject({ handled: true, source: 'local-seam' });
    expect(codeOf(() => invokeAgentTool(ctx, { toolId: 'mcp-manager' }))).toBe('INVALID_ARGUMENT');
    db.close();
  });

  it('内置资产来源审计命中禁用词即阻断 compliance:check', () => {
    const config = loadAgentConfig(root);
    const clean = auditBuiltinAssets(root, config);
    expect(clean.ok).toBe(true);
    expect(clean.scanned).toBe(6);
    expect(clean.hits).toEqual([]);
    expect(runComplianceCheck(root).checks.builtinAssets.ok).toBe(true);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-asset-'));
    fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'harness', 'profiles'), { recursive: true });
    fs.cpSync(path.join(root, 'harness', 'plugins'), path.join(dir, 'harness', 'plugins'), { recursive: true });
    fs.copyFileSync(path.join(root, 'docs', 'patch-coverage.md'), path.join(dir, 'docs', 'patch-coverage.md'));
    fs.copyFileSync(path.join(root, 'harness', 'profiles', 'cordis.patch.yml'), path.join(dir, 'harness', 'profiles', 'cordis.patch.yml'));
    fs.copyFileSync(path.join(root, 'harness', 'VERSION'), path.join(dir, 'harness', 'VERSION'));
    for (const f of ['package.json', 'desktop-runtime.json', 'NOTICE', 'LICENSE']) {
      fs.copyFileSync(path.join(root, f), path.join(dir, f));
    }
    fs.appendFileSync(path.join(dir, 'harness', 'plugins', 'skills', 'study-workflow.md'), '\n内置 PROMPT.md 资产副本\n');
    const dirty = auditBuiltinAssets(dir, loadAgentConfig(dir));
    expect(dirty.ok).toBe(false);
    expect(dirty.hits.some((h) => h.file.includes('study-workflow.md'))).toBe(true);
    const report = runComplianceCheck(dir);
    expect(report.checks.builtinAssets.hits.length).toBeGreaterThan(0);
    expect(report.problems.join(' ')).toContain('[资产]');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
