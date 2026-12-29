#!/usr/bin/env node
/**
 * 公网生产验收脚本（零硬编码凭据）。
 *
 * 必填环境变量：
 *   VERIFY_ADMIN_EMAIL     生产管理员邮箱
 *   VERIFY_ADMIN_PASSWORD  生产管理员密码
 *
 * 可选环境变量：
 *   VERIFY_BASE_URL        默认 https://geo.luteos.com
 *
 * 用法：
 *   VERIFY_ADMIN_EMAIL=... VERIFY_ADMIN_PASSWORD=... node scripts/verify-prod-geo.mjs
 */
import tls from "node:tls";
import zlib from "node:zlib";

const BASE_URL = (process.env.VERIFY_BASE_URL || "https://geo.luteos.com").replace(
  /\/+$/,
  "",
);
const ADMIN_EMAIL = process.env.VERIFY_ADMIN_EMAIL || "";
const ADMIN_PASSWORD = process.env.VERIFY_ADMIN_PASSWORD || "";

const EXPECTED_SCHEMA_HEAD = "202612290077";
const EXPECTED_TOPIC_COUNT = 232;
const EXPECTED_VOC_CANONICAL_RECORDS = 423;
const EXPECTED_VOC_FORBIDDEN_CONCLUSIONS = 12;
const EXPECTED_VIRAL_VIDEOS = 288;
const EXPECTED_BRIEFS_MIN = 4;
const EXPECTED_DRAFTS_MIN = 3;
const EXPECTED_TOTAL_COLLECTORS = 90;
const EXPECTED_OFFLINE_COLLECTORS = 4;

const EXPECTED_XLSX_COLUMNS = [
  "Hashtag",
  "标签含义",
  "话题量",
  "近期热度趋势",
  "适用国家",
  "社媒平台",
  "话题量统计口径",
  "标签类型",
  "适用品类",
  "目标人群",
  "品牌/品类相关性",
  "使用优先级",
  "适用营销渠道",
  "数据更新时间",
  "负责人",
];

const EXPECTED_XLSX_COLUMNS_19 = [
  ...EXPECTED_XLSX_COLUMNS,
  "所属品线",
  "功能/场景细分",
  "英语翻译参考",
  "来源SEO关键词",
];

const EXPECTED_PRODUCT_LINES = [
  "吸奶器(P0)",
  "喂养(P0)",
  "婴幼儿(P0)",
  "服纺(P1)",
  "家纺与出行(P1)",
];

const EXPECTED_SUB_CATEGORIES = [
  "吸奶器",
  "乳房按摩仪",
  "奶瓶清洗机",
  "奶瓶消毒机",
  "暖奶器",
  "婴儿监视器",
  "白噪音机",
  "吸鼻器",
  "哺乳内衣",
  "吸奶器内衣",
  "托腹带",
  "瑜伽球",
  "婴儿背带",
  "孕妇枕",
  "婴儿推车",
];
const EXPECTED_PRODUCT_LINE_MATRIX_CELLS = 35;

const SEO_PARSE_SAMPLE_TSV = [
  "国家\t品线\t细分品类\t功能/场景细分\t核心SEO词\t英语翻译参考",
  "DE\t服纺(P1)\t服纺-托腹带\t孕期托腹\tpregnancy belly band\tSchwangerschaftsgürtel",
  "UK\t服纺(P1)\t服纺-哺乳内衣\t无痕哺乳\tseamless nursing bra\tnursing bra",
  "DE\t喂养(P0)\t喂养-奶瓶消毒机\t蒸汽消毒\tbaby bottle sterilizer\tFlaschensterilisator",
  "UK\t吸奶器(P0)\t吸奶器-乳房按摩\t疏通按摩\tlactation massager\tlactation massager",
  "FR\t婴幼儿(P0)\t婴幼儿-吸鼻器\t电动吸鼻\tbaby nasal aspirator\tmouche bébé",
].join("\n");

// topic_radar_excel.py 的 EXCEL_DROPDOWN_ENUMS 与实导文件核验：
// 7 条标准 DataValidation 下拉规则（覆盖 D/E/F/G/H/K/L 列）。
const EXPECTED_DATA_VALIDATION_COLUMNS = ["D", "E", "F", "G", "H", "K", "L"];
const EXPECTED_DATA_VALIDATION_COUNT = EXPECTED_DATA_VALIDATION_COLUMNS.length;

const EXPECTED_ROUTE_H1 = {
  "/overview": "词库统计总览",
  "/topic-radar": "Hashtag 词库",
  "/virals": "热门视频拍法参考",
  "/voc": "用户痛点原声",
  "/briefs": "选题单",
  "/drafts": "脚本草稿",
  "/profiles": "品线词根档案",
  "/watchlist": "定时更新管理",
  "/sources": "数据连接与今日额度",
};
const BANNED_OLD_UI_COPY = [
  "G7 定量情绪占比锁定为未测",
  "G7 BLOCKED",
  "G7",
  "离线夹具",
  "冻结快照",
  "abi_migtest",
  "snapshot_only",
  "source_status",
  "7 要素",
  "7要素",
  "FC-01",
  "多身份草稿",
  "多身份",
  "双身份",
  "话题雷达",
  "驾驶舱",
  "数据大盘",
  "实时监控",
  "实网",
  "离线",
  "trend_content_briefs",
  "trend_identity_drafts",
  "topic_radar_items",
  "canonical_records",
  "forbidden_conclusions",
  "metric_rows",
  "normalized_key",
  "last_collected_at",
  "runtime_gate",
  "provider=offline",
  "COLLECTION_NETWORK_MODE",
  "GET /api/",
  "POST /api/",
];
const VOC_TEMPLATE_BANNED_PHRASES = [
  "用户自述孕期腰腹重力承载压力",
  "核心物理诉求聚焦于",
  "具备第一人称完整佩戴体验",
];
const VOC_SUMMARY_BANNED_JARGON = /离线夹具|G7 BLOCKED|7 要素/;
const OVERVIEW_DISPLAY_BANNED_JARGON =
  /离线夹具|G7 BLOCKED|7 要素|trend_content_briefs|trend_identity_drafts/;
// 使用 useSearchParams + Suspense 的客户端页在 SSR 阶段可能只输出 loading fallback。
const SSR_H1_OPTIONAL_ROUTES = new Set(["/topic-radar", "/briefs", "/drafts"]);

const PROTECTED_ROUTES = [
  "/overview",
  "/topic-radar",
  "/virals",
  "/voc",
  "/briefs",
  "/drafts",
  "/profiles",
  "/watchlist",
  "/sources",
  "/topic-radar?view=analytics",
  "/topic-radar?view=candidates",
];

const results = [];
let observedSchemaHead = "";
let observedNetworkMode = "";

const _nativeFetch = globalThis.fetch.bind(globalThis);
async function safeFetch(url, options = {}) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await _nativeFetch(url, {
        ...options,
        signal: options.signal || AbortSignal.timeout(45000),
      });
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}
globalThis.fetch = safeFetch;

function record(name, pass, detail = "") {
  results.push({ name, pass, detail });
  const icon = pass ? "PASS" : "FAIL";
  process.stdout.write(`[${icon}] ${name}${detail ? ` — ${detail}` : ""}\n`);
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function check(name, fn) {
  try {
    const detail = await fn();
    record(name, true, detail ?? "");
    return true;
  } catch (error) {
    record(name, false, error instanceof Error ? error.message : String(error));
    return false;
  }
}

function parseSetCookie(headers) {
  if (typeof headers.getSetCookie === "function") {
    return headers.getSetCookie();
  }
  const raw = headers.get("set-cookie");
  return raw ? [raw] : [];
}

function findCookie(setCookies, name) {
  const prefix = `${name}=`;
  return setCookies.find((line) => line.trim().startsWith(prefix)) || null;
}

function extractCookiePair(setCookies, name) {
  const line = findCookie(setCookies, name);
  if (!line) {
    return null;
  }
  return line.split(";")[0].trim();
}

function tlsConnect(host, port) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      { host, port, servername: host, timeout: 15000 },
      () => {
        const cert = socket.getPeerCertificate();
        const info = {
          authorized: socket.authorized,
          authorizationError: socket.authorizationError
            ? String(socket.authorizationError)
            : null,
          subjectCN: cert?.subject?.CN || "",
          issuer: cert?.issuer?.O || cert?.issuer?.CN || "",
          validTo: cert?.valid_to || "",
        };
        socket.end();
        resolve(info);
      },
    );
    socket.on("timeout", () => {
      socket.destroy(new Error("TLS handshake timeout"));
    });
    socket.on("error", reject);
  });
}

function certificateMatchesHost(cn, host) {
  if (!cn) return false;
  if (cn === host) return true;
  if (cn.startsWith("*.")) {
    const suffix = cn.slice(2);
    return host.endsWith(`.${suffix}`) && host.split(".").length === suffix.split(".").length + 1;
  }
  return false;
}

