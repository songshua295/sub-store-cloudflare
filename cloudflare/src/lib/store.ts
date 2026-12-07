import {
  BUILTIN_TEMPLATE_IDS,
  BUILTIN_TEMPLATES,
  DEFAULT_TEMPLATE_CONFIG,
  DEFAULT_TEMPLATE_ID,
} from "./defaults";
import { assertD1TextSize } from "./limits";
import { normalizeTargetAlias } from "./targets";
import type {
  AppSettings,
  AppConfig,
  ArtifactRecord,
  CollectionRecord,
  FileProcessRule,
  FileRecord,
  FilterRule,
  SourceRecord,
  SubscriptionCollection,
  SubscriptionSource,
  SubscriptionTarget,
  SyncPlatformRecord,
  TemplateRecord,
} from "../types";

type JsonObject = Record<string, unknown>;

type SourceRow = {
  id: string;
  name: string;
  type: string;
  url: string;
  content: string;
  enabled: number;
  filters_json: string;
  meta_json?: string;
  created_at: number;
  updated_at: number;
};

type CollectionRow = {
  id: string;
  name: string;
  source_ids_json: string;
  filters_json: string;
  template_id: string;
  ignore_failed: number;
  enabled: number;
  meta_json?: string;
  created_at: number;
  updated_at: number;
};

type TemplateRow = {
  id: string;
  name: string;
  target: string;
  config_json: string;
  created_at: number;
  updated_at: number;
};

type FileRow = {
  id: string;
  name: string;
  type: string;
  source: string;
  url: string;
  content: string;
  ua: string;
  merge_sources: string;
  ignore_failed_remote: number;
  source_type: string;
  source_name: string;
  mode: string;
  sub_info_url: string;
  sub_info_ua?: string;
  remark?: string;
  tag_json?: string;
  icon?: string;
  is_icon_color?: number;
  process_json: string;
  display_name: string;
  download: number;
  meta_json?: string;
  created_at: number;
  updated_at: number;
};

type SettingsRow = {
  id: string;
  value_json: string;
  updated_at: number;
};

const SETTINGS_ID = "default";

export class StorageImportError extends Error {}

export async function getAppConfig(env: SubStoreEnv): Promise<AppConfig> {
  const [sources, collections, templates, settings, artifacts] = await Promise.all([
    listSources(env),
    listCollections(env),
    listTemplates(env),
    readSettings(env),
    listArtifacts(env),
  ]);
  return { sources, collections, templates, settings, artifacts };
}

export async function listSources(env: SubStoreEnv) {
  const rows = await env.DB.prepare("SELECT * FROM sources ORDER BY created_at ASC").all<SourceRow>();
  return rows.results.map(sourceFromRow);
}

/** Lightweight id/name listing that avoids loading every source's content. */
export async function listSourceNames(env: SubStoreEnv) {
  const rows = await env.DB.prepare("SELECT id, name FROM sources").all<{ id: string; name: string }>();
  return rows.results;
}

export async function sortSources(env: SubStoreEnv, ids: string[]) {
  const now = Date.now();
  const statements = ids.map((id, index) =>
    env.DB.prepare("UPDATE sources SET created_at = ?, updated_at = ? WHERE id = ?").bind(now + index, now, id),
  );
  if (statements.length > 0) await env.DB.batch(statements);
  return listSources(env);
}

export async function upsertSource(env: SubStoreEnv, input: Partial<SourceRecord>) {
  const { source, statement } = await prepareSourceUpsert(env, input);
  await statement.run();
  return source;
}

/** Builds the upsert without running it so callers can run it inside a larger D1 batch. */
export async function prepareSourceUpsert(env: SubStoreEnv, input: Partial<SourceRecord>, options: { createdAt?: number } = {}) {
  const now = Date.now();
  const id = toId(input.id || input.name || "source");
  const existing = await getSource(env, id);
  const source: SourceRecord = {
    id,
    name: stringValue(input.name, existing?.name || id),
    type: input.type === "local" ? "local" : "remote",
    url: stringValue(input.url, existing?.url || ""),
    content: stringValue(input.content, existing?.content || ""),
    enabled: input.enabled ?? existing?.enabled ?? true,
    filters: normalizeFilters(input.filters || existing?.filters || []),
    meta: normalizeMeta(input.meta, existing?.meta),
    createdAt: existing?.createdAt || options.createdAt || now,
    updatedAt: now,
  };
  return { source, statement: sourceUpsertStatement(env, source) };
}

function sourceUpsertStatement(env: SubStoreEnv, source: SourceRecord) {
  const filtersJson = JSON.stringify(source.filters);
  const metaJson = JSON.stringify(source.meta);
  assertD1TextSize(source.content, "Source content");
  assertD1TextSize(source.url, "Source url");
  assertD1TextSize(filtersJson, "Source filters");
  assertD1TextSize(metaJson, "Source meta");
  return env.DB.prepare(
    `INSERT INTO sources (id, name, type, url, content, enabled, filters_json, meta_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       type = excluded.type,
       url = excluded.url,
       content = excluded.content,
       enabled = excluded.enabled,
       filters_json = excluded.filters_json,
       meta_json = excluded.meta_json,
       updated_at = excluded.updated_at`,
  ).bind(
    source.id,
    source.name,
    source.type,
    source.url,
    source.content,
    boolInt(source.enabled),
    filtersJson,
    metaJson,
    source.createdAt,
    source.updatedAt,
  );
}

export async function getSource(env: SubStoreEnv, id: string) {
  const row = await env.DB.prepare("SELECT * FROM sources WHERE id = ?").bind(id).first<SourceRow>();
  return row ? sourceFromRow(row) : undefined;
}

export async function listCollections(env: SubStoreEnv) {
  const rows = await env.DB.prepare("SELECT * FROM collections ORDER BY created_at ASC").all<CollectionRow>();
  return rows.results.map(collectionFromRow);
}

