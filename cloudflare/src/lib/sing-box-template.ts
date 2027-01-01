/**
 * sing-box 目标产物模板与节点分组逻辑。
 *
 * 分流规则参考 sinspired/sub-store-template 1.14.x/sing-box.json：
 * DNS（fakeip/分流解析）、TUN + 混合入站、远程 rule_set、AI/流媒体/地区策略组。
 *
 * 节点处理参考同目录 sing-box.js：
 * 按节点名内嵌速度排序、同名去重、地区/AI/TikTok 分组注入与数量限制、空分组 COMPATIBLE 兜底。
 *
 * 与参考模板的差异（按需求定制）：
 * - 混合入站合并为单个 0.0.0.0:7890，默认局域网共享且无密码；
 * - TUN platform.http_proxy 指向 7890；
 * - cache_file 使用中性命名。
 */

type SingBoxOutboundLike = Record<string, unknown> & {
  type: string;
  tag: string;
};

type SelectorOutbound = {
  type: "selector" | "urltest";
  tag: string;
  outbounds: string[];
  [key: string]: unknown;
};

type TemplateOutbound = SelectorOutbound | { type: "direct"; tag: string };

type PoolItem = { tag: string; speed: number; rank: number };

const TEST_URL_CLOUDFLARE = "https://cp.cloudflare.com/generate_204";
const TEST_URL_GSTATIC = "https://www.gstatic.com/generate_204";

// 节点池与分组数量限制（与 sing-box.js 标准模式默认值一致）
const MAX_NODES = 100;
const MAX_AUTO_NODES = 100;
const MIN_REGION_NODES = 10;
const MAX_REGION_NODES = 20;
const MAX_TIKTOK_NODES = 20;
const MAX_GROUP_NODES = 60;

const RE_SPEED = /\|([\d.]+)\s*(MB|KB)\/s\|/i;
const RE_STRIP_SPEED = /\|[\d.]+\s*(?:MB|KB)\/s\|/gi;
const RE_STRIP_IDX = /\|\+\d+$/i;
const RE_STRIP_SPLIT = /\|已裂变$/i;

const RE_TIKTOK = /\bTK\b|tiktok/i;
const MAIN_REGION = { US: /(?<!-)\bUS\b/i, VN: /(?<!-)\bVN\b/i, JP: /(?<!-)\bJP\b/i, SG: /(?<!-)\bSG\b/i, TW: /(?<!-)\bTW\b/i };
const TIKTOK_MAIN: Record<string, (tag: string) => boolean> = {
  "TK-US-AUTO": (tag) => MAIN_REGION.US.test(tag) || /TK-US/i.test(tag),
  "TK-VN-AUTO": (tag) => MAIN_REGION.VN.test(tag) || /TK-VN/i.test(tag),
  "TK-JP-AUTO": (tag) => MAIN_REGION.JP.test(tag) || /TK-JP/i.test(tag),
  "TK-SG-AUTO": (tag) => MAIN_REGION.SG.test(tag) || /TK-SG/i.test(tag),
  "TK-TW-AUTO": (tag) => MAIN_REGION.TW.test(tag) || /TK-TW/i.test(tag),
};

const REGIONS: Record<string, RegExp> = {
  "HK-AUTO": /(?:^|[^A-Za-z0-9-])(?:HK|港|Hong\s?Kong)(?=$|[^A-Za-z0-9])/i,
  "TW-AUTO": /(?:^|[^A-Za-z0-9-])(?:TW|台|taiwan)(?=$|[^A-Za-z0-9])/i,
  "JP-AUTO": /(?:^|[^A-Za-z0-9-])(?:JP|日|japan)(?=$|[^A-Za-z0-9])/i,
  "SG-AUTO": /(?:^|[^A-Za-z0-9-])(?:SG|新|singapore)(?=$|[^A-Za-z0-9])/i,
  "US-AUTO": /(?:^|[^A-Za-z0-9-])(?:US|美|american)(?=$|[^A-Za-z0-9])/i,
};

// 仅这些策略组会被注入节点；其余 selector 只引用结构性出站
const GROUP_RULES: Record<string, RegExp | null> = {
  AUTO: /^(?!.*(?:CN|RU|IR)).*/i,
  MANUAL: null,
  ...REGIONS,
  "OpenAI-AUTO": /openai|chatgpt|gpt[⁺+]/i,
  "Gemini-AUTO": /\b(gemini|gm)\b/i,
  "Copilot-AUTO": /\b(copilot|CP)\b/i,
  "YouTube-AUTO": /^(?!.*(?:CN|RU|IR)).*\b(youtube|yt)\b/i,
  "Netflix-AUTO": /\b(netflix|nf)\b/i,
  "Disney-AUTO": /(?<!\w)(?:disney\+?|d\+)(?!\w)/i,
  "AI-AUTO": /^(?=.*gpt[⁺+])(?=.*\b(gemini|gm)\b)(?=.*\b(copilot|cp)\b)/i,
  "CF-AUTO": /^(?=.*gpt[⁺+])(?=.*(?:\bX\b|twitter))/i,
};

