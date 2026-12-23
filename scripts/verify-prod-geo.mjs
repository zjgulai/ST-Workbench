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

const EXPECTED_LEGACY_SCHEMA_HEAD = "202612220074";
const EXPECTED_PHASE2_SCHEMA_HEAD = "202612230075";
const EXPECTED_SCHEMA_HEAD = EXPECTED_PHASE2_SCHEMA_HEAD;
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

// topic_radar_excel.py 的 EXCEL_DROPDOWN_ENUMS 与实导文件核验：
// 7 条标准 DataValidation 下拉规则（覆盖 D/E/F/G/H/K/L 列）。
const EXPECTED_DATA_VALIDATION_COLUMNS = ["D", "E", "F", "G", "H", "K", "L"];
const EXPECTED_DATA_VALIDATION_COUNT = EXPECTED_DATA_VALIDATION_COLUMNS.length;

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

function extractZipEntry(buf, targetSuffix) {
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
  throw new Error(`ZIP entry not found: ${targetSuffix}`);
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

  await check("Unauth GET /dashboard -> 404 (no redirect)", async () => {
    const res = await fetch(`${BASE_URL}/dashboard`, {
      redirect: "manual",
      headers: { Accept: "text/html" },
    });
    assert(res.status === 404, `expected 404, got ${res.status}`);
    assert(!res.headers.get("location"), "must not redirect to /login");
    return "HTTP 404";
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

  await check("GET /api/health -> schema_head 自适应校验", async () => {
    const res = await fetch(`${BASE_URL}/api/health`, { headers: { Cookie: cookieHeader } });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const data = await res.json();
    const schema = data.schema_head ?? data.schema ?? "";
    observedSchemaHead = schema;
    assert(
      schema === EXPECTED_LEGACY_SCHEMA_HEAD || schema === EXPECTED_PHASE2_SCHEMA_HEAD,
      `expected schema_head in [${EXPECTED_LEGACY_SCHEMA_HEAD}, ${EXPECTED_PHASE2_SCHEMA_HEAD}], got ${schema}`,
    );
    return `schema_head=${schema}`;
  });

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

  await check("GET /api/topic-radar/analytics/summary -> total 232+ + EU matrix", async () => {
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
    return `total=${data.total}, countries=${countries.join("/")}`;
  });

  await check("GET /api/topic-radar/items/export?format=xlsx -> 15 cols + 7 条标准 DataValidation 下拉规则（覆盖 D/E/F/G/H/K/L 列）", async () => {
    const res = await fetch(`${BASE_URL}/api/topic-radar/items/export?format=xlsx`, {
      headers: { Cookie: cookieHeader },
    });
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    assert(buf.length > 1000, `xlsx payload too small: ${buf.length}`);
    assert(buf[0] === 0x50 && buf[1] === 0x4b, "missing PK zip header");
    const sheet = extractZipEntry(buf, "xl/worksheets/sheet1.xml").data.toString("utf8");
    const decoded = decodeXmlEntities(sheet);

    const headerCells = [...decoded.matchAll(/<c r="([A-O])1"[^>]*>.*?<t[^>]*>(.*?)<\/t>/g)].map(
      (m) => m[2],
    );
    assert(
      headerCells.length === EXPECTED_XLSX_COLUMNS.length,
      `expected 15 header columns, got ${headerCells.length}`,
    );
    EXPECTED_XLSX_COLUMNS.forEach((column, idx) => {
      assert(
        headerCells[idx] === column,
        `column ${idx + 1} expected ${column}, got ${headerCells[idx]}`,
      );
    });

    const dvElements = sheet.match(/<dataValidation\b/g) || [];
    const dvCountAttr = sheet.match(/<dataValidations\s+count="(\d+)"/);
    assert(dvCountAttr, "dataValidations count attribute missing");
    assert(
      Number(dvCountAttr[1]) === EXPECTED_DATA_VALIDATION_COUNT,
      `dataValidations count="${dvCountAttr[1]}" expected ${EXPECTED_DATA_VALIDATION_COUNT}`,
    );
    assert(
      dvElements.length === EXPECTED_DATA_VALIDATION_COUNT,
      `expected ${EXPECTED_DATA_VALIDATION_COUNT} <dataValidation> elements, got ${dvElements.length}`,
    );
    const sqrefs = [...sheet.matchAll(/<dataValidation\b[^>]*sqref="([^"]+)"/g)].map(
      (m) => m[1],
    );
    const columns = sqrefs.map((sqref) => sqref.replace(/2:.*$/, ""));
    assert(
      JSON.stringify(columns) === JSON.stringify(EXPECTED_DATA_VALIDATION_COLUMNS),
      `expected DataValidation columns ${EXPECTED_DATA_VALIDATION_COLUMNS.join(",")}, got ${columns.join(",")}`,
    );
    return `PK ok, ${headerCells.length} cols, ${dvElements.length} DataValidation (${columns.join("/")})`;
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
    return `canonical_records=${canonical}, g7_status=${data.g7_status}, FC=${fcCount}`;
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
        observedSchemaHead === EXPECTED_PHASE2_SCHEMA_HEAD,
        `restricted mode requires schema_head=${EXPECTED_PHASE2_SCHEMA_HEAD}, got ${observedSchemaHead}`,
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
      observedSchemaHead === EXPECTED_LEGACY_SCHEMA_HEAD ||
        observedSchemaHead === EXPECTED_PHASE2_SCHEMA_HEAD,
      `offline mode schema_head mismatch: ${observedSchemaHead}`,
    );
    assert(
      gate.allowed_collectors_count === EXPECTED_OFFLINE_COLLECTORS,
      `expected allowed_collectors_count=${EXPECTED_OFFLINE_COLLECTORS}, got ${gate.allowed_collectors_count}`,
    );
    return `network_mode=${gate.network_mode}, offline=${gate.offline_collectors_count}/${gate.total_collectors}, snapshots=2/2, env_var_statuses boolean-only, phase2_live_engines zero secret leak`;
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
