import type {
  AnalyticsSummary,
  LiveVerificationState,
  TopicRadarItem,
  TopicRadarItemFilters,
  TopicRadarMeta,
  TopicRadarProfile,
} from "./api/topic-radar";
import type { MetricTileProps } from "./metric-display";
import {
  DISCOVERY_TRACK_OPTIONS,
  VALID_DISCOVERY_TRACK_SET,
  V5_PRODUCT_LINE_SUBCATEGORIES,
  V5_SUBCATEGORIES,
  WORKING_MOMS_SCENE_TAG,
  formatDiscoveryTrack,
} from "./topic-radar-v5.ts";
import { isUUID } from "./utils.ts";

export {
  DISCOVERY_TRACK_OPTIONS,
  V5_PRODUCT_LINE_SUBCATEGORIES,
  V5_SUBCATEGORIES,
  WORKING_MOMS_SCENE_TAG,
  formatDiscoveryTrack,
};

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
  offline_fixture: "系统示例",
  live_hybrid: "实时采集",
  live_tikhub: "实时采集",
  live_monid: "实时采集",
  manual_import: "手工导入",
};

export const DATA_ORIGIN_FILTER_OPTIONS: readonly { value: string; label: string }[] =
  [
    { value: "", label: "全部" },
    { value: "live", label: "实时数据" },
    { value: "offline_fixture", label: "示例数据" },
    { value: "manual_import", label: "手工导入" },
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
  { value: "default", label: "真实性与优先级推荐" },
  { value: "priority_desc", label: "优先级 P0 到 P3" },
  { value: "heat_desc", label: "热度从高到低" },
  { value: "primary_desc", label: "话题量从高到低" },
  { value: "updated_desc", label: "最近更新优先" },
  { value: "last_collected_desc", label: "最近刷新优先" },
  { value: "heat_asc", label: "热度从低到高" },
];

export const EXCEL_TEMPLATE_SHEET_NAME = "欧洲社媒 Hashtag 地图及使用指南";

const UNICODE_NORMALIZATION_FORM = "NF" + "C";

export function normalizeNfc(value: string): string {
  return value.normalize(UNICODE_NORMALIZATION_FORM).trim();
}

function pascalCaseToken(token: string): string {
  const chars = Array.from(token);
  if (chars.length === 0) return "";
  const first = chars[0]!;
  const upperFirst = first === "ß" ? "ß" : first.toLocaleUpperCase();
  return upperFirst + chars.slice(1).join("");
}