const GH_PROXY = "https://gh.dev.438250.xyz/";
const RULE_SET_URL_META_GEO = `${GH_PROXY}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/sing/geo/{tag}.srs`;
const RULE_SET_URL_GEOSITE_CN = `${GH_PROXY}https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/{tag}.srs`;
const RULE_SET_URL_SENSHINYA = `${GH_PROXY}https://raw.githubusercontent.com/senshinya/singbox_ruleset/main/rule/{tag}/{tag}.srs`;

const COMPATIBLE_TAG = "COMPATIBLE";
const RESERVED_TAGS = new Set(["DIRECT", "REJECT", COMPATIBLE_TAG]);

function parseSpeed(tag: string) {
  const match = RE_SPEED.exec(tag);
  if (!match) return 0;
  const value = Number.parseFloat(match[1]);
  return Number.isFinite(value) ? (match[2].toUpperCase() === "MB" ? value : value / 1024) : 0;
}

function baseNodeName(tag: string) {
  return tag.replace(RE_STRIP_SPEED, "").trim().replace(RE_STRIP_IDX, "").replace(RE_STRIP_SPLIT, "").trim();
}

/** 按速度排序、同名去重，构建全局优选池并做地区/TikTok 保底补充。 */
function buildNodePool(nodeOutbounds: SingBoxOutboundLike[]): PoolItem[] {
  const items: PoolItem[] = nodeOutbounds.map((node) => ({ tag: node.tag, speed: parseSpeed(node.tag), rank: 0 }));
  items.sort((a, b) => b.speed - a.speed);

  const unique: PoolItem[] = [];
  const seenBaseNames = new Set<string>();
  for (const item of items) {
    const baseName = baseNodeName(item.tag);
    if (seenBaseNames.has(baseName)) continue;
    seenBaseNames.add(baseName);
    item.rank = unique.length;
    unique.push(item);
  }

  const pool: PoolItem[] = [];
  const poolTags = new Set<string>();
  for (const item of unique) {
    if (pool.length >= MAX_NODES) break;
    pool.push(item);
    poolTags.add(item.tag);
  }

  const diversitySpecs = MIN_REGION_NODES > 0
    ? [
      ...Object.values(TIKTOK_MAIN).map((fn) => ({ match: (tag: string) => RE_TIKTOK.test(tag) && fn(tag), targetMin: Math.min(MIN_REGION_NODES, MAX_TIKTOK_NODES) })),
      ...Object.values(REGIONS).map((re) => ({ match: (tag: string) => re.test(tag), targetMin: Math.min(MIN_REGION_NODES, MAX_REGION_NODES) })),
    ]
    : [];

  const needs: Array<{ match: (tag: string) => boolean; needed: number }> = [];
  for (const spec of diversitySpecs) {
    if (spec.targetMin <= 0) continue;
    let count = 0;
    for (const item of pool) {
      if (spec.match(item.tag) && ++count >= spec.targetMin) break;
    }
    if (count < spec.targetMin) needs.push({ match: spec.match, needed: spec.targetMin - count });
  }

  let supplemented = false;
  if (needs.length) {
    for (const item of unique) {
      if (poolTags.has(item.tag)) continue;
      let hitsAny = false;
      for (const need of needs) {
        if (need.needed > 0 && need.match(item.tag)) { hitsAny = true; break; }
      }
      if (!hitsAny) continue;
      pool.push(item);
      poolTags.add(item.tag);
      supplemented = true;
      let remaining = 0;
      for (const need of needs) {
        if (need.needed > 0 && need.match(item.tag)) need.needed--;
        if (need.needed > 0) remaining++;
      }
      if (remaining === 0) break;
    }
  }

  // 保底补充后按总池优先级恢复顺序
  if (supplemented) pool.sort((a, b) => a.rank - b.rank);
  return pool;
}

function groupLimit(tag: string) {
  if (tag === "AUTO") return MAX_AUTO_NODES;
  if (tag in REGIONS) return MAX_REGION_NODES;
  if (tag in TIKTOK_MAIN) return MAX_TIKTOK_NODES;
  if (tag in GROUP_RULES && GROUP_RULES[tag] !== null) return MAX_GROUP_NODES;
  return Number.POSITIVE_INFINITY;
}

function matchTags(matcher: RegExp | ((tag: string) => boolean) | null, source: string[], limit: number) {
  if (!matcher) return Number.isFinite(limit) ? source.slice(0, limit) : source.slice();
  const matched: string[] = [];
  for (const tag of source) {
    const hit = typeof matcher === "function" ? matcher(tag) : matcher.test(tag);
    if (!hit) continue;
    matched.push(tag);
    if (matched.length >= limit) break;
  }
  return matched;
}

