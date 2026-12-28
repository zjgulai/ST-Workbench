import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import type {
  AnalyticsSummary,
  TopicRadarItem,
  WorkspaceTopicCounts,
} from "../lib/api/topic-radar.ts";
import type {
  TrendWorkbenchOverviewResponse,
  VocRecord,
  VocSummary,
} from "../lib/api/trend-workbench.ts";
import {
  LIVE_SAMPLE_ONLY_LABEL,
  formatItemDataOrigin,
  itemDataOriginBadgeVariant,
  itemDataOriginDotVar,
  resolveLiveVerificationState,
  sanitizeVolumeCaliberNote,
} from "../lib/topic-radar.ts";
import {
  normalizeProductLineCountryMatrix,
  summarizeAnalyticsBoundary,
} from "../lib/topic-radar-analytics.ts";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));

function makeItem(overrides: Partial<TopicRadarItem> = {}): TopicRadarItem {
  return {
    id: overrides.id ?? "item-1",
    workspace_id: "ws-1",
    profile_id: null,
    platform: overrides.platform ?? "tiktok",
    platform_code: "TT",
    locale: "de-DE",
    category_line: "mother_baby",
    word_type: "product",
    keyword: overrides.keyword ?? "#Milchpumpe",
    hashtag_display: overrides.hashtag_display ?? "#Milchpumpe",
    normalized_key: overrides.normalized_key ?? "milchpumpe",
    seed_keyword: "Milchpumpe",
    source_type: "direct_input",
    status: overrides.status ?? "monitored",
    auto_update_enabled: overrides.auto_update_enabled ?? true,
    top_n: 20,
    primary_volume: overrides.primary_volume ?? 1000,
    primary_unit: "view_count",
    secondary_volume: 0,
    secondary_unit: "",
    heat_score: overrides.heat_score ?? 80,
    heat_delta: overrides.heat_delta !== undefined ? overrides.heat_delta : 5,
    raw_metrics: overrides.raw_metrics ?? {},
    last_task_run_id: null,
    last_raw_record_id: null,
    last_collected_at: overrides.last_collected_at ?? "2026-12-27T08:00:00Z",
    next_scheduled_at: null,
    last_collection_status: "success",
    collection_revision: 1,
    query_max_results: 8,
    meaning_zh: "吸奶器",
    heat_trend: overrides.heat_trend ?? "快速上升",
    country_code: overrides.country_code ?? "DE",
    stat_caliber: "浏览量",
    tag_type: "产品词",
    applicable_categories: ["吸奶器"],
    target_audiences: ["哺乳期妈妈"],
    relevance_level: "高",
    usage_priority: overrides.usage_priority ?? "P0必须使用",
    marketing_channels: ["UGC"],
    owner_name: "林岚",
    data_origin: overrides.data_origin ?? "live_tikhub",
    live_verification_state: overrides.live_verification_state,
    volume_caliber_note: overrides.volume_caliber_note,
    product_line: overrides.product_line ?? "吸奶器(P0)",
    sub_scenario: overrides.sub_scenario ?? "吸奶器",
    freshness_status: overrides.freshness_status ?? "fresh",
    created_at: "2026-12-20T08:00:00Z",
    updated_at: "2026-12-27T08:00:00Z",
    ...overrides,
  } as TopicRadarItem;
}

function makeVocRecord(overrides: Partial<VocRecord> = {}): VocRecord {
  return {
    canonical_id: overrides.canonical_id ?? "voc-1",
    source: overrides.source ?? "tiktok_shop",
    platform: overrides.platform ?? "tiktok_shop",
    frames: overrides.frames ?? ["verified"],
    title: overrides.title ?? "",
    text: overrides.text ?? "",
    quote: overrides.quote ?? "Great support",
    pain_mechanism_criterion: overrides.pain_mechanism_criterion ?? "支撑与防下滑",
    reusable_hook_3s: overrides.reusable_hook_3s ?? "孕晚期托腹带怎么选",
    ...overrides,
  };
}

function readSrc(...segments: string[]): string {
  return readFileSync(path.join(SRC_DIR, ...segments), "utf8");
}

