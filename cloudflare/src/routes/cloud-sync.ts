import { Hono } from "hono";
import { failed, success } from "../lib/http";
import {
  deleteCloudSyncConfig,
  getCloudSyncConfig,
  listCloudSyncConfigs,
  listSources,
  upsertCloudSyncConfig,
  upsertSource,
  type CloudSyncConfigRecord,
} from "../lib/store";
import type { SourceRecord } from "../types";
import {
  loadBettboxProfiles,
  testWebDAVConnection,
  type BettboxProfileItem,
  type WebDAVConfig,
} from "../lib/webdav";

export const cloudSyncRoutes = new Hono<{ Bindings: SubStoreEnv }>();

/** Validate platform and category values. */
const VALID_PLATFORMS = new Set(["webdav", "s3"]);
const VALID_CATEGORIES = new Set(["bettbox", "flclash", "v2rayng"]);

const validateConfigInput = (body: Record<string, unknown>): string | null => {
  if (!body.name || typeof body.name !== "string" || !body.name.trim()) {
    return "Name is required";
  }
  if (body.platform && !VALID_PLATFORMS.has(String(body.platform))) {
    return `Invalid platform: ${body.platform}`;
  }
  if (body.category && !VALID_CATEGORIES.has(String(body.category))) {
    return `Invalid category: ${body.category}`;
  }
  return null;
};

const toApiRecord = (record: CloudSyncConfigRecord) => ({
  id: record.id,
  name: record.name,
  platform: record.platform,
  category: record.category,
  url: record.url,
  path: record.path,
  username: record.username,
  // Do not return password in list responses; only include on single get
  enabled: record.enabled,
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
});

const toApiRecordWithPassword = (record: CloudSyncConfigRecord) => ({
  ...toApiRecord(record),
  password: record.password,
});

const toWebDAVConfig = (record: CloudSyncConfigRecord): WebDAVConfig => ({
  url: record.url,
  path: record.path,
  username: record.username,
  password: record.password,
});

/** 补全 http(s) 协议头，避免用户只填域名时请求失败。 */
const normalizeUrl = (input: unknown): string => {
  const raw = String(input || "").trim();
  if (!raw) return "";
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
};

const validateConnectionFields = (config: { url: string; username: string; password: string }): string | null => {
  if (!config.url) return "URL is required";
  if (!config.username) return "Username is required";
  if (!config.password) return "App password is required";
  return null;
};

// GET /api/cloud-sync — list all configs
cloudSyncRoutes.get("/", async (c) => {
  const configs = await listCloudSyncConfigs(c.env);
  return success(c, configs.map(toApiRecord));
});

// GET /api/cloud-sync/:id — get single config (includes password for editing)
cloudSyncRoutes.get("/:id", async (c) => {
  const id = c.req.param("id");
  const config = await getCloudSyncConfig(c.env, id);
  if (!config) return failed(c, "Cloud sync config not found", 404);
  return success(c, toApiRecordWithPassword(config));
});

// POST /api/cloud-sync — create new config
cloudSyncRoutes.post("/", async (c) => {
  const body = await c.req.json<Record<string, unknown>>();
  const error = validateConfigInput(body);
  if (error) return failed(c, error);

  const record = await upsertCloudSyncConfig(c.env, {
    name: String(body.name),
    platform: String(body.platform || "webdav") as CloudSyncConfigRecord["platform"],
    category: String(body.category || "bettbox") as CloudSyncConfigRecord["category"],
    url: normalizeUrl(body.url),
    path: String(body.path || ""),
    username: String(body.username || ""),
    password: String(body.password || ""),
    enabled: body.enabled !== false,
  });

  return success(c, toApiRecordWithPassword(record));
});

// PATCH /api/cloud-sync/:id — update config
cloudSyncRoutes.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await getCloudSyncConfig(c.env, id);
  if (!existing) return failed(c, "Cloud sync config not found", 404);

  const body = await c.req.json<Record<string, unknown>>();
  const error = validateConfigInput(body);
  if (error) return failed(c, error);

  const record = await upsertCloudSyncConfig(c.env, {
    ...existing,
    id,
    name: body.name ? String(body.name) : existing.name,
    platform: body.platform ? String(body.platform) as CloudSyncConfigRecord["platform"] : existing.platform,
    category: body.category ? String(body.category) as CloudSyncConfigRecord["category"] : existing.category,
    url: body.url !== undefined ? normalizeUrl(body.url) : existing.url,
    path: body.path !== undefined ? String(body.path) : existing.path,
    username: body.username !== undefined ? String(body.username) : existing.username,
    password: body.password !== undefined ? String(body.password) : existing.password,
    enabled: body.enabled !== undefined ? body.enabled !== false : existing.enabled,
    createdAt: existing.createdAt,
  });

  return success(c, toApiRecordWithPassword(record));
});

