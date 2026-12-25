CREATE TABLE IF NOT EXISTS cloud_sync_configs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('webdav', 's3')),
  category TEXT NOT NULL CHECK (category IN ('bettbox', 'flclash', 'v2rayng')),
  url TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  password TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cloud_sync_configs_category
ON cloud_sync_configs(category);
