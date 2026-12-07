import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { parse as parseYaml } from "yaml";
import { failed, requireAdmin, success } from "../lib/http";
import { BUILTIN_TEMPLATE_IDS } from "../lib/defaults";
import { MAX_API_BODY_BYTES, MAX_FLOW_RESPONSE_BYTES, PayloadTooLargeError } from "../lib/limits";
import { readResponseText } from "../lib/read";
import { convertRules, type RuleTarget } from "../lib/rules";
import { listScriptMetadata, validateScriptActions } from "../lib/scripts";
import { buildFileContent, fetchFileFlowInfo, validateFileProcess } from "../lib/files";
import { buildArtifactOutput, removeArtifactRemoteFile, syncAllArtifacts, syncArtifact } from "../lib/artifacts";
import {
  archiveAndDeleteResource,
  createDownloadGrant,
  deleteRecycleBinEntry,
  deleteResourceGrantsStatement,
  getDownloadGrant,
  getDownloadGrantSnapshot,
  getRecycleBinEntry,
  listDownloadGrants,
  listRecycleBin,
  recycleBinDeleteStatement,
  restoreDownloadGrantStatement,
  updateDownloadGrant,
} from "../lib/compatibility-resources";
import {
  exportStorage,
  deleteArtifact,
  deletePlatform,
  getArtifact,
  getCollection,
  getFile,
  getPlatform,
  getSettings,
  getSource,
  getSubscriptionSources,
  getTemplate,
  importStorage,
  listArtifacts,
  listCollections,
  listFiles,
  listPlatforms,
  listSourceNames,
  listSources,
  listTemplates,
  normalizeMihomoTemplateConfig,
  prepareCollectionUpsert,
  prepareFileUpsert,
  prepareSourceUpsert,
  prepareTemplateUpsert,
  sortCollections,
  sortFiles,
  sortSources,
  StorageImportError,
  updateSettings,
  upsertArtifact,
  upsertCollection,
  upsertFile,
  upsertPlatform,
  upsertSource,
  upsertTemplate,
} from "../lib/store";
import { convertSubscriptionContent, normalizeTargetAlias, previewSourceContent, previewSubscription } from "../lib/subscription";
import type {
  ArtifactRecord,
  CollectionRecord,
  FileRecord,
  FilterRule,
  SourceRecord,
  SubscriptionCollection,
  SubscriptionSource,
  SubscriptionTarget,
  SyncPlatformRecord,
  TemplateRecord,
} from "../types";

export const apiRoutes = new Hono<{ Bindings: SubStoreEnv }>();

type JsonMap = Record<string, unknown>;
type ApiContext = Context<{ Bindings: SubStoreEnv }>;

const FRONTEND_VERSION = "1.1.0";
const MAX_REQUEST_CONCURRENCY = 6;
const MAX_SHARE_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;
apiRoutes.use("*", async (c, next) => {
  const invalid = await requireAdmin(c);
  if (invalid) return invalid;
  return next();
});
apiRoutes.use(
  "*",
  bodyLimit({
    maxSize: MAX_API_BODY_BYTES,
    onError: (c) => failed(c, "Request body is too large", 413),
  }),
);

