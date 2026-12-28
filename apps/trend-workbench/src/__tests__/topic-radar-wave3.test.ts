import assert from "node:assert/strict";
import test from "node:test";

import {
  COUNTRY_LOCALE_MAP,
  EXCEL_TEMPLATE_SHEET_NAME,
  HEAT_TRENDS,
  LIVE_CROSS_PERIOD_METRIC_LABEL,
  MARKETING_CHANNELS,
  RELEVANCE_LEVELS,
  STANDARD_COUNTRIES,
  STANDARD_EXCEL_COLUMNS,
  STAT_CALIBERS,
  TAG_TYPES,
  TAG_TYPE_TO_WORD_TYPE,
  USAGE_PRIORITIES,
  WORD_TYPE_TO_TAG_TYPE,
  buildHashtagClipboardText,
  buildProfileMetricTiles,
  buildTopicRadarMetricTiles,
  buildTopicRadarViewSearch,
  buildWatchlistMetricTiles,
  countryDisplay,
  extractInitialFiltersFromSearch,
  formatAudienceList,
  formatCategoryList,
  formatChannelList,
  formatDataUpdatedAt,
  formatHashtag,
  formatMeaning,
  formatOwner,
  formatPrimaryVolume,
  localeToCountry,
  normalizeNfc,
  normalizePlatformValue,
  normalizeTopicRadarTab,
  parseHashtagInput,
  platformDefaultCaliber,
  platformDisplay,
  resolveCountry,
  resolveHeatTrend,
  resolveRelevance,
  resolveStatCaliber,
  resolveTagType,
  resolveUsagePriority,
  selectHashtagPackageItems,
  toPlatformShortCode,
} from "../lib/topic-radar.ts";
import {
  resolveMetricExplanationText,
  resolveMetricHint,
  resolveMetricTileDisplay,
} from "../lib/metric-display.ts";
import {
  buildChannelMatrix,
  describeCaliberGroup,
  diagnoseChannel,
  getMatrixCellBadge,
  getMatrixCellTone,
  sortCaliberGroups,
  summarizeAnalyticsBoundary,
} from "../lib/topic-radar-analytics.ts";
import type {
  AnalyticsSummary,
  ChannelCoverage,
  PlatformCaliberGroup,
  TopicRadarItem,
  TopicRadarProfile,
} from "../lib/api/topic-radar.ts";

const EM_DASH = String.fromCodePoint(0x2014);

function makeItem(overrides: Partial<TopicRadarItem> = {}): TopicRadarItem {
  const keyword = overrides.keyword ?? "#Milchpumpe";
  return {
    id: "item-1",
    workspace_id: "ws-1",
    profile_id: null,
    platform: "instagram",
    platform_code: "IG",
    locale: "de-DE",
    category_line: "mother_baby",
    word_type: "product",
    keyword,
    hashtag_display:
      overrides.hashtag_display !== undefined
        ? overrides.hashtag_display
        : formatHashtag(keyword),
    normalized_key: keyword.toLowerCase(),
    seed_keyword: "Milchpumpe",
    source_type: "direct_input",
    status: "monitored",
    auto_update_enabled: true,
    top_n: 20,
    primary_volume: 12000,
    primary_unit: "post_count",
    secondary_volume: 320,
    secondary_unit: "avg_engagement",
    heat_score: 78.5,
    heat_delta: 4.2,
    raw_metrics: {},
    last_task_run_id: "run-1",
    last_raw_record_id: "raw-1",
    last_collected_at: "2026-12-22T08:00:00Z",
    next_scheduled_at: "2026-12-23T08:00:00Z",
    last_collection_status: "success",
    collection_revision: 1,
    query_max_results: 8,
    meaning_zh: "吸奶器",
    heat_trend: "快速上升",
    country_code: "DE",
    stat_caliber: "帖子量",
    tag_type: "产品词",
    applicable_categories: ["吸奶器", "暖奶器"],
    target_audiences: ["哺乳期妈妈"],
    relevance_level: "高",
    usage_priority: "P0必须使用",
    marketing_channels: ["红人营销", "UGC"],
    owner_name: "林岚",
    data_origin: "offline_fixture",
    previous_primary_volume: 10000,
    freshness_status: "fresh",
    stale_hours: 2,
    manual_maintenance: false,
    created_at: "2026-12-20T08:00:00Z",
    updated_at: "2026-12-22T08:00:00Z",
    ...overrides,
  };
}

