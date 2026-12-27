-- v004 Agent / Skill / 设置 / 分组
CREATE TABLE agent_profiles (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL,
  prompt TEXT, model TEXT, skills_json TEXT, tools_json TEXT, created_at INTEGER
);
CREATE TABLE skill_index (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, path TEXT NOT NULL,
  priority INTEGER NOT NULL, enabled INTEGER DEFAULT 1, created_at INTEGER
);
CREATE TABLE settings (
  key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER
);
