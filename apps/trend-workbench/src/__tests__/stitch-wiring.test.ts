import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));

function readSource(...segments: string[]): string {
  return readFileSync(path.join(SRC_DIR, ...segments), "utf8");
}

function assertNoInlineH1(source: string, label: string): void {
  assert.equal(
    new RegExp("<" + "h1[\\s>]").test(source),
    false,
    `${label} must render its single h1 via PageHeader, not inline <h1>`,
  );
}

test("/topic-radar page wraps Suspense, reads searchParams and syncs tab view into the URL", () => {
  const source = readSource("app", "(workbench)", "topic-radar", "page.tsx");
  assert.match(source, /<Suspense/);
  assert.match(source, /useSearchParams/);
  assert.match(source, /usePathname/);
  assert.match(source, /router\.replace\(/);
  assert.match(source, /buildTopicRadarViewSearch/);
  assert.match(source, /normalizeTopicRadarTab/);
  assert.match(source, /extractInitialFiltersFromSearch/);
  assert.equal(source.includes("window.location.search"), false);
  assert.match(source, /syncTabToUrl\("table"\)/);
});

test("/overview wires v4.0 Powertools overview, topic-radar drill-down links and scheduler", () => {
  const source = readSource("app", "(workbench)", "overview", "page.tsx");
  const modelSource = readSource("components", "overview", "overview-model.ts");
  assert.match(source, /runTopicRadarScheduler\(/);
  assert.match(source, /schedulerMutation\.isPending/);
  assert.match(source, /<PageHeader\b[\s\S]*title="词库统计总览"/);
  assert.match(source, /<HeroKpiCard\b/);
  assert.match(source, /<OverviewHeatmapSection\b/);
  assert.match(source, /<DonutDistributionCard\b/);
  assert.match(source, /<OverviewPlatformTable\b/);
  assert.match(source, /词库总标签/);
  assert.match(source, /实时已验量标签/);
  assert.match(source, /重点监测与必带词/);
  assert.match(source, /五大品线词量分布与 MC 梳理进度/);
  assert.match(source, /从 SEO 词表生成标签/);
  assert.match(source, /更新监测数据/);
  assert.match(source, /\/topic-radar\?action=seo-import/);
  assert.match(source, /fetchTopicRadarAnalytics/);
  assert.match(source, /fetchTopicRadarItems/);
  assert.match(modelSource, /params\.set\("view", "candidates"\)/);
  assert.match(modelSource, /params\.set\("country_code", market\.code\)/);
  assert.match(modelSource, /params\.set\("applicable_category", subCategory\)/);
  assert.match(modelSource, /`\/topic-radar\?\$\{params\.toString\(\)\}`/);
  assert.match(modelSource, /mc_triage_progress/);
  assert.match(modelSource, /product_line_country_matrix/);
});

test("/watchlist empty state deep-links topic radar candidates view", () => {
  const source = readSource("app", "(workbench)", "watchlist", "page.tsx");
  assert.equal(/router\.push\(["']\/topic-radar["']\)/.test(source), false);
  assert.match(source, /router\.push\("\/topic-radar\?view=candidates"\)/);
});

test("/briefs renders plain-language 3-block editor, export/approve actions and prefill wiring", () => {
  const page = readSource("app", "(workbench)", "briefs", "page.tsx");
  const source = readSource("components", "briefs", "briefs-workbench.tsx");
  const apiSource = readSource("lib", "api", "trend-workbench.ts");

  assert.match(page, /<Suspense/);
  assert.match(page, /BriefsWorkbench/);
  assert.ok(page.includes("正在加载选题单"));
  assert.equal(page.includes("人工拍板"), false);
  assert.equal(page.includes("多身份"), false);
  assertNoInlineH1(page, "briefs page");

  assert.match(source, /^\s*["']use client["'];?/m);
  assert.match(source, /useSearchParams/);
  assert.match(source, /parseBriefQueryPrefill/);
  assert.match(source, /<PageHeader/);
  assert.ok(source.includes('title="选题单"'));
  assert.ok(
    source.includes(
      'subtitle="把选词、痛点和拍法整理成一页可确认的拍摄方案"',
    ),
  );

  for (const label of [
    "关联标签与目标市场",
    "核心痛点与前 3 秒拍法",
    "达人稿与官方稿分工",
    "选题标题",
    "关联产品档案",
    "主 Hashtag",
    "核心痛点与热度信号",
    "前 3 秒怎么拍",
    "更多说明（可选）",
    "选题列表",
    "新建选题单",
    "保存草稿",
    "提交确认",
    "退回修改",
    "导出选题单",
    "导出 JSON",
    "确认通过并生成脚本",
    "查看脚本草稿",
    "已生成",
    "资料齐备",
    "正在加载选题单",
    "输入原声关键词或平台筛选",
    "说明达人稿（第一人称真实体验）与品牌官方稿（专业解答与安全说明）各自说什么",
  ]) {
    assert.ok(source.includes(label), `Expected briefs plain-language label: ${label}`);
  }

  assert.ok(source.includes('aria-label="选题单列表"'));
  assert.ok(source.includes('aria-label="关联标签与目标市场"'));
  assert.ok(source.includes('aria-label="核心痛点与前 3 秒拍法"'));
  assert.ok(source.includes('aria-label="达人稿与官方稿分工"'));
  assert.match(
    source,
    /共 \{briefs\.length\} 份 · 当前显示 \{filteredBriefs\.length\} 份/,
  );
  assert.match(source, /已生成 \{draftCount\} 份脚本/);
  assert.match(
    source,
    /资料齐备 \{completeness\.readyCount\}\/\{completeness\.totalCount\}/,
  );

  assert.match(source, /handleExportBrief\("md"\)/);
  assert.match(source, /handleExportBrief\("json"\)/);
  assert.match(source, /handleApproveAndGenerate\(\)/);
  assert.match(source, /downloadBriefExport/);
  assert.match(source, /exportFeedback/);
  assert.match(source, /exportError/);
  assert.match(
    source,
    /disabled=\{!selectedExistingId \|\| exportingFormat !== null\}/,
  );
  assert.ok(
    source.includes("/drafts?draft_id=${encodeURIComponent(outcome.draft.id)}"),
  );
  const headerIndex = source.indexOf("<PageHeader");
  const actionsIndex = source.indexOf("actions={", headerIndex);
  assert.ok(headerIndex >= 0, "PageHeader must exist");
  assert.ok(
    actionsIndex > headerIndex,
    "PageHeader must receive actions prop for draft navigation",
  );

  for (const forbidden of [
    "InlineMetricSummary",
    "BoundaryStrip",
    "EvidenceCard",
    "HorizontalTabs",
    "核心指标摘要",
    "7 要素",
    "G7",
    "拍板",
    "多身份",
  ]) {
    assert.equal(
      source.includes(forbidden),
      false,
      `Legacy briefs UI must stay removed: ${forbidden}`,
    );
  }
  assertNoInlineH1(source, "briefs-workbench");

  assert.match(apiSource, /export async function downloadBriefExport\(/);
  assert.match(
    apiSource,
    /\/api\/trend-workbench\/briefs\/\$\{encodeURIComponent\(id\)\}\/export/,
  );
});

test("/voc renders plain-language pain-point card stream with sample drawer and brief prefill", () => {
  const page = readSource("app", "(workbench)", "voc", "page.tsx");
  const source = readSource("components", "voc", "voc-workbench.tsx");

  assert.match(page, /VocWorkbench/);
  assertNoInlineH1(page, "voc page");
  assert.match(source, /^\s*["']use client["'];?/m);
  assert.match(source, /<PageHeader/);
  assert.ok(source.includes('title="用户痛点原声"'));
  assert.ok(
    source.includes(
      "subtitle={`共 ${sampleTotalDisplay} 条母婴真实用户评论，供提炼拍摄痛点与开场白参考`}",
    ),
  );
  assert.match(source, /DEFAULT_SAMPLE_TOTAL = 423/);
  assert.match(source, /DEFAULT_SAMPLE_REDDIT = 248/);
  assert.match(source, /DEFAULT_SAMPLE_TIKTOK_SHOP = 175/);

  for (const label of [
    "样本说明",
    "评论来源",
    "怎么读这份样本",
    "痛点提炼",
    "前 3 秒开场白",
    "暂无痛点提炼",
    "暂无开场白",
    "展开全文",
    "收起",
    "复制开场白",
    "已复制",
    "复制失败，请手动选择",
    "用此痛点建选题单",
    "搜索原声关键词",
    "全部平台",
    "Reddit",
    "TikTok Shop 已购评价",
    "清空筛选",
    "上一页",
    "下一页",
    "正在读取用户痛点原声",
  ]) {
    assert.ok(source.includes(label), `Expected VOC plain-language label: ${label}`);
  }

  assert.ok(source.includes('aria-label="用户痛点原声卡片流"'));
  assert.ok(source.includes('aria-label="原声列表分页"'));
  assert.match(source, /line-clamp-3/);
  assert.match(source, /aria-expanded=\{expanded\}/);
  assert.match(source, /record\.pain_mechanism_criterion/);
  assert.match(source, /record\.reusable_hook_3s/);
  assert.match(source, /navigator\.clipboard\.writeText/);
  assert.match(source, /OverlayPanel/);
  assert.match(source, /open=\{sampleOpen\}/);
  assert.ok(
    source.includes(
      "/briefs?voc_id=${encodeURIComponent(record.canonical_id)}",
    ),
  );
  assert.match(source, /fetchVocSummary/);
  assert.match(source, /fetchVocRecords/);
  assert.match(source, /PAGE_LIMIT = 20/);
  assert.match(source, /limit: PAGE_LIMIT/);
  assert.match(source, /offset/);
  assert.match(source, /platform: platform === "all" \? undefined : platform/);
  assert.match(source, /q: q\.length > 0 \? q : undefined/);
  assert.match(source, /recordsParams\.offset/);
  assert.match(source, /第 \$\{currentPage\} \/ \$\{totalPages\} 页/);

  for (const forbidden of [
    "EvidenceCard",
    "InlineMetricSummary",
    "BoundaryStrip",
    "HorizontalTabs",
    "核心指标摘要",
    "六层证据",
    "metric_rows",
    "FC-01",
    "G7",
  ]) {
    assert.equal(
      source.includes(forbidden),
      false,
      `Legacy VOC technical UI must stay removed: ${forbidden}`,
    );
  }
  assertNoInlineH1(source, "voc-workbench");
});

test("/virals renders plain-language playbook list, 3-act timeline, comment cases and brief prefill", () => {
  const page = readSource("app", "(workbench)", "virals", "page.tsx");
  const source = readSource("components", "virals", "virals-workbench.tsx");
  const apiSource = readSource("lib", "api", "trend-workbench.ts");

  assert.match(page, /ViralsWorkbench/);
  assertNoInlineH1(page, "virals page");
  assert.match(source, /^\s*["']use client["'];?/m);
  assert.match(source, /<PageHeader/);
  assert.ok(source.includes('title="热门视频拍法参考"'));
  assert.ok(
    source.includes(
      "基于 ${nVideosText} 条高互动母婴视频归纳可复用的前 3 秒开场套路（已单独标记节日热点视频）",
    ),
  );

  for (const label of [
    "样本说明",
    "刷新",
    "优先尝试",
    "节日热点",
    "搜索拍法关键词",
    "清空筛选",
    "参考视频",
    "拍摄难度：",
    "推荐度：",
    "带入选题单",
    "0-3 秒怎么抓人",
    "3-15 秒怎么讲痛点",
    "15-30 秒怎么给方案",
    "这步要做什么",
    "画面怎么拍",
    "口播/字幕参考",
    "为什么有效",
    "评论互动案例",
    "参考视频样本",
    "峰值播放",
    "节日热点视频",
    "常青视频",
    "含版权角色风险",
    "待更新",
  ]) {
    assert.ok(source.includes(label), `Expected Virals plain-language label: ${label}`);
  }

  assert.ok(source.includes('aria-label="拍法类型列表"'));
  assert.ok(source.includes('aria-label="拍法拆解详情"'));
  assert.ok(source.includes('aria-label="拍法三步拆解"'));
  assert.ok(source.includes('aria-label="评论互动案例"'));
  assert.ok(source.includes('aria-label="参考视频样本"'));
  assert.match(
    source,
    /显示 \{filteredMechanisms\.length\} \/ 共 \{mechanisms\.length\} 种拍法/,
  );
  assert.match(source, /参考视频 \{formatCount\(item\.n_videos\)\} 条/);
  assert.match(source, /ACT_TIME_RANGES = \["0-3 秒", "3-15 秒", "15-30 秒"\]/);
  assert.match(source, /difficulty_label/);
  assert.match(source, /recommendation_label/);
  assert.match(apiSource, /difficulty_label\?: string;/);
  assert.match(apiSource, /recommendation_label\?: string;/);
  assert.match(source, /resolveDifficultyLabel/);
  assert.match(source, /resolveRecommendationLabel/);
  assert.match(source, /fetchViralsSummary/);
  assert.match(source, /fetchViralMechanismDetail/);
  assert.match(source, /filterViralMechanisms\(/);
  assert.match(source, /onlyHighLowSat/);
  assert.match(source, /onlySeasonalSkewed/);
  assert.match(source, /OverlayPanel/);
  assert.match(source, /open=\{sampleNoteOpen\}/);
  assert.ok(
    source.includes("/briefs?viral_cluster=${encodeURIComponent(clusterId)}"),
  );

  for (const forbidden of [
    "BoundaryStrip",
    "InlineMetricSummary",
    "HorizontalTabs",
    "EvidenceCard",
    "source_status",
    "abi_migtest",
    "snapshot_only",
    "generation_available",
    "replicability",
  ]) {
    assert.equal(
      source.includes(forbidden),
      false,
      `Legacy Virals technical UI must stay removed: ${forbidden}`,
    );
  }
  assertNoInlineH1(source, "virals-workbench");
});

test("/drafts renders plain-language two-column script studio with final checklist, lock and export", () => {
  const page = readSource("app", "(workbench)", "drafts", "page.tsx");
  const source = readSource("components", "drafts", "drafts-workbench.tsx");

  assert.match(page, /<Suspense/);
  assert.match(page, /DraftsWorkbench/);
  assert.ok(page.includes("正在加载脚本草稿"));
  assert.equal(page.includes("多身份"), false);
  assert.equal(page.includes("双身份"), false);
  assertNoInlineH1(page, "drafts page");

  assert.match(source, /^\s*["']use client["'];?/m);
  assert.match(source, /useSearchParams/);
  assert.match(source, /parseDraftQueryPrefill/);
  assert.match(source, /<PageHeader/);
  assert.ok(source.includes('title="脚本草稿"'));
  assert.ok(
    source.includes('subtitle="同一选题的两份脚本，核对后即可定稿导出"'),
  );

  for (const label of [
    "草稿列表",
    "达人种草稿（第一人称真实体验）",
    "品牌官方稿（专业解答与安全说明）",
    "0-3 秒开场",
    "3-20 秒痛点与体验",
    "3-20 秒产品解答",
    "20-30 秒结尾引导",
    "复制开场 0-3 秒",
    "复制痛点与体验 3-20 秒",
    "复制产品解答 3-20 秒",
    "复制结尾引导 20-30 秒",
    "已复制",
    "复制失败",
    "当地广告合作标识：",
    "官方频道标识：",
    "查看选题单",
    "保存修改",
    "重新生成脚本",
    "导出 JSON",
    "定稿核对",
    "定稿锁定",
    "已定稿锁定",
    "导出 Markdown",
    "嵌入 Hashtag",
    "母语表达已通读顺口",
    "当地广告合作标识已放在开头或显眼位置",
    "产品信息与卖点已核对无误",
    "没有夸大功效或医疗承诺",
    "正在加载脚本草稿",
  ]) {
    assert.ok(source.includes(label), `Expected Drafts plain-language label: ${label}`);
  }

  assert.ok(source.includes('aria-label="草稿列表"'));
  assert.ok(source.includes('aria-label="定稿核对"'));
  assert.match(source, /共 \{drafts\.length\} 份脚本/);
  assert.match(source, /第 \{currentDraft\.version \?\? 1\} 版/);
  assert.match(source, /copyTextToClipboard/);
  assert.match(source, /navigator\.clipboard\.writeText/);
  assert.match(source, /resolveCountryDisclosure/);
  assert.ok(source.includes("/briefs?brief_id=${encodeURIComponent("));
  assert.match(source, /type="checkbox"/);
  assert.match(source, /checked=\{item\.checked === true\}/);
  assert.match(source, /handleToggleChecklist/);
  assert.match(source, /handleLockDraft/);
  assert.match(source, /disabled=\{!readiness\.ready \|\| isLocked \|\| actionsBusy\}/);
  assert.match(source, /isDraftReadyToLock\(checklist, draft\?\.disclosure_checks\)/);
  assert.match(source, /lockDraft\(input\.id, \{/);
  assert.match(source, /approval_checklist: input\.approvalChecklist/);
  assert.match(source, /handleExport\("md"\)/);
  assert.match(source, /handleExport\("json"\)/);
  assert.match(source, /useMutation/);

  for (const forbidden of [
    "BoundaryStrip",
    "InlineMetricSummary",
    "EvidenceCard",
    "HorizontalTabs",
    "多身份",
    "双身份",
    "策源",
    "载体规格",
    "NFC",
    "canonical_id",
    "check_id=",
    "generation_mode",
    "拍板",
    "opacity-80",
  ]) {
    assert.equal(
      source.includes(forbidden),
      false,
      `Legacy Drafts technical UI must stay removed: ${forbidden}`,
    );
  }
  assertNoInlineH1(source, "drafts-workbench");
});
