import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

import {
  buildTopicRadarItemQuery,
  type AnalyticsSummary,
  type SocialSeedParseResponse,
  type TopicRadarItem,
} from "../lib/api/topic-radar.ts";
import {
  extractInitialFiltersFromSearch,
  resolveThreeStateVolumeDisplay,
} from "../lib/topic-radar.ts";
import {
  DISCOVERY_TRACK_OPTIONS,
  V5_CORE_PRODUCT_LINES,
  V5_SUBCATEGORIES,
  WORKING_MOMS_SCENE_TAG,
  buildV5FilterQuerySuffix,
  formatDiscoveryTrack,
  formatTransportModeLabel,
  mergeV5SubcategoryOptions,
  resolveLocalValidationSummary,
  resolveV5DrawerDetails,
  sanitizeSamplePostLink,
  scrubV5VisibleCopy,
  summarizeSocialSeedParse,
} from "../lib/topic-radar-v5.ts";
import type { SourcesTelemetryResponse } from "../lib/api/providers.ts";
import type { Phase2LiveEngines } from "../lib/api/trend-workbench.ts";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));
const readSrc = (...parts: string[]): string =>
  readFileSync(path.join(SRC_DIR, ...parts), "utf8");

function makeTopicItem(overrides: Partial<TopicRadarItem> = {}): TopicRadarItem {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    workspace_id: "22222222-2222-4222-8222-222222222222",
    profile_id: null,
    platform: "instagram",
    platform_code: "IG",
    locale: "fr-FR",
    category_line: "mother_baby",
    word_type: "product",
    keyword: "tirelait",
    hashtag_display: "#tirelait",
    normalized_key: "tirelait",
    seed_keyword: "tire-lait",
    source_type: "import",
    status: "candidate",
    auto_update_enabled: false,
    top_n: 20,
    primary_volume: 0,
    primary_unit: "posts",
    secondary_volume: 0,
    secondary_unit: "avg_engagement",
    heat_score: 0,
    heat_delta: null,
    raw_metrics: {},
    last_task_run_id: null,
    last_raw_record_id: null,
    last_collected_at: null,
    next_scheduled_at: null,
    last_collection_status: null,
    collection_revision: 1,
    query_max_results: 20,
    country_code: "FR",
    stat_caliber: "帖子量",
    data_origin: "offline_fixture",
    created_at: "2026-12-29T00:00:00Z",
    updated_at: "2026-12-29T00:00:00Z",
    ...overrides,
  };
}

function makeBaseTelemetry(
  overrides: Partial<SourcesTelemetryResponse> = {},
): SourcesTelemetryResponse {
  return {
    workspace_id: "22222222-2222-4222-8222-222222222222",
    window_days: 7,
    generated_at: "2026-12-29T12:00:00Z",
    hero_kpis: {
      today_total_calls: 10,
      succeeded_count: 8,
      failed_count: 2,
      cached_or_skipped_count: 0,
      quota_usage_pct: 5.0,
      daily_call_cap: 200,
      today_cost_usd: 0.05,
      daily_cost_cap_usd: 5.0,
      avg_cost_usd: 0.005,
      hourly_sparkline: Array.from({ length: 12 }, () => 0),
    },
    usage_heatmap: [],
    channel_health_timeline: [],
    provider_distribution: [],
    recent_events: [],
    ...overrides,
  };
}

type DualChannelSummaryShape = {
  modeLabel: string;
  modeDotColorVar: string;
  fallbackCount: number;
  summaryNote: string;
  channels: Array<{
    channelId: string;
    totalCallsText: string;
    successRateText: string;
    avgLatencyText: string;
    totalCostText: string;
    balanceText: string;
    noteText: string;
  }>;
};

type TelemetryHelpersModule = {
  buildDualChannelSummary: (
    telemetry: SourcesTelemetryResponse | null | undefined,
    phase2Engines: Phase2LiveEngines | null | undefined,
  ) => DualChannelSummaryShape;
};

let cachedTelemetryHelpers: Promise<TelemetryHelpersModule> | null = null;

