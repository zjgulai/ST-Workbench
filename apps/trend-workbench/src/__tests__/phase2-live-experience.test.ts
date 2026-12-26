import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  ApiError,
  getApiErrorCode,
  mapApiErrorToD10State,
} from "../lib/api-client.ts";
import {
  DATA_ORIGIN_FILTER_OPTIONS,
  DATA_ORIGIN_LABELS,
  dataOriginBadgeVariant,
  extractInitialFiltersFromSearch,
  formatDataOrigin,
  resolveDataOrigin,
} from "../lib/topic-radar.ts";
import {
  formatEngineBalanceText,
  formatQuotaUsage,
  formatUsdAmount,
  isSafeHttpUrl,
  sanitizeExaCandidates,
  sanitizeSamplePosts,
} from "../lib/topic-radar-phase2.ts";
import {
  formatActiveTopicProviderLabel,
  getLiveEngineStateTone,
} from "../lib/trend-workbench.ts";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));
const EM_DASH = String.fromCodePoint(0x2014);

test("Phase 2 data origin labels, badges and URL filter parsing stay plain-language compatible", () => {
  assert.deepEqual(Object.keys(DATA_ORIGIN_LABELS), [
    "offline_fixture",
    "live_hybrid",
    "live_tikhub",
    "live_monid",
    "manual_import",
  ]);
  assert.equal(formatDataOrigin("offline_fixture"), "系统示例");
  assert.equal(formatDataOrigin("live_hybrid"), "实时采集");
  assert.equal(formatDataOrigin("live_tikhub"), "实时采集");
  assert.equal(formatDataOrigin("live_monid"), "实时采集");
  assert.equal(formatDataOrigin("manual_import"), "手工导入");
  assert.equal(formatDataOrigin(null), "系统示例");
  assert.equal(formatDataOrigin("custom_origin"), "custom_origin");

  for (const label of Object.values(DATA_ORIGIN_LABELS)) {
    for (const forbidden of ["离线", "实网", "夹具", "TikHub", "Monid"]) {
      assert.equal(
        label.includes(forbidden),
        false,
        `Data origin label must stay plain-language, found "${forbidden}" in "${label}"`,
      );
    }
  }

  assert.equal(resolveDataOrigin({ data_origin: "live_hybrid" }), "live_hybrid");
  assert.equal(resolveDataOrigin({ data_origin: null }), "offline_fixture");
  assert.equal(resolveDataOrigin({ data_origin: "unknown" }), "offline_fixture");

  assert.equal(dataOriginBadgeVariant("live_hybrid"), "success");
  assert.equal(dataOriginBadgeVariant("live_tikhub"), "success");
  assert.equal(dataOriginBadgeVariant("live_monid"), "success");
  assert.equal(dataOriginBadgeVariant("offline_fixture"), "info");
  assert.equal(dataOriginBadgeVariant("manual_import"), "neutral");

  assert.equal(DATA_ORIGIN_FILTER_OPTIONS.length, 4);
  assert.deepEqual(DATA_ORIGIN_FILTER_OPTIONS, [
    { value: "", label: "全部" },
    { value: "live", label: "实时数据" },
    { value: "offline_fixture", label: "示例数据" },
    { value: "manual_import", label: "手工导入" },
  ]);

  const parsed = extractInitialFiltersFromSearch(
    "?data_origin=live_hybrid&platform=instagram",
  );
  assert.equal(parsed.filters.data_origin, "live_hybrid");
  assert.equal(parsed.filters.platform, "instagram");

  const liveBucket = extractInitialFiltersFromSearch("?data_origin=live");
  assert.equal(liveBucket.filters.data_origin, "live");

  const offlineBucket = extractInitialFiltersFromSearch(
    "?data_origin=offline_fixture",
  );
  assert.equal(offlineBucket.filters.data_origin, "offline_fixture");

  const manualBucket = extractInitialFiltersFromSearch(
    "?data_origin=manual_import",
  );
  assert.equal(manualBucket.filters.data_origin, "manual_import");

  const invalid = extractInitialFiltersFromSearch("?data_origin=bogus");
  assert.equal(invalid.filters.data_origin, undefined);
});

