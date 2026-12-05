export type FilterRule = {
  type:
    | "include"
    | "exclude"
    | "rename"
    | "dedupe"
    | "sort"
    | "delete-field"
    | "regex-sort"
    | "flag"
    | "quick"
    | "resolve"
    | string;
  field?: string;
  fields?: string[];
  pattern?: string;
  patterns?: string[];
  expressions?: string[];
  replacement?: string;
  direction?: "asc" | "desc" | "random" | "original";
  action?: "delete" | "rename";
  link?: string;
  position?: "front" | "back";
  template?: string;
  provider?: string;
  recordType?: "A" | "AAAA" | string;
  filter?: "disabled" | "removeFailed" | "IPOnly" | "IPv4Only" | "IPv6Only" | string;
  url?: string;
  edns?: string;
  concurrency?: number | string;
  scriptId?: string;
  scriptKind?: "filter" | "operator";
  arguments?: Record<string, unknown>;
  [key: string]: unknown;
};

export type ProxyNode = Record<string, unknown> & {
  name: string;
  type: string;
  server?: string;
  port?: number;
};

export type SubscriptionSource = {
  id: string;
  name: string;
  type: "remote" | "local";
  url: string;
  content: string;
  filters?: FilterRule[];
  enabled?: boolean;
  meta?: Record<string, unknown>;
};

export type SubscriptionCollection = {
  id: string;
  name: string;
  sourceIds?: string[];
  filters?: FilterRule[];
  templateId?: string;
  ignoreFailed?: boolean;
  enabled?: boolean;
  meta?: Record<string, unknown>;
};

export type RoutingTemplate = {
  id?: string;
  name?: string;
  target?: SubscriptionTarget;
  config: RoutingTemplateConfig;
};

export type RoutingTemplateConfig = {
  mixedPort?: number;
  "mixed-port"?: number;
  allowLan?: boolean;
  "allow-lan"?: boolean;
  mode?: string;
  logLevel?: string;
  "log-level"?: string;
  dns?: Record<string, unknown>;
  sniffer?: Record<string, unknown>;
  proxyGroups?: TemplateProxyGroup[];
  "proxy-groups"?: TemplateProxyGroup[];
  ruleProviders?: Record<string, unknown>;
  "rule-providers"?: Record<string, unknown>;
  rules?: string[];
  [key: string]: unknown;
};

export type TemplateProxyGroup = {
  name: string;
  type: "select" | "url-test" | "fallback" | "load-balance" | string;
  proxies?: string[];
  filter?: string;
  url?: string;
  interval?: number;
  tolerance?: number;
  [key: string]: unknown;
};

export type SubscriptionTarget =
  | "mihomo"
  | "stash"
  | "surge"
  | "surge-mac"
  | "surfboard"
  | "loon"
  | "egern"
  | "shadowrocket"
  | "qx"
  | "sing-box"
  | "v2ray"
  | "uri"
  | "json";

export type SubscriptionResponseMetadata = {
  subscriptionUserinfo?: string;
  profileWebPageUrl?: string;
  profileUpdateInterval?: string;
  contentDisposition?: string;
  etag?: string;
  lastModified?: string;
  cacheStatus?: "hit" | "miss" | "refresh" | "stale" | "disabled";
};

export type DownloadGrantRecord = {
  id: string;
  resourceType: "source" | "collection" | "file";
  resourceId: string;
  target?: SubscriptionTarget;
  expiresAt?: number;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
};

export type RecycleBinRecord = {
  id: string;
  resourceType: "source" | "collection" | "template" | "share" | "file";
  resourceId: string;
  snapshot: Record<string, unknown>;
  deletedAt: number;
};

export type SourceRecord = {
  id: string;
  name: string;
  type: "remote" | "local";
  url: string;
  content: string;
  enabled: boolean;
  filters: FilterRule[];
  meta: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
};

export type CollectionRecord = {
  id: string;
  name: string;
  sourceIds: string[];
  filters: FilterRule[];
  templateId: string;
  ignoreFailed: boolean;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  meta: Record<string, unknown>;
};

export type TemplateRecord = {
  id: string;
  name: string;
  target: SubscriptionTarget;
  config: RoutingTemplateConfig;
  createdAt: number;
  updatedAt: number;
};

export type FileRecord = {
  id: string;
  name: string;
  /** "text": raw text hosting; "mihomoConfig": builds a complete Mihomo config. */
  type: "text" | "mihomoConfig";
  /** "local": use stored content; "remote": fetch url. */
  source: "local" | "remote";
  url: string;
  content: string;
  ua: string;
  /** "": use single source; "localFirst"/"remoteFirst": concat stored content with remote content. */
  mergeSources: "" | "localFirst" | "remoteFirst";
  ignoreFailedRemote: boolean;
  /** mihomoConfig only: none | remote | local | subscription | collection. */
  sourceType: string;
  /** mihomoConfig only: subscription/collection id to embed as proxies. */
  sourceName: string;
  /** mihomoConfig only: "proxy" parses the raw content into nodes before emitting. */
  mode: string;
  /** Optional subscription URL whose flow headers are forwarded on download. */
  subInfoUrl: string;
  process: FileProcessRule[];
  displayName: string;
  download: boolean;
  meta: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
};

export type FileProcessRule = {
  type: string;
  patch?: string;
  [key: string]: unknown;
};

export type AppSettings = Record<string, unknown> & {
  /** Per-request subrequest budget (default 45, clamped to 10..1000). Raise on paid Workers plans. */
  subrequestLimit?: number;
};

export type AppConfig = {
  sources: SourceRecord[];
  collections: CollectionRecord[];
  templates: TemplateRecord[];
  files?: FileRecord[];
  settings?: AppSettings;
};