function loadTelemetryHelpers(): Promise<TelemetryHelpersModule> {
  if (!cachedTelemetryHelpers) {
    cachedTelemetryHelpers = (async () => {
      const filePath = path.join(SRC_DIR, "components", "sources", "sources-telemetry-helpers.ts");
      const source = readFileSync(filePath, "utf8");
      const transpiled = ts.transpileModule(source, {
        fileName: filePath,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          verbatimModuleSyntax: false,
        },
      }).outputText;
      const rewrite = (spec: string, targetRel: string, text: string): string =>
        text.replaceAll(`"${spec}"`, `"${pathToFileURL(path.join(SRC_DIR, targetRel)).href}"`);
      let rewritten = rewrite("@/lib/trend-workbench", "lib/trend-workbench.ts", transpiled);
      rewritten = rewrite("@/lib/topic-radar-phase2", "lib/topic-radar-phase2.ts", rewritten);
      rewritten = rewrite("@/lib/text-sanitize", "lib/text-sanitize.ts", rewritten);
      const encoded = Buffer.from(rewritten, "utf8").toString("base64");
      return (await import(`data:text/javascript;base64,${encoded}`)) as TelemetryHelpersModule;
    })();
  }
  return cachedTelemetryHelpers;
}

const FORBIDDEN_UI_TOKENS = [
  "实网",
  "离线",
  "话题雷达",
  "/api/",
  String.fromCodePoint(0x2014),
  "TIKHUB_API_KEY",
  "MONID_API_KEY",
  "EXA_API_KEY",
  "auto_direct",
  "direct_only",
  "monid_proxy_first",
  "auto_fallback_monid",
] as const;

function assertNoForbiddenUiLeak(text: string, context: string): void {
  for (const token of FORBIDDEN_UI_TOKENS) {
    assert.equal(text.includes(token), false, `${context} leaked "${token}"`);
  }
}

test("Wave 4 v5: summarizeSocialSeedParse aggregates sheets, Working Moms, variants, line/category breakdown and quota", () => {
  const response: SocialSeedParseResponse = {
    candidates: [
      { product_line: "吸奶器(P0)", sub_category: "吸奶器", scene_tag: WORKING_MOMS_SCENE_TAG, needs_market_variant: false },
      { product_line: "吸奶器(P0)", sub_category: "乳房按摩仪", scene_tag: WORKING_MOMS_SCENE_TAG, needs_market_variant: true },
      { canonical_product_line: "喂养(P0)", sub_scenario: "奶瓶清洗机", needs_market_variant: true },
      { product_line: "服纺(P1)", sub_category: "哺乳内衣_实网测试" },
    ],
    sheet_summaries: [
      { sheet_name: "吸奶器", total_rows: 10, parsed_count: 2, skipped_count: 0 },
      { sheet_name: "喂养", total_rows: 5, parsed_count: 1, skipped_count: 0 },
      { sheet_name: "说明页", total_rows: 2, parsed_count: 0, skipped_count: 2, skipped: true },
    ],
    total_rows: 17,
    parsed_count: 4,
    skipped_count: 2,
    warnings: [],
    detected_headers: ["关键词"],
    source_format: "xlsx",
    quota_estimate: {
      total_platform_pairs: 12,
      p0_platform_pairs: 9,
      existing_in_workspace_count: 3,
      remaining_daily_calls: 150,
      network_mode: "restricted",
    },
  };

  const summary = summarizeSocialSeedParse(response);
  assert.equal(summary.sheetCount, 3);
  assert.equal(summary.activeSheetCount, 2);
  assert.equal(summary.skippedSheetCount, 1);
  assert.equal(summary.workingMomsCount, 2);
  assert.equal(summary.variantPendingCount, 2);
  assert.equal(summary.totalPlatformPairs, 12);
  assert.equal(summary.p0PlatformPairs, 9);
  assert.equal(summary.remainingDailyCalls, 150);
  assert.equal(summary.existingCount, 3);
  assert.deepEqual(summary.lineBreakdown[0], { label: "吸奶器(P0)", count: 2 });
  assert.equal(summary.categoryBreakdown.some((entry) => entry.label.includes("实网")), false);

  const emptySummary = summarizeSocialSeedParse({
    candidates: [],
    sheet_summaries: [],
    total_rows: 0,
    parsed_count: 0,
    skipped_count: 0,
    warnings: [],
    detected_headers: [],
    source_format: "csv",
    quota_estimate: null,
  });
  assert.equal(emptySummary.sheetCount, 1);
  assert.equal(emptySummary.activeSheetCount, 1);
  assert.equal(emptySummary.skippedSheetCount, 0);
  assert.equal(emptySummary.totalPlatformPairs, 0);
  assert.equal(emptySummary.p0PlatformPairs, 0);
});

