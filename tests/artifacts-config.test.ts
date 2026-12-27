import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { executorIds } from '../electron/src/artifacts/executors.js';
import { loadToolConfigs, createToolPluginRegistry } from '../electron/src/artifacts/toolPlugins.js';
import { loadPromptVersions, syncPromptVersions } from '../electron/src/artifacts/promptVersions.js';
import { checkPatchScope, dumpConfig, readToolVisibility } from '../electron/src/bridge/patchGovernance.js';
import { runMigrations } from '../electron/src/db/migrations.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function fixture(mutate?: (dir: string, db: ReturnType<typeof createSqliteDriver>) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-cfg-'));
  fs.mkdirSync(path.join(dir, 'harness', 'profiles'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.cpSync(path.join(root, 'harness', 'plugins'), path.join(dir, 'harness', 'plugins'), { recursive: true });
  fs.copyFileSync(path.join(root, 'docs', 'patch-coverage.md'), path.join(dir, 'docs', 'patch-coverage.md'));
  fs.copyFileSync(path.join(root, 'harness', 'profiles', 'cordis.patch.yml'), path.join(dir, 'harness', 'profiles', 'cordis.patch.yml'));
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  syncPromptVersions(db, loadPromptVersions(root));
  mutate?.(dir, db);
  return { dir, db };
}

function cleanup(f: ReturnType<typeof fixture>): void {
  f.db.close();
  fs.rmSync(f.dir, { recursive: true, force: true });
}

describe('配置层组合树与显隐排序', () => {
  it('dump-config 输出 4 层与全部顶层键，覆盖范围已文档化', () => {
    const dump = dumpConfig(root);
    expect(dump.layers).toHaveLength(4);
    expect(dump.keys).toContain('toolVisibility');
    expect(dump.documented).toBe(true);
    expect(checkPatchScope(root)).toEqual({ ok: true, errCode: 0, problems: [] });
    expect(readToolVisibility(root)).toEqual({
      enabled: ['quiz', 'flashcards', 'mindmap'],
      order: ['quiz', 'flashcards', 'mindmap'],
      deny: [],
    });
  });

  it('新增 patch 顶层键未登记即 PATCH_SCOPE_UNDOCUMENTED', () => {
    const f = fixture((dir) => {
      fs.appendFileSync(path.join(dir, 'harness', 'profiles', 'cordis.patch.yml'), 'newBlock: value\n');
    });
    const r = checkPatchScope(f.dir);
    expect(r.ok).toBe(false);
    expect(r.errCode).toBe('PATCH_SCOPE_UNDOCUMENTED');
    expect(r.problems.join(' ')).toContain('newBlock');
    cleanup(f);
  });

  it('显隐与排序只改 patch 整块，运行时不改', () => {
    const f = fixture((dir) => {
      const file = path.join(dir, 'harness', 'profiles', 'cordis.patch.yml');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8')
        .replace('enabled: [quiz, flashcards, mindmap]', 'enabled: [flashcards, quiz]')
        .replace('order: [quiz, flashcards, mindmap]', 'order: [flashcards, quiz]'));
    });
    const a = createToolPluginRegistry({ root: f.dir, db: f.db });
    expect(a.registry.ids()).toEqual(['flashcards', 'quiz']);
    expect(a.tools.map((t) => t.id)).toEqual(['flashcards', 'quiz']);
    cleanup(f);
  });
});

describe('扩展验证：新增同类工具只加配置 + 提示词 + Schema', () => {
  it('executor 查表不变，登记出第 4 个工具且产物通过校验', async () => {
    const f = fixture((dir, db) => {
      const toolsFile = path.join(dir, 'harness', 'plugins', 'tools.json');
      const tools = JSON.parse(fs.readFileSync(toolsFile, 'utf8')) as { tools: unknown[] };
      tools.tools.push({
        id: 'knowledge-card', form: 'structured', executor: 'structured-json',
        schemaVersion: 'quiz-1', promptPurpose: 'quiz-generate', promptVersion: 2,
        preview: 'quiz', dangerous: false,
        input: { type: 'object', properties: { material: { type: 'string' } }, required: ['material'] },
      });
      fs.writeFileSync(toolsFile, JSON.stringify(tools, null, 2));

      const promptsFile = path.join(dir, 'harness', 'plugins', 'prompts', 'creation.json');
      const prompts = JSON.parse(fs.readFileSync(promptsFile, 'utf8')) as { versions: unknown[] };
      prompts.versions.push({
        id: 'pv-card-2', toolId: 'knowledge-card', purpose: 'quiz-generate', version: 2,
        body: '自制提示词：把材料整理成知识卡片式题目，不编造材料之外的内容。', params: { count: 2 },
      });
      fs.writeFileSync(promptsFile, JSON.stringify(prompts, null, 2));

      // 提示词版本只追加同步 + patch 允许新工具
      syncPromptVersions(db, loadPromptVersions(dir));
      const patch = path.join(dir, 'harness', 'profiles', 'cordis.patch.yml');
      fs.writeFileSync(patch, fs.readFileSync(patch, 'utf8')
        .replace('enabled: [quiz, flashcards, mindmap]', 'enabled: [quiz, flashcards, mindmap, knowledge-card]')
        .replace('order: [quiz, flashcards, mindmap]', 'order: [quiz, flashcards, mindmap, knowledge-card]'));
    });
    expect(executorIds()).toEqual(['structured-json', 'builtin-agent', 'render-service']);
    expect(loadToolConfigs(f.dir)).toHaveLength(4);
    const a = createToolPluginRegistry({ root: f.dir, db: f.db });
    expect(a.registry.ids()).toEqual(['quiz', 'flashcards', 'mindmap', 'knowledge-card']);
    const r = await a.registry.runWaterfall('knowledge-card', {}, { material: '事件溯源是真源。' });
    expect(r.steps).toEqual(['pre', 'execute', 'post-execute']);
    expect((r.result as { schemaVersion: string }).schemaVersion).toBe('quiz-1');
    cleanup(f);
  });

  it('未登记执行形态时在 execute 阶段返回明确错误，不静默退化', async () => {
    const f = fixture((dir) => {
      const file = path.join(dir, 'harness', 'plugins', 'tools.json');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"executor": "structured-json"', '"executor": "unknown-form"'));
    });
    expect(() => createToolPluginRegistry({ root: f.dir, db: f.db })).not.toThrow();
    const a = createToolPluginRegistry({ root: f.dir, db: f.db });
    await expect(a.registry.runWaterfall('quiz', {}, { material: '事件溯源是真源。' })).rejects.toThrow('执行形态未登记');
    expect(executorIds()).not.toContain('unknown-form');
    cleanup(f);
  });
});
