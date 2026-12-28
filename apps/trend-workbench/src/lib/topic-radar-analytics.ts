import type {
  AnalyticsSummary,
  ChannelCoverage,
  ChannelCoverageItem,
  McTriageAction,
  PlatformCaliberGroup,
  PlatformCaliberPlatformSummary,
  PlatformCaliberSpec,
  TopicRadarMeta,
} from "./api/topic-radar";
import {
  PLATFORM_SHORT_CODES,
  PRODUCT_LINES,
  PRODUCT_LINES_MAP,
  STAT_CALIBERS,
  TAG_TYPES,
  formatCount,
  formatProductLineLabel,
  normalizePlatformValue,
  normalizeProductLine,
} from "./topic-radar.ts";

export type MatrixCellBadge = Readonly<{
  label: string;
  variant: "success" | "warning" | "danger" | "neutral" | "info";
}>;

export type MatrixCellTone = "success" | "warning" | "danger" | "neutral";

export function getMatrixCellTone(status: string): MatrixCellTone {
  if (status === "covered") return "success";
  if (status === "thin") return "warning";
  if (status === "gap") return "danger";
  return "neutral";
}

export function getMatrixCellBadge(status: string): MatrixCellBadge {
  if (status === "covered") {
    return { label: "已覆盖", variant: "success" };
  }
  if (status === "thin") {
    return { label: "样本不足", variant: "warning" };
  }
  if (status === "gap") {
    return { label: "缺词 · 去补充", variant: "danger" };
  }
  return { label: "未测", variant: "neutral" };
}

export type ChannelMatrixRow = Readonly<{
  tagType: string;
  countsByChannel: Record<string, number>;
  total: number;
}>;

export type ChannelMatrix = Readonly<{
  channels: ChannelCoverageItem[];
  tagTypes: string[];
  rows: ChannelMatrixRow[];
  totalsByChannel: Record<string, number>;
  p0p1ByChannel: Record<string, number>;
}>;

export function buildChannelMatrix(
  coverage: ChannelCoverage | null | undefined,
): ChannelMatrix {
  const channels = coverage?.channels ?? [];
  const tagTypes: string[] = [...TAG_TYPES];
  for (const channel of channels) {
    for (const tag of Object.keys(channel.by_tag_type ?? {})) {
      if (!tagTypes.includes(tag)) tagTypes.push(tag);
    }
  }
  const rows: ChannelMatrixRow[] = tagTypes.map((tagType) => {
    const countsByChannel: Record<string, number> = {};
    let total = 0;
    for (const channel of channels) {
      const count = Number(channel.by_tag_type?.[tagType] ?? 0);
      countsByChannel[channel.channel] = count;
      total += count;
    }
    return { tagType, countsByChannel, total };
  });
  const totalsByChannel: Record<string, number> = {};
  const p0p1ByChannel: Record<string, number> = {};
  for (const channel of channels) {
    totalsByChannel[channel.channel] = channel.total_count;
    p0p1ByChannel[channel.channel] = channel.p0_p1_count;
  }
  return { channels, tagTypes, rows, totalsByChannel, p0p1ByChannel };
}

export type ChannelDiagnosis = Readonly<{
  label: string;
  variant: "success" | "warning" | "neutral";
  detail: string;
}>;

export function diagnoseChannel(channel: ChannelCoverageItem): ChannelDiagnosis {
  if (channel.sample_insufficient) {
    return {
      label: "样本不足",
      variant: "neutral",
      detail: "当前词条较少，仅作结构参考",
    };
  }
  if (channel.has_tag_type_imbalance) {
    const missing = channel.missing_core_tag_types.join("、");
    return {
      label: "存在词型偏科",
      variant: "warning",
      detail:
        missing.length > 0
          ? `缺少常用词型：${missing}`
          : "常用词型储备不均衡",
    };
  }
  return {
    label: "核心词型均衡",
    variant: "success",
    detail: "常用词型均有储备",
  };
}

export function formatCaliberMetric(
  value: number | null | undefined,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "未测";
  }
  return formatCount(value) ?? "未测";
}

