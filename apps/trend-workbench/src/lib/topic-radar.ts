import type {
  AnalyticsSummary,
  TopicRadarItem,
  TopicRadarItemFilters,
  TopicRadarMeta,
  TopicRadarProfile,
} from "./api/topic-radar";
import type { MetricTileProps } from "./metric-display";
import { isUUID } from "./utils.ts";

/**
 * 15 列《欧洲社媒 Hashtag 地图及使用指南》纯逻辑工具。
 * 严守 A2：任何空值均显式展示「未标注 / 待首次刷新 / 未指派 / 不可获取 / 未测」，
 * 严禁折叠为 em dash。
 */

export type HashtagColumnKey =
  | "hashtag"
  | "meaning_zh"
  | "primary_volume"
  | "heat_trend"
  | "country_code"
  | "platform"
  | "stat_caliber"
  | "tag_type"
  | "applicable_categories"
  | "target_audiences"
  | "relevance_level"
  | "usage_priority"
  | "marketing_channels"
  | "data_updated_at"
  | "owner_name";

export const HASHTAG_COLUMNS: readonly Readonly<{
  key: HashtagColumnKey;
  label: string;
}>[] = [
  { key: "hashtag", label: "Hashtag" },
  { key: "meaning_zh", label: "标签含义" },
  { key: "primary_volume", label: "话题量" },
  { key: "heat_trend", label: "近期热度趋势" },
  { key: "country_code", label: "适用国家" },
  { key: "platform", label: "社媒平台" },
  { key: "stat_caliber", label: "话题量统计口径" },
  { key: "tag_type", label: "标签类型" },
  { key: "applicable_categories", label: "适用品类" },
  { key: "target_audiences", label: "目标人群" },
  { key: "relevance_level", label: "品牌/品类相关性" },
  { key: "usage_priority", label: "使用优先级" },
  { key: "marketing_channels", label: "适用营销渠道" },
  { key: "data_updated_at", label: "数据更新时间" },
  { key: "owner_name", label: "负责人" },
];

export const STANDARD_EXCEL_COLUMNS: readonly string[] = HASHTAG_COLUMNS.map(
  (column) => column.label,
);

export const PLATFORM_SHORT_CODES: Readonly<Record<string, string>> = {
  instagram: "IG",
  tiktok: "TT",
  youtube: "YT",
  facebook: "FB",
};

export const SHORT_CODE_TO_PLATFORM: Readonly<Record<string, string>> = {
  IG: "instagram",
  INSTAGRAM: "instagram",
  TT: "tiktok",
  TIKTOK: "tiktok",
  YT: "youtube",
  YOUTUBE: "youtube",
  FB: "facebook",
  FACEBOOK: "facebook",
};

export const PLATFORM_DISPLAY: Readonly<Record<string, string>> = {
  instagram: "IG · Instagram",
  tiktok: "TT · TikTok",
  youtube: "YT · YouTube",
  facebook: "FB · Facebook（手工维护）",
};

export const AUTO_COLLECT_PLATFORMS = ["instagram", "youtube", "tiktok"] as const;
export const ALL_PLATFORMS = [
  "instagram",
  "youtube",
  "tiktok",
  "facebook",
] as const;

export const STANDARD_COUNTRIES = [
  "UK",
  "FR",
  "DE",
  "IT",
  "ES",
  "PL",
  "Global",
] as const;

export const CORE_EU_COUNTRIES = ["UK", "FR", "DE", "IT", "ES", "PL"] as const;

export const COUNTRY_LABELS: Readonly<Record<string, string>> = {
  UK: "英国 (UK)",
  FR: "法国 (FR)",
  DE: "德国 (DE)",
  IT: "意大利 (IT)",
  ES: "西班牙 (ES)",
  PL: "波兰 (PL)",
  Global: "全球 (Global)",
  NL: "荷兰 (NL)",
};

export const COUNTRY_LOCALE_MAP: Readonly<Record<string, string>> = {
  UK: "en-GB",
  FR: "fr-FR",
  DE: "de-DE",
  IT: "it-IT",
  ES: "es-ES",
  PL: "pl-PL",
  Global: "Global",
  NL: "nl-NL",
};

export const HEAT_TRENDS = [
  "快速上升",
  "稳定上升",
  "稳定",
  "下降",
  "待观察",
] as const;

export const STAT_CALIBERS = [
  "帖子量",
  "视频量",
  "浏览量",
  "其他",
  "不可获取",
] as const;

export const TAG_TYPES = [
  "品牌词",
  "品类词",
  "产品词",
  "功能卖点词",
  "用户需求词",
  "使用场景词",
  "人群标签",
  "情感价值词",
  "热点趋势词",
  "Campaign词",
  "竞品词",
] as const;

export const WORD_TYPE_TO_TAG_TYPE: Readonly<Record<string, string>> = {
  product: "产品词",
  category: "品类词",
  audience: "人群标签",
  pain_point: "用户需求词",
  scenario: "使用场景词",
  selling_point: "功能卖点词",
};

export const WORD_TYPE_LABELS: Readonly<Record<string, string>> = {
  product: "产品",
  category: "品类",
  audience: "人群",
  pain_point: "用户痛点",
  scenario: "使用场景",
  selling_point: "功能卖点",
};

