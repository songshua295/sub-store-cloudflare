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
  /** 备份 zip 中 profiles/<id> 文件的原始内容；缺失时同步阶段会跳过并说明原因 */
  content?: string;
  /** config.json subscriptionInfo 转换而来的流量串（upload/download/total/expire，秒级时间戳） */
  subUserinfo?: string;
  /** subscriptionInfo.expire（秒级时间戳），用于首次自动停用日期 */
  expire?: number;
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
 * 读取最新 Bettbox 备份：config.json 提供 profiles 元数据，
 * 每个订阅的节点内容直接取自 zip 内 profiles/<id> 文件（不使用订阅 URL 拉取）。
 */
export async function loadBettboxProfiles(config: WebDAVConfig): Promise<BettboxLoadResult> {
  const backups = await listWebDAVBackupFiles(config);
  if (backups.length === 0) {
    throw new WebDAVError("Bettbox 目录下没有找到 zip 备份文件", 404);
  }

  const latest = backups[0];
  const zipUrl = `${directoryUrl(config)}${encodeURIComponent(latest.name)}`;

  // Range 模式：建立一次 zip 索引，按需读取 config.json 与 profiles/<id>
  try {
    const index = await openZipIndex(config, zipUrl);
    if (index) {
      const configBytes = await index.read("config.json");
      if (configBytes) {
        const parsed = parseConfigJson(configBytes);
        const items = await collectProfileItems(parsed, async (id) => {
          const entryName = matchProfileEntry(index.entries, id);
          if (!entryName) return undefined;
          const data = await index.read(entryName);
          return data ? new TextDecoder().decode(data) : undefined;
        });
        return { backup: latest.name, mode: "range", bytes: index.stats.bytes, items };
      }
    }
  } catch {
    // Range 不被支持或读取失败时回退整包下载。
  }

  // 整包模式
  const response = await davRequest(zipUrl, config, { maxBytes: MAX_DOWNLOAD_BYTES });
  const auth = authError(response.status);
  if (auth) throw auth;
  if (response.status !== 200) {
    throw new WebDAVError(`下载备份失败：HTTP ${response.status} ${response.statusText}`, 502);
  }
  const zip = new Uint8Array(response.buffer);
  const index = openZipFromBuffer(zip);
  const configBytes = index ? await index.read("config.json") : undefined;
  if (!configBytes) {
    throw new WebDAVError("备份 zip 中没有 config.json", 404);
  }
  const parsed = parseConfigJson(configBytes);
  const items = await collectProfileItems(parsed, async (id) => {
    const entryName = matchProfileEntry(index?.entries || new Map(), id);
    if (!entryName || !index) return undefined;
    const data = await index.read(entryName);
    return data ? new TextDecoder().decode(data) : undefined;
  });
  return { backup: latest.name, mode: "full", bytes: response.buffer.byteLength, items };
}

function parseConfigJson(configBytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(configBytes));
  } catch {
    throw new WebDAVError("config.json 解析失败", 400);
  }
}

/** 逐个 profile 读取 profiles/<id> 文件内容，读到内容才保留该订阅。 */
async function collectProfileItems(
  parsed: unknown,
  readContent: (id: string) => Promise<string | undefined>,
): Promise<BettboxProfileItem[]> {
  const baseItems = parseBettboxProfiles(parsed);
  const items: BettboxProfileItem[] = [];
  for (const item of baseItems) {
    const content = await readContent(item.id);
    if (content && content.trim()) items.push({ ...item, content });
  }
  return items;
}

/** 非负有限整数才视为有效数值，其余（缺省/字符串/负数）按缺省处理。 */
function numericField(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : undefined;
}

/** 从 config.json 的 profiles[] 提取订阅元数据；内容一律来自 profiles/<id> 文件，url 仅作过滤参考。 */
export function parseBettboxProfiles(data: unknown): BettboxProfileItem[] {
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
    if (!name || !id) continue;
    // substore 链接会造成自引用循环，一律跳过
    if (url.toLowerCase().includes("substore")) continue;
    if (seen.has(id.toLowerCase())) continue;
    seen.add(id.toLowerCase());
    const ua = String(record.userAgent || "").trim();
    const info = record.subscriptionInfo;
    let subUserinfo: string | undefined;
    let expire: number | undefined;
    if (info && typeof info === "object" && !Array.isArray(info)) {
      const fields = info as Record<string, unknown>;
      const upload = numericField(fields.upload);
      const download = numericField(fields.download);
      const total = numericField(fields.total);
      expire = numericField(fields.expire);
      // 与订阅响应头 subscription-userinfo 相同的格式，供 flow 接口与前端流量展示直接使用
      const parts = [
        upload !== undefined ? `upload=${upload}` : undefined,
        download !== undefined ? `download=${download}` : undefined,
        total !== undefined ? `total=${total}` : undefined,
        expire !== undefined ? `expire=${expire}` : undefined,
      ].filter(Boolean);
      if (parts.length > 0) subUserinfo = parts.join("; ");
    }
    items.push({ id, name, url, ua: ua || undefined, subUserinfo, expire });
  }
  return items;
}

