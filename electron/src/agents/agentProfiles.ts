/** Agent 配置的业务库落点：内置 Agent 只追加同步、自定义 Agent 单事务写入、列表只读视图。 */
import { withTransaction, type DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import type { AgentConfig, BuiltinAgentConfig } from './agentConfig.js';
import { validateAgentProfile } from './agentConfig.js';

interface AgentRow {
  id: string; workspace_id: string; name: string; prompt: string;
  model: string; skills_json: string; tools_json: string; created_at: number | null;
}

export interface AgentProfileView {
  id: string; name: string; prompt: string; model: string; skills: string[]; tools: string[];
  builtin: boolean; createdAt: number | null;
}

function parseArray(text: string): string[] {
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}

function toView(row: AgentRow, builtinIds: Set<string>): AgentProfileView {
  return {
    id: row.id, name: row.name, prompt: row.prompt, model: row.model,
    skills: parseArray(row.skills_json), tools: parseArray(row.tools_json),
    builtin: builtinIds.has(row.id), createdAt: row.created_at,
  };
}

/** 自制内置 Agent 只追加同步到 agent_profiles；已有条目被改写即拒绝，与提示词版本纪律一致。 */
export function syncBuiltinAgents(db: DbLike, agents: readonly BuiltinAgentConfig[], now = Date.now()): void {
  for (const agent of agents) {
    const existing = db.prepare('SELECT name, prompt, model, skills_json, tools_json FROM agent_profiles WHERE id = ?')
      .get(agent.id) as Pick<AgentRow, 'name' | 'prompt' | 'model' | 'skills_json' | 'tools_json'> | undefined;
    const skills = JSON.stringify(agent.skills);
    const tools = JSON.stringify(agent.tools);
    if (!existing) {
      db.prepare('INSERT INTO agent_profiles (id, workspace_id, name, prompt, model, skills_json, tools_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(agent.id, 'default', agent.name, agent.prompt, agent.model, skills, tools, now);
    } else if (existing.name !== agent.name || existing.prompt !== agent.prompt || existing.model !== agent.model
      || existing.skills_json !== skills || existing.tools_json !== tools) {
      throw new AppError('INVALID_ARGUMENT', `内置 Agent 已有版本被改写：${agent.id}`);
    }
  }
}

export function enabledSkillIds(db: DbLike): string[] {
  return (db.prepare('SELECT id FROM skill_index WHERE enabled = 1').all() as { id: string }[]).map((r) => r.id);
}

export interface SaveAgentResult {
  agentId: string;
  name: string;
  skills: string[];
  tools: string[];
  written: true;
}

/** 自定义 Agent：校验在写库之前；skills / tools 只认业务库与配置白名单，失败不写半成品。 */
export function saveAgentProfile(db: DbLike, config: AgentConfig, raw: unknown, now = Date.now()): SaveAgentResult {
  const input = validateAgentProfile(raw);
  if (config.builtinAgents.some((a) => a.id === input.id)) {
    throw new AppError('INVALID_ARGUMENT', `Agent id 与内置 Agent 冲突：${input.id}`);
  }
  const skills = enabledSkillIds(db);
  for (const id of input.skills) {
    if (!skills.includes(id)) throw new AppError('INVALID_ARGUMENT', `Skill 未登记或未启用：${id}`);
  }
  for (const id of input.tools) {
    if (!config.bindableTools.includes(id)) throw new AppError('INVALID_ARGUMENT', `工具未登记：${id}`);
  }
  const row = db.prepare('SELECT id FROM agent_profiles WHERE id = ?').get(input.id);
  if (row) throw new AppError('INVALID_ARGUMENT', `Agent 已存在：${input.id}`);
  withTransaction(db, () => {
    db.prepare('INSERT INTO agent_profiles (id, workspace_id, name, prompt, model, skills_json, tools_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(input.id, 'default', input.name, input.prompt, input.model,
        JSON.stringify(input.skills), JSON.stringify(input.tools), now);
  });
  return { agentId: input.id, name: input.name, skills: input.skills, tools: input.tools, written: true };
}

export function listAgentProfiles(db: DbLike, config: AgentConfig, workspaceId = 'default'): AgentProfileView[] {
  const rows = db.prepare('SELECT * FROM agent_profiles WHERE workspace_id = ? ORDER BY created_at, id')
    .all(workspaceId) as AgentRow[];
  const builtinIds = new Set(config.builtinAgents.map((a) => a.id));
  return rows.map((r) => toView(r, builtinIds));
}

export function agentProfileCount(db: DbLike): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM agent_profiles').get() as { n: number }).n;
}