export const TAG_TYPE_TO_WORD_TYPE: Readonly<Record<string, string>> = {
  品牌词: "product",
  品类词: "category",
  产品词: "product",
  功能卖点词: "selling_point",
  用户需求词: "pain_point",
  使用场景词: "scenario",
  人群标签: "audience",
  情感价值词: "audience",
  热点趋势词: "scenario",
  Campaign词: "scenario",
  竞品词: "category",
};

export const RELEVANCE_LEVELS = ["高", "中", "低"] as const;

export const USAGE_PRIORITIES = [
  "P0必须使用",
  "P1重点推荐",
  "P2灵活选用",
  "P3观察研究",
  "不建议使用",
] as const;

export const USAGE_PRIORITY_RANK: Readonly<Record<string, number>> = {
  P0必须使用: 0,
  P1重点推荐: 1,
  P2灵活选用: 2,
  P3观察研究: 3,
  不建议使用: 4,
};

export const RELEVANCE_RANK: Readonly<Record<string, number>> = {
  高: 0,
  中: 1,
  低: 2,
};

export const MARKETING_CHANNELS = [
  "红人营销",
  "UGC",
  "官方社媒",
  "Campaign",
  "社媒广告",
  "PR传播",
] as const;

export const MOTHER_BABY_CATEGORIES = [
  "吸奶器",
  "暖奶器",
  "婴儿监视器",
  "餐具清洗机",
  "婴儿推车",
  "孕妇枕",
  "婴儿背带",
  "白噪音机",
] as const;

export const MOTHER_BABY_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  监视器: "婴儿监视器",
  婴儿监视器: "婴儿监视器",
  清洗机: "餐具清洗机",
  奶瓶清洗机: "餐具清洗机",
  消毒清洗机: "餐具清洗机",
  餐具清洗机: "餐具清洗机",
  推车: "婴儿推车",
  婴儿推车: "婴儿推车",
  背带: "婴儿背带",
  婴儿背带: "婴儿背带",
  吸奶器: "吸奶器",
  电动吸奶器: "吸奶器",
  暖奶器: "暖奶器",
  温奶器: "暖奶器",
  孕妇枕: "孕妇枕",
  哺乳枕: "孕妇枕",
  白噪音机: "白噪音机",
  安抚白噪音机: "白噪音机",
};

export const APPLICABLE_CATEGORY_OPTIONS = [
  ...MOTHER_BABY_CATEGORIES,
  "监视器",
  "清洗机",
  "推车",
  "背带",
] as const;

export const TARGET_AUDIENCE_OPTIONS = [
  "哺乳期妈妈",
  "新手妈妈",
  "孕期妈妈",
  "职场妈妈",
  "父母及家庭",
  "二胎妈妈",
  "待产家庭",
] as const;

export const TOPIC_STATUS_LABELS: Readonly<Record<string, string>> = {
  candidate: "候选待筛",
  monitored: "重点监测",
  archived: "已忽略归档",
};

export const SOURCE_TYPE_LABELS: Readonly<Record<string, string>> = {
  profile_exploration: "产品档案挖掘",
  direct_input: "原生词直接录入",
  manual: "手工沉淀",
  import: "底表导入",
};

export const DATA_ORIGIN_LABELS: Readonly<Record<string, string>> = {
  offline_fixture: "离线种子",
  live_hybrid: "实网 · 混合校验",
  live_tikhub: "实网 · TikHub",
  live_monid: "实网 · Monid",
  manual_import: "手工沉淀",
};

export const DATA_ORIGIN_FILTER_OPTIONS: readonly { value: string; label: string }[] =
  [
    { value: "live_hybrid", label: "实网 · 混合校验" },
    { value: "live_tikhub", label: "实网 · TikHub" },
    { value: "live_monid", label: "实网 · Monid" },
    { value: "offline_fixture", label: "离线种子" },
    { value: "manual_import", label: "手工沉淀" },
  ];

export const DIMENSION_LABELS: Readonly<Record<string, string>> = {
  product_audience: "产品 × 人群",
  category_audience: "品类 × 人群",
  product_pain_point: "产品 × 痛点需求",
  category_pain_point: "品类 × 痛点需求",
  product_scenario: "产品 × 使用场景",
  category_scenario: "品类 × 使用场景",
  selling_point_scenario: "功能卖点 × 使用场景",
  product_attribute: "产品 × 属性补充",
};

export const FRESHNESS_FILTER_OPTIONS: readonly { value: string; label: string }[] =
  [
    { value: "fresh", label: "近 24h 已刷新" },
    { value: "stale", label: "数据过期" },
    { value: "unevaluated", label: "待首次刷新" },
  ];

export const SORT_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "priority_desc", label: "优先级 P0 到 P3" },
  { value: "heat_desc", label: "热度从高到低" },
  { value: "primary_desc", label: "话题量从高到低" },
  { value: "updated_desc", label: "最近更新优先" },
  { value: "last_collected_desc", label: "最近刷新优先" },
  { value: "heat_asc", label: "热度从低到高" },
];

export const EXCEL_TEMPLATE_SHEET_NAME = "欧洲社媒 Hashtag 地图及使用指南";

export function normalizeNfc(value: string): string {
  return value.normalize("NFC").trim();
}

export function formatHashtag(value: string | null | undefined): string {
  if (typeof value !== "string") return "#";
  const cleaned = normalizeNfc(value).replace(/^#+\s*/, "").trim();
  return cleaned.length > 0 ? `#${cleaned}` : "#";
}

export function parseHashtagInput(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[\n,，、;；]+/)) {
    const cleaned = normalizeNfc(part).replace(/^#+\s*/, "").trim();
    if (cleaned.length === 0) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(`#${cleaned}`);
  }
  return result;
}