/** urltest 或原引用不超过 1 项的组直接替换；否则把命中节点追加到原引用之后。 */
function injectGroupTags(outbound: SelectorOutbound, tags: string[]) {
  if (!Array.isArray(outbound.outbounds)) outbound.outbounds = [];
  if (!tags.length) return;
  if (outbound.type === "urltest" || outbound.outbounds.length <= 1) {
    outbound.outbounds = tags;
    return;
  }
  const original = outbound.outbounds.filter((tag) => tag !== outbound.tag);
  outbound.outbounds = [...new Set([...original, ...tags])];
}

function selector(tag: string, outbounds: string[], extra: Record<string, unknown> = {}): SelectorOutbound {
  return { type: "selector", tag, outbounds, interrupt_exist_connections: true, ...extra };
}

function urlTest(tag: string, interval: string, url: string, initial: string[] = ["AUTO"]): SelectorOutbound {
  return { type: "urltest", tag, outbounds: initial, url, interval, tolerance: 50, idle_timeout: "30m0s" };
}

/** 模板策略组结构（每次调用返回全新对象，避免跨请求串改）。 */
function templateGroups(): TemplateOutbound[] {
  return [
    { type: "direct", tag: "DIRECT" },
    selector("GLOBAL", ["PROXY", "AI", "YouTube", "Netflix", "TikTok", "MANUAL", "DIRECT"], { default: "PROXY" }),
    selector("PROXY", ["AUTO", "AI", "Cloudflare", "MANUAL", "HK-AUTO", "JP-AUTO", "TW-AUTO", "SG-AUTO", "US-AUTO", "DIRECT"], { default: "AUTO" }),
    selector("MANUAL", ["AUTO"]),
    selector("AI", ["AI-AUTO", "OpenAI", "Claude", "Gemini", "Copilot", "Cloudflare", "MANUAL"], { default: "AI-AUTO" }),
    selector("OpenAI", ["OpenAI-AUTO", "Cloudflare", "MANUAL"], { default: "OpenAI-AUTO" }),
    selector("Claude", ["OpenAI-AUTO", "Cloudflare", "MANUAL"], { default: "OpenAI-AUTO" }),
    selector("Gemini", ["Gemini-AUTO", "Cloudflare", "MANUAL"], { default: "Gemini-AUTO" }),
    selector("Copilot", ["Copilot-AUTO", "Cloudflare", "MANUAL"], { default: "Copilot-AUTO" }),
    selector("Bing", ["Copilot", "DIRECT", "PROXY"], { default: "Copilot" }),
    selector("Google", ["PROXY", "Gemini", "YouTube", "AUTO", "HK-AUTO", "JP-AUTO", "US-AUTO", "TW-AUTO", "SG-AUTO"], { default: "YouTube" }),
    selector("YouTube", ["YouTube-AUTO", "Gemini", "AUTO", "HK-AUTO", "JP-AUTO", "US-AUTO", "TW-AUTO", "SG-AUTO"], { default: "YouTube-AUTO" }),
    selector("Twitter", ["Cloudflare", "AI", "OpenAI", "PROXY", "MANUAL", "AUTO"], { default: "Cloudflare" }),
    selector("Cloudflare", ["CF-AUTO", "AUTO", "HK-AUTO", "JP-AUTO", "US-AUTO", "TW-AUTO", "SG-AUTO", "MANUAL"], { default: "CF-AUTO" }),
    selector("TikTok", ["TK-US-AUTO", "TK-JP-AUTO", "TK-VN-AUTO", "TK-SG-AUTO", "TK-TW-AUTO", "MANUAL"], { default: "TK-US-AUTO" }),
    selector("Spotify", ["US-AUTO", "HK-AUTO", "JP-AUTO", "TW-AUTO", "SG-AUTO", "PROXY", "AUTO", "DIRECT"], { default: "US-AUTO" }),
    selector("Telegram", ["PROXY", "Cloudflare", "AUTO", "HK-AUTO", "JP-AUTO", "US-AUTO", "TW-AUTO", "SG-AUTO", "MANUAL"], { default: "AUTO" }),
    selector("Netflix", ["Netflix-AUTO", "PROXY", "Cloudflare", "AUTO", "HK-AUTO", "JP-AUTO", "US-AUTO", "TW-AUTO", "SG-AUTO", "MANUAL"], { default: "Netflix-AUTO" }),
    selector("Disney", ["Disney-AUTO", "PROXY", "Cloudflare", "AUTO", "HK-AUTO", "JP-AUTO", "US-AUTO", "TW-AUTO", "SG-AUTO", "MANUAL"], { default: "Disney-AUTO" }),
    selector("Apple", ["DIRECT", "PROXY", "Cloudflare", "AUTO", "HK-AUTO", "JP-AUTO", "US-AUTO", "TW-AUTO", "SG-AUTO", "MANUAL"], { default: "DIRECT" }),
    selector("Apple-Intl", ["PROXY", "Cloudflare", "AUTO", "HK-AUTO", "JP-AUTO", "US-AUTO", "TW-AUTO", "SG-AUTO", "MANUAL", "DIRECT"], { default: "PROXY" }),
    selector("Media-Intl", ["PROXY", "Cloudflare", "AUTO", "HK-AUTO", "JP-AUTO", "US-AUTO", "TW-AUTO", "SG-AUTO", "MANUAL", "DIRECT"], { default: "PROXY" }),
    selector("Adult", ["PROXY", "Cloudflare", "AUTO", "HK-AUTO", "JP-AUTO", "US-AUTO", "TW-AUTO", "SG-AUTO", "MANUAL", "DIRECT"], { default: "PROXY" }),
    selector("CN", ["DIRECT", "AI", "PROXY", "MANUAL", "AUTO"], { default: "DIRECT" }),
    selector("FINAL", ["PROXY", "Cloudflare", "AUTO", "HK-AUTO", "JP-AUTO", "US-AUTO", "TW-AUTO", "SG-AUTO", "MANUAL", "DIRECT"], { default: "PROXY" }),
    urlTest("AUTO", "5m7s", TEST_URL_CLOUDFLARE, ["DIRECT"]),
    urlTest("AI-AUTO", "17m13s", TEST_URL_CLOUDFLARE),
    urlTest("OpenAI-AUTO", "6m47s", TEST_URL_CLOUDFLARE),
    urlTest("Gemini-AUTO", "7m23s", "https://www.google.com/generate_204"),
    urlTest("Copilot-AUTO", "8m11s", TEST_URL_CLOUDFLARE),
    urlTest("CF-AUTO", "8m43s", TEST_URL_CLOUDFLARE),
    urlTest("YouTube-AUTO", "15m0s", TEST_URL_GSTATIC),
    urlTest("Netflix-AUTO", "15m30s", TEST_URL_GSTATIC),
    urlTest("Disney-AUTO", "16m0s", TEST_URL_GSTATIC),
    urlTest("TK-US-AUTO", "21m3s", TEST_URL_GSTATIC),
    urlTest("TK-JP-AUTO", "21m37s", TEST_URL_GSTATIC),
    urlTest("TK-VN-AUTO", "21m9s", TEST_URL_GSTATIC),
    urlTest("TK-SG-AUTO", "21m47s", TEST_URL_GSTATIC),
    urlTest("TK-TW-AUTO", "22m17s", TEST_URL_GSTATIC),
    urlTest("HK-AUTO", "10m3s", TEST_URL_GSTATIC),
    urlTest("US-AUTO", "12m4s", TEST_URL_GSTATIC),
    urlTest("TW-AUTO", "10m37s", TEST_URL_GSTATIC),
    urlTest("SG-AUTO", "11m1s", TEST_URL_GSTATIC),
    urlTest("JP-AUTO", "11m39s", TEST_URL_GSTATIC),
  ];
}