test("Wave 4 v5: dual-mode social import, expand modal, and wide-table export UI hooks stay wired cleanly", () => {
  const modal = readSrc("components", "topic-radar", "seo-import-modal.tsx");
  for (const required of [
    'title="导入社媒词表"',
    "上传社媒词表 (.xlsx / .csv)",
    "飞书表格 / SEO 词表粘贴",
    "parseSocialSeeds",
    "commitSocialSeeds",
    "social-seed-import-panel",
    "social-seed-upload-btn",
    "social-seed-commit-btn",
    "三平台泛化组合",
    "今日剩余额度",
  ]) {
    assert.ok(modal.includes(required), `seo-import-modal missing: ${required}`);
  }

  const expandModal = readSrc("components", "topic-radar", "social-expand-modal.tsx");
  for (const required of [
    "TK 两年爆款聚合",
    "业务词三平台共现泛化",
    "欧站 6 国本土变体校验",
    "social-expand-estimate-btn",
    "social-expand-confirm-btn",
    "预估调用与费用",
    "确认发起实时扩词",
    "buildTkPayload(true)",
    "buildTkPayload(false)",
  ]) {
    assert.ok(expandModal.includes(required), `social-expand-modal missing: ${required}`);
  }
  assert.equal(formatTransportModeLabel("auto_direct"), "直连优先");
  assert.equal(formatTransportModeLabel("monid_proxy_first"), "备用通道");
  assert.equal(formatTransportModeLabel("auto_fallback_monid"), "备用通道");

  const ioModals = readSrc("components", "topic-radar", "import-export-modals.tsx");
  assert.ok(ioModals.includes("export-v5-wide-xlsx-btn"));
  assert.ok(ioModals.includes("导出 v5 完整候选池大宽表 (.xlsx)"));

  const page = readSrc("app", "(workbench)", "topic-radar", "page.tsx");
  for (const required of [
    "open-social-import-btn",
    "open-social-expand-btn",
    "menu-export-v5-wide-xlsx-btn",
    "从 SEO 词表生成标签",
  ]) {
    assert.ok(page.includes(required), `topic-radar/page.tsx missing: ${required}`);
  }
});

test("Wave 4 v5: resolveThreeStateVolumeDisplay enforces honest green/blue/gray dots without green 0 帖", () => {
  const liveDisplay = resolveThreeStateVolumeDisplay(
    makeTopicItem({
      data_origin: "live_tikhub",
      live_verification_state: "live_with_volume",
      primary_volume: 342620,
      secondary_volume: 420,
    }),
  );
  assert.equal(liveDisplay.state, "live_with_volume");
  assert.equal(liveDisplay.dotVar, "var(--dot-healthy)");
  assert.equal(liveDisplay.badgeLabel, "实时验量");
  assert.match(liveDisplay.primaryText, /342,620\s*帖/);
  assert.notEqual(liveDisplay.primaryText.trim(), "0 帖");

  const sampleDisplay = resolveThreeStateVolumeDisplay(
    makeTopicItem({
      data_origin: "live_tikhub",
      live_verification_state: "live_sample_only",
      primary_volume: 0,
      source_video_count: 14,
      sample_posts: [{ id: "p1", title: "Post 1", like_count: 80, comment_count: 20 }],
    }),
  );
  assert.equal(sampleDisplay.state, "live_sample_only");
  assert.equal(sampleDisplay.dotVar, "var(--dot-info)");
  assert.equal(sampleDisplay.badgeLabel, "样本窗口");
  assert.equal(sampleDisplay.primaryText, "共现 14 帖");
  assert.notEqual(sampleDisplay.dotVar, "var(--dot-healthy)");
  assert.notEqual(sampleDisplay.primaryText.trim(), "0 帖");

  const degraded = resolveThreeStateVolumeDisplay(
    makeTopicItem({
      data_origin: "live_tikhub",
      live_verification_state: "live_with_volume",
      primary_volume: 0,
      sample_posts: [
        { id: "p1", title: "Post 1", like_count: 10, comment_count: 5 },
        { id: "p2", title: "Post 2", like_count: 20, comment_count: 10 },
      ],
    }),
  );
  assert.equal(degraded.state, "live_sample_only");
  assert.equal(degraded.dotVar, "var(--dot-info)");
  assert.equal(degraded.badgeLabel, "样本窗口");
  assert.equal(degraded.primaryText, "共现 2 帖");

  const pendingDisplay = resolveThreeStateVolumeDisplay(
    makeTopicItem({ data_origin: "offline_fixture", primary_volume: 0, source_video_count: 0, sample_posts: [] }),
  );
  assert.equal(pendingDisplay.state, "pending_live");
  assert.equal(pendingDisplay.dotVar, "var(--dot-neutral)");
  assert.equal(pendingDisplay.badgeLabel, "待首次核查");

  const manualDisplay = resolveThreeStateVolumeDisplay(
    makeTopicItem({ platform: "facebook", data_origin: "manual_import", primary_volume: 0, manual_maintenance: true }),
  );
  assert.equal(manualDisplay.state, "pending_live");
  assert.equal(manualDisplay.dotVar, "var(--dot-neutral)");
  assert.equal(manualDisplay.badgeLabel, "手工维护");
});

