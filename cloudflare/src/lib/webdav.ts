/**
 * WebDAV native protocol library for Cloudflare Workers.
 *
 * WebDAV extends HTTP with methods like PROPFIND (list directory) and GET
 * (fetch file content). Cloudflare Workers' fetch() supports custom HTTP
 * methods, so we can issue WebDAV requests directly without a third-party
 * client.
 *
 * Reference: RFC 4918 — HTTP Extensions for Web Distributed Authoring and
 * Versioning (WEBDAV).
 */

export type WebDAVConfig = {
  url: string;
  path: string;
  username: string;
  password: string;
};

export type WebDAVFileEntry = {
  href: string;
  displayName: string;
  contentLength: number;
  contentType: string;
  isCollection: boolean;
  lastModified: string;
};

/** Build the Authorization header value (Basic auth). */
const buildAuthHeader = (username: string, password: string): string => {
  const credentials = `${username}:${password}`;
  // btoa is available in Cloudflare Workers runtime
  const encoded = btoa(credentials);
  return `Basic ${encoded}`;
};

/** Ensure a URL ends with a single trailing slash (for collection paths). */
const ensureTrailingSlash = (url: string): string => {
  return url.endsWith("/") ? url : `${url}/`;
};

/** Join a base URL and a path, avoiding double slashes. */
const joinUrl = (base: string, path: string): string => {
  const trimmedBase = base.endsWith("/") ? base.slice(0, -1) : base;
  const trimmedPath = path.startsWith("/") ? path : `/${path}`;
  return `${trimmedBase}${trimmedPath}`;
};

/**
 * Test whether the WebDAV server is reachable and credentials are valid.
 *
 * Sends a PROPFIND with Depth: 0 to the configured path — a lightweight
 * request that returns 207 Multi-Status on success.
 *
 * @returns `{ ok: boolean; status: number; message: string }`
 */
