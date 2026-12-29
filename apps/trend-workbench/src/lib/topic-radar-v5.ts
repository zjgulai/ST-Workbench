import type {
  SocialSeedParseResponse,
  TopicRadarItem,
  TopicRadarItemFilters,
} from "./api/topic-radar.ts";
import { sanitizeDisplayText } from "./text-sanitize.ts";

/**
 * Wave 4 (v5) 纯前端辅助模块：
 * 21 细分品类（归属 5 大核心品线）、来源轨道中文映射、社媒词表导入汇总、
 * 坏链剥离、抽屉 v5 决策信息解析与传输通道文案净化。
 */

export const WORKING_MOMS_SCENE_TAG = "Working Moms";

export const V5_CORE_PRODUCT_LINES = [
  "吸奶器(P0)",
  "喂养(P0)",
  "婴幼儿(P0)",
  "服纺(P1)",
  "家纺与出行(P1)",
] as const;

export const V5_PRODUCT_LINE_SUBCATEGORIES: Readonly<
  Record<(typeof V5_CORE_PRODUCT_LINES)[number], readonly string[]>
> = {
  "吸奶器(P0)": ["吸奶器", "乳房按摩仪"],
  "喂养(P0)": ["奶瓶清洗机", "奶瓶消毒机", "暖奶器", "冻奶壶与储奶", "餐椅"],
  "婴幼儿(P0)": ["婴儿监视器", "白噪音机", "吸鼻器", "体温贴与体温计"],
  "服纺(P1)": ["哺乳内衣", "吸奶器内衣", "托腹带", "瑜伽球", "家纺与孕产织物"],
  "家纺与出行(P1)": ["婴儿背带", "孕妇枕", "婴儿推车", "尿布桶与换尿布", "摇椅与安抚椅"],
};

export const V5_SUBCATEGORIES: readonly string[] = V5_CORE_PRODUCT_LINES.flatMap(
  (line) => [...V5_PRODUCT_LINE_SUBCATEGORIES[line]],
);

export type V5Option = Readonly<{ value: string; label: string }>;

/** 来源轨道中文枚举映射（严格对应后端 DISCOVERY_TRACKS 精确值）。 */
export const DISCOVERY_TRACK_OPTIONS: readonly V5Option[] = [
  { value: "business_seed", label: "业务原表" },
  { value: "tk_category_2y_top_videos", label: "TK 两年爆款" },
  { value: "ig_post_expansion", label: "三平台新发现 · IG" },
  { value: "yt_video_expansion", label: "三平台新发现 · YT" },
  { value: "tt_keyword_expansion", label: "三平台新发现 · TT" },
  { value: "cross_market_variant", label: "欧站本土变体" },
  { value: "offline_seed", label: "场景推理补充" },
];

export const DISCOVERY_TRACK_LABELS: Readonly<Record<string, string>> =
  Object.fromEntries(DISCOVERY_TRACK_OPTIONS.map((o) => [o.value, o.label]));

export const VALID_DISCOVERY_TRACK_SET: ReadonlySet<string> = new Set(
  Object.keys(DISCOVERY_TRACK_LABELS),
);

export const V5_QUICK_FILTER_LABELS = {
  workingMoms: "职场妈妈",
  needsMarketVariant: "待当地校验",
} as const;

export function formatDiscoveryTrack(track: string | null | undefined): string {
  const key = (track ?? "").trim().toLowerCase();
  if (!key) return "业务原表";
  return DISCOVERY_TRACK_LABELS[key] ?? "未标注";
}

export function mergeV5SubcategoryOptions(baseOptions: readonly V5Option[]): V5Option[] {
  const result: V5Option[] = [];
  const seen = new Set<string>();
  for (const sub of V5_SUBCATEGORIES) {
    if (!seen.has(sub)) {
      seen.add(sub);
      result.push({ value: sub, label: sub });
    }
  }
  for (const option of baseOptions) {
    const val = option.value.trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    result.push({ value: val, label: option.label });
  }
  return result;
}

