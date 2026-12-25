/**
 * WebDAV 原生实现（Cloudflare Workers）。
 *
 * 对齐原 Python 脚本 sync_bettbox_webdav.py 的做法：
 *  1. PROPFIND 列出远端目录中的 zip 备份，按文件名中的日期取最新；
 *  2. 优先用 HTTP Range 只读取 zip 的目录表与 config.json，失败时回退整包下载；
 *  3. 解析 config.json 的 profiles[]，过滤本地与 substore 链接。
 *
 * Workers 的 fetch() 支持自定义 HTTP 方法，因此不需要第三方 WebDAV 客户端。
 */

export type WebDAVConfig = {
  url: string;
  path: string;
  username: string;
  password: string;
};

export type WebDAVBackupFile = {
  name: string;
  size: number;
  modified: string;
};

export type BettboxProfileItem = {
  id: string;
  name: string;
  url: string;
  ua?: string;
};

export type WebDAVConnectionResult = {
  ok: boolean;
  status: number;
  message: string;
  backups: number;
  latest: string;
};

export type BettboxLoadResult = {
  backup: string;
  mode: "range" | "full";
  bytes: number;
  items: BettboxProfileItem[];
};

const USER_AGENT = "Sub-Store-Cloudflare/1.0";
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_LIST_BYTES = 512 * 1024;
const MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024;
const MAX_ENTRY_BYTES = 8 * 1024 * 1024;

export class WebDAVError extends Error {
  readonly status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = "WebDAVError";
    this.status = status;
  }
}

/** Basic Auth，按 UTF-8 编码以兼容中文账户名。 */
function buildAuthHeader(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

/** 拼接基地址与目录路径，逐段编码，避免空格/中文导致请求失败。 */
function joinUrl(base: string, path: string): string {
  const segments = path
    .trim()
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment));
  const trimmed = normalizeBaseUrl(base);
  return segments.length > 0 ? `${trimmed}/${segments.join("/")}` : trimmed;
}

/** 配置的目录地址，始终以 / 结尾，PROPFIND 需要。 */
function directoryUrl(config: WebDAVConfig): string {
  return `${joinUrl(config.url, config.path)}/`;
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

async function davRequest(
  url: string,
  config: WebDAVConfig,
  init: { method?: string; headers?: Record<string, string>; body?: string; maxBytes?: number } = {},
): Promise<{ status: number; statusText: string; buffer: ArrayBuffer; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method || "GET",
      headers: {
        "user-agent": USER_AGENT,
        authorization: buildAuthHeader(config.username, config.password),
        ...(init.headers || {}),
      },
      body: init.body,
      signal: controller.signal,
      redirect: "follow",
    });
  } catch (error) {
    throw new WebDAVError(
      `无法连接 ${new URL(url).host}：${error instanceof Error ? error.message : String(error)}`,
      502,
    );
  } finally {
    clearTimeout(timer);
  }

  const buffer = await response.arrayBuffer();
  const limit = init.maxBytes ?? MAX_DOWNLOAD_BYTES;
  if (buffer.byteLength > limit) {
    throw new WebDAVError("远端响应过大", 413);
  }
  return {
    status: response.status,
    statusText: response.statusText,
    buffer,
    text: new TextDecoder().decode(buffer),
  };
}

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?>' +
  '<d:propfind xmlns:d="DAV:"><d:prop>' +
  "<d:displayname/><d:getcontentlength/><d:getlastmodified/><d:resourcetype/>" +
  "</d:prop></d:propfind>";

/** 判断 HTTP 状态是否代表认证失败。 */
function authError(status: number): WebDAVError | undefined {
  if (status === 401 || status === 403) {
    return new WebDAVError("认证失败，请检查账户名与应用密码", 401);
  }
  return undefined;
}

/**
 * PROPFIND 列出远端目录中的 zip 备份，按文件名日期倒序排列。
 */
