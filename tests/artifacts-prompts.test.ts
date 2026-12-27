import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../electron/src/db/migrations.js';
import { getPromptVersion, listPromptVersions, loadPromptVersions, syncPromptVersions } from '../electron/src/artifacts/promptVersions.js';
import { createSqliteDriver } from './helpers/sqlite-driver.js';

const root = path.resolve(import.meta.dirname, '..');

function dbWithMigrations() {
  const db = createSqliteDriver();
  runMigrations({ db, migrationsDir: path.join(root, 'db', 'migrations'), backupDir: os.tmpdir() });
  return db;
}

describe('提示词版本只追加与可重放', () => {
  it('配置加载 3 个版本，同步幂等，历史版本不被覆盖', () => {
    const versions = loadPromptVersions(root);
    expect(versions).toHaveLength(3);
    expect(versions.map((v) => `${v.toolId}/v${v.version}`)).toEqual(['quiz/v1', 'flashcards/v1', 'mindmap/v1']);
    const db = dbWithMigrations();
    expect(syncPromptVersions(db, versions)).toBe(3);
    expect(syncPromptVersions(db, versions)).toBe(0);
    expect(listPromptVersions(db)).toHaveLength(3);
    const prompt = getPromptVersion(db, 'quiz', 'quiz-generate', 1);
    expect(prompt.body).toContain('单选题');
    expect(prompt.params.count).toBe(3);
    db.close();
  });

  it('库中历史版本被改写时拒绝同步', () => {
    const db = dbWithMigrations();
    syncPromptVersions(db, loadPromptVersions(root));
    db.prepare('UPDATE prompt_versions SET body = ? WHERE id = ?').run('被改写', 'pv-quiz-1');
    expect(() => syncPromptVersions(db, loadPromptVersions(root))).toThrow('历史提示词版本被改写');
    db.close();
  });

  it('缺失版本返回 PROMPT_VERSION_MISSING', () => {
    const db = dbWithMigrations();
    try {
      getPromptVersion(db, 'quiz', 'quiz-generate', 99);
      expect.unreachable();
    } catch (e) {
      expect((e as { code: string }).code).toBe('PROMPT_VERSION_MISSING');
    }
    db.close();
  });
});