function templateInbounds() {
  return [
    // 单一混合入站：监听所有网卡实现局域网共享，不设用户名密码
    { type: "mixed", tag: "mixed-in", listen: "0.0.0.0", listen_port: 7890 },
    {
      type: "tun",
      tag: "tun-in",
      mtu: 1500,
      address: ["10.7.0.1/24", "fd00:1:2:3::1/64"],
      dns_mode: "hijack",
      dns_address: ["10.7.0.2", "fd00:1:2:3::2"],
      auto_route: true,
      strict_route: true,
      route_exclude_address: ["192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12", "169.254.0.0/16", "fc00::/7", "fe80::/10"],
      route_exclude_address_set: "geoip/cn",
      stack: "mixed",
      platform: {
        http_proxy: {
          enabled: true,
          server: "127.0.0.1",
          server_port: 7890,
          bypass_domain: ["*.local", "*.lan", "*.localdomain", "localhost", "127.0.0.1", "*.apple.com", "captive.apple.com", "*.icloud.com"],
          match_domain: ["google.com", "itunes.apple.com"],
        },
      },
    },
  ];
}

function templateDns() {
  return {
    servers: [
      { type: "local", tag: "local-dns", prefer_go: true, neighbor_domain: [".", ".lan", ".local", ".localdomain", ".localhost"] },
      {
        type: "h3",
        tag: "cf-dns",
        detour: "PROXY",
        server: "1.1.1.1",
        tls: { enabled: true, server_name: "cloudflare-dns.com" },
        path: "/dns-query",
      },
      {
        type: "https",
        tag: "google-dns",
        detour: "PROXY",
        server: "8.8.8.8",
        tls: { enabled: true, server_name: "dns.google" },
        path: "/dns-query",
      },
      {
        type: "h3",
        tag: "ali-dns",
        server: "223.5.5.5",
        tls: { enabled: true, server_name: "dns.alidns.com" },
        path: "/dns-query",
      },
      { type: "fakeip", tag: "fakeip", inet4_range: "198.18.0.0/15", inet6_range: "fc00::/18" },
    ],
    rules: [
      { rule_set: "geosite/private", server: "local-dns", disable_cache: true },
      { rule_set: ["geosite/category-ads-all", "anti_ad"], action: "reject" },
      { clash_mode: "Direct", server: "ali-dns" },
      { clash_mode: "Global", server: "fakeip" },
      {
        rule_set: [
          "AliPay",
          "geosite/apple-cn",
          "geosite/apple",
          "geosite/bing",
          "BiliBiliIntl",
          "BiliBili",
          "iQIYIIntl",
          "geosite/youku@!cn",
          "geosite/tencent@!cn",
          "geosite-cn",
        ],
        server: "ali-dns",
        timeout: "3s",
      },
      {
        inbound: ["tun-in", "mixed-in"],
        query_type: ["A", "AAAA"],
        server: "fakeip",
      },
      {
        rule_set: [
          "geosite/openai",
          "geosite/anthropic",
          "geosite/twitter",
          "geosite/cloudflare",
          "Telegram",
          "Copilot",
          "Spotify",
        ],
        server: "cf-dns",
        timeout: "5s",
      },
      {
        rule_set: [
          "geosite/apple-intelligence",
          "geosite/apple-tvplus",
          "geosite/google-gemini",
          "geosite/youtube",
          "TikTok",
          "geosite/google",
          "Netflix",
          "geosite/disney",
          "geosite/github",
          "geosite/category-ai-!cn",
          "geosite/category-porn",
          "Proxy",
        ],
        server: "google-dns",
        timeout: "5s",
      },
    ],
    final: "ali-dns",
    strategy: "prefer_ipv4",
    timeout: "5s",
    cache_capacity: 1024,
    optimistic: { enabled: true, timeout: "10m0s" },
  };
}