test("sample post sanitization strips emoji, em dash and forbidden words and blocks unsafe URLs", () => {
  const posts = sanitizeSamplePosts(
    [
      {
        id: "p1",
        title: "Tire-lait électrique \u{1F525} 大盘推荐 \u2014 真实体验",
        author: " @Maman_Lait ",
        url: "https://www.instagram.com/p/abc123/",
        like_count: 1234,
        comment_count: 45,
        view_count: 0,
        published_at: "2026-12-20T10:00:00Z",
        co_hashtags: ["#MamanAllaitante", " #Allaitement ", "#", "#TireLait\u{1F680}"],
      },
      {
        id: "p2",
        title: "",
        author: "",
        url: "javascript:alert(1)",
        like_count: -5,
        comment_count: null,
        view_count: null,
        published_at: null,
        co_hashtags: [],
      },
    ],
    5,
  );
  assert.equal(posts.length, 2);
  const first = posts[0]!;
  assert.equal(first.title.includes(EM_DASH), false);
  assert.equal(first.title.includes("\u{1F525}"), false);
  assert.equal(first.title.includes("大盘"), false);
  assert.equal(first.author, "Maman_Lait");
  assert.equal(first.url, "https://www.instagram.com/p/abc123/");
  assert.equal(first.likeCount, 1234);
  assert.equal(first.commentCount, 45);
  assert.deepEqual(first.coHashtags, [
    "#MamanAllaitante",
    "#Allaitement",
    "#TireLait",
  ]);

  const second = posts[1]!;
  assert.equal(second.title, "未标注标题");
  assert.equal(second.author, "");
  assert.equal(second.url, null);
  assert.equal(second.likeCount, null);

  assert.equal(sanitizeSamplePosts(undefined).length, 0);
  assert.equal(sanitizeSamplePosts(posts, 1).length, 1);

  assert.equal(isSafeHttpUrl("https://magicmaman.fr/forum/tire-lait"), true);
  assert.equal(isSafeHttpUrl("http://localhost:3000/test"), true);
  assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
  assert.equal(isSafeHttpUrl("data:text/html,hi"), false);
  assert.equal(isSafeHttpUrl(null), false);
});

test("Exa native candidates and evidence sanitization preserves evidence and filters noise", () => {
  const candidates = sanitizeExaCandidates(
    [
      {
        keyword: "#MamanAllaitante\u{1F525}",
        kind: "hashtag",
        normalized_key: "#mamanallaitante",
        occurrences: 3,
        word_type: "audience",
        evidence: [
          {
            title: "Forum \u2014 Tire-lait 大盘 \u{1F4DD}",
            url: "https://magicmaman.fr/forum/tire-lait",
            domain: "magicmaman.fr",
            snippet: "Les mamans partagent leur avis \u2014 tr\u00e8s utile",
          },
          {
            title: "Unsafe link",
            url: "javascript:alert(1)",
            domain: "",
            snippet: "",
          },
        ],
      },
      {
        keyword: "   ",
        kind: "phrase",
        normalized_key: "empty",
      },
      {
        keyword: "tire lait électrique",
        kind: "phrase",
        normalized_key: "tire lait électrique",
        occurrences: 0,
        word_type: "product",
        evidence: [],
      },
    ],
    24,
  );

  assert.equal(candidates.length, 2);
  const first = candidates[0]!;
  assert.equal(first.kind, "hashtag");
  assert.equal(first.occurrences, 3);
  assert.equal(first.wordType, "audience");
  assert.equal(first.evidence.length, 2);
  assert.equal(first.evidence[0]!.url, "https://magicmaman.fr/forum/tire-lait");
  assert.equal(first.evidence[0]!.domain, "magicmaman.fr");
  assert.equal(first.evidence[0]!.title.includes(EM_DASH), false);
  assert.equal(first.evidence[0]!.title.includes("大盘"), false);
  assert.equal(first.evidence[0]!.snippet.includes(EM_DASH), false);
  assert.equal(first.evidence[1]!.url, null);
  assert.equal(first.evidence[1]!.domain, "未测");

  const second = candidates[1]!;
  assert.equal(second.kind, "phrase");
  assert.equal(second.occurrences, 1);
  assert.equal(second.wordType, "product");
});