export async function listWebDAVBackupFiles(config: WebDAVConfig): Promise<WebDAVBackupFile[]> {
  const url = directoryUrl(config);
  const response = await davRequest(url, config, {
    method: "PROPFIND",
    headers: {
      Depth: "1",
      "Content-Type": "application/xml; charset=utf-8",
    },
    body: PROPFIND_BODY,
    maxBytes: MAX_LIST_BYTES,
  });

  const auth = authError(response.status);
  if (auth) throw auth;
  if (response.status === 404) {
    throw new WebDAVError(`远端路径不存在：/${config.path.replace(/^\/+|\/+$/g, "")}`, 404);
  }
  if (response.status !== 207) {
    throw new WebDAVError(`WebDAV PROPFIND 失败：HTTP ${response.status} ${response.statusText}`, 502);
  }

  const files: WebDAVBackupFile[] = [];
  const entries = response.text.matchAll(
    /<(?:\w+:)?response\b[^>]*>([\s\S]*?)<\/(?:\w+:)?response>/gi,
  );
  for (const entry of entries) {
    const block = entry[1];
    const href = tagContent(block, "href");
    if (!href) continue;
    let decodedHref = href;
    try {
      decodedHref = decodeURIComponent(href);
    } catch {
      // 保留原始 href，后续按 / 切分即可。
    }
    const name = decodedHref.replace(/\/+$/, "").split("/").pop() || "";
    if (!/\.zip$/i.test(name)) continue;
    const size = Number(tagContent(block, "getcontentlength") || "0") || 0;
    files.push({
      name,
      size,
      modified: tagContent(block, "getlastmodified") || "",
    });
  }

  files.sort((a, b) => {
    const dateA = /(\d{8})/.exec(a.name)?.[1] || "00000000";
    const dateB = /(\d{8})/.exec(b.name)?.[1] || "00000000";
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return b.size - a.size;
  });
  return files;
}

/**
 * 测试连接：认证通过、目录存在即可视为成功，并返回备份数量。
 */
export async function testWebDAVConnection(config: WebDAVConfig): Promise<WebDAVConnectionResult> {
  try {
    const backups = await listWebDAVBackupFiles(config);
    if (backups.length === 0) {
      return {
        ok: true,
        status: 207,
        message: "连接成功，但目录下没有找到 zip 备份文件",
        backups: 0,
        latest: "",
      };
    }
    return {
      ok: true,
      status: 207,
      message: `连接成功，共 ${backups.length} 个备份，最新：${backups[0].name}`,
      backups: backups.length,
      latest: backups[0].name,
    };
  } catch (error) {
    return {
      ok: false,
      status: error instanceof WebDAVError ? error.status : 0,
      message: error instanceof Error ? error.message : String(error),
      backups: 0,
      latest: "",
    };
  }
}

/**
 * 读取最新 Bettbox 备份中的 config.json 并解析 profiles。
 */
export async function loadBettboxProfiles(config: WebDAVConfig): Promise<BettboxLoadResult> {
  const backups = await listWebDAVBackupFiles(config);
  if (backups.length === 0) {
    throw new WebDAVError("Bettbox 目录下没有找到 zip 备份文件", 404);
  }

  const latest = backups[0];
  const zipUrl = `${directoryUrl(config)}${encodeURIComponent(latest.name)}`;

  let configBytes: Uint8Array | undefined;
  let mode: "range" | "full" = "range";
  let bytes = 0;

  try {
    const ranged = await readZipEntryViaRanges(config, zipUrl, "config.json");
    if (ranged) {
      configBytes = ranged.data;
      bytes = ranged.bytes;
    }
  } catch {
    // Range 不被支持或解析失败时回退整包下载。
    configBytes = undefined;
  }

  if (!configBytes) {
    mode = "full";
    const response = await davRequest(zipUrl, config, { maxBytes: MAX_DOWNLOAD_BYTES });
    const auth = authError(response.status);
    if (auth) throw auth;
    if (response.status !== 200) {
      throw new WebDAVError(`下载备份失败：HTTP ${response.status} ${response.statusText}`, 502);
    }
    configBytes = await readZipEntryFromBuffer(new Uint8Array(response.buffer), "config.json");
    bytes = response.buffer.byteLength;
  }

  if (!configBytes) {
    throw new WebDAVError("备份 zip 中没有 config.json", 404);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(configBytes));
  } catch {
    throw new WebDAVError("config.json 解析失败", 400);
  }

  return {
    backup: latest.name,
    mode,
    bytes,
    items: parseBettboxProfiles(parsed),
  };
}

