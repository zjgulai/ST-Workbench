import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import type { TopicRadarItem } from "../lib/api/topic-radar.ts";
import {
  resolveThreeStateVolumeDisplay,
  sanitizeVolumeCaliberNote,
} from "../lib/topic-radar.ts";
import {
  WATCHLIST_FRESHNESS_LABELS,
  formatNextRefresh,
  formatWatchlistTrendWithUnit,
} from "../components/watchlist/watchlist-helpers.ts";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));

function readSrc(...segments: string[]): string {
  return readFileSync(path.join(SRC_DIR, ...segments), "utf8");
}

function makeItem(overrides: Partial<TopicRadarItem> = {}): TopicRadarItem {
  return {
    id: overrides.id ?? "item-r2-1",
    workspace_id: "ws-1",
    profile_id: null,
    platform: overrides.platform ?? "tiktok",
    platform_code: overrides.platform_code ?? "TT",
    locale: "de-DE",
    category_line: "mother_baby",
    word_type: "product",
    keyword: overrides.keyword ?? "#NursingBra",
    hashtag_display: overrides.hashtag_display ?? "#NursingBra",
    normalized_key: overrides.normalized_key ?? "nursingbra",
    seed_keyword: "nursing bra",
    source_type: "direct_input",
    status: overrides.status ?? "monitored",
    auto_update_enabled: overrides.auto_update_enabled ?? true,
    top_n: 20,
    primary_volume: overrides.primary_volume ?? 0,
    primary_unit: overrides.primary_unit ?? "post_count",
    secondary_volume: overrides.secondary_volume ?? 0,
    secondary_unit: overrides.secondary_unit ?? "",
    heat_score: overrides.heat_score ?? 80,
    heat_delta: overrides.heat_delta !== undefined ? overrides.heat_delta : 12.5,
    raw_metrics: overrides.raw_metrics ?? {},
    last_task_run_id: null,
    last_raw_record_id: null,
    last_collected_at: overrides.last_collected_at ?? null,
    next_scheduled_at: overrides.next_scheduled_at ?? null,
    last_collection_status: overrides.last_collection_status ?? "success",
    collection_revision: 1,
    query_max_results: 8,
    meaning_zh: "哺乳内衣",
    heat_trend: overrides.heat_trend ?? "快速上升",
    country_code: overrides.country_code ?? "DE",
    stat_caliber: overrides.stat_caliber ?? "帖子量",
    tag_type: "产品词",
    applicable_categories: ["哺乳内衣"],
    target_audiences: ["哺乳期妈妈"],
    relevance_level: "高",
    usage_priority: "P0必须使用",
    marketing_channels: ["UGC"],
    owner_name: "林岚",
    data_origin: overrides.data_origin ?? "live_tikhub",
    live_verification_state: overrides.live_verification_state,
    volume_caliber_note: overrides.volume_caliber_note,
    sample_posts: overrides.sample_posts,
    product_line: "服纺(P1)",
    sub_scenario: "哺乳内衣",
    freshness_status: overrides.freshness_status ?? "fresh",
    created_at: "2026-12-20T08:00:00Z",
    updated_at: "2026-12-27T08:00:00Z",
    ...overrides,
  } as TopicRadarItem;
}

test("Wave R2: resolveThreeStateVolumeDisplay covers live_with_volume, live_sample_only without 0 帖, and pending/manual", () => {
  const liveWithVolume = resolveThreeStateVolumeDisplay(
    makeItem({
      data_origin: "live_tikhub",
      live_verification_state: "live_with_volume",
      platform: "instagram",
      platform_code: "IG",
      stat_caliber: "帖子量",
      primary_volume: 118500,
      secondary_volume: 8900,
    }),
  );
  assert.equal(liveWithVolume.state, "live_with_volume");
  assert.equal(liveWithVolume.dotVar, "var(--dot-healthy)");
  assert.match(liveWithVolume.primaryText, /118,500\s*帖/);

  const sampleOnly = resolveThreeStateVolumeDisplay(
    makeItem({
      data_origin: "live_tikhub",
      live_verification_state: "live_sample_only",
      platform: "instagram",
      platform_code: "IG",
      stat_caliber: "帖子量",
      primary_volume: 0,
      secondary_volume: 54900,
      sample_posts: [
        {
          id: "p1",
          title: "Sample",
          author: "mama",
          url: "https://example.com/1",
          like_count: 100,
          comment_count: 10,
          view_count: 54900,
          published_at: "2026-12-20T00:00:00Z",
          co_hashtags: [],
        },
      ],
    }),
  );
  assert.equal(sampleOnly.state, "live_sample_only");
  assert.equal(sampleOnly.primaryText.includes("0 帖"), false);
  assert.equal(sampleOnly.secondaryText.includes("0 帖"), false);

  const pendingLive = resolveThreeStateVolumeDisplay(
    makeItem({
      data_origin: "offline_fixture",
      live_verification_state: "pending_live",
      platform: "tiktok",
      platform_code: "TT",
      primary_volume: 0,
      secondary_volume: 0,
    }),
  );
  assert.equal(pendingLive.state, "pending_live");
  assert.equal(pendingLive.badgeLabel, "待首次核查");

  const manual = resolveThreeStateVolumeDisplay(
    makeItem({
      data_origin: "manual_import",
      platform: "facebook",
      platform_code: "FB",
      primary_volume: 0,
    }),
  );
  assert.equal(manual.state, "pending_live");
  assert.equal(manual.badgeLabel, "手工维护");
});

