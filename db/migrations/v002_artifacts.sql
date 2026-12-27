-- v002 创作产物 / 提示词版本 / 用量聚合
CREATE TABLE artifacts (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, tool_id TEXT NOT NULL,
  schema_version TEXT NOT NULL, content_json TEXT NOT NULL,
  session_id TEXT, preview_key TEXT, created_at INTEGER
);
CREATE INDEX idx_artifact_tool ON artifacts(tool_id, created_at);
CREATE TABLE prompt_versions (
  id TEXT PRIMARY KEY, tool_id TEXT, purpose TEXT NOT NULL,
  version INTEGER NOT NULL, body TEXT NOT NULL, params_json TEXT, created_at INTEGER
);
CREATE TABLE usage_daily (
  day TEXT NOT NULL, model TEXT NOT NULL, purpose TEXT NOT NULL,
  tokens_in INTEGER DEFAULT 0, tokens_out INTEGER DEFAULT 0,
  cost_micro INTEGER DEFAULT 0, PRIMARY KEY(day, model, purpose)
);
