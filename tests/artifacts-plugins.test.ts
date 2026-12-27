import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createArtifactContext } from '../electron/src/artifacts/artifactService.js';
import type { ArtifactDraft } from '../electron/src/artifacts/toolPlugins.js';
import { createToolPluginRegistry } from '../electron/src/artifacts/toolPlugins.js';
import { runMigrations } from '../electron/src/db/migrations.js';
import { loadPromptVersions, syncPromptVersions } from '../electron/src/artifacts/promptVersions.js';
import { validateArtifact } from '../electron/src/artifacts/schemaRegistry.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

interface Fixture { dir: string; db: ReturnType<typeof createSqliteDriver> }

/** 复制配置层到临时 root，便于验证 patch / 配置扩展而不改真实工程。 */
function fixture(mutate?: (dir: string) => void): Fixture {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-m2-'));
  fs.mkdirSync(path.join(dir, 'harness', 'profiles'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.cpSync(path.join(root, 'harness', 'plugins'), path.join(dir, 'harness', 'plugins'), { recursive: true });
  fs.copyFileSync(path.join(root, 'docs', 'patch-coverage.md'), path.join(dir, 'docs', 'patch-coverage.md'));
  fs.copyFileSync(path.join(root, 'harness', 'profiles', 'cordis.patch.yml'), path.join(dir, 'harness', 'profiles', 'cordis.patch.yml'));
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  syncPromptVersions(db, loadPromptVersions(root));
  mutate?.(dir);
  return { dir, db };
}

function cleanup(f: Fixture): void {
  f.db.close();
  fs.rmSync(f.dir, { recursive: true, force: true });
}

const material = '事件溯源以仅追加日志为真源。压缩只做遮蔽，不改历史。业务事实源在 SQLite。';

describe('三形态插件与三段 waterfall', () => {
  it('按 patch order 登记 3 个已审查工具，覆盖 structured / agent / external', () => {
    const f = fixture();
    const a = createToolPluginRegistry({ root: f.dir, db: f.db });
    expect(a.registry.ids()).toEqual(['quiz', 'flashcards', 'mindmap']);
    expect(a.registry.reviewed()).toEqual(['quiz', 'flashcards', 'mindmap']);
    expect(a.tools.map((t) => t.form)).toEqual(['structured', 'agent', 'external']);
    expect(a.tools.map((t) => t.executor)).toEqual(['structured-json', 'builtin-agent', 'render-service']);
    cleanup(f);
  });

  it('每个工具走 pre → execute → post-execute，产物符合登记 Schema', async () => {
    const f = fixture();
    const a = createToolPluginRegistry({ root: f.dir, db: f.db });
    for (const id of ['quiz', 'flashcards'] as const) {
      const r = await a.registry.runWaterfall(id, { workspaceId: 'ws-1' }, { material, count: 3 });
      expect(r.steps).toEqual(['pre', 'execute', 'post-execute']);
      const draft = r.result as ArtifactDraft;
      expect(draft.toolId).toBe(id);
      expect(() => validateArtifact(a.schemas, draft.schemaVersion, draft.content)).not.toThrow();
    }
    const q = (await a.registry.runWaterfall('quiz', {}, { material, count: 2 })).result as ArtifactDraft;
    expect((q.content.questions as unknown[])).toHaveLength(2);
    const c = (await a.registry.runWaterfall('flashcards', {}, { material, count: 2 })).result as ArtifactDraft;
    expect((c.content.cards as unknown[]).length).toBeGreaterThan(0);
    cleanup(f);
  });

  it('外部渲染型产静态 HTML，脚本与远端资源被拒绝', async () => {
    const f = fixture();
    const a = createToolPluginRegistry({ root: f.dir, db: f.db });
    const r = await a.registry.runWaterfall('mindmap',
      { approvalOutcome: 'allowed-once', enforcement: 'full' }, { material, title: '导图' });
    expect(r.steps).toEqual(['pre', 'execute', 'post-execute']);
    const draft = r.result as ArtifactDraft;
    expect((draft.content.html as string)).toContain('<ul>');
    expect((draft.content.html as string)).not.toMatch(/<script|https?:\/\//i);
    cleanup(f);
  });

  it('guard 单调拒绝：patch deny 命中后 waterfall 不分发', async () => {
    const f = fixture((dir) => {
      const file = path.join(dir, 'harness', 'profiles', 'cordis.patch.yml');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('deny: []', 'deny: [quiz]'));
    });
    const a = createToolPluginRegistry({ root: f.dir, db: f.db });
    const r = await a.registry.runWaterfall('quiz', {}, { material });
    expect(r.steps).toEqual(['guard-deny']);
    expect(r.denied).toBe(true);
    expect(a.registry.guardRef.reason('quiz')).toContain('单调拒绝');
    cleanup(f);
  });

  it('危险调用：partial 一律拒绝；仅 full + allowed-once 一次性放行；审计不进 transcript', async () => {
    const f = fixture();
    const a = createToolPluginRegistry({ root: f.dir, db: f.db });
    const outcomes: Record<string, string> = {
      default: 'SANDBOX_PARTIAL_UNSAFE',
      rejected: 'APPROVAL_REJECTED',
      cancelled: 'APPROVAL_REJECTED',
      unavailable: 'APPROVAL_UNAVAILABLE',
    };
    for (const [outcome, code] of Object.entries(outcomes)) {
      const ctx = outcome === 'default' ? {} : { approvalOutcome: outcome, enforcement: 'full' };
      try {
        await a.registry.runWaterfall('mindmap', ctx, { material });
        expect.unreachable();
      } catch (e) {
        expect((e as { code: string }).code).toBe(code);
      }
    }
    const ok = await a.registry.runWaterfall('mindmap',
      { approvalOutcome: 'allowed-once', enforcement: 'full' }, { material });
    expect(ok.denied).toBe(false);
    expect((ok.result as ArtifactDraft).steps).toContain('allowed-once');
    expect(a.approvals.pairs()).toBeGreaterThan(0);
    expect(a.approvals.transcriptEvents()).toEqual([]);
    cleanup(f);
  });

  it('patch 覆盖范围未文档化返回 PATCH_SCOPE_UNDOCUMENTED', () => {
    const f = fixture((dir) => {
      const file = path.join(dir, 'harness', 'profiles', 'cordis.patch.yml');
      fs.appendFileSync(file, 'undocumentedKey: 1\n');
    });
    expect(() => createToolPluginRegistry({ root: f.dir, db: f.db })).toThrow();
    try {
      createToolPluginRegistry({ root: f.dir, db: f.db });
    } catch (e) {
      expect((e as { code: string }).code).toBe('PATCH_SCOPE_UNDOCUMENTED');
    }
    cleanup(f);
  });
});

describe('产物服务经 waterfall 落库', () => {
  it('createArtifactContext 同步提示词版本并登记插件', () => {
    const f = fixture();
    const ctx = createArtifactContext(f.db, { root: f.dir });
    expect(ctx.plugins.registry.ids()).toHaveLength(3);
    cleanup(f);
  });
});
