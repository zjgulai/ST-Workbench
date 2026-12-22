import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  buildProfileThemeSubmission,
  buildTopicRadarExportPath,
  buildTopicRadarExportQuery,
  buildTopicRadarQuery,
  formatHeatDelta,
  formatHeatScore,
  formatNumber,
  localeLabel,
  normalizeKeywordPreview,
  parseKeywordInput,
  platformLabel,
  selectAllIds,
  shortId,
  statusLabel,
  toggleSelectedId,
  wordTypeLabel,
} from "./topic-radar.ts";

test("parseKeywordInput preserves native characters and dedupes", () => {
  const parsed = parseKeywordInput(
    "#Haarpflege\nSérum visage, CRÈME brûlée; #Haarpflege\n  Straße  ",
  );
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.keywords, [
    "#Haarpflege",
    "Sérum visage",
    "CRÈME brûlée",
    "Straße",
  ]);
});

test("parseKeywordInput rejects hash-only terms and empty input", () => {
  const hashOnly = parseKeywordInput("#\n#   ");
  assert.equal(hashOnly.keywords.length, 0);
  assert.equal(hashOnly.errors.length, 2);

  const empty = parseKeywordInput("  \n , ");
  assert.equal(empty.keywords.length, 0);
  assert.ok(empty.errors.length > 0);
});

test("normalizeKeywordPreview mirrors safe dedupe key without stripping diacritics", () => {
  assert.equal(normalizeKeywordPreview("  #Schönheitspflege "), "schönheitspflege");
  assert.equal(normalizeKeywordPreview("Straße"), "straße");
  assert.equal(normalizeKeywordPreview("Crème   Brûlée"), "crème brûlée");
});

test("buildTopicRadarQuery only includes non-empty filters and pagination", () => {
  const query = buildTopicRadarQuery({
    locale: "DE-de",
    platform: "instagram",
    category_line: "",
    word_type: undefined,
    status: "candidate",
    q: " Haar ",
    sort: "heat_desc",
    limit: 20,
    offset: 40,
  });
  const params = new URLSearchParams(query);
  assert.equal(params.get("locale"), "DE-de");
  assert.equal(params.get("platform"), "instagram");
  assert.equal(params.has("category_line"), false);
  assert.equal(params.has("word_type"), false);
  assert.equal(params.get("q"), "Haar");
  assert.equal(params.get("limit"), "20");
  assert.equal(params.get("offset"), "40");

  const noPagination = buildTopicRadarQuery(
    { locale: "FR-fr", limit: 50, offset: 10 },
    { includePagination: false },
  );
  assert.equal(new URLSearchParams(noPagination).has("limit"), false);
  assert.equal(new URLSearchParams(noPagination).has("offset"), false);
});

test("export mirrors active filters, omits pagination and never invents a status", () => {
  const query = buildTopicRadarExportQuery(
    {
      platform: "tiktok",
      locale: "ES-es",
      q: "cuidado",
      limit: 50,
      offset: 100,
    },
    "csv",
  );
  const params = new URLSearchParams(query);
  assert.equal(params.has("status"), false);
  assert.equal(params.get("format"), "csv");
  assert.equal(params.has("limit"), false);
  assert.equal(params.has("offset"), false);

  const explicit = buildTopicRadarExportQuery({ status: "candidate" }, "json");
  assert.equal(new URLSearchParams(explicit).get("status"), "candidate");

  assert.match(
    buildTopicRadarExportPath({ locale: "DE-de" }, "json"),
    /^\/api\/topic-radar\/items\/export\?format=json&locale=DE-de$/,
  );
});

test("formatting helpers cover numbers, heat delta and labels", () => {
  assert.equal(formatNumber(1234567), "1,234,567");
  assert.equal(formatHeatScore(87.346), "87.35");
  assert.equal(formatHeatDelta(null), "—");
  assert.equal(formatHeatDelta(12.5), "+12.50");
  assert.equal(formatHeatDelta(-3.2), "-3.20");
  assert.equal(platformLabel("youtube"), "YouTube");
  assert.equal(localeLabel("FR-fr"), "法国 · 法语");
  assert.equal(wordTypeLabel("selling_point"), "功能卖点");
  assert.equal(statusLabel("monitored"), "重点监测");
  assert.equal(shortId("1234567890"), "12345678…");
});

test("selection helpers do not mutate input sets", () => {
  const original = new Set<string>(["a"]);
  const added = toggleSelectedId(original, "b");
  assert.deepEqual(Array.from(original), ["a"]);
  assert.deepEqual(Array.from(added).sort(), ["a", "b"]);
  const removed = toggleSelectedId(added, "a");
  assert.deepEqual(Array.from(removed), ["b"]);

  assert.deepEqual(Array.from(selectAllIds(["x", "y"], true)).sort(), ["x", "y"]);
  assert.equal(selectAllIds(["x", "y"], false).size, 0);
});

test("profile theme submission payload preserves native inputs", () => {
  assert.deepEqual(
    buildProfileThemeSubmission(["k1", "k2"], ["instagram", "tiktok"], 15, false),
    {
      platforms: ["instagram", "tiktok"],
      theme_keys: ["k1", "k2"],
      top_n: 15,
      auto_update_enabled: false,
    },
  );
});

test("topic radar page is wired to backend APIs, not static mock arrays", () => {
  const pagePath = fileURLToPath(
    new URL("../app/topic-radar/page.tsx", import.meta.url),
  );
  const source = readFileSync(pagePath, "utf8");
  assert.match(source, /fetchTopicRadarItems/);
  assert.match(source, /submitKeywordBatch/);
  assert.match(source, /submitProfileExploration/);
  assert.match(source, /downloadTopicRadarExport/);
  assert.match(source, /runTopicRadarScheduler/);
  assert.doesNotMatch(source, /MOCK_/);
  assert.doesNotMatch(source, /mockItems/);
});
