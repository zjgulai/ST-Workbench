import assert from "node:assert/strict";
import test from "node:test";

import {
  assessBriefEvidenceCompleteness,
  buildDraftMarkdown,
  buildViralsMetricTiles,
  buildVocMetricTiles,
  filterViralMechanisms,
  isDraftReadyToLock,
  parseBriefQueryPrefill,
  parseDraftQueryPrefill,
  resolveCountryDisclosure,
} from "../lib/trend-workbench.ts";
import { resolveMetricTileDisplay } from "../lib/metric-display.ts";
import type {
  BriefItem,
  DraftApprovalChecklistItem,
  DraftDisclosureCheck,
  DraftItem,
  ViralMechanismCluster,
  ViralsSummary,
  VocSummary,
} from "../lib/api/trend-workbench.ts";

const EM_DASH = String.fromCodePoint(0x2014);

const IRON_LAW_FOOTER =
  "证据边界铁律：离线夹具与受限样本不等于全网真相 · 机器输出趋势判据与多身份草稿，最终选题与发布须经人工拍板";

function collectDisplayText(tiles: ReturnType<typeof buildVocMetricTiles>): string[] {
  const lines: string[] = [];
  for (const tile of tiles) {
    const display = resolveMetricTileDisplay(tile);
    lines.push(
      display.mainValue,
      display.unit ?? "",
      display.sampleText,
      display.samplingLayerLabel,
      display.windowText,
      display.targetText,
      display.statusLabel,
      display.observedAtText,
      display.staleLabel ?? "",
      display.basisText ?? "",
    );
  }
  return lines;
}

function makeVocSummary(overrides: Record<string, unknown> = {}): VocSummary {
  const base = {
    run_id: "run-20261029-v2",
    generated_at: "2026-10-29T00:00:00Z",
    delivery_state: { local_only: true },
    g7_status: "BLOCKED",
    metric_rows_count: 0,
    zero_metric_row_reason: "G7 双编码员未执行，无逐字段 agreement",
    quantitative_metrics: [
      {
        metric_id: "overall_negative_sentiment_share",
        status: "unevaluated",
        display_label: "未测",
        blocked_reason: "g7_status=BLOCKED",
      },
    ],
    counts: {
      raw_objects: 430,
      occurrences: 430,
      occurrences_raw: 430,
      occurrences_deduplicated: 430,
      canonical_records: 423,
      frame_memberships: 432,
      annotations: 593,
      metric_rows: 0,
      raw_by_source: { reddit: 250, tiktok_shop: 180 },
      canonical_by_source: { reddit: 248, tiktok_shop: 175 },
      frame_counts: {
        natural: 149,
        diagnostic: 8,
        qualitative_seed: 100,
        tiktok_shop_verified: 175,
      },
      deduction_reasons: {},
    },
    evidence_ledger: [
      { stage: "raw_object", count: 430, blocked: false },
      { stage: "occurrence", count: 430, blocked: false },
      { stage: "canonical_record", count: 423, blocked: false },
      { stage: "frame_membership", count: 432, blocked: false },
      { stage: "annotation", count: 593, blocked: false },
      { stage: "metric_row", count: 0, blocked: true },
    ],
    frames: [
      { frame: "natural", count: 149, platform: "reddit", can_use_prevalence: false },
      { frame: "diagnostic", count: 8, platform: "reddit", can_use_prevalence: false },
      { frame: "qualitative_seed", count: 100, platform: "reddit", can_use_prevalence: false },
      { frame: "tiktok_shop_verified", count: 175, platform: "tiktok_shop", can_use_prevalence: false },
    ],
    platforms: [
      { platform: "reddit", canonical_records: 248, raw_objects: 250, cross_platform_comparable: false },
      { platform: "tiktok_shop", canonical_records: 175, raw_objects: 180, cross_platform_comparable: false },
    ],
    gates: [],
    forbidden_conclusions: [],
    claims: [],
    recommendations: [],
    evidence_grades: {},
    workspace_brief_ref_count: 2,
    d10_state: "insufficient_sample",
    evidence_boundary: {
      source_state: "limited",
      data_mode: "snapshot_archive",
      provenance_mode: "snapshot_archive",
      sample_n: 423,
      min_n: 30,
      window: "run-20261029-v2 · 2026-07-01..2026-10-29",
      caveats: ["g7_status=BLOCKED", "metric_rows=0", "四 frame 独立分母"],
      sample: {
        n: 423,
        min_n: 30,
        sample_status: "sufficient",
        basis: "canonical_records 去重计数",
      },
      freshness: {
        observed_at: "2026-10-29T00:00:00Z",
        ttl_days: 14,
        is_stale: true,
      },
      limitations: ["g7_status=BLOCKED"],
    },
    ...overrides,
  };
  return base as unknown as VocSummary;
}

