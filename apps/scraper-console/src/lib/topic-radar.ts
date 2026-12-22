/**
 * 欧洲多语种话题雷达的纯逻辑工具。
 *
 * 不依赖 React，Node 测试可直接加载。
 * 所有规范化/筛选只做展示与查询拼装，不改写原生语种词条内容。
 */

export const LOCALE_OPTIONS = [
  { value: "DE-de", label: "德国 · 德语" },
  { value: "FR-fr", label: "法国 · 法语" },
  { value: "ES-es", label: "西班牙 · 西班牙语" },
  { value: "IT-it", label: "意大利 · 意大利语" },
  { value: "NL-nl", label: "荷兰 · 荷兰语" },
  { value: "UK-en", label: "英国 · 英语" },
] as const;

export const PLATFORM_OPTIONS = [
  { value: "instagram", label: "Instagram" },
  { value: "youtube", label: "YouTube" },
  { value: "tiktok", label: "TikTok" },
] as const;

export const CATEGORY_OPTIONS = [
  { value: "beauty", label: "美妆个护" },
  { value: "fashion", label: "服饰鞋包" },
  { value: "home", label: "家居生活" },
  { value: "electronics", label: "3C 电子" },
  { value: "health", label: "健康保健" },
  { value: "food", label: "食品饮料" },
] as const;

export const WORD_TYPE_OPTIONS = [
  { value: "product", label: "产品" },
  { value: "category", label: "品类" },
  { value: "audience", label: "人群" },
  { value: "pain_point", label: "用户痛点" },
  { value: "scenario", label: "使用场景" },
  { value: "selling_point", label: "功能卖点" },
] as const;

export const STATUS_OPTIONS = [
  { value: "candidate", label: "候选待筛" },
  { value: "monitored", label: "重点监测" },
  { value: "archived", label: "已忽略归档" },
] as const;

export const SORT_OPTIONS = [
  { value: "heat_desc", label: "热度从高到低" },
  { value: "heat_asc", label: "热度从低到高" },
  { value: "primary_desc", label: "主声量从高到低" },
  { value: "updated_desc", label: "最近更新" },
  { value: "last_collected_desc", label: "最近采集" },
] as const;

export type TopicItemFilters = {
  locale?: string;
  platform?: string;
  category_line?: string;
  word_type?: string;
  status?: string;
  q?: string;
  profile_id?: string;
  sort?: string;
  limit?: number;
  offset?: number;
};

export const EMPTY_TOPIC_FILTERS: TopicItemFilters = {
  sort: "heat_desc",
  limit: 50,
  offset: 0,
};

const OPTION_LABELS: Record<string, string> = Object.fromEntries(
  [
    ...LOCALE_OPTIONS,
    ...PLATFORM_OPTIONS,
    ...CATEGORY_OPTIONS,
    ...WORD_TYPE_OPTIONS,
    ...STATUS_OPTIONS,
  ].map(option => [option.value, option.label]),
);

export function optionLabel(value: string): string {
  return OPTION_LABELS[value] ?? value;
}

export function platformLabel(value: string): string {
  return PLATFORM_OPTIONS.find(option => option.value === value)?.label ?? value;
}

export function localeLabel(value: string): string {
  return LOCALE_OPTIONS.find(option => option.value === value)?.label ?? value;
}

export function categoryLabel(value: string): string {
  return CATEGORY_OPTIONS.find(option => option.value === value)?.label ?? value;
}

export function wordTypeLabel(value: string): string {
  return WORD_TYPE_OPTIONS.find(option => option.value === value)?.label ?? value;
}

export function statusLabel(value: string): string {
  return STATUS_OPTIONS.find(option => option.value === value)?.label ?? value;
}