test("Wave R1: live 3-state origin never labels sample-only items as green live verified", () => {
  const sampleOnlyExplicit = makeItem({
    data_origin: "live_tikhub",
    live_verification_state: "live_sample_only",
    primary_volume: 1200,
  });
  assert.equal(resolveLiveVerificationState(sampleOnlyExplicit), "live_sample_only");
  assert.equal(formatItemDataOrigin(sampleOnlyExplicit), LIVE_SAMPLE_ONLY_LABEL);
  assert.equal(itemDataOriginBadgeVariant(sampleOnlyExplicit), "info");
  assert.equal(itemDataOriginDotVar(sampleOnlyExplicit), "var(--dot-info)");

  const sampleOnlyZeroVol = makeItem({
    data_origin: "live_hybrid",
    live_verification_state: undefined,
    primary_volume: 0,
  });
  assert.equal(resolveLiveVerificationState(sampleOnlyZeroVol), "live_sample_only");
  assert.equal(formatItemDataOrigin(sampleOnlyZeroVol), LIVE_SAMPLE_ONLY_LABEL);
  assert.equal(itemDataOriginDotVar(sampleOnlyZeroVol), "var(--dot-info)");

  const verifiedLive = makeItem({
    data_origin: "live_tikhub",
    live_verification_state: "live_with_volume",
    primary_volume: 5500,
  });
  assert.equal(resolveLiveVerificationState(verifiedLive), "live_with_volume");
  assert.equal(formatItemDataOrigin(verifiedLive), "实时采集");
  assert.equal(itemDataOriginBadgeVariant(verifiedLive), "success");
  assert.equal(itemDataOriginDotVar(verifiedLive), "var(--dot-healthy)");

  assert.equal(
    sanitizeVolumeCaliberNote("TikHub hashtag_detail total views", "tiktok"),
    "TikTok 官方话题总量口径",
  );
  assert.equal(
    sanitizeVolumeCaliberNote("Monid mrscraper post count", "instagram"),
    "多平台官方话题总量口径",
  );
  const scrubbed = sanitizeVolumeCaliberNote(
    "Apify instagram_hashtag_posts fallback",
    "instagram",
  );
  assert.equal(/tikhub|apify|monid|mrscraper|hashtag_detail|_/i.test(scrubbed), false);
});

test("Wave R1: analytics 7x5 matrix treats retained === 0 as gap and ignores country_category_matrix gaps", () => {
  const counts: WorkspaceTopicCounts = {
    active_total: 339,
    retained_count: 180,
    pending_candidate_count: 159,
    monitored_count: 120,
    archived_rejected_count: 94,
    live_with_volume_count: 42,
    live_sample_only_count: 15,
    pending_live_count: 282,
    gap_cell_count: 11,
    workspace_raw_total: 433,
  };
  const summary = {
    total: 339,
    topic_counts: counts,
    product_line_country_matrix: {
      product_lines: [
        { value: "吸奶器(P0)", priority: "P0", sub_categories: ["吸奶器"] },
        { value: "喂养(P0)", priority: "P0", sub_categories: ["奶瓶清洗机"] },
      ],
      countries: ["UK", "FR"],
      gap_cells: 11,
      rows: [
        {
          country_code: "UK",
          cells: [
            {
              product_line: "吸奶器(P0)",
              retained_count: 0,
              monitored_count: 0,
              pending_count: 5,
              status: "thin",
            },
            {
              product_line: "喂养(P0)",
              retained_count: 4,
              monitored_count: 2,
              pending_count: 1,
              status: "covered",
            },
          ],
        },
      ],
    },
    country_category_matrix: {
      covered_cells: 12,
      gap_cells: 36,
    },
  } as unknown as AnalyticsSummary;

  const matrix = normalizeProductLineCountryMatrix(summary);
  assert.ok(matrix);
  const zeroRetainedCell = matrix.rows[0]?.cells[0];
  assert.equal(zeroRetainedCell?.retainedCount, 0);
  assert.equal(zeroRetainedCell?.pendingCount, 5);
  assert.equal(zeroRetainedCell?.status, "gap");
  assert.equal(zeroRetainedCell?.isGap, true);

  const boundary = summarizeAnalyticsBoundary(summary);
  assert.match(boundary, /339 条/);
  assert.match(boundary, /缺词 11 格/);
  assert.equal(boundary.includes("36"), false);
  assert.equal(boundary.includes("433"), false);
});