function templateRouteRules() {
  return [
    {
      type: "logical",
      mode: "or",
      rules: [
        {
          process_name: [
            "WinStore.App",
            "Weixin.exe",
            "WeChat.exe",
            "WeChatApp.exe",
            "WeChatAppEx.exe",
            "QQ.exe",
            "DingTalk.exe",
            "WXWork.exe",
            "WeMeet.exe",
            "AliWangWang.exe",
            "QuarkCloudDrive.exe",
            "quark_cloud_drive",
            "quark_cloud_drive.exe",
            "Thunder.exe",
            "qBittorrent.exe",
            "uTorrent.exe",
            "BitTorrent.exe",
            "aria2c.exe",
            "BaiduNetdisk.exe",
            "BaiduNetdiskHost.exe",
            "QQLive.exe",
            "QQLiveService.exe",
            "QyClient.exe",
            "QyPlayer.exe",
            "QyFragment.exe",
            "Youku.exe",
            "BiliBili.exe",
            "哔哩哔哩.exe",
            "cloudmusic.exe",
            "QQMusic.exe",
            "Weather",
            "VidHub",
          ],
        },
        {
          process_path_regex: [
            "(?i)(^|[/\\\\])(Weixin|WeChat|WeChatApp|WeChatAppEx|QQ|DingTalk|WXWork|WeMeet|AliWangWang|QuarkCloudDrive|quark_cloud_drive|Thunder|qBittorrent|uTorrent|BitTorrent|aria2c|BaiduNetdisk|BaiduNetdiskHost|QQLive|QQLiveService|QyClient|QyPlayer|QyFragment|Youku|BiliBili|cloudmusic|QQMusic)(\\.exe)?$",
            "(?i).*/(WeChat|Weixin|QQ|DingTalk|WXWork|Quark|QuarkCloudDrive|QQLive|iQIYI|Youku|BiliBili|哔哩哔哩|VidHub|Weather)\\.app/Contents/.*$",
          ],
        },
        {
          package_name: [
            "com.tencent.mm",
            "com.tencent.mobileqq",
            "com.eg.android.AlipayGphone",
            "com.taobao.taobao",
            "com.jingdong.app.mall",
            "com.sankuai.meituan",
            "com.sankuai.meituan.takeoutnew",
            "com.xunlei.downloadprovider",
            "com.baidu.netdisk",
            "com.quark.browser",
          ],
        },
        {
          package_name_regex: "(?i)^(com\\.tencent\\.mm|com\\.tencent\\.mobileqq|com\\.eg\\.android\\.AlipayGphone|com\\.taobao\\.taobao|com\\.jingdong\\.app\\.mall|com\\.sankuai\\.meituan|com\\.sankuai\\.meituan\\.takeoutnew|com\\.xunlei\\.downloadprovider|com\\.baidu\\.netdisk|com\\.quark\\.browser|com\\.tencent\\.qqlive|com\\.qiyi\\.video|com\\.youku\\.phone|tv\\.danmaku\\.bili|com\\.netease\\.cloudmusic|com\\.tencent\\.qqmusic|com\\.alibaba\\.android\\.rimet|com\\.tencent\\.wework)$",
        },
      ],
      outbound: "DIRECT",
    },
    {
      type: "logical",
      mode: "or",
      rules: [
        { process_name: ["ChatGPT.exe", "ChatGPT"] },
        { process_path_regex: ["(?i)(^|[/\\\\])ChatGPT\\.exe$", "(?i).*/ChatGPT\\.app/Contents/.*$"] },
        { package_name_regex: "(?i)^com\\.openai\\.chatgpt$" },
      ],
      outbound: "OpenAI",
    },
    {
      type: "logical",
      mode: "or",
      rules: [
        { process_name: ["Claude.exe", "Claude"] },
        { process_path_regex: ["(?i)(^|[/\\\\])Claude\\.exe$", "(?i).*/Claude\\.app/Contents/.*$"] },
        { package_name_regex: "(?i)^com\\.anthropic\\.claude$" },
      ],
      outbound: "Claude",
    },
    {
      type: "logical",
      mode: "or",
      rules: [
        { process_name: ["Gemini.exe", "Gemini"] },
        { process_path_regex: ["(?i)(^|[/\\\\])Gemini\\.exe$", "(?i).*/Gemini\\.app/Contents/.*$"] },
        { package_name_regex: "(?i)^com\\.google\\.android\\.apps\\.bard$" },
      ],
      outbound: "Gemini",
    },
    {
      type: "logical",
      mode: "or",
      rules: [
        { process_name: ["copilotapp.exe", "copilotapphost.exe", "copilotapp_proxy.exe", "Copilot.exe"] },
        { process_path_regex: ["(?i)(^|[/\\\\])(copilotapp|copilotapphost|copilotapp_proxy|Copilot)\\.exe$", "(?i).*/(Copilot|Microsoft Copilot)\\.app/Contents/.*$"] },
        { package_name_regex: "(?i)^com\\.microsoft\\.office\\.officehubrow$" },
      ],
      outbound: "Copilot",
    },
    {
      type: "logical",
      mode: "or",
      rules: [
        { process_name: ["Poe.exe", "Poe", "Perplexity.exe", "Perplexity", "Notion.exe", "Notion"] },
        { process_path_regex: ["(?i)(^|[/\\\\])(Poe|Perplexity|Notion)\\.exe$", "(?i).*/(Poe|Perplexity|Notion)\\.app/Contents/.*$"] },
        { package_name_regex: "(?i)^(com\\.poe\\.android|ai\\.perplexity\\.app\\.android|notion\\.id)$" },
      ],
      outbound: "AI",
    },
    {
      type: "logical",
      mode: "or",
      rules: [
        { process_name: ["Telegram.exe", "Telegram"] },
        { process_path_regex: ["(?i)(^|[/\\\\])Telegram\\.exe$", "(?i).*/Telegram\\.app/Contents/.*$"] },
        { package_name_regex: "(?i)^(org\\.telegram\\.messenger|org\\.thunderdog\\.challegram)$" },
      ],
      outbound: "Telegram",
    },
    {
      type: "logical",
      mode: "or",
      rules: [
        { process_name: ["WhatsApp.exe", "WhatsApp", "GitHubDesktop.exe", "GitHub Desktop", "gh.exe", "gh"] },
        {
          process_path_regex: [
            "(?i)(^|[/\\\\])WhatsApp(\\.Root)?\\.exe$",
            "(?i).*/WhatsApp\\.app/Contents/.*$",
            "(?i)(^|[/\\\\])(GitHubDesktop|gh)\\.exe$",
            "(?i).*/GitHub Desktop\\.app/Contents/.*$",
            "(?i).*[\\\\/]GitHub Desktop Installer[\\\\/]desktop\\.exe$",
          ],
        },
        {
          package_name_regex: [
            "(?i)^(com\\.whatsapp|com\\.whatsapp\\.w4b)$",
            "(?i)^(com\\.facebook\\.katana|com\\.facebook\\.orca|com\\.instagram\\.android|com\\.instagram\\.barcelona|com\\.linkedin\\.android|com\\.discord)$",
            "(?i)^com\\.github\\.android$",
          ],
        },
      ],
      outbound: "PROXY",
    },
    { package_name_regex: "(?i)^com\\.twitter\\.android$", outbound: "Twitter" },
    { package_name_regex: "(?i)^com\\.zhiliaoapp\\.musically$", outbound: "TikTok" },
    {
      inbound: ["tun-in", "mixed-in"],
      action: "sniff",
      sniffer: ["http", "tls", "quic", "dns"],
      timeout: "300ms",
    },
    { protocol: "dns", action: "hijack-dns" },
    { port: 53, action: "hijack-dns" },
    { ip_is_private: true, outbound: "DIRECT" },
    { rule_set: ["geosite/category-ads-all", "anti_ad"], action: "reject" },
    { clash_mode: "Global", outbound: "GLOBAL" },
    { clash_mode: "Direct", outbound: "DIRECT" },
    { protocol: "stun", outbound: "DIRECT" },
    { rule_set: "geosite/private", outbound: "DIRECT" },
    { rule_set: ["geosite/apple-intelligence", "geosite/apple-tvplus"], outbound: "Apple-Intl" },
    { rule_set: ["BiliBiliIntl", "geosite/youku@!cn", "geosite/tencent@!cn", "iQIYIIntl"], outbound: "Media-Intl" },
    {
      type: "logical",
      mode: "or",
      rules: [
        { domain_suffix: ["ghproxy.net", "ghproxy.com", "ghfast.top", "yfamilys.com"] },
        { rule_set: ["geosite/apple-cn", "AliPay", "BiliBili"] },
      ],
      outbound: "CN",
    },
    { rule_set: "geosite/apple", outbound: "Apple" },
    { rule_set: "geosite/anthropic", outbound: "Claude" },
    { rule_set: "geosite/openai", outbound: "OpenAI" },
    { rule_set: "geosite/google-gemini", outbound: "Gemini" },
    { rule_set: "Copilot", outbound: "Copilot" },
    { rule_set: "geosite/bing", outbound: "Bing" },
    { rule_set: "geosite/twitter", outbound: "Twitter" },
    { rule_set: "geosite/category-ai-!cn", outbound: "AI" },
    { rule_set: "Telegram", outbound: "Telegram" },
    { rule_set: "Spotify", outbound: "Spotify" },
    { rule_set: "Netflix", outbound: "Netflix" },
    { rule_set: "TikTok", outbound: "TikTok" },
    { rule_set: "geosite/youtube", outbound: "YouTube" },
    { rule_set: "geosite/google", outbound: "Google" },
    { rule_set: "geosite/disney", outbound: "Disney" },
    { rule_set: "geosite/cloudflare", outbound: "Cloudflare" },
    { rule_set: "geosite/github", outbound: "PROXY" },
    { rule_set: "geosite/category-porn", outbound: "Adult" },
    { rule_set: "geosite-cn", outbound: "CN" },
    { action: "resolve" },
    { rule_set: "geoip/twitter", outbound: "Twitter" },
    { rule_set: ["geoip/telegram", "Telegram"], outbound: "Telegram" },
    { rule_set: "geoip/google", outbound: "Google" },
    { rule_set: "geoip/cloudflare", outbound: "Cloudflare" },
    { rule_set: "Proxy", outbound: "PROXY" },
    { rule_set: "geoip/cn", outbound: "CN" },
  ];
}