/** 构建列表查询串。空字符串与 undefined 不写入。 */
export function buildTopicRadarQuery(
  filters: TopicItemFilters,
  options: { includePagination?: boolean } = {},
): string {
  const includePagination = options.includePagination ?? true;
  const params = new URLSearchParams();
  const stringFields: Array<
    "locale" | "platform" | "category_line" | "word_type" | "status" | "q" | "profile_id"
  > = [
    "locale",
    "platform",
    "category_line",
    "word_type",
    "status",
    "q",
    "profile_id",
  ];
  for (const key of stringFields) {
    const value = filters[key];
    if (typeof value === "string" && value.trim() !== "") {
      params.set(key, value.trim());
    }
  }
  if (filters.sort && filters.sort.trim() !== "") {
    params.set("sort", filters.sort);
  }
  if (includePagination) {
    if (typeof filters.limit === "number") params.set("limit", String(filters.limit));
    if (typeof filters.offset === "number") params.set("offset", String(filters.offset));
  }
  params.sort();
  return params.toString();
}

/**
 * 导出查询串。
 *
 * 导出严格继承当前筛选条件：未选择状态时不写入 status，
 * 后端返回与列表一致的「全部状态」结果，避免页面显示与下载内容不一致。
 */
export function buildTopicRadarExportQuery(
  filters: TopicItemFilters,
  format: "csv" | "json",
): string {
  const query = buildTopicRadarQuery(filters, { includePagination: false });
  const params = new URLSearchParams(query);
  params.set("format", format);
  params.sort();
  return params.toString();
}

export function buildTopicRadarExportPath(
  filters: TopicItemFilters,
  format: "csv" | "json",
): string {
  return `/api/topic-radar/items/export?${buildTopicRadarExportQuery(filters, format)}`;
}

export type ParsedKeywords = {
  keywords: string[];
  errors: string[];
};

/**
 * 解析业务人员批量录入的原生语言关键词。
 *
 * 支持换行、中英文逗号与分号分隔。仅做 Unicode NFC 规范化与去空白，
 * 不改写大小写、不去除变音字符、不做翻译。
 */
export function parseKeywordInput(input: string): ParsedKeywords {
  const keywords: string[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  const rawItems = input.split(/[\n,，;；]+/);
  for (const raw of rawItems) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized =
      typeof trimmed.normalize === "function" ? trimmed.normalize("NFC") : trimmed;
    if (normalized.replace(/^#+/, "").trim() === "") {
      errors.push(`无效关键词：${trimmed}`);
      continue;
    }
    const dedupeKey = normalized.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    keywords.push(normalized);
  }
  if (keywords.length === 0 && errors.length === 0) {
    errors.push("请至少输入一个关键词或 Hashtag");
  }
  return { keywords, errors };
}

/** 仅用于界面预览的去重键提示，与后端规范化规则一致。 */
export function normalizeKeywordPreview(value: string): string {
  const nfc =
    typeof value.normalize === "function" ? value.normalize("NFC") : value;
  return nfc.trim().replace(/^#+/, "").replace(/\s+/g, " ").trim().toLowerCase();
}

export function formatNumber(value: number): string {
  return value.toLocaleString("en-US");
}

export function formatHeatScore(value: number): string {
  return value.toFixed(2);
}

export function formatHeatDelta(value: number | null): string {
  if (value === null || value === undefined) return "—";
  if (value > 0) return `+${value.toFixed(2)}`;
  return value.toFixed(2);
}

export function formatDateTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("zh-CN", { hour12: false });
}

export function shortId(value: string | null): string {
  if (!value) return "—";
  return value.length > 8 ? `${value.slice(0, 8)}…` : value;
}

export function toggleSelectedId(
  selected: ReadonlySet<string>,
  id: string,
): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function selectAllIds(
  visibleIds: readonly string[],
  checked: boolean,
): Set<string> {
  return checked ? new Set(visibleIds) : new Set<string>();
}

export function buildProfileThemeSubmission(
  selectedThemeKeys: readonly string[],
  platforms: readonly string[],
  topN: number,
  autoUpdateEnabled: boolean,
): {
  platforms: string[];
  theme_keys: string[];
  top_n: number;
  auto_update_enabled: boolean;
} {
  return {
    platforms: [...platforms],
    theme_keys: [...selectedThemeKeys],
    top_n: topN,
    auto_update_enabled: autoUpdateEnabled,
  };
}