function decodeXmlEntities(text) {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function stripScriptsAndCollapsedDetails(html) {
  let result = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  result = result.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
  let searchFrom = 0;
  while (searchFrom < result.length) {
    const openIdx = result.toLowerCase().indexOf("<details", searchFrom);
    if (openIdx === -1) break;
    const tagRe = /<\/?details\b[^>]*>/gi;
    tagRe.lastIndex = openIdx;
    let depth = 0;
    let endIdx = -1;
    let match;
    while ((match = tagRe.exec(result)) !== null) {
      if (match[0].startsWith("</")) {
        depth -= 1;
        if (depth === 0) {
          endIdx = match.index + match[0].length;
          break;
        }
      } else {
        depth += 1;
      }
    }
    if (endIdx === -1) break;
    result = result.slice(0, openIdx) + result.slice(endIdx);
    searchFrom = openIdx;
  }
  return result;
}

function extractH1Text(html) {
  const match = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  if (!match) return null;
  return match[1]
    .replace(/<[^>]*>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function extractVisibleText(html) {
  return decodeXmlEntities(
    html
      .replace(/<[^>]*>/g, " ")
      .replace(/<!--[\s\S]*?-->/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function collectOverviewDisplayStrings(payload) {
  const strings = [];
  const add = (value) => {
    if (typeof value === "string" && value.trim().length > 0) strings.push(value);
  };
  const addFields = (obj, fields) => {
    if (!obj || typeof obj !== "object") return;
    for (const field of fields) add(obj[field]);
  };
  const queue = payload?.decision_queue;
  if (queue && typeof queue === "object") {
    for (const item of Array.isArray(queue.high_heat_unbriefed_hashtags)
      ? queue.high_heat_unbriefed_hashtags
      : []) {
      addFields(item, [
        "keyword",
        "hashtag_display",
        "meaning_zh",
        "usage_priority",
        "heat_trend",
        "country_code",
        "platform",
      ]);
    }
    for (const item of Array.isArray(queue.pending_briefs) ? queue.pending_briefs : []) {
      addFields(item, ["title", "status", "country_code", "locale"]);
    }
    for (const item of Array.isArray(queue.pending_drafts) ? queue.pending_drafts : []) {
      addFields(item, [
        "title",
        "brief_title",
        "status",
        "country_code",
        "locale",
        "checklist_progress",
      ]);
    }
    for (const item of Array.isArray(queue.stale_watched_items)
      ? queue.stale_watched_items
      : []) {
      addFields(item, [
        "keyword",
        "hashtag_display",
        "country_code",
        "platform",
        "freshness_status",
      ]);
    }
  }
  for (const item of Array.isArray(payload?.voc_highlights) ? payload.voc_highlights : []) {
    addFields(item, [
      "pain_mechanism_criterion",
      "reusable_hook_3s",
      "quote",
      "text",
      "title",
      "platform",
      "source",
    ]);
  }
  for (const item of Array.isArray(payload?.viral_low_saturation_mechanisms)
    ? payload.viral_low_saturation_mechanisms
    : []) {
    addFields(item, [
      "name",
      "definition",
      "summary",
      "status_label",
      "difficulty_label",
      "recommendation_label",
    ]);
  }
  for (const item of Array.isArray(payload?.profile_coverage) ? payload.profile_coverage : []) {
    addFields(item, [
      "name",
      "product_name",
      "country_code",
      "locale",
      "sub_category",
      "coverage_status",
    ]);
  }
  return strings;
}

function tryExtractZipEntry(buf, targetSuffix) {
  let eocd = -1;
  const minOffset = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert(eocd >= 0, "ZIP EOCD not found");
  const entryCount = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  let cursor = cdOffset;
  for (let i = 0; i < entryCount; i += 1) {
    assert(buf.readUInt32LE(cursor) === 0x02014b50, "invalid ZIP central directory");
    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.toString("utf8", cursor + 46, cursor + 46 + nameLen);
    if (name.endsWith(targetSuffix)) {
      const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const data = buf.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) return { name, data };
      if (method === 8) return { name, data: zlib.inflateRawSync(data) };
      throw new Error(`unsupported ZIP compression method: ${method}`);
    }
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

function extractZipEntry(buf, targetSuffix) {
  const entry = tryExtractZipEntry(buf, targetSuffix);
  if (!entry) {
    throw new Error(`ZIP entry not found: ${targetSuffix}`);
  }
  return entry;
}

function parseSharedStrings(buf) {
  const entry = tryExtractZipEntry(buf, "xl/sharedStrings.xml");
  if (!entry) return [];
  const xml = entry.data.toString("utf8");
  const strings = [];
  for (const siMatch of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    const inner = siMatch[1];
    const parts = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) =>
      decodeXmlEntities(m[1]),
    );
    strings.push(parts.join(""));
  }
  return strings;
}

function resolveXlsxCellValue(attrs, body, sharedStrings) {
  const typeMatch = attrs.match(/\bt="([^"]+)"/);
  const cellType = typeMatch ? typeMatch[1] : "";
  if (cellType === "s") {
    const valMatch = body.match(/<v\b[^>]*>(\d+)<\/v>/);
    if (!valMatch) return "";
    const idx = Number(valMatch[1]);
    return sharedStrings[idx] ?? "";
  }
  if (cellType === "inlineStr") {
    const parts = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) =>
      decodeXmlEntities(m[1]),
    );
    return parts.join("");
  }
  const valMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
  if (valMatch) return decodeXmlEntities(valMatch[1]);
  const textParts = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) =>
    decodeXmlEntities(m[1]),
  );
  return textParts.join("");
}

const OFFLINE_CARTESIAN_PSEUDO_WORD_RE =
  /heavypram|rutschtbeim|réchauffagetroplent|MilchstauundSchmerzen|kaltesFläschchennachts|esterilizartodoslosdías|ansiadurantelananna|WhiteNoiseMachineNewParents|Przyszłemamy|kręgosłup/i;

function assertXlsxCompactHashtags(buf) {
  const sharedStrings = parseSharedStrings(buf);
  const sheet = extractZipEntry(buf, "xl/worksheets/sheet1.xml").data.toString("utf8");
  const cellRe = /<c\b([^>]*\br="A(\d+)"[^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let inspectedRows = 0;
  const offenders = [];
  for (const match of sheet.matchAll(cellRe)) {
    const attrs = match[1];
    const rowNum = Number(match[2]);
    if (rowNum <= 1) continue;
    const body = match[3] || "";
    const value = resolveXlsxCellValue(attrs, body, sharedStrings);
    inspectedRows += 1;
    if (!value.startsWith("#") || value.length <= 1 || /\s/.test(value)) {
      offenders.push(`A${rowNum}=${JSON.stringify(value)}`);
    }
  }
  assert(
    inspectedRows >= 1,
    "exported xlsx Column A contains 0 data rows",
  );
  assert(
    offenders.length === 0,
    `exported xlsx Column A has non-compact or invalid hashtags: ${offenders.slice(0, 5).join("; ")}`,
  );
  return { inspectedRows };
}

const TELEMETRY_BENIGN_SCHEMA_KEYS = new Set(["channel_key", "color_token"]);
const TELEMETRY_ALLOWED_CHANNEL_KEYS = new Set([
  "tikhub_instagram",
  "tikhub_tiktok",
  "tikhub_youtube",
  "monid_ig_calibrate",
  "exa_community",
]);
const TELEMETRY_FORBIDDEN_KEY_RE =
  /(?:api[_-]?key|apikey|secret|token|password|passwd|credential|authorization|bearer|private[_-]?key|access_key|secret_key|cookie|^key$)/i;
const TELEMETRY_RAW_SECRET_VALUE_PATTERNS = [
  /\bsk-[A-Za-z0-9_\-]{8,}/,
  /\bexa_[A-Za-z0-9_\-]{8,}/i,
  /\bapify_api_[A-Za-z0-9]{12,}/,
  /\bBearer\s+(?!\[redacted\])[A-Za-z0-9._\-~+/]{8,}/i,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  /-----BEGIN\s+[A-Z ]*PRIVATE KEY-----/,
  /(?:api[_-]?key|x-api-key|token|secret|password|authorization)\s*[:=]\s*(?!\[redacted\])\S{6,}/i,
];

function verifyTelemetryZeroSecrets(payload) {
  const offenders = [];
  const visit = (node, path) => {
    if (typeof node === "string") {
      for (const pattern of TELEMETRY_RAW_SECRET_VALUE_PATTERNS) {
        if (pattern.test(node)) {
          offenders.push(`${path}: raw secret-like string matched ${pattern}`);
          break;
        }
      }
      return;
    }
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach((item, idx) => visit(item, `${path}[${idx}]`));
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (TELEMETRY_BENIGN_SCHEMA_KEYS.has(key)) {
        if (key === "color_token") {
          if (typeof value !== "string" || !/^--cat-[1-6]$/.test(value)) {
            offenders.push(`${path}.${key}: unexpected color_token value`);
          }
          continue;
        } else if (key === "channel_key") {
          if (
            typeof value !== "string" ||
            !TELEMETRY_ALLOWED_CHANNEL_KEYS.has(value)
          ) {
            offenders.push(`${path}.${key}: unexpected channel_key value`);
          }
          continue;
        }
      } else if (TELEMETRY_FORBIDDEN_KEY_RE.test(key)) {
        offenders.push(`${path}.${key}: forbidden secret-like field name`);
      }
      visit(value, `${path}.${key}`);
    }
  };
  visit(payload, "$");
  assert(
    offenders.length === 0,
    `sources/telemetry leaked secret-like fields or values: ${offenders.slice(0, 5).join("; ")}`,
  );
}

function verifyEnvHygiene(payload) {
  const offenders = [];
  const visit = (node, path) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach((item, idx) => visit(item, `${path}[${idx}]`));
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "env_var_statuses" && Array.isArray(value)) {
        for (const entry of value) {
          if (!entry || typeof entry !== "object") {
            offenders.push(`${path}.${key}: non-object entry`);
            continue;
          }
          for (const field of Object.keys(entry)) {
            if (field !== "name" && field !== "is_configured") {
              offenders.push(`${path}.${key}: unexpected field ${field}`);
            }
          }
          if (typeof entry.name !== "string" || typeof entry.is_configured !== "boolean") {
            offenders.push(`${path}.${key}: invalid value shape`);
          }
        }
      }
      if (
        (key === "value" || key === "secret" || key === "plaintext") &&
        /env_var_statuses|api_key|password|secret/i.test(path)
      ) {
        offenders.push(`${path}.${key}: plaintext secret-like field`);
      }
      visit(value, `${path}.${key}`);
    }
  };
  visit(payload, "$");
  assert(
    offenders.length === 0,
    `env_var_statuses must be boolean-only, found: ${offenders.slice(0, 3).join("; ")}`,
  );
}

const PHASE2_ENGINE_ALLOWED_FIELDS = new Set([
  "provider",
  "label",
  "key_configured",
  "used_calls",
  "daily_call_limit",
  "cost_usd",
  "daily_budget_usd",
  "max_cost_per_call_usd",
  "state",
  "state_label",
  "balance_available",
  "balance_usd",
  "balance_held_usd",
  "balance_checked_at",
  "probe_state",
]);

function verifyPhase2Hygiene(payload) {
  const offenders = [];
  const forbiddenSecretKey = /^(?:exa_api_key|tikhub_api_key|monid_api_key|api_key|apikey|secret|jwt_secret|postgres_password|authorization|bearer|access_token|refresh_token)$/i;
  const visit = (node, path) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach((item, idx) => visit(item, `${path}[${idx}]`));
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (forbiddenSecretKey.test(key) && typeof value === "string" && value.length > 0) {
        offenders.push(`${path}.${key}: plaintext secret field`);
      }
      if (key === "key_configured" && typeof value !== "boolean") {
        offenders.push(`${path}.${key}: only boolean key_configured is allowed`);
      }
      visit(value, `${path}.${key}`);
    }
  };
  visit(payload, "$");

  const phase2 = payload?.phase2_live_engines;
  assert(phase2 && typeof phase2 === "object", "phase2_live_engines missing");
  assert(Array.isArray(phase2.engines), "phase2_live_engines.engines missing");
  for (const [idx, engine] of phase2.engines.entries()) {
    assert(engine && typeof engine === "object", `phase2 engine[${idx}] invalid`);
    for (const field of Object.keys(engine)) {
      if (!PHASE2_ENGINE_ALLOWED_FIELDS.has(field)) {
        offenders.push(`$.phase2_live_engines.engines[${idx}].${field}: unexpected field`);
      }
    }
  }
  assert(
    offenders.length === 0,
    `phase2_live_engines must not leak secrets: ${offenders.slice(0, 5).join("; ")}`,
  );
}