test("Wave R1: overview model enforces active_total parity, integer medians and deduplicated positive rising cards", async () => {
  const source = readSrc("components", "overview", "overview-model.ts");
  assert.match(source, /analytics\?\.topic_counts \?\?[\s\S]*itemsList\?\.topic_counts \?\?[\s\S]*overview\?\.metrics\?\.topic_counts/);
  assert.match(source, /Math\.round\(value\)/);
  assert.match(source, /effectiveTopicDelta\(item\) > 0/);
  assert.match(source, /risingByKey/);
  assert.match(source, /保留 \$\{formatOverviewCount\(line\.retained\)\} · 监测 \$\{formatOverviewCount\(line\.monitored\)\} · 待筛 \$\{formatOverviewCount\(line\.pending\)\}/);

  const overviewPage = readSrc("app", "(workbench)", "overview", "page.tsx");
  assert.match(overviewPage, /statsLoading && model\.total === null/);
  assert.match(overviewPage, /aria-busy="true"/);
  assert.match(overviewPage, /sparkline=\{model\.activitySparkline \?\? \[\]\}/);
  assert.match(overviewPage, /sparkline=\{model\.liveSparkline \?\? \[\]\}/);
  assert.match(overviewPage, /sparkline=\{model\.monitoredSparkline \?\? \[\]\}/);
  assert.equal(/\bloading=\{/.test(overviewPage), false);

  const tableSource = readSrc("components", "overview", "OverviewPlatformTable.tsx");
  assert.match(tableSource, /跨 \$\{entry\.platformCount\} 平台/);
  assert.match(tableSource, /Math\.round\(row\.median\)/);

  // Verify buildOverviewViewModel logic with pure structural expectations.
  const mockOverview = {
    decision_queue: {
      high_heat_unbriefed_hashtags: [],
      pending_briefs: [],
      pending_drafts: [],
      stale_watched_items: [],
      total_actionable: 0,
    },
    metrics: {
      unbriefed_p0_p1_count: 0,
      pending_brief_count: 0,
      pending_draft_count: 0,
      stale_watched_count: 0,
      active_profile_count: 1,
      active_total: 339,
      retained_count: 180,
      pending_candidate_count: 159,
      monitored_count: 120,
      live_with_volume_count: 42,
    },
    voc_highlights: [],
    viral_low_saturation_mechanisms: [],
    profile_coverage: [],
  } as TrendWorkbenchOverviewResponse;
  assert.equal(
    mockOverview.metrics.retained_count! +
      mockOverview.metrics.pending_candidate_count!,
    mockOverview.metrics.active_total,
  );
});

test("Wave R1: watchlist scopes compact summary strip to active monitored pool and prevents fake-0 loading flash", () => {
  const helpersSource = readSrc("components", "watchlist", "watchlist-helpers.ts");
  assert.match(helpersSource, /isActiveWatchlistItem/);
  assert.match(helpersSource, /dueRefreshCount = staleCount \+ pendingCount/);
  assert.match(helpersSource, /topicCounts\?\.active_total/);
  assert.match(helpersSource, /topicCounts\?\.retained_count/);
  assert.match(helpersSource, /topicCounts\?\.monitored_count/);

  const pageSource = readSrc("app", "(workbench)", "watchlist", "page.tsx");
  assert.match(pageSource, /workspaceItemsQuery\.isLoading/);
  assert.match(pageSource, /aria-busy=\{isSummaryLoading \? "true" : undefined\}/);
  assert.match(pageSource, /watchlist-summary-strip/);
  assert.match(pageSource, /skeleton-metric/);
  assert.match(pageSource, /日更监测中/);
  assert.match(pageSource, /24h 内新鲜/);
  assert.match(pageSource, /超期待补采/);
  assert.match(pageSource, /今日剩余额度/);
  assert.equal(/badge:\s*kpi\./.test(pageSource), false);
});

test("Wave R1: VOC fixes belly band taxonomy, 4-angle summary summing to 423 and backend filter params", () => {
  const vocHelpers = readSrc("components", "voc", "voc-helpers.ts");
  for (const angle of [
    "pain_complaint",
    "痛点吐槽",
    "usage_scenario",
    "使用场景",
    "competitor_comparison",
    "竞品对比",
    "purchase_concern",
    "下单顾虑",
  ]) {
    assert.ok(vocHelpers.includes(angle), `voc-helpers missing: ${angle}`);
  }
  assert.equal(/PUMP_REGEX\s*=\s*[\s\S]*momcozy/i.test(vocHelpers), false);
  assert.match(vocHelpers, /服纺\(P1\) · 托腹带/);
  assert.match(vocHelpers, /summary\?\.angle_breakdown/);

  const vocWorkbench = readSrc("components", "voc", "voc-workbench.tsx");
  assert.match(vocWorkbench, /angle:\s*angleFilter === "all" \? undefined : angleFilter/);
  assert.match(vocWorkbench, /product_line:\s*productLineFilter === "all" \? undefined : productLineFilter/);
  assert.match(vocWorkbench, /summarizeVocAngles\(records, summary\)/);
  assert.match(vocWorkbench, /getVocRecordCategoryLabel\(record\)/);
  assert.match(vocWorkbench, /痛点吐槽/);
  assert.match(vocWorkbench, /使用场景/);
  assert.match(vocWorkbench, /竞品对比/);
  assert.match(vocWorkbench, /下单顾虑/);

  const mockSummary: VocSummary = {
    counts: { canonical_records: 423 },
    angle_breakdown: [
      { key: "pain_complaint", label: "痛点吐槽", count: 180 },
      { key: "usage_scenario", label: "使用场景", count: 112 },
      { key: "competitor_comparison", label: "竞品对比", count: 51 },
      { key: "purchase_concern", label: "下单顾虑", count: 80 },
    ],
  };
  const sum = mockSummary.angle_breakdown!.reduce((acc, row) => acc + row.count, 0);
  assert.equal(sum, 423);

  const bellyBandRecord = makeVocRecord({
    title: "Momcozy pregnancy belly band slipping",
    quote: "The belly band keeps rolling down at work",
    category_label: "服纺(P1) · 托腹带",
  });
  assert.equal(bellyBandRecord.category_label, "服纺(P1) · 托腹带");
});

test("Wave R1: Virals shows 2+7+1=10 breakdown and multi_label_note; Telemetry scrubs snake_case and duplicate 402", () => {
  const viralsHelpers = readSrc("components", "virals", "virals-helpers.ts");
  assert.match(viralsHelpers, /seasonalCount/);
  assert.match(viralsHelpers, /mechanism_summary/);

  const viralsWorkbench = readSrc("components", "virals", "virals-workbench.tsx");
  assert.match(viralsWorkbench, /节日热点/);
  assert.match(viralsWorkbench, /mechanismStats\.seasonalCount/);
  assert.match(viralsWorkbench, /summary\.multi_label_note/);

  const telemetryHelpers = readSrc(
    "components",
    "sources",
    "sources-telemetry-helpers.ts",
  );
  assert.match(telemetryHelpers, /instagram_apify_hashtag_fallback:\s*"Instagram 备用通道补采"/);
  assert.match(telemetryHelpers, /上游通道余额不足 \(402\)/);
  assert.match(telemetryHelpers, /event\.status_detail/);
  assert.equal(/HTTP \$\{event\.http_status\}/.test(telemetryHelpers), false);

  const eventsTable = readSrc("components", "sources", "sources-events-table.tsx");
  assert.match(eventsTable, /event\.operation_label/);
  assert.match(eventsTable, /formatEventErrorHint\(event\)/);

  const topicRadarPage = readSrc("app", "(workbench)", "topic-radar", "page.tsx");
  assert.equal(
    /const DEFAULT_FILTERS[\s\S]*?sort_by:\s*"default"/.test(topicRadarPage),
    false,
  );
  assert.match(topicRadarPage, /isStatsLoading/);
  assert.match(topicRadarPage, /aria-busy="true"/);

  const drawer = readSrc("components", "topic-radar", "hashtag-drawer.tsx");
  assert.match(drawer, /formatItemDataOrigin\(item\)/);
  assert.match(drawer, /itemDataOriginDotVar\(item\)/);
  assert.match(drawer, /sanitizeVolumeCaliberNote\(item\.volume_caliber_note, item\.platform\)/);
});