test("Phase 2 formatting helpers render USD, quota fractions and engine balance states honestly", () => {
  assert.equal(formatUsdAmount(null), "未测");
  assert.equal(formatUsdAmount(undefined), "未测");
  assert.equal(formatUsdAmount(0), "$0.00");
  assert.equal(formatUsdAmount(0.000556), "$0.000556");
  assert.equal(formatUsdAmount(0.05), "$0.05");
  assert.equal(formatUsdAmount(0.5), "$0.50");
  assert.equal(formatUsdAmount(1), "$1.00");
  assert.equal(formatUsdAmount(12.345), "$12.35");

  assert.equal(formatQuotaUsage(3, 200), "3 / 200");
  assert.equal(formatQuotaUsage(0, 50), "0 / 50");
  assert.equal(formatQuotaUsage(null, undefined), "未测 / 未测");

  assert.equal(
    formatEngineBalanceText({
      provider: "tikhub",
      key_configured: true,
      balance_usd: 1.2345,
    }),
    "$1.23",
  );
  assert.equal(
    formatEngineBalanceText({
      provider: "exa",
      key_configured: true,
      probe_state: "not_supported",
    }),
    "未支持余额探针",
  );
  assert.equal(
    formatEngineBalanceText({
      provider: "tikhub",
      key_configured: true,
      state: "offline_blocked",
    }),
    "离线门禁阻断",
  );
  assert.equal(
    formatEngineBalanceText({
      provider: "monid",
      key_configured: false,
      state: "unconfigured",
    }),
    "未配密钥",
  );
  assert.equal(
    formatEngineBalanceText({
      provider: "monid",
      key_configured: true,
      state: "quota_reached",
    }),
    "已达今日上限",
  );
  assert.equal(
    formatEngineBalanceText({ provider: "tikhub", key_configured: true }),
    "未测",
  );

  assert.equal(getLiveEngineStateTone("ok"), "success");
  assert.equal(getLiveEngineStateTone("quota_reached"), "warning");
  assert.equal(getLiveEngineStateTone("offline_blocked"), "info");
  assert.equal(getLiveEngineStateTone("unconfigured"), "neutral");
  assert.equal(getLiveEngineStateTone("mystery"), "neutral");

  assert.match(formatActiveTopicProviderLabel("live_hybrid"), /TikHub/);
  assert.match(formatActiveTopicProviderLabel("tikhub"), /TikHub/);
  assert.match(formatActiveTopicProviderLabel("monid"), /Monid/);
  assert.match(formatActiveTopicProviderLabel("offline"), /offline/);
});

test("structured 429 daily_quota_reached maps to D10 quota_reached", () => {
  const error = new ApiError(
    429,
    "Monid 已达今日调用上限（50/50）",
    "quota_reached",
    {
      code: "daily_quota_reached",
      provider: "monid",
      message: "Monid 已达今日调用上限（50/50）",
    },
  );
  assert.equal(getApiErrorCode(error), "daily_quota_reached");
  assert.equal(mapApiErrorToD10State(error), "quota_reached");

  const detailCodeOnly = new ApiError(409, "quota", "client_error", {
    code: "daily_quota_reached",
  });
  assert.equal(mapApiErrorToD10State(detailCodeOnly), "quota_reached");

  const plain = new ApiError(500, "boom", "server_error");
  assert.equal(getApiErrorCode(plain), null);
  assert.equal(mapApiErrorToD10State(plain), "error");
});