export async function sortCollections(env: SubStoreEnv, ids: string[]) {
  const now = Date.now();
  const statements = ids.map((id, index) =>
    env.DB.prepare("UPDATE collections SET created_at = ?, updated_at = ? WHERE id = ?").bind(now + index, now, id),
  );
  if (statements.length > 0) await env.DB.batch(statements);
  return listCollections(env);
}

export async function upsertCollection(env: SubStoreEnv, input: Partial<CollectionRecord>) {
  const { collection, statement } = await prepareCollectionUpsert(env, input);
  await statement.run();
  return collection;
}

/** Builds the upsert without running it so callers can run it inside a larger D1 batch. */
export async function prepareCollectionUpsert(env: SubStoreEnv, input: Partial<CollectionRecord>, options: { createdAt?: number } = {}) {
  const now = Date.now();
  const id = toId(input.id || input.name || "collection");
  const existing = await getCollection(env, id);
  const collection: CollectionRecord = {
    id,
    name: stringValue(input.name, existing?.name || id),
    sourceIds: stringArray(input.sourceIds || existing?.sourceIds || []),
    filters: normalizeFilters(input.filters || existing?.filters || []),
    templateId: stringValue(input.templateId, existing?.templateId || DEFAULT_TEMPLATE_ID),
    ignoreFailed: input.ignoreFailed ?? existing?.ignoreFailed ?? true,
    enabled: input.enabled ?? existing?.enabled ?? true,
    meta: normalizeMeta(input.meta, existing?.meta),
    createdAt: existing?.createdAt || options.createdAt || now,
    updatedAt: now,
  };
  return { collection, statement: collectionUpsertStatement(env, collection) };
}

function collectionUpsertStatement(env: SubStoreEnv, collection: CollectionRecord) {
  const sourceIdsJson = JSON.stringify(collection.sourceIds);
  const filtersJson = JSON.stringify(collection.filters);
  const metaJson = JSON.stringify(collection.meta);
  assertD1TextSize(sourceIdsJson, "Collection sourceIds");
  assertD1TextSize(filtersJson, "Collection filters");
  assertD1TextSize(metaJson, "Collection meta");
  return env.DB.prepare(
    `INSERT INTO collections (id, name, source_ids_json, filters_json, template_id, ignore_failed, enabled, meta_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       source_ids_json = excluded.source_ids_json,
       filters_json = excluded.filters_json,
       template_id = excluded.template_id,
       ignore_failed = excluded.ignore_failed,
       enabled = excluded.enabled,
       meta_json = excluded.meta_json,
       updated_at = excluded.updated_at`,
  ).bind(
    collection.id,
    collection.name,
    sourceIdsJson,
    filtersJson,
    collection.templateId,
    boolInt(collection.ignoreFailed),
    boolInt(collection.enabled),
    metaJson,
    collection.createdAt,
    collection.updatedAt,
  );
}

export async function getCollection(env: SubStoreEnv, id: string) {
  const row = await env.DB.prepare("SELECT * FROM collections WHERE id = ?").bind(id).first<CollectionRow>();
  return row ? collectionFromRow(row) : undefined;
}

export async function listFiles(env: SubStoreEnv) {
  const rows = await env.DB.prepare("SELECT * FROM files ORDER BY created_at ASC").all<FileRow>();
  return rows.results.map(fileFromRow);
}

export async function sortFiles(env: SubStoreEnv, ids: string[]) {
  const now = Date.now();
  const statements = ids.map((id, index) =>
    env.DB.prepare("UPDATE files SET created_at = ?, updated_at = ? WHERE id = ?").bind(now + index, now, id),
  );
  if (statements.length > 0) await env.DB.batch(statements);
  return listFiles(env);
}

export async function upsertFile(env: SubStoreEnv, input: Partial<FileRecord>) {
  const { file, statement } = await prepareFileUpsert(env, input);
  await statement.run();
  return file;
}

/** Builds the upsert without running it so callers can run it inside a larger D1 batch. */
export async function prepareFileUpsert(env: SubStoreEnv, input: Partial<FileRecord>, options: { createdAt?: number } = {}) {
  const now = Date.now();
  const id = toId(input.id || input.name || "file");
  const existing = await getFile(env, id);
  const file: FileRecord = {
    id,
    name: stringValue(input.name, existing?.name || id),
    type: input.type === "mihomoConfig" ? "mihomoConfig" : "text",
    source: input.source === "remote" ? "remote" : "local",
    url: stringValue(input.url, existing?.url || ""),
    content: stringValue(input.content, existing?.content || ""),
    ua: stringValue(input.ua, existing?.ua || ""),
    mergeSources: input.mergeSources === "localFirst" || input.mergeSources === "remoteFirst" ? input.mergeSources : "",
    ignoreFailedRemote: input.ignoreFailedRemote ?? existing?.ignoreFailedRemote ?? false,
    sourceType: stringValue(input.sourceType, existing?.sourceType || ""),
    sourceName: stringValue(input.sourceName, existing?.sourceName || ""),
    mode: stringValue(input.mode, existing?.mode || ""),
    subInfoUrl: stringValue(input.subInfoUrl, existing?.subInfoUrl || ""),
    subInfoUa: stringValue(input.subInfoUa, existing?.subInfoUa || ""),
    remark: stringValue(input.remark, existing?.remark || ""),
    tag: normalizeStringList(input.tag ?? existing?.tag),
    icon: stringValue(input.icon, existing?.icon || ""),
    isIconColor: input.isIconColor ?? existing?.isIconColor ?? true,
    process: normalizeProcess(input.process || existing?.process || []),
    displayName: stringValue(input.displayName, existing?.displayName || ""),
    download: input.download ?? existing?.download ?? false,
    meta: normalizeMeta(input.meta, existing?.meta),
    createdAt: existing?.createdAt || options.createdAt || now,
    updatedAt: now,
  };
  return { file, statement: fileUpsertStatement(env, file) };
}

