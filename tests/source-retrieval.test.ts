import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { importSource } from '../electron/src/source/importer.js';
import {
  createSearchPluginRegistry, createSearchTool, SEARCH_TOOL_ID, buildContextPack, type ContextPack,
} from '../electron/src/source/retrieval.js';
import { PluginRegistry, ToolGuard } from '../electron/src/bridge/pluginRegistry.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function db() {
  const d = createSqliteDriver();
  runMigrations({ db: d, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  return d;
}

function seeded() {
  const d = db();
  const a = importSource(d, { workspaceId: 'ws-1', path: 'a.md', content: '事件溯源：SessionEvent 只追加，日志即真源。\n\n压缩只做遮蔽。', licenseNote: '自撰' });
  const b = importSource(d, { workspaceId: 'ws-1', path: 'b.md', content: '引用回指：上下文包携带 sourceIds 与 passageIds。' });
  return { d, a, b };
}

describe('基础检索与上下文包', () => {
  it('上下文包携带 sourceIds / passageIds / anchor，每个引用可定位到具体切块', () => {
    const { d, a, b } = seeded();
    const pack = buildContextPack(d, { workspaceId: 'ws-1', query: '事件溯源 上下文包', limit: 5 });
    expect(pack.sourceIds.length).toBeGreaterThan(0);
    expect([a.sourceId, b.sourceId]).toEqual(expect.arrayContaining(pack.sourceIds));
    expect(pack.passageIds).toHaveLength(pack.citations.length);
    expect(pack.anchors.every((x) => x.startsWith('#'))).toBe(true);
    for (const c of pack.citations) {
      const row = d.prepare('SELECT text, anchor FROM document_chunks WHERE id = ? AND source_id = ?')
        .get(c.passageId, c.sourceId) as { text: string; anchor: string };
      expect(row.text).toBe(c.text);
      expect(row.anchor).toBe(c.anchor);
    }
    d.close();
  });

  it('chunkIds 精确定位（引用跳转），limit 越界拒绝', () => {
    const { d } = seeded();
    const first = d.prepare('SELECT id FROM document_chunks LIMIT 1').get() as { id: string };
    const pack = buildContextPack(d, { workspaceId: 'ws-1', chunkIds: [first.id], limit: 1 });
    expect(pack.passageIds).toEqual([first.id]);
    expect(pack.citations[0]?.passageId).toBe(first.id);
    expect(() => buildContextPack(d, { workspaceId: 'ws-1', query: 'x', limit: 99 })).toThrow();
    d.close();
  });

  it('检索工具经 pluginRegistry 登记，走三段 waterfall + ToolGuard', async () => {
    const { d } = seeded();
    const registry = createSearchPluginRegistry(d);
    expect(registry.ids()).toEqual([SEARCH_TOOL_ID]);
    expect(registry.reviewed()).toEqual([SEARCH_TOOL_ID]);
    const result = await registry.runWaterfall(SEARCH_TOOL_ID, { workspaceId: 'ws-1' }, { query: '事件溯源' });
    expect(result.steps).toEqual(['pre', 'execute', 'post-execute']);
    expect(result.denied).toBe(false);
    expect((result.result as ContextPack).citations.length).toBeGreaterThan(0);

    // pre 阶段拒绝（无 query 且无 chunkIds）；guard 单调拒绝；never 在分发之前
    expect((await registry.runWaterfall(SEARCH_TOOL_ID, {}, {})).denied).toBe(true);
    const guard = new ToolGuard();
    const guarded = new PluginRegistry(guard);
    guarded.register(createSearchTool(d), { reviewed: true });
    guard.deny(SEARCH_TOOL_ID, '危险操作');
    expect((await guarded.runWaterfall(SEARCH_TOOL_ID, {}, { query: 'x' })).steps).toEqual(['guard-deny']);
    d.close();
  });

  it('本地检索 P95 < 1s（M1 基础口径），断网可用', () => {
    const { d } = seeded();
    const times: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      times.push(buildContextPack(d, { workspaceId: 'ws-1', query: `事件溯源 第${i}轮`, limit: 5 }).elapsedMs);
    }
    times.sort((x, y) => x - y);
    const p95 = times[Math.ceil(times.length * 0.95) - 1] ?? 0;
    expect(p95).toBeLessThan(1000);
    d.close();
  });
});