test("Phase 2 UI source wires UX-2 plain-language sources, topic-radar drawer, profiles, watchlist and Exa hooks", () => {
  const read = (...segments: string[]): string =>
    readFileSync(path.join(SRC_DIR, ...segments), "utf8");

  const sourcesComponent = read("components", "sources", "sources-workbench.tsx");
  assert.ok(sourcesComponent.includes("数据连接与今日额度"));
  assert.ok(sourcesComponent.includes("今日采集请求"));
  assert.ok(sourcesComponent.includes("今日配额使用率"));
  assert.ok(sourcesComponent.includes("通道可用总余额"));
  assert.ok(sourcesComponent.includes("刷新余额"));
  assert.ok(sourcesComponent.includes("分时采集用量热力图"));
  assert.ok(sourcesComponent.includes("采集引擎与平台通道健康时间线"));
  assert.ok(sourcesComponent.includes("调用分布"));
  assert.ok(sourcesComponent.includes("费用分布"));
  assert.ok(sourcesComponent.includes("fetchSourcesTelemetry"));
  assert.ok(sourcesComponent.includes("formatQuotaUsage"));
  assert.ok(sourcesComponent.includes("probeSourceBalances"));
  assert.ok(sourcesComponent.includes("live-engine-card-"));
  assert.ok(sourcesComponent.includes("HeroKpiCard"));
  assert.ok(sourcesComponent.includes("DiscreteMatrixHeatmap"));
  assert.ok(sourcesComponent.includes("HealthBlockTimeline"));
  assert.ok(sourcesComponent.includes("DonutDistributionCard"));
  assert.ok(sourcesComponent.includes("SourcesEventsTable"));
  assert.ok(sourcesComponent.includes("D10StateBoundary"));
  assert.ok(sourcesComponent.includes("mapApiErrorToD10State"));
  assert.ok(sourcesComponent.includes("系统底层连接诊断"));
  assert.ok(sourcesComponent.includes("AdvancedDiagnostics"));
  assert.equal(
    /<details\b[^>]*\bopen(?=\s|=|>)/.test(sourcesComponent),
    false,
    "Advanced diagnostics details must be collapsed by default",
  );
  for (const forbidden of [
    "实网三引擎配额账本与余额监控",
    "刷新上游余额探针",
    "今日调用:",
    "OFFLINE_COLLECTORS",
    "runtime_gate",
    "decision_contract",
  ]) {
    assert.equal(
      sourcesComponent.includes(forbidden),
      false,
      `Legacy engineering jargon must leave default sources screen: ${forbidden}`,
    );
  }
  const advancedDiagnostics = read(
    "components",
    "sources",
    "advanced-diagnostics.tsx",
  );
  assert.ok(advancedDiagnostics.includes("AdvancedDiagnostics"));
  assert.ok(advancedDiagnostics.includes("decision_contract"));
  assert.ok(advancedDiagnostics.includes("runtime_gate"));

  const trendApi = read("lib", "api", "trend-workbench.ts");
  assert.ok(trendApi.includes("/api/trend-workbench/sources/probe-balances"));
  assert.ok(trendApi.includes("export function probeSourceBalances"));
  assert.ok(trendApi.includes("phase2_live_engines"));
  assert.ok(trendApi.includes("Phase2LiveEngine"));

  const topicApi = read("lib", "api", "topic-radar.ts");
  assert.ok(topicApi.includes("/exa-expand"));
  assert.ok(topicApi.includes("export function expandTopicRadarProfileWithExa"));
  assert.ok(topicApi.includes("data_origin"));
  assert.ok(topicApi.includes("volume_caliber_note"));
  assert.ok(topicApi.includes("sample_posts"));

  const drawer = read("components", "topic-radar", "hashtag-drawer.tsx");
  assert.ok(drawer.includes("核心话题量"));
  assert.ok(drawer.includes("近期热门原帖样本（Top 5）"));
  assert.ok(drawer.includes("暂未采集热门原帖，点击立即刷新获取"));
  assert.ok(drawer.includes("sanitizeSamplePosts"));
  assert.ok(drawer.includes("sanitizeDisplayText"));
  assert.ok(drawer.includes("数据来源："));
  assert.ok(drawer.includes("D10StateBoundary"));

  const topicPage = read("app", "(workbench)", "topic-radar", "page.tsx");
  const topicFilters = read("components", "topic-radar", "topic-radar-filters.tsx");
  const topicTable = read("components", "topic-radar", "topic-radar-main-table.tsx");
  const topicCombined = `${topicPage}\n${topicFilters}\n${topicTable}`;
  assert.ok(topicPage.includes('title="Hashtag 词库"'));
  assert.ok(topicPage.includes("导入 Excel"));
  assert.ok(topicPage.includes("导出标准 Excel"));
  assert.ok(topicPage.includes("添加 / 挖掘标签"));
  assert.ok(topicPage.includes("手动批量添加标签"));
  assert.ok(topicPage.includes("从产品档案挖掘"));
  assert.ok(topicPage.includes("词库地图"));
  assert.ok(topicPage.includes("待 MC 筛选"));
  assert.ok(topicPage.includes("品线全景统计"));
  assert.ok(topicPage.includes("SpringSegmentedTabs"));
  assert.ok(topicFilters.includes("复制当前筛选"));
  assert.ok(topicFilters.includes("复制分层指南"));
  assert.ok(topicFilters.includes("DATA_ORIGIN_FILTER_OPTIONS"));
  assert.ok(topicTable.includes("精简 8 列"));
  assert.ok(topicTable.includes("完整 15 列"));
  assert.ok(topicTable.includes("VolumeDeltaPulse"));
  assert.ok(topicTable.includes("status-dot"));
  assert.ok(topicCombined.includes("formatDataOrigin"));
  assert.ok(topicCombined.includes("resolveDataOrigin"));
  assert.ok(topicCombined.includes('updateFilter("data_origin"') || topicFilters.includes("data_origin"));
  assert.ok(topicPage.includes("InlineMetricSummary"));
  assert.ok(topicPage.includes("PageHeader"));

  const watchlistPage = read("app", "(workbench)", "watchlist", "page.tsx");
  assert.ok(watchlistPage.includes("定时更新管理"));
  assert.ok(watchlistPage.includes("dataOriginBadgeVariant"));
  assert.ok(watchlistPage.includes("resolveDataOrigin"));
  assert.ok(watchlistPage.includes("手工维护（不支持自动抓取）"));
  assert.ok(watchlistPage.includes("当前话题量"));
  assert.ok(watchlistPage.includes("上次更新时间"));
  assert.ok(watchlistPage.includes("自动更新状态"));

  const candidatePool = read("components", "topic-radar", "candidate-pool.tsx");
  assert.ok(candidatePool.includes("resolveDataOrigin"));
  assert.ok(candidatePool.includes("formatDataOrigin"));

  const profilesPage = read("app", "(workbench)", "profiles", "page.tsx");
  for (const label of [
    "产品档案",
    "人群",
    "产品品类",
    "用户痛点",
    "使用场景",
    "核心卖点",
    "检索三平台热门标签",
    "Exa 母语社区拓词",
  ]) {
    assert.ok(profilesPage.includes(label), `Expected profiles label: ${label}`);
  }

  const profilesCombined = [
    profilesPage,
    read("components", "profiles", "profile-exa-panel.tsx"),
    read("components", "profiles", "profile-explore-panel.tsx"),
  ].join("\n");

  for (const file of [
    profilesCombined,
    read("components", "topic-radar", "explore-modal.tsx"),
  ]) {
    assert.ok(file.includes("Exa 母语社区拓词"));
    assert.ok(file.includes("示例数据模式"));
    assert.ok(file.includes("母语社区拓词"));
    assert.ok(file.includes("expandTopicRadarProfileWithExa"));
    assert.ok(file.includes("sanitizeExaCandidates"));
    assert.ok(file.includes("sanitizeExaEvidence"));
    assert.ok(file.includes("D10StateBoundary"));
    assert.ok(file.includes("一键送入词库采集"));
    assert.equal(file.includes("话题雷达"), false);
    assert.equal(file.includes("Exa 母语语境语义拓词"), false);
    assert.equal(file.includes("当前离线模式未启用实网语义拓词"), false);
  }

  const importExportModals = read(
    "components",
    "topic-radar",
    "import-export-modals.tsx",
  );
  assert.ok(importExportModals.includes("保留法语/德语重音符号"));
  const keywordBatchModal = read(
    "components",
    "topic-radar",
    "keyword-batch-modal.tsx",
  );
  assert.ok(keywordBatchModal.includes("开启每日定时更新"));
});