export function scrubV5VisibleCopy(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  return sanitizeDisplayText(value)
    .replace(/实网/g, "实时")
    .replace(/离线/g, "本地")
    .replace(/话题雷达/g, "词库")
    .replace(/monid_proxy_first/gi, "备用通道")
    .replace(/auto_direct/gi, "直连优先")
    .replace(/auto_fallback_monid/gi, "自动切换备用通道")
    .replace(/us_tk_platform_total/gi, "美国平台总量")
    .replace(/pending_platform_verify/gi, "待平台核验")
    .replace(/authoritative_seed_retained/gi, "原表声量已保留")
    .replace(/excluded_no_content/gi, "无有效内容已排除")
    .replace(/out_of_scope_minor_line/gi, "非核心品线")
    .replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function formatTransportModeLabel(mode: string | null | undefined): string {
  const normalized = (mode ?? "").trim().toLowerCase();
  if (normalized === "auto_direct" || normalized === "direct_only") return "直连优先";
  if (
    normalized === "monid_proxy_first" ||
    normalized === "auto_fallback_monid" ||
    normalized === "proxy_only"
  ) {
    return "备用通道";
  }
  return "自动择优通道";
}

const BROKEN_IG_NUMERIC_POST_RE =
  /^https?:\/\/(?:www\.)?instagram\.com\/p\/\d+(?:\/|$|\?|#)/i;

/** 剥离非 http(s) 与 instagram.com/p/<纯数字> 坏链。 */
export function sanitizeSamplePostLink(url: string | null | undefined): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed || BROKEN_IG_NUMERIC_POST_RE.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? trimmed : null;
  } catch {
    return null;
  }
}

export type SocialSeedLineStat = Readonly<{ label: string; count: number }>;

export type SocialSeedImportSummary = Readonly<{
  sheetCount: number;
  activeSheetCount: number;
  skippedSheetCount: number;
  workingMomsCount: number;
  variantPendingCount: number;
  lineBreakdown: SocialSeedLineStat[];
  categoryBreakdown: SocialSeedLineStat[];
  totalPlatformPairs: number;
  p0PlatformPairs: number;
  remainingDailyCalls: number;
  existingCount: number;
}>;

