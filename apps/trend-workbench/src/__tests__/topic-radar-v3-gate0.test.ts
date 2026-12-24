import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildTopicRadarExportPath,
  buildTopicRadarItemQuery,
  commitSeoKeywords,
  downloadTopicRadarExport,
  normalizeSeoKeywordCandidate,
  parseSeoKeywordCommitResponse,
  parseSeoKeywordParseResponse,
  parseSeoKeywords,
  type SeoKeywordCandidate,
  type SeoKeywordCommitResponse,
  type SeoKeywordParseResponse,
} from "../lib/api/topic-radar.ts";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(TEST_DIR, "..");

function makeCandidate(
  overrides: Partial<SeoKeywordCandidate> = {},
): SeoKeywordCandidate {
  return {
    hashtag: "#Brustpumpeäöüß",
    keyword: "Bottle Washer Keyword",
    seo_seed_keyword: "Bottle Washer Keyword",
    country_code: "DE",
    locale: "de-DE",
    product_line: "喂养(P0)",
    sub_category: "奶瓶清洗机",
    sub_scenario: "免手洗消毒",
    word_type: "product",
    tag_type: "产品词",
    english_ref: "Bottle Washer",
    meaning_zh: "德国 · 奶瓶清洗机 (Bottle Washer)",
    usage_priority: "P0必须使用",
    applicable_categories: ["奶瓶清洗机"],
    platforms: ["instagram", "youtube"],
    ...overrides,
  };
}

function makeParseResponse(): SeoKeywordParseResponse {
  return {
    candidates: [makeCandidate()],
    total_rows: 1,
    parsed_count: 1,
    skipped_count: 0,
    warnings: [],
    detected_headers: ["国家", "品线", "细分品类"],
    source_format: "text",
  };
}

function makeCommitResponse(): SeoKeywordCommitResponse {
  return {
    items_created: 2,
    items_updated: 1,
    items_skipped: 0,
    runs: [
      {
        task_run_id: "run-1",
        task_id: "task-1",
        source_id: "source-1",
        platform: "instagram",
        keyword: "Bottle Washer Keyword",
        status: "success",
        records_count: 3,
        error_message: null,
        raw_record_ids: ["raw-1"],
      },
    ],
    collect_mode: "live_now",
    live_batch_capped: false,
    max_live_batch_limit: 10,
  };
}