test("Wave 3 15-column header, sheet name and standard enumerations match specification", () => {
  assert.equal(EXCEL_TEMPLATE_SHEET_NAME, "欧洲社媒 Hashtag 地图及使用指南");
  assert.deepEqual(STANDARD_EXCEL_COLUMNS, [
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
  ]);
  assert.equal(STANDARD_EXCEL_COLUMNS.length, 15);

  assert.deepEqual(HEAT_TRENDS, [
    "快速上升",
    "稳定上升",
    "稳定",
    "下降",
    "待观察",
  ]);
  assert.deepEqual(STAT_CALIBERS, [
    "帖子量",
    "视频量",
    "浏览量",
    "其他",
    "不可获取",
  ]);
  assert.equal(TAG_TYPES.length, 11);
  assert.deepEqual(RELEVANCE_LEVELS, ["高", "中", "低"]);
  assert.deepEqual(USAGE_PRIORITIES, [
    "P0必须使用",
    "P1重点推荐",
    "P2灵活选用",
    "P3观察研究",
    "不建议使用",
  ]);
  assert.deepEqual(MARKETING_CHANNELS, [
    "红人营销",
    "UGC",
    "官方社媒",
    "Campaign",
    "社媒广告",
    "PR传播",
  ]);

  // tag_type <-> word_type backward compatibility
  for (const [wordType, tagType] of Object.entries(WORD_TYPE_TO_TAG_TYPE)) {
    assert.equal(TAG_TYPE_TO_WORD_TYPE[tagType], wordType);
  }
  assert.equal(
    resolveTagType(makeItem({ tag_type: null, word_type: "pain_point" })),
    "用户需求词",
  );
  assert.equal(resolveTagType(makeItem({ tag_type: "Campaign词" })), "Campaign词");

  // platform short codes
  assert.equal(normalizePlatformValue("IG"), "instagram");
  assert.equal(normalizePlatformValue("TT"), "tiktok");
  assert.equal(normalizePlatformValue("YT"), "youtube");
  assert.equal(normalizePlatformValue("FB"), "facebook");
  assert.equal(toPlatformShortCode("instagram"), "IG");
  assert.equal(toPlatformShortCode("tiktok"), "TT");
  assert.equal(toPlatformShortCode("youtube"), "YT");
  assert.equal(toPlatformShortCode("facebook"), "FB");
  assert.match(platformDisplay("facebook"), /手工维护/);
  assert.equal(platformDefaultCaliber("IG"), "帖子量");
  assert.equal(platformDefaultCaliber("YT"), "浏览量");
  assert.equal(platformDefaultCaliber("TT"), "浏览量");
  assert.equal(platformDefaultCaliber("FB"), "其他");

  // countries and locale mapping
  assert.deepEqual([...STANDARD_COUNTRIES], [
    "UK",
    "FR",
    "DE",
    "IT",
    "ES",
    "PL",
    "Global",
  ]);
  assert.equal(COUNTRY_LOCALE_MAP.UK, "en-GB");
  assert.equal(COUNTRY_LOCALE_MAP.FR, "fr-FR");
  assert.equal(COUNTRY_LOCALE_MAP.DE, "de-DE");
  assert.equal(COUNTRY_LOCALE_MAP.IT, "it-IT");
  assert.equal(COUNTRY_LOCALE_MAP.ES, "es-ES");
  assert.equal(COUNTRY_LOCALE_MAP.PL, "pl-PL");
  assert.equal(COUNTRY_LOCALE_MAP.Global, "Global");
  assert.equal(COUNTRY_LOCALE_MAP.NL, "nl-NL");
  assert.equal(localeToCountry("pl-PL"), "PL");
  assert.equal(localeToCountry("en-GB"), "UK");
  assert.equal(localeToCountry("nl-NL"), "NL");
  assert.equal(localeToCountry("Global"), "Global");
  assert.equal(resolveCountry(makeItem({ country_code: null, locale: "en-GB" })), "UK");
  assert.equal(resolveCountry(makeItem({ country_code: "GB" })), "UK");
  assert.equal(countryDisplay("PL"), "波兰 (PL)");

  assert.equal(
    resolveStatCaliber(makeItem({ stat_caliber: null, platform: "tiktok" })),
    "浏览量",
  );
  assert.equal(resolveHeatTrend(makeItem({ heat_trend: null })), "待观察");
  assert.equal(resolveRelevance(makeItem({ relevance_level: null })), "中");
  assert.equal(
    resolveUsagePriority(makeItem({ usage_priority: null })),
    "P3观察研究",
  );
});