// ---------- zip 局部读取（Range 索引 + 整包缓冲） ----------

type ZipIndex = {
  entries: Map<string, ZipEntry>;
  stats: { bytes: number };
  read(name: string): Promise<Uint8Array | undefined>;
};

async function rangedFetch(config: WebDAVConfig, url: string, range: string): Promise<Uint8Array | undefined> {
  const response = await davRequest(url, config, { headers: { Range: range } });
  const auth = authError(response.status);
  if (auth) throw auth;
  if (response.status !== 206) return undefined;
  return new Uint8Array(response.buffer);
}

/**
 * 通过 HTTP Range 建立 zip 索引（EOCD + 中央目录只拉一次），
 * 之后可按需读取任意条目（local header + 数据共 2 个请求/条目）。
 */
async function openZipIndex(config: WebDAVConfig, url: string): Promise<ZipIndex | undefined> {
  const stats = { bytes: 0 };

  let tail = await rangedFetch(config, url, "bytes=-1024");
  if (!tail) return undefined;
  stats.bytes += tail.length;
  let eocd = parseEocd(tail);
  if (!eocd) {
    tail = await rangedFetch(config, url, "bytes=-65536");
    if (!tail) return undefined;
    stats.bytes += tail.length;
    eocd = parseEocd(tail);
    if (!eocd) return undefined;
  }

  const { cdSize, cdOffset } = eocd;
  if (cdSize <= 0 || cdSize > 10 * 1024 * 1024) return undefined;

  const cd = await rangedFetch(config, url, `bytes=${cdOffset}-${cdOffset + cdSize - 1}`);
  if (!cd) return undefined;
  stats.bytes += cd.length;

  const entries = parseCentralDirectory(cd);
  if (entries.size === 0) return undefined;

  return {
    entries,
    stats,
    async read(name: string) {
      const entry = entries.get(name);
      if (!entry) return undefined;
      const data = await readIndexedEntry(config, url, entry, stats);
      return data;
    },
  };
}

/** 读取单个索引条目：local header（30 字节）→ 数据段 → 解压。 */
async function readIndexedEntry(
  config: WebDAVConfig,
  url: string,
  entry: ZipEntry,
  stats: { bytes: number },
): Promise<Uint8Array | undefined> {
  const [, compressedSize, uncompressedSize, localOffset] = entry;
  if (uncompressedSize > MAX_ENTRY_BYTES) return undefined;

  const localHeader = await rangedFetch(config, url, `bytes=${localOffset}-${localOffset + 29}`);
  if (!localHeader) return undefined;
  stats.bytes += localHeader.length;
  if (localHeader.length < 30 || localHeader[0] !== 0x50 || localHeader[1] !== 0x4b
    || localHeader[2] !== 0x03 || localHeader[3] !== 0x04) return undefined;

  const headerView = new DataView(localHeader.buffer, localHeader.byteOffset, localHeader.byteLength);
  const fnLen = headerView.getUint16(26, true);
  const exLen = headerView.getUint16(28, true);
  const dataStart = localOffset + 30 + fnLen + exLen;

  const blob = await rangedFetch(config, url, `bytes=${dataStart}-${dataStart + compressedSize - 1}`);
  if (!blob) return undefined;
  stats.bytes += blob.length;

  return extractZipEntry(blob, entry);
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

/** 从整包缓冲建立 zip 索引。 */
export function openZipFromBuffer(zip: Uint8Array): ZipIndex | undefined {
  const tail = zip.subarray(Math.max(0, zip.length - 65536));
  const eocd = parseEocd(tail);
  if (!eocd) return undefined;
  const cd = zip.subarray(eocd.cdOffset, eocd.cdOffset + eocd.cdSize);
  const entries = parseCentralDirectory(cd);
  if (entries.size === 0) return undefined;

  return {
    entries,
    stats: { bytes: zip.length },
    async read(name: string) {
      const entry = entries.get(name);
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
    },
  };
}

/** 匹配 profiles/<id> 配置文件：先精确名，再按「去扩展名的文件名 = id」匹配。 */
export function matchProfileEntry(entries: Map<string, ZipEntry>, id: string): string | undefined {
  const lower = id.toLowerCase();
  for (const name of entries.keys()) {
    if (!name.toLowerCase().startsWith("profiles/")) continue;
    const base = name.slice(name.lastIndexOf("/") + 1);
    if (base.toLowerCase() === lower) return name;
  }
  for (const name of entries.keys()) {
    if (!name.toLowerCase().startsWith("profiles/")) continue;
    const base = name.slice(name.lastIndexOf("/") + 1);
    const stem = base.replace(/\.[^.]+$/, "").toLowerCase();
    if (stem === lower) return name;
  }
  return undefined;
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