async function withMockFetch<T>(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  action: () => Promise<T>,
): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = handler as typeof fetch;
  try {
    return await action();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("frontend SEO candidate normalization preserves backend fields without placeholders", () => {
  const normalized = normalizeSeoKeywordCandidate(makeCandidate());
  assert.equal(normalized.country_code, "DE");
  assert.equal(normalized.locale, "de-DE");
  assert.equal(normalized.product_line, "喂养(P0)");
  assert.equal(normalized.sub_category, "奶瓶清洗机");
  assert.equal(normalized.sub_scenario, "免手洗消毒");
  assert.equal(normalized.english_ref, "Bottle Washer");
  assert.equal(normalized.seo_seed_keyword, "Bottle Washer Keyword");
  assert.deepEqual(normalized.applicable_categories, ["奶瓶清洗机"]);
  assert.deepEqual(normalized.platforms, ["instagram", "youtube"]);
  assert.equal(normalized.keyword, "Bottle Washer Keyword");

  const unknown = normalizeSeoKeywordCandidate(
    makeCandidate({
      country_code: null,
      product_line: null,
      sub_category: null,
      sub_scenario: null,
      english_ref: null,
      platforms: [],
      applicable_categories: [],
    }),
    {
      country_code: "PL",
      product_line: "服纺(P1)",
      english_ref: "Nursing Bra",
      fallback_platforms: ["instagram", "youtube", "tiktok"],
    },
  );
  assert.equal(unknown.country_code, "PL");
  assert.equal(unknown.product_line, "服纺(P1)");
  assert.equal(unknown.english_ref, "Nursing Bra");
  assert.equal(unknown.sub_scenario, null);
  assert.deepEqual(unknown.platforms, ["instagram", "youtube", "tiktok"]);

  const missing = normalizeSeoKeywordCandidate(
    makeCandidate({
      product_line: null,
      english_ref: null,
    }),
  );
  assert.equal(missing.product_line, null);
  assert.equal(missing.english_ref, null);
});

test("frontend parseSeoKeywords sends JSON contract and rejects malformed responses", async () => {
  const requests: Array<{ url: string; init?: RequestInit; body: unknown }> = [];
  const parseResponse = makeParseResponse();

  await withMockFetch(
    async (input, init) => {
      requests.push({
        url: String(input),
        init,
        body:
          typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
      });
      return new Response(JSON.stringify(parseResponse), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    async () => {
      const textResult = await parseSeoKeywords({
        raw_text: "国家\t品线\t细分品类\nDE\t喂养(P0)\t奶瓶清洗机",
      });
      assert.equal(textResult.parsed_count, 1);
      assert.equal(textResult.candidates[0]?.country_code, "DE");
      assert.deepEqual(textResult.detected_headers, ["国家", "品线", "细分品类"]);

      const fileResult = await parseSeoKeywords({
        file_base64: "UEsDBBQ=",
        filename: "seo.xlsx",
      });
      assert.equal(fileResult.candidates[0]?.hashtag, "#Brustpumpeäöüß");
    },
  );

  assert.equal(requests.length, 2);
  assert.ok(
    requests[0]?.url.endsWith("/api/topic-radar/seo-keywords/parse"),
  );
  assert.equal(requests[0]?.init?.method, "POST");
  assert.deepEqual(requests[0]?.body, {
    raw_text: "国家\t品线\t细分品类\nDE\t喂养(P0)\t奶瓶清洗机",
  });
  assert.deepEqual(requests[1]?.body, {
    file_base64: "UEsDBBQ=",
    filename: "seo.xlsx",
  });

  assert.throws(() => parseSeoKeywordParseResponse({ candidates: [] }), {
    message: /解析结果字段不完整/,
  });

  await withMockFetch(
    async () =>
      new Response(JSON.stringify({ candidates: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    async () => {
      await assert.rejects(
        () => parseSeoKeywords({ raw_text: "any" }),
        { kind: "invalid_response" },
      );
    },
  );
});

test("frontend commitSeoKeywords keeps real response contract and surfaces errors", async () => {
  const requests: Array<{ url: string; init?: RequestInit; body: unknown }> = [];
  const commitResponse = makeCommitResponse();
  const candidate = normalizeSeoKeywordCandidate(makeCandidate());

  await withMockFetch(
    async (input, init) => {
      requests.push({
        url: String(input),
        init,
        body:
          typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
      });
      return new Response(JSON.stringify(commitResponse), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    async () => {
      const result = await commitSeoKeywords({
        candidates: [candidate],
        collect_mode: "live_now",
      });
      assert.deepEqual(result, commitResponse);
    },
  );

  assert.equal(requests.length, 1);
  assert.ok(
    requests[0]?.url.endsWith("/api/topic-radar/seo-keywords/commit"),
  );
  const sent = requests[0]?.body as Record<string, unknown>;
  assert.equal(sent.collect_mode, "live_now");
  const sentCandidates = sent.candidates as Array<Record<string, unknown>>;
  assert.equal(sentCandidates[0]?.country_code, "DE");
  assert.equal(sentCandidates[0]?.product_line, "喂养(P0)");
  assert.equal(sentCandidates[0]?.seo_seed_keyword, "Bottle Washer Keyword");
  assert.equal(sentCandidates[0]?.english_ref, "Bottle Washer");

  assert.throws(() => parseSeoKeywordCommitResponse({ count: 3 }), {
    message: /入库结果字段不完整/,
  });
  assert.throws(
    () =>
      parseSeoKeywordCommitResponse({
        ...commitResponse,
        items_created: undefined,
      }),
    { message: /入库结果字段不完整/ },
  );
  assert.throws(
    () =>
      parseSeoKeywordCommitResponse({
        ...commitResponse,
        runs: [{ task_run_id: "fake" }],
      }),
    { message: /实时查询结果字段不完整/ },
  );

  await withMockFetch(
    async () =>
      new Response(JSON.stringify({ count: 1 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    async () => {
      await assert.rejects(
        () =>
          commitSeoKeywords({
            candidates: [candidate],
            collect_mode: "defer",
          }),
        { kind: "invalid_response" },
      );
    },
  );

  await withMockFetch(
    async () =>
      new Response(
        JSON.stringify({
          detail: {
            code: "daily_quota_reached",
            provider: "tikhub",
            message: "TikHub 已达今日调用上限",
          },
        }),
        { status: 429, headers: { "content-type": "application/json" } },
      ),
    async () => {
      await assert.rejects(
        () =>
          commitSeoKeywords({
            candidates: [candidate],
            collect_mode: "live_now",
          }),
        (error: unknown) => {
          assert.equal((error as { status?: number }).status, 429);
          assert.equal((error as { kind?: string }).kind, "quota_reached");
          return true;
        },
      );
    },
  );
});

test("frontend export paths support product_line filter and 19/15 column compatibility", async () => {
  const defaultPath = buildTopicRadarExportPath(
    { product_line: "服纺(P1)" },
    "csv",
  );
  const defaultUrl = new URL(`http://local${defaultPath}`);
  assert.equal(defaultUrl.pathname, "/api/topic-radar/items/export");
  assert.equal(defaultUrl.searchParams.get("format"), "csv");
  assert.equal(defaultUrl.searchParams.get("product_line"), "服纺(P1)");
  assert.equal(defaultUrl.searchParams.get("include_seo_cols"), null);

  const path19 = buildTopicRadarExportPath(
    { product_line: "服纺(P1)" },
    "csv",
    { include_seo_cols: true },
  );
  const url19 = new URL(`http://local${path19}`);
  assert.equal(url19.searchParams.get("include_seo_cols"), "true");
  assert.equal(url19.searchParams.get("product_line"), "服纺(P1)");

  const path15 = buildTopicRadarExportPath(
    { include_seo_cols: false },
    "csv",
  );
  assert.equal(
    new URL(`http://local${path15}`).searchParams.get("include_seo_cols"),
    "false",
  );

  const listQuery = buildTopicRadarItemQuery({
    product_line: "服纺(P1)",
    include_seo_cols: true,
  });
  assert.equal(listQuery.get("product_line"), "服纺(P1)");
  assert.equal(listQuery.has("include_seo_cols"), false);

  const requested: string[] = [];
  await withMockFetch(
    async (input) => {
      requested.push(String(input));
      return new Response("Hashtag,标签含义\n", {
        status: 200,
        headers: {
          "content-type": "text/csv",
          "content-disposition": 'attachment; filename="europe-19.csv"',
        },
      });
    },
    async () => {
      const outcome = await downloadTopicRadarExport(
        { product_line: "服纺(P1)" },
        "csv",
        { include_seo_cols: true },
      );
      assert.equal(outcome.filename, "europe-19.csv");
    },
  );
  assert.equal(requested.length, 1);
  const downloadUrl = new URL(`http://local${requested[0]}`);
  assert.equal(downloadUrl.searchParams.get("include_seo_cols"), "true");
  assert.equal(downloadUrl.searchParams.get("product_line"), "服纺(P1)");
});

test("frontend SEO import modal removes fake commit fallback and uses JSON file payload", async () => {
  const modalSource = await readFile(
    path.join(SRC_DIR, "components", "topic-radar", "seo-import-modal.tsx"),
    "utf8",
  );
  assert.ok(modalSource.includes("normalizeSeoKeywordCandidate"));
  assert.ok(modalSource.includes("file_base64: base64"));
  assert.ok(modalSource.includes("filename: file.name"));
  assert.ok(!modalSource.includes("runParse(base64)"));
  assert.ok(!modalSource.includes("setRawText(base64)"));
  assert.ok(!modalSource.includes("rawResponse.count"));
  assert.ok(!modalSource.includes(": candidates.length"));
  assert.ok(modalSource.includes("response.items_created"));
  assert.ok(modalSource.includes("response.collect_mode !== mode"));
  assert.ok(modalSource.includes("failedRuns"));
  assert.ok(modalSource.includes("live_batch_capped"));
  assert.ok(modalSource.includes("max_live_batch_limit"));
  assert.ok(modalSource.includes("细分品类"));
  assert.ok(modalSource.includes("核心SEO词"));
});
