import type { AppSettings } from "../types";

const DEFAULT_GITHUB_API_URL = "https://api.github.com";
/** Gist is located by its description, matching upstream Sub-Store. */
export const ARTIFACT_GIST_KEY = "Sub-Store Artifacts Repository";
export const ARTIFACT_GIST_PLACEHOLDER_FILENAME = ".sub-store-placeholder";
const ARTIFACT_GIST_PLACEHOLDER_CONTENT = [
  "Sub-Store placeholder",
  "This file keeps the Gist alive when all sync configuration files are deleted.",
].join("\n");

const GITHUB_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/81.0.4044.141 Safari/537.36";

export function hasGistCredentials(settings: AppSettings) {
  return Boolean(String(settings?.gistToken || "").trim());
}

/** Upstream-compatible base URL: a custom api URL wins, otherwise githubProxy prefixes api.github.com. */
export function getGithubApiBase(settings: AppSettings) {
  const apiUrl = String(settings?.githubApiUrl || "").trim().replace(/\/+$/, "");
  if (apiUrl && apiUrl !== DEFAULT_GITHUB_API_URL) return apiUrl;
  const proxy = String(settings?.githubProxy || "").trim().replace(/\/+$/, "");
  return `${proxy ? `${proxy}/` : ""}${DEFAULT_GITHUB_API_URL}`;
}

export type GistFile = { filename: string; raw_url?: string };

export type GistSummary = {
  id: string;
  description: string;
  files: Record<string, GistFile>;
  html_url?: string;
};

type GistRequestInit = {
  method: "GET" | "POST" | "PATCH";
  path: string;
  body?: unknown;
};

async function gistRequest(settings: AppSettings, { method, path, body }: GistRequestInit) {
  const token = String(settings?.gistToken || "").trim();
  if (!token) throw new Error("Gist token is not configured");
  const response = await fetch(`${getGithubApiBase(settings)}${path}`, {
    method,
    headers: {
      authorization: `token ${token}`,
      "user-agent": GITHUB_UA,
      accept: "application/vnd.github+json",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    throw new Error(await describeGistApiError(response));
  }
  const text = await response.text();
  return text ? (JSON.parse(text) as unknown) : undefined;
}

async function describeGistApiError(response: Response) {
  let message = "";
  try {
    const body = (await response.json()) as { message?: string };
    message = String(body?.message || "");
  } catch {
    // keep the status-line description instead
  }
  return `GitHub API HTTP ${response.status}${message ? `: ${message}` : ""}`;
}

export async function locateArtifactGist(settings: AppSettings): Promise<GistSummary | undefined> {
  const response = await gistRequest(settings, { method: "GET", path: "/gists?per_page=100&page=1" }) as GistSummary[] | undefined;
  const gists = Array.isArray(response) ? response : [];
  return gists.find((gist) => gist.description === ARTIFACT_GIST_KEY);
}

/**
 * Uploads files into the artifacts Gist, creating it when missing. A `null` content deletes the file.
 * The Gist must never end up empty (GitHub rejects that), so a placeholder file is kept or removed
 * the same way upstream does.
 */
export async function uploadToGistFiles(
  settings: AppSettings,
  files: Record<string, { content: string } | null>,
) {
  const gist = await locateArtifactGist(settings);
  const patch: Record<string, { content: string } | null> = {};
  if (gist?.id) {
    const existingFiles = gist.files || {};
    const deletedRealFiles = Object.entries(files).filter(([key, file]) => file === null && key !== ARTIFACT_GIST_PLACEHOLDER_FILENAME);
    const createdOrUpdatedRealFiles = Object.entries(files).filter(([key, file]) => file?.content && key !== ARTIFACT_GIST_PLACEHOLDER_FILENAME);
    const existingRealKeys = Object.keys(existingFiles).filter((key) => key !== ARTIFACT_GIST_PLACEHOLDER_FILENAME);
    const deletedKeys = new Set(deletedRealFiles.map(([key]) => key));
    const remainingRealCount = existingRealKeys.filter((key) => !deletedKeys.has(key)).length + createdOrUpdatedRealFiles.length;

    for (const [key, file] of Object.entries(files)) {
      if (file?.content) patch[key] = { content: file.content };
      else if (file === null) patch[key] = null;
    }
    if (remainingRealCount === 0 && existingFiles[ARTIFACT_GIST_PLACEHOLDER_FILENAME]) {
      patch[ARTIFACT_GIST_PLACEHOLDER_FILENAME] = { content: ARTIFACT_GIST_PLACEHOLDER_CONTENT };
    } else if (remainingRealCount > 0 && existingFiles[ARTIFACT_GIST_PLACEHOLDER_FILENAME]) {
      patch[ARTIFACT_GIST_PLACEHOLDER_FILENAME] = null;
    }
    if (Object.keys(patch).length === 0) return gist;
    return gistRequest(settings, { method: "PATCH", path: `/gists/${gist.id}`, body: { files: patch } }) as Promise<GistSummary>;
  }

  const creatable = Object.entries(files).reduce<Record<string, { content: string }>>((acc, [key, file]) => {
    if (file && file.content) acc[key] = file;
    return acc;
  }, {});
  if (Object.keys(creatable).length === 0) {
    creatable[ARTIFACT_GIST_PLACEHOLDER_FILENAME] = { content: ARTIFACT_GIST_PLACEHOLDER_CONTENT };
  }
  return gistRequest(settings, {
    method: "POST",
    path: "/gists",
    body: { description: ARTIFACT_GIST_KEY, public: false, files: creatable },
  }) as Promise<GistSummary>;
}

/** Returns the stable raw URL for a file inside an uploaded Gist response. */
export function resolveGistRawUrl(gist: GistSummary, filename: string) {
  const rawUrl = gist?.files?.[filename]?.raw_url;
  if (!rawUrl) return undefined;
  // raw_url contains a commit hash (/raw/<ref>/<path>); strip the ref so the URL stays valid across syncs.
  return rawUrl.replace(/\/raw\/[^/]*\/(.*)/, "/raw/$1");
}