export function formatRisingRatio(group: PlatformCaliberGroup): string {
  if (
    group.rising_trend_ratio === null ||
    group.rising_trend_ratio === undefined
  ) {
    return "样本不足";
  }
  return `${(group.rising_trend_ratio * 100).toFixed(1)}%`;
}

export function describeCaliberGroup(group: PlatformCaliberGroup): string {
  if (group.stat_caliber === "不可获取") return "不可获取";
  if (group.platform_code === "FB") {
    return `手工维护 ${group.manual_count} 条`;
  }
  if (group.unevaluated_count > 0 && group.measured_count === 0) {
    return "待首次刷新";
  }
  if (group.unevaluated_count > 0) {
    return `含 ${group.unevaluated_count} 条待首次刷新`;
  }
  return "自动采集";
}

export type PlatformSpecRow = Readonly<{
  platformCode: string;
  platform: string;
  displayName: string;
  primaryCaliber: string;
  secondaryCaliber: string;
  primaryField: string;
  secondaryField: string;
  collectionMode: string;
  boundaryNote: string;
}>;

const FALLBACK_SPECS: PlatformCaliberSpec[] = [
  {
    short_code: "IG",
    display_name: "Instagram",
    primary_caliber: "帖子量",
    secondary_caliber: "平均互动量",
    primary_field: "post_count",
    secondary_field: "avg_engagement",
    collection_mode: "auto_offline",
    boundary_note: "Instagram 自动采集以关联帖子量为主，平均互动量为辅",
  },
  {
    short_code: "TT",
    display_name: "TikTok",
    primary_caliber: "浏览量",
    secondary_caliber: "视频量",
    primary_field: "view_count",
    secondary_field: "publish_count",
    collection_mode: "auto_offline",
    boundary_note: "TikTok 自动采集以话题累计播放量为主，发布视频量为辅",
  },
  {
    short_code: "YT",
    display_name: "YouTube",
    primary_caliber: "视频量",
    secondary_caliber: "浏览量",
    primary_field: "video_count",
    secondary_field: "view_count",
    collection_mode: "auto_offline",
    boundary_note: "YouTube 自动采集以关联视频发布总量（视频量）为主，样本累计播放量作参考",
  },
  {
    short_code: "FB",
    display_name: "Facebook",
    primary_caliber: "其他",
    secondary_caliber: "不可获取",
    primary_field: "manual_primary",
    secondary_field: "manual_secondary",
    collection_mode: "manual_only",
    boundary_note: "Facebook 仅支持手工录入或导入维护",
  },
];

const PLATFORM_ORDER: Record<string, number> = {
  IG: 0,
  TT: 1,
  YT: 2,
  FB: 3,
};

export function buildPlatformSpecRows(
  meta: TopicRadarMeta | undefined,
): PlatformSpecRow[] {
  const specs = meta?.platform_caliber_specs;
  let entries: PlatformCaliberSpec[];
  if (specs && Object.keys(specs).length > 0) {
    entries = Object.values(specs);
  } else {
    entries = FALLBACK_SPECS;
  }
  return entries
    .map((spec) => ({
      platformCode:
        spec.short_code ||
        PLATFORM_SHORT_CODES[spec.display_name.toLowerCase()] ||
        "未测",
      platform: spec.display_name.toLowerCase(),
      displayName: spec.display_name,
      primaryCaliber: spec.primary_caliber,
      secondaryCaliber: spec.secondary_caliber,
      primaryField: spec.primary_field,
      secondaryField: spec.secondary_field,
      collectionMode: spec.collection_mode,
      boundaryNote: spec.boundary_note,
    }))
    .sort(
      (left, right) =>
        (PLATFORM_ORDER[left.platformCode] ?? 99) -
        (PLATFORM_ORDER[right.platformCode] ?? 99),
    );
}

export function caliberOrder(caliber: string): number {
  const index = (STAT_CALIBERS as readonly string[]).indexOf(caliber);
  return index >= 0 ? index : 99;
}