function assertXlsxColumnsAndValidations(buf, expectedColumns, expectedDvColumns) {
  assert(buf.length > 1000, `xlsx payload too small: ${buf.length}`);
  assert(buf[0] === 0x50 && buf[1] === 0x4b, "missing PK zip header");
  const sharedStrings = parseSharedStrings(buf);
  const sheet = extractZipEntry(buf, "xl/worksheets/sheet1.xml").data.toString("utf8");

  const headerCells = [
    ...sheet.matchAll(/<c\b([^>]*\br="([A-Z]+)1"[^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g),
  ].map((m) => resolveXlsxCellValue(m[1], m[3] || "", sharedStrings));
  assert(
    headerCells.length === expectedColumns.length,
    `expected ${expectedColumns.length} header columns, got ${headerCells.length}`,
  );
  expectedColumns.forEach((column, idx) => {
    assert(
      headerCells[idx] === column,
      `column ${idx + 1} expected ${column}, got ${headerCells[idx]}`,
    );
  });

  const dvElements = sheet.match(/<dataValidation\b/g) || [];
  const dvCountAttr = sheet.match(/<dataValidations\s+count="(\d+)"/);
  assert(dvCountAttr, "dataValidations count attribute missing");
  assert(
    Number(dvCountAttr[1]) === expectedDvColumns.length,
    `dataValidations count="${dvCountAttr[1]}" expected ${expectedDvColumns.length}`,
  );
  assert(
    dvElements.length === expectedDvColumns.length,
    `expected ${expectedDvColumns.length} <dataValidation> elements, got ${dvElements.length}`,
  );
  const sqrefs = [...sheet.matchAll(/<dataValidation\b[^>]*sqref="([^"]+)"/g)].map(
    (m) => m[1],
  );
  const columns = sqrefs.map((sqref) => sqref.replace(/2:.*$/, ""));
  assert(
    JSON.stringify(columns) === JSON.stringify(expectedDvColumns),
    `expected DataValidation columns ${expectedDvColumns.join(",")}, got ${columns.join(",")}`,
  );
  const compact = assertXlsxCompactHashtags(buf);
  return {
    columnCount: headerCells.length,
    dvCount: dvElements.length,
    columns,
    inspectedRows: compact.inspectedRows,
  };
}

function assertXlsxTop15AuthenticMotherBaby(
  buf,
  { liveHashtagsLowerSet = new Set(), networkMode = "" } = {},
) {
  const sharedStrings = parseSharedStrings(buf);
  const sheet = extractZipEntry(buf, "xl/worksheets/sheet1.xml").data.toString("utf8");
  const rowMap = new Map();
  const cellRe = /<c\b([^>]*\br="([AL])(\d+)"[^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
  for (const match of sheet.matchAll(cellRe)) {
    const attrs = match[1];
    const col = match[2];
    const rowNum = Number(match[3]);
    if (rowNum < 2 || rowNum > 16) continue;
    const body = match[4] || "";
    const value = resolveXlsxCellValue(attrs, body, sharedStrings).trim();
    const entry = rowMap.get(rowNum) || { rowNum, hashtag: "", priority: "" };
    if (col === "A") entry.hashtag = value;
    if (col === "L") entry.priority = value;
    rowMap.set(rowNum, entry);
  }

  const missingRows = [];
  const invalidHashtags = [];
  const rejectedRows = [];
  const nonLiveRows = [];
  const top15Tags = [];
  let liveTopRows = 0;

  for (let rowNum = 2; rowNum <= 16; rowNum += 1) {
    const row = rowMap.get(rowNum);
    if (!row || !row.hashtag) {
      missingRows.push(`row ${rowNum}`);
      continue;
    }
    const tag = row.hashtag.normalize("NFC");
    const priority = row.priority.normalize("NFC");
    top15Tags.push(tag);

    if (
      !tag.startsWith("#") ||
      tag.length < 2 ||
      tag.length > 28 ||
      /\s/.test(tag) ||
      OFFLINE_CARTESIAN_PSEUDO_WORD_RE.test(tag)
    ) {
      invalidHashtags.push(`A${rowNum}=${JSON.stringify(tag)} (len=${tag.length})`);
    }
    if (priority === "不建议使用") {
      rejectedRows.push(`L${rowNum}=${JSON.stringify(priority)} (${tag})`);
    }
    const lowerTag = tag.toLowerCase();
    const isLive =
      liveHashtagsLowerSet instanceof Set && liveHashtagsLowerSet.has(lowerTag);
    if (isLive) {
      liveTopRows += 1;
    } else if (networkMode === "restricted") {
      nonLiveRows.push(`A${rowNum}=${JSON.stringify(tag)}`);
    }
  }

  assert(
    missingRows.length === 0,
    `exported xlsx must contain at least 15 data rows (rows 2..16), missing: ${missingRows.join(", ")}`,
  );
  assert(
    invalidHashtags.length === 0,
    `exported xlsx top 15 rows contain invalid or offline pseudo-word hashtags: ${invalidHashtags.slice(0, 5).join("; ")}`,
  );
  assert(
    rejectedRows.length === 0,
    `exported xlsx top 15 rows contain rejected priority (不建议使用): ${rejectedRows.slice(0, 5).join("; ")}`,
  );
  if (networkMode === "restricted") {
    assert(
      liveHashtagsLowerSet instanceof Set && liveHashtagsLowerSet.size > 0,
      "restricted mode requires live_* hashtags reference set before validating top 15 export rows",
    );
    assert(
      nonLiveRows.length === 0,
      `restricted mode requires ALL top 15 exported rows to come from live_* items, non-live rows: ${nonLiveRows.slice(0, 5).join("; ")}`,
    );
  }
  return {
    inspectedTopRows: top15Tags.length,
    liveTopRows,
    sampleTop3: top15Tags.slice(0, 3),
  };
}

const EXPECTED_V5_SUBCATEGORIES_COUNT = 21;
const EXPECTED_V5_HEATMAP_CELLS_COUNT = 147;
const EXPECTED_V5_WIDE_SHEETS = [
  "01_法国完整候选池大宽表",
  "02_职场妈妈_WorkingMoms专题池",
  "03_TK两年爆款与欧站变体验证池",
  "04_无有效内容自动排除清单",
];
const V5_FORBIDDEN_WIDE_JARGON = [
  "business_seed",
  "tk_category_2y_top_videos",
  "ig_post_expansion",
  "yt_video_expansion",
  "tt_keyword_expansion",
  "cross_market_variant",
  "offline_fixture",
  "live_monid",
  "live_tikhub",
  "manual_import",
  "monid_proxy",
  "out_of_scope_minor_line",
  "excluded_no_content",
  "sample_window_cooccurrence",
  "authoritative_seed_retained",
  "tt_sample_cumulative_plays",
  "us_tk_platform_total",
  "pending_platform_verify",
  "out_of_scope_cross_domain_noise",
  "cross_domain_viral_noise",
  "cross_domain_pet_or_entertainment_noise",
];
const V5_FORBIDDEN_CORE_TAGS = new Set([
  "#kidscartoon",
  "#reborn",
  "#kitty",
  "#meow",
  "#catsoftiktok",
]);
const V5_BROKEN_IG_NUMERIC_RE =
  /https?:\/\/(?:www\.)?instagram\.com\/p\/\d+(?:\/|$|\?|#)/i;
const V5_FORBIDDEN_ENV_KEYS_RE =
  /\b(?:TIKHUB_API_KEY|MONID_API_KEY|EXA_API_KEY|APIFY_API_TOKEN|JWT_SECRET|POSTGRES_PASSWORD)\b/;

function parseWorkbookSheetsMap(buf) {
  const wbXml = extractZipEntry(buf, "xl/workbook.xml").data.toString("utf8");
  const relsXml = extractZipEntry(buf, "xl/_rels/workbook.xml.rels").data.toString("utf8");
  const relMap = new Map();
  for (const match of relsXml.matchAll(/<Relationship\b([^>]+)\/?\s*>/g)) {
    const attrs = match[1];
    const idMatch = attrs.match(/\bId="([^"]+)"/);
    const targetMatch = attrs.match(/\bTarget="([^"]+)"/);
    if (idMatch && targetMatch) {
      const target = targetMatch[1].replace(/^\/+/, "");
      relMap.set(idMatch[1], target.startsWith("xl/") ? target : `xl/${target}`);
    }
  }
  const sheets = [];
  for (const match of wbXml.matchAll(/<sheet\b([^>]+)\/?\s*>/g)) {
    const attrs = match[1];
    const nameMatch = attrs.match(/\bname="([^"]+)"/);
    const ridMatch = attrs.match(/\br:id="([^"]+)"/);
    if (nameMatch && ridMatch && relMap.has(ridMatch[1])) {
      sheets.push({
        name: decodeXmlEntities(nameMatch[1]),
        entryPath: relMap.get(ridMatch[1]),
      });
    }
  }
  return sheets;
}