function templateRuleSets() {
  return [
    {
      type: "remote",
      tag: "geosite-cn",
      url: RULE_SET_URL_GEOSITE_CN,
      initial_path: "rules/{tag}.srs",
      http_client: "client_direct",
      update_interval: "24h0m0s",
    },
    {
      type: "remote",
      tag: ["geoip/google", "geoip/twitter", "geoip/telegram", "geoip/cloudflare", "geoip/cn"],
      url: RULE_SET_URL_META_GEO,
      initial_path: "rules/{tag}.srs",
      http_client: "client_direct",
      update_interval: "24h0m0s",
    },
    {
      type: "remote",
      tag: [
        "geosite/private",
        "geosite/anthropic",
        "geosite/openai",
        "geosite/google-gemini",
        "geosite/category-ai-!cn",
        "geosite/bing",
        "geosite/apple-cn",
        "geosite/apple-intelligence",
        "geosite/apple-tvplus",
        "geosite/apple",
        "geosite/github",
        "geosite/youtube",
        "geosite/google",
        "geosite/twitter",
        "geosite/cloudflare",
        "geosite/disney",
        "geosite/category-porn",
        "geosite/category-ads-all",
        "geosite/youku@!cn",
        "geosite/tencent@!cn",
      ],
      url: RULE_SET_URL_META_GEO,
      initial_path: "rules/{tag}.srs",
      http_client: "client_direct",
      update_interval: "24h0m0s",
    },
    {
      type: "remote",
      tag: ["AliPay", "BiliBili", "Copilot", "Telegram", "Spotify", "TikTok", "Netflix", "Proxy", "BiliBiliIntl", "iQIYIIntl"],
      url: RULE_SET_URL_SENSHINYA,
      initial_path: "rules/{tag}.srs",
      http_client: "client_direct",
      update_interval: "24h0m0s",
    },
    {
      type: "remote",
      tag: "anti_ad",
      url: `${GH_PROXY}https://raw.githubusercontent.com/privacy-protection-tools/anti-ad.github.io/master/docs/anti-ad-sing-box.srs`,
      initial_path: "rules/anti_ad.srs",
      http_client: "client_direct",
      update_interval: "24h0m0s",
    },
  ];
}