export function parseTermList(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[\n,，、;；|]+/)) {
    const cleaned = normalizeNfc(part);
    if (cleaned.length === 0) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

export function normalizePlatformValue(
  value: string | null | undefined,
): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  const upper = trimmed.toUpperCase();
  if (SHORT_CODE_TO_PLATFORM[upper]) {
    return SHORT_CODE_TO_PLATFORM[upper] ?? "";
  }
  return trimmed.toLowerCase();
}

export function toPlatformShortCode(
  value: string | null | undefined,
): string {
  if (typeof value !== "string" || value.trim().length === 0) return "未测";
  const trimmed = value.trim();
  const upper = trimmed.toUpperCase();
  if (PLATFORM_SHORT_CODES[trimmed.toLowerCase()]) {
    return PLATFORM_SHORT_CODES[trimmed.toLowerCase()] ?? upper;
  }
  if (
    upper === "IG" ||
    upper === "TT" ||
    upper === "YT" ||
    upper === "FB"
  ) {
    return upper;
  }
  return upper;
}

export function platformDisplay(value: string | null | undefined): string {
  if (typeof value !== "string" || value.trim().length === 0) return "未测";
  const canonical = normalizePlatformValue(value);
  return PLATFORM_DISPLAY[canonical] ?? toPlatformShortCode(value);
}

export function platformDefaultCaliber(value: string): string {
  const canonical = normalizePlatformValue(value);
  if (canonical === "instagram") return "帖子量";
  if (canonical === "youtube" || canonical === "tiktok") return "浏览量";
  return "其他";
}

export function localeToCountry(locale: string | null | undefined): string {
  if (typeof locale !== "string" || locale.trim().length === 0) return "Global";
  const trimmed = locale.trim();
  if (COUNTRY_LOCALE_MAP[trimmed]) return trimmed;
  const upper = trimmed.toUpperCase();
  if (COUNTRY_LOCALE_MAP[upper]) return upper;
  const prefix = trimmed.toLowerCase().split(/[-_]/)[0] ?? "";
  if (prefix === "de") return "DE";
  if (prefix === "fr") return "FR";
  if (prefix === "it") return "IT";
  if (prefix === "es") return "ES";
  if (prefix === "pl") return "PL";
  if (prefix === "nl") return "NL";
  if (prefix === "en" || prefix === "uk") return "UK";
  if (prefix === "global") return "Global";
  return "Global";
}

export function countryDisplay(value: string | null | undefined): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return COUNTRY_LABELS.Global ?? "Global";
  }
  const trimmed = value.trim();
  if (COUNTRY_LABELS[trimmed]) return COUNTRY_LABELS[trimmed] ?? trimmed;
  const upper = trimmed.toUpperCase();
  if (upper === "GB") return COUNTRY_LABELS.UK ?? "UK";
  if (COUNTRY_LABELS[upper]) return COUNTRY_LABELS[upper] ?? upper;
  return trimmed;
}

export function resolveCountry(item: TopicRadarItem): string {
  const raw = item.country_code?.trim();
  if (raw && raw.length > 0) {
    if (raw.toUpperCase() === "GB") return "UK";
    if (raw.toUpperCase() === "GLOBAL") return "Global";
    return raw.toUpperCase().length <= 2 ? raw.toUpperCase() : raw;
  }
  return localeToCountry(item.locale);
}

export function resolveStatCaliber(item: TopicRadarItem): string {
  const raw = item.stat_caliber?.trim();
  if (raw && raw.length > 0) return raw;
  return platformDefaultCaliber(item.platform);
}

export function resolveTagType(item: TopicRadarItem): string {
  const raw = item.tag_type?.trim();
  if (raw && (TAG_TYPES as readonly string[]).includes(raw)) return raw;
  return WORD_TYPE_TO_TAG_TYPE[item.word_type] ?? "产品词";
}

export function resolveHeatTrend(item: TopicRadarItem): string {
  const raw = item.heat_trend?.trim();
  if (raw && (HEAT_TRENDS as readonly string[]).includes(raw)) return raw;
  return "待观察";
}

export function resolveRelevance(item: TopicRadarItem): string {
  const raw = item.relevance_level?.trim();
  if (raw && (RELEVANCE_LEVELS as readonly string[]).includes(raw)) return raw;
  return "中";
}

export function resolveUsagePriority(item: TopicRadarItem): string {
  const raw = item.usage_priority?.trim();
  if (raw && (USAGE_PRIORITIES as readonly string[]).includes(raw)) return raw;
  return "P3观察研究";
}

export function isCoreUsablePriority(priority: string | null | undefined): boolean {
  return priority === "P0必须使用" || priority === "P1重点推荐";
}

export function formatMeaning(value: string | null | undefined): string {
  if (typeof value !== "string") return "未标注";
  const trimmed = normalizeNfc(value);
  if (trimmed.length === 0 || trimmed === "未标注") return "未标注";
  return trimmed;
}

export function formatOwner(value: string | null | undefined): string {
  if (typeof value !== "string") return "未指派";
  const trimmed = normalizeNfc(value);
  if (trimmed.length === 0 || trimmed === "未指派") return "未指派";
  return trimmed;
}