function parseSheetRows(buf, entryPath, sharedStrings) {
  const xml = extractZipEntry(buf, entryPath).data.toString("utf8");
  const rows = [];
  for (const rowMatch of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const rAttr = rowMatch[1].match(/\br="(\d+)"/);
    const rowNum = rAttr ? Number(rAttr[1]) : rows.length + 1;
    const cells = new Map();
    const cellRe = /<c\b([^>]*\br="([A-Z]+)\d+"[^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
    for (const cMatch of rowMatch[2].matchAll(cellRe)) {
      cells.set(cMatch[2], resolveXlsxCellValue(cMatch[1], cMatch[3] || "", sharedStrings));
    }
    rows.push({ rowNum, cells });
  }
  return rows;
}

function auditV5WideTableBuffer(buf) {
  assert(buf.length > 5000, `v5 wide xlsx payload too small: ${buf.length}`);
  assert(buf[0] === 0x50 && buf[1] === 0x4b, "v5 wide xlsx missing PK zip header");
  const sharedStrings = parseSharedStrings(buf);
  const sheets = parseWorkbookSheetsMap(buf);
  const actualNames = sheets.map((s) => s.name);
  assert(
    JSON.stringify(actualNames) === JSON.stringify(EXPECTED_V5_WIDE_SHEETS),
    `v5 wide xlsx sheets mismatch: ${actualNames.join(", ")}`,
  );

  const rowCounts = {};
  const badHashtags = [];
  const brokenLinks = [];
  const forbiddenTags = [];
  const jargonHits = [];
  const minorLineLeaks = [];

  for (const sheet of sheets) {
    const isSheet2 = sheet.name === EXPECTED_V5_WIDE_SHEETS[1];
    const isSheet4 = sheet.name === EXPECTED_V5_WIDE_SHEETS[3];
    const dataStartRow = isSheet2 ? 3 : 2;
    const parsedRows = parseSheetRows(buf, sheet.entryPath, sharedStrings);
    let dataCount = 0;
    for (const row of parsedRows) {
      const values = [...row.cells.values()];
      const isDataRow =
        row.rowNum >= dataStartRow &&
        values.some((v) => String(v || "").trim().length > 0);
      if (isDataRow) {
        dataCount += 1;
        if (!isSheet4) {
          const tag = String(row.cells.get("A") || "").trim();
          if (!tag.startsWith("#") || tag.length < 2 || /\s/.test(tag)) {
            badHashtags.push(`${sheet.name}!A${row.rowNum}=${JSON.stringify(tag)}`);
          }
          if (V5_FORBIDDEN_CORE_TAGS.has(tag.toLowerCase())) {
            forbiddenTags.push(`${sheet.name}!A${row.rowNum}=${tag}`);
          }
        }
      }
      for (const [col, raw] of row.cells.entries()) {
        const text = String(raw || "");
        if (!text) continue;
        if (V5_BROKEN_IG_NUMERIC_RE.test(text)) {
          brokenLinks.push(`${sheet.name}!${col}${row.rowNum}`);
        }
        if (!isSheet4 && text.includes("玩具早教")) {
          minorLineLeaks.push(`${sheet.name}!${col}${row.rowNum}`);
        }
        const lower = text.toLowerCase();
        for (const token of V5_FORBIDDEN_WIDE_JARGON) {
          if (lower.includes(token)) {
            jargonHits.push(`${sheet.name}!${col}${row.rowNum}:${token}`);
            break;
          }
        }
      }
    }
    rowCounts[sheet.name] = dataCount;
  }

  assert(
    badHashtags.length === 0,
    `v5 wide xlsx has non-compact Col A hashtags: ${badHashtags.slice(0, 5).join("; ")}`,
  );
  assert(
    brokenLinks.length === 0,
    `v5 wide xlsx has broken numeric IG links: ${brokenLinks.slice(0, 5).join("; ")}`,
  );
  assert(
    forbiddenTags.length === 0,
    `v5 wide xlsx leaked forbidden/noise tags: ${forbiddenTags.slice(0, 5).join("; ")}`,
  );
  assert(
    minorLineLeaks.length === 0,
    `v5 wide xlsx leaked 玩具早教: ${minorLineLeaks.slice(0, 5).join("; ")}`,
  );
  assert(
    jargonHits.length === 0,
    `v5 wide xlsx leaked engineering jargon: ${jargonHits.slice(0, 5).join("; ")}`,
  );
  return rowCounts;
}

async function checkV5Endpoints(cookieHeader) {
  await check(
    "v5: GET /api/topic-radar/analytics/summary -> overview_v5_summary (21 品类 + 147 热力格 + Working Moms > 0 + 去重声量)",
    async () => {
      const res = await fetch(`${BASE_URL}/api/topic-radar/analytics/summary`, {
        headers: { Cookie: cookieHeader },
      });
      assert(res.status === 200, `expected 200, got ${res.status}`);
      const data = await res.json();
      const v5 = data.overview_v5_summary;
      assert(v5 && typeof v5 === "object", "overview_v5_summary missing");
      const subs = Array.isArray(v5.sub_categories_v5) ? v5.sub_categories_v5 : [];
      assert(
        subs.length === EXPECTED_V5_SUBCATEGORIES_COUNT && new Set(subs).size === EXPECTED_V5_SUBCATEGORIES_COUNT,
        `expected ${EXPECTED_V5_SUBCATEGORIES_COUNT} unique sub_categories_v5, got ${subs.length}`,
      );
      const markets = Array.isArray(v5.markets) ? v5.markets : [];
      assert(markets.length >= 7, `expected >=7 overview_v5_summary.markets, got ${markets.length}`);
      const cells = Array.isArray(v5.heatmap_cells) ? v5.heatmap_cells : [];
      assert(
        cells.length === EXPECTED_V5_HEATMAP_CELLS_COUNT,
        `expected ${EXPECTED_V5_HEATMAP_CELLS_COUNT} heatmap_cells, got ${cells.length}`,
      );
      assert(
        typeof v5.working_moms_active_count === "number" && v5.working_moms_active_count > 0,
        `expected working_moms_active_count > 0, got ${JSON.stringify(v5.working_moms_active_count)}`,
      );
      const deduped = data.deduped_cross_line_volume;
      assert(deduped && typeof deduped === "object", "deduped_cross_line_volume missing");
      assert(
        typeof deduped.deduped_total_unique_tuples === "number" && deduped.deduped_total_unique_tuples > 0,
        `deduped_total_unique_tuples invalid: ${JSON.stringify(deduped.deduped_total_unique_tuples)}`,
      );
      assert(
        deduped.no_cross_line_double_count === true,
        `expected no_cross_line_double_count=true, got ${JSON.stringify(deduped.no_cross_line_double_count)}`,
      );
      return `subs=${subs.length}, markets=${markets.length}, heatmap_cells=${cells.length}, working_moms=${v5.working_moms_active_count}, deduped_tuples=${deduped.deduped_total_unique_tuples}`;
    },
  );

  await check(
    "v5: GET /api/topic-radar/items?scene_tag=Working%20Moms&limit=20 -> 职场妈妈活跃池 (>0 条且紧凑 #Hashtag)",
    async () => {
      const res = await fetch(
        `${BASE_URL}/api/topic-radar/items?scene_tag=Working%20Moms&limit=20`,
        { headers: { Cookie: cookieHeader } },
      );
      assert(res.status === 200, `expected 200, got ${res.status}`);
      const data = await res.json();
      const items = Array.isArray(data.items) ? data.items : [];
      assert(
        typeof data.total === "number" && data.total > 0 && items.length > 0,
        `expected Working Moms pool > 0, got total=${data.total}, items=${items.length}`,
      );
      for (const [idx, item] of items.entries()) {
        assert(
          String(item?.scene_tag || "").trim() === "Working Moms",
          `items[${idx}].scene_tag mismatch: ${JSON.stringify(item?.scene_tag)}`,
        );
        const tag = String(item?.hashtag_display || (item?.keyword ? `#${String(item.keyword).replace(/^#+/, "")}` : "")).trim();
        assert(
          tag.startsWith("#") && tag.length >= 2 && !/\s/.test(tag),
          `items[${idx}] non-compact hashtag: ${JSON.stringify(tag)}`,
        );
      }
      return `total=${data.total}, sampled=${items.length}, compact_hashtags=ok`;
    },
  );

  await check(
    "v5: GET /api/topic-radar/items?needs_market_variant=true&limit=20 -> 待当地校验池 (>0 条)",
    async () => {
      const res = await fetch(
        `${BASE_URL}/api/topic-radar/items?needs_market_variant=true&limit=20`,
        { headers: { Cookie: cookieHeader } },
      );
      assert(res.status === 200, `expected 200, got ${res.status}`);
      const data = await res.json();
      const items = Array.isArray(data.items) ? data.items : [];
      assert(
        typeof data.total === "number" && data.total > 0 && items.length > 0,
        `expected needs_market_variant pool > 0, got total=${data.total}, items=${items.length}`,
      );
      for (const [idx, item] of items.entries()) {
        assert(
          item?.needs_market_variant === true,
          `items[${idx}].needs_market_variant expected true, got ${JSON.stringify(item?.needs_market_variant)}`,
        );
      }
      return `total=${data.total}, sampled=${items.length}`;
    },
  );

  await check(
    "v5: GET /api/topic-radar/export/v5-candidate-pool.xlsx -> 合法 4-Sheet 大宽表 (零死链/噪音/黑话)",
    async () => {
      const res = await fetch(`${BASE_URL}/api/topic-radar/export/v5-candidate-pool.xlsx`, {
        headers: { Cookie: cookieHeader },
      });
      assert(res.status === 200, `expected 200, got ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const rowCounts = auditV5WideTableBuffer(buf);
      const summary = EXPECTED_V5_WIDE_SHEETS.map((s) => `${s}=${rowCounts[s]}`).join(", ");
      return `PK ok, ${buf.length} B, ${summary}, zero dead links/noise/jargon`;
    },
  );

  await check(
    "v5: GET /api/trend-workbench/sources/telemetry?window_days=7 -> 双通道结构完整且零密钥/环境变量泄漏",
    async () => {
      const res = await fetch(
        `${BASE_URL}/api/trend-workbench/sources/telemetry?window_days=7`,
        { headers: { Cookie: cookieHeader } },
      );
      assert(res.status === 200, `expected 200, got ${res.status}`);
      const data = await res.json();
      assert(
        typeof data.tikhub_transport_mode === "string" && data.tikhub_transport_mode.trim().length > 0,
        "tikhub_transport_mode missing",
      );
      assert(
        typeof data.tikhub_transport_label === "string" && data.tikhub_transport_label.trim().length > 0,
        "tikhub_transport_label missing",
      );
      const direct = data.tikhub_direct;
      assert(direct && typeof direct === "object", "tikhub_direct missing");
      for (const field of ["total_calls", "succeeded_calls", "failed_calls", "total_cost_usd"]) {
        assert(
          typeof direct[field] === "number" && Number.isFinite(direct[field]),
          `tikhub_direct.${field} invalid: ${JSON.stringify(direct[field])}`,
        );
      }
      for (const field of ["success_rate_pct", "avg_latency_ms"]) {
        assert(
          direct[field] === null || (typeof direct[field] === "number" && Number.isFinite(direct[field])),
          `tikhub_direct.${field} invalid: ${JSON.stringify(direct[field])}`,
        );
      }
      const proxy = data.monid_tikhub_proxy;
      assert(proxy && typeof proxy === "object", "monid_tikhub_proxy missing");
      for (const field of [
        "total_calls",
        "succeeded_calls",
        "failed_calls",
        "direct_402_fallback_count",
        "total_cost_usd",
        "max_cost_per_call_usd",
      ]) {
        assert(
          typeof proxy[field] === "number" && Number.isFinite(proxy[field]),
          `monid_tikhub_proxy.${field} invalid: ${JSON.stringify(proxy[field])}`,
        );
      }
      assert(
        proxy.avg_latency_ms === null ||
          (typeof proxy.avg_latency_ms === "number" && Number.isFinite(proxy.avg_latency_ms)),
        `monid_tikhub_proxy.avg_latency_ms invalid: ${JSON.stringify(proxy.avg_latency_ms)}`,
      );
      verifyTelemetryZeroSecrets(data);
      const rawJson = JSON.stringify(data);
      assert(
        !V5_FORBIDDEN_ENV_KEYS_RE.test(rawJson),
        "telemetry leaked forbidden env/secret variable name",
      );
      return `mode=${data.tikhub_transport_mode}, direct=${direct.total_calls} calls ($${direct.total_cost_usd}), proxy=${proxy.total_calls} calls ($${proxy.total_cost_usd}), zero secrets/env leaks`;
    },
  );
}

async function main() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    process.stderr.write(
      "Missing VERIFY_ADMIN_EMAIL / VERIFY_ADMIN_PASSWORD environment variables.\n",
    );
    process.exit(2);
  }

  const url = new URL(BASE_URL);
  const host = url.hostname;
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  let cookieHeader = "";

  await check("TLS: authorized certificate chain", async () => {
    assert(url.protocol === "https:", "VERIFY_BASE_URL must use https://");
    const info = await tlsConnect(host, port);
    assert(info.authorized, `TLS unauthorized: ${info.authorizationError}`);
    assert(
      certificateMatchesHost(info.subjectCN, host),
      `certificate CN ${info.subjectCN} does not match host ${host}`,
    );
    const validTo = new Date(info.validTo);
    assert(
      !Number.isNaN(validTo.getTime()) && validTo.getTime() > Date.now(),
      `certificate expired or invalid valid_to=${info.validTo}`,
    );
    return `CN=${info.subjectCN}, issuer=${info.issuer}, valid_to=${info.validTo}`;
  });

  await check("GET /icon.svg -> 200 + solid SVG (zero gradients)", async () => {
    const res = await fetch(`${BASE_URL}/icon.svg`, {
      redirect: "manual",
      headers: { Accept: "image/svg+xml, */*" },
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const body = await res.text();
    assert(/<svg\b/i.test(body), "/icon.svg response missing <svg root");
    assert(
      !/linear-gradient|radial-gradient|<linearGradient|<radialGradient/i.test(body),
      "/icon.svg must not contain CSS or SVG gradients",
    );
    return `HTTP 200, solid SVG (${body.length} bytes, zero gradients)`;
  });

  await check("Unauth GET /dashboard -> 404 (no redirect)", async () => {
    const res = await fetch(`${BASE_URL}/dashboard`, {
      redirect: "manual",
      headers: { Accept: "text/html" },
    });
    assert(res.status === 404, `expected 404, got ${res.status}`);
    assert(!res.headers.get("location"), "must not redirect to /login");
    return "HTTP 404";
  });

  await check("Unauth GET /login -> 200 cleanroom (zero dev seed hint)", async () => {
    const res = await fetch(`${BASE_URL}/login`, {
      redirect: "manual",
      headers: { Accept: "text/html" },
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const html = await res.text();
    for (const forbidden of [
      "seed-topic-radar.sh",
      "本地开发种子",
      "NEXT_PUBLIC_SHOW_DEV_HINTS",
    ]) {
      assert(!html.includes(forbidden), `/login leaked dev hint: ${forbidden}`);
    }
    return `HTTP 200, cleanroom HTML (${html.length} bytes, zero dev hints)`;
  });

  await check("Unauth GET /topic-radar -> 307 /login?next=%2Ftopic-radar", async () => {
    const res = await fetch(`${BASE_URL}/topic-radar`, {
      redirect: "manual",
      headers: { Accept: "text/html" },
    });
    assert(res.status === 307 || res.status === 302, `expected 307, got ${res.status}`);
    const location = res.headers.get("location") || "";
    assert(
      location === "/login?next=%2Ftopic-radar",
      `unexpected location: ${location}`,
    );
    assert(!/127\.0\.0\.1|api:8000|http:\/\//i.test(location), "internal/HTTP leak in redirect");
    return location;
  });

  await check("POST /api/auth/login -> 200 with Secure+HttpOnly cookie", async () => {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const setCookies = parseSetCookie(res.headers);
    const accessCookie = findCookie(setCookies, "access_token");
    assert(accessCookie, "access_token cookie missing");
    assert(/HttpOnly/i.test(accessCookie), "cookie missing HttpOnly");
    assert(/Secure/i.test(accessCookie), "cookie missing Secure");
    assert(/SameSite=lax/i.test(accessCookie), "cookie missing SameSite=lax");
    cookieHeader = extractCookiePair(setCookies, "access_token") || "";
    assert(cookieHeader.length > 0, "failed to extract access_token pair");
    return "200 + HttpOnly/Secure/SameSite=lax";
  });

  for (const route of PROTECTED_ROUTES) {
    await check(`Authenticated GET ${route} -> 200`, async () => {
      assert(cookieHeader, "missing auth cookie from login step");
      const res = await fetch(`${BASE_URL}${route}`, {
        redirect: "manual",
        headers: { Cookie: cookieHeader, Accept: "text/html" },
      });
      assert(res.status === 200, `expected 200, got ${res.status}`);
      return "HTTP 200";
    });
  }

  await check("GET /api/health -> status=ok + database=connected + schema_head=202612290077", async () => {
    const res = await fetch(`${BASE_URL}/api/health`, { headers: { Cookie: cookieHeader } });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const data = await res.json();
    assert(
      data.status === "ok",
      `expected status=ok, got ${JSON.stringify(data.status)}`,
    );
    assert(
      data.database === "connected",
      `expected database=connected, got ${JSON.stringify(data.database)}`,
    );
    const schema = data.schema_head ?? data.schema ?? "";
    observedSchemaHead = schema;
    assert(
      schema === EXPECTED_SCHEMA_HEAD,
      `expected schema_head=${EXPECTED_SCHEMA_HEAD}, got ${schema}`,
    );
    return `status=${data.status}, database=${data.database}, schema_head=${schema}`;
  });

  await check("GET /api/topic-radar/meta -> 5 大品线 + 15 细分品类", async () => {
    const res = await fetch(`${BASE_URL}/api/topic-radar/meta`, {
      headers: { Cookie: cookieHeader },
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const meta = await res.json();
    const effectiveMode = String(meta.effective_network_mode || meta.network_mode || "");
    if (effectiveMode) {
      observedNetworkMode = effectiveMode;
    }
    const productLines = Array.isArray(meta.product_lines) ? meta.product_lines : [];
    const lineValues = productLines.map((entry) => String(entry?.value || ""));
    assert(
      JSON.stringify(lineValues) === JSON.stringify(EXPECTED_PRODUCT_LINES),
      `expected product_lines ${EXPECTED_PRODUCT_LINES.join("/")}, got ${lineValues.join("/")}`,
    );
    const flattened = [];
    for (const [idx, line] of productLines.entries()) {
      const rawSubs = Array.isArray(line?.sub_categories)
        ? line.sub_categories
        : Array.isArray(line?.categories)
          ? line.categories.map((cat) => (typeof cat === "string" ? cat : cat?.value))
          : [];
      const subs = rawSubs.map((sub) => String(sub || "")).filter(Boolean);
      assert(subs.length > 0, `product_line[${idx}] missing sub_categories`);
      flattened.push(...subs);
    }
    assert(
      flattened.length === EXPECTED_SUB_CATEGORIES.length,
      `expected ${EXPECTED_SUB_CATEGORIES.length} sub_categories, got ${flattened.length}`,
    );
    const sortedFlattened = [...flattened].sort();
    const sortedExpected = [...EXPECTED_SUB_CATEGORIES].sort();
    assert(
      JSON.stringify(sortedFlattened) === JSON.stringify(sortedExpected),
      `sub_categories mismatch: ${flattened.join("/")}`,
    );
    const explicitSubs = Array.isArray(meta.sub_categories)
      ? meta.sub_categories.map((item) => String(item || "")).filter(Boolean)
      : [];
    assert(
      explicitSubs.length === EXPECTED_SUB_CATEGORIES.length,
      `meta.sub_categories expected ${EXPECTED_SUB_CATEGORIES.length}, got ${explicitSubs.length}`,
    );
    return `product_lines=${lineValues.length}, sub_categories=${flattened.length}`;
  });

  await check(
    "Authenticated SSR 9 routes -> 200 + plain h1 + no banned old UI copy",
    async () => {
      assert(cookieHeader, "missing auth cookie from login step");
      const missingH1 = [];
      const mismatchedH1 = [];
      const bannedHits = [];
      for (const [route, expectedH1] of Object.entries(EXPECTED_ROUTE_H1)) {
        const res = await fetch(`${BASE_URL}${route}`, {
          redirect: "manual",
          headers: { Cookie: cookieHeader, Accept: "text/html" },
        });
        assert(res.status === 200, `GET ${route} expected 200, got ${res.status}`);
        const html = await res.text();
        const visibleHtml = stripScriptsAndCollapsedDetails(html);
        const visibleText = extractVisibleText(visibleHtml);
        for (const banned of BANNED_OLD_UI_COPY) {
          if (visibleText.includes(banned)) {
            bannedHits.push(`${route}:${banned}`);
          }
        }
        const h1 = extractH1Text(visibleHtml);
        if (h1 === null) {
          if (!SSR_H1_OPTIONAL_ROUTES.has(route)) missingH1.push(route);
        } else if (h1 !== expectedH1) {
          mismatchedH1.push(`${route}:${h1}`);
        }
      }
      assert(
        bannedHits.length === 0,
        `SSR HTML contains banned old UI copy: ${bannedHits.slice(0, 5).join("; ")}`,
      );
      assert(
        missingH1.length === 0,
        `SSR HTML missing expected h1 on: ${missingH1.join(", ")}`,
      );
      assert(
        mismatchedH1.length === 0,
        `SSR HTML h1 mismatch: ${mismatchedH1.join("; ")}`,
      );
      return "9 routes 200, plain h1 verified, zero banned old UI copy";
    },
  );

  await check("GET /api/topic-radar/items?limit=10 -> 200", async () => {
    const res = await fetch(`${BASE_URL}/api/topic-radar/items?limit=10`, {
      headers: { Cookie: cookieHeader },
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const data = await res.json();
    const items = Array.isArray(data) ? data : data.items || [];
    assert(items.length === 10, `expected 10 items, got ${items.length}`);
    return `${items.length} items`;
  });

  await check("GET /api/topic-radar/analytics/summary -> total 232+ + 35 格品线矩阵 + MC 分拣进度", async () => {
    const res = await fetch(`${BASE_URL}/api/topic-radar/analytics/summary`, {
      headers: { Cookie: cookieHeader },
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const data = await res.json();
    assert(
      data.total >= EXPECTED_TOPIC_COUNT,
      `expected total>=${EXPECTED_TOPIC_COUNT}, got ${data.total}`,
    );
    const matrix = data.country_category_matrix;
    assert(matrix && typeof matrix === "object", "country_category_matrix missing");
    const countries = Array.isArray(matrix.countries) ? matrix.countries : [];
    assert(countries.length >= 7, `expected >=7 matrix countries, got ${countries.length}`);
    const plMatrix = data.product_line_country_matrix;
    assert(plMatrix && typeof plMatrix === "object", "product_line_country_matrix missing");
    const plRows = Array.isArray(plMatrix.rows) ? plMatrix.rows : [];
    const plCountries = Array.isArray(plMatrix.countries) ? plMatrix.countries : [];
    const plCellCount = plRows.reduce(
      (sum, row) => sum + (Array.isArray(row.cells) ? row.cells.length : 0),
      0,
    );
    assert(
      plMatrix.total_cells === EXPECTED_PRODUCT_LINE_MATRIX_CELLS,
      `expected product_line_country_matrix.total_cells=${EXPECTED_PRODUCT_LINE_MATRIX_CELLS}, got ${plMatrix.total_cells}`,
    );
    assert(
      plRows.length === plCountries.length && plRows.length >= 7,
      `expected >=7 product-line matrix rows, got rows=${plRows.length}, countries=${plCountries.length}`,
    );
    assert(
      plCellCount === EXPECTED_PRODUCT_LINE_MATRIX_CELLS,
      `expected ${EXPECTED_PRODUCT_LINE_MATRIX_CELLS} product-line matrix cells, got ${plCellCount}`,
    );
    assert(
      plRows.every((row) => Array.isArray(row.cells) && row.cells.length === EXPECTED_PRODUCT_LINES.length),
      `each product-line matrix row must have ${EXPECTED_PRODUCT_LINES.length} cells`,
    );
    const matrixLines = Array.isArray(plMatrix.product_lines)
      ? plMatrix.product_lines.map((line) => String(line?.value || ""))
      : [];
    assert(
      JSON.stringify(matrixLines) === JSON.stringify(EXPECTED_PRODUCT_LINES),
      `product_line_country_matrix.product_lines mismatch: ${matrixLines.join("/")}`,
    );
    const matrixSubCount = Array.isArray(plMatrix.product_lines)
      ? plMatrix.product_lines.reduce(
          (sum, line) => sum + (Array.isArray(line?.sub_categories) ? line.sub_categories.length : 0),
          0,
        )
      : 0;
    assert(
      matrixSubCount === EXPECTED_SUB_CATEGORIES.length,
      `product_line_country_matrix total sub_categories expected ${EXPECTED_SUB_CATEGORIES.length}, got ${matrixSubCount}`,
    );
    const mcProgress = data.mc_triage_progress;
    assert(mcProgress && typeof mcProgress === "object", "mc_triage_progress missing");
    const mcLines = Array.isArray(mcProgress.lines) ? mcProgress.lines : [];
    const mcLineValues = mcLines.map((line) => String(line?.product_line || ""));
    assert(
      JSON.stringify(mcLineValues) === JSON.stringify(EXPECTED_PRODUCT_LINES),
      `mc_triage_progress lines mismatch: ${mcLineValues.join("/")}`,
    );
    return `total=${data.total}, countries=${countries.join("/")}, pl_matrix=${plCellCount} cells (${plRows.length}x${EXPECTED_PRODUCT_LINES.length}), mc_triage=${mcLines.length} lines`;
  });

  await check(
    "Four-endpoint workspace topic truth parity (active_total == retained + pending)",
    async () => {
      const fetchJson = async (path) => {
        const res = await fetch(`${BASE_URL}${path}`, {
          headers: { Cookie: cookieHeader },
        });
        assert(res.status === 200, `${path} expected 200, got ${res.status}`);
        return res.json();
      };
      const [overview, analytics, allItems, candidates] = await Promise.all([
        fetchJson("/api/trend-workbench/overview"),
        fetchJson("/api/topic-radar/analytics/summary"),
        fetchJson("/api/topic-radar/items?limit=1"),
        fetchJson("/api/topic-radar/items?status=candidate&limit=1"),
      ]);
      const countsByEndpoint = {
        overview: overview?.metrics?.topic_counts,
        analytics: analytics?.topic_counts,
        items: allItems?.topic_counts,
        candidates: candidates?.topic_counts,
      };
      for (const [label, counts] of Object.entries(countsByEndpoint)) {
        assert(
          counts && typeof counts === "object",
          `${label} missing topic_counts object`,
        );
      }
      const refCounts = countsByEndpoint.analytics;
      const parityKeys = [
        "active_total",
        "retained_count",
        "pending_candidate_count",
        "monitored_count",
        "archived_rejected_count",
        "live_with_volume_count",
        "live_sample_only_count",
        "pending_live_count",
        "gap_cell_count",
      ];
      for (const key of parityKeys) {
        assert(
          typeof refCounts[key] === "number" && Number.isFinite(refCounts[key]),
          `analytics.topic_counts.${key} invalid: ${JSON.stringify(refCounts[key])}`,
        );
        for (const [label, counts] of Object.entries(countsByEndpoint)) {
          assert(
            counts[key] === refCounts[key],
            `topic_counts.${key} mismatch: ${label}=${counts[key]} vs analytics=${refCounts[key]}`,
          );
        }
      }
      assert(
        refCounts.active_total ===
          refCounts.retained_count + refCounts.pending_candidate_count,
        `active_total (${refCounts.active_total}) != retained (${refCounts.retained_count}) + pending (${refCounts.pending_candidate_count})`,
      );
      assert(
        overview?.metrics?.active_total === refCounts.active_total &&
          overview?.metrics?.retained_count === refCounts.retained_count &&
          overview?.metrics?.pending_candidate_count === refCounts.pending_candidate_count,
        `overview.metrics scalar counts disagree with topic_counts`,
      );
      assert(
        analytics?.total === refCounts.active_total,
        `analytics.total (${analytics?.total}) != active_total (${refCounts.active_total})`,
      );
      assert(
        allItems?.total === refCounts.active_total,
        `items?limit=1 total (${allItems?.total}) != active_total (${refCounts.active_total})`,
      );
      assert(
        candidates?.total === refCounts.pending_candidate_count,
        `items?status=candidate&limit=1 total (${candidates?.total}) != pending_candidate_count (${refCounts.pending_candidate_count})`,
      );
      return `active_total=${refCounts.active_total} (retained=${refCounts.retained_count} + pending=${refCounts.pending_candidate_count}), candidates.total=${candidates.total}, 4-endpoint parity ok`;
    },
  );

  await check("POST /api/topic-radar/seo-keywords/parse -> 200 飞书 TSV + quota_estimate + compact hashtags + 零配额消耗", async () => {
    const readEngineUsage = async () => {
      const res = await fetch(`${BASE_URL}/api/trend-workbench/sources/registry`, {
        headers: { Cookie: cookieHeader },
      });
      assert(res.status === 200, `sources/registry expected 200, got ${res.status}`);
      const data = await res.json();
      const engines = Array.isArray(data?.phase2_live_engines?.engines)
        ? data.phase2_live_engines.engines
        : [];
      return Object.fromEntries(
        engines.map((engine) => [
          String(engine.provider || ""),
          {
            calls: Number(engine.used_calls || 0),
            cost: Number(engine.cost_usd || 0),
          },
        ]),
      );
    };
    const usageBefore = await readEngineUsage();
    const res = await fetch(`${BASE_URL}/api/topic-radar/seo-keywords/parse`, {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw_text: SEO_PARSE_SAMPLE_TSV }),
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const data = await res.json();
    assert(
      data.parsed_count === 5,
      `expected parsed_count=5, got ${data.parsed_count}`,
    );
    const candidates = Array.isArray(data.candidates) ? data.candidates : [];
    assert(candidates.length === 5, `expected 5 candidates, got ${candidates.length}`);
    assert(
      candidates.some((candidate) => candidate.product_line === "服纺(P1)"),
      "parsed candidates missing 服纺(P1)",
    );
    for (const [idx, candidate] of candidates.entries()) {
      const tag = candidate?.hashtag;
      assert(
        typeof tag === "string" && tag.startsWith("#") && tag.length > 1,
        `candidate[${idx}].hashtag invalid: ${JSON.stringify(tag)}`,
      );
      assert(
        !/\s/.test(tag),
        `candidate[${idx}].hashtag contains whitespace: ${JSON.stringify(tag)}`,
      );
    }
    const qe = data.quota_estimate;
    assert(qe && typeof qe === "object", "seo parse response missing quota_estimate");
    for (const field of [
      "total_platform_pairs",
      "p0_platform_pairs",
      "existing_in_workspace_count",
      "remaining_daily_calls",
    ]) {
      assert(
        typeof qe[field] === "number" && Number.isFinite(qe[field]) && qe[field] >= 0,
        `quota_estimate.${field} must be non-negative number, got ${JSON.stringify(qe[field])}`,
      );
    }
    assert(
      qe.network_mode === "offline" || qe.network_mode === "restricted",
      `quota_estimate.network_mode expected offline|restricted, got ${JSON.stringify(qe.network_mode)}`,
    );
    const usageAfter = await readEngineUsage();
    for (const provider of Object.keys(usageBefore)) {
      const before = usageBefore[provider];
      const after = usageAfter[provider] || { calls: 0, cost: 0 };
      assert(
        before.calls === after.calls,
        `seo parse consumed ${provider} calls: ${before.calls} -> ${after.calls}`,
      );
      assert(
        Math.abs(before.cost - after.cost) < 1e-9,
        `seo parse consumed ${provider} cost: ${before.cost} -> ${after.cost}`,
      );
    }
    return `parsed_count=${data.parsed_count}, compact_hashtags=${candidates.length}/${candidates.length}, quota_estimate(pairs=${qe.total_platform_pairs}, p0=${qe.p0_platform_pairs}, existing=${qe.existing_in_workspace_count}, remaining=${qe.remaining_daily_calls}, mode=${qe.network_mode}), warnings=${(data.warnings || []).length}, quota_delta=0 calls/$0`;
  });

  const collectLiveHashtagsLowerSet = async () => {
    const res = await fetch(`${BASE_URL}/api/topic-radar/items?limit=500`, {
      headers: { Cookie: cookieHeader },
    });
    assert(res.status === 200, `topic-radar/items expected 200, got ${res.status}`);
    const data = await res.json();
    const items = Array.isArray(data) ? data : data.items || [];
    const liveSet = new Set();
    for (const item of items) {
      const origin = String(item?.data_origin || "");
      if (!origin.startsWith("live_")) continue;
      if (typeof item.hashtag_display === "string" && item.hashtag_display.trim()) {
        liveSet.add(item.hashtag_display.trim().normalize("NFC").toLowerCase());
      }
      if (typeof item.keyword === "string" && item.keyword.trim()) {
        const compactKey = `#${item.keyword.trim().replace(/^#+/, "")}`;
        liveSet.add(compactKey.normalize("NFC").toLowerCase());
      }
    }
    return liveSet;
  };

  let cachedLiveHashtagsLowerSet = null;
  const getLiveHashtagsLowerSet = async () => {
    if (!cachedLiveHashtagsLowerSet) {
      cachedLiveHashtagsLowerSet = await collectLiveHashtagsLowerSet();
    }
    return cachedLiveHashtagsLowerSet;
  };

  await check("GET /api/topic-radar/items/export?format=xlsx -> 15 cols + 7 条标准 DataValidation + 紧凑 Hashtag 零空格 + Top15 真实母婴词校验", async () => {
    const liveHashtagsLowerSet = await getLiveHashtagsLowerSet();
    const res = await fetch(`${BASE_URL}/api/topic-radar/items/export?format=xlsx`, {
      headers: { Cookie: cookieHeader },
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const summary = assertXlsxColumnsAndValidations(
      buf,
      EXPECTED_XLSX_COLUMNS,
      EXPECTED_DATA_VALIDATION_COLUMNS,
    );
    const top15 = assertXlsxTop15AuthenticMotherBaby(buf, {
      liveHashtagsLowerSet,
      networkMode: observedNetworkMode,
    });
    return `PK ok, ${summary.columnCount} cols, ${summary.dvCount} DataValidation (${summary.columns.join("/")}), compact_hashtags=${summary.inspectedRows} rows, top15=${top15.inspectedTopRows}/15 (live=${top15.liveTopRows}/15, mode=${observedNetworkMode || "unknown"}, top3=${top15.sampleTop3.join(",")})`;
  });

  await check("GET /api/topic-radar/items/export?format=xlsx&include_seo_cols=true -> 19 cols + 7 条 DataValidation + 紧凑 Hashtag 零空格 + Top15 真实母婴词校验", async () => {
    const liveHashtagsLowerSet = await getLiveHashtagsLowerSet();
    const res = await fetch(
      `${BASE_URL}/api/topic-radar/items/export?format=xlsx&include_seo_cols=true`,
      { headers: { Cookie: cookieHeader } },
    );
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const summary = assertXlsxColumnsAndValidations(
      buf,
      EXPECTED_XLSX_COLUMNS_19,
      EXPECTED_DATA_VALIDATION_COLUMNS,
    );
    const top15 = assertXlsxTop15AuthenticMotherBaby(buf, {
      liveHashtagsLowerSet,
      networkMode: observedNetworkMode,
    });
    return `PK ok, ${summary.columnCount} cols, ${summary.dvCount} DataValidation (${summary.columns.join("/")}), compact_hashtags=${summary.inspectedRows} rows, top15=${top15.inspectedTopRows}/15 (live=${top15.liveTopRows}/15, mode=${observedNetworkMode || "unknown"}, top3=${top15.sampleTop3.join(",")})`;
  });

  await check("GET /api/trend-workbench/voc/summary -> 423 records / g7 BLOCKED / 12 FC", async () => {
    const res = await fetch(`${BASE_URL}/api/trend-workbench/voc/summary`, {
      headers: { Cookie: cookieHeader },
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const data = await res.json();
    assert(data.g7_status === "BLOCKED", `expected g7_status=BLOCKED, got ${data.g7_status}`);
    const canonical = data?.counts?.canonical_records;
    assert(
      canonical === EXPECTED_VOC_CANONICAL_RECORDS,
      `expected canonical_records=${EXPECTED_VOC_CANONICAL_RECORDS}, got ${canonical}`,
    );
    const fcCount = Array.isArray(data.forbidden_conclusions)
      ? data.forbidden_conclusions.length
      : 0;
    assert(
      fcCount === EXPECTED_VOC_FORBIDDEN_CONCLUSIONS,
      `expected ${EXPECTED_VOC_FORBIDDEN_CONCLUSIONS} forbidden_conclusions, got ${fcCount}`,
    );
    const plBreakdown = Array.isArray(data.product_line_breakdown)
      ? data.product_line_breakdown
      : [];
    assert(plBreakdown.length > 0, "voc/summary product_line_breakdown empty");
    const plLabels = plBreakdown.map((item) => String(item?.label || ""));
    assert(
      !plLabels.includes("婴幼儿护理(P1)"),
      "voc/summary product_line_breakdown still contains deprecated 婴幼儿护理(P1)",
    );
    const sortedActualLines = [...new Set(plLabels)].sort();
    const sortedExpectedLines = [...EXPECTED_PRODUCT_LINES].sort();
    assert(
      JSON.stringify(sortedActualLines) === JSON.stringify(sortedExpectedLines),
      `voc/summary product_line_breakdown labels mismatch: ${sortedActualLines.join("/")} vs expected ${sortedExpectedLines.join("/")}`,
    );
    return `canonical_records=${canonical}, g7_status=${data.g7_status}, FC=${fcCount}, product_lines=${sortedActualLines.length} exact (婴幼儿(P0))`;
  });

  await check("GET /api/trend-workbench/virals/summary -> 288 videos", async () => {
    const res = await fetch(`${BASE_URL}/api/trend-workbench/virals/summary`, {
      headers: { Cookie: cookieHeader },
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const data = await res.json();
    const nVideos = data?.sample_overview?.n_videos;
    assert(
      nVideos === EXPECTED_VIRAL_VIDEOS,
      `expected n_videos=${EXPECTED_VIRAL_VIDEOS}, got ${nVideos}`,
    );
    return `n_videos=${nVideos}`;
  });

  await check(
    "GET /api/trend-workbench/voc/records -> 423 natural summaries + unique reusable hooks",
    async () => {
      const pageSize = 200;
      const allRecords = [];
      let offset = 0;
      let total = null;
      for (let pageIdx = 0; pageIdx < 10; pageIdx += 1) {
        const res = await fetch(
          `${BASE_URL}/api/trend-workbench/voc/records?limit=${pageSize}&offset=${offset}`,
          { headers: { Cookie: cookieHeader } },
        );
        assert(res.status === 200, `expected 200 at offset=${offset}, got ${res.status}`);
        const data = await res.json();
        if (total === null && typeof data.total === "number") {
          total = data.total;
        }
        const records = Array.isArray(data.records) ? data.records : [];
        assert(records.length > 0, `voc records page offset=${offset} returned empty`);
        allRecords.push(...records);
        offset += records.length;
        if (total !== null && allRecords.length >= total) break;
        if (records.length < pageSize) break;
      }
      assert(
        total === EXPECTED_VOC_CANONICAL_RECORDS,
        `expected voc records total=${EXPECTED_VOC_CANONICAL_RECORDS}, got ${total}`,
      );
      assert(
        allRecords.length === EXPECTED_VOC_CANONICAL_RECORDS,
        `expected fetched ${EXPECTED_VOC_CANONICAL_RECORDS} voc records, got ${allRecords.length}`,
      );
      const seenIds = new Set();
      const hooks = [];
      for (const [idx, record] of allRecords.entries()) {
        assert(record && typeof record === "object", `record[${idx}] invalid`);
        const id = String(record.canonical_id || "");
        assert(id.length > 0, `record[${idx}] missing canonical_id`);
        assert(!seenIds.has(id), `duplicate canonical_id ${id}`);
        seenIds.add(id);
        const pain =
          typeof record.pain_mechanism_criterion === "string"
            ? record.pain_mechanism_criterion.trim()
            : "";
        const hook =
          typeof record.reusable_hook_3s === "string"
            ? record.reusable_hook_3s.trim()
            : "";
        assert(pain.length > 0, `record ${id} pain_mechanism_criterion empty`);
        assert(hook.length > 0, `record ${id} reusable_hook_3s empty`);
        for (const phrase of VOC_TEMPLATE_BANNED_PHRASES) {
          assert(
            !pain.includes(phrase),
            `record ${id} pain_mechanism_criterion contains template phrase: ${phrase}`,
          );
          assert(
            !hook.includes(phrase),
            `record ${id} reusable_hook_3s contains template phrase: ${phrase}`,
          );
        }
        const summaryText = `${pain} ${hook}`;
        assert(
          !VOC_SUMMARY_BANNED_JARGON.test(summaryText),
          `record ${id} summary contains banned jargon: ${summaryText}`,
        );
        hooks.push(hook);
      }
      const uniqueHooks = new Set(hooks);
      assert(
        uniqueHooks.size === allRecords.length,
        `reusable_hook_3s unique=${uniqueHooks.size} != records=${allRecords.length}`,
      );
      return `records=${allRecords.length}, unique_hooks=${uniqueHooks.size}, zero template phrases`;
    },
  );

  await check(
    "GET /api/trend-workbench/virals/summary + mechanisms/F1 -> plain labels, 3-act stages, natural hooks/comments",
    async () => {
      const summaryRes = await fetch(`${BASE_URL}/api/trend-workbench/virals/summary`, {
        headers: { Cookie: cookieHeader },
      });
      assert(summaryRes.status === 200, `expected 200, got ${summaryRes.status}`);
      const summary = await summaryRes.json();
      const mechanisms = Array.isArray(summary.mechanisms) ? summary.mechanisms : [];
      assert(mechanisms.length > 0, "virals summary mechanisms empty");
      for (const [idx, mechanism] of mechanisms.entries()) {
        const name = String(mechanism?.name || mechanism?.cluster_id || `mechanism[${idx}]`);
        const difficultyLabel =
          typeof mechanism?.difficulty_label === "string"
            ? mechanism.difficulty_label.trim()
            : "";
        const recommendationLabel =
          typeof mechanism?.recommendation_label === "string"
            ? mechanism.recommendation_label.trim()
            : "";
        assert(
          difficultyLabel.length > 0,
          `mechanism ${name} missing difficulty_label`,
        );
        assert(
          recommendationLabel.length > 0,
          `mechanism ${name} missing recommendation_label`,
        );
        const summaryText =
          typeof mechanism?.summary === "string" ? mechanism.summary.trim() : "";
        assert(summaryText.length > 0, `mechanism ${name} summary empty`);
        assert(
          !VOC_SUMMARY_BANNED_JARGON.test(summaryText),
          `mechanism ${name} summary contains banned jargon: ${summaryText}`,
        );
        if (typeof mechanism?.status_label === "string" && mechanism.status_label.trim()) {
          assert(
            !VOC_SUMMARY_BANNED_JARGON.test(mechanism.status_label),
            `mechanism ${name} status_label contains banned jargon: ${mechanism.status_label}`,
          );
        }
      }
      const f1 = mechanisms.find((entry) => {
        const id = String(entry?.cluster_id || entry?.family_id || entry?.id || "").toUpperCase();
        return id === "F1";
      });
      assert(f1, "virals summary missing F1 mechanism");

      const detailRes = await fetch(`${BASE_URL}/api/trend-workbench/virals/mechanisms/F1`, {
        headers: { Cookie: cookieHeader },
      });
      assert(detailRes.status === 200, `expected 200, got ${detailRes.status}`);
      const detail = await detailRes.json();
      const threeAct = Array.isArray(detail.three_act_structure)
        ? detail.three_act_structure
        : [];
      const stages = threeAct.map((segment) => String(segment?.stage || "").trim());
      assert(
        stages.length === 3,
        `F1 three_act_structure expected 3 segments, got ${stages.length}`,
      );
      assert(
        JSON.stringify(stages) ===
          JSON.stringify(["0-3 秒怎么抓人", "3-15 秒怎么讲痛点", "15-30 秒怎么给方案"]),
        `F1 three_act_structure stages mismatch: ${stages.join("/")}`,
      );

      const reps = Array.isArray(detail.representative_videos)
        ? detail.representative_videos
        : [];
      assert(reps.length > 0, "F1 representative_videos empty");
      for (const [idx, video] of reps.entries()) {
        const hook =
          typeof video?.hook_3s_suggestion === "string"
            ? video.hook_3s_suggestion.trim()
            : "";
        assert(hook.length > 0, `F1 representative_videos[${idx}] hook_3s_suggestion empty`);
        assert(
          !hook.includes("为视觉锚点"),
          `F1 representative_videos[${idx}] hook_3s_suggestion contains template: ${hook}`,
        );
        assert(
          !VOC_SUMMARY_BANNED_JARGON.test(hook),
          `F1 representative_videos[${idx}] hook_3s_suggestion contains banned jargon`,
        );
      }

      const comments = Array.isArray(detail.linked_comments) ? detail.linked_comments : [];
      assert(comments.length > 0, "F1 linked_comments empty");
      for (const [idx, comment] of comments.entries()) {
        const text = typeof comment?.text === "string" ? comment.text.trim() : "";
        assert(text.length > 0, `F1 linked_comments[${idx}] text empty`);
        if (typeof comment?.resonance_criterion === "string") {
          assert(
            !VOC_SUMMARY_BANNED_JARGON.test(comment.resonance_criterion),
            `F1 linked_comments[${idx}] resonance_criterion contains banned jargon`,
          );
        }
      }
      return `mechanisms=${mechanisms.length}, F1 stages=3 exact, reps=${reps.length}, comments=${comments.length}`;
    },
  );

  await check(
    "GET /api/trend-workbench/overview -> direct-display text plain (no banned jargon)",
    async () => {
      const res = await fetch(`${BASE_URL}/api/trend-workbench/overview`, {
        headers: { Cookie: cookieHeader },
      });
      assert(res.status === 200, `expected 200, got ${res.status}`);
      const data = await res.json();
      const displayStrings = collectOverviewDisplayStrings(data);
      assert(displayStrings.length > 0, "overview direct-display strings empty");
      const hits = displayStrings.filter((text) =>
        OVERVIEW_DISPLAY_BANNED_JARGON.test(text),
      );
      assert(
        hits.length === 0,
        `overview direct-display text contains banned jargon: ${hits.slice(0, 3).join(" | ")}`,
      );
      return `display_strings=${displayStrings.length}, zero banned jargon`;
    },
  );

  await check("GET /api/trend-workbench/briefs + md export -> 200", async () => {
    const res = await fetch(`${BASE_URL}/api/trend-workbench/briefs`, {
      headers: { Cookie: cookieHeader },
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const data = await res.json();
    const items = data.items || data.briefs || [];
    assert(
      items.length >= EXPECTED_BRIEFS_MIN,
      `expected >=${EXPECTED_BRIEFS_MIN} briefs, got ${items.length}`,
    );
    const firstId = items[0]?.id;
    assert(firstId, "first brief id missing");
    const expRes = await fetch(
      `${BASE_URL}/api/trend-workbench/briefs/${firstId}/export?format=md`,
      { headers: { Cookie: cookieHeader } },
    );
    assert(expRes.status === 200, `expected md export 200, got ${expRes.status}`);
    const md = await expRes.text();
    assert(md.trim().length > 20, "markdown export body too short");
    return `briefs=${items.length}, md_export=200 (${md.length} chars)`;
  });

  await check("GET /api/trend-workbench/drafts -> >=3 drafts", async () => {
    const res = await fetch(`${BASE_URL}/api/trend-workbench/drafts`, {
      headers: { Cookie: cookieHeader },
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const data = await res.json();
    const items = data.items || data.drafts || [];
    assert(
      items.length >= EXPECTED_DRAFTS_MIN,
      `expected >=${EXPECTED_DRAFTS_MIN} drafts, got ${items.length}`,
    );
    return `drafts=${items.length}`;
  });

  await check("GET /api/trend-workbench/sources/registry -> offline/restricted 自适应门禁", async () => {
    const res = await fetch(`${BASE_URL}/api/trend-workbench/sources/registry`, {
      headers: { Cookie: cookieHeader },
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const data = await res.json();
    const gate = data.runtime_gate || {};
    const networkMode = gate.network_mode;
    observedNetworkMode = networkMode;
    assert(
      networkMode === "offline" || networkMode === "restricted",
      `expected network_mode=offline|restricted, got ${networkMode}`,
    );
    assert(
      gate.total_collectors === EXPECTED_TOTAL_COLLECTORS,
      `expected total_collectors=${EXPECTED_TOTAL_COLLECTORS}, got ${gate.total_collectors}`,
    );
    assert(
      gate.offline_collectors_count === EXPECTED_OFFLINE_COLLECTORS,
      `expected offline_collectors_count=${EXPECTED_OFFLINE_COLLECTORS}, got ${gate.offline_collectors_count}`,
    );
    assert(
      gate.policy_blocked_collectors_count ===
        gate.total_collectors - gate.allowed_collectors_count,
      `policy_blocked_collectors_count mismatch: allowed=${gate.allowed_collectors_count}, blocked=${gate.policy_blocked_collectors_count}, total=${gate.total_collectors}`,
    );
    assert(
      gate.snapshot_volumes_ready_count === 2 && gate.snapshot_volumes_total_count === 2,
      `expected snapshot volumes 2/2, got ${gate.snapshot_volumes_ready_count}/${gate.snapshot_volumes_total_count}`,
    );
    const metric = (data.metrics || []).find(
      (item) => item.key === "offline_deterministic_collectors",
    );
    assert(
      metric && metric.numerator === EXPECTED_OFFLINE_COLLECTORS && metric.denominator === EXPECTED_TOTAL_COLLECTORS,
      `offline_deterministic_collectors metric mismatch: ${JSON.stringify(metric && { n: metric.numerator, d: metric.denominator })}`,
    );
    verifyEnvHygiene(data);
    verifyPhase2Hygiene(data);

    const phase2 = data.phase2_live_engines;
    const engines = Array.isArray(phase2.engines) ? phase2.engines : [];
    const engineMap = new Map(engines.map((entry) => [entry.provider, entry]));
    assert(
      ["tikhub", "exa", "monid"].every((provider) => engineMap.has(provider)),
      `phase2_live_engines missing providers: ${engines.map((e) => e.provider).join(",")}`,
    );

    if (networkMode === "restricted") {
      assert(
        observedSchemaHead === EXPECTED_SCHEMA_HEAD,
        `restricted mode requires schema_head=${EXPECTED_SCHEMA_HEAD}, got ${observedSchemaHead}`,
      );
      assert(
        gate.allowed_collectors_count >= EXPECTED_OFFLINE_COLLECTORS,
        `restricted allowed_collectors_count too low: ${gate.allowed_collectors_count}`,
      );
      assert(
        phase2.active_topic_provider !== "offline",
        `restricted mode requires active_topic_provider != offline, got ${phase2.active_topic_provider}`,
      );
      for (const provider of ["tikhub", "exa", "monid"]) {
        const engine = engineMap.get(provider);
        assert(
          engine.key_configured === true,
          `restricted mode requires ${provider} key_configured=true`,
        );
        assert(
          engine.state !== "unconfigured" && engine.state !== "offline_blocked",
          `restricted mode requires ${provider} ready, got state=${engine.state}`,
        );
      }
      return `network_mode=restricted, schema_head=${observedSchemaHead}, active_provider=${phase2.active_topic_provider}, allowed=${gate.allowed_collectors_count}/${gate.total_collectors}, engines=tikhub/exa/monid ready, env_var_statuses boolean-only, zero secret leak`;
    }

    assert(
      observedSchemaHead === EXPECTED_SCHEMA_HEAD,
      `offline mode schema_head mismatch: ${observedSchemaHead}`,
    );
    assert(
      gate.allowed_collectors_count === EXPECTED_OFFLINE_COLLECTORS,
      `expected allowed_collectors_count=${EXPECTED_OFFLINE_COLLECTORS}, got ${gate.allowed_collectors_count}`,
    );
    return `network_mode=${gate.network_mode}, offline=${gate.offline_collectors_count}/${gate.total_collectors}, snapshots=2/2, env_var_statuses boolean-only, phase2_live_engines zero secret leak`;
  });

  await check("GET /api/trend-workbench/sources/telemetry?window_days=7 -> 200 + v4.0 遥测契约 + 零密钥泄漏", async () => {
    const res = await fetch(
      `${BASE_URL}/api/trend-workbench/sources/telemetry?window_days=7`,
      { headers: { Cookie: cookieHeader } },
    );
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const data = await res.json();
    assert(
      typeof data.workspace_id === "string" && data.workspace_id.length > 0,
      "telemetry workspace_id missing",
    );
    assert(data.window_days === 7, `expected window_days=7, got ${data.window_days}`);
    assert(
      typeof data.generated_at === "string" && data.generated_at.length > 0,
      "telemetry generated_at missing",
    );
    const kpis = data.hero_kpis;
    assert(kpis && typeof kpis === "object", "telemetry hero_kpis missing");
    for (const field of [
      "today_total_calls",
      "succeeded_count",
      "failed_count",
      "cached_or_skipped_count",
      "quota_usage_pct",
      "daily_call_cap",
      "today_cost_usd",
      "daily_cost_cap_usd",
      "avg_cost_usd",
    ]) {
      assert(
        typeof kpis[field] === "number" && Number.isFinite(kpis[field]),
        `telemetry hero_kpis.${field} invalid: ${JSON.stringify(kpis[field])}`,
      );
    }
    assert(
      Array.isArray(kpis.hourly_sparkline) && kpis.hourly_sparkline.length === 12,
      `expected 12 hourly_sparkline buckets, got ${Array.isArray(kpis.hourly_sparkline) ? kpis.hourly_sparkline.length : "non-array"}`,
    );
    assert(
      Array.isArray(data.usage_heatmap) && data.usage_heatmap.length === 168,
      `expected 168 usage_heatmap cells (7x24), got ${Array.isArray(data.usage_heatmap) ? data.usage_heatmap.length : "non-array"}`,
    );
    assert(
      Array.isArray(data.channel_health_timeline) &&
        data.channel_health_timeline.length === 5,
      `expected 5 channel_health_timeline rows, got ${Array.isArray(data.channel_health_timeline) ? data.channel_health_timeline.length : "non-array"}`,
    );
    for (const row of data.channel_health_timeline) {
      assert(
        Array.isArray(row?.slots) && row.slots.length === 28,
        `channel ${row?.channel_key} expected 28 slots, got ${Array.isArray(row?.slots) ? row.slots.length : "non-array"}`,
      );
    }
    assert(
      Array.isArray(data.provider_distribution) &&
        data.provider_distribution.length === 3,
      `expected 3 provider_distribution rows, got ${Array.isArray(data.provider_distribution) ? data.provider_distribution.length : "non-array"}`,
    );
    assert(Array.isArray(data.recent_events), "telemetry recent_events must be array");
    const snakeCaseLabelRe = /\b[a-z]+_[a-z0-9_]+\b/;
    for (const [idx, event] of data.recent_events.entries()) {
      const opLabel =
        typeof event?.operation_label === "string" ? event.operation_label.trim() : "";
      assert(
        opLabel.length > 0,
        `telemetry recent_events[${idx}].operation_label empty`,
      );
      assert(
        !snakeCaseLabelRe.test(opLabel),
        `telemetry recent_events[${idx}].operation_label contains snake_case: ${JSON.stringify(opLabel)}`,
      );
      const statusDetail =
        typeof event?.status_detail === "string" ? event.status_detail.trim() : "";
      assert(
        statusDetail.length > 0,
        `telemetry recent_events[${idx}].status_detail empty`,
      );
      assert(
        !/http_402/i.test(statusDetail) &&
          !statusDetail.includes("HTTP 402 · http_402"),
        `telemetry recent_events[${idx}].status_detail contains raw http_402: ${JSON.stringify(statusDetail)}`,
      );
    }
    verifyTelemetryZeroSecrets(data);
    return `window_days=${data.window_days}, today_calls=${kpis.today_total_calls}/${kpis.daily_call_cap}, heatmap=168, timeline=5x28, providers=3, recent_events=${data.recent_events.length}, events_hygiene=ok, zero secrets`;
  });

  await check("GET /api/topic-radar/items -> restricted 实网母婴词条含非空 sample_posts", async () => {
    if (observedNetworkMode !== "restricted") {
      return "offline mode skipped (no live_* items required)";
    }
    const res = await fetch(`${BASE_URL}/api/topic-radar/items?limit=500`, {
      headers: { Cookie: cookieHeader },
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const data = await res.json();
    const items = Array.isArray(data) ? data : data.items || [];
    const liveMotherBaby = items.filter((item) => {
      const origin = String(item.data_origin || "");
      const posts = Array.isArray(item.sample_posts) ? item.sample_posts : [];
      return (
        origin.startsWith("live_") &&
        item.category_line === "mother_baby" &&
        posts.length > 0 &&
        posts.some((post) => post && typeof post === "object" && (post.title || post.id))
      );
    });
    assert(
      liveMotherBaby.length > 0,
      "restricted mode requires at least one mother_baby item with data_origin=live_* and non-empty sample_posts",
    );
    const origins = [...new Set(liveMotherBaby.map((item) => item.data_origin))].join("/");
    const sampleTotal = liveMotherBaby.reduce((sum, item) => sum + item.sample_posts.length, 0);
    return `live mother_baby items=${liveMotherBaby.length}, origins=${origins}, sample_posts=${sampleTotal}`;
  });

  await checkV5Endpoints(cookieHeader);

  await check("POST /api/auth/logout -> 204 with Secure Max-Age=0 cookie", async () => {
    const res = await fetch(`${BASE_URL}/api/auth/logout`, {
      method: "POST",
      redirect: "manual",
      headers: { Cookie: cookieHeader },
    });
    assert(res.status === 204, `expected 204, got ${res.status}`);
    const setCookies = parseSetCookie(res.headers);
    const accessCookie = findCookie(setCookies, "access_token");
    assert(accessCookie, "logout did not clear access_token cookie");
    assert(/Max-Age=0/i.test(accessCookie), "logout cookie missing Max-Age=0");
    assert(/Secure/i.test(accessCookie), "logout cookie missing Secure");
    return "204 + Secure Max-Age=0";
  });

  const failed = results.filter((item) => !item.pass);
  process.stdout.write(
    `\nSummary: ${results.length - failed.length}/${results.length} checks passed.\n`,
  );
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((error) => {
  process.stderr.write(`Verifier crashed: ${error instanceof Error ? error.stack : error}\n`);
  process.exit(1);
});