apiRoutes.get("/env", async (c) => success(c, envPayload(c.env)));
apiRoutes.get("/scripts", async (c) => success(c, listScriptMetadata()));
apiRoutes.post("/proxy/parse", async (c) => {
  const input: JsonMap = await c.req.json<JsonMap>().catch(() => ({}));
  const target = normalizeTargetAlias(input.client || input.platform || input.target);
  if (!target) return failed(c, "Unsupported target", 400);
  const content = stringValue(input.data ?? input.content);
  if (!content) return failed(c, "Proxy content is required", 400);
  try {
    const result = await convertSubscriptionContent({
      content,
      target,
      filters: filterList(input.filters, input.process),
      settings: await getSettings(c.env),
    });
    return success(c, { par_res: result.content, ...result });
  } catch (error) {
    return failed(c, error instanceof Error ? error.message : String(error), 400);
  }
});
apiRoutes.post("/rule/parse", async (c) => {
  const input: JsonMap = await c.req.json<JsonMap>().catch(() => ({}));
  const target = normalizeRuleTarget(input.client || input.platform || input.target);
  if (!target) return failed(c, "Unsupported rule target", 400);
  const content = stringValue(input.data ?? input.content);
  if (!content) return failed(c, "Rule content is required", 400);
  const result = convertRules(content, target);
  return success(c, { par_res: result.content, ...result });
});
apiRoutes.get("/settings", async (c) => success(c, mergeSettings(defaultSettings(c.env), await getSettings(c.env))));
apiRoutes.patch("/settings", async (c) => {
  const input: JsonMap = await c.req.json<JsonMap>().catch(() => ({}));
  const concurrency = normalizeRequestConcurrency(input.backendRequestConcurrency);
  if (concurrency === null) return failed(c, `Setting backendRequestConcurrency must be a number between 1 and ${MAX_REQUEST_CONCURRENCY}`, 400);
  if (concurrency !== undefined) input.backendRequestConcurrency = concurrency;
  const settings = await updateSettings(c.env, input);
  return success(c, mergeSettings(defaultSettings(c.env), settings));
});
apiRoutes.get("/storage", async (c) => {
  const payload = await exportStorage(c.env);
  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="sub-store-cloudflare-backup-${new Date().toISOString().slice(0, 10)}.json"`,
    },
  });
});
apiRoutes.post("/storage", async (c) => {
  const input = await parseJsonOrText(c);
  try {
    return success(c, await importStorage(c.env, input));
  } catch (error) {
    if (error instanceof StorageImportError) return failed(c, error.message, 400);
    throw error;
  }
});

apiRoutes.get("/sources", async (c) => success(c, (await listSources(c.env)).map(toApiSource)));
apiRoutes.post("/sources", async (c) => {
  const input = await c.req.json<JsonMap>();
  const payloadError = validateSourcePayload(input);
  if (payloadError) return failed(c, payloadError);
  const idError = validateRecordId(input.id || input.name, "Source");
  if (idError) return failed(c, idError);
  const source = fromApiSource(input);
  if (await getSource(c.env, source.id || "")) return failed(c, "Source id already exists", 409);
  const validationError = validateSource(source);
  if (validationError) return failed(c, validationError);
  return success(c, toApiSource(await upsertSource(c.env, source)));
});
apiRoutes.put("/sources", async (c) => {
  const input = await c.req.json().catch(() => []);
  if (!Array.isArray(input)) return failed(c, "Source sort payload must be an array");
  return success(c, (await sortSources(c.env, input.map((item) => stringValue(item.id || item.name || item)).filter(Boolean))).map(toApiSource));
});
apiRoutes.post("/sort/sources", async (c) => success(c, (await sortSources(c.env, await stringListBody(c))).map(toApiSource)));

apiRoutes.get("/sources/:name", async (c) => {
  const sub = await getSource(c.env, c.req.param("name"));
  if (!sub) return failed(c, "Source not found", 404);
  return success(c, toApiSource(sub));
});
apiRoutes.patch("/sources/:name", async (c) => {
  const existing = await getSource(c.env, c.req.param("name"));
  if (!existing) return failed(c, "Source not found", 404);
  const input = await c.req.json<JsonMap>();
  const payloadError = validateSourcePayload(input, true);
  if (payloadError) return failed(c, payloadError);
  const source = mergeSource(existing, fromApiSource(input, true));
  const validationError = validateSource(source);
  if (validationError) return failed(c, validationError);
  return success(c, toApiSource(await upsertSource(c.env, source)));
});
apiRoutes.delete("/sources/:name", async (c) => {
  const existing = await getSource(c.env, c.req.param("name"));
  if (!existing) return failed(c, "Source not found", 404);
  const references = (await listCollections(c.env)).filter((collection) => collection.sourceIds.includes(existing.id)).map((collection) => collection.id);
  if (references.length > 0) return failed(c, `Source is used by collections: ${references.join(", ")}`, 409);
  await archiveAndDeleteResource(
    c.env,
    "source",
    existing.id,
    existing as unknown as JsonMap,
    [
      c.env.DB.prepare("DELETE FROM sources WHERE id = ?").bind(existing.id),
      deleteResourceGrantsStatement(c.env, "source", existing.id),
    ],
  );
  return success(c, { deleted: true, references: [] });
});

apiRoutes.get("/collections", async (c) => success(c, (await listCollections(c.env)).map(toApiCollection)));
apiRoutes.post("/collections", async (c) => {
  const input = await c.req.json<JsonMap>();
  const payloadError = validateCollectionPayload(input);
  if (payloadError) return failed(c, payloadError);
  const idError = validateRecordId(input.id || input.name, "Collection");
  if (idError) return failed(c, idError);
  const collection = fromApiCollection(input);
  if (await getCollection(c.env, collection.id || "")) return failed(c, "Collection id already exists", 409);
  const validationError = await validateCollection(c.env, collection);
  if (validationError) return failed(c, validationError);
  return success(c, toApiCollection(await upsertCollection(c.env, collection)));
});
apiRoutes.put("/collections", async (c) => {
  const input = await c.req.json().catch(() => []);
  if (!Array.isArray(input)) return failed(c, "Collection sort payload must be an array");
  return success(c, (await sortCollections(c.env, input.map((item) => stringValue(item.id || item.name || item)).filter(Boolean))).map(toApiCollection));
});
apiRoutes.post("/sort/collections", async (c) => success(c, (await sortCollections(c.env, await stringListBody(c))).map(toApiCollection)));

apiRoutes.get("/collections/:name", async (c) => {
  const collection = await getCollection(c.env, c.req.param("name"));
  if (!collection) return failed(c, "Collection not found", 404);
  return success(c, toApiCollection(collection));
});
apiRoutes.patch("/collections/:name", async (c) => {
  const existing = await getCollection(c.env, c.req.param("name"));
  if (!existing) return failed(c, "Collection not found", 404);
  const input = await c.req.json<JsonMap>();
  const payloadError = validateCollectionPayload(input, true);
  if (payloadError) return failed(c, payloadError);
  const collection = mergeCollection(existing, fromApiCollection(input, true));
  const validationError = await validateCollection(c.env, collection);
  if (validationError) return failed(c, validationError);
  return success(c, toApiCollection(await upsertCollection(c.env, collection)));
});
apiRoutes.delete("/collections/:name", async (c) => {
  const existing = await getCollection(c.env, c.req.param("name"));
  if (!existing) return failed(c, "Collection not found", 404);
  await archiveAndDeleteResource(
    c.env,
    "collection",
    existing.id,
    existing as unknown as JsonMap,
    [
      c.env.DB.prepare("DELETE FROM collections WHERE id = ?").bind(existing.id),
      deleteResourceGrantsStatement(c.env, "collection", existing.id),
    ],
  );
  return success(c, { deleted: true });
});

apiRoutes.get("/templates", async (c) => success(c, (await listTemplates(c.env)).map(toApiTemplate)));
apiRoutes.post("/templates", async (c) => {
  try {
    const input = await parseJsonOrText(c) as JsonMap;
    if (!stringValue(input.name || input.id)) return failed(c, "Template name is required");
    return success(c, toApiTemplate(await upsertTemplate(c.env, fromApiTemplate(input))));
  } catch (error) {
    return failed(c, error instanceof Error ? error.message : String(error), errorStatus(error, 400));
  }
});
apiRoutes.get("/templates/:name", async (c) => {
  const template = await getTemplate(c.env, c.req.param("name"));
  if (!template) return failed(c, "Template not found", 404);
  return success(c, toApiTemplate(template));
});
apiRoutes.patch("/templates/:name", async (c) => {
  try {
    const existing = await getTemplate(c.env, c.req.param("name"));
    if (!existing) return failed(c, "Template not found", 404);
    return success(c, toApiTemplate(await upsertTemplate(c.env, { ...fromApiTemplate(await parseJsonOrText(c) as JsonMap), id: existing.id })));
  } catch (error) {
    return failed(c, error instanceof Error ? error.message : String(error), errorStatus(error, 400));
  }
});
apiRoutes.delete("/templates/:name", async (c) => {
  try {
    const existing = await getTemplate(c.env, c.req.param("name"));
    if (!existing) return failed(c, "Template not found", 404);
    if (BUILTIN_TEMPLATE_IDS.has(existing.id)) return failed(c, "Built-in templates cannot be deleted", 400);
    await archiveAndDeleteResource(
      c.env,
      "template",
      existing.id,
      existing as unknown as JsonMap,
      c.env.DB.prepare("DELETE FROM templates WHERE id = ?").bind(existing.id),
    );
    return success(c, { deleted: true });
  } catch (error) {
    return failed(c, error instanceof Error ? error.message : String(error), 400);
  }
});

apiRoutes.get("/files", async (c) => success(c, (await listFiles(c.env)).map((file) => toApiFile(file, true))));
apiRoutes.post("/files", async (c) => {
  const input = await c.req.json<JsonMap>();
  const payloadError = validateFilePayload(input);
  if (payloadError) return failed(c, payloadError);
  const idError = validateRecordId(input.id || input.name, "File");
  if (idError) return failed(c, idError);
  const file = fromApiFile(input);
  if (await getFile(c.env, file.id || "")) return failed(c, "File id already exists", 409);
  const validationError = await validateFile(c.env, file);
  if (validationError) return failed(c, validationError);
  return success(c, toApiFile(await upsertFile(c.env, file)));
});
apiRoutes.put("/files", async (c) => {
  const input = await c.req.json().catch(() => []);
  if (!Array.isArray(input)) return failed(c, "File sort payload must be an array");
  return success(c, (await sortFiles(c.env, input.map((item) => stringValue(item.id || item.name || item)).filter(Boolean))).map((file) => toApiFile(file, true)));
});
apiRoutes.post("/sort/files", async (c) => success(c, (await sortFiles(c.env, await stringListBody(c))).map((file) => toApiFile(file, true))));

apiRoutes.get("/files/:name", async (c) => {
  const file = await getFile(c.env, c.req.param("name"));
  if (!file) return failed(c, "File not found", 404);
  return success(c, toApiFile(file));
});
apiRoutes.patch("/files/:name", async (c) => {
  const existing = await getFile(c.env, c.req.param("name"));
  if (!existing) return failed(c, "File not found", 404);
  const input = await c.req.json<JsonMap>();
  const payloadError = validateFilePayload(input, true);
  if (payloadError) return failed(c, payloadError);
  const file = { ...existing, ...fromApiFile(input, true), id: existing.id } as Partial<FileRecord>;
  const validationError = await validateFile(c.env, file);
  if (validationError) return failed(c, validationError);
  return success(c, toApiFile(await upsertFile(c.env, file)));
});
apiRoutes.delete("/files/:name", async (c) => {
  const existing = await getFile(c.env, c.req.param("name"));
  if (!existing) return failed(c, "File not found", 404);
  await archiveAndDeleteResource(
    c.env,
    "file",
    existing.id,
    existing as unknown as JsonMap,
    [
      c.env.DB.prepare("DELETE FROM files WHERE id = ?").bind(existing.id),
      deleteResourceGrantsStatement(c.env, "file", existing.id),
    ],
  );
  return success(c, { deleted: true });
});

apiRoutes.post("/preview/file", async (c) => {
  const input = await c.req.json<JsonMap>();
  try {
    const file = fromApiFile(input);
    const validationError = await validateFile(c.env, file);
    if (validationError) return failed(c, validationError, 400);
    const result = await buildFileContent(c.env, file as FileRecord, {
      requestUrl: new URL("https://sub-store.local/preview"),
      settings: await getSettings(c.env),
    });
    return success(c, { content: result.body, contentType: result.contentType });
  } catch (error) {
    return failed(c, error instanceof Error ? error.message : String(error), 400);
  }
});

apiRoutes.get("/link/file/:name", async (c) => {
  const file = await getFile(c.env, c.req.param("name"));
  if (!file) return failed(c, "File not found", 404);
  const path = ["/download", "file", encodeURIComponent(file.id)].join("/");
  const url = new URL(path, getPublicBaseUrl(c));
  if (c.env.SUB_STORE_PUBLIC_DOWNLOAD_TOKEN) url.searchParams.set("token", c.env.SUB_STORE_PUBLIC_DOWNLOAD_TOKEN);
  return success(c, { url: url.toString(), tokenIncluded: Boolean(c.env.SUB_STORE_PUBLIC_DOWNLOAD_TOKEN) });
});

apiRoutes.get("/artifacts", async (c) => success(c, (await listArtifacts(c.env)).map(toApiArtifact)));
apiRoutes.post("/artifacts", async (c) => {
  const input = await c.req.json<JsonMap>();
  const payloadError = validateArtifactPayload(input, false);
  if (payloadError) return failed(c, payloadError);
  const idError = validateArtifactId(input.id || input.name);
  if (idError) return failed(c, idError);
  const artifact = fromApiArtifact(input);
  if (await getArtifact(c.env, artifact.id || "")) return failed(c, "Artifact id already exists", 409);
  const sourceError = await validateArtifactSource(c.env, artifact);
  if (sourceError) return failed(c, sourceError);
  return success(c, toApiArtifact(await upsertArtifact(c.env, artifact)));
});
apiRoutes.get("/artifacts/:name", async (c) => {
  const artifact = await getArtifact(c.env, c.req.param("name"));
  if (!artifact) return failed(c, "Artifact not found", 404);
  return success(c, toApiArtifact(artifact));
});
apiRoutes.patch("/artifacts/:name", async (c) => {
  const existing = await getArtifact(c.env, c.req.param("name"));
  if (!existing) return failed(c, "Artifact not found", 404);
  const input = await c.req.json<JsonMap>();
  const payloadError = validateArtifactPayload(input, true);
  if (payloadError) return failed(c, payloadError);
  const partial = fromApiArtifact(input, true);
  const nextId = partial.id || existing.id;
  if (nextId !== existing.id) {
    const idError = validateArtifactId(nextId);
    if (idError) return failed(c, idError);
    if (await getArtifact(c.env, nextId)) return failed(c, "Artifact id already exists", 409);
  }
  const artifact = { ...existing, ...partial, id: nextId } as Partial<ArtifactRecord>;
  const sourceError = await validateArtifactSource(c.env, artifact);
  if (sourceError) return failed(c, sourceError);
  let remote: Awaited<ReturnType<typeof removeArtifactRemoteFile>> | undefined;
  if (nextId !== existing.id) {
    // The id doubles as the remote filename, so clean up the file stored under the old name.
    remote = await removeArtifactRemoteFile(c.env, existing, await getSettings(c.env));
  }
  const updated = await upsertArtifact(c.env, artifact);
  if (nextId !== existing.id) {
    await deleteArtifact(c.env, existing.id);
  }
  return success(c, { ...toApiArtifact(updated), renamedFrom: nextId !== existing.id ? existing.id : undefined, remote });
});
apiRoutes.delete("/artifacts/:name", async (c) => {
  const existing = await getArtifact(c.env, c.req.param("name"));
  if (!existing) return failed(c, "Artifact not found", 404);
  const remote = await removeArtifactRemoteFile(c.env, existing, await getSettings(c.env));
  await deleteArtifact(c.env, existing.id);
  return success(c, { deleted: true, remote });
});
apiRoutes.get("/platforms", async (c) => success(c, (await listPlatforms(c.env)).map(toApiPlatform)));
apiRoutes.post("/platforms", async (c) => {
  const input = await c.req.json<JsonMap>();
  const payloadError = validatePlatformPayload(input, false);
  if (payloadError) return failed(c, payloadError);
  const idError = validatePlatformId(input.id || input.name);
  if (idError) return failed(c, idError);
  const platform = fromApiPlatform(input);
  if (await getPlatform(c.env, platform.id || "")) return failed(c, "Platform id already exists", 409);
  return success(c, toApiPlatform(await upsertPlatform(c.env, platform)));
});
apiRoutes.get("/platforms/:name", async (c) => {
  const platform = await getPlatform(c.env, c.req.param("name"));
  if (!platform) return failed(c, "Platform not found", 404);
  return success(c, toApiPlatform(platform));
});
apiRoutes.patch("/platforms/:name", async (c) => {
  const existing = await getPlatform(c.env, c.req.param("name"));
  if (!existing) return failed(c, "Platform not found", 404);
  const input = await c.req.json<JsonMap>();
  const payloadError = validatePlatformPayload(input, true);
  if (payloadError) return failed(c, payloadError);
  const partial = fromApiPlatform(input, true);
  const nextId = partial.id || existing.id;
  if (nextId !== existing.id) {
    const idError = validatePlatformId(nextId);
    if (idError) return failed(c, idError);
    if (await getPlatform(c.env, nextId)) return failed(c, "Platform id already exists", 409);
  }
  const platform = { ...existing, ...partial, id: nextId } as Partial<SyncPlatformRecord>;
  const updated = await upsertPlatform(c.env, platform);
  if (nextId !== existing.id) {
    // Re-point tasks to the new id before dropping the old row.
    const referencing = (await listArtifacts(c.env)).filter((artifact) => artifact.platformId === existing.id);
    for (const artifact of referencing) {
      await upsertArtifact(c.env, { ...artifact, platformId: nextId });
    }
    await deletePlatform(c.env, existing.id);
  }
  return success(c, toApiPlatform(updated));
});
apiRoutes.delete("/platforms/:name", async (c) => {
  const existing = await getPlatform(c.env, c.req.param("name"));
  if (!existing) return failed(c, "Platform not found", 404);
  const usedBy = (await listArtifacts(c.env)).filter((artifact) => artifact.platformId === existing.id);
  if (usedBy.length > 0) {
    return failed(c, `Platform is used by ${usedBy.length} sync task(s): ${usedBy.map((artifact) => artifact.id).join(", ")}`, 409);
  }
  await deletePlatform(c.env, existing.id);
  return success(c, { deleted: true });
});
apiRoutes.get("/sync/artifacts", async (c) => {
  const results = await syncAllArtifacts(c.env, () => listArtifacts(c.env), {
    runtime: { waitUntil: (promise: Promise<unknown>) => c.executionCtx.waitUntil(promise) },
  });
  return success(c, results.map((result) => ({
    id: result.artifact.id,
    name: result.artifact.name,
    status: result.remote,
    url: result.artifact.url,
    error: result.error,
    syncedAt: result.artifact.syncedAt,
  })));
});
apiRoutes.get("/sync/artifact/:name", async (c) => {
  const artifact = await getArtifact(c.env, c.req.param("name"));
  if (!artifact) return failed(c, "Artifact not found", 404);
  const result = await syncArtifact(c.env, artifact, {
    runtime: { waitUntil: (promise: Promise<unknown>) => c.executionCtx.waitUntil(promise) },
  });
  if (result.remote === "failed") {
    return failed(c, `Sync failed: ${result.error || "unknown error"}`, 500);
  }
  return success(c, toApiArtifact(result.artifact));
});
apiRoutes.get("/link/artifact/:name", async (c) => {
  const artifact = await getArtifact(c.env, c.req.param("name"));
  if (!artifact) return failed(c, "Artifact not found", 404);
  const path = ["/download", "artifact", encodeURIComponent(artifact.id)].join("/");
  const url = new URL(path, getPublicBaseUrl(c));
  if (c.env.SUB_STORE_PUBLIC_DOWNLOAD_TOKEN) url.searchParams.set("token", c.env.SUB_STORE_PUBLIC_DOWNLOAD_TOKEN);
  return success(c, { url: url.toString(), tokenIncluded: Boolean(c.env.SUB_STORE_PUBLIC_DOWNLOAD_TOKEN), remoteUrl: artifact.url || undefined, gistUrl: artifact.channel === "gist" ? artifact.url || undefined : undefined });
});
apiRoutes.post("/preview/artifact", async (c) => {
  const input = await c.req.json<JsonMap>();
  const artifact = fromApiArtifact(input);
  const payloadError = validateArtifactPayload(input, false);
  if (payloadError) return failed(c, payloadError);
  const sourceError = await validateArtifactSource(c.env, artifact);
  if (sourceError) return failed(c, sourceError);
  try {
    const content = await buildArtifactOutput(c.env, artifact as ArtifactRecord, { settings: await getSettings(c.env) });
    return success(c, { content });
  } catch (error) {
    return failed(c, error instanceof Error ? error.message : String(error), 400);
  }
});

apiRoutes.get("/file/flow/:name", async (c) => {
  const file = await getFile(c.env, c.req.param("name"));
  if (!file) return flowFailed(c, "File not found", 404);
  const subInfoUrl = stringValue(file.subInfoUrl);
  if (!subInfoUrl) return flowFailed(c, "No flow info");
  try {
    const info = await fetchFileFlowInfo(subInfoUrl, stringValue(file.subInfoUa) || stringValue(file.ua) || "clash.meta/v1.19.24");
    const flow = parseFlowHeaders(info?.subscriptionUserinfo || "");
    if (!flow) return flowFailed(c, "No flow info");
    return success(c, flow);
  } catch (error) {
    return flowFailed(c, error instanceof Error ? error.message : String(error), 500);
  }
});

apiRoutes.get("/shares", async (c) => success(c, await listDownloadGrants(c.env)));
apiRoutes.post("/shares", async (c) => {
  const input: JsonMap = await c.req.json<JsonMap>().catch(() => ({}));
  const resourceType = (["source", "collection", "file"] as const).find((item) => item === String(input.resourceType));
  const resourceId = stringValue(input.resourceId);
  if (!resourceType || !resourceId) return failed(c, "Share resourceType and resourceId are required", 400);
  const resourceExists = resourceType === "source"
    ? Boolean(await getSource(c.env, resourceId))
    : resourceType === "file"
      ? Boolean(await getFile(c.env, resourceId))
      : Boolean(await getCollection(c.env, resourceId));
  if (!resourceExists) return failed(c, "Share resource does not exist", 404);
  const target = input.target ? normalizeTargetAlias(input.target) : undefined;
  if (input.target && !target) return failed(c, "Unsupported target", 400);
  if (resourceType === "file" && target) return failed(c, "File shares do not support a target restriction", 400);
  const expiresIn = numberValue(input.expiresIn, 0, 0, 365 * 24 * 60 * 60);
  const expiresAt = input.expiresAt
    ? numberValue(input.expiresAt, 0, Date.now() + 60_000, Date.now() + MAX_SHARE_LIFETIME_MS)
    : expiresIn > 0 ? Date.now() + expiresIn * 1000 : undefined;
  const created = await createDownloadGrant(c.env, { resourceType, resourceId, target, expiresAt });
  const path = ["/download", resourceType, encodeURIComponent(resourceId), target].filter(Boolean).join("/");
  const url = new URL(path, getPublicBaseUrl(c));
  url.searchParams.set("token", created.token);
  return success(c, { ...created.grant, token: created.token, url: url.toString() });
});
apiRoutes.patch("/shares/:id", async (c) => {
  const input: JsonMap = await c.req.json<JsonMap>().catch(() => ({}));
  // null clears the expiry; anything else must be a future timestamp within the same limit POST allows.
  let expiresAt: number | null | undefined;
  if (input.expiresAt === null) {
    expiresAt = null;
  } else if (input.expiresAt !== undefined) {
    expiresAt = parseShareExpiry(input.expiresAt);
    if (expiresAt === undefined) return failed(c, "Share expiresAt must be null or a future timestamp within 365 days", 400);
  }
  const updated = await updateDownloadGrant(c.env, c.req.param("id"), {
    enabled: typeof input.enabled === "boolean" ? input.enabled : undefined,
    expiresAt,
  });
  return updated ? success(c, updated) : failed(c, "Share not found", 404);
});
apiRoutes.delete("/shares/:id", async (c) => {
  const snapshot = await getDownloadGrantSnapshot(c.env, c.req.param("id"));
  if (!snapshot) return failed(c, "Share not found", 404);
  await archiveAndDeleteResource(
    c.env,
    "share",
    snapshot.id,
    snapshot as unknown as JsonMap,
    c.env.DB.prepare("DELETE FROM download_grants WHERE id = ?").bind(snapshot.id),
  );
  return success(c, { deleted: true });
});

apiRoutes.get("/recycle-bin", async (c) => success(c, await listRecycleBin(c.env)));
apiRoutes.delete("/recycle-bin/:id", async (c) => {
  const existing = await getRecycleBinEntry(c.env, c.req.param("id"));
  if (!existing) return failed(c, "Recycle entry not found", 404);
  await deleteRecycleBinEntry(c.env, existing.id);
  return success(c, { deleted: true });
});
apiRoutes.post("/recycle-bin/:id/restore", async (c) => {
  const entry = await getRecycleBinEntry(c.env, c.req.param("id"));
  if (!entry) return failed(c, "Recycle entry not found", 404);
  try {
    // The upsert and the recycle entry removal run in one D1 batch so a failure cannot lose or duplicate the entry.
    const createdAt = Number(entry.snapshot.createdAt) || undefined;
    let restore: D1PreparedStatement;
    if (entry.resourceType === "source") {
      if (await getSource(c.env, entry.resourceId)) return failed(c, "Source id already exists", 409);
      restore = (await prepareSourceUpsert(c.env, entry.snapshot as Partial<SourceRecord>, { createdAt })).statement;
    } else if (entry.resourceType === "collection") {
      if (await getCollection(c.env, entry.resourceId)) return failed(c, "Collection id already exists", 409);
      const validationError = await validateCollection(c.env, entry.snapshot as Partial<CollectionRecord>);
      if (validationError) return failed(c, validationError, 409);
      restore = (await prepareCollectionUpsert(c.env, entry.snapshot as Partial<CollectionRecord>, { createdAt })).statement;
    } else if (entry.resourceType === "template") {
      if (await getTemplate(c.env, entry.resourceId)) return failed(c, "Template id already exists", 409);
      restore = (await prepareTemplateUpsert(c.env, entry.snapshot as Partial<TemplateRecord>, { createdAt })).statement;
    } else if (entry.resourceType === "file") {
      if (await getFile(c.env, entry.resourceId)) return failed(c, "File id already exists", 409);
      restore = (await prepareFileUpsert(c.env, entry.snapshot as Partial<FileRecord>, { createdAt })).statement;
    } else {
      if (await getDownloadGrant(c.env, entry.resourceId)) return failed(c, "Share id already exists", 409);
      restore = restoreDownloadGrantStatement(c.env, entry.snapshot);
    }
    await c.env.DB.batch([restore, recycleBinDeleteStatement(c.env, entry.id)]);
    return success(c, { restored: true, resourceType: entry.resourceType, resourceId: entry.resourceId });
  } catch (error) {
    return failed(c, error instanceof Error ? error.message : String(error), 409);
  }
});

apiRoutes.post("/utils/node-info", async (c) => {
  const input: JsonMap = await c.req.json<JsonMap>().catch(() => ({}));
  const server = stringValue(input.server).replace(/^\[|\]$/g, "").trim();
  if (!server) return failed(c, "Node server is required", 400);
  const settings = await getSettings(c.env);
  const configured = stringValue(settings.nodeInfoApiUrl) || "https://ipwho.is/{ip}";
  if (!configured.startsWith("https://") || !configured.includes("{ip}")) return failed(c, "Node info API must be an HTTPS URL containing {ip}", 400);
  try {
    const response = await fetch(configured.replace("{ip}", encodeURIComponent(server)), {
      headers: { accept: "application/json", "user-agent": "Sub-Store-Cloudflare/1.0" },
    });
    if (!response.ok) throw new Error(`Node info provider failed: ${response.status}`);
    const body = await readResponseText(response, MAX_FLOW_RESPONSE_BYTES, "Node info response");
    const data = JSON.parse(body) as JsonMap;
    if (data.success === false) throw new Error(stringValue(data.message) || "Node info lookup failed");
    return success(c, {
      ip: stringValue(data.ip),
      country: stringValue(data.country),
      region: stringValue(data.region),
      city: stringValue(data.city),
      connection: objectValue(data.connection),
    });
  } catch (error) {
    return failed(c, error instanceof Error ? error.message : String(error), 502);
  }
});

apiRoutes.post("/preview/source", async (c) => {
  const input = await c.req.json<JsonMap>();
  try {
    if (input.source === "local" || input.content) {
      return success(c, await previewSourceContent(toSubscriptionSource(input), await getSettings(c.env)));
    }
    const source = toSubscriptionSource(input);
    return success(c, await previewSubscription({ source, sources: [source], settings: await getSettings(c.env) }));
  } catch (error) {
    return failed(c, error instanceof Error ? error.message : String(error), 400);
  }
});

apiRoutes.post("/preview/collection", async (c) => {
  const input = await c.req.json<JsonMap>();
  try {
    const collection = toSubscriptionCollection(input);
    return success(c, await previewSubscription({ collection, sources: await getSubscriptionSources(c.env, collection.sourceIds), settings: await getSettings(c.env) }));
  } catch (error) {
    return failed(c, error instanceof Error ? error.message : String(error), 400);
  }
});

apiRoutes.get("/link/source/:name", async (c) => {
  const sub = await getSource(c.env, c.req.param("name"));
  if (!sub) return failed(c, "Source not found", 404);
  const link = buildDownloadLink(c, "source", sub.id);
  if (!link) return failed(c, "Unsupported target", 400);
  return success(c, link);
});
apiRoutes.get("/link/collection/:name", async (c) => {
  const collection = await getCollection(c.env, c.req.param("name"));
  if (!collection) return failed(c, "Collection not found", 404);
  const link = buildDownloadLink(c, "collection", collection.id);
  if (!link) return failed(c, "Unsupported target", 400);
  return success(c, link);
});

apiRoutes.get("/source/flow/:name", async (c) => {
  const sub = await getSource(c.env, c.req.param("name"));
  if (!sub) return flowFailed(c, "Source not found", 404);
  const parsed = parseFlowRequest(toApiSource(sub), await getSettings(c.env));
  if (!parsed) return flowFailed(c, "No flow info");

  try {
    const headers = await fetchFlowHeaders(parsed);
    const flow = parseFlowHeaders([stringValue(sub.meta.subUserinfo), headers].filter(Boolean).join("; "));
    if (!flow) return flowFailed(c, "No flow info");
    return success(c, flow);
  } catch (error) {
    return flowFailed(c, error instanceof Error ? error.message : String(error), 500);
  }
});

function envPayload(env: SubStoreEnv) {
  return {
    app: env.SUB_STORE_APP_NAME || "Sub-Store Cloudflare",
    backend: "Cloudflare",
    version: FRONTEND_VERSION,
    runtime: "Cloudflare Workers",
    storage: "D1",
    feature: {
      buildTimeScripts: true,
      proxyConversion: true,
      ruleConversion: true,
      scopedShares: true,
      recycleBin: true,
      nodeInfo: true,
      surgeMac: true,
      files: true,
    },
    meta: {
      cloudflare: {
        env: {
          SUB_STORE_BACKEND_CUSTOM_NAME: env.SUB_STORE_APP_NAME || "Sub-Store Cloudflare",
          SUB_STORE_DOCKER: "false",
        },
      },
    },
  };
}

function defaultSettings(env: SubStoreEnv) {
  return {
    defaultUserAgent: "clash.meta/v1.19.24",
    defaultFlowUserAgent: "clash.meta/v1.19.24",
    defaultTimeout: "30000",
    backendRequestConcurrency: "3",
    backendRequestConcurrencyWaitTime: "0",
    remoteCacheTtl: "300",
    remoteCacheStaleOnError: true,
    nodeInfoApiUrl: "https://ipwho.is/{ip}",
    theme: { auto: true, name: "light", dark: "dark", light: "light" },
    appearanceSetting: {
      isSimpleMode: true,
      isLeftRight: false,
      isDefaultIcon: false,
      isIconColor: false,
      isShowIcon: true,
      isSimpleShowRemark: false,
      isEditorCommon: false,
      manualSubscriptionsDisplayMode: "collapsed",
      editorGroupingMode: "always",
      isSimpleReicon: false,
      isSubItemMenuFold: true,
      showFloatingRefreshButton: false,
      showFloatingAddButton: false,
      createItemPosition: "bottom",
      displayPreviewInWebPage: true,
      subProgressStyle: "hidden",
      listPageViewMode: "single-column",
      listPageViewModeInWideScreenNarrowMode: "single-column",
      useNarrowModeOnWideScreen: false,
    },
    appName: env.SUB_STORE_APP_NAME || "Sub-Store Cloudflare",
  };
}

function mergeSettings(base: JsonMap, input: JsonMap) {
  return {
    ...base,
    ...input,
    theme: { ...objectValue(base.theme), ...objectValue(input.theme) },
    appearanceSetting: { ...objectValue(base.appearanceSetting), ...objectValue(input.appearanceSetting) },
  };
}

function toApiSource(source: SourceRecord) {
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

function fromApiSource(input: JsonMap, partial = false): Partial<SourceRecord> {
  const id = stringValue(input.id || input.name);
  const name = partial ? stringValue(input.name) : stringValue(input.name || input.id);
  const output: Partial<SourceRecord> = {};
  if (!partial || id) output.id = id;
  if (!partial || name) output.name = name;
  if (!partial || "type" in input) output.type = input.type === "local" ? "local" : "remote";
  if (!partial || "url" in input) output.url = stringValue(input.url);
  if (!partial || "content" in input) output.content = stringValue(input.content);
  if (!partial || "enabled" in input) output.enabled = input.enabled !== false;
  if (!partial || "filters" in input || "process" in input) output.filters = filterList(input.filters, input.process);
  if (!partial || "meta" in input) output.meta = objectValue(input.meta);
  return output;
}

function mergeSource(existing: SourceRecord, next: Partial<SourceRecord>) {
  return { ...existing, ...next, id: existing.id, meta: { ...existing.meta, ...next.meta } };
}

function toApiCollection(collection: CollectionRecord) {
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

function fromApiCollection(input: JsonMap, partial = false): Partial<CollectionRecord> {
  const id = stringValue(input.id || input.name);
  const name = partial ? stringValue(input.name) : stringValue(input.name || input.id);
  const output: Partial<CollectionRecord> = {};
  if (!partial || id) output.id = id;
  if (!partial || name) output.name = name;
  if (!partial || "sourceIds" in input) output.sourceIds = stringArray(input.sourceIds);
  if (!partial || "filters" in input || "process" in input) output.filters = filterList(input.filters, input.process);
  if (!partial || "templateId" in input) output.templateId = stringValue(input.templateId) || undefined;
  if (!partial || "ignoreFailed" in input) output.ignoreFailed = input.ignoreFailed !== false;
  if (!partial || "enabled" in input) output.enabled = input.enabled !== false;
  if (!partial || "meta" in input) output.meta = objectValue(input.meta);
  return output;
}

function mergeCollection(existing: CollectionRecord, next: Partial<CollectionRecord>) {
  return { ...existing, ...next, id: existing.id, meta: { ...existing.meta, ...next.meta } };
}

function toApiArtifact(artifact: ArtifactRecord) {
  return {
    id: artifact.id,
    name: artifact.name,
    sourceType: artifact.sourceType,
    source: artifact.source,
    target: artifact.target,
    displayName: artifact.displayName,
    upload: artifact.upload,
    channel: artifact.channel,
    platformId: artifact.platformId,
    url: artifact.url,
    syncedAt: artifact.syncedAt,
    lastSyncError: typeof artifact.meta.lastSyncError === "string" ? artifact.meta.lastSyncError : undefined,
    createdAt: artifact.createdAt,
    updatedAt: artifact.updatedAt,
  };
}

function fromApiArtifact(input: JsonMap, partial = false): Partial<ArtifactRecord> {
  const id = stringValue(input.id || input.name);
  const name = partial ? stringValue(input.name) : stringValue(input.name || input.id);
  const output: Partial<ArtifactRecord> = {};
  if (!partial || id) output.id = id;
  if (!partial || name) output.name = name;
  if (!partial || "sourceType" in input) {
    output.sourceType = input.sourceType === "collection" || input.sourceType === "file" ? input.sourceType : "source";
  }
  if (!partial || "source" in input) output.source = stringValue(input.source);
  if (!partial || "target" in input) output.target = normalizeDownloadTarget(input.target) || "mihomo";
  if (!partial || "displayName" in input) output.displayName = stringValue(input.displayName);
  if (!partial || "upload" in input) output.upload = input.upload !== false;
  if (!partial || "channel" in input) output.channel = input.channel === "s3" ? "s3" : "gist";
  if (!partial || "platformId" in input) output.platformId = stringValue(input.platformId);
  return output;
}

function validateArtifactPayload(input: JsonMap, partial: boolean) {
  if (!partial || "sourceType" in input) {
    if (!["source", "collection", "file"].includes(stringValue(input.sourceType) || "source")) {
      return "Artifact sourceType is invalid";
    }
  }
  if (!partial || "source" in input) {
    if (!stringValue(input.source)) return "Artifact source is required";
  }
  if (!partial || "target" in input) {
    if (!normalizeDownloadTarget(input.target)) return "Unsupported target";
  }
  if (!partial || "channel" in input) {
    if (!["gist", "s3"].includes(stringValue(input.channel) || "gist")) return "Artifact channel is invalid";
  }
  return undefined;
}

async function validateArtifactSource(env: SubStoreEnv, artifact: Partial<ArtifactRecord>) {
  if (!artifact.source) return "Artifact source is required";
  const exists = artifact.sourceType === "collection"
    ? Boolean(await getCollection(env, artifact.source))
    : artifact.sourceType === "file"
      ? Boolean(await getFile(env, artifact.source))
      : Boolean(await getSource(env, artifact.source));
  if (!exists) return `Artifact source ${artifact.source} does not exist`;
  if (artifact.platformId && !(await getPlatform(env, artifact.platformId))) {
    return `Sync platform ${artifact.platformId} does not exist`;
  }
  return undefined;
}

function toApiPlatform(platform: SyncPlatformRecord) {
  return {
    id: platform.id,
    name: platform.name,
    type: platform.type,
    gistToken: platform.gistToken,
    githubApiUrl: platform.githubApiUrl,
    s3Endpoint: platform.s3Endpoint,
    s3Region: platform.s3Region,
    s3Bucket: platform.s3Bucket,
    s3AccessKeyId: platform.s3AccessKeyId,
    s3SecretAccessKey: platform.s3SecretAccessKey,
    createdAt: platform.createdAt,
    updatedAt: platform.updatedAt,
  };
}

function fromApiPlatform(input: JsonMap, partial = false): Partial<SyncPlatformRecord> {
  const id = stringValue(input.id || input.name);
  const output: Partial<SyncPlatformRecord> = {};
  if (!partial || id) output.id = id;
  // Name stays empty when unset; the UI (and label pickers) fall back to the id.
  if (!partial || "name" in input) output.name = stringValue(input.name);
  if (!partial || "type" in input) output.type = input.type === "s3" ? "s3" : "gist";
  for (const field of ["gistToken", "githubApiUrl", "s3Endpoint", "s3Region", "s3Bucket", "s3AccessKeyId", "s3SecretAccessKey"] as const) {
    if (!partial || field in input) output[field] = stringValue(input[field]);
  }
  return output;
}

function validatePlatformPayload(input: JsonMap, partial: boolean) {
  if (!partial || "type" in input) {
    if (!["gist", "s3"].includes(stringValue(input.type) || "gist")) return "Platform type is invalid";
  }
  return undefined;
}

function toApiFile(file: FileRecord, stripContent = false) {
  return {
    id: file.id,
    name: file.name,
    type: file.type,
    source: file.source,
    url: file.url,
    content: stripContent ? "" : file.content,
    ua: file.ua,
    mergeSources: file.mergeSources,
    ignoreFailedRemote: file.ignoreFailedRemote,
    sourceType: file.sourceType,
    sourceName: file.sourceName,
    mode: file.mode,
    subInfoUrl: file.subInfoUrl,
    subInfoUa: file.subInfoUa,
    remark: file.remark,
    tag: file.tag,
    icon: file.icon,
    isIconColor: file.isIconColor,
    process: file.process,
    displayName: file.displayName,
    download: file.download,
    meta: file.meta,
    createdAt: file.createdAt,
    updatedAt: file.updatedAt,
  };
}

function fromApiFile(input: JsonMap, partial = false): Partial<FileRecord> {
  const id = stringValue(input.id || input.name);
  const name = partial ? stringValue(input.name) : stringValue(input.name || input.id);
  const output: Partial<FileRecord> = {};
  if (!partial || id) output.id = id;
  if (!partial || name) output.name = name;
  if (!partial || "type" in input) output.type = input.type === "mihomoConfig" ? "mihomoConfig" : "text";
  if (!partial || "source" in input) output.source = input.source === "remote" ? "remote" : "local";
  if (!partial || "url" in input) output.url = stringValue(input.url);
  if (!partial || "content" in input) output.content = stringValue(input.content);
  if (!partial || "ua" in input) output.ua = stringValue(input.ua);
  if (!partial || "mergeSources" in input) output.mergeSources = input.mergeSources === "localFirst" || input.mergeSources === "remoteFirst" ? input.mergeSources : "";
  if (!partial || "ignoreFailedRemote" in input) output.ignoreFailedRemote = input.ignoreFailedRemote === true;
  if (!partial || "sourceType" in input) output.sourceType = stringValue(input.sourceType);
  if (!partial || "sourceName" in input) output.sourceName = stringValue(input.sourceName);
  if (!partial || "mode" in input) output.mode = stringValue(input.mode);
  if (!partial || "subInfoUrl" in input) output.subInfoUrl = stringValue(input.subInfoUrl);
  if (!partial || "subInfoUa" in input) output.subInfoUa = stringValue(input.subInfoUa);
  if (!partial || "remark" in input) output.remark = stringValue(input.remark);
  if (!partial || "tag" in input) output.tag = stringArray(input.tag);
  if (!partial || "icon" in input) output.icon = stringValue(input.icon);
  if (!partial || "isIconColor" in input) output.isIconColor = input.isIconColor !== false;
  if (!partial || "process" in input) output.process = fileProcessList(input.process);
  if (!partial || "displayName" in input) output.displayName = stringValue(input.displayName);
  if (!partial || "download" in input) output.download = input.download === true;
  if (!partial || "meta" in input) output.meta = objectValue(input.meta);
  return output;
}

function fileProcessList(input: unknown): FileRecord["process"] {
  return Array.isArray(input)
    ? (input.filter((item) => item && typeof item === "object" && !Array.isArray(item)) as FileRecord["process"])
    : [];
}

async function validateFile(env: SubStoreEnv, input: Partial<FileRecord>) {
  const idError = validateRecordId(input.id, "File");
  if (idError) return idError;
  const type = input.type === "mihomoConfig" ? "mihomoConfig" : "text";
  const processError = validateFileProcess(input.process || []);
  if (processError) return processError;
  if (type === "text") {
    const hasContent = Boolean(stringValue(input.content));
    const urls = stringValue(input.url).split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    if (!hasContent && urls.length === 0) return "File needs local content or a remote URL";
    if (urls.some((url) => !/^https?:\/\//i.test(url))) return "File URLs must use http or https";
    return undefined;
  }
  const sourceType = stringValue(input.sourceType) || (input.source === "remote" && stringValue(input.url) ? "remote" : stringValue(input.content) ? "local" : "none");
  if (!["none", "remote", "local", "subscription", "collection"].includes(sourceType)) return "File sourceType is invalid";
  if (sourceType === "remote") {
    const urls = stringValue(input.url).split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    if (urls.length === 0) return "mihomoConfig file with remote source needs a URL";
    if (urls.some((url) => !/^https?:\/\//i.test(url))) return "File URLs must use http or https";
  }
  if (sourceType === "local" && !stringValue(input.content)) return "mihomoConfig file with local source needs content";
  if (sourceType === "subscription" || sourceType === "collection") {
    const sourceName = stringValue(input.sourceName);
    if (!sourceName) return `mihomoConfig file with ${sourceType} source needs sourceName`;
    const exists = sourceType === "subscription" ? Boolean(await getSource(env, sourceName)) : Boolean(await getCollection(env, sourceName));
    if (!exists) return `mihomoConfig file references missing ${sourceType}: ${sourceName}`;
  }
  return undefined;
}

function validateFilePayload(input: JsonMap, partial = false) {
  if ((!partial || "type" in input) && input.type !== "text" && input.type !== "mihomoConfig") {
    return "File type must be text or mihomoConfig";
  }
  return undefined;
}

function toApiTemplate(template: TemplateRecord) {
  return {
    id: template.id,
    name: template.name,
    target: template.target,
    config: template.config,
    readonly: BUILTIN_TEMPLATE_IDS.has(template.id),
  };
}

function fromApiTemplate(input: JsonMap): Partial<TemplateRecord> {
  return {
    id: stringValue(input.id || input.name),
    name: stringValue(input.name || input.id),
    target: normalizeTargetValue(input.target),
    config: parseTemplateConfig(input.config ?? input.content),
  };
}

function toSubscriptionSource(input: JsonMap): SubscriptionSource {
  const sub = fromApiSource(input);
  return {
    id: sub.id || "preview",
    name: sub.name || stringValue(input.name) || "Preview",
    type: sub.type || "remote",
    url: sub.url || "",
    content: sub.content || "",
    filters: sub.filters || [],
    enabled: sub.enabled !== false,
    meta: sub.meta || {},
  };
}

function toSubscriptionCollection(input: JsonMap): SubscriptionCollection {
  const collection = fromApiCollection(input);
  return {
    id: collection.id || "preview",
    name: collection.name || stringValue(input.name) || "Preview",
    sourceIds: collection.sourceIds || [],
    filters: collection.filters || [],
    templateId: collection.templateId || "",
    ignoreFailed: collection.ignoreFailed !== false,
    enabled: collection.enabled !== false,
    meta: collection.meta || {},
  };
}

function buildDownloadLink(c: ApiContext, kind: "source" | "collection", id: string) {
  const rawTarget = c.req.query("target");
  const target = normalizeDownloadTarget(rawTarget);
  if (rawTarget && !target) return undefined;
  const path = ["/download", kind, encodeURIComponent(id), target].filter(Boolean).join("/");
  const url = new URL(path, getPublicBaseUrl(c));
  if (c.env.SUB_STORE_PUBLIC_DOWNLOAD_TOKEN) url.searchParams.set("token", c.env.SUB_STORE_PUBLIC_DOWNLOAD_TOKEN);
  for (const key of ["url", "content", "ua", "userAgent"]) {
    const value = c.req.query(key);
    if (value) url.searchParams.set(key, value);
  }
  return { url: url.toString(), target: target || "auto", tokenIncluded: Boolean(c.env.SUB_STORE_PUBLIC_DOWNLOAD_TOKEN) };
}

function getPublicBaseUrl(c: ApiContext) {
  const publicHost = (c.env.SUB_STORE_PUBLIC_DOWNLOAD_HOSTS || "").split(",").map((host) => host.trim()).find(Boolean);
  if (publicHost) return `https://${publicHost}`;
  // Behind a tunnel/reverse proxy the worker sees plain HTTP, so trust the forwarded proto
  // to keep generated links on the scheme the visitor actually used.
  const forwardedProto = (c.req.header("x-forwarded-proto") || "").split(",")[0].trim().toLowerCase();
  const origin = new URL(c.req.url).origin;
  if (forwardedProto === "https" && origin.startsWith("http://")) return origin.replace(/^http:/, "https:");
  return origin;
}

function validateSource(input: Partial<SourceRecord>) {
  const idError = validateRecordId(input.id, "Source");
  if (idError) return idError;
  const scriptError = validateScriptActions(input.filters || []);
  if (scriptError) return scriptError;
  if (input.type === "local") {
    return stringValue(input.content) ? undefined : "Local source content is required";
  }
  const urls = stringValue(input.url).split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  if (urls.length === 0) return "Remote source URL is required";
  if (urls.some((url) => !/^https?:\/\//i.test(url))) return "Remote source URLs must use http or https";
  return undefined;
}

function validateSourcePayload(input: JsonMap, partial = false) {
  if ((!partial || "type" in input) && input.type !== "remote" && input.type !== "local") {
    return "Source type must be remote or local";
  }
  return undefined;
}

async function validateCollection(env: SubStoreEnv, input: Partial<CollectionRecord>) {
  const idError = validateRecordId(input.id, "Collection");
  if (idError) return idError;
  const scriptError = validateScriptActions(input.filters || []);
  if (scriptError) return scriptError;
  const sourceIds = input.sourceIds || [];
  const sourceIdSet = new Set((await listSourceNames(env)).map((source) => source.id));
  const missingSources = sourceIds.filter((id) => !sourceIdSet.has(id));
  if (missingSources.length > 0) return `Collection references missing sources: ${missingSources.join(", ")}`;

  const templateId = stringValue(input.templateId);
  if (templateId && !(await getTemplate(env, templateId))) return `Collection references missing template: ${templateId}`;
  return undefined;
}

function validateCollectionPayload(input: JsonMap, partial = false) {
  if ((!partial || "sourceIds" in input) && input.sourceIds !== undefined && !Array.isArray(input.sourceIds)) {
    return "Collection sourceIds must be an array";
  }
  return undefined;
}

function validateRecordId(input: unknown, label: string) {
  const id = stringValue(input);
  if (!id) return `${label} id is required`;
  if (!/^[a-z0-9_-]{1,64}$/.test(id)) {
    return `${label} id must use 1-64 lowercase letters, numbers, underscores, or hyphens`;
  }
  return undefined;
}

/** Artifact ids double as remote filenames (Gist / S3), so unicode (e.g. Chinese) is allowed. */
function validateArtifactId(input: unknown) {
  const id = stringValue(input).trim();
  if (!id) return "Artifact id is required";
  if (id === "." || id === "..") return "Artifact id is invalid";
  if (!/^[\p{L}\p{N}_.-]{1,100}$/u.test(id)) {
    return "Artifact id must use 1-100 letters (Chinese supported), numbers, underscores, hyphens, or dots";
  }
  return undefined;
}

/** Platform ids are user-facing labels (Chinese supported), same rules as artifact ids. */
function validatePlatformId(input: unknown) {
  const id = stringValue(input).trim();
  if (!id) return "Platform id is required";
  if (id === "." || id === "..") return "Platform id is invalid";
  if (!/^[\p{L}\p{N}_.-]{1,100}$/u.test(id)) {
    return "Platform id must use 1-100 letters (Chinese supported), numbers, underscores, hyphens, or dots";
  }
  return undefined;
}

function normalizeDownloadTarget(input: unknown): SubscriptionTarget | undefined {
  if (input === undefined || input === null || String(input) === "") return undefined;
  return normalizeTargetAlias(input);
}

function normalizeTargetValue(input: unknown): SubscriptionTarget {
  return normalizeTargetAlias(input) || "mihomo";
}

function normalizeRuleTarget(input: unknown): RuleTarget | undefined {
  const value = String(input || "").toLowerCase();
  if (["mihomo", "clash", "clashmeta", "clash-meta"].includes(value)) return "mihomo";
  if (value === "surge") return "surge";
  if (value === "loon") return "loon";
  if (["qx", "quanx", "quantumultx", "quantumult-x"].includes(value)) return "qx";
  return undefined;
}

async function stringListBody(c: ApiContext) {
  const input = await c.req.json().catch(() => []);
  return Array.isArray(input) ? input.map(String).filter(Boolean) : [];
}

async function parseJsonOrText(c: ApiContext) {
  const contentType = c.req.header("content-type") || "";
  if (contentType.includes("application/json")) {
    return c.req.json().catch(() => ({}));
  }
  const text = await c.req.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text) as JsonMap;
  } catch {
    return { content: text };
  }
}

function parseTemplateConfig(input: unknown) {
  if (input && typeof input === "object" && !Array.isArray(input)) return normalizeMihomoTemplateConfig(input as JsonMap);
  if (typeof input !== "string" || !input.trim()) throw new Error("Template config is required");
  try {
    const parsed = input.trim().startsWith("{") ? JSON.parse(input) : parseYaml(input);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return normalizeMihomoTemplateConfig(parsed as JsonMap);
  } catch {
    throw new Error("Template config must be valid JSON or YAML");
  }
  throw new Error("Template config must be an object");
}

type FlowRequest = {
  url: string;
  userAgent: string;
  headers: Record<string, string>;
  timeout: number;
};

function flowFailed(c: ApiContext, message: string, status = 400) {
  return c.json({ status: "failed", error: { code: "NO_FLOW_INFO", type: "NO_FLOW_INFO", message } }, status as 400);
}

function parseFlowRequest(sub: JsonMap, settings: JsonMap = {}): FlowRequest | undefined {
  const rawUrl = stringValue(sub.url);
  const args = parseUrlArguments(rawUrl);
  const flowUrl = stringValue(args.flowUrl) || rawUrl.split("#")[0];
  if (args.noFlow || !/^https?:\/\//i.test(flowUrl)) return undefined;
  return {
    url: flowUrl,
    userAgent: stringValue(args.flowUserAgent) || stringValue(settings.defaultFlowUserAgent) || stringValue(settings.defaultUserAgent) || "clash.meta/v1.19.24",
    headers: parseJsonHeaders(args.flowHeaders),
    timeout: numberValue(settings.defaultTimeout, 30000, 1000, 120000),
  };
}

function parseUrlArguments(rawUrl: string) {
  const hash = rawUrl.split("#").slice(1).join("#");
  if (!hash) return {} as JsonMap;
  try {
    return JSON.parse(decodeURIComponent(hash)) as JsonMap;
  } catch {
    return Object.fromEntries(
      hash
        .split("&")
        .filter(Boolean)
        .map((pair) => {
          const [key, value] = pair.split("=");
          return [key, value === undefined || value === "" ? true : decodeURIComponent(value)];
        }),
    );
  }
}

function parseJsonHeaders(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return {};
  try {
    const parsed = JSON.parse(value) as JsonMap;
    return Object.fromEntries(Object.entries(parsed).map(([key, item]) => [key, String(item)]));
  } catch {
    return {};
  }
}

async function fetchFlowHeaders(input: FlowRequest) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), input.timeout);
  try {
    const response = await fetch(input.url, {
      headers: { "user-agent": input.userAgent, ...input.headers },
      signal: controller.signal,
    });
    const headerFlow = response.headers.get("subscription-userinfo");
    const appUrl = response.headers.get("profile-web-page-url");
    const planName = response.headers.get("profile-title") || response.headers.get("plan-name");
    const body = await readResponseText(response, MAX_FLOW_RESPONSE_BYTES, "Flow response");
    return [
      headerFlow,
      /(?:^|[;\n\r ])upload=/.test(body) ? body : undefined,
      appUrl ? `app_url=${encodeURIComponent(appUrl)}` : undefined,
      planName ? `plan_name=${encodeURIComponent(planName)}` : undefined,
    ]
      .filter(Boolean)
      .join("; ");
  } finally {
    clearTimeout(timeoutId);
  }
}