function makeViralsSummary(): ViralsSummary {
  return {
    sample_overview: {
      n_videos: 288,
      comments_total: 47073,
      comments_parsed: 47069,
      window_label: "2026-10",
      window_end: "2026-10-28",
      source_status: "snapshot_only",
      generation_available: false,
      generation_reason_code: "source_not_connected",
      title: "TikTok 母婴爆款拆解",
      summary: "288 条非随机爆款样本",
      generated_at: "2026-10-31T00:00:00Z",
    },
    seasonality_warning: {
      halloween_videos: 64,
      halloween_share: 0.2222,
      halloween_share_pct: 22.2,
      non_halloween_videos: 224,
      non_halloween_share: 0.7778,
      halloween_median_play: 3200000,
      non_halloween_median_play: 2350000,
      high_tier_total: 116,
      high_tier_non_halloween: 71,
      note: "万圣节节点偏差 22.2%，常态样本隔离 224 条",
    },
    replicability_stats: {
      n_total: 288,
      tiers: {
        high: { n: 116, share: 0.4028 },
        medium: { n: 126, share: 0.4375 },
        low: { n: 45, share: 0.1562 },
        unknown: { n: 1, share: 0.0035 },
      },
    },
    mechanisms: [
      {
        cluster_id: "F1",
        family_id: "F1",
        name: "反差反转类",
        n_videos: 181,
        median_play: 2600000,
        is_high_replicable_low_saturation: true,
        is_seasonal_skewed: false,
        replicability: { high_share: 0.45 },
        saturation: { status_label: "高可复刻低饱和" },
      },
      {
        cluster_id: "F4",
        family_id: "F4",
        name: "节点借势类",
        n_videos: 91,
        median_play: 3100000,
        is_high_replicable_low_saturation: false,
        is_seasonal_skewed: true,
        replicability: { high_share: 0.25 },
        saturation: { status_label: "季节偏态隔离" },
      },
      {
        cluster_id: "F8",
        family_id: "F8",
        name: "真实实证类",
        n_videos: 25,
        median_play: 1800000,
        is_high_replicable_low_saturation: true,
        is_seasonal_skewed: false,
        replicability: { high_share: 0.4 },
        saturation: { status_label: "高可复刻低饱和" },
      },
    ],
    saturation_overview: {},
    theme_motifs: [],
    comment_opportunities: [],
    comment_intents: {},
    archive_report: {},
    d10_state: "stale",
    evidence_boundary: {
      source_state: "limited",
      data_mode: "snapshot_archive",
      provenance_mode: "snapshot_archive",
      sample_n: 288,
      min_n: 30,
      window: "2026-10-01..2026-10-28（abi_migtest 本地快照）",
      caveats: ["非随机样本", "万圣节节点偏差 22.2%", "source_status=snapshot_only"],
      sample: {
        n: 288,
        min_n: 30,
        sample_status: "sufficient",
        basis: "abi_migtest 2026-10 本地快照",
      },
      freshness: {
        observed_at: "2026-10-31T00:00:00Z",
        ttl_days: 14,
        is_stale: true,
      },
      limitations: ["非随机样本"],
    },
  } as unknown as ViralsSummary;
}

function makeChecklist(
  checkedOverrides: Partial<Record<string, boolean>> = {},
): DraftApprovalChecklistItem[] {
  const items = [
    { id: "native_oral_proofread", label: "母语口语审校确认", required: true },
    { id: "local_disclosure_placed", label: "当地商业披露位置确认", required: true },
    { id: "fact_anchor_verified", label: "产品档案事实锚点核对", required: true },
    { id: "safety_and_g7_guard", label: "非医疗安全边界与 G7 定量阻断确认", required: true },
  ];
  return items.map((item) => ({
    ...item,
    checked: checkedOverrides[item.id] ?? false,
  })) as unknown as DraftApprovalChecklistItem[];
}

