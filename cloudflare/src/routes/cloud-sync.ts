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

// POST /api/cloud-sync/:id/load — read the latest backup and sync subscriptions.
// Body 可选 { category, path }：加载页可独立选择配置类别与路径，未传时用配置自身默认值。
cloudSyncRoutes.post("/:id/load", async (c) => {
  const id = c.req.param("id");
  const config = await getCloudSyncConfig(c.env, id);
  if (!config) return failed(c, "Cloud sync config not found", 404);

  if (config.platform !== "webdav") {
    return failed(c, "Only WebDAV platform is currently supported for loading");
  }

  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>;
  const category = VALID_CATEGORIES.has(String(body?.category)) ? String(body.category) : config.category;
  const path = typeof body?.path === "string" && body.path.trim() ? body.path.trim() : config.path;

  if (category !== "bettbox") {
    return failed(c, "This config category is not supported yet");
  }

  const webdavConfig = toWebDAVConfig({ ...config, path });
  const missing = validateConnectionFields(webdavConfig);
  if (missing) return failed(c, missing);

  try {
    const loaded = await loadBettboxProfiles(webdavConfig);
    const outcome = await syncBettboxSources(c.env, loaded.items, category);
    return success(c, {
      backup: loaded.backup,
      mode: loaded.mode,
      bytes: loaded.bytes,
      total: loaded.items.length,
      ...outcome,
    });
  } catch (error) {
    return failed(c, `Failed to load Bettbox backup: ${error instanceof Error ? error.message : String(error)}`);
  }
});

/**
 * 把 Bettbox 的 profiles 原生写入 sources（不经过 HTTP API）。
 *
 * 内容来自备份 zip 内的 profiles/<id> 文件；config.json 里的订阅 url 一并保存。
 * 以 profile id 作为唯一判断依据，覆盖只更新数据、不改变类型：
 *  - id 已存在：覆盖名称、本地内容与 url（remote/local 类型保持用户已选状态）；
 *  - id 不存在：新建 local source（带 url 备用）；
 *  - 备份里缺少 profiles/<id> 文件：跳过并说明原因。
 *
 * 同步来源会写入 meta.syncCategory（配置类别，如 bettbox）并追加 meta.tag
 * 类别标签，组合订阅的「关联标签」可按该标签自动聚合这些订阅。
 */
async function syncBettboxSources(
  env: SubStoreEnv,
  items: BettboxProfileItem[],
  category: string,
): Promise<{ created: string[]; updated: string[]; skipped: Array<{ id: string; reason: string }> }> {
  const existingList = await listSources(env);
  const byId = new Map<string, SourceRecord>();
  for (const source of existingList) {
    byId.set(source.id.toLowerCase(), source);
  }

  const created: string[] = [];
  const updated: string[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];

  const appendCategoryTag = (base?: Record<string, unknown>) => {
    const meta: Record<string, unknown> = { ...(base || {}) };
    meta.syncCategory = category;
    const tags = new Set(
      (Array.isArray(meta.tag)
        ? meta.tag
        : typeof meta.tag === "string" && meta.tag.trim()
          ? meta.tag.split(",")
          : []
      ).map((item) => String(item).trim()).filter(Boolean),
    );
    if (!tags.has(category)) tags.add(category);
    meta.tag = [...tags];
    return meta;
  };

  for (const item of items) {
    if (!item.content || !item.content.trim()) {
      skipped.push({ id: item.id, reason: `备份中缺少 profiles/${item.id} 配置文件` });
      continue;
    }

    // 备份里的 subscriptionInfo 是同步时刻的流量快照，写入 meta.subUserinfo 供流量展示使用；
    // 首次拿到到期时间时同步写入「到期 + 1 天」的停用日期（与 flow 接口的自动停用规则一致）
    const buildMeta = (base?: Record<string, unknown>) => {
      const meta: Record<string, unknown> = { ...(base || {}) };
      if (item.subUserinfo) meta.subUserinfo = item.subUserinfo;
      if (meta.autoDisableApplied !== true && meta.disabledUntil === undefined && typeof item.expire === "number" && item.expire > 0) {
        meta.disabledUntil = Math.trunc((item.expire + 24 * 60 * 60) * 1000);
        meta.autoDisableApplied = true;
      }
      return appendCategoryTag(meta);
    };

    const existing = byId.get(item.id.toLowerCase());
    if (existing) {
      // 覆盖数据但不覆盖类型：用户可能已把订阅切换成 remote，同步时保持原类型
      const source = await upsertSource(env, {
        id: existing.id,
        name: item.name,
        type: existing.type === "local" ? "local" : "remote",
        content: item.content,
        url: item.url || "",
        meta: buildMeta(existing.meta),
      });
      byId.set(source.id.toLowerCase(), source);
      updated.push(source.id);
      continue;
    }

    const source = await upsertSource(env, {
      id: item.id,
      name: item.name,
      type: "local",
      content: item.content,
      url: item.url || "",
      enabled: true,
      filters: [],
      meta: buildMeta(),
    });
    byId.set(source.id.toLowerCase(), source);
    created.push(source.id);
  }

  return { created, updated, skipped };
}
