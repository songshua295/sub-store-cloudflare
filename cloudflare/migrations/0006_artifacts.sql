CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source TEXT NOT NULL,
  target TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  upload INTEGER NOT NULL DEFAULT 1,
  url TEXT NOT NULL DEFAULT '',
  synced_at INTEGER,
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
