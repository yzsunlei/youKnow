-- v003 知识库 / 页面 / 提案
CREATE TABLE kb_books (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL,
  created_at INTEGER
);
CREATE TABLE kb_pages (
  id TEXT PRIMARY KEY, book_id TEXT NOT NULL REFERENCES kb_books(id) ON DELETE CASCADE,
  title TEXT NOT NULL, body TEXT NOT NULL, source_ids_json TEXT NOT NULL,
  passage_ids_json TEXT NOT NULL, updated_at INTEGER
);
CREATE TABLE kb_proposals (
  id TEXT PRIMARY KEY, page_id TEXT NOT NULL, patch_json TEXT NOT NULL,
  source_ids_json TEXT NOT NULL, passage_ids_json TEXT NOT NULL,
  status TEXT DEFAULT 'pending', reason TEXT, decided_at INTEGER, created_at INTEGER
);
CREATE INDEX idx_proposal_status ON kb_proposals(status, created_at);
