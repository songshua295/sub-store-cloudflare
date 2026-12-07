CREATE TABLE IF NOT EXISTS platforms (
  id TEXT PRIMARY KEY,
  value_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

ALTER TABLE artifacts ADD COLUMN platform_id TEXT NOT NULL DEFAULT '';
