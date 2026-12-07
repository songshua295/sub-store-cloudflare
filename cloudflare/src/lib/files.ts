import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { readResponseText } from "./read";
import { MAX_FLOW_RESPONSE_BYTES } from "./limits";
import {
  applyFilters,
  ensureUniqueProxyNames,
  fetchSubscriptionUrl,
  loadSubscriptionRaw,
  parseProxies,
  type FetchRuntime,
} from "./subscription";
import { getSettings, getSubscriptionCollection, getSubscriptionSources } from "./store";
import type {
  AppSettings,
  FileRecord,
  FileProcessRule,
  FilterRule,
  ProxyNode,
  SubscriptionCollection,
  SubscriptionSource,
} from "../types";

type JsonObject = Record<string, unknown>;

export type FileOverrides = {
  url?: string;
  content?: string;
  ua?: string;
};

export type FileBuildOptions = {
  requestUrl: URL;
  settings?: AppSettings;
  forceRefresh?: boolean;
  waitUntil?: (promise: Promise<unknown>) => void;
  produceType?: string;
  overrides?: FileOverrides;
};

const MIHOMO_CONFIG_SOURCE_TYPES = ["none", "remote", "local", "subscription", "collection"];

/**
 * Resolves a file record (with optional query overrides, allowed only for the main download token)
 * into its final text body. Text files concatenate their sources; mihomoConfig files build a full
 * Mihomo config from subscription/collection nodes or raw YAML plus yaml-patch process rules.
 */
export async function buildFileContent(env: SubStoreEnv, input: FileRecord, options: FileBuildOptions) {
  const file = applyOverrides(input, options.overrides);
  const settings = options.settings || (await getSettings(env));
  const runtime: FetchRuntime = { forceRefresh: options.forceRefresh, waitUntil: options.waitUntil };

  if (file.type === "mihomoConfig") {
    return buildMihomoConfigFile(env, file, { ...options, settings, runtime });
  }

  const segments = await resolveTextSegments(file, { settings, runtime });
  if (options.produceType === "raw") {
    return { body: JSON.stringify(segments), contentType: "application/json; charset=utf-8" };
  }
  return { body: segments.join("\n"), contentType: "text/plain; charset=utf-8" };
}

function applyOverrides(file: FileRecord, overrides?: FileOverrides) {
  if (!overrides) return file;
  return {
    ...file,
    url: overrides.url || file.url,
    content: overrides.content || file.content,
    ua: overrides.ua || file.ua,
    source: overrides.content ? "local" : overrides.url ? "remote" : file.source,
  } as FileRecord;
}

async function resolveTextSegments(
  file: FileRecord,
  options: { settings: AppSettings; runtime: FetchRuntime },
) {
  const content = String(file.content || "");
  const urls = splitUrls(file.url);
  const isMergeMode = file.mergeSources === "localFirst" || file.mergeSources === "remoteFirst";

  if (!isMergeMode) {
    if (content) return [content];
    return fetchFileUrls(file, urls, options);
  }

  const remote = await fetchFileUrls(file, urls, options);
  return file.mergeSources === "localFirst" ? [content, ...remote] : [...remote, content];
}

async function fetchFileUrls(
  file: FileRecord,
  urls: string[],
  options: { settings: AppSettings; runtime: FetchRuntime },
) {
  if (urls.length === 0) {
    if (file.content) return [];
    throw new Error(`File ${file.name} has no content and no valid remote URL`);
  }
  const segments: string[] = [];
  for (const url of urls) {
    try {
      const { content } = await fetchSubscriptionUrl(url, fileAsPseudoSource(file), options.settings, undefined, options.runtime);
      segments.push(content);
    } catch (error) {
      if (file.ignoreFailedRemote) continue;
      throw error instanceof Error ? error : new Error(String(error));
    }
  }
  // merge 模式下远程全部失败时允许回退到本地内容
  const isMergeMode = file.mergeSources === "localFirst" || file.mergeSources === "remoteFirst";
  const hasLocalContent = Boolean(String(file.content || "").trim());
  if (segments.length === 0 && !(isMergeMode && hasLocalContent)) {
    throw new Error(`File ${file.name} has no usable remote content`);
  }
  return segments;
}

