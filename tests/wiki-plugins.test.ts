import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { createWikiPluginAssembly, runWikiExecutor, wikiExecutorIds } from '../electron/src/wiki/wikiPlugins.js';
import { createWikiContext, listWiki } from '../electron/src/wiki/wikiService.js';
import { AppError } from '../electron/src/server/errors.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function assemble() {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  return { db, assembly: createWikiPluginAssembly({ root, db }) };
}

describe('M3 插件：经 pluginRegistry 登记 + 三段 waterfall + ToolGuard', () => {
  it('六工具全部经审查登记，skills 只追加同步到 skill_index', () => {
    const { db, assembly } = assemble();
    expect(assembly.registry.ids()).toEqual([
      'wiki-retrieve', 'wiki-expand', 'wiki-cite', 'wiki-propose', 'wiki-lint', 'wiki-semantic-audit',
    ]);
    expect(assembly.registry.reviewed()).toEqual(assembly.registry.ids());
    expect(wikiExecutorIds()).toHaveLength(6);

    const ctx = createWikiContext(db, { root });
    const list = listWiki(ctx, {});
    expect(list.snapshot.skills.map((s) => s.id)).toEqual(['wiki-maintenance']);
    expect(list.executors).toEqual(wikiExecutorIds());
    expect(list.tiers.defaultTier).toBe('tier-cited');
    // 二次同步幂等，不新增也不改写。
    expect(() => createWikiContext(db, { root })).not.toThrow();
    expect(listWiki(ctx, {}).snapshot.skills).toHaveLength(1);
    db.close();
  });

  it('pre 阶段校验必填与类型，未登记 executor 给出明确错误', async () => {
    const { db, assembly } = assemble();
    await expect(assembly.registry.runWaterfall('wiki-retrieve', {}, { workspaceId: 'default' }))
      .rejects.toThrow('缺少参数：query');
    await expect(assembly.registry.runWaterfall('wiki-retrieve', {}, { query: 123 }))
      .rejects.toThrow('query 类型应为 string');
    await expect(assembly.registry.runWaterfall('wiki-unknown', {}, {})).rejects.toThrow('工具未登记');
    expect(() => runWikiExecutor('unknown-form', { db, config: assembly.config }, {})).toThrow('执行形态未登记');
    db.close();
  });

  it('ToolGuard 单调拒绝：guard-deny 在 pre 之前，且不可恢复', async () => {
    const { db, assembly } = assemble();
    const guard = assembly.registry.guardRef;
    guard.deny('wiki-lint', 'patch wikiTiers.deny 单调拒绝');
    guard.deny('wiki-lint', '重复拒绝不可覆盖');
    expect(guard.reason('wiki-lint')).toBe('patch wikiTiers.deny 单调拒绝');
    const r = await assembly.registry.runWaterfall('wiki-lint', {}, { workspaceId: 'default' });
    expect(r.denied).toBe(true);
    expect(r.steps).toEqual(['guard-deny']);
    expect(r.result).toBeNull();
    db.close();
  });

  it('三段 waterfall 正常路径：pre → execute → post-execute', async () => {
    const { db, assembly } = assemble();
    const r = await assembly.registry.runWaterfall('wiki-lint', {}, { workspaceId: 'default', bookId: 'bk-x' });
    expect(r.steps).toEqual(['pre', 'execute', 'post-execute']);
    expect((r.result as { readOnly: boolean; toolId: string }).readOnly).toBe(true);
    expect(() => runWikiExecutor('page-lint', { db, config: assembly.config }, {})).not.toThrow();
    db.close();
  });

  it('pre 抛业务异常时错误码不丢失', async () => {
    const { db, assembly } = assemble();
    try {
      await assembly.registry.runWaterfall('wiki-retrieve', {}, { query: 5 });
      expect.unreachable('应当抛错');
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).code).toBe('INVALID_ARGUMENT');
    }
    db.close();
  });
});
