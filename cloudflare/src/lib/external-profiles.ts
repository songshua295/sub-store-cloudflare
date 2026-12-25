// External proxy-app profile sync: storage, cloud provider fetch, Bettbox parsing, source upsert.
// Records live in app_settings under `externalProfiles`; passwords are masked on the API surface.

import type { SourceRecord } from "../types";
import { listSources, upsertSource, getSource, parseJson } from "./store";
import { ExternalProfileError } from "./external-profile-errors";

export type ExternalProfileKind = "bettbox" | "flclash" | "v2rayng";

export type ExternalProfileProvider = "webdav" | "s3";

export type ExternalProfileRecord = {
  id: string;
  kind: ExternalProfileKind;
  provider: ExternalProfileProvider;
  /** WebDAV base URL, e.g. https://dav.jianguoyun.com/dav/ */
  url: string;
  /** Directory inside the cloud drive, defaults per kind (Bettbox). */
  path: string;
  username: string;
  /** Plaintext at rest inside D1 settings JSON, masked on the API surface. */
  password: string;
  label: string;
  createdAt: number;
  updatedAt: number;
};

export type ExternalProfileInput = Partial<Omit<ExternalProfileRecord, "id" | "createdAt" | "updatedAt">>;

const SETTINGS_ID = "default";
const MAX_PROFILES = 20;
const MAX_LIST_BYTES = 512 * 1024;
const MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024;
const USER_AGENT = "Sub-Store-Cloudflare/1.0";
export const DEFAULT_KIND_PATHS: Record<ExternalProfileKind, string> = {
  bettbox: "Bettbox",
  flclash: "FlClash",
  v2rayng: "V2RayNG",
};

// ---------- storage (single-row app_settings JSON) ----------

type SettingsBag = Record<string, unknown>;

async function readProfilesBag(env: SubStoreEnv): Promise<Record<string, ExternalProfileRecord>> {
  const row = await env.DB.prepare("SELECT value_json FROM app_settings WHERE id = ?").bind(SETTINGS_ID).first<{ value_json?: string }>();
  const settings = parseJson(row?.value_json || "{}", {}) as SettingsBag;
  const bag = settings.externalProfiles;
  return bag && typeof bag === "object" && !Array.isArray(bag) ? bag as Record<string, ExternalProfileRecord> : {};
}