function fileAsPseudoSource(file: FileRecord): SubscriptionSource {
  return {
    id: file.id,
    name: file.name,
    type: "remote",
    url: file.url,
    content: "",
    filters: [],
    enabled: true,
    meta: { ua: file.ua },
  };
}

async function buildMihomoConfigFile(
  env: SubStoreEnv,
  file: FileRecord,
  options: FileBuildOptions & { settings: AppSettings; runtime: FetchRuntime },
) {
  const sourceType = normalizeMihomoSourceType(file);
  let config: JsonObject = {};

  if (sourceType === "subscription") {
    const proxies = await nodesFromSubscription(env, file.sourceName, options.settings);
    config = { proxies };
  } else if (sourceType === "collection") {
    const proxies = await nodesFromCollection(env, file.sourceName, options.settings);
    config = { proxies };
  } else if (sourceType === "remote" || sourceType === "local") {
    const segments = await resolveTextSegments(file, { settings: options.settings, runtime: options.runtime });
    const raw = segments.join("\n");
    if (file.mode === "proxy") {
      const proxies = parseProxies(raw);
      if (proxies.length === 0) throw new Error(`File ${file.name} contains no valid proxy nodes`);
      config = { proxies };
    } else {
      config = parseYamlObject(raw);
    }
  }

  for (const rule of file.process) {
    if (rule.type === "yaml-patch") {
      const patch = parseYamlObject(String(rule.patch || ""));
      if (Object.keys(patch).length === 0) throw new Error("yaml-patch process rule needs a YAML object patch");
      config = mergeDeep(config, patch);
      continue;
    }
    if (rule.type === "add-proxies-from-subscription") {
      config = await applyAddProxiesFromSubscription(env, config, rule, options.settings);
      continue;
    }
  }

  return { body: stringifyYaml(config), contentType: "text/yaml; charset=utf-8" };
}

function normalizeMihomoSourceType(file: FileRecord) {
  if (MIHOMO_CONFIG_SOURCE_TYPES.includes(file.sourceType)) return file.sourceType;
  if (file.source === "remote" && file.url) return "remote";
  if (file.content) return "local";
  return "none";
}

/** add-proxies-from-subscription: replaces / prepends / appends the config's proxies with nodes from a subscription or collection. */
async function applyAddProxiesFromSubscription(
  env: SubStoreEnv,
  config: JsonObject,
  rule: FileProcessRule,
  settings: AppSettings,
) {
  const ruleSourceType = rule.sourceType === "collection" ? "collection" : "subscription";
  const sourceName = String(rule.sourceName || "").trim();
  if (!sourceName) throw new Error("add-proxies-from-subscription needs a sourceName");
  const nodes =
    ruleSourceType === "collection"
      ? await nodesFromCollection(env, sourceName, settings)
      : await nodesFromSubscription(env, sourceName, settings);
  const position = rule.position === "front" || rule.position === "back" ? rule.position : "replace";
  const current = Array.isArray(config.proxies) ? (config.proxies as JsonObject[]) : [];
  const proxies =
    position === "replace"
      ? nodes
      : position === "front"
        ? [...nodes, ...current]
        : [...current, ...nodes];
  return { ...config, proxies };
}

async function nodesFromSubscription(env: SubStoreEnv, sourceName: string, settings: AppSettings) {
  const sources = await getSubscriptionSources(env, [sourceName]);
  const source = sources.find((item) => item.enabled !== false);
  if (!source) throw new Error(`File references missing or disabled subscription: ${sourceName}`);
  const proxies = parseProxies(await loadSubscriptionRawText(source, settings));
  return applyNodePipeline(proxies, getFilters(source), settings, source.id);
}

async function nodesFromCollection(env: SubStoreEnv, collectionId: string, settings: AppSettings) {
  const collection = await getSubscriptionCollection(env, collectionId);
  if (!collection) throw new Error(`File references missing or disabled collection: ${collectionId}`);
  const sources = await getSubscriptionSources(env, collection.sourceIds);
  const lists: ProxyNode[][] = [];
  for (const source of sources.filter((item) => item.enabled !== false)) {
    try {
      const nodes = parseProxies(await loadSubscriptionRawText(source, settings));
      lists.push(await applyFilters(nodes, getFilters(source), settings, { targetPlatform: "mihomo", sourceId: source.id }));
    } catch (error) {
      if (!collection.ignoreFailed) throw error instanceof Error ? error : new Error(String(error));
    }
  }
  return applyNodePipeline(lists.flat(), getFilters(collection), settings, undefined, collection);
}