function makeDisclosureChecks(
  failedId?: string,
): DraftDisclosureCheck[] {
  const items = [
    {
      id: "g7_blocked_sentiment_excluded",
      check_id: "g7_blocked_sentiment_excluded",
      label: "G7 阻断定量情绪排除",
      passed: true,
      details: "未引用 G7 阻断的情绪占比",
    },
    {
      id: "commercial_disclosure_isolated",
      check_id: "commercial_disclosure_isolated",
      label: "商业披露隔离",
      passed: true,
      details: "Anzeige / Werbung 独立隔离呈现",
    },
    {
      id: "fact_anchor_locked",
      check_id: "fact_anchor_locked",
      label: "事实锚点锁定",
      passed: true,
      details: "仅使用产品档案已核词素",
    },
    {
      id: "non_medical_safety_boundary",
      check_id: "non_medical_safety_boundary",
      label: "非医疗安全边界",
      passed: true,
      details: "不宣称医疗功效",
    },
    {
      id: "fc_forbidden_conclusions_guard",
      check_id: "fc_forbidden_conclusions_guard",
      label: "FC 禁止结论守卫",
      passed: true,
      details: "已通过 FC-01..FC-12 拦截",
    },
    {
      id: "no_auto_publish",
      check_id: "no_auto_publish",
      label: "不自动发布",
      passed: true,
      details: "人工拍板锁稿",
    },
  ];
  return items.map((item) =>
    item.id === failedId
      ? { ...item, passed: false, details: "商业披露未隔离" }
      : item,
  ) as unknown as DraftDisclosureCheck[];
}

function makeDraftFixture(): DraftItem {
  const checklist = makeChecklist({
    native_oral_proofread: true,
    local_disclosure_placed: true,
    fact_anchor_verified: true,
    safety_and_g7_guard: true,
  });
  const draft = {
    id: "draft-1",
    workspace_id: "ws-1",
    brief_id: "brief-1",
    profile_id: "profile-1",
    country_code: "DE",
    locale: "de-DE",
    embedded_hashtags: ["#Milchpumpe", "#StillenMama"],
    koc_script: {
      identity_label: "素人真实痛点测评号（KOC / 亲历者视角）",
      persona: "亲历者日常口吻",
      hook_00_03s: "KOC_HOOK_00_03_TEXT 凌晨三点喂奶腰酸到直不起来",
      body_03_20s: "KOC_BODY_03_20_TEXT 双边静音与夜间场景真实体感",
      cta_20_30s: "KOC_CTA_20_30_TEXT 评论区聊聊你最在意的夜间场景",
      commercial_disclosure: "Anzeige / Werbung",
      commercial_disclosure_note: "独立隔离展示当地商业合作披露标签（禁止隐藏）",
      safety_boundary_note: "非医疗母婴安全边界：仅记录个人日常使用体感，不构成医疗建议",
    },
    official_script: {
      identity_label: "品牌官方专业发声号（Official / 专业顾问视角）",
      persona: "育儿产品顾问官方口吻",
      hook_00_03s: "OFFICIAL_HOOK_00_03_TEXT 直答夜间吸奶噪音与贴合顾虑",
      body_03_20s: "OFFICIAL_BODY_03_20_TEXT Milchpumpe 五维档案事实与非医疗安全边界声明",
      cta_20_30s: "OFFICIAL_CTA_20_30_TEXT 前往品牌自有官方频道查看使用说明",
      commercial_disclosure: "Anzeige / Werbung",
      commercial_disclosure_note: "独立隔离展示当地商业合作披露标签（禁止隐藏）",
      official_channel_marker: "品牌自有官方频道 / Official Brand Channel",
      safety_boundary_note: "非医疗母婴安全边界声明：不替代医生诊断、治疗或临床建议",
    },
    fact_anchors: [
      {
        anchor_id: "profile.product_name.0",
        field: "product_name",
        label_zh: "产品名称",
        value: "Milchpumpe",
        source_type: "product_profile_native_lexicon",
        source_id: "profile-1",
        verified: true,
      },
      {
        anchor_id: "profile.selling_points.0",
        field: "selling_points",
        label_zh: "核心卖点",
        value: "Leise Doppelpumpe",
        source_type: "product_profile_native_lexicon",
        source_id: "profile-1",
        verified: true,
      },
    ],
    disclosure_checks: makeDisclosureChecks(),
    approval_checklist: checklist,
    status: "pending_signoff",
    version: 2,
    locked_by: null,
    locked_at: null,
    generation_mode: "deterministic_template",
    generation_meta: {
      template_engine: "offline_deterministic_v1",
      llm_used: false,
    },
  };
  return draft as unknown as DraftItem;
}

