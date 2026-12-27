import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAgentConfig } from '../electron/src/agents/agentConfig.js';
import { SkillIndex } from '../electron/src/agents/skillDiscovery.js';

const root = path.resolve(import.meta.dirname, '..');

function fixture(): { dir: string; index: SkillIndex } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-askill-'));
  fs.cpSync(path.join(root, 'harness', 'plugins'), path.join(dir, 'harness', 'plugins'), { recursive: true });
  const config = loadAgentConfig(dir);
  // 单层 SKILL.md：project-dsh 与 project-agents 都声明 alpha，验证 100 优先级胜出。
  writeManual(dir, '.dsh/skills/alpha');
  writeManual(dir, 'agents/skills/alpha');
  writeManual(dir, 'agents/skills/beta');
  writeManual(dir, 'agents/skills-user/direct');
  // 深层目录：递归通配发现若存在就会多出 nested 一项。
  writeManual(dir, 'agents/skills-user/deep/nested');
  return { dir, index: new SkillIndex(config, dir, () => 1700000000000) };
}

function writeManual(dir: string, rel: string): void {
  const target = path.join(dir, rel);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'SKILL.md'), '# 自制测试手册\n');
}

function cleanup(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

describe('M4 ctx.skills：四级优先级本地发现与 snapshot 重取', () => {
  it('宿主层 + scope 层四级优先级生效，同 id 由数值小的优先级胜出', () => {
    const { dir, index } = fixture();
    const skills = index.discover();
    const ids = skills.map((s) => s.id);
    expect(ids).toContain('alpha');
    expect(ids).toContain('beta');
    expect(ids).toContain('direct');
    expect(ids.filter((id) => id === 'alpha')).toHaveLength(1);
    const alpha = skills.find((s) => s.id === 'alpha');
    expect(alpha).toMatchObject({ priority: 100, scope: 'project-dsh', layer: 'host' });
    expect(skills.find((s) => s.id === 'beta')).toMatchObject({ priority: 200, layer: 'scope' });
    expect(skills.find((s) => s.id === 'direct')).toMatchObject({ priority: 500, layer: 'scope' });
    // 配置声明的自制手册优先于同 scope 目录发现，且不递归深层目录。
    expect(skills.find((s) => s.id === 'study-workflow')?.source).toBe('config');
    expect(ids).not.toContain('nested');
    expect(skills.map((s) => s.priority)).toEqual([...skills.map((s) => s.priority)].sort((a, b) => a - b));
    cleanup(dir);
  });

  it('不做递归通配发现：深层 SKILL.md 不进入索引', () => {
    const { dir, index } = fixture();
    const snapshot = index.snapshot();
    expect(snapshot.skills.some((s) => s.path.includes('deep/nested'))).toBe(false);
    expect(snapshot.skills.some((s) => s.scope === 'user-agents' && s.id === 'direct')).toBe(true);
    expect(snapshot.diffIncluded).toBe(false);
    expect(snapshot.version).toBe(1);
    cleanup(dir);
  });

  it('skills/change 不带 diff，消费方必须重新 snapshot() 重取', () => {
    const { dir, index } = fixture();
    const before = index.snapshot();
    const notice = index.change();
    expect(notice).toEqual({ changed: true });
    expect('diff' in notice).toBe(false);
    const after = index.snapshot();
    expect(after.version).toBe(before.version + 1);
    expect(after.changedAt).toBe(1700000000000);
    expect(after.diffIncluded).toBe(false);
    expect(before.version).toBe(1);
    // 旧快照不含新通知：以 version 变化作为「须重取」的唯一凭据。
    expect(after.version === before.version).toBe(false);
    cleanup(dir);
  });
});