test("NFC normalization preserves German and Polish diacritics and dedups case-insensitively", () => {
  const nfd = "Mu\u0308tter";
  assert.equal(normalizeNfc(nfd), "Mütter");
  assert.equal(formatHashtag("  #StillenMama "), "#StillenMama");

  const parsed = parseHashtagInput(
    "#StillenMama, stillenmama\n#KarmieniePiersią\n#Flaschenwärmer\n#Łóżeczko\n#Mütter\n#Mu\u0308tter",
  );
  assert.deepEqual(parsed, [
    "#StillenMama",
    "#KarmieniePiersią",
    "#Flaschenwärmer",
    "#Łóżeczko",
    "#Mütter",
  ]);
});

test("A2 missing values use explicit Chinese placeholders and never em dash", () => {
  const unevaluated = makeItem({
    meaning_zh: null,
    owner_name: "  ",
    last_collected_at: null,
    primary_volume: 0,
    applicable_categories: [],
    target_audiences: [],
    marketing_channels: [],
  });
  const outputs = [
    formatMeaning(unevaluated.meaning_zh),
    formatOwner(unevaluated.owner_name),
    formatDataUpdatedAt(unevaluated),
    formatPrimaryVolume(unevaluated),
    formatCategoryList(unevaluated.applicable_categories),
    formatAudienceList(unevaluated.target_audiences),
    formatChannelList(unevaluated.marketing_channels),
  ];
  assert.equal(outputs[0], "未标注");
  assert.equal(outputs[1], "未指派");
  assert.equal(outputs[2], "待首次刷新");
  assert.equal(outputs[3], "未测");
  assert.equal(outputs[4], "未标注");
  assert.equal(outputs[5], "未标注");
  assert.equal(outputs[6], "未标注");

  const unavailable = makeItem({
    stat_caliber: "不可获取",
    last_collected_at: null,
    primary_volume: 0,
  });
  assert.equal(formatPrimaryVolume(unavailable), "不可获取");

  const fbManual = makeItem({
    platform: "facebook",
    stat_caliber: "不可获取",
    last_collected_at: null,
    primary_volume: 1500,
  });
  assert.equal(formatPrimaryVolume(fbManual), "不可获取");

  const fbWithVolume = makeItem({
    platform: "facebook",
    stat_caliber: "其他",
    last_collected_at: null,
    updated_at: "2026-12-21T10:00:00Z",
    primary_volume: 2600,
  });
  assert.equal(formatPrimaryVolume(fbWithVolume), "2,600");
  assert.notEqual(formatDataUpdatedAt(fbWithVolume), "待首次刷新");

  for (const text of outputs) {
    assert.equal(text.includes(EM_DASH), false);
  }
});