export function sortCaliberGroups(
  groups: readonly PlatformCaliberGroup[],
): PlatformCaliberGroup[] {
  return [...groups].sort((left, right) => {
    const platformDiff =
      (PLATFORM_ORDER[left.platform_code] ?? 99) -
      (PLATFORM_ORDER[right.platform_code] ?? 99);
    if (platformDiff !== 0) return platformDiff;
    return caliberOrder(left.stat_caliber) - caliberOrder(right.stat_caliber);
  });
}

export function summarizeAnalyticsBoundary(
  summary: AnalyticsSummary | null | undefined,
): string {
  if (!summary) return "尚待读取分析数据";
  const total =
    formatCount(summary.topic_counts?.active_total ?? summary.total) ?? "未测";
  const gapCount =
    summary.topic_counts?.gap_cell_count ??
    summary.product_line_country_matrix?.gap_cells ??
    0;
  const matrixRows = summary.product_line_country_matrix?.rows;
  const productLines = summary.product_line_country_matrix?.product_lines;
  const coveredCount =
    Array.isArray(matrixRows) &&
    matrixRows.length > 0 &&
    Array.isArray(productLines) &&
    productLines.length > 0
      ? Math.max(0, matrixRows.length * productLines.length - gapCount)
      : summary.country_category_matrix?.covered_cells;
  const covered = formatCount(coveredCount) ?? "未测";
  const gaps = formatCount(gapCount) ?? "0";
  return `全量词条 ${total} 条 · 已覆盖 ${covered} 格 · 缺词 ${gaps} 格`;
}

export function findCountryRow(
  summary: AnalyticsSummary | null | undefined,
  countryCode: string,
) {
  return summary?.country_category_matrix.rows.find(
    (row) => row.country_code === countryCode,
  );
}