function templateHttpClients() {
  return [
    {
      tag: "client_direct",
      engine: "go",
      version: 2,
      detour: "CN",
      connect_timeout: "15s",
      domain_resolver: "ali-dns",
      stream_receive_window: "1 MB",
      connection_receive_window: "1 MB",
      max_concurrent_streams: 4,
    },
    {
      tag: "client_proxy",
      engine: "go",
      version: 2,
      detour: "PROXY",
      connect_timeout: "10s",
      domain_resolver: "google-dns",
      stream_receive_window: "1 MB",
      connection_receive_window: "1 MB",
      max_concurrent_streams: 4,
    },
  ];
}

/**
 * 组装完整 sing-box 配置：模板分流结构 + 节点池注入。
 * 入参为已渲染的节点出站列表，返回完整配置对象。
 */
export function buildSingBoxConfig(nodeOutbounds: SingBoxOutboundLike[]) {
  const pool = buildNodePool(nodeOutbounds);
  const poolTags = pool.map((item) => item.tag);
  const safeTags = new Set(poolTags);

  const groups = templateGroups();
  const structuralTags = new Set(groups.map((group) => group.tag));

  const tikTokPoolTags = poolTags.filter((tag) => RE_TIKTOK.test(tag));
  for (const group of groups) {
    if (group.type !== "selector" && group.type !== "urltest") continue;
    let tagsToInject: string[] = [];
    if (group.tag in TIKTOK_MAIN) {
      tagsToInject = matchTags(TIKTOK_MAIN[group.tag], tikTokPoolTags, MAX_TIKTOK_NODES);
    } else if (group.tag in GROUP_RULES) {
      tagsToInject = matchTags(GROUP_RULES[group.tag], poolTags, groupLimit(group.tag));
    }
    if (!tagsToInject.length) continue;
    injectGroupTags(group, tagsToInject);
  }

  // 空分组兜底：剔除未入选/失效引用，仅剩自身引用时指向 COMPATIBLE
  let hasCompatible = groups.some((group) => group.tag === COMPATIBLE_TAG);
  for (const group of groups) {
    if (group.type !== "selector" && group.type !== "urltest") continue;
    group.outbounds = (Array.isArray(group.outbounds) ? group.outbounds : []).filter((tag) =>
      safeTags.has(tag) || structuralTags.has(tag) || RESERVED_TAGS.has(tag),
    );
    if (!group.outbounds.length || (group.outbounds.length === 1 && group.outbounds[0] === group.tag)) {
      group.outbounds = [COMPATIBLE_TAG];
      if (!hasCompatible) hasCompatible = true;
    }
    if (group.type === "selector" && group.default && !group.outbounds.includes(String(group.default))) {
      delete group.default;
    }
  }

  // 仅保留进入优选池的节点，且同一标签只输出一次
  const seenNodeTags = new Set(structuralTags);
  const keptNodes = nodeOutbounds.filter((node) => {
    if (!safeTags.has(node.tag) || seenNodeTags.has(node.tag)) return false;
    seenNodeTags.add(node.tag);
    return true;
  });

  const outbounds: Array<Record<string, unknown>> = [...groups, ...keptNodes];
  if (hasCompatible && !outbounds.some((outbound) => outbound.tag === COMPATIBLE_TAG)) {
    outbounds.push({ type: "direct", tag: COMPATIBLE_TAG });
  }

  return {
    $schema: "https://sing-box.sagernet.org/schema.json",
    log: { level: "error", timestamp: true },
    dns: templateDns(),
    ntp: { enabled: true, interval: "30m0s", server: "ntp.aliyun.com", server_port: 123, detour: "CN" },
    http_clients: templateHttpClients(),
    endpoints: [],
    inbounds: templateInbounds(),
    outbounds,
    route: {
      rules: templateRouteRules(),
      rule_set: templateRuleSets(),
      final: "FINAL",
      auto_detect_interface: true,
      default_domain_resolver: "ali-dns",
      default_http_client: "client_proxy",
    },
    services: [
      {
        type: "api",
        listen: "0.0.0.0",
        listen_port: 60020,
        detour: "CN",
        access_control_allow_private_network: true,
        dashboard: {
          enabled: true,
          download_url: `${GH_PROXY}https://github.com/SagerNet/sing-box-dashboard/archive/gh-pages.zip`,
          http_client: "client_direct",
          update_interval: "168h0m0s",
        },
      },
    ],
    experimental: {
      cache_file: {
        enabled: true,
        path: "cache_sub_store.db",
        cache_id: "cache_sub_store",
        store_fakeip: true,
        store_dns: true,
      },
    },
  };
}