test("hashtag package excludes unadvised items, ranks priority/relevance/heat and joins cleanly", () => {
  const items: TopicRadarItem[] = [
    makeItem({
      id: "a",
      keyword: "#LowHeatP0",
      normalized_key: "#lowheatp0",
      usage_priority: "P0必须使用",
      relevance_level: "高",
      heat_score: 50,
      marketing_channels: ["红人营销"],
    }),
    makeItem({
      id: "b",
      keyword: "#HighHeatP0",
      normalized_key: "#highheatp0",
      usage_priority: "P0必须使用",
      relevance_level: "高",
      heat_score: 95,
      marketing_channels: ["红人营销"],
    }),
    makeItem({
      id: "c",
      keyword: "#MidRelevanceP0",
      normalized_key: "#midrelevancep0",
      usage_priority: "P0必须使用",
      relevance_level: "中",
      heat_score: 99,
      marketing_channels: ["社媒广告"],
    }),
    makeItem({
      id: "d",
      keyword: "#KarmieniePiersią",
      normalized_key: "#karmieniepiersią",
      usage_priority: "P1重点推荐",
      relevance_level: "高",
      heat_score: 80,
      marketing_channels: ["UGC"],
    }),
    makeItem({
      id: "e",
      keyword: "#AvoidMe",
      normalized_key: "#avoidme",
      usage_priority: "不建议使用",
      relevance_level: "高",
      heat_score: 100,
      marketing_channels: ["红人营销"],
    }),
    makeItem({
      id: "f",
      keyword: "#P2Word",
      normalized_key: "#p2word",
      usage_priority: "P2灵活选用",
      relevance_level: "低",
      heat_score: 10,
    }),
    // Duplicate of #HighHeatP0 with NFC normalization
    makeItem({
      id: "g",
      keyword: "#HighHeatP0",
      normalized_key: "#highheatp0",
      usage_priority: "P0必须使用",
      relevance_level: "高",
      heat_score: 95,
    }),
  ];

  const selected = selectHashtagPackageItems(items);
  assert.deepEqual(
    selected.map((item) => item.id),
    ["b", "a", "c", "d", "f"],
  );
  assert.equal(
    buildHashtagClipboardText(items),
    "#HighHeatP0 #LowHeatP0 #MidRelevanceP0 #KarmieniePiersią #P2Word",
  );
});