/** 从 config.json 的 profiles[] 提取订阅信息，过滤本地与 substore 链接。 */
export function parseBettboxProfiles(data: unknown, includeLocal = false): BettboxProfileItem[] {
  const profiles = (data as { profiles?: unknown } | null)?.profiles;
  if (!Array.isArray(profiles)) {
    throw new WebDAVError("config.json 格式错误：未找到 profiles 数组", 400);
  }

  const items: BettboxProfileItem[] = [];
  const seen = new Set<string>();
  for (const profile of profiles) {
    if (!profile || typeof profile !== "object" || Array.isArray(profile)) continue;
    const record = profile as Record<string, unknown>;
    const url = String(record.url || "").trim();
    const name = String(record.label || "").trim();
    const id = String(record.id || "").trim();
    if (!url || !name || !id) continue;
    if (!/^https?:\/\//i.test(url)) continue;
    if (url.toLowerCase().includes("substore")) continue;
    if (!includeLocal && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(url)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    const ua = String(record.userAgent || "").trim();
    items.push({ id, name, url, ua: ua || undefined });
  }
  return items;
}

// ---------- zip 局部读取（Range） ----------

async function rangedFetch(config: WebDAVConfig, url: string, range: string): Promise<Uint8Array | undefined> {
  const response = await davRequest(url, config, { headers: { Range: range } });
  const auth = authError(response.status);
  if (auth) throw auth;
  if (response.status !== 206) return undefined;
  return new Uint8Array(response.buffer);
}

async function readZipEntryViaRanges(
  config: WebDAVConfig,
  url: string,
  entryName: string,
): Promise<{ data: Uint8Array; bytes: number } | undefined> {
  let bytes = 0;

  let tail = await rangedFetch(config, url, "bytes=-1024");
  if (!tail) return undefined;
  bytes += tail.length;
  let eocd = parseEocd(tail);
  if (!eocd) {
    tail = await rangedFetch(config, url, "bytes=-65536");
    if (!tail) return undefined;
    bytes += tail.length;
    eocd = parseEocd(tail);
    if (!eocd) return undefined;
  }

  const { cdSize, cdOffset } = eocd;
  if (cdSize <= 0 || cdSize > 10 * 1024 * 1024) return undefined;

  const cd = await rangedFetch(config, url, `bytes=${cdOffset}-${cdOffset + cdSize - 1}`);
  if (!cd) return undefined;
  bytes += cd.length;

  const entry = parseCentralDirectory(cd).get(entryName);
  if (!entry) return undefined;
  if (entry[2] > MAX_ENTRY_BYTES) return undefined;

  const localHeader = await rangedFetch(config, url, `bytes=${entry[3]}-${entry[3] + 29}`);
  if (!localHeader) return undefined;
  bytes += localHeader.length;
  if (localHeader.length < 30 || localHeader[0] !== 0x50 || localHeader[1] !== 0x4b
    || localHeader[2] !== 0x03 || localHeader[3] !== 0x04) return undefined;

  const headerView = new DataView(localHeader.buffer, localHeader.byteOffset, localHeader.byteLength);
  const fnLen = headerView.getUint16(26, true);
  const exLen = headerView.getUint16(28, true);
  const dataStart = entry[3] + 30 + fnLen + exLen;

  const blob = await rangedFetch(config, url, `bytes=${dataStart}-${dataStart + entry[1] - 1}`);
  if (!blob) return undefined;
  bytes += blob.length;

  const data = await extractZipEntry(blob, entry);
  if (!data) return undefined;
  return { data, bytes };
}

function parseEocd(tail: Uint8Array): { cdSize: number; cdOffset: number } | undefined {
  for (let index = tail.length - 22; index >= 0; index -= 1) {
    if (
      tail[index] === 0x50 &&
      tail[index + 1] === 0x4b &&
      tail[index + 2] === 0x05 &&
      tail[index + 3] === 0x06
    ) {
      const view = new DataView(tail.buffer, tail.byteOffset + index, 22);
      return { cdSize: view.getUint32(12, true), cdOffset: view.getUint32(16, true) };
    }
  }
  return undefined;
}

type ZipEntry = [method: number, compressedSize: number, uncompressedSize: number, localOffset: number];

function parseCentralDirectory(cd: Uint8Array): Map<string, ZipEntry> {
  const result = new Map<string, ZipEntry>();
  const view = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  let ptr = 0;
  while (ptr + 46 <= cd.length) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compressedSize = view.getUint32(ptr + 20, true);
    const uncompressedSize = view.getUint32(ptr + 24, true);
    const fnLen = view.getUint16(ptr + 28, true);
    const exLen = view.getUint16(ptr + 30, true);
    const cmLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const name = new TextDecoder().decode(cd.subarray(ptr + 46, ptr + 46 + fnLen));
    result.set(name, [method, compressedSize, uncompressedSize, localOffset]);
    ptr += 46 + fnLen + exLen + cmLen;
  }
  return result;
}

async function readZipEntryFromBuffer(zip: Uint8Array, entryName: string): Promise<Uint8Array | undefined> {
  const tail = zip.subarray(Math.max(0, zip.length - 65536));
  const eocd = parseEocd(tail);
  if (!eocd) return undefined;
  const cd = zip.subarray(eocd.cdOffset, eocd.cdOffset + eocd.cdSize);
  const entry = parseCentralDirectory(cd).get(entryName);
  if (!entry) return undefined;
  if (entry[2] > MAX_ENTRY_BYTES) return undefined;

  const localOffset = entry[3];
  if (localOffset + 30 > zip.length) return undefined;
  if (zip[localOffset] !== 0x50 || zip[localOffset + 1] !== 0x4b
    || zip[localOffset + 2] !== 0x03 || zip[localOffset + 3] !== 0x04) return undefined;
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const fnLen = view.getUint16(localOffset + 26, true);
  const exLen = view.getUint16(localOffset + 28, true);
  const dataStart = localOffset + 30 + fnLen + exLen;
  const blob = zip.subarray(dataStart, dataStart + entry[1]);
  return extractZipEntry(blob, entry);
}

async function extractZipEntry(blob: Uint8Array, entry: ZipEntry): Promise<Uint8Array | undefined> {
  const [method, , uncompressedSize] = entry;
  if (method === 0) {
    return blob.length === uncompressedSize ? blob.slice() : undefined;
  }
  if (method !== 8) return undefined;
  try {
    const stream = new Response(blob).body?.pipeThrough(new DecompressionStream("deflate-raw"));
    if (!stream) return undefined;
    const data = new Uint8Array(await new Response(stream).arrayBuffer());
    return data.length === uncompressedSize ? data : undefined;
  } catch {
    return undefined;
  }
}

/** 读取 XML 中某个标签的内容（忽略命名空间前缀）。 */
function tagContent(xml: string, localName: string): string | null {
  const pattern = new RegExp(
    `<(?:\\w+:)?${localName}\\b[^>]*>([\\s\\S]*?)<\\/(?:\\w+:)?${localName}>`,
    "i",
  );
  const match = pattern.exec(xml);
  return match ? decodeXmlEntities(match[1].trim()) : null;
}
