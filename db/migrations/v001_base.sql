-- v001 工作区 / 资料 / 笔记 / 会话索引 / 模型调用 / 迁移版本
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, root_path TEXT NOT NULL,
  is_active INTEGER DEFAULT 0, created_at INTEGER, updated_at INTEGER
);
CREATE TABLE source_files (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  kind TEXT NOT NULL, title TEXT NOT NULL, path TEXT, content_hash TEXT,
  license_note TEXT, created_at INTEGER
);
CREATE UNIQUE INDEX idx_source_hash ON source_files(workspace_id, content_hash);
CREATE TABLE document_chunks (
  id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES source_files(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, text TEXT NOT NULL, anchor TEXT, meta_json TEXT, created_at INTEGER
);
CREATE INDEX idx_chunk_source ON document_chunks(source_id, seq);
CREATE TABLE notes (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL,
  body TEXT NOT NULL, session_id TEXT, created_at INTEGER, updated_at INTEGER
);
CREATE TABLE session_index (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL,
  session_id TEXT NOT NULL, dsh_version TEXT NOT NULL, profile TEXT NOT NULL,
  log_path TEXT, log_fingerprint TEXT, event_count INTEGER DEFAULT 0,
  last_seq INTEGER, synced_at INTEGER, created_at INTEGER
);
CREATE UNIQUE INDEX idx_session_id ON session_index(session_id);
CREATE TABLE model_calls (
  id TEXT PRIMARY KEY, session_id TEXT, purpose TEXT NOT NULL,
  model_name TEXT NOT NULL, tokens_in INTEGER, tokens_out INTEGER,
  cache_hit INTEGER DEFAULT 0, cost_micro INTEGER, created_at INTEGER
);
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
  target TEXT, detail_json TEXT, created_at INTEGER
);
CREATE TABLE schema_migrations (
  version TEXT PRIMARY KEY, applied_at INTEGER
);