test("Topic radar 4 KPI tiles use plain language, live data counts and honest A2 empty states", () => {
  const items = [
    makeItem({
      id: "1",
      usage_priority: "P0必须使用",
      auto_update_enabled: true,
      primary_volume: 1200,
      previous_primary_volume: 1000,
      data_origin: "live_tikhub",
    }),
    makeItem({
      id: "2",
      usage_priority: "P1重点推荐",
      auto_update_enabled: true,
      primary_volume: 800,
      previous_primary_volume: 700,
      data_origin: "offline_fixture",
    }),
    makeItem({
      id: "3",
      usage_priority: "P2灵活选用",
      auto_update_enabled: false,
      primary_volume: 300,
      previous_primary_volume: 300,
      data_origin: "manual_import",
    }),
    makeItem({
      id: "4",
      platform: "facebook",
      usage_priority: "P0必须使用",
      auto_update_enabled: false,
      primary_volume: 500,
      previous_primary_volume: 500,
    }),
  ];
  const analytics = {
    total: 4,
    min_n: 3,
    network_mode: "offline",
    country_category_matrix: {
      total: 4,
      min_n: 3,
      core_no_gap_cells: 12,
      core_total_cells: 48,
      covered_cells: 12,
      gap_cells: 36,
    },
    tag_type_priority_matrix: {
      column_totals: {
        P0必须使用: 2,
        P1重点推荐: 1,
        P2灵活选用: 1,
        P3观察研究: 0,
        不建议使用: 0,
      },
    },
  } as unknown as AnalyticsSummary;

  const tiles = buildTopicRadarMetricTiles({
    workspaceItems: items,
    analytics,
    networkMode: "offline",
    minN: 3,
    candidateCount: 5,
  });
  assert.equal(tiles.length, 4);
  assert.deepEqual(
    tiles.map((tile) => tile.label),
    [
      "P0/P1 核心可用词",
      "实时数据已更新",
      "6 国×品类已覆盖网格",
      "待筛选新候选词",
    ],
  );
  assert.equal(LIVE_CROSS_PERIOD_METRIC_LABEL, "跨周期话题量增速");
  assert.equal(tiles[0]?.numerator, 3);
  assert.equal(tiles[0]?.denominator, 4);
  assert.equal(tiles[1]?.numerator, 1);
  assert.equal(tiles[1]?.denominator, 4);
  assert.equal(tiles[1]?.status, "live");
  assert.equal(tiles[1]?.samplingLayer, "live");
  assert.equal(tiles[2]?.numerator, 12);
  assert.equal(tiles[2]?.denominator, 48);
  assert.equal(tiles[3]?.value, 5);
  assert.equal(tiles[3]?.unit, "条");

  for (const tile of tiles) {
    const hint = resolveMetricHint(tile);
    assert.ok(hint.length > 0 && hint.length <= 16, `Hint too long: ${hint}`);
    const explanation = resolveMetricExplanationText(tile);
    assert.ok(explanation.length > 0);
    for (const forbidden of [
      "/api/",
      "min_n",
      "offline_fixture",
      "auto_update_enabled=",
      "夹具",
      "实网",
      "stale_hours",
      "freshness_status",
      "next_scheduled_at",
    ]) {
      assert.equal(
        hint.includes(forbidden),
        false,
        `Metric hint leaks jargon "${forbidden}": ${hint}`,
      );
      assert.equal(
        explanation.includes(forbidden),
        false,
        `Metric explanation leaks jargon "${forbidden}": ${explanation}`,
      );
    }
    const display = resolveMetricTileDisplay(tile);
    assert.equal(display.mainValue.includes(EM_DASH), false);
  }

  const emptyTiles = buildTopicRadarMetricTiles({
    workspaceItems: [],
    analytics: null,
    networkMode: "offline",
    minN: 3,
  });
  assert.equal(emptyTiles.length, 4);
  for (const missingIndex of [2, 3]) {
    const missingDisplay = resolveMetricTileDisplay(emptyTiles[missingIndex]!);
    assert.equal(missingDisplay.mainValue, "未测");
    assert.equal(missingDisplay.mainValue.includes(EM_DASH), false);
  }
});

