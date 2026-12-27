import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPatchScope, dumpConfig, readAgentEcosystem } from '../electron/src/bridge/patchGovernance.js';
import { runMigrations } from '../electron/src/db/migrations.js';
import { loadAgentConfig, resolveSkillScope } from '../electron/src/agents/agentConfig.js';
import { agentExecutorIds } from '../electron/src/agents/agentPlugins.js';
import { createAgentContext } from '../electron/src/agents/agentService.js';
import { listAgents } from '../electron/src/agents/agentService.js';
import { AppError } from '../electron/src/server/errors.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function fixture(mutate?: (dir: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-acfg-'));
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'harness', 'profiles'), { recursive: true });
  fs.cpSync(path.join(root, 'harness', 'plugins'), path.join(dir, 'harness', 'plugins'), { recursive: true });
  fs.copyFileSync(path.join(root, 'docs', 'patch-coverage.md'), path.join(dir, 'docs', 'patch-coverage.md'));
  fs.copyFileSync(path.join(root, 'harness', 'profiles', 'cordis.patch.yml'), path.join(dir, 'harness', 'profiles', 'cordis.patch.yml'));
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  mutate?.(dir);
  return { dir, db };
}

function cleanup(f: ReturnType<typeof fixture>): void {
  f.db.close();
  fs.rmSync(f.dir, { recursive: true, force: true });
}

function editConfig(dir: string, fn: (c: Record<string, unknown>) => void): void {
  const file = path.join(dir, 'harness', 'plugins', 'agents.json');
  const c = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  fn(c);
  fs.writeFileSync(file, JSON.stringify(c, null, 2));
}

function editPatch(dir: string, fn: (text: string) => string): void {
  const file = path.join(dir, 'harness', 'profiles', 'cordis.patch.yml');
  fs.writeFileSync(file, fn(fs.readFileSync(file, 'utf8')));
}

