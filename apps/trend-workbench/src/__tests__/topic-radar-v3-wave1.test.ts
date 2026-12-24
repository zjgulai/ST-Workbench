import assert from "node:assert/strict";
import test from "node:test";
import type {
  TopicRadarItem,
} from "../lib/api/topic-radar.ts";
import {
  applyPresetViewFilter,
  buildHashtagGuideClipboardText,
  formatYouTubeDualMetrics,
  normalizeProductLine,
  normalizePresetKey,
  resolveItemProductLine,
} from "../lib/topic-radar.ts";

function makeItem(overrides: Partial<TopicRadarItem & { product_line: string; sub_scenario: string; english_ref: string; seo_seed_keyword: string }> = {}): TopicRadarItem {
  return {
    id: "item-1",
    workspace_id: "ws-1",
    platform: "instagram",
    locale: "de-DE",
    category_line: "mother_baby",
    word_type: "product",
    keyword: "#test",
    normalized_key: "#test",
    seed_keyword: "#test",
    source_type: "direct_input",
    status: "monitored",
    auto_update_enabled: true,
    top_n: 20,
    primary_volume: 1200,
    primary_unit: "post_count",
    secondary_volume: 320,
    secondary_unit: "avg_engagement",
    heat_score: 70,
    heat_delta: 0,
    raw_metrics: {},
    collection_revision: 1,
    query_max_results: 8,
    created_at: "2026-12-20T08:00:00Z",
    updated_at: "2026-12-22T08:00:00Z",
    ...overrides,
  } as TopicRadarItem;
}

test("Topic Radar V3 Wave 1 Logic", () => {
  // Product Lines
  assert.equal(normalizeProductLine("吸奶器"), "吸奶器");
  assert.equal(normalizeProductLine("吸奶器(P0)"), "吸奶器");
  assert.equal(normalizeProductLine("喂养(P0)"), "喂养");
  assert.equal(normalizeProductLine("未知"), "");
  const item = makeItem({ product_line: "喂养(P0)" } as any);
  assert.equal(resolveItemProductLine(item), "喂养");

  // Preset Views
  assert.equal(normalizePresetKey("all"), "all");
  assert.equal(normalizePresetKey("invalid"), "all");
  
  const items = [
    makeItem({ usage_priority: "P0必须使用", heat_score: 90, heat_trend: "快速上升" }),
    makeItem({ usage_priority: "P1重点推荐", heat_score: 50, heat_trend: "稳定" }),
    makeItem({ usage_priority: "P3观察研究" }),
  ];
  assert.equal(applyPresetViewFilter(items, "must_use").length, 2);
  assert.equal(applyPresetViewFilter(items, "trending").length, 1);

  // Hashtag Guide
  const guideText = buildHashtagGuideClipboardText(items);
  assert.ok(guideText.includes("【P0 必带核心标签】"));
  assert.ok(guideText.includes("【P1 重点推荐标签】"));
  assert.ok(guideText.includes("【P2 场景与功能补充】"));

  // YouTube Metrics
  const ytItem = makeItem({ platform: "youtube", raw_metrics: { video_count: 10, view_count: 1000 } });
  assert.equal(formatYouTubeDualMetrics(ytItem), "视频量 10 条 · 播放量参考 1000 次");
});
