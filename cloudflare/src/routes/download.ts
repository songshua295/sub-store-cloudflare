import { Hono } from "hono";
import type { Context } from "hono";
import { failed, isTokenValid } from "../lib/http";
import { authorizeScopedDownload } from "../lib/compatibility-resources";
import { buildArtifactOutput } from "../lib/artifacts";
import { buildFileContent, fetchFileFlowInfo } from "../lib/files";
import { buildSubscriptionResult, getTargetContentType, normalizeTarget, normalizeTargetAlias } from "../lib/subscription";
import { getArtifact, getFile, getRoutingTemplate, getSettings, getSource, getSubscriptionCollection, getSubscriptionSources, sourceToSubscription } from "../lib/store";
import type { SubscriptionCollection, SubscriptionSource, SubscriptionTarget } from "../types";

export const downloadRoutes = new Hono<{ Bindings: SubStoreEnv }>();

type DownloadContext = Context<{ Bindings: SubStoreEnv }>;

downloadRoutes.get("/download/file/:name/:token?", async (c) => {
  const token = getDownloadToken(c);
  let tokenKind: DownloadTokenKind | undefined;
  if (await isTokenValid(c.env.SUB_STORE_PUBLIC_DOWNLOAD_TOKEN, token)) tokenKind = "main";
  else if (await authorizeScopedDownload(c.env, token, "file", c.req.param("name"), "mihomo")) tokenKind = "scoped";
  if (!tokenKind) return failed(c, "Download token is invalid", 403);

  const file = await getFile(c.env, c.req.param("name"));
  if (!file) return failed(c, "File not found", 404);

  // ?url=, ?content=, ?ua= and ?produceType= are caller-controlled, so only the main download token
  // may use them. Scoped share tokens silently ignore these parameters.
  const overrides = tokenKind === "main"
    ? {
        url: stringQuery(c, "url"),
        content: stringQuery(c, "content"),
        ua: stringQuery(c, "ua") || stringQuery(c, "userAgent") || stringQuery(c, "user-agent"),
      }
    : undefined;
  const produceType = tokenKind === "main" ? stringQuery(c, "produceType") : undefined;
  const forceRefresh = tokenKind === "main" && ["1", "true"].includes(c.req.query("refresh") || c.req.query("noCache") || "");
  const settings = await getSettings(c.env);
  try {
    const result = await buildFileContent(c.env, file, {
      requestUrl: new URL(c.req.url),
      settings,
      forceRefresh,
      waitUntil: (promise) => c.executionCtx.waitUntil(promise),
      produceType,
      overrides,
    });
    const headers = new Headers({
      "content-type": result.contentType,
      "cache-control": "no-store",
    });
    const wantsAttachment = file.download || (tokenKind === "main" && ["1", "true"].includes(c.req.query("download") || ""));
    if (wantsAttachment) {
      const filename = encodeURIComponent(file.displayName || file.name);
      headers.set("content-disposition", `attachment; filename*=UTF-8''${filename}`);
    }
    if (file.subInfoUrl) {
      const flow = await fetchFileFlowInfo(file.subInfoUrl, file.subInfoUa || file.ua);
      setResponseHeader(headers, "subscription-userinfo", flow?.subscriptionUserinfo);
      setResponseHeader(headers, "profile-web-page-url", flow?.profileWebPageUrl);
      setResponseHeader(headers, "plan-name", flow?.planName);
    }
    return new Response(result.body, { headers });
  } catch (error) {
    return failed(c, error instanceof Error ? error.message : String(error), 500);
  }
});

downloadRoutes.get("/download/collection/:name/:target?/:token?", async (c) => {
  const target = getDownloadTarget(c);
  if (!target) return failed(c, "Unsupported target", 400);
  const tokenKind = await authenticateDownloadToken(c, "collection", c.req.param("name"), target);
  if (!tokenKind) return failed(c, "Download token is invalid", 403);

  const collection = await getSubscriptionCollection(c.env, c.req.param("name"));
  if (!collection) return failed(c, "Collection not found", 404);

  return renderDownload(c, {
    collection,
    sources: await getSubscriptionSources(c.env, collection.sourceIds),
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
  if (!source || !source.enabled) return failed(c, "Subscription not found", 404);
  const subscriptionSource = sourceToSubscription(source);

  return renderDownload(c, {
    source: subscriptionSource,
    sources: [subscriptionSource],
    target,
    allowOverrides: tokenKind === "main",
  });
});

downloadRoutes.get("/download/artifact/:name/:token?", async (c) => {
  const token = getDownloadToken(c);
  if (!(await isTokenValid(c.env.SUB_STORE_PUBLIC_DOWNLOAD_TOKEN, token))) return failed(c, "Download token is invalid", 403);
  const artifact = await getArtifact(c.env, c.req.param("name"));
  if (!artifact) return failed(c, "Artifact not found", 404);
  const settings = await getSettings(c.env);
  try {
    const body = await buildArtifactOutput(c.env, artifact, {
      settings,
      runtime: { waitUntil: (promise: Promise<unknown>) => c.executionCtx.waitUntil(promise) },
    });
    return new Response(body, {
      headers: {
        "content-type": getTargetContentType(artifact.target),
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return failed(c, error instanceof Error ? error.message : String(error), 500);
  }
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
    setResponseHeader(headers, "content-disposition", result.metadata.contentDisposition);
    setResponseHeader(headers, "x-sub-store-cache", result.metadata.cacheStatus);
    return new Response(result.body, { headers });
  } catch (error) {
    return failed(c, error instanceof Error ? error.message : String(error), 500);
  }
}

function setResponseHeader(headers: Headers, name: string, value: string | undefined) {
  if (value && !/[\r\n]/.test(value)) headers.set(name, value);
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