test("VOC boundary mapping locks G7 blocked quantitative share to 未测 and never fakes 423 on not_built", () => {
  const tiles = buildVocMetricTiles(makeVocSummary());
  assert.equal(tiles.length, 4);

  const g7Tile = tiles[2];
  assert.ok(g7Tile);
  assert.equal(g7Tile.status, "unevaluated");

  const g7Display = resolveMetricTileDisplay(g7Tile);
  assert.equal(g7Display.mainValue, "未测");
  assert.equal(g7Display.statusLabel, "未测");
  assert.equal(g7Display.mainValue.includes(EM_DASH), false);
  assert.equal(g7Display.statusLabel.includes(EM_DASH), false);

  for (const text of collectDisplayText(tiles)) {
    assert.equal(text.includes(EM_DASH), false);
  }

  const notBuiltSummary = makeVocSummary({
    d10_state: "unconfigured",
    counts: null,
    workspace_brief_ref_count: 0,
    evidence_boundary: {
      source_state: "not_built",
      data_mode: "snapshot_archive",
      provenance_mode: "snapshot_archive",
      sample_n: 0,
      min_n: 30,
      window: "未接入",
      caveats: ["voc_pipeline artifacts missing"],
      sample: { n: 0, min_n: 30, sample_status: "unmeasured", basis: "" },
      freshness: { observed_at: null, ttl_days: 14, is_stale: false },
      limitations: [],
    },
  });

  const nullTiles = buildVocMetricTiles(null);
  assert.equal(nullTiles.length, 4);
  for (const tile of nullTiles) {
    assert.equal(tile.status, "unconfigured");
    const display = resolveMetricTileDisplay(tile);
    assert.equal(display.mainValue.includes("423"), false);
    assert.equal(display.mainValue.includes(EM_DASH), false);
    assert.equal(display.statusLabel.includes(EM_DASH), false);
  }

  const notBuiltTiles = buildVocMetricTiles(notBuiltSummary);
  assert.equal(notBuiltTiles.length, 4);
  for (const tile of notBuiltTiles) {
    assert.equal(tile.status, "not_built");
    const display = resolveMetricTileDisplay(tile);
    assert.equal(display.mainValue.includes("423"), false);
    assert.equal(display.mainValue.includes(EM_DASH), false);
    assert.equal(display.statusLabel.includes(EM_DASH), false);
  }
});

test("Virals boundary mapping exposes 288 videos, 47073 comments, 224 non-halloween and 22.2% seasonal skew", () => {
  const tiles = buildViralsMetricTiles(makeViralsSummary());
  assert.equal(tiles.length, 4);

  const displays = tiles.map((tile) => resolveMetricTileDisplay(tile));
  const allLines = collectDisplayText(tiles);
  const joined = allLines.join(" | ");

  assert.equal(displays[0]?.mainValue, "288");
  assert.match(displays[1]?.mainValue ?? "", /47,?073/);
  assert.ok(
    joined.includes("224"),
    "expected non-halloween sample 224 to be mentioned",
  );
  assert.match(joined, /22\.2%/);

  for (const line of allLines) {
    assert.equal(line.includes(EM_DASH), false);
  }
});

test("dual-identity country disclosure mapping returns exact localized labels", () => {
  const expectations: ReadonlyArray<readonly [string, string]> = [
    ["DE", "Anzeige / Werbung"],
    ["FR", "Collaboration commerciale"],
    ["UK", "Ad / Gifted partnership"],
    ["ES", "Publicidad"],
    ["IT", "Pubblicità"],
    ["PL", "Współpraca reklamowa"],
    ["Global", "Paid partnership / Sponsored"],
  ];

  for (const [countryCode, expectedLabel] of expectations) {
    const resolved = resolveCountryDisclosure(countryCode);
    assert.equal(resolved.countryCode, countryCode);
    assert.equal(resolved.label, expectedLabel);
    assert.equal(resolved.label.includes(EM_DASH), false);
  }
});