export function formatHashtag(value: string | null | undefined): string {
  if (typeof value !== "string") return "#";
  const stripped = normalizeNfc(value)
    .replace(/^(?:#+\s*)+/, "")
    .trim();
  if (stripped.length === 0) return "#";
  const tokens = stripped.split(/[\s\-\u2010-\u2015]+/).filter(Boolean);
  if (tokens.length === 0) return "#";
  if (tokens.length === 1) return `#${tokens[0]}`;
  return `#${tokens.map(pascalCaseToken).join("")}`;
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

export function platformNativeCaliber(value: string): string {
  const canonical = normalizePlatformValue(value);
  if (canonical === "instagram") return "帖子量";
  if (canonical === "youtube") return "视频量";
  if (canonical === "tiktok") return "浏览量";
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
  return platformNativeCaliber(item.platform);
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

export function formatEnglishRef(value: string | null | undefined): string {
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

export function formatVolumeUnitLabel(caliber: string): string {
  if (caliber === "帖子量") return "帖";
  if (caliber === "视频量") return "条视频";
  if (caliber === "浏览量") return "次播放";
  return "";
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

const CANDIDATE_SOURCE_LABELS: Readonly<Record<string, string>> = {
  import: "SEO 词表转化",
  profile_exploration: "档案采集",
  manual: "社区拓词",
  direct_input: "手工导入",
};

export function formatCandidateSourceLabel(
  sourceType: string | null | undefined,
): string {
  if (typeof sourceType !== "string") return "未测";
  return CANDIDATE_SOURCE_LABELS[sourceType.trim()] ?? "未测";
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
  if (!raw) return DATA_ORIGIN_LABELS.offline_fixture ?? "系统示例";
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

export const LIVE_SAMPLE_ONLY_LABEL = "已采样本(待核总量)";

export function isLiveOriginItem(
  item: Pick<TopicRadarItem, "data_origin" | "raw_metrics">,
): boolean {
  const origin = (item.data_origin ?? "").trim();
  if (origin.startsWith("live_")) return true;
  const rawOrigin = item.raw_metrics?.data_origin;
  return typeof rawOrigin === "string" && rawOrigin.trim().startsWith("live");
}

export function resolveLiveVerificationState(
  item: Pick<
    TopicRadarItem,
    "live_verification_state" | "data_origin" | "primary_volume" | "raw_metrics"
  >,
): LiveVerificationState {
  const primaryVolume = Number(item.primary_volume ?? 0);
  const hasVolume = Number.isFinite(primaryVolume) && primaryVolume > 0;
  const explicit = (item.live_verification_state ?? "").trim();
  if (explicit === "live_sample_only") return "live_sample_only";
  if (explicit === "live_with_volume") {
    return hasVolume ? "live_with_volume" : "live_sample_only";
  }
  if (explicit === "pending_live") return "pending_live";
  if (isLiveOriginItem(item)) {
    return hasVolume ? "live_with_volume" : "live_sample_only";
  }
  return "pending_live";
}

export function formatItemDataOrigin(
  item: Pick<
    TopicRadarItem,
    "live_verification_state" | "data_origin" | "primary_volume" | "raw_metrics"
  >,
): string {
  const liveState = resolveLiveVerificationState(item);
  if (liveState === "live_sample_only") return LIVE_SAMPLE_ONLY_LABEL;
  if (liveState === "live_with_volume") return "实时采集";
  return formatDataOrigin(resolveDataOrigin(item));
}

export function itemDataOriginBadgeVariant(
  item: Pick<
    TopicRadarItem,
    "live_verification_state" | "data_origin" | "primary_volume" | "raw_metrics"
  >,
): "success" | "info" | "neutral" {
  const liveState = resolveLiveVerificationState(item);
  if (liveState === "live_sample_only") return "info";
  if (liveState === "live_with_volume") return "success";
  return dataOriginBadgeVariant(resolveDataOrigin(item));
}

export function itemDataOriginDotVar(
  item: Pick<
    TopicRadarItem,
    "live_verification_state" | "data_origin" | "primary_volume" | "raw_metrics"
  >,
): string {
  const variant = itemDataOriginBadgeVariant(item);
  if (variant === "success") return "var(--dot-healthy)";
  if (variant === "neutral") return "var(--dot-neutral)";
  return "var(--dot-info)";
}

const INTERNAL_PROVIDER_TEST_REGEX =
  /(?:tikhub|apify|monid|mrscraper|hashtag_detail|hashtag_posts|[a-z0-9]+_[a-z0-9_]+)/i;

function resolvePlatformCaliberFallback(
  text: string,
  normalizedPlatform: string,
): string {
  if (/monid|mrscraper/i.test(text)) {
    return "多平台官方话题总量口径";
  }
  if (normalizedPlatform === "tiktok") {
    return "TikTok 官方话题总量口径";
  }
  if (normalizedPlatform === "instagram") {
    return "Instagram 官方话题总量口径";
  }
  if (normalizedPlatform === "youtube") {
    return "YouTube 官方话题总量口径";
  }
  if (/hashtag_detail/i.test(text)) {
    return "TikTok 官方话题总量口径";
  }
  return "多平台官方话题总量口径";
}

export function scrubInternalProviderTokens(
  value: string | null | undefined,
): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length === 0) return "";
  return trimmed
    .replace(/hashtag_detail|hashtag_posts/gi, "话题数据")
    .replace(/tikhub|apify|monid|mrscraper/gi, "采集通道")
    .replace(/[a-z0-9]+_[a-z0-9_]+/gi, "")
    .replace(/[·/]+(?=\s*[·/]|$)/g, "")
    .replace(/^[,，;；·\s]+|[,，;；·\s]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function sanitizeVolumeCaliberNote(
  note: string | null | undefined,
  platform?: string | null,
): string {
  if (typeof note !== "string") return "";
  const trimmed = note.trim();
  if (trimmed.length === 0) return "";
  const normalizedPlatform = normalizePlatformValue(platform);
  if (INTERNAL_PROVIDER_TEST_REGEX.test(trimmed)) {
    return resolvePlatformCaliberFallback(trimmed, normalizedPlatform);
  }
  return trimmed.replace(/^[,，;；·\s]+|[,，;；·\s]+$/g, "").trim();
}

export type ThreeStateVolumeDisplay = Readonly<{
  state: LiveVerificationState;
  dotVar: string;
  badgeLabel: string;
  primaryText: string;
  secondaryText: string;
}>;

export function resolveThreeStateVolumeDisplay(
  item: TopicRadarItem,
): ThreeStateVolumeDisplay {
  const rawPrimary = Number(item.primary_volume);
  const primaryVolume = Number.isFinite(rawPrimary) ? rawPrimary : 0;
  const rawSecondary = Number(item.secondary_volume);
  const secondaryVolume = Number.isFinite(rawSecondary) ? rawSecondary : 0;
  const samplePosts = Array.isArray(item.sample_posts) ? item.sample_posts : [];
  const engagementSums: number[] = [];
  for (const post of samplePosts) {
    const likes =
      typeof post?.like_count === "number" && Number.isFinite(post.like_count)
        ? post.like_count
        : 0;
    const comments =
      typeof post?.comment_count === "number" &&
      Number.isFinite(post.comment_count)
        ? post.comment_count
        : 0;
    const sum = likes + comments;
    if (sum > 0) engagementSums.push(sum);
  }
  const sampleAvgEngagement =
    engagementSums.length > 0
      ? Math.round(
          engagementSums.reduce((acc, value) => acc + value, 0) /
            engagementSums.length,
        )
      : 0;
  const eng =
    sampleAvgEngagement > 0
      ? sampleAvgEngagement
      : secondaryVolume > 0
        ? secondaryVolume
        : 0;

  const caliber = resolveStatCaliber(item);
  const shortUnit =
    caliber === "帖子量"
      ? "帖"
      : caliber === "浏览量"
        ? "次播放"
        : caliber === "视频量"
          ? "条视频"
          : "";
  const isLive = isLiveOriginItem(item);
  const explicitState = (item.live_verification_state ?? "").trim();
  const rawSourceVideoCount = Number(item.source_video_count ?? 0);
  const sourceVideoCount =
    Number.isFinite(rawSourceVideoCount) && rawSourceVideoCount > 0
      ? Math.floor(rawSourceVideoCount)
      : 0;
  const rawSamplePostCount = Number(item.raw_metrics?.sample_post_count ?? 0);
  const samplePostCount =
    Number.isFinite(rawSamplePostCount) && rawSamplePostCount > 0
      ? Math.floor(rawSamplePostCount)
      : 0;
  const cooccurrenceCount =
    sourceVideoCount > 0
      ? sourceVideoCount
      : samplePostCount > 0
        ? samplePostCount
        : samplePosts.length;

  if (isLive && primaryVolume > 0) {
    const primaryText =
      caliber === "不可获取"
        ? "不可获取"
        : `${formatPrimaryVolume(item)}${shortUnit ? ` ${shortUnit}` : ""}`;
    let secondaryText = "官方话题总量";
    if (caliber === "帖子量" && eng > 0) {
      secondaryText = `均互动 ${formatCount(eng) ?? eng}`;
    } else if (caliber === "浏览量" && secondaryVolume > 0) {
      secondaryText = `视频 ${formatCount(secondaryVolume) ?? secondaryVolume} 条`;
    } else if (caliber === "浏览量" && sampleAvgEngagement > 0) {
      secondaryText = `均互动 ${formatCount(sampleAvgEngagement) ?? sampleAvgEngagement}`;
    } else if (caliber === "视频量" && secondaryVolume > 0) {
      secondaryText = `播放 ${formatCount(secondaryVolume) ?? secondaryVolume}`;
    } else if (sampleAvgEngagement > 0) {
      secondaryText = `均互动 ${formatCount(sampleAvgEngagement) ?? sampleAvgEngagement}`;
    }
    return {
      state: "live_with_volume",
      dotVar: "var(--dot-healthy)",
      badgeLabel: "实时验量",
      primaryText,
      secondaryText,
    };
  }

  const hasSampleEvidence =
    explicitState === "live_sample_only" ||
    sourceVideoCount > 0 ||
    samplePosts.length > 0 ||
    (isLive && secondaryVolume > 0);
  if (
    primaryVolume <= 0 &&
    (isLive
      ? hasSampleEvidence
      : explicitState === "live_sample_only" ||
        sourceVideoCount > 0 ||
        samplePosts.length > 0)
  ) {
    const primaryText =
      cooccurrenceCount > 0
        ? `共现 ${formatCount(cooccurrenceCount) ?? cooccurrenceCount} 帖`
        : eng > 0
          ? `均互动 ${formatCount(eng) ?? eng}`
          : "样本已采集";
    const secondaryText =
      cooccurrenceCount > 0 && eng > 0
        ? `均互动 ${formatCount(eng) ?? eng} · 平台未公开总帖数`
        : "平台未公开总帖数";
    return {
      state: "live_sample_only",
      dotVar: "var(--dot-info)",
      badgeLabel: "样本窗口",
      primaryText,
      secondaryText,
    };
  }

  const isManual =
    normalizePlatformValue(item.platform) === "facebook" ||
    item.manual_maintenance === true ||
    (item.data_origin ?? "").trim() === "manual_import";
  const badgeLabel = isManual ? "手工维护" : "待首次核查";
  const formattedPrimary = formatPrimaryVolume(item);
  const primaryText =
    caliber === "不可获取"
      ? "不可获取"
      : primaryVolume > 0 && formattedPrimary !== "未测"
        ? `${formattedPrimary}${shortUnit ? ` ${shortUnit}` : ""}`
        : badgeLabel;
  const secondaryText =
    caliber === "不可获取"
      ? "平台未开放"
      : caliber === "帖子量" && secondaryVolume > 0
        ? `均互动 ${formatCount(secondaryVolume) ?? secondaryVolume}`
        : badgeLabel;

  return {
    state: "pending_live",
    dotVar: "var(--dot-neutral)",
    badgeLabel,
    primaryText,
    secondaryText,
  };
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
 * 一键复制当前筛选渠道 Hashtag：
 * - 过滤「不建议使用」；
 * - 按 使用优先级(P0 到 P3) -> 相关性(高到低) -> 热度(高到低) 排序；
 * - 保留原文重音字符，按小写归一化后去重，输出空格分隔的原生 #Hashtag 串。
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
    const rawKey = formatHashtag(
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
  candidateCount?: number | null;
}>;

export const LIVE_CROSS_PERIOD_METRIC_LABEL = "跨周期话题量增速";

function isLiveDataOrigin(item: TopicRadarItem): boolean {
  return (item.data_origin ?? "").trim().startsWith("live_");
}

export function buildTopicRadarMetricTiles(
  input: TopicRadarMetricInput,
): MetricTileProps[] {
  const {
    workspaceItems,
    totalItems,
    analytics,
    networkMode = "offline",
    candidateCount = null,
  } = input;
  const total =
    analytics?.topic_counts?.active_total ??
    analytics?.total ??
    totalItems ??
    workspaceItems.length;
  const samplingLayer = networkMode === "live" ? "live" : "offline_fixture";
  const liveCount =
    analytics?.topic_counts?.live_with_volume_count ??
    workspaceItems.filter(isLiveDataOrigin).length;

  const priorityTotals = analytics?.tag_type_priority_matrix.column_totals;
  const p0p1Count = priorityTotals
    ? (priorityTotals["P0必须使用"] ?? 0) +
      (priorityTotals["P1重点推荐"] ?? 0)
    : workspaceItems.filter((item) =>
        isCoreUsablePriority(resolveUsagePriority(item)),
      ).length;

  const matrix = analytics?.country_category_matrix;
  const coreNoGapCells = matrix?.core_no_gap_cells ?? null;
  const coreTotalCells = matrix?.core_total_cells ?? null;
  const hasCoreMatrix =
    typeof coreNoGapCells === "number" &&
    typeof coreTotalCells === "number" &&
    coreTotalCells > 0;
  const candidateTotal =
    typeof candidateCount === "number" && Number.isFinite(candidateCount)
      ? candidateCount
      : null;

  return [
    {
      label: "P0/P1 核心可用词",
      numerator: p0p1Count,
      denominator: total,
      status: total > 0 ? "evaluated" : "empty",
      samplingLayer,
      hint: "高优可直接选用词条",
      explanation:
        "使用优先级为 P0 必须使用与 P1 重点推荐的词条数，占全部词库词条的比例。",
    },
    {
      label: "实时数据已更新",
      numerator: liveCount,
      denominator: total,
      status: liveCount > 0 ? "live" : "empty",
      samplingLayer: liveCount > 0 ? "live" : undefined,
      hint: "已刷新实时采集数据",
      explanation:
        "已完成实时采集并写入最新话题量的词条数，占全部词库词条的比例。",
    },
    {
      label: "6 国×品类已覆盖网格",
      numerator: coreNoGapCells,
      denominator: coreTotalCells,
      status: hasCoreMatrix ? "evaluated" : "empty",
      samplingLayer,
      hint: "核心网格已备词",
      explanation:
        "欧洲 6 国乘 8 大母婴核心品类共 48 格，每格至少有 1 条词计为已覆盖。",
    },
    {
      label: "待筛选新候选词",
      value: candidateTotal,
      unit: "条",
      status: candidateTotal !== null ? "evaluated" : "empty",
      samplingLayer: "derived",
      hint: "进入候选筛选池处理",
      explanation:
        "由产品档案挖掘或批量提交后进入待筛选池、尚未归类的候选词条数。",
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
  const { profiles, themesCount = null } = input;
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
  const profileStatus: MetricTileProps["status"] =
    profileCount > 0 ? "evaluated" : "empty";

  return [
    {
      label: "工作区产品档案数",
      value: profileCount,
      unit: "个",
      status: profileStatus,
      samplingLayer: "derived",
      hint: "已保存产品档案总数",
      explanation: "当前工作区已保存的产品档案数量。",
    },
    {
      label: "覆盖目标国家数",
      numerator: countries.size,
      denominator: 7,
      status: countries.size > 0 ? "evaluated" : "empty",
      samplingLayer: "derived",
      hint: "欧洲 6 国加全球市场",
      explanation:
        "已建立产品档案的目标市场数量，覆盖欧洲 6 国与全球市场共 7 个市场。",
    },
    {
      label: "原生语种词素条目数",
      value: termCount,
      unit: "条",
      status: profileStatus,
      samplingLayer: "derived",
      hint: "五类原生词素合计",
      explanation:
        "按目标人群、痛点需求、使用场景、功能卖点、产品属性五类合计的原生语种词素数量，不做跨语种合并。",
    },
    {
      label: "当前档案可探索主题数",
      value: themesCount,
      unit: "条",
      status:
        typeof themesCount === "number" && Number.isFinite(themesCount)
          ? "evaluated"
          : "empty",
      samplingLayer: "derived",
      hint: "选中档案可挖掘主题",
      explanation: "由产品特点与原生词素组合生成的可探索主题数量。",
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
  const { items } = input;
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
    total > 0 ? "evaluated" : "empty";

  return [
    {
      label: "重点监测话题数",
      numerator: monitoredCount,
      denominator: total,
      status: baseStatus,
      samplingLayer: "derived",
      hint: "重点监测占全部词条",
      explanation: "状态为重点监测的词条数，占工作区全部词条的比例。",
    },
    {
      label: "已启用自动更新条目数",
      numerator: autoActive,
      denominator: autoEligible.length,
      status: baseStatus,
      samplingLayer: "derived",
      hint: "不含 Facebook 自动池",
      explanation:
        "已开启每日定时更新的词条数，占可自动更新词条（不含 Facebook）的比例。",
    },
    {
      label: "已超新鲜度窗口条目数",
      value: staleCount,
      unit: "条",
      status: baseStatus,
      samplingLayer: "derived",
      hint: "超过 24 小时未刷新",
      explanation: "超过 24 小时未刷新或尚未采集的监测词条数。",
    },
    {
      label: "P0/P1 核心可用词池",
      numerator: p0p1Count,
      denominator: total,
      status: baseStatus,
      samplingLayer: "derived",
      hint: "高优可直接选用词条",
      explanation:
        "使用优先级为 P0 必须使用与 P1 重点推荐的词条数，占词池的比例。",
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
  preset: string;
} {
  const params = new URLSearchParams(search);
  const filters: Record<string, string | number | boolean> = {};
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
  const validDataOrigins = new Set([...Object.keys(DATA_ORIGIN_LABELS), "live"]);
  const validFreshness = new Set(
    FRESHNESS_FILTER_OPTIONS.map((item) => item.value),
  );
  const validSorts = new Set([
    ...SORT_OPTIONS.map((item) => item.value),
    "trend_desc",
    "trend_asc",
    "trend",
  ]);
  const validSortBys = new Set([
    "default",
    "trend",
    "priority",
    "primary_volume",
    "updated_at",
    "heat",
  ]);
  const validSortDirs = new Set(["asc", "desc"]);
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
    product_line: (value) => normalizeProductLine(value).length > 0,
    discovery_track: (value) => VALID_DISCOVERY_TRACK_SET.has(value.toLowerCase()),
    sort: (value) => validSorts.has(value),
    sort_by: (value) => validSortBys.has(value),
    sort_dir: (value) => validSortDirs.has(value),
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
    "product_line",
    "scene_tag",
    "discovery_track",
    "reference_market",
    "source_search_keyword",
    "sort",
    "sort_by",
    "sort_dir",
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
      if (key === "product_line") {
        filters[key] = formatProductLineLabel(trimmed);
        continue;
      }
      if (key === "discovery_track") {
        filters[key] = trimmed.toLowerCase();
        continue;
      }
      filters[key] = trimmed;
    }
  }
  const rawVariantFlag = params.get("needs_market_variant")?.trim().toLowerCase();
  if (rawVariantFlag === "true") {
    filters.needs_market_variant = true;
  } else if (rawVariantFlag === "false") {
    filters.needs_market_variant = false;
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
    } else {
      const subCategory = params.get("sub_category")?.trim();
      if (subCategory && subCategory.length <= 64) {
        filters.applicable_category = subCategory;
      }
    }
  }
  const tab =
    normalizeTopicRadarTab(params.get("view")) ??
    normalizeTopicRadarTab(params.get("tab"));
  const preset = normalizePresetKey(params.get("preset"));
  return { filters: filters as TopicRadarItemFilters, tab, preset };
}

export function extractSeoImportActionFromSearch(search: string): {
  open: boolean;
  countryCode?: string;
  productLine?: string;
} {
  const params = new URLSearchParams(
    search.startsWith("?") ? search.slice(1) : search,
  );
  const action = (params.get("action") ?? "").trim().toLowerCase();
  if (action !== "seo-import") {
    return { open: false };
  }
  const validCountries = new Set(Object.keys(COUNTRY_LABELS));
  const rawCountry =
    params.get("country_code")?.trim() || params.get("country")?.trim() || "";
  const countryCode = validCountries.has(rawCountry) ? rawCountry : undefined;
  const rawLine = params.get("product_line")?.trim() || "";
  const productLine =
    rawLine && normalizeProductLine(rawLine).length > 0
      ? formatProductLineLabel(rawLine)
      : undefined;
  return { open: true, countryCode, productLine };
}

export function stripActionFromSearch(search: string): string {
  const params = new URLSearchParams(
    search.startsWith("?") ? search.slice(1) : search,
  );
  params.delete("action");
  const next = params.toString();
  return next.length > 0 ? `?${next}` : "";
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

// New V3 Helpers
// 5 product lines -> 15 canonical categories, aligned with backend topic_radar_constants.py
export const PRODUCT_LINES_MAP: Readonly<Record<string, string[]>> = {
  "吸奶器": ["吸奶器", "乳房按摩仪"],
  "喂养": ["奶瓶清洗机", "奶瓶消毒机", "暖奶器"],
  "婴幼儿": ["婴儿监视器", "白噪音机", "吸鼻器"],
  "服纺": ["哺乳内衣", "吸奶器内衣", "托腹带", "瑜伽球"],
  "家纺与出行": ["婴儿背带", "孕妇枕", "婴儿推车"],
};

export const PRODUCT_LINES: readonly string[] = Object.keys(PRODUCT_LINES_MAP);

export const PRODUCT_LINE_PRIORITY_MAP: Readonly<Record<string, string>> = {
  "吸奶器": "P0必须使用",
  "喂养": "P0必须使用",
  "婴幼儿": "P0必须使用",
  "服纺": "P1重点推荐",
  "家纺与出行": "P1重点推荐",
};

export const PRODUCT_LINE_KEYS_SUFFIXED: readonly string[] = [
  "吸奶器(P0)",
  "喂养(P0)",
  "婴幼儿(P0)",
  "服纺(P1)",
  "家纺与出行(P1)",
];

export function normalizeProductLine(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  if (trimmed in PRODUCT_LINES_MAP) return trimmed;
  // Backend writes suffixed values like 吸奶器(P0); strip the suffix for grouping.
  const base = trimmed.replace(/\((?:P0|P1|P2|P3)\)$/, "").trim();
  if (base in PRODUCT_LINES_MAP) return base;
  return "";
}

export function productLinePriorityLabel(
  value: string | null | undefined,
): "P0" | "P1" | "" {
  const raw = (value ?? "").trim();
  if (!raw) return "";
  if (raw.includes("(P0)")) return "P0";
  if (raw.includes("(P1)")) return "P1";
  const priority = PRODUCT_LINE_PRIORITY_MAP[normalizeProductLine(raw)] ?? "";
  if (priority.startsWith("P0")) return "P0";
  if (priority.startsWith("P1")) return "P1";
  return "";
}

export function formatProductLineLabel(
  value: string | null | undefined,
): string {
  const raw = (value ?? "").trim();
  if (!raw) return "未标注";
  const base = normalizeProductLine(raw);
  if (!base) return raw;
  if (/\(P[0-3]\)$/.test(raw)) return raw;
  const priority = productLinePriorityLabel(raw);
  return priority ? `${base}(${priority})` : base;
}

export function resolveItemProductLineLabel(item: TopicRadarItem): string {
  return formatProductLineLabel(item.product_line);
}

export function resolveItemEnglishRef(item: TopicRadarItem): string {
  return formatEnglishRef(item.english_ref);
}

export function normalizeSubCategory(
  productLine: string,
  value: string | null | undefined,
): string {
  const trimmed = value?.trim() ?? "";
  const subCategories = PRODUCT_LINES_MAP[productLine] ?? [];
  if (subCategories.includes(trimmed)) return trimmed;
  // Backend may write the canonical category without a product line context; find its line.
  for (const [line, categories] of Object.entries(PRODUCT_LINES_MAP)) {
    if (categories.includes(trimmed)) return trimmed;
  }
  return "";
}

export function resolveItemProductLine(item: TopicRadarItem): string {
  return normalizeProductLine((item as any).product_line);
}

export function resolveItemSubCategory(item: TopicRadarItem): string {
  const productLine = resolveItemProductLine(item);
  return normalizeSubCategory(productLine, (item as any).sub_scenario);
}

export const TOPIC_RADAR_PRESET_VIEWS = [
  "all", "must_use", "trending", "by_country", "by_category",
] as const;

export const COUNTRY_PRESET_VIEWS = [
  "UK", "FR", "DE", "IT", "ES", "PL", "Global",
] as const;

export const ALL_PRESET_VIEW_KEYS = [
  ...TOPIC_RADAR_PRESET_VIEWS,
  ...COUNTRY_PRESET_VIEWS,
] as const;

export function normalizePresetKey(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (ALL_PRESET_VIEW_KEYS.includes(trimmed as any)) return trimmed;
  return "all";
}

export function applyPresetViewFilter(
  items: readonly TopicRadarItem[],
  presetKey: string,
): TopicRadarItem[] {
  if (presetKey === "all") return [...items];
  if (presetKey === "must_use") {
    return items.filter(
      (i) => i.usage_priority === "P0必须使用" || i.usage_priority === "P1重点推荐",
    );
  }
  if (presetKey === "trending") {
    return [...items]
      .filter((i) => i.heat_trend === "快速上升" || i.heat_trend === "稳定上升")
      .sort((a, b) => Number(b.heat_score ?? 0) - Number(a.heat_score ?? 0));
  }
  if (COUNTRY_PRESET_VIEWS.includes(presetKey as any)) {
    return items.filter((i) => resolveCountry(i) === presetKey);
  }
  return [...items];
}

export function extractPresetFromSearch(search: string): string {
  const params = new URLSearchParams(search);
  return normalizePresetKey(params.get("preset"));
}

export function withPresetInSearch(search: string, presetKey: string): string {
  const params = new URLSearchParams(search);
  params.set("preset", presetKey);
  return '?' + params.toString();
}

export function groupItemsForPreset(
  items: readonly TopicRadarItem[],
  presetKey: string,
) {
  if (presetKey === "by_country") {
    return COUNTRY_PRESET_VIEWS.filter(c => c !== "Global").map(c => {
      const countryItems = items.filter(i => resolveCountry(i) === c);
      const p0p1 = countryItems.filter(i => i.usage_priority === "P0必须使用" || i.usage_priority === "P1重点推荐");
      return {
        key: c,
        title: c,
        items: countryItems,
        totalCount: countryItems.length,
        mustUseCount: p0p1.length,
        mustUseHashtags: p0p1.map(i => i.hashtag_display ?? i.keyword).map(h => h.startsWith("#") ? h : "#" + h)
      };
    });
  }
  if (presetKey === "by_category") {
    const groups: {
      key: string;
      title: string;
      productLine: string;
      productLinePriority: string;
      subCategory: string;
      items: TopicRadarItem[];
      totalCount: number;
      mustUseCount: number;
      mustUseHashtags: string[];
    }[] = [];
    for (const pl of PRODUCT_LINES) {
      for (const sc of PRODUCT_LINES_MAP[pl]!) {
        const catItems = items.filter(
          (i) =>
            resolveItemProductLine(i) === pl &&
            resolveItemSubCategory(i) === sc,
        );
        const p0p1 = catItems.filter(
          (i) => i.usage_priority === "P0必须使用" || i.usage_priority === "P1重点推荐",
        );
        groups.push({
          key: `${pl}-${sc}`,
          title: `${pl} · ${sc}`,
          productLine: pl,
          productLinePriority: PRODUCT_LINE_PRIORITY_MAP[pl] ?? "P3观察研究",
          subCategory: sc,
          items: catItems,
          totalCount: catItems.length,
          mustUseCount: p0p1.length,
          mustUseHashtags: p0p1
            .map((i) => i.hashtag_display ?? i.keyword)
            .map((h) => (h.startsWith("#") ? h : "#" + h)),
        });
      }
    }
    // Items without a canonical product line land in one trailing 未标注品线 group.
    const unassigned = items.filter((i) => resolveItemProductLine(i) === "");
    if (unassigned.length > 0) {
      const p0p1 = unassigned.filter(
        (i) => i.usage_priority === "P0必须使用" || i.usage_priority === "P1重点推荐",
      );
      groups.push({
        key: "未标注品线",
        title: "未标注品线",
        productLine: "",
        productLinePriority: "P3观察研究",
        subCategory: "",
        items: unassigned,
        totalCount: unassigned.length,
        mustUseCount: p0p1.length,
        mustUseHashtags: p0p1
          .map((i) => i.hashtag_display ?? i.keyword)
          .map((h) => (h.startsWith("#") ? h : "#" + h)),
      });
    }
    return groups;
  }
  return [];
}

export function buildHashtagGuideClipboardText(
  items: readonly TopicRadarItem[],
): string {
  const p0 = items.filter((i) => i.usage_priority === "P0必须使用");
  const p1 = items.filter((i) => i.usage_priority === "P1重点推荐");
  const p2 = items.filter(
    (i) => i.usage_priority === "P2灵活选用" || i.usage_priority === "P3观察研究",
  );

  let text = "";
  if (p0.length > 0) {
    text += "【P0 必带核心标签】\n";
    p0.forEach((i) => {
      text += (i.hashtag_display ?? i.keyword) + " " + (i.meaning_zh ?? "未标注") + " (" + ((i as any).english_ref ?? (i as any).seo_seed_keyword ?? "未标注") + ")\n";
    });
    text += "\n";
  }
  if (p1.length > 0) {
    text += "【P1 重点推荐标签】\n";
    p1.forEach((i) => {
      text += (i.hashtag_display ?? i.keyword) + " " + (i.meaning_zh ?? "未标注") + " (" + ((i as any).english_ref ?? (i as any).seo_seed_keyword ?? "未标注") + ")\n";
    });
    text += "\n";
  }
  if (p2.length > 0) {
    text += "【P2 场景与功能补充】\n";
    p2.forEach((i) => {
      text += (i.hashtag_display ?? i.keyword) + " " + (i.meaning_zh ?? "未标注") + " (" + ((i as any).english_ref ?? (i as any).seo_seed_keyword ?? "未标注") + ")\n";
    });
  }
  return text.trim();
}

export function resolveYouTubeDualMetrics(item: TopicRadarItem): {
  videoCount: number | null;
  viewCount: number | null;
} {
  const raw = item.raw_metrics as any;
  return {
    videoCount: typeof raw?.video_count === "number" ? raw.video_count : null,
    viewCount: typeof raw?.view_count === "number" ? raw.view_count : null,
  };
}

export function formatYouTubeDualMetrics(item: TopicRadarItem): string {
  const { videoCount, viewCount } = resolveYouTubeDualMetrics(item);
  return "视频量 " + (videoCount ?? 0) + " 条 · 播放量参考 " + (viewCount ?? 0) + " 次";
}

export function formatProductLine(val: string | null): string { return val ?? "未标注"; }
export function formatSubScenario(val: string | null): string { return val ?? "未标注"; }
export function formatSeoSeedKeyword(val: string | null): string { return val ?? "未标注"; }