function fileUpsertStatement(env: SubStoreEnv, file: FileRecord) {
  const processJson = JSON.stringify(file.process);
  const metaJson = JSON.stringify(file.meta);
  const tagJson = JSON.stringify(file.tag);
  assertD1TextSize(file.content, "File content");
  assertD1TextSize(file.url, "File url");
  assertD1TextSize(processJson, "File process");
  assertD1TextSize(metaJson, "File meta");
  return env.DB.prepare(
    `INSERT INTO files (id, name, type, source, url, content, ua, merge_sources, ignore_failed_remote, source_type, source_name, mode, sub_info_url, sub_info_ua, remark, tag_json, icon, is_icon_color, process_json, display_name, download, meta_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       type = excluded.type,
       source = excluded.source,
       url = excluded.url,
       content = excluded.content,
       ua = excluded.ua,
       merge_sources = excluded.merge_sources,
       ignore_failed_remote = excluded.ignore_failed_remote,
       source_type = excluded.source_type,
       source_name = excluded.source_name,
       mode = excluded.mode,
       sub_info_url = excluded.sub_info_url,
       sub_info_ua = excluded.sub_info_ua,
       remark = excluded.remark,
       tag_json = excluded.tag_json,
       icon = excluded.icon,
       is_icon_color = excluded.is_icon_color,
       process_json = excluded.process_json,
       display_name = excluded.display_name,
       download = excluded.download,
       meta_json = excluded.meta_json,
       updated_at = excluded.updated_at`,
  ).bind(
    file.id,
    file.name,
    file.type,
    file.source,
    file.url,
    file.content,
    file.ua,
    file.mergeSources,
    boolInt(file.ignoreFailedRemote),
    file.sourceType,
    file.sourceName,
    file.mode,
    file.subInfoUrl,
    file.subInfoUa,
    file.remark,
    tagJson,
    file.icon,
    boolInt(file.isIconColor),
    processJson,
    file.displayName,
    boolInt(file.download),
    metaJson,
    file.createdAt,
    file.updatedAt,
  );
}

export async function getFile(env: SubStoreEnv, id: string) {
  const row = await env.DB.prepare("SELECT * FROM files WHERE id = ?").bind(id).first<FileRow>();
  return row ? fileFromRow(row) : undefined;
}