test("Wave 4 v5: Working Moms / needs_market_variant query serialization, 21 subcategories and Chinese discovery tracks", () => {
  assert.equal(V5_CORE_PRODUCT_LINES.length, 5);
  assert.equal(V5_SUBCATEGORIES.length, 21);
  assert.equal(new Set(V5_SUBCATEGORIES).size, 21);

  const merged = mergeV5SubcategoryOptions([
    { value: "吸奶器", label: "吸奶器" },
    { value: "自定义品类", label: "自定义品类" },
  ]);
  assert.equal(merged.length, 22);
  assert.equal(merged.filter((item) => item.value === "吸奶器").length, 1);

  assert.deepEqual(
    DISCOVERY_TRACK_OPTIONS.map((item) => item.value),
    [
      "business_seed",
      "tk_category_2y_top_videos",
      "ig_post_expansion",
      "yt_video_expansion",
      "tt_keyword_expansion",
      "cross_market_variant",
      "offline_seed",
    ],
  );
  for (const option of DISCOVERY_TRACK_OPTIONS) {
    assertNoForbiddenUiLeak(option.label, `track ${option.value}`);
    assert.equal(option.label.includes("_"), false);
  }
  assert.equal(formatDiscoveryTrack(""), "业务原表");
  assert.equal(formatDiscoveryTrack("tk_category_2y_top_videos"), "TK 两年爆款");
  assert.equal(formatDiscoveryTrack("unknown_track_xyz"), "未标注");

  const filters = {
    scene_tag: WORKING_MOMS_SCENE_TAG,
    needs_market_variant: true,
    discovery_track: "tk_category_2y_top_videos",
    reference_market: "US",
    source_search_keyword: "tire lait",
  };
  const params = buildTopicRadarItemQuery(filters);
  assert.equal(params.get("scene_tag"), "Working Moms");
  assert.equal(params.get("needs_market_variant"), "true");
  assert.equal(params.get("discovery_track"), "tk_category_2y_top_videos");
  assert.equal(params.get("reference_market"), "US");
  assert.equal(params.get("source_search_keyword"), "tire lait");
  assert.deepEqual(buildV5FilterQuerySuffix(filters), {
    scene_tag: "Working Moms",
    needs_market_variant: "true",
    discovery_track: "tk_category_2y_top_videos",
    reference_market: "US",
    source_search_keyword: "tire lait",
  });
  assert.equal(buildTopicRadarItemQuery({ needs_market_variant: false }).get("needs_market_variant"), "false");

  const parsed = extractInitialFiltersFromSearch(
    "?scene_tag=Working+Moms&needs_market_variant=true&discovery_track=tk_category_2y_top_videos&reference_market=US&source_search_keyword=tire+lait",
  );
  assert.equal(parsed.filters.scene_tag, "Working Moms");
  assert.equal(parsed.filters.needs_market_variant, true);
  assert.equal(parsed.filters.discovery_track, "tk_category_2y_top_videos");
  assert.equal(parsed.filters.reference_market, "US");
  assert.equal(parsed.filters.source_search_keyword, "tire lait");
  assert.equal(extractInitialFiltersFromSearch("?discovery_track=bogus_enum").filters.discovery_track, undefined);

  const filtersSrc = readSrc("components", "topic-radar", "topic-radar-filters.tsx");
  for (const required of [
    "preset-working-moms-btn",
    "preset-needs-variant-btn",
    "细分品类（21类）",
    "来源轨道",
    "DISCOVERY_TRACK_OPTIONS",
  ]) {
    assert.ok(filtersSrc.includes(required), `topic-radar-filters missing: ${required}`);
  }
});

