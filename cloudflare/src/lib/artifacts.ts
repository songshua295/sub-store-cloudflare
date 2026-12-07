import { buildFileContent } from "./files";
import { hasGistCredentials, locateArtifactGist, resolveGistRawUrl, uploadToGistFiles } from "./gist";
import { deleteS3Object, hasS3Credentials, uploadToS3 } from "./s3";
import { buildSubscriptionResult, getTargetContentType } from "./subscription";
import { getPlatform, getSettings, getFile, getRoutingTemplate, getSource, getSubscriptionCollection, getSubscriptionSources, prepareArtifactUpsert, sourceToSubscription } from "./store";
import type { AppSettings, ArtifactRecord, SyncPlatformRecord } from "../types";

export type SyncRuntime = {
  waitUntil?: (promise: Promise<unknown>) => void;
};

export async function buildArtifactOutput(env: SubStoreEnv, artifact: ArtifactRecord, options: { settings: AppSettings; runtime?: SyncRuntime }) {
  const { settings, runtime } = options;
  const requestUrl = new URL("https://sub-store.local/artifact");
  if (artifact.sourceType === "file") {
    const file = await getFile(env, artifact.source);
    if (!file) throw new Error(`Artifact references missing file: ${artifact.source}`);
    const result = await buildFileContent(env, file, { requestUrl, settings, waitUntil: runtime?.waitUntil });
    return result.body;
  }

  const target = artifact.target;
  if (artifact.sourceType === "collection") {
    const collection = await getSubscriptionCollection(env, artifact.source);
    if (!collection) throw new Error(`Artifact references missing or disabled collection: ${artifact.source}`);
    const [template, sources] = await Promise.all([
      getRoutingTemplate(env, collection.templateId),
      getSubscriptionSources(env, collection.sourceIds),
    ]);
    const result = await buildSubscriptionResult({ collection, sources, requestUrl, target, template, settings, waitUntil: runtime?.waitUntil });
    return result.body;
  }

  const source = await getSource(env, artifact.source);
  if (!source || !source.enabled) throw new Error(`Artifact references missing or disabled subscription: ${artifact.source}`);
  const subscriptionSource = sourceToSubscription(source);
  const result = await buildSubscriptionResult({
    source: subscriptionSource,
    sources: [subscriptionSource],
    requestUrl,
    target,
    settings,
    waitUntil: runtime?.waitUntil,
  });
  return result.body;
}

/** Overrides the global credentials with the platform's, keeping unrelated fields untouched. */
function platformSettings(platform: SyncPlatformRecord, base: AppSettings): AppSettings {
  if (platform.type === "s3") {
    return {
      ...base,
      gistToken: "",
      s3Endpoint: platform.s3Endpoint,
      s3Region: platform.s3Region,
      s3Bucket: platform.s3Bucket,
      s3AccessKeyId: platform.s3AccessKeyId,
      s3SecretAccessKey: platform.s3SecretAccessKey,
    };
  }
  return {
    ...base,
    gistToken: platform.gistToken,
    githubApiUrl: platform.githubApiUrl,
    s3Endpoint: "",
    s3Region: "",
    s3Bucket: "",
    s3AccessKeyId: "",
    s3SecretAccessKey: "",
  };
}

/** Tasks without a platform keep using the legacy global Gist/S3 settings. */
async function resolveSyncSettings(
  env: SubStoreEnv,
  artifact: ArtifactRecord,
  base: AppSettings,
  options: { throwIfMissing?: boolean } = {},
): Promise<{ settings: AppSettings; type: "gist" | "s3" }> {
  const fallbackType: "gist" | "s3" = artifact.channel === "s3" ? "s3" : "gist";
  if (!artifact.platformId) return { settings: base, type: fallbackType };
  const platform = await getPlatform(env, artifact.platformId);
  if (!platform) {
    if (options.throwIfMissing) throw new Error(`Sync platform not found: ${artifact.platformId}`);
    return { settings: base, type: fallbackType };
  }
  return { settings: platformSettings(platform, base), type: platform.type };
}

