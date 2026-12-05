CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'text',
  source TEXT NOT NULL DEFAULT 'local',
  url TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  ua TEXT NOT NULL DEFAULT '',
  merge_sources TEXT NOT NULL DEFAULT '',
  ignore_failed_remote INTEGER NOT NULL DEFAULT 0,
  source_type TEXT NOT NULL DEFAULT '',
  source_name TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT '',
  sub_info_url TEXT NOT NULL DEFAULT '',
  process_json TEXT NOT NULL DEFAULT '[]',
  display_name TEXT NOT NULL DEFAULT '',
  download INTEGER NOT NULL DEFAULT 0,
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- SQLite cannot alter a CHECK constraint, so grants and recycle bin are rebuilt to accept 'file'.
CREATE TABLE download_grants_rebuilt (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('source', 'collection', 'file')),
  resource_id TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  expires_at INTEGER,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT INTO download_grants_rebuilt
  (id, token_hash, resource_type, resource_id, target, expires_at, enabled, created_at, updated_at)
SELECT id, token_hash, resource_type, resource_id, target, expires_at, enabled, created_at, updated_at
FROM download_grants;

DROP TABLE download_grants;
ALTER TABLE download_grants_rebuilt RENAME TO download_grants;

CREATE INDEX IF NOT EXISTS idx_download_grants_token_hash
ON download_grants(token_hash);

CREATE INDEX IF NOT EXISTS idx_download_grants_resource
ON download_grants(resource_type, resource_id);

CREATE TABLE recycle_bin_rebuilt (
  id TEXT PRIMARY KEY,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('source', 'collection', 'template', 'share', 'file')),
  resource_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  deleted_at INTEGER NOT NULL
);

INSERT INTO recycle_bin_rebuilt
  (id, resource_type, resource_id, snapshot_json, deleted_at)
SELECT id, resource_type, resource_id, snapshot_json, deleted_at
FROM recycle_bin;

DROP TABLE recycle_bin;
ALTER TABLE recycle_bin_rebuilt RENAME TO recycle_bin;

CREATE INDEX IF NOT EXISTS idx_recycle_bin_deleted_at
ON recycle_bin(deleted_at DESC);