export async function testWebDAVConnection(config: WebDAVConfig): Promise<{
  ok: boolean;
  status: number;
  message: string;
}> {
  const targetUrl = joinUrl(ensureTrailingSlash(config.url), config.path);

  try {
    const response = await fetch(targetUrl, {
      method: "PROPFIND",
      headers: {
        Authorization: buildAuthHeader(config.username, config.password),
        Depth: "0",
        "Content-Type": "application/xml; charset=utf-8",
      },
      body: '<?xml version="1.0" encoding="utf-8"?><propfind xmlns="DAV:"><prop><resourcetype/></prop></propfind>',
    });

    if (response.status === 207) {
      return { ok: true, status: 207, message: "Connection successful" };
    }

    if (response.status === 401) {
      return { ok: false, status: 401, message: "Authentication failed: invalid username or password" };
    }

    if (response.status === 404) {
      return { ok: false, status: 404, message: "Path not found on the WebDAV server" };
    }

    return {
      ok: false,
      status: response.status,
      message: `Unexpected response: ${response.status} ${response.statusText}`,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      message: `Network error: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * List files in a WebDAV directory using PROPFIND with Depth: 1.
 *
 * Parses the 207 Multi-Status XML response to extract file metadata.
 *
 * @returns Array of file entries (excluding the directory itself).
 */
export async function listWebDAVFiles(config: WebDAVConfig): Promise<WebDAVFileEntry[]> {
  const targetUrl = joinUrl(ensureTrailingSlash(config.url), config.path);

  const response = await fetch(targetUrl, {
    method: "PROPFIND",
    headers: {
      Authorization: buildAuthHeader(config.username, config.password),
      Depth: "1",
      "Content-Type": "application/xml; charset=utf-8",
    },
    body: '<?xml version="1.0" encoding="utf-8"?><propfind xmlns="DAV:"><prop><displayname/><getcontentlength/><getcontenttype/><resourcetype/><getlastmodified/></prop></propfind>',
  });

  if (!response.ok && response.status !== 207) {
    throw new Error(`WebDAV PROPFIND failed: ${response.status} ${response.statusText}`);
  }

  const xmlText = await response.text();
  return parseMultiStatusXml(xmlText, targetUrl);
}

/**
 * Fetch the content of a specific file via WebDAV GET.
 *
 * @param fileHref The full href returned by listWebDAVFiles, or a relative
 *   path that will be joined to the base URL.
 */
export async function getWebDAVFileContent(
  config: WebDAVConfig,
  fileHref: string,
): Promise<string> {
  // If the href is a full URL, use it directly; otherwise join with base URL.
  const targetUrl = fileHref.startsWith("http://") || fileHref.startsWith("https://")
    ? fileHref
    : joinUrl(ensureTrailingSlash(config.url), fileHref);

  const response = await fetch(targetUrl, {
    method: "GET",
    headers: {
      Authorization: buildAuthHeader(config.username, config.password),
    },
  });

  if (!response.ok) {
    throw new Error(`WebDAV GET failed: ${response.status} ${response.statusText}`);
  }

  return response.text();
}

/**
 * Load subscription URLs from a WebDAV-hosted proxy software config.
 *
 * For Bettbox, the config directory typically contains YAML/JSON files that
 * hold subscription URLs. This function:
 *  1. Lists files in the configured path via PROPFIND
 *  2. Fetches each non-directory file via GET
 * 3. Extracts subscription URLs from the file content
 *
 * @returns Array of extracted subscription URLs with source file info.
 */
export async function loadWebDAVSubscriptionUrls(
  config: WebDAVConfig,
  category: string,
): Promise<Array<{ fileName: string; urls: string[]; rawContent: string }>> {
  const files = await listWebDAVFiles(config);

  // Filter to non-directory files only
  const fileEntries = files.filter((f) => !f.isCollection);

  const results: Array<{ fileName: string; urls: string[]; rawContent: string }> = [];

  for (const entry of fileEntries) {
    const content = await getWebDAVFileContent(config, entry.href);
    const urls = extractSubscriptionUrls(content, category);
    results.push({
      fileName: entry.displayName,
      urls,
      rawContent: content,
    });
  }

  return results;
}

/**
 * Extract subscription URLs from file content.
 *
 * Bettbox configs typically store URLs as plain text lines or in YAML format
 * with url: fields. This parser handles both.
 */
function extractSubscriptionUrls(content: string, _category: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();

  // Match common proxy subscription URL schemes
  const urlPattern = /(?:https?|ss|ssr|vmess|vless|trojan|hysteria2?|tuic|wireguard|socks5?):\/\/[^\s"'<>,)]+/gi;

  // Also match YAML-style "url: <value>" entries
  const yamlUrlPattern = /^\s*url:\s*(.+)$/gim;

  // Collect YAML-style URLs first (more structured)
  let match: RegExpExecArray | null;
  while ((match = yamlUrlPattern.exec(content)) !== null) {
    const url = match[1].trim().replace(/^["']|["']$/g, "");
    if (url && !seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  }

  // Then collect any remaining URL-pattern matches not already found
  while ((match = urlPattern.exec(content)) !== null) {
    const url = match[0].trim();
    if (url && !seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  }

  return urls;
}

/**
 * Parse a WebDAV 207 Multi-Status XML response.
 *
 * The response looks like:
 * <?xml version="1.0"?>
 * <d:multistatus xmlns:d="DAV:">
 *   <d:response>
 *     <d:href>/path/to/file</d:href>
 *     <d:propstat>
 *       <d:prop>
 *         <d:displayname>file.txt</d:displayname>
 *         <d:getcontentlength>1234</d:getcontentlength>
 *         <d:resourcetype><d:collection/></d:resourcetype>
 *       </d:prop>
 *       <d:status>HTTP/1.1 200 OK</d:status>
 *     </d:propstat>
 *   </d:response>
 * </d:multistatus>
 *
 * We use regex parsing instead of DOMParser (not available in Workers).
 */
function parseMultiStatusXml(xmlText: string, _requestUrl: string): WebDAVFileEntry[] {
  const entries: WebDAVFileEntry[] = [];

  // Match each <response> block — namespace-agnostic (d:, D:, or no prefix)
  const responsePattern = /<(?:\w+:)?response\b[^>]*>([\s\S]*?)<\/(?:\w+:)?response>/gi;

  let responseMatch: RegExpExecArray | null;
  while ((responseMatch = responsePattern.exec(xmlText)) !== null) {
    const block = responseMatch[1];

    const href = extractTagContent(block, "href") || "";
    const displayName = extractTagContent(block, "displayname") || decodeURIComponent(href.split("/").pop() || href);
    const contentLengthStr = extractTagContent(block, "getcontentlength") || "0";
    const contentType = extractTagContent(block, "getcontenttype") || "";
    const lastModified = extractTagContent(block, "getlastmodified") || "";

    // Check for <collection/> inside <resourcetype> — indicates a directory
    const resourcetypeBlock = extractTagContent(block, "resourcetype") || "";
    const isCollection = /<(?:\w+:)?collection\s*\/?>/i.test(resourcetypeBlock);

    // Skip the directory itself (href matches the request path)
    if (href && !href.endsWith("/")) {
      entries.push({
        href,
        displayName,
        contentLength: parseInt(contentLengthStr, 10) || 0,
        contentType,
        isCollection,
        lastModified,
      });
    } else if (href && href.endsWith("/") && href !== "/") {
      // Directory entries (but not the root)
      entries.push({
        href,
        displayName,
        contentLength: 0,
        contentType,
        isCollection: true,
        lastModified,
      });
    }
  }

  return entries;
}

/** Extract the text content of a namespaced XML tag, agnostic to prefix. */
function extractTagContent(xml: string, localName: string): string | null {
  const pattern = new RegExp(`<(?:\\w+:)?${localName}\\b[^>]*>([\\s\\S]*?)<\\/(?:\\w+:)?${localName}>`, "i");
  const match = xml.match(pattern);
  return match ? match[1].trim() : null;
}
