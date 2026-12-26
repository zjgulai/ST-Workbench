import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  batchClassifyTopicRadarItems,
  buildTopicRadarExportPath,
  parseBatchClassifyResponse,
  type AnalyticsSummary,
  type TopicRadarItem,
} from "../lib/api/topic-radar.ts";
import {
  formatCandidateSourceLabel,
  formatEnglishRef,
  formatProductLineLabel,
  formatVolumeUnitLabel,
  platformNativeCaliber,
  resolveItemEnglishRef,
  resolveItemProductLineLabel,
  resolveStatCaliber,
} from "../lib/topic-radar.ts";
import {
  buildMcTriageProgressView,
  buildPlatformNativeSummaryRows,
  buildProductLineMatrixView,
  formatMcTriageFeedback,
  platformNativeTitle,
} from "../lib/topic-radar-analytics.ts";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(TEST_DIR, "..");

async function readSource(...parts: string[]): Promise<string> {
  return readFile(path.join(SRC_DIR, ...parts), "utf8");
}

function makeItem(
  overrides: Partial<TopicRadarItem> = {},
): TopicRadarItem {
  return {
    id: "item-1",
    workspace_id: "ws-1",
    profile_id: null,
    platform: "instagram",
    platform_code: "IG",
    locale: "de-DE",
    category_line: "mother_baby",
    word_type: "product",
    keyword: "#StillenMama",
    hashtag_display: "#StillenMama",
    normalized_key: "stillenmama",
    seed_keyword: "StillenMama",
    source_type: "direct_input",
    status: "candidate",
    auto_update_enabled: false,
    top_n: 20,
    primary_volume: 1200,
    primary_unit: "post_count",
    secondary_volume: 0,
    secondary_unit: "",
    heat_score: 0,
    heat_delta: null,
    raw_metrics: {},
    last_task_run_id: null,
    last_raw_record_id: null,
    last_collected_at: "2026-12-22T08:00:00Z",
    next_scheduled_at: null,
    last_collection_status: null,
    collection_revision: 1,
    query_max_results: 8,
    meaning_zh: "哺乳",
    heat_trend: "稳定",
    country_code: "DE",
    stat_caliber: null,
    tag_type: "产品词",
    applicable_categories: [],
    target_audiences: [],
    relevance_level: "中",
    usage_priority: "P1重点推荐",
    marketing_channels: [],
    owner_name: null,
    data_origin: "live_hybrid",
    created_at: "2026-12-20T08:00:00Z",
    updated_at: "2026-12-22T08:00:00Z",
    ...overrides,
  } as TopicRadarItem;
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

test("Wave 2 batch classify sends mc_action and rejects incomplete responses", async () => {
  const valid = parseBatchClassifyResponse({
    updated_count: 1,
    items: [makeItem({ id: "item-1" })],
  });
  assert.equal(valid.updated_count, 1);
  assert.equal(valid.items.length, 1);

  assert.throws(
    () => parseBatchClassifyResponse({ updated_count: 1 }),
    { message: /字段不完整/ },
  );
  assert.throws(
    () => parseBatchClassifyResponse({ items: [] }),
    { message: /字段不完整/ },
  );

  const requests: Array<{ url: string; init?: RequestInit; body: unknown }> = [];
  await withMockFetch(
    async (input, init) => {
      requests.push({
        url: String(input),
        init,
        body:
          typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
      });
      return new Response(JSON.stringify({ updated_count: 1, items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    async () => {
      const response = await batchClassifyTopicRadarItems({
        item_ids: ["item-1"],
        mc_action: "retain_only",
        owner_name: "林岚",
      });
      assert.equal(response.updated_count, 1);
    },
  );
  assert.equal(requests.length, 1);
  assert.ok(
    requests[0]?.url.endsWith("/api/topic-radar/items/batch-classify"),
  );
  assert.equal(requests[0]?.init?.method, "POST");
  assert.deepEqual(requests[0]?.body, {
    item_ids: ["item-1"],
    mc_action: "retain_only",
    owner_name: "林岚",
  });

  await withMockFetch(
    async () =>
      new Response(JSON.stringify({ updated_count: 1 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    async () => {
      await assert.rejects(
        () =>
          batchClassifyTopicRadarItems({
            item_ids: ["item-1"],
            mc_action: "exclude",
          }),
        { message: /字段不完整/ },
      );
    },
  );

  const exportPath = buildTopicRadarExportPath(
    { product_line: "服纺(P1)" },
    "xlsx",
    { include_seo_cols: true },
  );
  const exportUrl = new URL(`http://local${exportPath}`);
  assert.equal(exportUrl.searchParams.get("include_seo_cols"), "true");
  assert.equal(exportUrl.searchParams.get("product_line"), "服纺(P1)");
});

test("Wave 2 helpers map source labels, product lines, native calibers and units", () => {
  assert.equal(formatCandidateSourceLabel("import"), "SEO 词表转化");
  assert.equal(formatCandidateSourceLabel("profile_exploration"), "档案采集");
  assert.equal(formatCandidateSourceLabel("manual"), "社区拓词");
  assert.equal(formatCandidateSourceLabel("direct_input"), "手工导入");
  assert.equal(formatCandidateSourceLabel("unknown"), "未测");
  assert.equal(formatCandidateSourceLabel(null), "未测");

  assert.equal(platformNativeCaliber("IG"), "帖子量");
  assert.equal(platformNativeCaliber("TT"), "浏览量");
  assert.equal(platformNativeCaliber("YT"), "视频量");
  assert.equal(platformNativeCaliber("FB"), "其他");
  assert.equal(
    resolveStatCaliber(makeItem({ platform: "youtube", stat_caliber: null })),
    "视频量",
  );
  assert.equal(
    resolveStatCaliber(makeItem({ platform: "tiktok", stat_caliber: null })),
    "浏览量",
  );

  assert.equal(formatProductLineLabel("吸奶器"), "吸奶器(P0)");
  assert.equal(formatProductLineLabel("喂养(P0)"), "喂养(P0)");
  assert.equal(formatProductLineLabel("服纺(P1)"), "服纺(P1)");
  assert.equal(formatProductLineLabel(null), "未标注");
  assert.equal(
    resolveItemProductLineLabel(makeItem({ product_line: "家纺与出行" })),
    "家纺与出行(P1)",
  );
  assert.equal(
    resolveItemProductLineLabel(makeItem({ product_line: null })),
    "未标注",
  );

  assert.equal(formatEnglishRef(null), "未标注");
  assert.equal(formatEnglishRef("  Breast Pump  "), "Breast Pump");
  assert.equal(
    resolveItemEnglishRef(makeItem({ english_ref: null })),
    "未标注",
  );
  assert.equal(
    resolveItemEnglishRef(makeItem({ english_ref: "Wearable Pump" })),
    "Wearable Pump",
  );

  assert.equal(formatVolumeUnitLabel("帖子量"), "帖");
  assert.equal(formatVolumeUnitLabel("视频量"), "条视频");
  assert.equal(formatVolumeUnitLabel("浏览量"), "次播放");
  assert.equal(formatVolumeUnitLabel("其他"), "");
});

test("Wave 2 analytics helpers build matrix, triage progress and native platform rows", () => {
  const summary = {
    total: 12,
    product_line_country_matrix: {
      product_lines: [
        {
          value: "吸奶器(P0)",
          priority: "P0",
          sub_categories: ["吸奶器", "乳房按摩仪"],
        },
        {
          value: "喂养(P0)",
          priority: "P0",
          sub_categories: ["奶瓶清洗机", "奶瓶消毒机", "暖奶器"],
        },
        {
          value: "婴幼儿(P0)",
          priority: "P0",
          sub_categories: ["婴儿监视器", "白噪音机", "吸鼻器"],
        },
        {
          value: "服纺(P1)",
          priority: "P1",
          sub_categories: ["哺乳内衣", "吸奶器内衣", "托腹带", "瑜伽球"],
        },
        {
          value: "家纺与出行(P1)",
          priority: "P1",
          sub_categories: ["婴儿背带", "孕妇枕", "婴儿推车"],
        },
      ],
      countries: ["UK", "FR", "DE", "IT", "ES", "PL", "Global"],
      rows: [
        {
          country_code: "UK",
          cells: [
            {
              product_line: "吸奶器(P0)",
              retained_count: 5,
              monitored_count: 2,
              pending_count: 1,
              status: "covered",
            },
            {
              product_line: "喂养(P0)",
              retained_count: 0,
              monitored_count: 0,
              pending_count: 3,
              status: "thin",
            },
            {
              product_line: "服纺(P1)",
              retained_count: 0,
              monitored_count: 0,
              pending_count: 0,
              status: "gap",
            },
          ],
        },
        { country_code: "DE", cells: [] },
      ],
    },
    mc_triage_progress: {
      lines: [
        {
          product_line: "吸奶器(P0)",
          priority: "P0",
          total_count: 10,
          retained_count: 6,
          monitored_count: 3,
          pending_count: 2,
        },
        {
          product_line: "喂养(P0)",
          priority: "P0",
          total_count: 8,
          retained_count: 4,
          monitored_count: 1,
          pending_count: 3,
        },
        {
          product_line: "婴幼儿(P0)",
          priority: "P0",
          total_count: 4,
          retained_count: 2,
          monitored_count: 1,
          pending_count: 2,
        },
        {
          product_line: "服纺(P1)",
          priority: "P1",
          total_count: 3,
          retained_count: 1,
          monitored_count: 0,
          pending_count: 2,
        },
        {
          product_line: "家纺与出行(P1)",
          priority: "P1",
          total_count: 2,
          retained_count: 1,
          monitored_count: 1,
          pending_count: 0,
        },
      ],
      total_count: 27,
      retained_count: 14,
      monitored_count: 6,
      pending_count: 9,
    },
    platform_caliber_breakdown: {
      dataset: "platform_caliber_breakdown",
      total: 12,
      min_n: 3,
      network_mode: "offline",
      groups: [],
      caliber_boundary_note: "",
      platforms: [
        {
          platform_code: "IG",
          platform: "instagram",
          display_name: "Instagram",
          primary_caliber: "帖子量",
          collection_mode: "auto_offline",
          boundary_note: "IG 原生口径",
          count: 5,
          measured_count: 4,
          median: 120,
          rising_trend_count: 2,
          p0_p1_count: 3,
          manual_count: 0,
          sample_views_median: null,
        },
        {
          platform_code: "TT",
          platform: "tiktok",
          display_name: "TikTok",
          primary_caliber: "浏览量",
          collection_mode: "auto_offline",
          boundary_note: "TT 原生口径",
          count: 4,
          measured_count: 4,
          median: 5000,
          rising_trend_count: 1,
          p0_p1_count: 2,
          manual_count: 0,
          sample_views_median: null,
        },
        {
          platform_code: "YT",
          platform: "youtube",
          display_name: "YouTube",
          primary_caliber: "视频量",
          collection_mode: "auto_offline",
          boundary_note: "YT 原生口径",
          count: 3,
          measured_count: 2,
          median: 7,
          rising_trend_count: 1,
          p0_p1_count: 2,
          manual_count: 0,
          sample_views_median: 9000,
        },
        {
          platform_code: "FB",
          platform: "facebook",
          display_name: "Facebook",
          primary_caliber: "其他",
          collection_mode: "manual_only",
          boundary_note: "FB 手工维护",
          count: 2,
          measured_count: 0,
          median: null,
          rising_trend_count: 0,
          p0_p1_count: 1,
          manual_count: 2,
          sample_views_median: null,
        },
      ],
    },
  } as unknown as AnalyticsSummary;

  const matrix = buildProductLineMatrixView(summary);
  assert.ok(matrix);
  assert.equal(matrix.productLines.length, 5);
  assert.equal(matrix.countries.length, 7);
  assert.deepEqual(matrix.productLines[0]?.subCategories, [
    "吸奶器",
    "乳房按摩仪",
  ]);
  const ukRow = matrix.rows.find((row) => row.countryCode === "UK");
  assert.ok(ukRow);
  const retainedCell = ukRow.cells.find(
    (cell) => cell.productLineBase === "吸奶器",
  );
  assert.equal(retainedCell?.retainedCount, 5);
  assert.equal(retainedCell?.monitoredCount, 2);
  assert.equal(retainedCell?.isGap, false);
  const gapCell = ukRow.cells.find(
    (cell) => cell.productLineBase === "服纺",
  );
  assert.equal(gapCell?.isGap, true);
  assert.equal(gapCell?.hasCell, true);
  const pendingCell = ukRow.cells.find(
    (cell) => cell.productLineBase === "喂养",
  );
  assert.equal(pendingCell?.isGap, false);
  assert.equal(pendingCell?.status, "thin");
  const deRow = matrix.rows.find((row) => row.countryCode === "DE");
  assert.equal(
    deRow?.cells.every((cell) => cell.hasCell === false),
    true,
  );
  assert.equal(buildProductLineMatrixView(null), null);
  assert.equal(
    buildProductLineMatrixView({ total: 1 } as unknown as AnalyticsSummary),
    null,
  );

  const progress = buildMcTriageProgressView(summary);
  assert.equal(progress.hasData, true);
  assert.equal(progress.rows.length, 5);
  const pumpProgress = progress.rows.find(
    (row) => row.productLineBase === "吸奶器",
  );
  assert.equal(pumpProgress?.totalCount, 10);
  assert.equal(pumpProgress?.retainedCount, 6);
  assert.equal(pumpProgress?.monitoredCount, 3);
  assert.equal(pumpProgress?.pendingCount, 2);
  assert.equal(pumpProgress?.retainedRatio, 0.6);
  const missingProgress = buildMcTriageProgressView({
    total: 1,
  } as unknown as AnalyticsSummary);
  assert.equal(missingProgress.hasData, false);
  assert.equal(missingProgress.rows.length, 5);
  assert.equal(
    missingProgress.rows.every((row) => row.retainedCount === null),
    true,
  );

  const platformRows = buildPlatformNativeSummaryRows(summary, undefined);
  assert.deepEqual(
    platformRows.map((row) => row.platformCode),
    ["IG", "TT", "YT", "FB"],
  );
  assert.equal(platformNativeTitle("IG"), "IG（帖子量）");
  assert.equal(platformNativeTitle("TT"), "TT（视频浏览量）");
  assert.equal(platformNativeTitle("YT"), "YT（视频量 + 播放量参考）");
  assert.equal(platformNativeTitle("FB"), "FB（存量手工维护）");
  const ig = platformRows.find((row) => row.platformCode === "IG");
  const tt = platformRows.find((row) => row.platformCode === "TT");
  const yt = platformRows.find((row) => row.platformCode === "YT");
  const fb = platformRows.find((row) => row.platformCode === "FB");
  assert.equal(ig?.count, 5);
  assert.equal(ig?.median, 120);
  assert.equal(ig?.risingTrendCount, 2);
  assert.equal(ig?.hasData, true);
  assert.equal(tt?.primaryCaliber, "浏览量");
  assert.equal(tt?.median, 5000);
  assert.equal(yt?.primaryCaliber, "视频量");
  assert.equal(yt?.sampleViewsMedian, 9000);
  assert.equal(fb?.manualCount, 2);
  const missingPlatforms = buildPlatformNativeSummaryRows(
    {
      total: 1,
      platform_caliber_breakdown: {
        dataset: "platform_caliber_breakdown",
        total: 1,
        min_n: 3,
        network_mode: "offline",
        groups: [],
        caliber_boundary_note: "",
      },
    } as unknown as AnalyticsSummary,
    undefined,
  );
  assert.equal(missingPlatforms.length, 4);
  assert.equal(
    missingPlatforms.every(
      (row) => row.hasData === false && row.count === null && row.median === null,
    ),
    true,
  );
  assert.match(
    formatMcTriageFeedback("retain_monitor", 2),
    /2.*重点监测/,
  );
  assert.match(formatMcTriageFeedback("retain_only", 2), /仅保留/);
  assert.match(formatMcTriageFeedback("exclude", 2), /剔除/);
  assert.match(formatMcTriageFeedback("retain_monitor", 0), /未更新/);
});

test("Wave 2 UI components wire v4.0 Powertools analytics, candidate triage queue, resizable drawer and SEO import FSM", async () => {
  const analyticsSource = await readSource(
    "components",
    "topic-radar",
    "analytics-panel.tsx",
  );
  for (const expected of [
    "DiscreteMatrixHeatmap",
    "DonutDistributionCard",
    "覆盖矩阵",
    "各品线 MC 人工筛选与重点监测进度",
    "各社媒平台原生口径统计（不跨平台混加）",
    "onOpenSeoImport",
    "去清零待筛池",
    "/topic-radar?view=candidates",
  ]) {
    assert.ok(analyticsSource.includes(expected), `analytics missing: ${expected}`);
  }
  assert.equal(
    /linear-gradient|radial-gradient|<svg[\s>]|<canvas[\s>]/.test(analyticsSource),
    false,
  );

  const candidateSource = await readSource(
    "components",
    "topic-radar",
    "candidate-pool.tsx",
  );
  for (const expected of [
    "各品线 MC 待筛候选池",
    "品线 MC 负责人",
    "保留+监测",
    "仅保留",
    "剔除",
    "onOpenDrawer",
    "mc_action",
    "retain_monitor",
    "retain_only",
    "exclude",
    "useTriageCommandQueue",
    "UndoToastBar",
    "formatCandidateSourceLabel",
    "resolveDataOrigin",
    "formatDataOrigin",
  ]) {
    assert.ok(candidateSource.includes(expected), `candidate pool missing: ${expected}`);
  }

  const drawerSource = await readSource(
    "components",
    "topic-radar",
    "hashtag-drawer.tsx",
  );
  for (const expected of [
    "ResizableDrawer",
    'storageKey="st_hashtag_drawer_width"',
    "defaultWidth={460}",
    "minWidth={380}",
    "maxWidth={680}",
    "VolumeDeltaPulse",
    "热门原帖参考（Top 3）",
    "sanitizeSamplePosts(item?.sample_posts ?? [], 3)",
    "所属品线",
    "功能/场景细分",
    "英语翻译参考",
    "使用优先级",
    "品线 MC 负责人",
    "D10StateBoundary",
  ]) {
    assert.ok(drawerSource.includes(expected), `drawer missing: ${expected}`);
  }

  const seoSource = await readSource(
    "components",
    "topic-radar",
    "seo-import-modal.tsx",
  );
  for (const expected of [
    "initialCountry",
    "initialCountryCode",
    "initialProductLine",
    "setDefaultCountry(resolvedInitialCountry)",
    "setDefaultProductLine(resolvedInitialProductLine)",
    "seoImportMachine",
    "SpringSegmentedTabs",
    "parseSeoKeywords",
    "commitSeoKeywords",
    "file_base64",
  ]) {
    assert.ok(seoSource.includes(expected), `seo modal missing: ${expected}`);
  }

  const pageSource = await readSource(
    "app",
    "(workbench)",
    "topic-radar",
    "page.tsx",
  );
  for (const expected of [
    "onOpenSeoImport",
    "onOpenDrawer={openDrawer}",
    "initialCountryCode",
    "initialProductLine",
    "include_seo_cols",
    "SpringSegmentedTabs",
  ]) {
    assert.ok(pageSource.includes(expected), `page missing: ${expected}`);
  }
});