export function summarizeSocialSeedParse(
  response: SocialSeedParseResponse,
): SocialSeedImportSummary {
  const sheets = Array.isArray(response.sheet_summaries) ? response.sheet_summaries : [];
  const lineMap = new Map<string, number>();
  const categoryMap = new Map<string, number>();
  let workingMomsCount = 0;
  let variantPendingCount = 0;

  for (const candidate of response.candidates ?? []) {
    const lineKey =
      (candidate.product_line ?? candidate.canonical_product_line ?? "").trim() ||
      "待归类品线";
    lineMap.set(lineKey, (lineMap.get(lineKey) ?? 0) + 1);
    const catKey =
      (candidate.sub_category ?? candidate.sub_scenario ?? "").trim() || "未分品类";
    categoryMap.set(catKey, (categoryMap.get(catKey) ?? 0) + 1);
    if ((candidate.scene_tag ?? "").trim() === WORKING_MOMS_SCENE_TAG) workingMomsCount += 1;
    if (candidate.needs_market_variant === true) variantPendingCount += 1;
  }

  const toSortedStats = (map: Map<string, number>): SocialSeedLineStat[] =>
    Array.from(map.entries())
      .map(([label, count]) => ({ label: scrubV5VisibleCopy(label) || label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "zh-CN"));

  const quota = response.quota_estimate;
  return {
    sheetCount: sheets.length > 0 ? sheets.length : 1,
    activeSheetCount: sheets.length > 0 ? sheets.filter((s) => !s.skipped).length : 1,
    skippedSheetCount: sheets.filter((s) => s.skipped).length,
    workingMomsCount,
    variantPendingCount,
    lineBreakdown: toSortedStats(lineMap),
    categoryBreakdown: toSortedStats(categoryMap),
    totalPlatformPairs: quota?.total_platform_pairs ?? 0,
    p0PlatformPairs: quota?.p0_platform_pairs ?? 0,
    remainingDailyCalls: quota?.remaining_daily_calls ?? 0,
    existingCount: quota?.existing_in_workspace_count ?? 0,
  };
}

export type LocalValidationSummary = Readonly<{
  label: string;
  tone: "success" | "warning" | "info" | "neutral";
  isVerified: boolean;
  needsCheck: boolean;
}>;

export function resolveLocalValidationSummary(
  item: Pick<
    TopicRadarItem,
    "needs_market_variant" | "discovery_track" | "country_code" | "status" | "raw_metrics"
  >,
): LocalValidationSummary {
  const raw = (item.raw_metrics ?? {}) as Record<string, unknown>;
  const explicitRaw =
    typeof raw.local_validation_status === "string"
      ? scrubV5VisibleCopy(raw.local_validation_status)
      : "";
  if (raw.excluded_no_content === true) {
    return { label: "无有效内容已排除", tone: "neutral", isVerified: false, needsCheck: false };
  }
  if (explicitRaw.includes("已校验") || explicitRaw.includes("已核验")) {
    return { label: explicitRaw, tone: "success", isVerified: true, needsCheck: false };
  }
  const track = (item.discovery_track ?? "").trim().toLowerCase();
  const country = (item.country_code ?? "").trim().toUpperCase();
  if (item.needs_market_variant === true || track === "cross_market_variant") {
    return {
      label: explicitRaw || "待当地业务方校验",
      tone: "warning",
      isVerified: false,
      needsCheck: true,
    };
  }
  if (country === "US") {
    return {
      label: explicitRaw || "美国打法参考（需本土化变体）",
      tone: "info",
      isVerified: false,
      needsCheck: true,
    };
  }
  if (country === "FR" && (track === "business_seed" || track === "offline_seed" || !track)) {
    return {
      label: explicitRaw || "法国业务原表已核验",
      tone: "success",
      isVerified: true,
      needsCheck: false,
    };
  }
  return { label: explicitRaw || "待业务复核", tone: "neutral", isVerified: false, needsCheck: false };
}

export type V5DrawerDetails = Readonly<{
  sourceSearchKeyword: string;
  cooccurrenceCount: number;
  discoveryTrackLabel: string;
  sceneTag: string | null;
  isWorkingMoms: boolean;
  inferredScenes: Array<{ label: string; evidenceCount: number }>;
  relatedProductLines: string[];
  supplementalKeywords: string[];
  localValidation: LocalValidationSummary;
  usBenchmark: Readonly<{
    hasSignal: boolean;
    backfillVideoCount: number | null;
    totalViews: number | null;
    adEcologyLabel: string | null;
  }>;
}>;

function toPositiveInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

export function resolveV5DrawerDetails(item: TopicRadarItem): V5DrawerDetails {
  const raw = (item.raw_metrics ?? {}) as Record<string, unknown>;
  const sourceSearchKeyword =
    scrubV5VisibleCopy(item.source_search_keyword) ||
    scrubV5VisibleCopy(item.seo_seed_keyword) ||
    "未标注";
  const sourceVideoCount = toPositiveInt(item.source_video_count);
  const cooccurrenceCount =
    sourceVideoCount > 0 ? sourceVideoCount : toPositiveInt(raw.sample_post_count);

  const sceneTagRaw = (item.scene_tag ?? "").trim();
  const sceneTag = sceneTagRaw ? scrubV5VisibleCopy(sceneTagRaw) : null;
  const countsMap =
    raw.scene_evidence_counts &&
    typeof raw.scene_evidence_counts === "object" &&
    !Array.isArray(raw.scene_evidence_counts)
      ? (raw.scene_evidence_counts as Record<string, unknown>)
      : {};
  const inferredScenes: Array<{ label: string; evidenceCount: number }> = [];
  if (Array.isArray(raw.inferred_scenes)) {
    const seen = new Set<string>();
    for (const entry of raw.inferred_scenes) {
      if (typeof entry !== "string") continue;
      const cleaned = scrubV5VisibleCopy(entry);
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      inferredScenes.push({
        label: cleaned,
        evidenceCount: toPositiveInt(countsMap[entry] ?? countsMap[cleaned]),
      });
    }
  }

  const relatedSet = new Set(
    Array.isArray(raw.related_product_lines)
      ? raw.related_product_lines
          .filter((entry): entry is string => typeof entry === "string")
          .map((entry) => entry.trim())
      : [],
  );
  const supplementalKeywords: string[] = [];
  if (Array.isArray(raw.supplemental_keywords)) {
    const seen = new Set<string>();
    for (const entry of raw.supplemental_keywords) {
      if (typeof entry !== "string") continue;
      const cleaned = scrubV5VisibleCopy(entry).replace(/^#+/, "").trim();
      const key = cleaned.toLowerCase();
      if (!cleaned || seen.has(key)) continue;
      seen.add(key);
      supplementalKeywords.push(cleaned);
      if (supplementalKeywords.length >= 20) break;
    }
  }

  const bench =
    raw.us_tk_benchmark &&
    typeof raw.us_tk_benchmark === "object" &&
    !Array.isArray(raw.us_tk_benchmark)
      ? (raw.us_tk_benchmark as Record<string, unknown>)
      : null;
  const isUsContext =
    (item.country_code ?? "").trim().toUpperCase() === "US" ||
    (item.reference_market ?? "").trim().toUpperCase() === "US" ||
    (item.discovery_track ?? "").trim().toLowerCase() === "tk_category_2y_top_videos";
  const backfillRaw = bench
    ? toPositiveInt(bench.backfill_video_count)
    : isUsContext
      ? sourceVideoCount
      : 0;
  const totalViewsRaw = bench
    ? toPositiveInt(bench.platform_total_views)
    : isUsContext
      ? toPositiveInt(item.primary_volume)
      : 0;
  const adEcologyRaw =
    bench && typeof bench.ad_ecology_label === "string"
      ? scrubV5VisibleCopy(bench.ad_ecology_label)
      : "";

  return {
    sourceSearchKeyword,
    cooccurrenceCount,
    discoveryTrackLabel: formatDiscoveryTrack(item.discovery_track),
    sceneTag,
    isWorkingMoms: sceneTagRaw === WORKING_MOMS_SCENE_TAG,
    inferredScenes,
    relatedProductLines: V5_CORE_PRODUCT_LINES.filter((line) => relatedSet.has(line)),
    supplementalKeywords,
    localValidation: resolveLocalValidationSummary(item),
    usBenchmark: {
      hasSignal: Boolean(bench) || isUsContext || backfillRaw > 0 || adEcologyRaw.length > 0,
      backfillVideoCount: backfillRaw > 0 ? backfillRaw : null,
      totalViews: totalViewsRaw > 0 ? totalViewsRaw : null,
      adEcologyLabel: adEcologyRaw || null,
    },
  };
}

export function buildV5FilterQuerySuffix(
  filters: TopicRadarItemFilters,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (filters.scene_tag?.trim()) out.scene_tag = filters.scene_tag.trim();
  if (filters.discovery_track?.trim()) out.discovery_track = filters.discovery_track.trim();
  if (typeof filters.needs_market_variant === "boolean") {
    out.needs_market_variant = filters.needs_market_variant ? "true" : "false";
  }
  if (filters.reference_market?.trim()) out.reference_market = filters.reference_market.trim();
  if (filters.source_search_keyword?.trim()) {
    out.source_search_keyword = filters.source_search_keyword.trim();
  }
  return out;
}