test("Wave 4 v5: drawer v5 details, IG numeric bad-link stripping, and analytics dedupe copy", () => {
  assert.equal(sanitizeSamplePostLink("https://www.instagram.com/p/123456789012345/"), null);
  assert.equal(sanitizeSamplePostLink("http://instagram.com/p/987654321?igsh=abc"), null);
  assert.equal(sanitizeSamplePostLink("javascript:alert(1)"), null);
  assert.equal(sanitizeSamplePostLink("   "), null);
  assert.equal(sanitizeSamplePostLink("https://www.instagram.com/p/C8aBcDeF123/"), "https://www.instagram.com/p/C8aBcDeF123/");
  assert.equal(sanitizeSamplePostLink("https://www.tiktok.com/@mom/video/7400000000001"), "https://www.tiktok.com/@mom/video/7400000000001");

  const details = resolveV5DrawerDetails(
    makeTopicItem({
      country_code: "US",
      reference_market: "US",
      discovery_track: "tk_category_2y_top_videos",
      scene_tag: WORKING_MOMS_SCENE_TAG,
      source_search_keyword: "wearable breast pump",
      source_video_count: 19,
      primary_volume: 1200000,
      needs_market_variant: false,
      raw_metrics: {
        inferred_scenes: ["通勤背奶", "通勤背奶", "夜间安抚_实网"],
        scene_evidence_counts: { 通勤背奶: 7, 夜间安抚_实网: 3 },
        related_product_lines: ["服纺(P1)", "吸奶器(P0)", "无效品线"],
        supplemental_keywords: [
          "#HandsFree",
          "handsfree",
          "quiet pump",
          "test_snake_case",
          ...Array.from({ length: 24 }, (_, idx) => `phrase${idx}`),
        ],
        us_tk_benchmark: {
          backfill_video_count: 42,
          platform_total_views: 5474807,
          ad_ecology_label: "达人种草密集",
        },
      },
    }),
  );
  assert.equal(details.sourceSearchKeyword, "wearable breast pump");
  assert.equal(details.cooccurrenceCount, 19);
  assert.equal(details.discoveryTrackLabel, "TK 两年爆款");
  assert.equal(details.isWorkingMoms, true);
  assert.deepEqual(details.relatedProductLines, ["吸奶器(P0)", "服纺(P1)"]);
  assert.equal(details.supplementalKeywords.length, 20);
  assert.equal(details.supplementalKeywords.includes("test_snake_case"), false);
  assert.equal(details.supplementalKeywords[0], "HandsFree");
  assert.equal(details.usBenchmark.hasSignal, true);
  assert.equal(details.usBenchmark.backfillVideoCount, 42);
  assert.equal(details.usBenchmark.totalViews, 5474807);
  assert.equal(details.usBenchmark.adEcologyLabel, "达人种草密集");
  assert.equal(details.localValidation.tone, "info");
  assertNoForbiddenUiLeak(details.localValidation.label, "US validation");
  assert.equal(details.inferredScenes.some((s) => s.label.includes("实网")), false);

  assert.equal(
    resolveLocalValidationSummary({ country_code: "FR", discovery_track: "business_seed", needs_market_variant: false, status: "monitored", raw_metrics: {} }).label,
    "法国业务原表已核验",
  );
  assert.equal(
    resolveLocalValidationSummary({ country_code: "DE", discovery_track: "cross_market_variant", needs_market_variant: true, status: "candidate", raw_metrics: {} }).tone,
    "warning",
  );
  assert.equal(
    resolveLocalValidationSummary({ country_code: "FR", discovery_track: "business_seed", needs_market_variant: false, status: "archived", raw_metrics: { excluded_no_content: true } }).label,
    "无有效内容已排除",
  );
  assertNoForbiddenUiLeak(
    scrubV5VisibleCopy("实网 离线 话题雷达 monid_proxy_first auto_direct pending_platform_verify"),
    "scrubV5VisibleCopy",
  );

  const drawerSrc = readSrc("components", "topic-radar", "hashtag-drawer.tsx");
  for (const required of [
    "drawer-v5-decision-section",
    "原帖链接暂无",
    "sanitizeSamplePostLink",
    "drawer-mark-local-verified-btn",
    "drawer-mark-needs-variant-btn",
    "关联核心品线（跨品线复用，量级不累加）",
  ]) {
    assert.ok(drawerSrc.includes(required), `hashtag-drawer missing: ${required}`);
  }
  const analyticsSrc = readSrc("components", "topic-radar", "analytics-panel.tsx");
  assert.ok(analyticsSrc.includes("analytics-v5-breakdown-card"));
  assert.ok(analyticsSrc.includes("同一标签跨品线可复用，汇总声量已去重不累加"));
});