export function formatCount(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return null;
  }
  const rounded = Number.isInteger(value)
    ? String(value)
    : value.toFixed(1).replace(/\.0$/, "");
  const negative = rounded.startsWith("-");
  const absolute = negative ? rounded.slice(1) : rounded;
  const [intPart, decPart] = absolute.split(".");
  const grouped = (intPart ?? "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const body = decPart ? `${grouped}.${decPart}` : grouped;
  return negative ? `-${body}` : body;
}

function formatLocalTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value.trim().length > 0 ? value : null;
  }
  const pad = (part: number): string => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatUpdatedAt(
  lastCollectedAt: string | null | undefined,
  updatedAt?: string | null,
): string {
  const collected = formatLocalTimestamp(lastCollectedAt);
  if (collected) return collected;
  const updated = formatLocalTimestamp(updatedAt);
  if (updated) return updated;
  return "待首次刷新";
}

export function formatDataUpdatedAt(item: TopicRadarItem): string {
  const collected = formatLocalTimestamp(item.last_collected_at);
  if (collected) return collected;
  if (item.platform === "facebook") {
    const updated = formatLocalTimestamp(item.updated_at);
    if (updated) return updated;
  }
  return "待首次刷新";
}

export function formatPrimaryVolume(item: TopicRadarItem): string {
  const caliber = resolveStatCaliber(item);
  if (caliber === "不可获取") return "不可获取";
  const volume = Number(item.primary_volume);
  const finiteVolume = Number.isFinite(volume) ? volume : 0;
  if (!item.last_collected_at) {
    if (finiteVolume > 0) return formatCount(finiteVolume) ?? "未测";
    return "未测";
  }
  return formatCount(finiteVolume) ?? "未测";
}

export function formatCategoryList(
  categories: readonly string[] | null | undefined,
): string {
  if (!categories || categories.length === 0) return "未标注";
  const cleaned = categories.map((entry) => normalizeNfc(entry)).filter(Boolean);
  return cleaned.length > 0 ? cleaned.join("、") : "未标注";
}

export function formatAudienceList(
  audiences: readonly string[] | null | undefined,
): string {
  if (!audiences || audiences.length === 0) return "未标注";
  const cleaned = audiences.map((entry) => normalizeNfc(entry)).filter(Boolean);
  return cleaned.length > 0 ? cleaned.join("、") : "未标注";
}

export function formatChannelList(
  channels: readonly string[] | null | undefined,
): string {
  if (!channels || channels.length === 0) return "未标注";
  const cleaned = channels.map((entry) => normalizeNfc(entry)).filter(Boolean);
  return cleaned.length > 0 ? cleaned.join("、") : "未标注";
}

export function formatStatusLabel(status: string | null | undefined): string {
  if (!status) return "未测";
  return TOPIC_STATUS_LABELS[status] ?? status;
}

export function formatSourceType(sourceType: string | null | undefined): string {
  if (!sourceType) return "未测";
  return SOURCE_TYPE_LABELS[sourceType] ?? sourceType;
}

export function resolveDataOrigin(
  item: Pick<TopicRadarItem, "data_origin">,
): string {
  const raw = item.data_origin?.trim();
  if (raw && DATA_ORIGIN_LABELS[raw]) return raw;
  return "offline_fixture";
}

export function formatDataOrigin(origin: string | null | undefined): string {
  const raw = origin?.trim();
  if (!raw) return DATA_ORIGIN_LABELS.offline_fixture ?? "离线种子";
  return DATA_ORIGIN_LABELS[raw] ?? raw;
}

export function dataOriginBadgeVariant(
  origin: string | null | undefined,
): "success" | "info" | "neutral" {
  if (
    origin === "live_hybrid" ||
    origin === "live_tikhub" ||
    origin === "live_monid"
  ) {
    return "success";
  }
  if (origin === "manual_import") return "neutral";
  return "info";
}

export function resolveFreshnessStatus(
  item: TopicRadarItem,
): "fresh" | "stale" | "unevaluated" {
  if (
    item.freshness_status === "fresh" ||
    item.freshness_status === "stale" ||
    item.freshness_status === "unevaluated"
  ) {
    return item.freshness_status;
  }
  if (!item.last_collected_at) return "unevaluated";
  const collectedMs = new Date(item.last_collected_at).getTime();
  if (!Number.isFinite(collectedMs)) return "unevaluated";
  const hours = (Date.now() - collectedMs) / 3_600_000;
  return hours <= 24 ? "fresh" : "stale";
}

export function formatFreshnessLabel(item: TopicRadarItem): string {
  const status = resolveFreshnessStatus(item);
  if (status === "fresh") return "近 24h 已刷新";
  if (status === "stale") return "数据过期";
  return "待首次刷新";
}

export function rankPriority(priority: string | null | undefined): number {
  if (!priority) return 3;
  return USAGE_PRIORITY_RANK[priority] ?? 3;
}

export function rankRelevance(level: string | null | undefined): number {
  if (!level) return 1;
  return RELEVANCE_RANK[level] ?? 1;
}

export function priorityBadgeVariant(
  priority: string | null | undefined,
): "success" | "info" | "neutral" | "warning" | "danger" {
  if (priority === "P0必须使用") return "success";
  if (priority === "P1重点推荐") return "info";
  if (priority === "不建议使用") return "warning";
  return "neutral";
}

export function trendBadgeVariant(
  trend: string | null | undefined,
): "success" | "info" | "neutral" | "warning" | "danger" {
  if (trend === "快速上升") return "success";
  if (trend === "稳定上升") return "info";
  if (trend === "下降") return "warning";
  return "neutral";
}