function parseFlowHeaders(flowHeaders: string) {
  const upload = numberField(flowHeaders, "upload") ?? 0;
  const download = numberField(flowHeaders, "download");
  const total = numberField(flowHeaders, "total");
  if (download === undefined || total === undefined) return undefined;
  return {
    expires: numberField(flowHeaders, "expire"),
    total,
    usage: { upload, download },
    remainingDays: numberField(flowHeaders, "reset_day"),
    appUrl: textField(flowHeaders, "app_url"),
    planName: textField(flowHeaders, "plan_name"),
  };
}

function numberField(input: string, key: string) {
  const match = input.match(new RegExp(`${key}=([-+]?)([0-9]*\\.?[0-9]+(?:[eE][-+]?[0-9]+)?)`));
  return match ? Number(match[1] + match[2]) : undefined;
}

function textField(input: string, key: string) {
  const match = input.match(new RegExp(`${key}=(.*?)\\s*?(;|$)`));
  return match ? decodeURIComponent(match[1]) : undefined;
}

function objectValue(input: unknown): JsonMap {
  return input && typeof input === "object" && !Array.isArray(input) ? (input as JsonMap) : {};
}

function filterList(input: unknown, process?: unknown): FilterRule[] {
  const direct = Array.isArray(input) ? (input.filter((item) => item && typeof item === "object") as FilterRule[]) : [];
  if (direct.length > 0 || !Array.isArray(process)) return direct;
  return process.flatMap((item) => processToFilter(item)).filter(Boolean) as FilterRule[];
}