test("lock checklist gate requires all required items checked and all disclosure checks passed", () => {
  const allPassedDisclosure = makeDisclosureChecks();

  const partialChecklist = makeChecklist({
    native_oral_proofread: true,
    local_disclosure_placed: true,
    fact_anchor_verified: true,
  });
  const partialResult = isDraftReadyToLock(
    partialChecklist,
    allPassedDisclosure,
  );
  assert.equal(partialResult.ready, false);
  assert.equal(partialResult.uncheckedCount, 1);
  assert.equal(partialResult.failedDisclosureCount, 0);

  const allChecked = makeChecklist({
    native_oral_proofread: true,
    local_disclosure_placed: true,
    fact_anchor_verified: true,
    safety_and_g7_guard: true,
  });
  const failedDisclosureResult = isDraftReadyToLock(
    allChecked,
    makeDisclosureChecks("commercial_disclosure_isolated"),
  );
  assert.equal(failedDisclosureResult.ready, false);
  assert.equal(failedDisclosureResult.uncheckedCount, 0);
  assert.equal(failedDisclosureResult.failedDisclosureCount, 1);

  const readyResult = isDraftReadyToLock(allChecked, allPassedDisclosure);
  assert.equal(readyResult.ready, true);
  assert.equal(readyResult.uncheckedCount, 0);
  assert.equal(readyResult.failedDisclosureCount, 0);
});

test("Markdown export includes KOC/Official scripts, isolated disclosure, hashtags, anchors, checklist and iron law footer", () => {
  const draft = makeDraftFixture();
  const markdown = buildDraftMarkdown(draft);

  assert.equal(typeof markdown, "string");
  assert.ok(markdown.includes("KOC_HOOK_00_03_TEXT"));
  assert.ok(markdown.includes("KOC_BODY_03_20_TEXT"));
  assert.ok(markdown.includes("KOC_CTA_20_30_TEXT"));
  assert.ok(markdown.includes("OFFICIAL_HOOK_00_03_TEXT"));
  assert.ok(markdown.includes("OFFICIAL_BODY_03_20_TEXT"));
  assert.ok(markdown.includes("OFFICIAL_CTA_20_30_TEXT"));
  assert.ok(markdown.includes("Anzeige / Werbung"));
  assert.ok(markdown.includes("#Milchpumpe"));
  assert.ok(markdown.includes("#StillenMama"));
  assert.ok(markdown.includes("产品名称"));
  assert.ok(markdown.includes("Milchpumpe"));
  assert.ok(markdown.includes("母语口语审校确认"));
  assert.ok(markdown.includes(IRON_LAW_FOOTER));
  assert.equal(markdown.includes(EM_DASH), false);
});