test("Profile, watchlist and analytics helper matrices enforce sample boundaries and ordering", () => {
  const profiles: TopicRadarProfile[] = [
    {
      id: "p1",
      workspace_id: "ws-1",
      project_id: null,
      name: "德国吸奶器",
      target_locale: "de-DE",
      country_code: "DE",
      category_line: "mother_baby",
      sub_category: "吸奶器",
      product_name: "Milchpumpe",
      product_attributes: ["Leise"],
      audience: ["Stillende Mütter"],
      pain_points: ["Rückenschmerzen"],
      scenarios: ["Nachts"],
      selling_points: ["Doppelpumpe"],
      created_at: "2026-12-20T00:00:00Z",
      updated_at: "2026-12-20T00:00:00Z",
    },
    {
      id: "p2",
      workspace_id: "ws-1",
      project_id: null,
      name: "波兰吸奶器",
      target_locale: "pl-PL",
      country_code: null,
      category_line: "mother_baby",
      sub_category: "吸奶器",
      product_name: "Laktator",
      product_attributes: [],
      audience: ["Karmiąca mama"],
      pain_points: [],
      scenarios: ["Noc"],
      selling_points: ["Cichy"],
      created_at: "2026-12-20T00:00:00Z",
      updated_at: "2026-12-20T00:00:00Z",
    },
  ];
  const profileTiles = buildProfileMetricTiles({ profiles, themesCount: 12 });
  assert.equal(profileTiles.length, 4);
  assert.deepEqual(
    profileTiles.map((tile) => tile.label),
    [
      "工作区产品档案数",
      "覆盖目标国家数",
      "原生语种词素条目数",
      "当前档案可探索主题数",
    ],
  );
  assert.equal(profileTiles[0]?.value, 2);
  assert.equal(profileTiles[1]?.numerator, 2);
  assert.equal(profileTiles[2]?.value, 8);
  assert.equal(profileTiles[3]?.value, 12);

  const watchTiles = buildWatchlistMetricTiles({
    items: [
      makeItem({ id: "w1", status: "monitored", auto_update_enabled: true, freshness_status: "fresh" }),
      makeItem({ id: "w2", status: "monitored", auto_update_enabled: true, freshness_status: "stale", platform: "tiktok" }),
      makeItem({ id: "w3", status: "candidate", auto_update_enabled: false, freshness_status: "unevaluated", platform: "facebook" }),
    ],
  });
  assert.equal(watchTiles.length, 4);
  assert.deepEqual(
    watchTiles.map((tile) => tile.label),
    [
      "重点监测话题数",
      "已启用自动更新条目数",
      "已超新鲜度窗口条目数",
      "P0/P1 核心可用词池",
    ],
  );
  assert.equal(watchTiles[0]?.numerator, 2);
  assert.equal(watchTiles[1]?.numerator, 2);
  assert.equal(watchTiles[1]?.denominator, 2);
  assert.equal(watchTiles[2]?.value, 1);
  assert.equal(watchTiles[3]?.numerator, 3);
  assert.equal(watchTiles[3]?.denominator, 3);

  for (const tile of [...profileTiles, ...watchTiles]) {
    const hint = resolveMetricHint(tile);
    assert.ok(hint.length > 0 && hint.length <= 16, `Hint too long: ${hint}`);
    const explanation = resolveMetricExplanationText(tile);
    assert.ok(explanation.length > 0);
    for (const forbidden of [
      "/api/",
      "min_n",
      "auto_update_enabled",
      "stale_hours",
      "freshness_status",
      "next_scheduled_at",
      "offline_fixture",
      "实网",
      "夹具",
    ]) {
      assert.equal(
        explanation.includes(forbidden),
        false,
        `Plain metric explanation leaks jargon "${forbidden}": ${explanation}`,
      );
    }
  }

  assert.equal(getMatrixCellBadge("covered").label, "已覆盖");
  assert.equal(getMatrixCellBadge("thin").label, "样本不足");
  assert.equal(getMatrixCellBadge("gap").label, "缺词 · 去补充");
  assert.equal(getMatrixCellBadge("mystery").label, "未测");
  assert.equal(getMatrixCellTone("covered"), "success");
  assert.equal(getMatrixCellTone("thin"), "warning");
  assert.equal(getMatrixCellTone("gap"), "danger");
  assert.equal(getMatrixCellTone("mystery"), "neutral");

  const boundarySummary = {
    total: 4,
    topic_counts: {
      active_total: 4,
      retained_count: 2,
      pending_candidate_count: 2,
      monitored_count: 1,
      archived_rejected_count: 0,
      live_with_volume_count: 1,
      live_sample_only_count: 0,
      pending_live_count: 3,
      gap_cell_count: 10,
    },
    product_line_country_matrix: {
      product_lines: [
        { value: "吸奶器(P0)", priority: "P0", sub_categories: [] },
        { value: "喂养(P0)", priority: "P0", sub_categories: [] },
        { value: "婴幼儿(P0)", priority: "P0", sub_categories: [] },
        { value: "服纺(P1)", priority: "P1", sub_categories: [] },
        { value: "家纺与出行(P1)", priority: "P1", sub_categories: [] },
      ],
      countries: ["UK", "FR", "DE", "IT", "ES", "PL", "Global"],
      rows: Array.from({ length: 7 }, (_, i) => ({
        country_code: ["UK", "FR", "DE", "IT", "ES", "PL", "Global"][i]!,
        cells: [],
      })),
      gap_cells: 10,
    },
    country_category_matrix: {
      covered_cells: 12,
      gap_cells: 36,
    },
  } as unknown as AnalyticsSummary;
  assert.equal(
    summarizeAnalyticsBoundary(boundarySummary),
    "全量词条 4 条 · 已覆盖 25 格 · 缺词 10 格",
  );
  assert.equal(summarizeAnalyticsBoundary(null), "尚待读取分析数据");
  const boundaryText = summarizeAnalyticsBoundary(boundarySummary);
  for (const forbidden of ["min_n", "离线夹具", "实网", "夹具"]) {
    assert.equal(boundaryText.includes(forbidden), false);
  }

  const coverage: ChannelCoverage = {
    dataset: "channel_coverage",
    total: 12,
    min_n: 3,
    network_mode: "offline",
    core_tag_types: ["品牌词", "品类词", "产品词", "功能卖点词", "用户需求词", "使用场景词"],
    channels: [
      {
        channel: "红人营销",
        total_count: 8,
        p0_count: 2,
        p1_count: 2,
        p0_p1_count: 4,
        by_tag_type: { 产品词: 4, 人群标签: 4 },
        dominant_tag_types: [{ tag_type: "产品词", count: 4 }],
        missing_core_tag_types: ["品牌词", "品类词"],
        has_tag_type_imbalance: true,
        sample_insufficient: false,
      },
      {
        channel: "UGC",
        total_count: 2,
        p0_count: 1,
        p1_count: 0,
        p0_p1_count: 1,
        by_tag_type: { 产品词: 2 },
        dominant_tag_types: [{ tag_type: "产品词", count: 2 }],
        missing_core_tag_types: [],
        has_tag_type_imbalance: false,
        sample_insufficient: true,
      },
    ],
  };
  const matrix = buildChannelMatrix(coverage);
  assert.equal(matrix.rows.length, TAG_TYPES.length);
  assert.equal(matrix.p0p1ByChannel["红人营销"], 4);
  assert.equal(matrix.rows.find((row) => row.tagType === "产品词")?.countsByChannel["红人营销"], 4);
  assert.equal(diagnoseChannel(coverage.channels[0]!).label, "存在词型偏科");
  assert.equal(diagnoseChannel(coverage.channels[1]!).label, "样本不足");

  const groups: PlatformCaliberGroup[] = [
    {
      platform_code: "FB",
      platform: "facebook",
      stat_caliber: "其他",
      count: 2,
      measured_count: 0,
      unevaluated_count: 2,
      unavailable_count: 0,
      manual_count: 2,
      auto_collect_count: 0,
      mean: null,
      median: null,
      p75: null,
      max: null,
      rising_trend_count: 0,
      rising_trend_ratio: null,
      p0_p1_count: 1,
    },
    {
      platform_code: "IG",
      platform: "instagram",
      stat_caliber: "帖子量",
      count: 5,
      measured_count: 5,
      unevaluated_count: 0,
      unavailable_count: 0,
      manual_count: 0,
      auto_collect_count: 5,
      mean: 100,
      median: 90,
      p75: 120,
      max: 200,
      rising_trend_count: 2,
      rising_trend_ratio: 0.4,
      p0_p1_count: 3,
    },
  ];
  const sorted = sortCaliberGroups(groups);
  assert.deepEqual(
    sorted.map((group) => group.platform_code),
    ["IG", "FB"],
  );
  assert.equal(describeCaliberGroup(sorted[0]!), "自动采集");
  assert.equal(describeCaliberGroup(sorted[1]!), "手工维护 2 条");
});

