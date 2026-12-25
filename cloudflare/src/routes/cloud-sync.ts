import { Hono } from "hono";
import { failed, success } from "../lib/http";
import {
  deleteCloudSyncConfig,
  getCloudSyncConfig,
  listCloudSyncConfigs,
  upsertCloudSyncConfig,
  type CloudSyncConfigRecord,
} from "../lib/store";
import {
  loadWebDAVSubscriptionUrls,
  testWebDAVConnection,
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
    url: String(body.url || ""),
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
    url: body.url !== undefined ? String(body.url) : existing.url,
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

  const webdavConfig: WebDAVConfig = {
    url: config.url,
    path: config.path,
    username: config.username,
    password: config.password,
  };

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
    url: String(body.url || ""),
    path: String(body.path || ""),
    username: String(body.username || ""),
    password: String(body.password || ""),
  };

  const result = await testWebDAVConnection(webdavConfig);
  return success(c, result);
});

// POST /api/cloud-sync/:id/load — load subscription URLs from cloud storage
cloudSyncRoutes.post("/:id/load", async (c) => {
  const id = c.req.param("id");
  const config = await getCloudSyncConfig(c.env, id);
  if (!config) return failed(c, "Cloud sync config not found", 404);

  if (config.platform !== "webdav") {
    return failed(c, "Only WebDAV platform is currently supported for loading");
  }

  const webdavConfig: WebDAVConfig = {
    url: config.url,
    path: config.path,
    username: config.username,
    password: config.password,
  };

  try {
    const results = await loadWebDAVSubscriptionUrls(webdavConfig, config.category);
    const allUrls = results.flatMap((r) => r.urls);
    return success(c, {
      files: results.map((r) => ({ fileName: r.fileName, urlCount: r.urls.length, urls: r.urls })),
      totalUrls: allUrls.length,
      urls: allUrls,
    });
  } catch (error) {
    return failed(c, `Failed to load subscription URLs: ${error instanceof Error ? error.message : String(error)}`);
  }
});