test("Wave 4 v5: /sources buildDualChannelSummary maps modes and balances with zero jargon or leaks", async () => {
  const { buildDualChannelSummary } = await loadTelemetryHelpers();
  const engines: Phase2LiveEngines = {
    active_topic_provider: "tikhub",
    engines: [
      {
        provider: "tikhub", label: "TikHub", key_configured: true,
        used_calls: 12, daily_call_limit: 500, cost_usd: 0.04, daily_budget_usd: 2,
        max_cost_per_call_usd: 0.01, state: "ready", state_label: "可用", balance_usd: 4.5,
      },
      {
        provider: "monid", label: "Monid", key_configured: true,
        used_calls: 2, daily_call_limit: 100, cost_usd: 0.008, daily_budget_usd: 2,
        max_cost_per_call_usd: 0.01, state: "ready", state_label: "可用", balance_usd: null,
      },
    ],
  };

  for (const mode of ["auto_direct", "direct_only"] as const) {
    const summary = buildDualChannelSummary(
      makeBaseTelemetry({
        tikhub_transport_mode: mode,
        tikhub_direct: { total_calls: 20, succeeded_calls: 19, failed_calls: 1, success_rate_pct: 95, avg_latency_ms: 412.6, total_cost_usd: 0.0215 },
        monid_tikhub_proxy: { total_calls: 0, succeeded_calls: 0, failed_calls: 0, direct_402_fallback_count: 0, avg_latency_ms: null, total_cost_usd: 0, max_cost_per_call_usd: 0 },
      }),
      engines,
    );
    assert.equal(summary.modeLabel, "TikHub 直连优先 · 备用代理热备");
    assert.equal(summary.modeDotColorVar, "var(--dot-healthy)");
    assert.equal(summary.channels[0].totalCallsText, "20 次");
    assert.equal(summary.channels[0].successRateText, "95%");
    assert.equal(summary.channels[0].avgLatencyText, "413 ms");
    assert.equal(summary.channels[0].totalCostText, "$0.0215");
    assert.equal(summary.channels[0].balanceText, "$4.50");
    assert.equal(summary.channels[1].successRateText, "暂无请求");
    assert.equal(summary.channels[1].avgLatencyText, "待测");
    assert.equal(summary.channels[1].balanceText, "待刷新核查");
    assertNoForbiddenUiLeak(JSON.stringify(summary), `dual channel ${mode}`);
  }

  for (const mode of ["auto_fallback_monid", "monid_proxy_first"] as const) {
    const summary = buildDualChannelSummary(
      makeBaseTelemetry({
        tikhub_transport_mode: mode,
        tikhub_direct: { total_calls: 3, succeeded_calls: 0, failed_calls: 3, success_rate_pct: 0, avg_latency_ms: 210, total_cost_usd: 0 },
        monid_tikhub_proxy: { total_calls: 15, succeeded_calls: 14, failed_calls: 1, direct_402_fallback_count: 3, avg_latency_ms: 820, total_cost_usd: 0.045, max_cost_per_call_usd: 0.005 },
      }),
      engines,
    );
    assert.equal(summary.modeLabel, "备用代理运行中");
    assert.equal(summary.modeDotColorVar, "var(--dot-warning)");
    assert.equal(summary.fallbackCount, 3);
    assert.match(summary.channels[1].noteText, /3 次直连 402/);
    assert.equal(summary.channels[1].successRateText, "93.3%");
    assertNoForbiddenUiLeak(JSON.stringify(summary), `dual channel ${mode}`);
  }

  const adversarial = buildDualChannelSummary(
    makeBaseTelemetry({
      tikhub_transport_mode: "unknown_mode_xyz",
      tikhub_transport_label: "TIKHUB_API_KEY MONID_API_KEY auto_direct 实网 离线 话题雷达 —",
    }),
    null,
  );
  assert.equal(adversarial.modeLabel, "通道模式待确认");
  assertNoForbiddenUiLeak(JSON.stringify(adversarial), "adversarial telemetry");

  const empty = buildDualChannelSummary(null, null);
  assert.equal(empty.modeLabel, "待查询");
  assert.equal(empty.channels[0].balanceText, "待刷新核查");
  assert.equal(empty.channels[1].balanceText, "待刷新核查");

  const sourcesSrc = readSrc("components", "sources", "sources-workbench.tsx");
  assert.ok(sourcesSrc.includes('data-testid="sources-dual-channel-card"'));
  assert.ok(sourcesSrc.includes("buildDualChannelSummary"));
  assert.ok(sourcesSrc.includes("bg-[var(--bg-subtle)] p-4"));
  assert.equal(/dual-channel-item-[\s\S]{0,160}\bborder\b/.test(sourcesSrc), false);
  const sourcesNoImports = sourcesSrc.replace(/^\s*import[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "");
  assertNoForbiddenUiLeak(sourcesNoImports, "sources-workbench.tsx");
});

test("Wave 5: /overview 21 subcategories, overview_v5_summary consumption, log ramp, and drawer direct write", async () => {
  const overviewPage = readSrc("app", "(workbench)", "overview", "page.tsx");
  assert.ok(overviewPage.includes('subtitle="覆盖 5 大核心品线 21 个细分品类与职场妈妈专题"'));
  assert.ok(overviewPage.includes('title="词库统计总览"'));

  const heatmapSrc = readSrc("components", "overview", "OverviewHeatmapSection.tsx");
  assert.ok(heatmapSrc.includes('useState<HeatmapMode>("all")'));
  assert.ok(heatmapSrc.includes("欧洲 7 市场 × 21 细分品类词库热力矩阵"));
  assert.ok(heatmapSrc.includes("正在汇总 7 个市场与 21 个细分品类的分布情况"));

  const drawerSrc = readSrc("components", "topic-radar", "hashtag-drawer.tsx");
  assert.ok(drawerSrc.includes("{ needs_market_variant: true }"));
  assert.equal(drawerSrc.includes("暂未开放直写"), false);

  const apiSrc = readSrc("lib", "api", "topic-radar.ts");
  assert.ok(apiSrc.includes("needs_market_variant?: boolean | null;"));
  assert.ok(apiSrc.includes("overview_v5_summary?: OverviewV5Summary | null;"));

  const modelPath = path.join(SRC_DIR, "components", "overview", "overview-model.ts");
  const modelTranspiled = ts.transpileModule(readFileSync(modelPath, "utf8"), {
    fileName: modelPath,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false },
  }).outputText;
  const rewriteModel = (spec: string, rel: string, text: string): string =>
    text.replaceAll(`"${spec}"`, `"${pathToFileURL(path.join(SRC_DIR, rel)).href}"`);
  let rewritten = rewriteModel("@/lib/topic-radar-analytics", "lib/topic-radar-analytics.ts", modelTranspiled);
  rewritten = rewriteModel("@/lib/topic-radar", "lib/topic-radar.ts", rewritten);
  rewritten = rewriteModel("@/lib/metric-display", "lib/metric-display.ts", rewritten);
  rewritten = rewriteModel("@/lib/text-sanitize", "lib/text-sanitize.ts", rewritten);
  const overviewModel = (await import(`data:text/javascript;base64,${Buffer.from(rewritten, "utf8").toString("base64")}`)) as {
    OVERVIEW_SUBCATEGORIES: readonly string[];
    HEATMAP_MODE_TABS: readonly { id: string; label: string }[];
    computeDiscreteLevel: (value: number | null | undefined, maxValue: number) => 0 | 1 | 2 | 3 | 4;
    buildOverviewHeatmapView: (input: { mode: string; itemsList: unknown; analytics: AnalyticsSummary }) => {
      cells: Array<{ colLabel: string; rowLabel: string; value: number; level: number }>;
      isSamplePartial: boolean;
      activeCellCount: number;
      totalCells: number;
      summaryText: string;
    };
    buildOverviewViewModel: (input: { analytics: AnalyticsSummary; itemsList: unknown; overview: undefined; meta: undefined }) => {
      total: number | null;
      retained: number | null;
      pending: number | null;
      p0Count: number | null;
      p1Count: number | null;
      fresh24hCount: number | null;
      manualCount: number | null;
      fbManualCount: number | null;
      samplePostCount: number | null;
      liveLineCoverage: number | null;
      isItemsTruncated: boolean;
      scopeLabel: string;
    };
  };

  assert.equal(overviewModel.OVERVIEW_SUBCATEGORIES.length, 21);
  assert.deepEqual(overviewModel.HEATMAP_MODE_TABS.map((t) => t.id), ["all", "retained", "heat", "monitored"]);
  assert.equal(overviewModel.HEATMAP_MODE_TABS[0].label, "全量覆盖");

  assert.equal(overviewModel.computeDiscreteLevel(0, 5000), 0);
  assert.equal(overviewModel.computeDiscreteLevel(50, 5000), 2);
  assert.equal(overviewModel.computeDiscreteLevel(500, 5000), 3);
  assert.equal(overviewModel.computeDiscreteLevel(5000, 5000), 4);
  assert.equal(overviewModel.computeDiscreteLevel(1, 20), 1);
  assert.equal(overviewModel.computeDiscreteLevel(10, 20), 2);

  const analytics = {
    generated_at: "2026-12-29T12:00:00Z",
    total: 8967,
    min_n: 3,
    network_mode: "offline",
    topic_counts: {
      active_total: 8967,
      retained_count: 1200,
      pending_candidate_count: 7767,
      monitored_count: 800,
      archived_rejected_count: 2242,
      live_with_volume_count: 5058,
      live_sample_only_count: 400,
      pending_live_count: 3509,
      gap_cell_count: 0,
    },
    country_category_matrix: { dataset: "country_category_matrix", total: 0, min_n: 3, network_mode: "offline", countries: [], core_eu_countries: [], categories: [], rows: [], total_cells: 0, covered_cells: 0, thin_cells: 0, gap_cells: 0, core_total_cells: 0, core_covered_cells: 0, core_no_gap_cells: 0 },
    platform_caliber_breakdown: { dataset: "platform_caliber_breakdown", total: 0, min_n: 3, network_mode: "offline", groups: [], caliber_boundary_note: "" },
    tag_type_priority_matrix: { dataset: "tag_type_priority_matrix", total: 0, min_n: 3, network_mode: "offline", tag_types: [], priorities: [], rows: [], column_totals: {} },
    channel_coverage: { dataset: "channel_coverage", total: 0, min_n: 3, network_mode: "offline", channels: [], core_tag_types: [] },
    overview_v5_summary: {
      markets: ["UK", "FR", "DE", "IT", "ES", "PL", "Global"],
      sub_categories_v5: [...overviewModel.OVERVIEW_SUBCATEGORIES],
      working_moms_active_count: 3353,
      p0_count: 1111,
      p1_count: 2222,
      fresh_24h_count: 4444,
      manual_count: 123,
      fb_manual_count: 12,
      sample_post_count: 9876,
      live_line_coverage: 5,
      latest_collected_at: "2026-12-29T11:30:00Z",
      heatmap_cells: [
        { country_code: "FR", sub_category: "吸奶器", active_count: 5000, retained_count: 100, monitored_count: 60, avg_heat_score: 82.4, heat_sample_count: 100, live_count: 3000 },
        { country_code: "DE", sub_category: "体温贴与体温计", active_count: 50, retained_count: 10, monitored_count: 5, avg_heat_score: 64.0, heat_sample_count: 10, live_count: 30 },
      ],
    },
  } as AnalyticsSummary;

  const partialItems = { items: [makeTopicItem()], total: 8967, limit: 500, offset: 0 };
  const heatmap = overviewModel.buildOverviewHeatmapView({ mode: "all", itemsList: partialItems, analytics });
  assert.equal(heatmap.isSamplePartial, false);
  assert.equal(heatmap.totalCells, 147);
  assert.equal(heatmap.activeCellCount, 2);
  const deCell = heatmap.cells.find((c) => c.rowLabel.includes("DE") && c.colLabel === "体温贴与体温计");
  assert.equal(deCell?.value, 50);
  assert.equal(deCell?.level, 2);
  assert.match(heatmap.summaryText, /全量覆盖视图：7 个市场 × 21 个细分品类，共 147 格/);

  const vm = overviewModel.buildOverviewViewModel({ analytics, itemsList: partialItems, overview: undefined, meta: undefined });
  assert.equal(vm.total, 8967);
  assert.equal(vm.total, (vm.retained ?? 0) + (vm.pending ?? 0));
  assert.equal(vm.isItemsTruncated, false);
  assert.equal(vm.p0Count, 1111);
  assert.equal(vm.p1Count, 2222);
  assert.equal(vm.fresh24hCount, 4444);
  assert.equal(vm.manualCount, 123);
  assert.equal(vm.fbManualCount, 12);
  assert.equal(vm.samplePostCount, 9876);
  assert.equal(vm.liveLineCoverage, 5);
  assert.match(vm.scopeLabel, /21 细分品类/);
  assert.match(vm.scopeLabel, /职场妈妈 3,353 条/);
});