test("URL search query initial filters parse supported Wave 3 filters", () => {
  const parsed = extractInitialFiltersFromSearch(
    "?country_code=DE&tag_type=%E4%BA%A7%E5%93%81%E8%AF%8D&usage_priority=P0%E5%BF%85%E9%A1%BB%E4%BD%BF%E7%94%A8&marketing_channel=UGC&tab=analytics",
  );
  assert.equal(parsed.filters.country_code, "DE");
  assert.equal(parsed.filters.tag_type, "产品词");
  assert.equal(parsed.filters.usage_priority, "P0必须使用");
  assert.equal(parsed.filters.marketing_channel, "UGC");
  assert.equal(parsed.tab, "analytics");
});

test("URL profile_id filter soft-drops invalid UUID and keeps valid one", () => {
  const valid = extractInitialFiltersFromSearch(
    "?profile_id=44444444-4444-5444-8444-444444444444",
  );
  assert.equal(
    valid.filters.profile_id,
    "44444444-4444-5444-8444-444444444444",
  );

  // 非法 UUID 直接忽略，不进入后端请求，避免 FastAPI 422 页面报错。
  const invalid = extractInitialFiltersFromSearch("?profile_id=not-a-uuid&country_code=DE");
  assert.equal(invalid.filters.profile_id, undefined);
  assert.equal(invalid.filters.country_code, "DE");

  // 非法枚举值同样被忽略，回退默认列表态；合法枚举保留。
  const badEnum = extractInitialFiltersFromSearch(
    "?platform=bogus&sort=not-a-sort&status=bogus&country_code=ZZ&tag_type=not-a-tag&locale=xx-XX&view=candidates",
  );
  assert.deepEqual(badEnum.filters, {});
  assert.equal(badEnum.tab, "candidates");
  const goodEnum = extractInitialFiltersFromSearch(
    "?platform=instagram&sort=heat_desc&status=monitored&country_code=DE&tag_type=%E4%BA%A7%E5%93%81%E8%AF%8D&locale=de-DE",
  );
  assert.equal(goodEnum.filters.platform, "instagram");
  assert.equal(goodEnum.filters.sort, "heat_desc");
  assert.equal(goodEnum.filters.status, "monitored");
  assert.equal(goodEnum.filters.country_code, "DE");
  assert.equal(goodEnum.filters.tag_type, "产品词");
  assert.equal(goodEnum.filters.locale, "de-DE");
});