test("brief query prefill validates UUID ids and soft-drops invalid params", () => {
  const valid = parseBriefQueryPrefill(
    "?item_id=11111111-1111-5111-8111-111111111111"
      + "&voc_id=c-1opsx7o&viral_cluster=F8"
      + "&brief_id=22222222-2222-5222-8222-222222222222",
  );
  assert.equal(valid.itemId, "11111111-1111-5111-8111-111111111111");
  assert.equal(valid.vocId, "c-1opsx7o");
  assert.equal(valid.viralCluster, "F8");
  assert.equal(valid.briefId, "22222222-2222-5222-8222-222222222222");

  // 非法 UUID 与超长标识符必须被软兜底丢弃，回退默认列表态而非发 422。
  const invalid = parseBriefQueryPrefill(
    "?item_id=abc&voc_id=" + "x".repeat(65) + "&brief_id=%3Cscript%3E",
  );
  assert.equal(invalid.itemId, null);
  assert.equal(invalid.vocId, null);
  assert.equal(invalid.briefId, null);

  const invalidDraft = parseDraftQueryPrefill(
    "?draft_id=not-a-uuid&brief_id=33333333-3333-5333-8333-333333333333",
  );
  assert.equal(invalidDraft.draftId, null);
  assert.equal(invalidDraft.briefId, "33333333-3333-5333-8333-333333333333");

  const incomplete = assessBriefEvidenceCompleteness({
    primary_item_id: null,
    hashtag_ids: [],
    profile_id: null,
    voc_record_ids: [],
    viral_cluster_id: null,
  } as Pick<
    BriefItem,
    | "primary_item_id"
    | "hashtag_ids"
    | "profile_id"
    | "voc_record_ids"
    | "viral_cluster_id"
  >);

  assert.equal(incomplete.hasHashtag, false);
  assert.equal(incomplete.hasProfile, false);
  assert.equal(incomplete.hasVoc, false);
  assert.equal(incomplete.hasViral, false);
  assert.equal(incomplete.readyCount, 0);
  assert.equal(incomplete.totalCount, 4);
  assert.equal(incomplete.missingLabels.length, 4);
  for (const label of incomplete.missingLabels) {
    assert.ok(
      label.includes("未关联"),
      `expected missing label to include 未关联, got ${label}`,
    );
  }

  const partial = assessBriefEvidenceCompleteness({
    primary_item_id: "item-1",
    hashtag_ids: ["item-1"],
    profile_id: "profile-1",
    voc_record_ids: [],
    viral_cluster_id: null,
  } as Pick<
    BriefItem,
    | "primary_item_id"
    | "hashtag_ids"
    | "profile_id"
    | "voc_record_ids"
    | "viral_cluster_id"
  >);
  assert.equal(partial.readyCount, 2);
  assert.equal(partial.missingLabels.length, 2);

  const complete = assessBriefEvidenceCompleteness({
    primary_item_id: "item-1",
    hashtag_ids: ["item-1"],
    profile_id: "profile-1",
    voc_record_ids: ["c-1"],
    viral_cluster_id: "F8",
  } as Pick<
    BriefItem,
    | "primary_item_id"
    | "hashtag_ids"
    | "profile_id"
    | "voc_record_ids"
    | "viral_cluster_id"
  >);
  assert.equal(complete.readyCount, 4);
  assert.equal(complete.missingLabels.length, 0);
});

test("viral mechanism filter handles onlyHighLowSat, onlySeasonalSkewed and keyword query", () => {
  const mechanisms = [
    {
      cluster_id: "F1",
      family_id: "F1",
      name: "反差反转类",
      definition: "前 3 秒形成强烈反差",
      is_high_replicable_low_saturation: true,
      is_seasonal_skewed: false,
    },
    {
      cluster_id: "F4",
      family_id: "F4",
      name: "节点借势类",
      definition: "万圣节节点变装借势",
      is_high_replicable_low_saturation: false,
      is_seasonal_skewed: true,
    },
    {
      cluster_id: "F6",
      family_id: "F6",
      name: "教程实用类",
      definition: "步骤拆解与育儿 DIY 妙招",
      is_high_replicable_low_saturation: false,
      is_seasonal_skewed: false,
    },
    {
      cluster_id: "F8",
      family_id: "F8",
      name: "真实实证类",
      definition: "真实场景持续使用测评",
      is_high_replicable_low_saturation: true,
      is_seasonal_skewed: false,
    },
  ] as unknown as ViralMechanismCluster[];

  assert.equal(filterViralMechanisms(mechanisms, {}).length, 4);
  assert.deepEqual(
    filterViralMechanisms(mechanisms, { onlyHighLowSat: true }).map(
      (item) =>
        (item as unknown as Record<string, unknown>).cluster_id ??
        item.family_id ??
        item.id,
    ),
    ["F1", "F8"],
  );
  assert.deepEqual(
    filterViralMechanisms(mechanisms, { onlySeasonalSkewed: true }).map(
      (item) =>
        (item as unknown as Record<string, unknown>).cluster_id ??
        item.family_id ??
        item.id,
    ),
    ["F4"],
  );
  assert.deepEqual(
    filterViralMechanisms(mechanisms, { q: "教程" }).map(
      (item) =>
        (item as unknown as Record<string, unknown>).cluster_id ??
        item.family_id ??
        item.id,
    ),
    ["F6"],
  );
});