export function freshnessBadgeVariant(
  item: TopicRadarItem,
): "success" | "warning" | "neutral" {
  const status = resolveFreshnessStatus(item);
  if (status === "fresh") return "success";
  if (status === "stale") return "warning";
  return "neutral";
}

export function heatDeltaText(delta: number | null | undefined): string {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) {
    return "未测";
  }
  const rounded = Number.isInteger(delta) ? String(delta) : delta.toFixed(1);
  return delta > 0 ? `+${rounded}` : rounded;
}

export function formatHeatTrendText(
  trend: string | null | undefined,
  delta?: number | null,
): string {
  const resolved =
    trend && (HEAT_TRENDS as readonly string[]).includes(trend)
      ? trend
      : "待观察";
  if (delta === null || delta === undefined) return resolved;
  return `${resolved}（${heatDeltaText(delta)}）`;
}

/**
 * 一键复制当前筛选渠道 Hashtag 选词包：
 * - 过滤「不建议使用」；
 * - 按 使用优先级(P0 到 P3) -> 相关性(高到低) -> 热度(高到低) 排序；
 * - Unicode NFC 保真，按 normalized_key 去重，输出空格分隔的原生 #Hashtag 串。
 */
export function selectHashtagPackageItems(
  items: readonly TopicRadarItem[],
): TopicRadarItem[] {
  const usable = items.filter(
    (item) => resolveUsagePriority(item) !== "不建议使用",
  );
  const indexed = usable.map((item, index) => ({ item, index }));
  indexed.sort((left, right) => {
    const priorityDiff =
      rankPriority(resolveUsagePriority(left.item)) -
      rankPriority(resolveUsagePriority(right.item));
    if (priorityDiff !== 0) return priorityDiff;
    const relevanceDiff =
      rankRelevance(resolveRelevance(left.item)) -
      rankRelevance(resolveRelevance(right.item));
    if (relevanceDiff !== 0) return relevanceDiff;
    const heatDiff =
      Number(right.item.heat_score ?? 0) - Number(left.item.heat_score ?? 0);
    if (heatDiff !== 0) return heatDiff;
    return left.index - right.index;
  });
  const seen = new Set<string>();
  const result: TopicRadarItem[] = [];
  for (const entry of indexed) {
    const rawKey = normalizeNfc(
      entry.item.hashtag_display ?? entry.item.keyword,
    )
      .replace(/^#+/, "")
      .toLowerCase();
    if (!rawKey || seen.has(rawKey)) continue;
    seen.add(rawKey);
    result.push(entry.item);
  }
  return result;
}

export function buildHashtagClipboardText(
  items: readonly TopicRadarItem[],
): string {
  const selected = selectHashtagPackageItems(items);
  return selected
    .map((item) => formatHashtag(item.hashtag_display ?? item.keyword))
    .join(" ");
}

export function buildChannelPackageCounts(
  items: readonly TopicRadarItem[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    for (const channel of item.marketing_channels ?? []) {
      counts[channel] = (counts[channel] ?? 0) + 1;
    }
  }
  return counts;
}

export type TopicRadarMetricInput = Readonly<{
  workspaceItems: readonly TopicRadarItem[];
  totalItems?: number;
  analytics?: AnalyticsSummary | null;
  networkMode?: string;
  minN?: number;
}>;

export const LIVE_CROSS_PERIOD_METRIC_LABEL = "跨周期实网声量增速";

export function buildTopicRadarMetricTiles(
  input: TopicRadarMetricInput,
): MetricTileProps[] {
  const {
    workspaceItems,
    totalItems,
    analytics,
    networkMode = "offline",
    minN = 3,
  } = input;
  const total = analytics?.total ?? totalItems ?? workspaceItems.length;
  const samplingLayer =
    networkMode === "live" ? "live" : "offline_fixture";
  const provenance = networkMode === "live" ? "live" : "offline_fixture";

  const priorityTotals = analytics?.tag_type_priority_matrix.column_totals;
  const p0p1Count = priorityTotals
    ? (priorityTotals["P0必须使用"] ?? 0) +
      (priorityTotals["P1重点推荐"] ?? 0)
    : workspaceItems.filter((item) =>
        isCoreUsablePriority(resolveUsagePriority(item)),
      ).length;
  const p0p1Status: MetricTileProps["status"] =
    total === 0
      ? "insufficient_sample"
      : total < minN
        ? "insufficient_sample"
        : provenance === "live"
          ? "live"
          : "limited";

  const matrix = analytics?.country_category_matrix;
  const noGapStatus: MetricTileProps["status"] =
    !matrix || matrix.total === 0
      ? "unevaluated"
      : matrix.total < matrix.min_n
        ? "insufficient_sample"
        : provenance === "live"
          ? "live"
          : "limited";

  const autoEligible = workspaceItems.filter(
    (item) =>
      normalizePlatformValue(item.platform) !== "facebook" &&
      item.status !== "archived",
  );
  const autoActive = autoEligible.filter(
    (item) => item.auto_update_enabled,
  ).length;
  const autoStatus: MetricTileProps["status"] =
    autoEligible.length === 0
      ? "unevaluated"
      : autoEligible.length < minN
        ? "insufficient_sample"
        : provenance === "live"
          ? "live"
          : "limited";

  // 跨周期实网增速只在实网模式下可计算；offline 模式诚实显示「未测」。
  let growthValue: string | undefined;
  let growthSampleN: number | null = null;
  let growthStatus: MetricTileProps["status"] = "unevaluated";
  if (networkMode === "live") {
    let prevSum = 0;
    let currSum = 0;
    let pairs = 0;
    for (const item of workspaceItems) {
      const prev = Number(item.previous_primary_volume ?? 0);
      const curr = Number(item.primary_volume ?? 0);
      if (prev > 0 && curr > 0) {
        prevSum += prev;
        currSum += curr;
        pairs += 1;
      }
    }
    growthSampleN = pairs;
    if (pairs >= minN && prevSum > 0) {
      const pct = ((currSum - prevSum) / prevSum) * 100;
      growthValue = `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}`;
      growthStatus = "live";
    } else {
      growthStatus = "unevaluated";
    }
  }

  return [
    {
      label: "P0/P1 核心可用词占比",
      numerator: p0p1Count,
      denominator: total,
      unit: "条",
      window: "当前工作区 15 列底表快照",
      samplingLayer,
      sampleN: total,
      minN,
      status: p0p1Status,
      target: "P0必须使用 + P1重点推荐 词条数除以当前工作区底表总词数",
      provenance,
      basis: "来自 /api/topic-radar/analytics/summary 优先级列汇总与底表总数",
      observedAt: "当前读取",
    },
    {
      label: "欧洲 6 国×品类无缺口覆盖格数",
      numerator: matrix?.core_no_gap_cells ?? null,
      denominator: matrix?.core_total_cells ?? null,
      unit: "格",
      window: matrix ? `min_n=${matrix.min_n} 覆盖判定` : "尚待读取分析聚合",
      samplingLayer,
      sampleN: matrix?.total ?? null,
      minN: matrix?.min_n ?? minN,
      status: noGapStatus,
      target:
        "欧洲 6 国（UK/FR/DE/IT/ES/PL）乘母婴 8 大核心品类共 48 格，含至少 1 条词计为无缺口",
      provenance,
      basis: "单元格词条数大于 0 计无缺口；达到 min_n 计 covered，小于 min_n 计样本不足",
      observedAt: "当前读取",
    },
    {
      label: "每日自动监测激活覆盖",
      numerator: autoActive,
      denominator: autoEligible.length,
      unit: "条",
      window: "近 500 条工作区底表快照",
      samplingLayer,
      sampleN: autoEligible.length,
      minN,
      status: autoStatus,
      target:
        "auto_update_enabled=true 且非归档、非 FB 的条目数除以自动采集候选池；FB 不走自动爬虫",
      provenance,
      basis: "按 /api/topic-radar/items?limit=500 快照统计，FB 单独剔除不计入自动池",
      observedAt: "当前读取",
    },
    {
      label: LIVE_CROSS_PERIOD_METRIC_LABEL,
      value: growthValue,
      unit: "%",
      window:
        networkMode === "live"
          ? "实网跨周期双快照"
          : "offline 模式下诚实显示 未测",
      samplingLayer: networkMode === "live" ? "live" : "unmeasured",
      sampleN: growthSampleN,
      minN,
      status: growthStatus,
      target:
        "实网环境下按 previous_primary_volume 与 current primary_volume 汇总环比变化；offline 夹具不具备实网跨周期意义",
      provenance: networkMode === "live" ? "live" : undefined,
      basis:
        networkMode === "live"
          ? "仅统计同时具备上一周期主声量与当前主声量的条目"
          : "offline 模式禁止用离线夹具差值冒充实网增速",
      observedAt: "当前读取",
    },
  ];
}

export type ProfileMetricInput = Readonly<{
  profiles: readonly TopicRadarProfile[];
  themesCount?: number | null;
  minN?: number;
}>;

export function buildProfileMetricTiles(
  input: ProfileMetricInput,
): MetricTileProps[] {
  const { profiles, themesCount = null, minN = 1 } = input;
  const profileCount = profiles.length;
  const countries = new Set<string>();
  let termCount = 0;
  for (const profile of profiles) {
    const country =
      profile.country_code?.trim() || localeToCountry(profile.target_locale);
    if (country) countries.add(country);
    termCount +=
      (profile.audience?.length ?? 0) +
      (profile.pain_points?.length ?? 0) +
      (profile.scenarios?.length ?? 0) +
      (profile.selling_points?.length ?? 0) +
      (profile.product_attributes?.length ?? 0);
  }
  const baseStatus: MetricTileProps["status"] =
    profileCount === 0 || profileCount < minN
      ? "insufficient_sample"
      : "limited";
  const themesStatus: MetricTileProps["status"] =
    themesCount === null
      ? "unevaluated"
      : profileCount === 0
        ? "insufficient_sample"
        : "limited";

  return [
    {
      label: "工作区产品档案数",
      value: profileCount,
      unit: "个",
      window: "当前工作区产品档案列表",
      samplingLayer: "unmeasured",
      sampleN: profileCount,
      minN: 1,
      status: baseStatus,
      target: "来自 GET /api/topic-radar/profiles 的档案总数",
      basis: "按工作区已保存的产品档案计数",
      observedAt: "当前读取",
    },
    {
      label: "覆盖目标国家数",
      numerator: countries.size,
      denominator: 7,
      unit: "国 / 地区",
      window: "欧洲 6 国 + Global",
      samplingLayer: "unmeasured",
      sampleN: profileCount,
      minN: 1,
      status: baseStatus,
      target: "目标市场覆盖 UK / FR / DE / IT / ES / PL / Global（兼容 NL）",
      basis: "按档案 country_code 或 target_locale 去重计数",
      observedAt: "当前读取",
    },
    {
      label: "原生语种词素条目数",
      value: termCount,
      unit: "条",
      window: "当前工作区全部档案词素",
      samplingLayer: "unmeasured",
      sampleN: profileCount,
      minN: 1,
      status: baseStatus,
      target:
        "按目标人群、痛点需求、使用场景、功能卖点、产品属性五类原生词素计数，不做跨语种翻译合并",
      basis: "档案五维原生词素数组长度求和",
      observedAt: "当前读取",
    },
    {
      label: "当前档案可探索主题数",
      value: themesCount,
      unit: "条",
      window: "选中产品档案词素组合",
      samplingLayer: "unmeasured",
      sampleN: themesCount,
      minN: 1,
      status: themesStatus,
      target: "由锚点（产品/品类/卖点）与原生词素组合生成的去重探索主题数",
      basis: "来自 GET /api/topic-radar/profiles/{id}/themes",
      observedAt: "当前读取",
    },
  ];
}

export type WatchlistMetricInput = Readonly<{
  items: readonly TopicRadarItem[];
  minN?: number;
}>;

export function buildWatchlistMetricTiles(
  input: WatchlistMetricInput,
): MetricTileProps[] {
  const { items, minN = 1 } = input;
  const total = items.length;
  const monitoredCount = items.filter(
    (item) => item.status === "monitored",
  ).length;
  const autoEligible = items.filter(
    (item) =>
      normalizePlatformValue(item.platform) !== "facebook" &&
      item.status !== "archived",
  );
  const autoActive = autoEligible.filter(
    (item) => item.auto_update_enabled,
  ).length;
  const staleCount = items.filter(
    (item) => resolveFreshnessStatus(item) === "stale",
  ).length;
  const p0p1Count = items.filter((item) =>
    isCoreUsablePriority(resolveUsagePriority(item)),
  ).length;
  const baseStatus: MetricTileProps["status"] =
    total === 0 || total < minN ? "insufficient_sample" : "limited";

  return [
    {
      label: "重点监测话题数",
      numerator: monitoredCount,
      denominator: total,
      unit: "条",
      window: "当前工作区监测清单",
      samplingLayer: "offline_fixture",
      sampleN: total,
      minN: 1,
      status: baseStatus,
      target: "status=monitored 的精确计数；分母为工作区全部状态条目",
      provenance: "offline_fixture",
      basis: "来自 GET /api/topic-radar/items?limit=500",
      observedAt: "当前读取",
    },
    {
      label: "已启用自动更新条目数",
      numerator: autoActive,
      denominator: autoEligible.length,
      unit: "条",
      window: "每日自动更新池（24h 周期）",
      samplingLayer: "offline_fixture",
      sampleN: autoEligible.length,
      minN: 1,
      status:
        autoEligible.length === 0 ? "unevaluated" : baseStatus,
      target: "auto_update_enabled=true 的非归档非 FB 条目占比；FB 仅手工维护",
      provenance: "offline_fixture",
      basis: "按 next_scheduled_at 与 auto_update_enabled 统计",
      observedAt: "当前读取",
    },
    {
      label: "已超新鲜度窗口条目数",
      value: staleCount,
      unit: "条",
      window: "24h 新鲜度窗口",
      samplingLayer: "offline_fixture",
      sampleN: total,
      minN: 1,
      status: baseStatus,
      target: "last_collected_at 超过 24h 计数据过期；缺失运行记录计待首次刷新",
      provenance: "offline_fixture",
      basis: "按 freshness_status=stale 或 stale_hours>24 统计",
      observedAt: "当前读取",
    },
    {
      label: "P0/P1 核心可用词池",
      numerator: p0p1Count,
      denominator: total,
      unit: "条",
      window: "当前工作区词池",
      samplingLayer: "offline_fixture",
      sampleN: total,
      minN: 1,
      status: baseStatus,
      target: "usage_priority 为 P0必须使用 或 P1重点推荐 的条目占比",
      provenance: "offline_fixture",
      basis: "与 /topic-radar 主底表共享同一优先级口径",
      observedAt: "当前读取",
    },
  ];
}

export type TopicRadarTab = "table" | "analytics" | "candidates";

export function normalizeTopicRadarTab(
  value: string | null | undefined,
): TopicRadarTab | null {
  const trimmed = value?.trim();
  if (
    trimmed === "table" ||
    trimmed === "analytics" ||
    trimmed === "candidates"
  ) {
    return trimmed;
  }
  return null;
}

export function buildTopicRadarViewSearch(
  currentSearch: string | URLSearchParams,
  tab: TopicRadarTab,
): string {
  const params = new URLSearchParams(
    typeof currentSearch === "string"
      ? currentSearch.replace(/^\?/, "")
      : currentSearch.toString(),
  );
  params.delete("view");
  params.delete("tab");
  if (tab !== "table") {
    params.set("view", tab);
  }
  const query = params.toString();
  return query.length > 0 ? `?${query}` : "";
}

export function extractInitialFiltersFromSearch(search: string): {
  filters: TopicRadarItemFilters;
  tab: TopicRadarTab | null;
} {
  const params = new URLSearchParams(search);
  const filters: Record<string, string | number> = {};
  const validLocales = new Set([
    ...Object.values(COUNTRY_LOCALE_MAP),
    "DE-de",
    "FR-fr",
    "ES-es",
    "IT-it",
    "NL-nl",
    "UK-en",
  ]);
  const validCountries = new Set(Object.keys(COUNTRY_LABELS));
  const validPlatforms = new Set<string>(ALL_PLATFORMS);
  const validCategoryLines = new Set([
    "mother_baby",
    "beauty",
    "fashion",
    "home",
    "electronics",
    "health",
    "food",
  ]);
  const validWordTypes = new Set(Object.keys(WORD_TYPE_LABELS));
  const validStatuses = new Set(Object.keys(TOPIC_STATUS_LABELS));
  const validSourceTypes = new Set(Object.keys(SOURCE_TYPE_LABELS));
  const validDataOrigins = new Set(Object.keys(DATA_ORIGIN_LABELS));
  const validFreshness = new Set(
    FRESHNESS_FILTER_OPTIONS.map((item) => item.value),
  );
  const validSorts = new Set(SORT_OPTIONS.map((item) => item.value));
  const validCalibers = new Set<string>(STAT_CALIBERS);
  const validTagTypes = new Set<string>(TAG_TYPES);
  const validRelevance = new Set<string>(RELEVANCE_LEVELS);
  const validPriorities = new Set<string>(USAGE_PRIORITIES);
  const validHeatTrends = new Set<string>(HEAT_TRENDS);
  const validChannels = new Set<string>(MARKETING_CHANNELS);
  const validators: Readonly<Record<string, (value: string) => boolean>> = {
    locale: (value) => validLocales.has(value),
    platform: (value) => validPlatforms.has(value),
    category_line: (value) => validCategoryLines.has(value),
    word_type: (value) => validWordTypes.has(value),
    status: (value) => validStatuses.has(value),
    profile_id: (value) => isUUID(value),
    country_code: (value) => validCountries.has(value),
    stat_caliber: (value) => validCalibers.has(value),
    tag_type: (value) => validTagTypes.has(value),
    relevance_level: (value) => validRelevance.has(value),
    usage_priority: (value) => validPriorities.has(value),
    marketing_channel: (value) => validChannels.has(value),
    heat_trend: (value) => validHeatTrends.has(value),
    source_type: (value) => validSourceTypes.has(value),
    data_origin: (value) => validDataOrigins.has(value),
    freshness_status: (value) => validFreshness.has(value),
    sort: (value) => validSorts.has(value),
  };
  const allowedFilterKeys = [
    "locale",
    "platform",
    "category_line",
    "word_type",
    "status",
    "q",
    "profile_id",
    "country_code",
    "stat_caliber",
    "tag_type",
    "applicable_category",
    "target_audience",
    "relevance_level",
    "usage_priority",
    "marketing_channel",
    "heat_trend",
    "source_type",
    "freshness_status",
    "data_origin",
    "sort",
  ];
  for (const key of allowedFilterKeys) {
    const value = params.get(key);
    if (value && value.trim().length > 0) {
      const trimmed = value.trim();
      const validator = validators[key];
      // 非法 UUID / 非法枚举直接忽略，回退默认列表态，避免后端 422。
      if (validator && !validator(trimmed)) continue;
      if (key === "q" && trimmed.length > 200) continue;
      if (
        (key === "applicable_category" || key === "target_audience") &&
        trimmed.length > 64
      ) {
        continue;
      }
      if (
        (key === "applicable_category" || key === "target_audience") &&
        trimmed.length > 64
      ) {
        continue;
      }
      filters[key] = trimmed;
    }
  }
  if (!("country_code" in filters)) {
    const country = params.get("country")?.trim();
    if (country && validCountries.has(country)) {
      filters.country_code = country;
    }
  }
  if (!("applicable_category" in filters)) {
    const category = params.get("category")?.trim();
    if (category && category.length <= 64) {
      filters.applicable_category = category;
    }
  }
  const tab =
    normalizeTopicRadarTab(params.get("view")) ??
    normalizeTopicRadarTab(params.get("tab"));
  return { filters: filters as TopicRadarItemFilters, tab };
}

export function optionLabel(
  options: readonly { value: string; label: string }[] | undefined,
  value: string,
  fallback?: string,
): string {
  const matched = options?.find((option) => option.value === value);
  return matched?.label ?? fallback ?? value;
}

export function metaCountryOptions(
  meta: TopicRadarMeta | undefined,
): readonly { value: string; label: string }[] {
  const fromMeta = meta?.country_codes;
  if (fromMeta && fromMeta.length > 0) {
    return fromMeta.map((item) => ({ value: item.value, label: item.label }));
  }
  return [
    ...STANDARD_COUNTRIES.map((code) => ({
      value: code,
      label: COUNTRY_LABELS[code] ?? code,
    })),
    { value: "NL", label: COUNTRY_LABELS.NL ?? "荷兰 (NL)" },
  ];
}

export function metaOptionList(
  meta: TopicRadarMeta | undefined,
  key:
    | "locales"
    | "platforms"
    | "category_lines"
    | "word_types"
    | "statuses"
    | "tag_types"
    | "stat_calibers"
    | "heat_trends"
    | "relevance_levels"
    | "usage_priorities"
    | "marketing_channels"
    | "applicable_categories"
    | "target_audiences",
  fallback: readonly string[],
): readonly { value: string; label: string }[] {
  const fromMeta = meta?.[key];
  if (fromMeta && fromMeta.length > 0) {
    return fromMeta.map((item) => ({ value: item.value, label: item.label }));
  }
  return fallback.map((item) => ({ value: item, label: item }));
}