describe('M4 配置层：能力查表、四级 scope 与强校验', () => {
  it('agents.json 五能力 / 四 scope / 四内置 Agent，patch 已文档化', () => {
    const c = loadAgentConfig(root);
    expect(c.capabilities.map((x) => x.id)).toEqual([
      'builtin-agents', 'skill-discovery', 'mcp-manager', 'subagent', 'health',
    ]);
    expect(c.skillScopes.map((s) => [s.id, s.layer, s.priority])).toEqual([
      ['project-dsh', 'host', 100], ['project-agents', 'scope', 200],
      ['user-dsh', 'host', 400], ['user-agents', 'scope', 500],
    ]);
    expect(c.builtinAgents).toHaveLength(4);
    expect(c.skills).toHaveLength(2);
    expect(c.mcpServers).toHaveLength(2);
    expect(c.mcpUnsupported.map((u) => u.id)).toEqual([
      'prompt-templates', 'elicitation', 'task-based-execution', 'resource-subscription',
    ]);
    expect(c.executors).toHaveLength(5);
    expect(agentExecutorIds()).toEqual(c.executors);
    expect(c.healthChecks).toHaveLength(4);
    expect(resolveSkillScope(c, 'user-agents').priority).toBe(500);
    expect(readAgentEcosystem(root)).toEqual({
      enabled: ['builtin-agents', 'skill-discovery', 'mcp-manager', 'subagent', 'health'],
      defaultScope: 'project-agents', deny: [],
    });
    expect(dumpConfig(root).keys).toContain('agentEcosystem');
    expect(checkPatchScope(root)).toEqual({ ok: true, errCode: 0, problems: [] });
  });

  it('新增 patch 顶层键未登记即 PATCH_SCOPE_UNDOCUMENTED', () => {
    const f = fixture((dir) => {
      fs.appendFileSync(path.join(dir, 'harness', 'profiles', 'cordis.patch.yml'), 'agentExtra: value\n');
    });
    const r = checkPatchScope(f.dir);
    expect(r.errCode).toBe('PATCH_SCOPE_UNDOCUMENTED');
    expect(r.problems.join(' ')).toContain('agentExtra');
    cleanup(f);
  });

  it('default 不在已登记 scope / enabled 含未登记能力都在装配期拒绝', () => {
    const cases: ((dir: string) => void)[] = [
      (dir) => editPatch(dir, (t) => t.replace('default: project-agents', 'default: unknown-scope')),
      (dir) => editPatch(dir, (t) => t.replace('enabled: [builtin-agents, skill-discovery, mcp-manager, subagent, health]', 'enabled: [builtin-agents, ghost-capability]')),
      (dir) => editPatch(dir, (t) => t.replace('  default: project-agents\n  deny: []', '  default: project-agents\n  deny: [ghost-capability]')),
    ];
    for (const mutate of cases) {
      const f = fixture(mutate);
      expect(() => createAgentContext(f.db, { root: f.dir })).toThrow(AppError);
      cleanup(f);
    }
  });

  it('配置缺 executor 查表 / 优先级不递增 / 内置资产绑定越界都在装配期拒绝', () => {
    const cases: ((dir: string) => void)[] = [
      (dir) => editConfig(dir, (c) => { c.executors = []; }),
      (dir) => editConfig(dir, (c) => {
        (c.skillScopes as { priority: number }[])[1]!.priority = 50;
      }),
      (dir) => editConfig(dir, (c) => {
        (c.builtinAgents as unknown[]).push({ id: 'x1', name: 'x', prompt: 'x', model: 'm', skills: [], tools: [] });
        (c.builtinAgents as unknown[]).push({ id: 'x2', name: 'x', prompt: 'x', model: 'm', skills: [], tools: [] });
        (c.builtinAgents as unknown[]).push({ id: 'x3', name: 'x', prompt: 'x', model: 'm', skills: [], tools: [] });
      }),
      (dir) => editConfig(dir, (c) => {
        ((c.builtinAgents as { skills: string[] }[])[0] as { skills: string[] }).skills = ['unknown-skill'];
      }),
      (dir) => editConfig(dir, (c) => {
        ((c.mcpServers as { transport: string }[])[0] as { transport: string }).transport = 'websocket';
      }),
      (dir) => editConfig(dir, (c) => { c.mcpUnsupported = (c.mcpUnsupported as unknown[]).slice(1); }),
      (dir) => editConfig(dir, (c) => {
        (c.subagent as { excludedGlobalTools: string[] }).excludedGlobalTools = [];
      }),
      (dir) => editConfig(dir, (c) => {
        ((c.builtinAgents as { tools: string[] }[])[0] as { tools: string[] }).tools = ['unknown-tool'];
      }),
      (dir) => editConfig(dir, (c) => { c.bindableTools = []; }),
    ];
    for (const mutate of cases) {
      const f = fixture(mutate);
      expect(() => createAgentContext(f.db, { root: f.dir })).toThrow(AppError);
      cleanup(f);
    }
  });

  it('扩展验证：只加配置即登记新 Agent / MCP 服务器，运行时 executor 查表零改动', () => {
    const f = fixture((dir) => {
      editConfig(dir, (c) => {
        (c.builtinAgents as unknown[]).push({
          id: 'exam-reviewer', name: '复盘助手',
          prompt: '自制提示词：仅按已答题目与来源切块复盘，不补写材料之外的结论。',
          model: 'local-default', skills: ['study-workflow'], tools: ['quiz'],
        });
        (c.mcpServers as unknown[]).push({
          id: 'local-extra-http', transport: 'http', endpoint: 'http://127.0.0.1:7393/mcp',
          tools: ['external-extra-tool'], enabled: true,
        });
        (c.bindableTools as string[]).push('external-extra-tool');
      });
    });
    expect(agentExecutorIds()).toHaveLength(5);
    const ctx = createAgentContext(f.db, { root: f.dir });
    expect(ctx.assembly.pluginIds).toHaveLength(5);
    const view = listAgents(ctx, {});
    expect(view.agents.map((a) => a.id)).toContain('exam-reviewer');
    expect(view.mcp.plugins).toHaveLength(3);
    expect(view.mcp.tools).toContain('external-extra-tool');
    expect(view.executors).toHaveLength(5);
    cleanup(f);
  });

  it('agentEcosystem.deny 整块决定能力挂载，被 deny 的 executor 走 ToolGuard 单调拒绝', () => {
    const f = fixture((dir) => {
      editPatch(dir, (t) => t.replace('  default: project-agents\n  deny: []', '  default: project-agents\n  deny: [health]'));
    });
    const ctx = createAgentContext(f.db, { root: f.dir });
    expect(ctx.assembly.pluginIds).not.toContain('health-probe');
    expect(ctx.assembly.registry.guardRef.isDenied('health-probe')).toBe(true);
    expect(ctx.assembly.pluginIds).toHaveLength(4);
    cleanup(f);
  });
});
