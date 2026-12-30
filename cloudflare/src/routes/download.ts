import { Hono } from "hono";
import type { Context } from "hono";
import { failed, isTokenValid } from "../lib/http";
import { authorizeScopedDownload } from "../lib/compatibility-resources";
import { buildSubscriptionResult, getTargetContentType, normalizeTarget, normalizeTargetAlias } from "../lib/subscription";
import { getRoutingTemplate, getSettings, getSource, getSubscriptionCollection, getSubscriptionSources, isSourceActive, resolveCollectionSourceIds, sourceToSubscription } from "../lib/store";
import type { SubscriptionCollection, SubscriptionSource, SubscriptionTarget } from "../types";

export const downloadRoutes = new Hono<{ Bindings: SubStoreEnv }>();

type DownloadContext = Context<{ Bindings: SubStoreEnv }>;

downloadRoutes.get("/download/collection/:name/:target?/:token?", async (c) => {
  const target = getDownloadTarget(c);
  if (!target) return failed(c, "Unsupported target", 400);
  const tokenKind = await authenticateDownloadToken(c, "collection", c.req.param("name"), target);
  if (!tokenKind) return failed(c, "Download token is invalid", 403);

  const collection = await getSubscriptionCollection(c.env, c.req.param("name"));
  if (!collection) return failed(c, "Collection not found", 404);

  return renderDownload(c, {
    collection,
    // sourceIds 为空表示「全部启用订阅」；有关联标签时把命中的订阅并入聚合
    sources: await getSubscriptionSources(c.env, await resolveCollectionSourceIds(c.env, collection)),
    target,
    templateId: collection.templateId,
    allowOverrides: tokenKind === "main",
  });
});

downloadRoutes.get("/download/source/:name/:target?/:token?", async (c) => {
  const target = getDownloadTarget(c);
  if (!target) return failed(c, "Unsupported target", 400);
  const tokenKind = await authenticateDownloadToken(c, "source", c.req.param("name"), target);
  if (!tokenKind) return failed(c, "Download token is invalid", 403);

  const source = await getSource(c.env, c.req.param("name"));
  if (!source || !isSourceActive(source)) return failed(c, "Subscription not found", 404);
  const subscriptionSource = sourceToSubscription(source);

  return renderDownload(c, {
    source: subscriptionSource,
    sources: [subscriptionSource],
    target,
    allowOverrides: tokenKind === "main",
  });
});

async function renderDownload(
  c: DownloadContext,
  options: {
    source?: SubscriptionSource;
    collection?: SubscriptionCollection;
    sources: SubscriptionSource[];
    target: SubscriptionTarget;
    templateId?: string;
    allowOverrides: boolean;
  },
) {
  // ?url=, ?content= and ?ua= make the Worker fetch or parse caller-chosen input, so only the main download
  // token may use them. Scoped share tokens silently ignore these parameters.
  const sourceOverride = options.allowOverrides ? getTemporarySourceOverride(c) : undefined;
  const sources = sourceOverride ? applyTemporarySourceOverride(options.sources, sourceOverride, options.collection) : options.sources;
  const source = sourceOverride && options.source ? applyTemporarySourceOverride([options.source], sourceOverride)[0] : options.source;
  const [template, settings] = await Promise.all([
    getRoutingTemplate(c.env, options.templateId),
    getSettings(c.env),
  ]);
  try {
    const result = await buildSubscriptionResult({
      source,
      collection: options.collection,
      sources,
      requestUrl: new URL(c.req.url),
      target: options.target,
      template,
      settings,
      requestUserAgent: c.req.header("user-agent") || "",
      // Bypassing the upstream cache is also caller-controlled load, so it follows the same rule.
      forceRefresh: options.allowOverrides && ["1", "true"].includes(c.req.query("refresh") || c.req.query("noCache") || ""),
      waitUntil: (promise) => c.executionCtx.waitUntil(promise),
    });
    const headers = new Headers({
      "content-type": getTargetContentType(options.target),
      "profile-update-interval": result.metadata.profileUpdateInterval || "6",
      "cache-control": "no-store",
    });
    setResponseHeader(headers, "subscription-userinfo", result.metadata.subscriptionUserinfo);
    setResponseHeader(headers, "profile-web-page-url", result.metadata.profileWebPageUrl);
    // Content-Disposition 决定多数客户端（Mihomo Party/Stash/Shadowrocket 等）导入时的默认名称。
    // 聚合的子订阅 metadata 里可能带第一个子订阅的文件名，导致组合订阅被命名成子订阅名，
    // 因此这里统一用当前订阅/组合自己设置的名称生成，与一键导入链接的 name 参数保持一致。
    setResponseHeader(headers, "content-disposition", buildContentDisposition(options.collection?.name || options.source?.name || ""));
    setResponseHeader(headers, "x-sub-store-cache", result.metadata.cacheStatus);
    return new Response(result.body, { headers });
  } catch (error) {
    return failed(c, error instanceof Error ? error.message : String(error), 500);
  }
}

