import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createArtifactContext } from '../electron/src/artifacts/artifactService.js';
import { registerArtifactsDomain } from '../electron/src/artifacts/handlers.js';
import type { ExecutorDeps } from '../electron/src/artifacts/executors.js';
import { runMigrations } from '../electron/src/db/migrations.js';
import { IpcRegistry, M1_ENABLED_DOMAINS, M2_ENABLED_DOMAINS } from '../electron/src/server/ipc.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');
const material = '事件溯源以仅追加日志为真源。压缩只做遮蔽。业务事实源在业务库。';

interface Emitted { event: string; payload: unknown }

function assemble(executorDeps?: ExecutorDeps) {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  const events: Emitted[] = [];
  const ctx = createArtifactContext(db, { root, emit: (event, payload) => events.push({ event, payload }), executorDeps });
  const r = new IpcRegistry({ enabledDomains: M2_ENABLED_DOMAINS });
  registerArtifactsDomain(r, ctx);
  return { db, r, events, ctx };
}

describe('05 域装配：run / list / preview 与 artifact:ready', () => {
  it('三形态端到端：生成 → 事件 → 列表 → 按 schema_version 预览与重放', async () => {
    const { db, r, events } = assemble();
    const listed = await r.invoke('artifacts:list', { workspaceId: 'default' });
    expect(listed.errCode).toBe(0);
    expect((listed.data as { items: unknown[]; tools: unknown[] }).tools).toHaveLength(3);
    expect((listed.data as { items: unknown[] }).items).toEqual([]);

    const ids: string[] = [];
    for (const [toolId, extra] of [
      ['quiz', { count: 2 }],
      ['flashcards', { count: 2 }],
      ['mindmap', { title: '导图', approvalOutcome: 'allowed-once', enforcement: 'full' }],
    ] as const) {
      const res = await r.invoke('artifacts:run', {
        toolId, material, workspaceId: 'default', ...extra,
      });
      expect(res.errCode).toBe(0);
      const data = res.data as { id: string; steps: string[]; auditInTranscript: number };
      expect(data.steps[0]).toBe('pre');
      expect(data.steps).toContain('execute');
      expect(data.steps.at(-1)).toBe('post-execute');
      if (toolId === 'mindmap') expect(data.steps).toContain('allowed-once');
      expect(data.auditInTranscript).toBe(0);
      ids.push(data.id);
    }
    expect(events.map((e) => e.event)).toEqual(['artifact:ready', 'artifact:ready', 'artifact:ready']);
    expect((events[0]?.payload as { schemaVersion: string }).schemaVersion).toBe('quiz-1');

    const after = (await r.invoke('artifacts:list', { workspaceId: 'default' })).data as { items: unknown[] };
    expect(after.items).toHaveLength(3);

    const preview = await r.invoke('artifacts:preview', { id: ids[0] });
    expect(preview.errCode).toBe(0);
    const p = preview.data as {
      schemaVersion: string; content: { questions: unknown[] };
      replay: { prompt: { version: number; purpose: string; body: string }; schema: { schemaVersion: string } } | null;
    };
    expect(p.schemaVersion).toBe('quiz-1');
    expect(p.content.questions).toHaveLength(2);
    expect(p.replay?.prompt.version).toBe(1);
    expect(p.replay?.schema.schemaVersion).toBe('quiz-1');
    expect(p.replay?.prompt.purpose).toBe('quiz-generate');
    db.close();
  });

  it('未开放域返回 NOT_ENABLED，未登记工具与非法参数有明确错误码', async () => {
    const { db, r } = assemble();
    const m1 = new IpcRegistry({ enabledDomains: M1_ENABLED_DOMAINS });
    registerArtifactsDomain(m1, {
      db, plugins: createArtifactContext(db, { root }).plugins, emit: () => {},
    });
    expect((await m1.invoke('artifacts:run', { toolId: 'quiz' })).errCode).toBe('NOT_ENABLED');
    expect((await r.invoke('artifacts:run', { toolId: 'unknown-tool' })).errCode).toBe('NOT_ENABLED');
    expect((await r.invoke('artifacts:run', { toolId: 'quiz' })).errCode).toBe('INVALID_ARGUMENT');
    expect((await r.invoke('artifacts:preview', {})).errCode).toBe('INVALID_ARGUMENT');
    db.close();
  });

  it('Schema 校验失败返回 ARTIFACT_SCHEMA_INVALID，不写半成品记录', async () => {
    const broken: ExecutorDeps = {
      agentRunner: () => [{ front: 123 as unknown as string, back: 'b', anchor: '#s1' }],
    };
    const { db, r, events } = assemble(broken);
    const res = await r.invoke('artifacts:run', { toolId: 'flashcards', material, count: 1 });
    expect(res.errCode).toBe('ARTIFACT_SCHEMA_INVALID');
    expect(res.errMsg).toContain('类型应为 string');
    expect(((await r.invoke('artifacts:list')).data as { items: unknown[] }).items).toEqual([]);
    expect(events).toEqual([]);
    db.close();
  });

  it('危险调用默认 partial 拒绝；提示词版本缺失返回 PROMPT_VERSION_MISSING', async () => {
    const { db, r } = assemble();
    const denied = await r.invoke('artifacts:run', { toolId: 'mindmap', material });
    expect(denied.errCode).toBe('SANDBOX_PARTIAL_UNSAFE');
    expect(((await r.invoke('artifacts:list')).data as { items: unknown[] }).items).toEqual([]);

    db.prepare('DELETE FROM prompt_versions WHERE id = ?').run('pv-quiz-1');
    const missing = await r.invoke('artifacts:run', { toolId: 'quiz', material });
    expect(missing.errCode).toBe('PROMPT_VERSION_MISSING');
    expect(((await r.invoke('artifacts:list')).data as { items: unknown[] }).items).toEqual([]);
    db.close();
  });
});
