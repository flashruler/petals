CREATE TABLE IF NOT EXISTS issues (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY NOT NULL,
  issue_id TEXT NOT NULL REFERENCES issues(id),
  status TEXT NOT NULL,
  current_stage_id TEXT,
  thread_id TEXT,
  worktree_branch TEXT NOT NULL,
  created_at TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS runs_created_at_idx ON runs(created_at);
CREATE TABLE IF NOT EXISTS run_events (
  run_id TEXT NOT NULL REFERENCES runs(id),
  seq INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (run_id, seq)
);
CREATE TABLE IF NOT EXISTS fake_threads (
  project_id TEXT NOT NULL,
  branch TEXT NOT NULL,
  thread_id TEXT NOT NULL UNIQUE,
  PRIMARY KEY (project_id, branch)
);
CREATE TABLE IF NOT EXISTS fake_deliveries (
  delivery_key TEXT PRIMARY KEY NOT NULL,
  thread_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  reply_text TEXT NOT NULL,
  pending_request INTEGER NOT NULL DEFAULT 0,
  failed TEXT
);
CREATE TABLE IF NOT EXISTS fake_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  method TEXT NOT NULL,
  delivery_key TEXT
);