function setResponseHeader(headers: Headers, name: string, value: string | undefined) {
  if (value && !/[\r\n]/.test(value)) headers.set(name, value);
}

function buildContentDisposition(name: string) {
  const safeName = Array.from(name.trim().replace(/[\u0000-\u001f\u007f"\\/;]/g, "_")).slice(0, 120).join("").trim();
  if (!safeName) return undefined;
  const fallback = safeName.replace(/[^a-zA-Z0-9._() -]/g, "_");
  const encoded = encodeURIComponent(safeName).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

type TemporarySourceOverride = {
  url?: string;
  content?: string;
  ua?: string;
};

function getTemporarySourceOverride(c: DownloadContext): TemporarySourceOverride | undefined {
  const url = stringQuery(c, "url");
  const content = stringQuery(c, "content");
  const ua = stringQuery(c, "ua") || stringQuery(c, "userAgent") || stringQuery(c, "user-agent");
  if (!url && !content && !ua) return undefined;
  return { url, content, ua };
}

function applyTemporarySourceOverride(sources: SubscriptionSource[], override: TemporarySourceOverride, collection?: SubscriptionCollection) {
  const selectedIds = collection?.sourceIds || [];
  const overrideIndex = selectedIds.length > 0
    ? sources.findIndex((source) => selectedIds.includes(source.id) || selectedIds.includes(source.name))
    : 0;
  const targetIndex = overrideIndex >= 0 ? overrideIndex : 0;

  return sources.map((source, index) => {
    if (index !== targetIndex) return source;
    const meta = { ...(source.meta || {}) };
    if (override.ua) meta.ua = override.ua;
    return {
      ...source,
      type: override.content ? "local" : override.url ? "remote" : source.type,
      url: override.url || source.url,
      content: override.content || (override.url ? "" : source.content),
      meta,
    };
  });
}

function stringQuery(c: DownloadContext, key: string) {
  const value = c.req.query(key);
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function getDownloadToken(c: DownloadContext) {
  return c.req.param("token") || c.req.query("token");
}

type DownloadTokenKind = "main" | "scoped";

async function authenticateDownloadToken(
  c: DownloadContext,
  resourceType: "source" | "collection",
  resourceId: string,
  target: SubscriptionTarget,
): Promise<DownloadTokenKind | undefined> {
  const token = getDownloadToken(c);
  if (await isTokenValid(c.env.SUB_STORE_PUBLIC_DOWNLOAD_TOKEN, token)) return "main";
  if (await authorizeScopedDownload(c.env, token, resourceType, resourceId, target)) return "scoped";
  return undefined;
}

function getDownloadTarget(c: DownloadContext, defaultTarget?: string) {
  const explicit = c.req.param("target") || c.req.query("target");
  if (explicit) return normalizeTargetAlias(explicit);
  return normalizeTarget(defaultTarget, c.req.header("user-agent") || "");
}