async function loadSubscriptionRawText(source: SubscriptionSource, settings: AppSettings) {
  if (source.type === "local") return String(source.content || "");
  return loadSubscriptionRaw(source, settings);
}

async function applyNodePipeline(
  proxies: ProxyNode[],
  filters: FilterRule[],
  settings: AppSettings,
  sourceId?: string,
  collection?: SubscriptionCollection,
) {
  const processed = await applyFilters(proxies, filters, settings, {
    targetPlatform: "mihomo",
    sourceId,
    collectionId: collection?.id,
  });
  const unique = ensureUniqueProxyNames(processed);
  return unique.map((proxy) => {
    const output: JsonObject = {};
    for (const [key, value] of Object.entries(proxy)) {
      if (value !== undefined && value !== "") output[key] = value;
    }
    return output;
  });
}

function getFilters(input: SubscriptionSource | SubscriptionCollection | undefined): FilterRule[] {
  const filters = input?.filters || [];
  return Array.isArray(filters) ? (filters as FilterRule[]) : [];
}

function splitUrls(raw: string) {
  return String(raw || "")
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter((item) => /^https?:\/\//i.test(item));
}

function parseYamlObject(raw: string): JsonObject {
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = parseYaml(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as JsonObject;
  } catch (error) {
    throw new Error(`Invalid YAML config: ${error instanceof Error ? error.message : String(error)}`);
  }
  return {};
}

function mergeDeep(base: JsonObject, next: JsonObject): JsonObject {
  const output: JsonObject = { ...base };
  for (const [key, value] of Object.entries(next)) {
    if (isPlainObject(value) && isPlainObject(output[key])) {
      output[key] = mergeDeep(output[key] as JsonObject, value as JsonObject);
    } else if (value !== undefined) {
      output[key] = value;
    }
  }
  return output;
}

function isPlainObject(input: unknown) {
  return Boolean(input && typeof input === "object" && !Array.isArray(input));
}

/** Fetches the subscription flow headers configured on a file so downloads can forward them. */
export async function fetchFileFlowInfo(subInfoUrl: string, ua: string) {
  if (!/^https?:\/\//i.test(subInfoUrl)) return undefined;
  try {
    const response = await fetch(subInfoUrl, {
      headers: { "user-agent": ua || "clash.meta/v1.19.24" },
    });
    const headerFlow = response.headers.get("subscription-userinfo");
    const webPageUrl = response.headers.get("profile-web-page-url");
    const planName = response.headers.get("profile-title") || response.headers.get("plan-name");
    const body = await readResponseText(response, MAX_FLOW_RESPONSE_BYTES, "File flow response");
    return {
      subscriptionUserinfo: headerFlow || (/upload=/.test(body) ? body : undefined),
      profileWebPageUrl: webPageUrl || undefined,
      planName: planName || undefined,
    };
  } catch {
    return undefined;
  }
}

export function validateFileProcess(process: FileProcessRule[]) {
  for (const rule of process) {
    if (rule.type === "yaml-patch") {
      const patch = String(rule.patch || "").trim();
      if (!patch) return "yaml-patch process rule needs patch content";
      try {
        const parsed: unknown = parseYaml(patch);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "yaml-patch must be a YAML object";
      } catch (error) {
        return `yaml-patch is not valid YAML: ${error instanceof Error ? error.message : String(error)}`;
      }
      continue;
    }
    if (rule.type === "add-proxies-from-subscription") {
      if (!String(rule.sourceName || "").trim()) return "add-proxies-from-subscription needs a sourceName";
      if (rule.position && !["front", "back", "replace"].includes(String(rule.position))) {
        return "add-proxies-from-subscription position must be front, back or replace";
      }
      continue;
    }
    return `Unsupported file process rule type: ${rule.type}`;
  }
  return undefined;
}