export type ArtifactSyncResult = {
  artifact: ArtifactRecord;
  remote: "uploaded" | "skipped" | "failed";
  error?: string;
};

export async function syncArtifact(
  env: SubStoreEnv,
  artifact: ArtifactRecord,
  options: { settings?: AppSettings; runtime?: SyncRuntime } = {},
): Promise<ArtifactSyncResult> {
  const settings = options.settings || (await getSettings(env));
  const patch = async (mutate: (record: ArtifactRecord) => void) => {
    const { artifact: current } = await prepareArtifactUpsert(env, { id: artifact.id });
    const record: ArtifactRecord = { ...current, meta: { ...current.meta } };
    mutate(record);
    const { statement } = await prepareArtifactUpsert(env, record);
    await statement.run();
    return record;
  };

  try {
    const body = await buildArtifactOutput(env, artifact, { settings, runtime: options.runtime });
    if (!artifact.upload) {
      const updated = await patch((record) => {
        record.syncedAt = Date.now();
        record.url = "";
        delete record.meta.lastSyncError;
      });
      return { artifact: updated, remote: "skipped" };
    }
    let url = "";
    const remote = await resolveSyncSettings(env, artifact, settings, { throwIfMissing: true });
    if (remote.type === "s3") {
      if (!hasS3Credentials(remote.settings)) throw new Error("S3 endpoint, bucket and keys are not configured");
      url = await uploadToS3(remote.settings, artifact.id, body, getTargetContentType(artifact.target));
    } else {
      if (!String(remote.settings.gistToken || "").trim()) throw new Error("Gist token is not configured");
      const gist = await uploadToGistFiles(remote.settings, { [artifact.id]: { content: body } });
      url = resolveGistRawUrl(gist, artifact.id) || "";
    }
    const updated = await patch((record) => {
      record.syncedAt = Date.now();
      record.url = url;
      delete record.meta.lastSyncError;
    });
    return { artifact: updated, remote: "uploaded" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await patch((record) => {
      record.meta.lastSyncError = message;
    });
    return { artifact, remote: "failed", error: message };
  }
}

export async function syncAllArtifacts(env: SubStoreEnv, listArtifacts: () => Promise<ArtifactRecord[]>, options: { settings?: AppSettings; runtime?: SyncRuntime } = {}) {
  const settings = options.settings || (await getSettings(env));
  const artifacts = await listArtifacts();
  const results: ArtifactSyncResult[] = [];
  // Sequential on purpose: each artifact build already fans out its own subrequests.
  for (const artifact of artifacts) {
    results.push(await syncArtifact(env, artifact, { settings, runtime: options.runtime }));
  }
  return results;
}

export async function removeArtifactRemoteFile(env: SubStoreEnv, artifact: ArtifactRecord, settings: AppSettings) {
  if (!artifact.upload) return { attempted: false, status: "not_attempted" as const };
  const remote = await resolveSyncSettings(env, artifact, settings);
  if (remote.type === "s3") {
    if (!hasS3Credentials(remote.settings)) return { attempted: false, status: "not_attempted" as const };
    try {
      await deleteS3Object(remote.settings, artifact.id);
      return { attempted: true, status: "deleted" as const };
    } catch (error) {
      return { attempted: true, status: "failed" as const, message: error instanceof Error ? error.message : String(error) };
    }
  }
  if (!hasGistCredentials(remote.settings)) return { attempted: false, status: "not_attempted" as const };
  const gist = await locateArtifactGist(remote.settings);
  if (!gist?.id || !gist.files?.[artifact.id]) return { attempted: false, status: "not_attempted" as const };
  try {
    await uploadToGistFiles(remote.settings, { [artifact.id]: null });
    return { attempted: true, status: "deleted" as const };
  } catch (error) {
    return { attempted: true, status: "failed" as const, message: error instanceof Error ? error.message : String(error) };
  }
}