export function platformCodeFor(platform: string): string {
  const canonical = normalizePlatformValue(platform);
  return PLATFORM_SHORT_CODES[canonical] ?? platform.toUpperCase();
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizePriorityText(priority: unknown, value: string): string {
  const raw = cleanText(priority);
  if (raw.includes("P0")) return "P0";
  if (raw.includes("P1")) return "P1";
  const formatted = formatProductLineLabel(value);
  if (formatted.includes("(P0)")) return "P0";
  if (formatted.includes("(P1)")) return "P1";
  return raw;
}

export type ProductLineMatrixLineView = Readonly<{
  value: string;
  base: string;
  label: string;
  priority: string;
  subCategories: readonly string[];
}>;

export type ProductLineMatrixCellView = Readonly<{
  productLine: string;
  productLineBase: string;
  hasCell: boolean;
  retainedCount: number | null;
  monitoredCount: number | null;
  pendingCount: number | null;
  status: string;
  isGap: boolean;
}>;

export type ProductLineMatrixRowView = Readonly<{
  countryCode: string;
  cells: readonly ProductLineMatrixCellView[];
}>;

export type ProductLineMatrixView = Readonly<{
  productLines: readonly ProductLineMatrixLineView[];
  countries: readonly string[];
  rows: readonly ProductLineMatrixRowView[];
}>;

export function normalizeProductLineCountryMatrix(
  summary: AnalyticsSummary | null | undefined,
): ProductLineMatrixView | null {
  return buildProductLineMatrixView(summary);
}

export function buildProductLineMatrixView(
  summary: AnalyticsSummary | null | undefined,
): ProductLineMatrixView | null {
  const rawMatrix = summary?.product_line_country_matrix;
  if (
    !rawMatrix ||
    !Array.isArray(rawMatrix.product_lines) ||
    rawMatrix.product_lines.length === 0 ||
    !Array.isArray(rawMatrix.rows) ||
    rawMatrix.rows.length === 0
  ) {
    return null;
  }

  const productLines: ProductLineMatrixLineView[] = [];
  for (const line of rawMatrix.product_lines) {
    const value = cleanText(line.value);
    if (!value) continue;
    const base = normalizeProductLine(value) || value;
    const rawSubs = Array.isArray(line.sub_categories)
      ? line.sub_categories.map((entry) => cleanText(entry)).filter(Boolean)
      : [];
    const fallbackSubs = PRODUCT_LINES_MAP[base] ?? [];
    productLines.push({
      value,
      base,
      label: formatProductLineLabel(value),
      priority: normalizePriorityText(line.priority, value),
      subCategories: rawSubs.length > 0 ? rawSubs : fallbackSubs,
    });
  }

  if (productLines.length === 0) return null;

  const rawCountries = Array.isArray(rawMatrix.countries)
    ? rawMatrix.countries.map((code) => cleanText(code)).filter(Boolean)
    : [];
  const countries =
    rawCountries.length > 0
      ? rawCountries
      : rawMatrix.rows
          .map((row) => cleanText(row.country_code))
          .filter(Boolean)
          .filter((code, index, all) => all.indexOf(code) === index);

  const rows: ProductLineMatrixRowView[] = rawMatrix.rows
    .filter((row) => cleanText(row.country_code).length > 0)
    .map((row) => {
      const rawCells = Array.isArray(row.cells) ? row.cells : [];
      const cells: ProductLineMatrixCellView[] = productLines.map((line) => {
        const matched = rawCells.find((cell) => {
          const cellValue = cleanText(cell.product_line);
          if (!cellValue) return false;
          return (
            cellValue === line.value ||
            normalizeProductLine(cellValue) === line.base
          );
        });
        if (!matched) {
          return {
            productLine: line.value,
            productLineBase: line.base,
            hasCell: false,
            retainedCount: null,
            monitoredCount: null,
            pendingCount: null,
            status: "",
            isGap: false,
          };
        }
        const retainedCount = finiteOrNull(matched.retained_count);
        const monitoredCount = finiteOrNull(matched.monitored_count);
        const pendingCount = finiteOrNull(matched.pending_count);
        const rawStatus = cleanText(matched.status);
        const isGap =
          rawStatus === "gap" ||
          retainedCount === 0 ||
          (retainedCount === null &&
            pendingCount !== null &&
            pendingCount === 0);
        const status = retainedCount === 0 ? "gap" : rawStatus;
        return {
          productLine: cleanText(matched.product_line) || line.value,
          productLineBase: line.base,
          hasCell: true,
          retainedCount,
          monitoredCount,
          pendingCount,
          status,
          isGap,
        };
      });
      return {
        countryCode: cleanText(row.country_code),
        cells,
      };
    });

  return { productLines, countries, rows };
}

export type McTriageProgressRow = Readonly<{
  productLine: string;
  productLineBase: string;
  label: string;
  priority: string;
  totalCount: number | null;
  retainedCount: number | null;
  monitoredCount: number | null;
  pendingCount: number | null;
  retainedRatio: number | null;
}>;

export type McTriageProgressView = Readonly<{
  rows: readonly McTriageProgressRow[];
  hasData: boolean;
}>;

export function buildMcTriageProgressView(
  summary: AnalyticsSummary | null | undefined,
): McTriageProgressView {
  const raw = summary?.mc_triage_progress;
  const lines = raw && Array.isArray(raw.lines) ? raw.lines : [];
  const hasData = Boolean(raw && Array.isArray(raw.lines) && raw.lines.length > 0);
  const rows: McTriageProgressRow[] = PRODUCT_LINES.map((base) => {
    const matched = lines.find((line) => {
      const lineValue = cleanText(line.product_line);
      return (
        lineValue === base ||
        normalizeProductLine(lineValue) === base
      );
    });
    if (!matched) {
      return {
        productLine: base,
        productLineBase: base,
        label: formatProductLineLabel(base),
        priority: normalizePriorityText("", base),
        totalCount: null,
        retainedCount: null,
        monitoredCount: null,
        pendingCount: null,
        retainedRatio: null,
      };
    }
    const totalCount = finiteOrNull(matched.total_count);
    const retainedCount = finiteOrNull(matched.retained_count);
    const monitoredCount = finiteOrNull(matched.monitored_count);
    const pendingCount = finiteOrNull(matched.pending_count);
    const retainedRatio =
      retainedCount !== null && totalCount !== null
        ? totalCount > 0
          ? retainedCount / totalCount
          : 0
        : null;
    const productLine = cleanText(matched.product_line) || base;
    return {
      productLine,
      productLineBase: base,
      label: formatProductLineLabel(productLine),
      priority: normalizePriorityText(matched.priority, base),
      totalCount,
      retainedCount,
      monitoredCount,
      pendingCount,
      retainedRatio,
    };
  });
  return { rows, hasData };
}

export type PlatformNativeSummaryRow = Readonly<{
  platformCode: string;
  platform: string;
  displayName: string;
  primaryCaliber: string;
  collectionMode: string;
  boundaryNote: string;
  count: number | null;
  measuredCount: number | null;
  median: number | null;
  risingTrendCount: number | null;
  p0p1Count: number | null;
  manualCount: number | null;
  sampleViewsMedian: number | null;
  hasData: boolean;
}>;

const PLATFORM_NATIVE_TITLES: Readonly<Record<string, string>> = {
  IG: "IG（帖子量）",
  TT: "TT（视频浏览量）",
  YT: "YT（视频量 + 播放量参考）",
  FB: "FB（存量手工维护）",
};

export function platformNativeTitle(platformCode: string): string {
  const code = platformCode.trim().toUpperCase();
  return PLATFORM_NATIVE_TITLES[code] ?? code;
}

function summaryPlatformCode(
  entry: PlatformCaliberPlatformSummary,
): string {
  const code = cleanText(entry.platform_code);
  if (code) return platformCodeFor(code);
  const platform = cleanText(entry.platform);
  return platform ? platformCodeFor(platform) : "未测";
}

export function buildPlatformNativeSummaryRows(
  summary: AnalyticsSummary | null | undefined,
  meta: TopicRadarMeta | undefined,
): PlatformNativeSummaryRow[] {
  const specs = buildPlatformSpecRows(meta);
  const rawPlatforms = summary?.platform_caliber_breakdown?.platforms;
  const backendPlatforms = Array.isArray(rawPlatforms) ? rawPlatforms : [];

  return specs.map((spec) => {
    const matched =
      backendPlatforms.find(
        (entry) => summaryPlatformCode(entry) === spec.platformCode,
      ) ?? null;
    if (!matched) {
      return {
        ...spec,
        count: null,
        measuredCount: null,
        median: null,
        risingTrendCount: null,
        p0p1Count: null,
        manualCount: null,
        sampleViewsMedian: null,
        hasData: false,
      };
    }
    return {
      platformCode: spec.platformCode,
      platform: cleanText(matched.platform) || spec.platform,
      displayName: cleanText(matched.display_name) || spec.displayName,
      primaryCaliber:
        cleanText(matched.primary_caliber) || spec.primaryCaliber,
      collectionMode:
        cleanText(matched.collection_mode) || spec.collectionMode,
      boundaryNote: cleanText(matched.boundary_note) || spec.boundaryNote,
      count: finiteOrNull(matched.count),
      measuredCount: finiteOrNull(matched.measured_count),
      median:
        finiteOrNull(matched.median) !== null
          ? Math.round(finiteOrNull(matched.median)!)
          : null,
      risingTrendCount: finiteOrNull(matched.rising_trend_count),
      p0p1Count: finiteOrNull(matched.p0_p1_count),
      manualCount: finiteOrNull(matched.manual_count),
      sampleViewsMedian:
        finiteOrNull(matched.sample_views_median) !== null
          ? Math.round(finiteOrNull(matched.sample_views_median)!)
          : null,
      hasData: true,
    };
  });
}

export function formatMcTriageFeedback(
  action: McTriageAction,
  updatedCount: number,
): string {
  const count =
    Number.isFinite(updatedCount) && updatedCount >= 0
      ? Math.floor(updatedCount)
      : 0;
  if (count === 0) {
    return "未更新任何词条，请核对当前筛选条件或词条状态。";
  }
  if (action === "retain_monitor") {
    return `已将 ${count} 条词条保留并开启重点监测`;
  }
  if (action === "retain_only") {
    return `已将 ${count} 条词条仅保留（不开启每日更新）`;
  }
  return `已将 ${count} 条词条剔除并归档`;
}