test("Wave R2: sanitizeVolumeCaliberNote scrubs TikHub hashtag_detail and vendor snake_case tokens", () => {
  const cleaned = sanitizeVolumeCaliberNote(
    "TikHub hashtag_detail raw_count fallback",
    "tiktok",
  );
  assert.equal(/tikhub|hashtag_detail|apify|monid|mrscraper|_/i.test(cleaned), false);
  assert.ok(cleaned.length > 0);
});

test("Wave R2: ResizableDrawer exposes physical external footer slot and hashtag-drawer uses risk-zoned actions without sticky bottom-0", () => {
  const resizableDrawer = readSrc("components", "ui", "ResizableDrawer.tsx");
  assert.match(resizableDrawer, /footer\?:\s*ReactNode/);
  assert.match(resizableDrawer, /data-testid="resizable-drawer-header"/);
  assert.match(resizableDrawer, /data-testid="resizable-drawer-body"/);
  assert.match(resizableDrawer, /data-testid="resizable-drawer-footer"/);
  assert.match(resizableDrawer, /line-clamp-2/);

  const drawer = readSrc("components", "topic-radar", "hashtag-drawer.tsx");
  assert.equal(
    drawer.includes("sticky bottom-0"),
    false,
    "hashtag-drawer must not render an in-scroll sticky bottom-0 bar",
  );
  assert.match(drawer, /footer=\{/);
  assert.match(drawer, /单条刷新 \(耗1次额度\)/);
  assert.match(drawer, /归档/);
  assert.match(drawer, /去写选题/);
  assert.match(drawer, /保存属性/);
});

test("Wave R2: analytics-panel computes single authoritativeGapCount and populates cell retained/monitored text", () => {
  const analytics = readSrc("components", "topic-radar", "analytics-panel.tsx");
  assert.match(analytics, /authoritativeGapCount/);
  assert.match(analytics, /data-testid="analytics-matrix-gap-badge"/);
  assert.match(analytics, /cellPrimaryText/);
  assert.match(analytics, /cellSecondaryText/);
  assert.match(analytics, /词/);
  assert.match(analytics, /监测/);

  const heatmap = readSrc(
    "components",
    "powertools",
    "DiscreteMatrixHeatmap.tsx",
  );
  assert.match(heatmap, /cellPrimaryText\?:\s*string/);
  assert.match(heatmap, /cellSecondaryText\?:\s*string/);
  assert.equal(/<button[\s>]/.test(heatmap), false);
});

test("Wave R2: watchlist-helpers use non-duplicate freshness labels, 按需手动触发 for disabled/past schedules, and 热度 +93.5 unit; watchlist defaults limit 4", () => {
  assert.equal(WATCHLIST_FRESHNESS_LABELS.fresh, "24h 内新鲜");
  assert.equal(WATCHLIST_FRESHNESS_LABELS.stale, "超期待补采");
  assert.equal(WATCHLIST_FRESHNESS_LABELS.unevaluated, "待首次刷新");

  const nowMs = Date.parse("2026-12-28T12:00:00Z");
  assert.equal(
    formatNextRefresh(
      makeItem({
        auto_update_enabled: false,
        next_scheduled_at: "2026-12-29T12:00:00Z",
      }),
      { schedulerEnabled: true, nowMs },
    ),
    "已暂停自动",
  );
  assert.equal(
    formatNextRefresh(
      makeItem({
        auto_update_enabled: true,
        next_scheduled_at: "2026-12-29T12:00:00Z",
      }),
      { schedulerEnabled: false, nowMs },
    ),
    "按需手动触发",
  );
  assert.equal(
    formatNextRefresh(
      makeItem({
        auto_update_enabled: true,
        next_scheduled_at: "2026-12-20T00:00:00Z",
      }),
      { schedulerEnabled: true, nowMs },
    ),
    "按需手动触发",
  );
  assert.equal(
    formatWatchlistTrendWithUnit("快速上升", 93.5),
    "快速上升 · 热度 +93.5",
  );
  assert.equal(formatWatchlistTrendWithUnit("稳定", null), "稳定");

  const watchlistPage = readSrc("app", "(workbench)", "watchlist", "page.tsx");
  assert.match(watchlistPage, /useState<number>\(4\)/);
  assert.match(watchlistPage, /watchlist-summary-strip/);
});

test("Wave R2: profiles uses 德国 · DE and 2x2 + full-width 功能卖点词根 with Exa 社区拓词", () => {
  const profiles = readSrc("app", "(workbench)", "profiles", "page.tsx");
  assert.match(profiles, /德国 · DE/);
  assert.match(profiles, /sm:grid-cols-2/);
  assert.match(profiles, /功能卖点词根/);
  assert.match(profiles, /Exa 社区拓词/);
  assert.match(profiles, /搜索档案名称或母语词根\.\.\./);
});

test("Wave R2: sources exposes 点击核查余额, 近 24 小时活跃/近 7 天全景, lazy diagnostics, and 0 <button> in HealthBlockTimeline", () => {
  const sources = readSrc("components", "sources", "sources-workbench.tsx");
  const telemetryHelpers = readSrc(
    "components",
    "sources",
    "sources-telemetry-helpers.ts",
  );
  assert.match(sources, /点击核查余额/);
  assert.match(sources, /HEATMAP_SPAN_OPTIONS/);
  assert.match(telemetryHelpers, /近 24 小时活跃/);
  assert.match(telemetryHelpers, /近 7 天全景/);
  assert.match(sources, /diagnosticsOpen/);
  assert.equal(/<details\b[^>]*\bopen(?=\s|=|>)/.test(sources), false);

  const timeline = readSrc("components", "powertools", "HealthBlockTimeline.tsx");
  assert.equal(
    /<button[\s>]/.test(timeline),
    false,
    "HealthBlockTimeline must render 0 <button> elements",
  );
  assert.match(timeline, /role="listitem"/);
});