function fileFromRow(row: FileRow): FileRecord {
  return {
    id: row.id,
    name: row.name,
    type: row.type === "mihomoConfig" ? "mihomoConfig" : "text",
    source: row.source === "remote" ? "remote" : "local",
    url: row.url,
    content: row.content,
    ua: row.ua,
    mergeSources: row.merge_sources === "localFirst" || row.merge_sources === "remoteFirst" ? row.merge_sources : "",
    ignoreFailedRemote: Boolean(row.ignore_failed_remote),
    sourceType: row.source_type,
    sourceName: row.source_name,
    mode: row.mode,
    subInfoUrl: row.sub_info_url,
    subInfoUa: row.sub_info_ua || "",
    remark: row.remark || "",
    tag: normalizeStringList(parseJson(row.tag_json || "[]", [])),
    icon: row.icon || "",
    isIconColor: row.is_icon_color === undefined ? true : Boolean(row.is_icon_color),
    process: normalizeProcess(parseJson(row.process_json, [])),
    displayName: row.display_name,
    download: Boolean(row.download),
    meta: normalizeMeta(parseJson(row.meta_json || "{}", {})),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeProcess(value: unknown): FileProcessRule[] {
  return Array.isArray(value)
    ? (value.filter((item) => item && typeof item === "object" && !Array.isArray(item)) as FileProcessRule[])
    : [];
}

type ArtifactRow = {
  id: string;
  name: string;
  source_type: string;
  source: string;
  target: string;
  display_name: string;
  upload: number;
  channel?: string;
  platform_id?: string;
  url: string;
  synced_at: number | null;
  meta_json?: string;
  created_at: number;
  updated_at: number;
};

type PlatformRow = {
  id: string;
  value_json: string;
  created_at: number;
  updated_at: number;
};

export async function listArtifacts(env: SubStoreEnv) {
  const rows = await env.DB.prepare("SELECT * FROM artifacts ORDER BY created_at ASC").all<ArtifactRow>();
  return rows.results.map(artifactFromRow);
}

export async function getArtifact(env: SubStoreEnv, id: string) {
  const row = await env.DB.prepare("SELECT * FROM artifacts WHERE id = ?").bind(id).first<ArtifactRow>();
  return row ? artifactFromRow(row) : undefined;
}

export async function upsertArtifact(env: SubStoreEnv, input: Partial<ArtifactRecord>) {
  const { artifact, statement } = await prepareArtifactUpsert(env, input);
  await statement.run();
  return artifact;
}

/** Builds the upsert without running it so callers can run it inside a larger D1 batch. */
export async function prepareArtifactUpsert(env: SubStoreEnv, input: Partial<ArtifactRecord>, options: { createdAt?: number } = {}) {
  const now = Date.now();
  // Artifact ids double as remote filenames (Gist / S3), so they keep their original
  // case and unicode (e.g. Chinese) instead of going through the ASCII-only toId().
  const id = String(input.id || input.name || "artifact").trim().slice(0, 100) || "artifact";
  const existing = await getArtifact(env, id);
  const artifact: ArtifactRecord = {
    id,
    name: stringValue(input.name, existing?.name || id),
    sourceType: input.sourceType === "collection" || input.sourceType === "file" ? input.sourceType : "source",
    source: stringValue(input.source, existing?.source || ""),
    target: normalizeTargetValue(input.target || existing?.target || "mihomo"),
    displayName: stringValue(input.displayName, existing?.displayName || ""),
    upload: input.upload ?? existing?.upload ?? true,
    channel: input.channel === "s3" ? "s3" : input.channel === "gist" ? "gist" : existing?.channel === "s3" ? "s3" : "gist",
    platformId: stringValue(input.platformId, existing?.platformId || ""),
    url: stringValue(input.url, existing?.url || ""),
    syncedAt: input.syncedAt ?? existing?.syncedAt,
    meta: normalizeMeta(input.meta, existing?.meta),
    createdAt: existing?.createdAt || options.createdAt || now,
    updatedAt: now,
  };
  return { artifact, statement: artifactUpsertStatement(env, artifact) };
}

function artifactUpsertStatement(env: SubStoreEnv, artifact: ArtifactRecord) {
  const metaJson = JSON.stringify(artifact.meta);
  return env.DB.prepare(
    `INSERT INTO artifacts (id, name, source_type, source, target, display_name, upload, channel, platform_id, url, synced_at, meta_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       source_type = excluded.source_type,
       source = excluded.source,
       target = excluded.target,
       display_name = excluded.display_name,
       upload = excluded.upload,
       channel = excluded.channel,
       platform_id = excluded.platform_id,
       url = excluded.url,
       synced_at = excluded.synced_at,
       meta_json = excluded.meta_json,
       updated_at = excluded.updated_at`,
  ).bind(
    artifact.id,
    artifact.name,
    artifact.sourceType,
    artifact.source,
    artifact.target,
    artifact.displayName,
    boolInt(artifact.upload),
    artifact.channel,
    artifact.platformId,
    artifact.url,
    artifact.syncedAt ?? null,
    metaJson,
    artifact.createdAt,
    artifact.updatedAt,
  );
}

function artifactFromRow(row: ArtifactRow): ArtifactRecord {
  return {
    id: row.id,
    name: row.name,
    sourceType: row.source_type === "collection" || row.source_type === "file" ? row.source_type : "source",
    source: row.source,
    target: normalizeTargetValue(row.target),
    displayName: row.display_name,
    upload: Boolean(row.upload),
    channel: row.channel === "s3" ? "s3" : "gist",
    platformId: row.platform_id || "",
    url: row.url,
    syncedAt: row.synced_at ?? undefined,
    meta: normalizeMeta(parseJson(row.meta_json || "{}", {})),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function deleteArtifact(env: SubStoreEnv, id: string) {
  await env.DB.prepare("DELETE FROM artifacts WHERE id = ?").bind(id).run();
}

function artifactImportStatements(env: SubStoreEnv, artifacts: Partial<ArtifactRecord>[], now: number) {
  return artifacts.map((input, index) => {
    const id = String(input.id || input.name || "artifact").trim().slice(0, 100) || "artifact";
    return artifactUpsertStatement(env, {
      id,
      name: stringValue(input.name, id),
      sourceType: input.sourceType === "collection" || input.sourceType === "file" ? input.sourceType : "source",
      source: stringValue(input.source, ""),
      target: normalizeTargetValue(input.target || "mihomo"),
      displayName: stringValue(input.displayName, ""),
      upload: input.upload ?? true,
      channel: input.channel === "s3" ? "s3" : "gist",
      platformId: stringValue(input.platformId, ""),
      url: stringValue(input.url, ""),
      syncedAt: input.syncedAt,
      meta: normalizeMeta(input.meta),
      createdAt: now + index,
      updatedAt: now,
    });
  });
}

export async function listPlatforms(env: SubStoreEnv) {
  const rows = await env.DB.prepare("SELECT * FROM platforms ORDER BY created_at ASC").all<PlatformRow>();
  return rows.results.map(platformFromRow);
}

export async function getPlatform(env: SubStoreEnv, id: string) {
  const row = await env.DB.prepare("SELECT * FROM platforms WHERE id = ?").bind(id).first<PlatformRow>();
  return row ? platformFromRow(row) : undefined;
}

export async function upsertPlatform(env: SubStoreEnv, input: Partial<SyncPlatformRecord>) {
  const { platform, statement } = await preparePlatformUpsert(env, input);
  await statement.run();
  return platform;
}

export async function preparePlatformUpsert(env: SubStoreEnv, input: Partial<SyncPlatformRecord>, options: { createdAt?: number } = {}) {
  const now = Date.now();
  // Platform ids are user-facing labels (Chinese supported), same rules as artifact ids.
  const id = String(input.id || input.name || "platform").trim().slice(0, 100) || "platform";
  const existing = await getPlatform(env, id);
  const platform: SyncPlatformRecord = {
    id,
    name: stringValue(input.name, existing?.name || ""),
    type: input.type === "s3" ? "s3" : "gist",
    gistToken: stringValue(input.gistToken, existing?.gistToken || ""),
    githubApiUrl: stringValue(input.githubApiUrl, existing?.githubApiUrl || ""),
    s3Endpoint: stringValue(input.s3Endpoint, existing?.s3Endpoint || ""),
    s3Region: stringValue(input.s3Region, existing?.s3Region || ""),
    s3Bucket: stringValue(input.s3Bucket, existing?.s3Bucket || ""),
    s3AccessKeyId: stringValue(input.s3AccessKeyId, existing?.s3AccessKeyId || ""),
    s3SecretAccessKey: stringValue(input.s3SecretAccessKey, existing?.s3SecretAccessKey || ""),
    createdAt: existing?.createdAt || options.createdAt || now,
    updatedAt: now,
  };
  return { platform, statement: platformUpsertStatement(env, platform) };
}

function platformUpsertStatement(env: SubStoreEnv, platform: SyncPlatformRecord) {
  const valueJson = JSON.stringify({
    name: platform.name,
    type: platform.type,
    gistToken: platform.gistToken,
    githubApiUrl: platform.githubApiUrl,
    s3Endpoint: platform.s3Endpoint,
    s3Region: platform.s3Region,
    s3Bucket: platform.s3Bucket,
    s3AccessKeyId: platform.s3AccessKeyId,
    s3SecretAccessKey: platform.s3SecretAccessKey,
  });
  return env.DB.prepare(
    `INSERT INTO platforms (id, value_json, created_at, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  ).bind(platform.id, valueJson, platform.createdAt, platform.updatedAt);
}

function platformFromRow(row: PlatformRow): SyncPlatformRecord {
  const value = parseJson(row.value_json || "{}", {}) as Record<string, unknown>;
  return {
    id: row.id,
    name: typeof value.name === "string" ? value.name : "",
    type: value.type === "s3" ? "s3" : "gist",
    gistToken: typeof value.gistToken === "string" ? value.gistToken : "",
    githubApiUrl: typeof value.githubApiUrl === "string" ? value.githubApiUrl : "",
    s3Endpoint: typeof value.s3Endpoint === "string" ? value.s3Endpoint : "",
    s3Region: typeof value.s3Region === "string" ? value.s3Region : "",
    s3Bucket: typeof value.s3Bucket === "string" ? value.s3Bucket : "",
    s3AccessKeyId: typeof value.s3AccessKeyId === "string" ? value.s3AccessKeyId : "",
    s3SecretAccessKey: typeof value.s3SecretAccessKey === "string" ? value.s3SecretAccessKey : "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function deletePlatform(env: SubStoreEnv, id: string) {
  await env.DB.prepare("DELETE FROM platforms WHERE id = ?").bind(id).run();
}

function platformImportStatements(env: SubStoreEnv, platforms: Partial<SyncPlatformRecord>[], now: number) {
  return platforms.map((input, index) => {
    const id = String(input.id || input.name || "platform").trim().slice(0, 100) || "platform";
    return platformUpsertStatement(env, {
      id,
      name: stringValue(input.name, ""),
      type: input.type === "s3" ? "s3" : "gist",
      gistToken: stringValue(input.gistToken, ""),
      githubApiUrl: stringValue(input.githubApiUrl, ""),
      s3Endpoint: stringValue(input.s3Endpoint, ""),
      s3Region: stringValue(input.s3Region, ""),
      s3Bucket: stringValue(input.s3Bucket, ""),
      s3AccessKeyId: stringValue(input.s3AccessKeyId, ""),
      s3SecretAccessKey: stringValue(input.s3SecretAccessKey, ""),
      createdAt: now + index,
      updatedAt: now,
    });
  });
}

export async function listTemplates(env: SubStoreEnv) {
  const rows = await env.DB.prepare("SELECT * FROM templates ORDER BY created_at ASC").all<TemplateRow>();
  const custom = rows.results
    .filter((row) => !BUILTIN_TEMPLATE_IDS.has(row.id))
    .map(templateFromRow);
  return [...BUILTIN_TEMPLATES.map(builtinTemplateRecord), ...custom];
}

export async function upsertTemplate(env: SubStoreEnv, input: Partial<TemplateRecord>) {
  const { template, statement } = await prepareTemplateUpsert(env, input);
  await statement.run();
  return template;
}

/** Builds the upsert without running it so callers can run it inside a larger D1 batch. */
export async function prepareTemplateUpsert(env: SubStoreEnv, input: Partial<TemplateRecord>, options: { createdAt?: number } = {}) {
  const now = Date.now();
  const id = toId(input.id || input.name || "template");
  if (BUILTIN_TEMPLATE_IDS.has(id)) throw new Error("Built-in templates cannot be modified");
  const existing = await getTemplate(env, id);
  const template: TemplateRecord = {
    id,
    name: stringValue(input.name, existing?.name || id),
    target: normalizeTargetValue(input.target || existing?.target || "mihomo"),
    config: parseConfig(input.config || existing?.config || DEFAULT_TEMPLATE_CONFIG),
    createdAt: existing?.createdAt || options.createdAt || now,
    updatedAt: now,
  };
  return { template, statement: templateUpsertStatement(env, template) };
}

function templateUpsertStatement(env: SubStoreEnv, template: TemplateRecord) {
  const configJson = JSON.stringify(template.config);
  assertD1TextSize(configJson, "Template config");
  return env.DB.prepare(
    `INSERT INTO templates (id, name, target, config_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       target = excluded.target,
       config_json = excluded.config_json,
       updated_at = excluded.updated_at`,
  ).bind(template.id, template.name, template.target, configJson, template.createdAt, template.updatedAt);
}

export async function getTemplate(env: SubStoreEnv, id: string) {
  const builtin = BUILTIN_TEMPLATES.find((template) => template.id === id);
  if (builtin) return builtinTemplateRecord(builtin);
  const row = await env.DB.prepare("SELECT * FROM templates WHERE id = ?").bind(id).first<TemplateRow>();
  return row ? templateFromRow(row) : undefined;
}

export async function getSettings(env: SubStoreEnv): Promise<AppSettings> {
  return readSettings(env);
}

async function readSettings(env: SubStoreEnv): Promise<AppSettings> {
  const row = await env.DB.prepare("SELECT * FROM app_settings WHERE id = ?").bind(SETTINGS_ID).first<SettingsRow>();
  return normalizeMeta(parseJson(row?.value_json || "{}", {}));
}

export async function updateSettings(env: SubStoreEnv, next: AppSettings) {
  const now = Date.now();
  const current = await readSettings(env);
  const settings = mergeDeep(current, next);
  await env.DB.prepare(
    `INSERT INTO app_settings (id, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`,
  )
    .bind(SETTINGS_ID, JSON.stringify(settings), now)
    .run();
  return settings;
}

export async function exportStorage(env: SubStoreEnv) {
  const config = await getAppConfig(env);
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: config.settings || {},
    sources: config.sources,
    collections: config.collections,
    templates: config.templates.filter((template) => !BUILTIN_TEMPLATE_IDS.has(template.id)),
    files: await listFiles(env),
    artifacts: await listArtifacts(env),
    platforms: await listPlatforms(env),
  };
}

export async function importStorage(env: SubStoreEnv, input: unknown) {
  const payload = normalizeStoragePayload(input);
  const now = Date.now();
  const settings = mergeDeep(await readSettings(env), payload.settings);
  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO app_settings (id, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    ).bind(SETTINGS_ID, JSON.stringify(settings), now),
    ...sourceImportStatements(env, payload.sources, now),
    ...templateImportStatements(env, payload.templates, now),
    ...collectionImportStatements(env, payload.collections, now),
    ...fileImportStatements(env, payload.files, now),
    ...artifactImportStatements(env, payload.artifacts, now),
    ...platformImportStatements(env, payload.platforms, now),
  ];
  await env.DB.batch(statements);
  return {
    restored: true,
    sources: payload.sources.length,
    collections: payload.collections.length,
    templates: payload.templates.length,
    files: payload.files.length,
    artifacts: payload.artifacts.length,
    platforms: payload.platforms.length,
  };
}

/**
 * Loads sources for a subscription build. With explicit `sourceIds` only the matching rows are read
 * (by id or name, like the build-time lookup), still in created order.
 */
export async function getSubscriptionSources(env: SubStoreEnv, sourceIds: string[] = []): Promise<SubscriptionSource[]> {
  if (sourceIds.length === 0) return (await listSources(env)).map(sourceToSubscription);
  const idsJson = JSON.stringify(sourceIds);
  const rows = await env.DB.prepare(
    `SELECT * FROM sources
     WHERE id IN (SELECT value FROM json_each(?1)) OR name IN (SELECT value FROM json_each(?1))
     ORDER BY created_at ASC`,
  ).bind(idsJson).all<SourceRow>();
  return rows.results.map((row) => sourceToSubscription(sourceFromRow(row)));
}

export function sourceToSubscription(source: SourceRecord): SubscriptionSource {
  return {
    id: source.id,
    name: source.name,
    type: source.type,
    url: source.url,
    content: source.content,
    filters: source.filters,
    enabled: source.enabled,
    meta: source.meta,
  };
}

export async function getSubscriptionCollection(env: SubStoreEnv, id: string): Promise<SubscriptionCollection | undefined> {
  const collection = await getCollection(env, id);
  if (!collection || !collection.enabled) return undefined;
  return collectionToSubscription(collection);
}

export async function getRoutingTemplate(env: SubStoreEnv, id: string | undefined) {
  const template = await getTemplate(env, id || DEFAULT_TEMPLATE_ID);
  return template ? { id: template.id, name: template.name, target: template.target, config: template.config } : undefined;
}

function builtinTemplateRecord(template: (typeof BUILTIN_TEMPLATES)[number]): TemplateRecord {
  return {
    ...template,
    createdAt: 0,
    updatedAt: 0,
  };
}

function sourceImportStatements(env: SubStoreEnv, sources: Partial<SourceRecord>[], now: number) {
  return sources.map((input, index) => {
    const id = toId(input.id || input.name || "source");
    return sourceUpsertStatement(env, {
      id,
      name: stringValue(input.name, id),
      type: input.type === "local" ? "local" : "remote",
      url: stringValue(input.url, ""),
      content: stringValue(input.content, ""),
      enabled: input.enabled !== false,
      filters: normalizeFilters(input.filters),
      meta: normalizeMeta(input.meta),
      createdAt: now + index,
      updatedAt: now,
    });
  });
}

function templateImportStatements(env: SubStoreEnv, templates: Partial<TemplateRecord>[], now: number) {
  return templates
    .filter((input) => !BUILTIN_TEMPLATE_IDS.has(toId(input.id || input.name || "template")))
    .map((input, index) => {
      const id = toId(input.id || input.name || "template");
      return templateUpsertStatement(env, {
        id,
        name: stringValue(input.name, id),
        target: normalizeTargetValue(input.target),
        config: parseConfig(input.config || DEFAULT_TEMPLATE_CONFIG),
        createdAt: now + index,
        updatedAt: now,
      });
    });
}

function collectionImportStatements(env: SubStoreEnv, collections: Partial<CollectionRecord>[], now: number) {
  return collections.map((input, index) => {
    const id = toId(input.id || input.name || "collection");
    return collectionUpsertStatement(env, {
      id,
      name: stringValue(input.name, id),
      sourceIds: stringArray(input.sourceIds),
      filters: normalizeFilters(input.filters),
      templateId: stringValue(input.templateId, DEFAULT_TEMPLATE_ID),
      ignoreFailed: input.ignoreFailed !== false,
      enabled: input.enabled !== false,
      meta: normalizeMeta(input.meta),
      createdAt: now + index,
      updatedAt: now,
    });
  });
}

function sourceFromRow(row: SourceRow): SourceRecord {
  return {
    id: row.id,
    name: row.name,
    type: row.type === "local" ? "local" : "remote",
    url: row.url,
    content: row.content,
    enabled: Boolean(row.enabled),
    filters: normalizeFilters(parseJson(row.filters_json, [])),
    meta: normalizeMeta(parseJson(row.meta_json || "{}", {})),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function collectionFromRow(row: CollectionRow): CollectionRecord {
  return {
    id: row.id,
    name: row.name,
    sourceIds: stringArray(parseJson(row.source_ids_json, [])),
    filters: normalizeFilters(parseJson(row.filters_json, [])),
    templateId: row.template_id,
    ignoreFailed: Boolean(row.ignore_failed),
    enabled: Boolean(row.enabled),
    meta: normalizeMeta(parseJson(row.meta_json || "{}", {})),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function templateFromRow(row: TemplateRow): TemplateRecord {
  return {
    id: row.id,
    name: row.name,
    target: normalizeTargetValue(row.target),
    config: parseConfig(parseJson(row.config_json, DEFAULT_TEMPLATE_CONFIG)),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function collectionToSubscription(collection: CollectionRecord): SubscriptionCollection {
  return {
    id: collection.id,
    name: collection.name,
    sourceIds: collection.sourceIds,
    filters: collection.filters,
    templateId: collection.templateId,
    ignoreFailed: collection.ignoreFailed,
    enabled: collection.enabled,
    meta: collection.meta,
  };
}

function normalizeFilters(value: unknown): FilterRule[] {
  return Array.isArray(value) ? (value.filter((item) => item && typeof item === "object") as FilterRule[]) : [];
}

function normalizeStoragePayload(input: unknown) {
  if (typeof input === "string") {
    return normalizeStoragePayload(parseJson(input, {}));
  }

  const payload = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  if (typeof payload.content === "string") {
    return normalizeStoragePayload(payload.content);
  }

  const sources = Array.isArray(payload.sources) ? payload.sources.map(normalizeSourceInput).filter(Boolean) as Partial<SourceRecord>[] : [];
  const collections = Array.isArray(payload.collections)
    ? payload.collections.map(normalizeCollectionInput).filter(Boolean) as Partial<CollectionRecord>[]
    : [];
  const templates = Array.isArray(payload.templates) ? payload.templates.map(normalizeTemplateInput).filter(Boolean) as Partial<TemplateRecord>[] : [];
  const files = Array.isArray(payload.files) ? payload.files.map(normalizeFileInput).filter(Boolean) as Partial<FileRecord>[] : [];
  const artifacts = Array.isArray(payload.artifacts) ? payload.artifacts.map(normalizeArtifactInput).filter(Boolean) as Partial<ArtifactRecord>[] : [];
  const platforms = Array.isArray(payload.platforms) ? payload.platforms.map(normalizePlatformInput).filter(Boolean) as Partial<SyncPlatformRecord>[] : [];
  validateImportIds(sources, "Source");
  validateImportIds(collections, "Collection");
  validateImportIds(templates, "Template");
  validateImportIds(files, "File");
  validateImportIds(artifacts, "Artifact", (id) => id.trim().slice(0, 100));
  validateImportIds(platforms, "Platform", (id) => id.trim().slice(0, 100));
  return { settings: normalizeMeta(payload.settings), sources, collections, templates, files, artifacts, platforms };
}

function normalizeArtifactInput(input: unknown): Partial<ArtifactRecord> | undefined {
  if (!input || typeof input !== "object") return undefined;
  const artifact = input as Record<string, unknown>;
  const id = stringValue(artifact.id || artifact.name, "");
  if (!id) return undefined;
  const sourceType = artifact.sourceType === "collection" || artifact.sourceType === "file" ? artifact.sourceType : "source";
  if (!stringValue(artifact.source, "")) return undefined;
  return {
    id,
    name: stringValue(artifact.name, id),
    sourceType,
    source: stringValue(artifact.source, ""),
    target: normalizeTargetValue(artifact.target || "mihomo"),
    displayName: stringValue(artifact.displayName, ""),
    upload: artifact.upload !== false,
    channel: artifact.channel === "s3" ? "s3" : "gist",
    platformId: stringValue(artifact.platformId, ""),
    url: stringValue(artifact.url, ""),
    syncedAt: typeof artifact.syncedAt === "number" ? artifact.syncedAt : undefined,
    meta: normalizeMeta(artifact.meta),
  };
}

function normalizePlatformInput(input: unknown): Partial<SyncPlatformRecord> | undefined {
  if (!input || typeof input !== "object") return undefined;
  const platform = input as Record<string, unknown>;
  const id = stringValue(platform.id || platform.name, "");
  if (!id) return undefined;
  return {
    id,
    name: stringValue(platform.name, ""),
    type: platform.type === "s3" ? "s3" : "gist",
    gistToken: stringValue(platform.gistToken, ""),
    githubApiUrl: stringValue(platform.githubApiUrl, ""),
    s3Endpoint: stringValue(platform.s3Endpoint, ""),
    s3Region: stringValue(platform.s3Region, ""),
    s3Bucket: stringValue(platform.s3Bucket, ""),
    s3AccessKeyId: stringValue(platform.s3AccessKeyId, ""),
    s3SecretAccessKey: stringValue(platform.s3SecretAccessKey, ""),
  };
}

// Imported ids are normalized the same way as before (so older backups keep importing),
// but two different entries may not collapse to one id and silently overwrite each other.
function validateImportIds(records: { id?: string }[], label: string, normalize: (id: string) => string = toId) {
  const seen = new Set<string>();
  for (const record of records) {
    const normalized = normalize(record.id || "");
    if (seen.has(normalized)) throw new StorageImportError(`${label} id appears more than once in the import: ${normalized}`);
    seen.add(normalized);
    record.id = normalized;
  }
}

function fileImportStatements(env: SubStoreEnv, files: Partial<FileRecord>[], now: number) {
  return files.map((input, index) => {
    const id = toId(input.id || input.name || "file");
    return fileUpsertStatement(env, {
      id,
      name: stringValue(input.name, id),
      type: input.type === "mihomoConfig" ? "mihomoConfig" : "text",
      source: input.source === "remote" ? "remote" : "local",
      url: stringValue(input.url, ""),
      content: stringValue(input.content, ""),
      ua: stringValue(input.ua, ""),
      mergeSources: input.mergeSources === "localFirst" || input.mergeSources === "remoteFirst" ? input.mergeSources : "",
      ignoreFailedRemote: input.ignoreFailedRemote === true,
      sourceType: stringValue(input.sourceType, ""),
      sourceName: stringValue(input.sourceName, ""),
      mode: stringValue(input.mode, ""),
      subInfoUrl: stringValue(input.subInfoUrl, ""),
      subInfoUa: stringValue(input.subInfoUa, ""),
      remark: stringValue(input.remark, ""),
      tag: normalizeStringList(input.tag),
      icon: stringValue(input.icon, ""),
      isIconColor: input.isIconColor !== false,
      process: normalizeProcess(input.process),
      displayName: stringValue(input.displayName, ""),
      download: input.download === true,
      meta: normalizeMeta(input.meta),
      createdAt: now + index,
      updatedAt: now,
    });
  });
}

function normalizeFileInput(input: unknown): Partial<FileRecord> | undefined {
  if (!input || typeof input !== "object") return undefined;
  const file = input as Record<string, unknown>;
  const id = stringValue(file.id || file.name, "");
  if (!id) return undefined;
  return {
    id,
    name: stringValue(file.name, id),
    type: file.type === "mihomoConfig" ? "mihomoConfig" : "text",
    source: file.source === "remote" ? "remote" : "local",
    url: stringValue(file.url, ""),
    content: stringValue(file.content, ""),
    ua: stringValue(file.ua, ""),
    mergeSources: file.mergeSources === "localFirst" || file.mergeSources === "remoteFirst" ? file.mergeSources : "",
    ignoreFailedRemote: file.ignoreFailedRemote === true,
    sourceType: stringValue(file.sourceType, ""),
    sourceName: stringValue(file.sourceName, ""),
    mode: stringValue(file.mode, ""),
    subInfoUrl: stringValue(file.subInfoUrl, ""),
    subInfoUa: stringValue(file.subInfoUa, ""),
    remark: stringValue(file.remark, ""),
    tag: normalizeStringList(file.tag),
    icon: stringValue(file.icon, ""),
    isIconColor: file.isIconColor !== false,
    process: normalizeProcess(file.process),
    displayName: stringValue(file.displayName, ""),
    download: file.download === true,
    meta: normalizeMeta(file.meta),
  };
}

function normalizeSourceInput(input: unknown): Partial<SourceRecord> | undefined {
  if (!input || typeof input !== "object") return undefined;
  const source = input as Record<string, unknown>;
  const id = stringValue(source.id || source.name, "");
  if (!id) return undefined;
  return {
    id,
    name: stringValue(source.name, id),
    type: source.type === "local" ? "local" : "remote",
    url: stringValue(source.url, ""),
    content: stringValue(source.content, ""),
    enabled: source.enabled !== false,
    filters: normalizeFilters(source.filters),
    meta: normalizeMeta(source.meta),
  };
}

function normalizeCollectionInput(input: unknown): Partial<CollectionRecord> | undefined {
  if (!input || typeof input !== "object") return undefined;
  const collection = input as Record<string, unknown>;
  const id = stringValue(collection.id || collection.name, "");
  if (!id) return undefined;
  return {
    id,
    name: stringValue(collection.name, id),
    sourceIds: stringArray(collection.sourceIds),
    filters: normalizeFilters(collection.filters),
    templateId: stringValue(collection.templateId, DEFAULT_TEMPLATE_ID),
    ignoreFailed: collection.ignoreFailed !== false,
    enabled: collection.enabled !== false,
    meta: normalizeMeta(collection.meta),
  };
}

function normalizeTemplateInput(input: unknown): Partial<TemplateRecord> | undefined {
  if (!input || typeof input !== "object") return undefined;
  const template = input as Record<string, unknown>;
  const id = stringValue(template.id || template.name, "");
  if (!id) return undefined;
  if (BUILTIN_TEMPLATE_IDS.has(id)) return undefined;
  return {
    id,
    name: stringValue(template.name, id),
    target: normalizeTargetValue(template.target),
    config: parseConfig(template.config || {}),
  };
}

function parseConfig(value: unknown) {
  return value && typeof value === "object" ? normalizeMihomoTemplateConfig(value as JsonObject) : BUILTIN_TEMPLATES[0].config;
}

export function normalizeMihomoTemplateConfig(input: JsonObject) {
  const output: JsonObject = { ...input };
  copyAlias(output, "mixed-port", "mixedPort");
  copyAlias(output, "allow-lan", "allowLan");
  copyAlias(output, "log-level", "logLevel");
  copyAlias(output, "proxy-groups", "proxyGroups");
  copyAlias(output, "rule-providers", "ruleProviders");
  return output;
}

function copyAlias(input: JsonObject, from: string, to: string) {
  if (input[to] === undefined && input[from] !== undefined) input[to] = input[from];
  delete input[from];
}

function normalizeMeta(input: unknown, fallback: unknown = {}): Record<string, unknown> {
  if (input && typeof input === "object" && !Array.isArray(input)) return input as Record<string, unknown>;
  if (fallback && typeof fallback === "object" && !Array.isArray(fallback)) return fallback as Record<string, unknown>;
  return {};
}

function mergeDeep(base: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(next)) {
    if (isPlainObject(value) && isPlainObject(output[key])) {
      output[key] = mergeDeep(output[key] as Record<string, unknown>, value as Record<string, unknown>);
    } else if (value !== undefined) {
      output[key] = value;
    }
  }
  return output;
}

function isPlainObject(input: unknown) {
  return Boolean(input && typeof input === "object" && !Array.isArray(input));
}

function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

function stringArray(value: unknown) {
  return Array.isArray(value) ? value.map(String).filter(Boolean) : [];
}

function normalizeTargetValue(value: unknown): SubscriptionTarget {
  return normalizeTargetAlias(value) || "mihomo";
}

function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter((item) => item.length > 0);
}

function stringValue(value: unknown, fallback: string) {
  return typeof value === "string" ? value : fallback;
}

function boolInt(value: boolean) {
  return value ? 1 : 0;
}

function toId(input: string) {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "item";
}
