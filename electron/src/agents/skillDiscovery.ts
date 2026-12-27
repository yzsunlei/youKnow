/**
 * ctx.skills 宿主层 + scope 层四级优先级的本地发现与 snapshot()。
 * 纪律：只扫描每个 scope 目录的下一层 <name>/SKILL.md，不做递归通配发现；
 * skills/change 不带 diff，消费方必须自行 snapshot() 重取。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { SkillLayer } from './agentConfig.js';
import type { AgentConfig } from './agentConfig.js';

export interface DiscoveredSkill {
  id: string;
  scope: string;
  layer: SkillLayer;
  priority: number;
  path: string;
  enabled: boolean;
  source: 'config' | 'local';
}

export interface SkillSnapshot {
  version: number;
  skills: DiscoveredSkill[];
  changedAt: number | null;
  /** 永远不带 diff：变更只发通知，内容一律重新 snapshot()。 */
  diffIncluded: false;
}

const ID_RE = /^[a-z][a-z0-9-]*$/;

/** 单层发现：只看直接子目录里的 SKILL.md；深层目录不进入扫描。 */
function discoverScope(dir: string, scopeId: string, layer: SkillLayer, priority: number): DiscoveredSkill[] {
  if (!fs.existsSync(dir)) return [];
  const out: DiscoveredSkill[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue;
    const manual = path.join(dir, entry.name, 'SKILL.md');
    if (!fs.existsSync(manual)) continue;
    out.push({
      id: entry.name, scope: scopeId, layer, priority,
      path: path.join(scopeId, entry.name, 'SKILL.md').split(path.sep).join('/'),
      enabled: true, source: 'local',
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export class SkillIndex {
  private version = 1;
  private changedAt: number | null = null;

  constructor(
    private readonly config: AgentConfig,
    private readonly root: string,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** 按四级 scope 优先级（数字小者胜）合并：配置声明的自制手册 + 各 scope 目录单层发现。 */
  discover(): DiscoveredSkill[] {
    const byId = new Map<string, DiscoveredSkill>();
    const ordered = [...this.config.skillScopes].sort((a, b) => a.priority - b.priority);
    // 先放低优先级，再让高优先级覆盖；同一 scope 内配置声明优先于目录发现。
    for (const scope of [...ordered].reverse()) {
      const local = discoverScope(path.join(this.root, scope.path), scope.id, scope.layer, scope.priority);
      for (const skill of local) byId.set(skill.id, skill);
    }
    for (const scope of ordered) {
      for (const skill of this.config.skills.filter((s) => s.scope === scope.id)) {
        byId.set(skill.id, {
          id: skill.id, scope: scope.id, layer: scope.layer, priority: scope.priority,
          path: skill.path, enabled: skill.enabled, source: 'config',
        });
      }
    }
    return [...byId.values()].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  }

  snapshot(): SkillSnapshot {
    return { version: this.version, skills: this.discover(), changedAt: this.changedAt, diffIncluded: false };
  }

  /** skills/change 只发无 diff 通知；version 递增，旧快照即视为过期。 */
  change(): { changed: true } {
    this.version += 1;
    this.changedAt = this.now();
    return { changed: true };
  }
}