test("URL search query supports view param, view precedence and shorthand prefilter mapping", () => {
  assert.equal(extractInitialFiltersFromSearch("?view=analytics").tab, "analytics");
  assert.equal(
    extractInitialFiltersFromSearch("?tab=candidates").tab,
    "candidates",
  );
  assert.equal(
    extractInitialFiltersFromSearch("?view=candidates&tab=analytics").tab,
    "candidates",
  );
  assert.equal(
    extractInitialFiltersFromSearch("?view=unknown&tab=analytics").tab,
    "analytics",
  );

  const shorthand = extractInitialFiltersFromSearch(
    "?view=analytics&country=DE&category=%E5%90%B8%E5%A5%B6%E5%99%A8",
  );
  assert.equal(shorthand.filters.country_code, "DE");
  assert.equal(shorthand.filters.applicable_category, "吸奶器");

  const canonical = extractInitialFiltersFromSearch(
    "?country_code=FR&country=DE&applicable_category=%E9%98%B2%E6%BA%A2%E4%B9%B3%E5%9E%AB&category=%E5%90%B8%E5%A5%B6%E5%99%A8",
  );
  assert.equal(canonical.filters.country_code, "FR");
  assert.equal(canonical.filters.applicable_category, "防溢乳垫");

  assert.equal(normalizeTopicRadarTab(" candidates "), "candidates");
  assert.equal(normalizeTopicRadarTab("bogus"), null);
});

test("topic radar view URL sync sets view for subviews and removes view/tab for table while preserving params", () => {
  assert.equal(buildTopicRadarViewSearch("", "analytics"), "?view=analytics");
  assert.equal(
    buildTopicRadarViewSearch(
      "?country=DE&view=analytics&tab=table",
      "candidates",
    ),
    "?country=DE&view=candidates",
  );
  assert.equal(
    buildTopicRadarViewSearch(
      "?view=candidates&country=DE&tab=analytics",
      "table",
    ),
    "?country=DE",
  );
  assert.equal(buildTopicRadarViewSearch("?tab=analytics", "table"), "");
  assert.equal(buildTopicRadarViewSearch("?view=table", "table"), "");
});