// DELETE /api/cloud-sync/:id — delete config
cloudSyncRoutes.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await getCloudSyncConfig(c.env, id);
  if (!existing) return failed(c, "Cloud sync config not found", 404);

  await deleteCloudSyncConfig(c.env, id);
  return success(c, { id });
});

// POST /api/cloud-sync/:id/test — test connection
cloudSyncRoutes.post("/:id/test", async (c) => {
  const id = c.req.param("id");
  const config = await getCloudSyncConfig(c.env, id);
  if (!config) return failed(c, "Cloud sync config not found", 404);

  if (config.platform !== "webdav") {
    return failed(c, "Only WebDAV platform is currently supported for testing");
  }

  const webdavConfig = toWebDAVConfig(config);
  const missing = validateConnectionFields(webdavConfig);
  if (missing) return failed(c, missing);

  const result = await testWebDAVConnection(webdavConfig);
  return success(c, result);
});

// POST /api/cloud-sync/test — test connection with inline config (before saving)
cloudSyncRoutes.post("/test", async (c) => {
  const body = await c.req.json<Record<string, unknown>>();

  const platform = String(body.platform || "webdav");
  if (platform !== "webdav") {
    return failed(c, "Only WebDAV platform is currently supported for testing");
  }

  const webdavConfig: WebDAVConfig = {
    url: normalizeUrl(body.url),
    path: String(body.path || ""),
    username: String(body.username || ""),
    password: String(body.password || ""),
  };

  const missing = validateConnectionFields(webdavConfig);
  if (missing) return failed(c, missing);

  const result = await testWebDAVConnection(webdavConfig);
  return success(c, result);
});

// POST /api/cloud-sync/:id/load — read the latest Bettbox backup and sync subscriptions
cloudSyncRoutes.post("/:id/load", async (c) => {
  const id = c.req.param("id");
  const config = await getCloudSyncConfig(c.env, id);
  if (!config) return failed(c, "Cloud sync config not found", 404);

  if (config.platform !== "webdav") {
    return failed(c, "Only WebDAV platform is currently supported for loading");
  }
  if (config.category !== "bettbox") {
    return failed(c, "This config category is not supported yet");
  }

  const webdavConfig = toWebDAVConfig(config);
  const missing = validateConnectionFields(webdavConfig);
  if (missing) return failed(c, missing);

  try {
    const loaded = await loadBettboxProfiles(webdavConfig);
    const outcome = await syncBettboxSources(c.env, loaded.items);
    return success(c, {
      backup: loaded.backup,
      mode: loaded.mode,
      bytes: loaded.bytes,
      total: loaded.items.length,
      ...outcome,
    });
  } catch (error) {
    return failed(c, `Failed to load subscription URLs: ${error instanceof Error ? error.message : String(error)}`);
  }
});

/**
 * 把 Bettbox 的 profiles 原生写入 sources（不经过 HTTP API）。
 *
 * 以 URL 作为唯一判断依据：
 *  - URL 已存在：直接跳过（不再按 id 覆盖）；
 *  - URL 不存在且 profile id 空闲：新建 remote source；
 *  - URL 不存在但 profile id 已被占用（说明同一个配置换了订阅地址）：
 *    更新原记录的 URL，避免同 id 冲突或留下失效的旧地址。
 */
async function syncBettboxSources(
  env: SubStoreEnv,
  items: BettboxProfileItem[],
): Promise<{ created: string[]; updated: string[]; skipped: Array<{ id: string; reason: string }> }> {
  const existingList = await listSources(env);
  const byId = new Map<string, SourceRecord>();
  const byUrl = new Map<string, SourceRecord>();
  for (const source of existingList) {
    byId.set(source.id, source);
    if (source.url) byUrl.set(source.url, source);
  }

  const created: string[] = [];
  const updated: string[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];

  for (const item of items) {
    // URL 已存在：无论 id 是否相同都跳过，避免重复订阅。
    const urlOwner = byUrl.get(item.url);
    if (urlOwner) {
      skipped.push({ id: item.id, reason: `URL 已存在（${urlOwner.id}）` });
      continue;
    }

    // profile id 已被占用但 URL 不同：视为同一个配置更换了订阅地址。
    const existing = byId.get(item.id);
    if (existing) {
      const meta: Record<string, unknown> = { ...(existing.meta || {}) };
      if (item.ua) meta.ua = item.ua;
      const source = await upsertSource(env, {
        id: existing.id,
        name: item.name,
        url: item.url,
        meta,
      });
      byId.set(source.id, source);
      byUrl.set(source.url, source);
      updated.push(source.id);
      continue;
    }

    const source = await upsertSource(env, {
      id: item.id,
      name: item.name,
      type: "remote",
      url: item.url,
      enabled: true,
      filters: [],
      meta: item.ua ? { ua: item.ua } : {},
    });
    byId.set(source.id, source);
    byUrl.set(source.url, source);
    created.push(source.id);
  }

  return { created, updated, skipped };
}