function processToFilter(input: unknown): FilterRule | FilterRule[] | undefined {
  const item = objectValue(input);
  if (!item.type || item.disabled === true) return undefined;
  const args = objectValue(item.args);
  if (["include", "exclude", "rename", "delete-field", "dedupe", "sort", "regex-sort", "flag", "quick", "resolve", "script"].includes(String(item.type))) {
    const { id: _id, customName: _customName, disabled: _disabled, ...filter } = item;
    return filter as FilterRule;
  }
  if (item.type === "Resolve Domain Operator") {
    return {
      type: "resolve",
      provider: normalizeResolveProvider(args.provider),
      recordType: args.type === "IPv6" ? "AAAA" : "A",
      filter: stringValue(args.filter) || "disabled",
      url: stringValue(args.url),
      edns: stringValue(args.edns),
      concurrency: args.concurrency === undefined ? "" : String(args.concurrency),
    };
  }
  return undefined;
}

function normalizeResolveProvider(input: unknown) {
  const provider = stringValue(input) || "Cloudflare";
  return ["Google", "Cloudflare", "Ali", "Tencent", "Custom"].includes(provider) ? provider : "Cloudflare";
}

function stringArray(input: unknown): string[] {
  return Array.isArray(input) ? input.map(String).filter(Boolean) : [];
}

function stringValue(input: unknown): string {
  return typeof input === "string" ? input : "";
}

function numberValue(input: unknown, fallback: number, min: number, max: number) {
  const number = Number(input);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.trunc(number), min), max);
}

// Accepts a numeric timestamp (or numeric string) that is still in the future and within the share lifetime limit.
function parseShareExpiry(input: unknown) {
  if (typeof input !== "number" && (typeof input !== "string" || !input.trim())) return undefined;
  const value = Number(input);
  const now = Date.now();
  if (!Number.isFinite(value) || value <= now || value > now + MAX_SHARE_LIFETIME_MS) return undefined;
  return Math.trunc(value);
}

// undefined: not provided (or blank, meaning "use the default"); null: invalid; otherwise a clamped integer string.
function normalizeRequestConcurrency(input: unknown) {
  if (input === undefined || input === "") return undefined;
  if (typeof input !== "number" && typeof input !== "string") return null;
  const value = Number(input);
  if (!Number.isFinite(value)) return null;
  return String(Math.min(Math.max(Math.trunc(value), 1), MAX_REQUEST_CONCURRENCY));
}

function errorStatus(error: unknown, fallback: 400) {
  return error instanceof PayloadTooLargeError ? 413 : fallback;
}