async function writeProfilesBag(env: SubStoreEnv, bag: Record<string, ExternalProfileRecord>) {
  const row = await env.DB.prepare("SELECT value_json FROM app_settings WHERE id = ?").bind(SETTINGS_ID).first<{ value_json?: string }>();
  const settings = parseJson(row?.value_json || "{}", {}) as SettingsBag;
  settings.externalProfiles = bag;
  await env.DB.prepare(
    `INSERT INTO app_settings (id, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  ).bind(SETTINGS_ID, JSON.stringify(settings), Date.now()).run();
}

export async function listExternalProfiles(env: SubStoreEnv): Promise<ExternalProfileRecord[]> {
  const bag = await readProfilesBag(env);
  return Object.values(bag).sort((a, b) => a.createdAt - b.createdAt);
}

export async function getExternalProfile(env: SubStoreEnv, id: string): Promise<ExternalProfileRecord | undefined> {
  return (await readProfilesBag(env))[id];
}

export async function upsertExternalProfile(env: SubStoreEnv, input: ExternalProfileInput & { id?: string }): Promise<ExternalProfileRecord> {
  const now = Date.now();
  const bag = await readProfilesBag(env);
  const existingId = input.id || "";
  const existing = existingId ? bag[existingId] : undefined;
  if (existingId && !existing) throw new ExternalProfileError(`Profile not found: ${existingId}`, 404);

  const kind = normalizeKind(input.kind ?? existing?.kind);
  const provider = normalizeProvider(input.provider ?? existing?.provider ?? "webdav");
  const url = normalizeUrl(input.url ?? existing?.url ?? "");
  if (!url) throw new ExternalProfileError("URL is required", 400);
  const path = String(input.path ?? existing?.path ?? DEFAULT_KIND_PATHS[kind]).replace(/^\/+|\/+$/g, "") || DEFAULT_KIND_PATHS[kind];
  const username = String(input.username ?? existing?.username ?? "").trim();
  const password = String(input.password ?? existing?.password ?? "");
  if (!username) throw new ExternalProfileError("Username is required", 400);
  if (!password) throw new ExternalProfileError("Password is required", 400);
  if (!existing && Object.keys(bag).length >= MAX_PROFILES) throw new ExternalProfileError("Too many profiles", 400);

  const record: ExternalProfileRecord = {
    id: existing?.id || generateProfileId(kind),
    kind,
    provider,
    url,
    path,
    username,
    password,
    label: String(input.label ?? existing?.label ?? "").trim() || `${kind} @ ${hostOf(url)}`,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  bag[record.id] = record;
  await writeProfilesBag(env, bag);
  return record;
}

export async function deleteExternalProfile(env: SubStoreEnv, id: string): Promise<boolean> {
  const bag = await readProfilesBag(env);
  if (!bag[id]) return false;
  delete bag[id];
  await writeProfilesBag(env, bag);
  return true;
}

export function generateProfileId(kind: ExternalProfileKind) {
  const base = `${kind}-${Date.now().toString(36)}`;
  return base.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 64);
}

/** API 层输出：隐藏密码明文，只给 hasPassword 标记。 */
export function maskProfile(profile: ExternalProfileRecord) {
  const { password, ...rest } = profile;
  return { ...rest, hasPassword: Boolean(password) };
}

export function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function normalizeKind(input: unknown): ExternalProfileKind {
  const value = String(input || "").toLowerCase();
  if (value === "bettbox" || value === "flclash" || value === "v2rayng") return value;
  throw new ExternalProfileError("kind must be bettbox, flclash or v2rayng", 400);
}

function normalizeProvider(input: unknown): ExternalProfileProvider {
  const value = String(input || "").toLowerCase();
  if (value === "webdav" || value === "s3") return value;
  throw new ExternalProfileError("provider must be webdav or s3", 400);
}

function normalizeUrl(input: unknown) {
  const raw = String(input || "").trim().replace(/^\/+|\/+$/g, "");
  if (!raw) return "";
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  return withScheme.replace(/\/+$/, "");
}

// ---------- WebDAV client (PROPFIND listing + Range partial zip reads) ----------

export type RemoteEntry = { name: string; size: number; modified: string };

export async function listRemoteBackups(profile: ExternalProfileRecord): Promise<RemoteEntry[]> {
  const base = joinUrl(profile.url, profile.path) + "/";
  const response = await fetchWithAuth(profile, base, { method: "PROPFIND" }, MAX_LIST_BYTES);
  const entries = matchAllGroups(response.text, /<([Dd]:response)>([\s\S]*?)<\/[Dd]:response>/);
  const files: RemoteEntry[] = [];
  for (const entry of entries) {
    const hrefMatch = /<([Dd]:href)>([\s\S]*?)<\/[Dd]:href>/.exec(entry);
    if (!hrefMatch) continue;
    const href = decodeURIComponent(hrefMatch[2]);
    const name = href.replace(/\/+$/, "").split("/").pop() || "";
    if (!/\.zip$/i.test(name)) continue;
    const sizeMatch = /<([Dd]:getcontentlength)>(\d+)<\/[Dd]:getcontentlength>/.exec(entry);
    const modifiedMatch = /<([Dd]:getlastmodified)>([\s\S]*?)<\/[Dd]:getlastmodified>/.exec(entry);
    files.push({
      name,
      size: sizeMatch ? Number(sizeMatch[2]) : 0,
      modified: modifiedMatch ? modifiedMatch[1].trim() : "",
    });
  }
  files.sort((a, b) => {
    const da = /(\d{8})/.exec(a.name)?.[1] || "0";
    const db = /(\d{8})/.exec(b.name)?.[1] || "0";
    if (da !== db) return db.localeCompare(da);
    return b.size - a.size;
  });
  return files;
}

export async function fetchConfigJson(profile: ExternalProfileRecord): Promise<{ data: Record<string, unknown>; backup: string; mode: string; bytes: number }> {
  const backups = await listRemoteBackups(profile);
  if (backups.length === 0) throw new ExternalProfileError("No zip backups found in the remote directory", 404);
  const latest = backups[0];
  const zipUrl = joinUrl(profile.url, profile.path, encodeURIComponent(latest.name));
  try {
    const partial = await readZipEntryViaRanges(profile, zipUrl);
    if (partial) {
      const json = JSON.parse(new TextDecoder().decode(partial.data)) as JsonMap;
      return { data: json, backup: latest.name, mode: "range", bytes: partial.bytes };
    }
  } catch (error) {
    if (error instanceof ExternalProfileError) throw error;
    // Fall through to the full download below.
  }
  const response = await fetchWithAuth(profile, zipUrl, {}, MAX_DOWNLOAD_BYTES);
  const config = readZipEntrySync(response.buffer, "config.json");
  if (!config) throw new ExternalProfileError("config.json not found inside the backup zip", 404);
  const json = JSON.parse(new TextDecoder().decode(config)) as JsonMap;
  return { data: json, backup: latest.name, mode: "full", bytes: response.buffer.byteLength };
}

async function readZipEntryViaRanges(profile: ExternalProfileRecord, url: string): Promise<{ data: Uint8Array; bytes: number } | undefined> {
  let bytes = 0;
  let tail = await rangedFetch(profile, url, { suffix: 1024 });
  bytes += tail.length;
  let eocd = parseEocd(tail);
  if (!eocd) {
    tail = await rangedFetch(profile, url, { suffix: 65536 });
    bytes += tail.length;
    eocd = parseEocd(tail);
    if (!eocd) return undefined;
  }
  const { cdSize, cdOffset } = eocd;
  if (cdSize <= 0 || cdSize > 10 * 1024 * 1024) return undefined;
  const cd = await rangedFetch(profile, url, { start: cdOffset, end: cdOffset + cdSize - 1 });
  bytes += cd.length;
  const entry = parseCentralDirectory(cd)["config.json"];
  if (!entry) return undefined;
  const [method, compSize, uncompSize, localOffset] = entry;
  if (uncompSize > 10 * 1024 * 1024) return undefined;
  const localHeader = await rangedFetch(profile, url, { start: localOffset, end: localOffset + 29 });
  bytes += localHeader.length;
  if (localHeader.length < 30 || localHeader[0] !== 0x50 || localHeader[1] !== 0x4b) return undefined;
  const view = new DataView(localHeader.buffer, localHeader.byteOffset, localHeader.byteLength);
  const fnLen = view.getUint16(26, true);
  const exLen = view.getUint16(28, true);
  const dataStart = localOffset + 30 + fnLen + exLen;
  const blob = await rangedFetch(profile, url, { start: dataStart, end: dataStart + compSize - 1 });
  bytes += blob.length;
  const data = method === 0
    ? blob.slice(0, compSize)
    : method === 8
      ? puffInflate(blob, uncompSize)
      : undefined;
  if (!data || data.length !== uncompSize) return undefined;
  return { data, bytes };
}

async function rangedFetch(profile: ExternalProfileRecord, url: string, range: { start?: number; end?: number; suffix?: number }) {
  const value = range.suffix !== undefined
    ? `bytes=-${range.suffix}`
    : `bytes=${range.start}-${range.end}`;
  const response = await fetchWithAuth(profile, url, { headers: { Range: value } }, MAX_DOWNLOAD_BYTES);
  if (response.status !== 206) throw new ExternalProfileError("Remote server does not support range requests", 502);
  return new Uint8Array(response.buffer);
}

function parseEocd(tail: Uint8Array): { cdSize: number; cdOffset: number } | undefined {
  for (let index = tail.length - 22; index >= 0 && index > tail.length - 22 - 65536; index -= 1) {
    if (tail[index] === 0x50 && tail[index + 1] === 0x4b && tail[index + 2] === 0x05 && tail[index + 3] === 0x06) {
      const view = new DataView(tail.buffer, tail.byteOffset + index, 22);
      const cdSize = view.getUint32(12, true);
      const cdOffset = view.getUint32(16, true);
      return { cdSize, cdOffset };
    }
  }
  return undefined;
}

function parseCentralDirectory(cd: Uint8Array): Map<string, [number, number, number, number]> {
  const result = new Map<string, [number, number, number, number]>();
  const view = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  let ptr = 0;
  while (ptr + 46 <= cd.length) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const uncompSize = view.getUint32(ptr + 24, true);
    const fnLen = view.getUint16(ptr + 28, true);
    const exLen = view.getUint16(ptr + 30, true);
    const cmLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const name = new TextDecoder().decode(cd.subarray(ptr + 46, ptr + 46 + fnLen));
    result.set(name, [method, compSize, uncompSize, localOffset]);
    ptr += 46 + fnLen + exLen + cmLen;
  }
  return result;
}

function inflateRawSync(blob: Uint8Array, expectedSize: number): Uint8Array | undefined {
  return puffInflate(blob, expectedSize);
}

function readZipEntrySync(zip: ArrayBuffer, entryName: string) {
  const bytes = new Uint8Array(zip);
  const tail = bytes.length > 65536 ? bytes.subarray(bytes.length - 65536) : bytes;
  const eocd = parseEocd(tail);
  if (!eocd) return undefined;
  const cd = bytes.subarray(eocd.cdOffset, eocd.cdOffset + eocd.cdSize);
  const entry = parseCentralDirectory(cd).get(entryName);
  if (!entry) return undefined;
  const [method, compSize, uncompSize, localOffset] = entry;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fnLen = view.getUint16(localOffset + 26, true);
  const exLen = view.getUint16(localOffset + 28, true);
  const dataStart = localOffset + 30 + fnLen + exLen;
  const blob = bytes.subarray(dataStart, dataStart + compSize);
  if (method === 0) return blob.slice();
  if (method !== 8) return undefined;
  return puffInflate(blob, uncompSize);
}

function inflateRawSync(blob: Uint8Array, expectedSize: number): Uint8Array | undefined {
  // Workers have DecompressionStream; emulate synchronous inflate via tiny raw-deflate decoder.
  // For simplicity and correctness across runtimes, use a minimal puff-style implementation.
  return puffInflate(blob, expectedSize);
}

// Minimal raw-deflate (RFC 1951) decoder, enough for stored/fixed/dynamic Huffman blocks.
// Adapted from zlib's puff; small and allocation-light, adequate for < 1MB entries.
function puffInflate(input: Uint8Array, expectedSize: number): Uint8Array | undefined {
  let inPos = 0;
  const bitBuf = { value: 0, count: 0 };
  const output = new Uint8Array(expectedSize);
  let outPos = 0;

  const bits = (need: number) => {
    let value = bitBuf.value;
    while (bitBuf.count < need) {
      if (inPos >= input.length) throw new Error("unexpected end of deflate stream");
      value |= input[inPos++] << bitBuf.count;
      bitBuf.count += 8;
    }
    const result = value & ((1 << need) - 1);
    bitBuf.value = value >>> need;
    bitBuf.count -= need;
    return result;
  };

  const construct = (length: number[], op: number[]) => {
    const symbol = new Uint16Array(288);
    const left = new Uint16Array(16);
    for (let i = 0; i < length.length; i++) left[length[i]]++;
    let offs = 1;
    for (let len = 1; len < 16; len++) {
      symbol[len] = offs;
      offs += left[len];
      if (offs > 1 << len) throw new Error("over-subscribed huffman");
    }
    for (let i = 0; i < length.length; i++) op[symbol[length[i]]++] = i;
    return left;
  };

  const decode = (left: Uint16Array, op: Uint16Array) => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= 15; len++) {
      code |= bits(1);
      const count = left[len] - first;
      if (code - first < count) return op[index + (code - first)];
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new Error("invalid huffman code");
  };

  const lens = new Uint16Array([3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]);
  const lext = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]);
  const dists = new Uint16Array([1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]);
  const dext = new Uint8Array([0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]);
  const fixedLitLen = new Uint16Array(288);
  const fixedLitOp = new Uint16Array(288);
  for (let i = 0; i < 144; i++) fixedLitLen[i] = 8;
  for (let i = 144; i < 256; i++) fixedLitLen[i] = 9;
  for (let i = 256; i < 280; i++) fixedLitLen[i] = 7;
  for (let i = 280; i < 288; i++) fixedLitLen[i] = 8;
  const fixedLitLeft = construct(fixedLitLen, fixedLitOp);
  const fixedDistLen = new Uint16Array(30).fill(5);
  const fixedDistOp = new Uint16Array(30);
  const fixedDistLeft = construct(fixedDistLen, fixedDistOp);

  const decodeTable = (lengths: Uint8Array) => {
    const op = new Uint16Array(lengths.length);
    return { left: construct(lengths, op), op };
  };

  do {
    const last = bits(1);
    const type = bits(2);
    if (type === 0) {
      // stored block
      bitBuf.value = 0;
      bitBuf.count = 0;
      if (inPos + 4 > input.length) throw new Error("bad stored block");
      const len = input[inPos] | (input[inPos + 1] << 8);
      const nlen = input[inPos + 2] | (input[inPos + 3] << 8);
      if ((len ^ nlen) !== 0xffff) throw new Error("bad stored block length");
      inPos += 4;
      if (inPos + len > input.length) throw new Error("bad stored block size");
      if (outPos + len > expectedSize) throw new Error("output overflow");
      output.set(input.subarray(inPos, inPos + len), outPos);
      inPos += len;
      outPos += len;
    } else if (type === 1 || type === 2) {
      let litLeft: Uint16Array, litOp: Uint16Array, distLeft: Uint16Array, distOp: Uint16Array;
      if (type === 1) {
        litLeft = fixedLitLeft; litOp = fixedLitOp;
        distLeft = fixedDistLeft; distOp = fixedDistOp;
      } else {
        const hlit = bits(5) + 257;
        const hdist = bits(5) + 1;
        const hclen = bits(4) + 4;
        const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
        const codeLengths = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) codeLengths[order[i]] = bits(3);
        const clTable = decodeTable(codeLengths);
        const lengths = new Uint8Array(hlit + hdist);
        let index = 0;
        while (index < lengths.length) {
          const symbol = decode(clTable.left, clTable.op);
          if (symbol < 16) {
            lengths[index++] = symbol;
          } else if (symbol === 16) {
            const prev = lengths[index - 1];
            const repeat = 3 + bits(2);
            while (repeat-- > 0) lengths[index++] = prev;
          } else if (symbol === 17) {
            const repeat = 3 + bits(3);
            while (repeat-- > 0) lengths[index++] = 0;
          } else {
            const repeat = 11 + bits(7);
            while (repeat-- > 0) lengths[index++] = 0;
          }
        }
        const litTable = decodeTable(lengths.subarray(0, hlit));
        const distTable = decodeTable(lengths.subarray(hlit));
        litLeft = litTable.left; litOp = litTable.op;
        distLeft = distTable.left; distOp = distTable.op;
      }
      while (true) {
        const symbol = decode(litLeft, litOp);
        if (symbol < 256) {
          if (outPos >= expectedSize) throw new Error("output overflow");
          output[outPos++] = symbol;
        } else if (symbol === 256) {
          break;
        } else {
          const li = symbol - 257;
          if (li >= lens.length) throw new Error("invalid length symbol");
          const length = lens[li] + bits(lext[li]);
          const di = decode(distLeft, distOp);
          const distance = dists[di] + bits(dext[di]);
          if (outPos + length > expectedSize) throw new Error("output overflow");
          let from = outPos - distance;
          if (from < 0) throw new Error("invalid distance");
          while (length-- > 0) output[outPos++] = output[from++];
        }
      }
    } else {
      throw new Error("invalid block type");
    }
    if (last) break;
  } while (true);
  return outPos === expectedSize ? output : undefined;
}

// ---------- Bettbox config parsing ----------

export type ParsedProfileSource = { id: string; name: string; url: string; ua?: string };

export function parseBettboxConfig(data: JsonMap, includeLocal = false): ParsedProfileSource[] {
  const profiles = data.profiles;
  if (!Array.isArray(profiles)) throw new ExternalProfileError("config.json has no profiles array", 400);
  const items: ParsedProfileSource[] = [];
  for (const profile of profiles) {
    if (!profile || typeof profile !== "object" || Array.isArray(profile)) continue;
    const record = profile as JsonMap;
    const url = String(record.url || "").trim();
    const label = String(record.label || "").trim();
    const id = String(record.id || "").trim();
    if (!url || !label || !id) continue;
    if (!/^https?:\/\//i.test(url)) continue;
    if (url.toLowerCase().includes("substore")) continue;
    if (!includeLocal && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(url)) continue;
    const userAgent = String(record.userAgent || "").trim();
    items.push({ id, name: label, url, ua: userAgent || undefined });
  }
  return items;
}

// ---------- source upsert (add missing / update matching id / skip duplicate URLs) ----------

export type SyncOutcome = { created: string[]; updated: string[]; skipped: { id: string; reason: string }[] };

export async function syncSourcesFromProfile(env: { DB: D1Database }, profile: ExternalProfileRecord): Promise<SyncOutcome> {
  const { data } = await fetchConfigJson(profile);
  const items = parseBettboxConfig(data);

  const outcome: SyncOutcome = { created: [], updated: [], skipped: [] };
  const existingList = await listSources(env);
  const byId = new Map<string, SourceRecord>();
  const byUrl = new Map<string, SourceRecord>();
  for (const source of existingList) {
    byId.set(source.id, source);
    if (source.url) byUrl.set(source.url, source);
  }

  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) {
      outcome.skipped.push({ id: item.id, reason: "duplicate in backup" });
      continue;
    }
    seen.add(item.id);

    const existing = byId.get(item.id);
    if (existing) {
      // upsertSource merges with the stored record; only name/url/meta(ua) change here.
      const meta = { ...(existing.meta || {}) };
      if (item.ua) meta.ua = item.ua;
      await upsertSource(env, { id: existing.id, name: item.name, url: item.url, meta });
      outcome.updated.push(item.id);
      continue;
    }

    const urlOwner = byUrl.get(item.url);
    if (urlOwner) {
      outcome.skipped.push({ id: item.id, reason: `url owned by ${urlOwner.id}` });
      continue;
    }

    await upsertSource(env, {
      id: item.id,
      name: item.name,
      type: "remote",
      url: item.url,
      enabled: true,
      filters: [],
      meta: item.ua ? { ua: item.ua } : {},
    });
    outcome.created.push(item.id);
  }
  return outcome;
}

export async function testExternalProfile(profile: ExternalProfileRecord): Promise<{ ok: true; backups: number; latest: string }> {
  const backups = await listRemoteBackups(profile);
  if (backups.length === 0) throw new ExternalProfileError("Connected, but no zip backups found in the directory", 404);
  return { ok: true, backups: backups.length, latest: backups[0].name };
}

// ---------- shared fetch helper ----------

async function fetchWithAuth(
  profile: ExternalProfileRecord,
  url: string,
  init: { method?: string; headers?: Record<string, string> },
  maxBytes: number,
): Promise<{ status: number; text: string; buffer: ArrayBuffer }> {
  const headers: Record<string, string> = {
    "user-agent": USER_AGENT,
    authorization: `Basic ${btoa(`${profile.username}:${profile.password}`)}`,
    ...(init.headers || {}),
  };
  if (init.method === "PROPFIND") headers.depth = "1";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  let response: Response;
  try {
    response = await fetch(url, { method: init.method || "GET", headers, signal: controller.signal, redirect: "follow" });
  } catch (error) {
    throw new ExternalProfileError(`Cannot reach ${hostOf(url)}: ${error instanceof Error ? error.message : String(error)}`, 502);
  } finally {
    clearTimeout(timer);
  }
  const buffer = await readCapped(response, maxBytes);
  const text = new TextDecoder().decode(buffer);
  if (response.status === 401 || response.status === 403) throw new ExternalProfileError("Authentication failed (check username / app password)", 401);
  if (response.status === 404) throw new ExternalProfileError(`Remote path not found: /${profile.path}`, 404);
  if (response.status >= 400 && response.status !== 206) {
    throw new ExternalProfileError(`Remote server error: HTTP ${response.status}`, 502);
  }
  return { status: response.status, text, buffer };
}

async function readCapped(response: Response, maxBytes: number): Promise<ArrayBuffer> {
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new ExternalProfileError("Remote response too large", 413);
  return buffer;
}

function joinUrl(...parts: string[]) {
  return parts.filter(Boolean).join("/").replace(/([^:])\/\/+/g, "$1/");
}

function matchAllGroups(text: string, regex: RegExp) {
  const result: string[] = [];
  for (const match of text.matchAll(new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`))) {
    result.push(match[2] ?? match[1] ?? "");
  }
  return result;
}
