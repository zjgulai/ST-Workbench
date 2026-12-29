import type {
  AnalyticsSummary,
  TopicRadarItem,
  TopicRadarItemList,
  TopicRadarMeta,
} from "@/lib/api/topic-radar";
import type { TrendWorkbenchOverviewResponse } from "@/lib/api/trend-workbench";
import type {
  DonutSegment,
  HeatmapCellDatum,
} from "@/components/powertools";
import {
  buildPlatformNativeSummaryRows,
  type PlatformNativeSummaryRow,
} from "@/lib/topic-radar-analytics";
import {
  formatHashtag,
  formatHeatTrendText,
  normalizePlatformValue,
  resolveCountry,
  resolveFreshnessStatus,
  resolveLiveVerificationState,
} from "@/lib/topic-radar";
import { formatMetricNumber } from "@/lib/metric-display";
import { sanitizeDisplayText } from "@/lib/text-sanitize";

export type HeatmapMode = "all" | "retained" | "heat" | "monitored";

export type OverviewProductLineConfig = Readonly<{
  value: string;
  base: string;
  priority: "P0" | "P1";
  colorVar: string;
  subCategories: readonly string[];
}>;

export type OverviewMarketConfig = Readonly<{
  code: string;
  label: string;
  shortLabel: string;
}>;

export const OVERVIEW_PRODUCT_LINES: readonly OverviewProductLineConfig[] = [
  {
    value: "吸奶器(P0)",
    base: "吸奶器",
    priority: "P0",
    colorVar: "var(--cat-1)",
    subCategories: ["吸奶器", "乳房按摩仪"],
  },
  {
    value: "喂养(P0)",
    base: "喂养",
    priority: "P0",
    colorVar: "var(--cat-2)",
    subCategories: ["奶瓶清洗机", "奶瓶消毒机", "暖奶器", "冻奶壶与储奶", "餐椅"],
  },
  {
    value: "婴幼儿(P0)",
    base: "婴幼儿",
    priority: "P0",
    colorVar: "var(--cat-3)",
    subCategories: ["婴儿监视器", "白噪音机", "吸鼻器", "体温贴与体温计"],
  },
  {
    value: "服纺(P1)",
    base: "服纺",
    priority: "P1",
    colorVar: "var(--cat-4)",
    subCategories: ["哺乳内衣", "吸奶器内衣", "托腹带", "瑜伽球", "家纺与孕产织物"],
  },
  {
    value: "家纺与出行(P1)",
    base: "家纺与出行",
    priority: "P1",
    colorVar: "var(--cat-5)",
    subCategories: ["婴儿背带", "孕妇枕", "婴儿推车", "尿布桶与换尿布", "摇椅与安抚椅"],
  },
];

export const OVERVIEW_MARKETS: readonly OverviewMarketConfig[] = [
  { code: "UK", label: "英国 UK", shortLabel: "UK" },
  { code: "FR", label: "法国 FR", shortLabel: "FR" },
  { code: "DE", label: "德国 DE", shortLabel: "DE" },
  { code: "IT", label: "意大利 IT", shortLabel: "IT" },
  { code: "ES", label: "西班牙 ES", shortLabel: "ES" },
  { code: "PL", label: "波兰 PL", shortLabel: "PL" },
  { code: "Global", label: "全球", shortLabel: "Global" },
];

export const OVERVIEW_SUBCATEGORIES: readonly string[] =
  OVERVIEW_PRODUCT_LINES.flatMap((line) => [...line.subCategories]);

const SUBCATEGORY_SET = new Set<string>(OVERVIEW_SUBCATEGORIES);

const SUBCATEGORY_ALIASES: Readonly<Record<string, string>> = {
  电动吸奶器: "吸奶器",
  乳房按摩: "乳房按摩仪",
  奶瓶清洗机: "奶瓶清洗机",
  清洗机: "奶瓶清洗机",
  餐具清洗机: "奶瓶清洗机",
  消毒清洗机: "奶瓶清洗机",
  消毒机: "奶瓶消毒机",
  温奶器: "暖奶器",
  母乳储存: "冻奶壶与储奶",
  冻奶壶: "冻奶壶与储奶",
  储奶: "冻奶壶与储奶",
  监视器: "婴儿监视器",
  白噪音: "白噪音机",
  安抚白噪音机: "白噪音机",
  体温贴: "体温贴与体温计",
  体温计: "体温贴与体温计",
  家纺: "家纺与孕产织物",
  孕产织物: "家纺与孕产织物",
  哺乳枕: "孕妇枕",
  背带: "婴儿背带",
  推车: "婴儿推车",
  尿布桶: "尿布桶与换尿布",
  换尿布: "尿布桶与换尿布",
  摇椅: "摇椅与安抚椅",
  安抚椅: "摇椅与安抚椅",
};

const RISING_TRENDS = new Set<string>(["快速上升", "稳定上升"]);
const TOP_RISING_LIMIT = 6;
const MINI_BLOCK_COUNT = 15;
const SPARKLINE_BUCKETS = 12;

export const HEATMAP_MODE_TABS: readonly { id: HeatmapMode; label: string }[] = [
  { id: "all", label: "全量覆盖" },
  { id: "retained", label: "保留词量" },
  { id: "heat", label: "实时热度" },
  { id: "monitored", label: "重点监测" },
];

export type OverviewLineSummary = Readonly<{
  value: string;
  base: string;
  priority: "P0" | "P1";
  colorVar: string;
  subCategories: readonly string[];
  total: number | null;
  retained: number | null;
  monitored: number | null;
  pending: number | null;
  gapCells: number | null;
  thinCells: number | null;
  totalCells: number | null;
}>;

export type OverviewPlatformRow = Readonly<{
  platformCode: string;
  platform: string;
  displayName: string;
  nativeCaliberLabel: string;
  nativeUnit: string;
  collectionModeLabel: string;
  count: number | null;
  measuredCount: number | null;
  median: number | null;
  sampleViewsMedian: number | null;
  risingTrendCount: number | null;
  p0p1Count: number | null;
  manualCount: number | null;
  href: string;
  isManual: boolean;
}>;

export type OverviewRisingItem = Readonly<{
  id: string;
  hashtag: string;
  meaning: string | null;
  countryCode: string;
  platform: string;
  platformCode: string;
  platformCount: number;
  platforms: readonly string[];
  trendText: string;
  trendRaw: string;
  heatScore: number | null;
  primaryVolumeText: string;
  briefHref: string;
}>;

export type OverviewHeatmapView = Readonly<{
  mode: HeatmapMode;
  rowLabels: readonly string[];
  colLabels: readonly string[];
  cells: HeatmapCellDatum[];
  legendLabels: readonly [string, string];
  summaryText: string;
  activeCellCount: number;
  emptyCellCount: number;
  totalCells: number;
  isSamplePartial: boolean;
}>;

export type OverviewViewModel = Readonly<{
  total: number | null;
  retained: number | null;
  monitored: number | null;
  pending: number | null;
  live: number | null;
  manualCount: number | null;
  samplePostCount: number | null;
  liveLineCoverage: number | null;
  retainedLineCoverage: number;
  p0Count: number | null;
  p1Count: number | null;
  fresh24hCount: number | null;
  fbManualCount: number | null;
  isItemsTruncated: boolean;
  itemsLoadedCount: number;
  itemsTotalCount: number | null;
  scopeLabel: string;
  syncSummary: string;
  activitySparkline: readonly number[] | undefined;
  liveSparkline: readonly number[] | undefined;
  monitoredSparkline: readonly number[] | undefined;
  lines: readonly OverviewLineSummary[];
  donutSegments: DonutSegment[];
  platformRows: readonly OverviewPlatformRow[];
  risingTop: readonly OverviewRisingItem[];
}>;

type AnalyticsLoose = Partial<AnalyticsSummary> &
  Readonly<{
    mc_triage_progress?: Readonly<{
      lines?: readonly Readonly<{
        product_line?: string | null;
        priority?: string | null;
        total_count?: number | null;
        retained_count?: number | null;
        monitored_count?: number | null;
        pending_count?: number | null;
      }>[] | null;
      total_count?: number | null;
      retained_count?: number | null;
      monitored_count?: number | null;
      pending_count?: number | null;
    }> | null;
    product_line_country_matrix?: Readonly<{
      rows?: readonly Readonly<{
        country_code?: string | null;
        cells?: readonly Readonly<{
          product_line?: string | null;
          retained_count?: number | null;
          monitored_count?: number | null;
          pending_count?: number | null;
          status?: string | null;
        }>[] | null;
      }>[] | null;
    }> | null;
  }>;

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function formatOverviewCount(value: number | null | undefined): string {
  return formatMetricNumber(value) ?? "待采集";
}

function sumNullable(values: readonly (number | null)[]): number | null {
  if (values.length === 0) return null;
  let total = 0;
  for (const value of values) {
    if (value === null) return null;
    total += value;
  }
  return total;
}

function normalizeProductLineBase(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  if (trimmed.length === 0) return "";
  const stripped = trimmed.replace(/\((?:P0|P1|P2|P3)\)$/, "").trim();
  const direct = OVERVIEW_PRODUCT_LINES.find(
    (line) => line.base === stripped || line.value === trimmed,
  );
  if (direct) return direct.base;
  const canonical = SUBCATEGORY_ALIASES[trimmed] ?? trimmed;
  for (const line of OVERVIEW_PRODUCT_LINES) {
    if (line.subCategories.includes(canonical)) return line.base;
  }
  return "";
}

function resolveCanonicalSubCategory(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  if (trimmed.length === 0) return "";
  const mapped = SUBCATEGORY_ALIASES[trimmed] ?? trimmed;
  return SUBCATEGORY_SET.has(mapped) ? mapped : "";
}

function resolveItemSubCategories(item: TopicRadarItem): string[] {
  const matched = new Set<string>();
  const directScenario = resolveCanonicalSubCategory(item.sub_scenario);
  if (directScenario) matched.add(directScenario);
  for (const category of item.applicable_categories ?? []) {
    const canonical = resolveCanonicalSubCategory(category);
    if (canonical) matched.add(canonical);
  }
  return [...matched];
}

function resolveItemLineBase(item: TopicRadarItem): string {
  const fromExplicit = normalizeProductLineBase(item.product_line);
  if (fromExplicit) return fromExplicit;
  for (const category of item.applicable_categories ?? []) {
    const fromCategory = normalizeProductLineBase(category);
    if (fromCategory) return fromCategory;
  }
  return "";
}

function normalizeMarketCode(value: string | null | undefined): string {
  const raw = (value ?? "").trim();
  if (!raw) return "Global";
  const upper = raw.toUpperCase();
  if (upper === "GLOBAL") return "Global";
  if (upper === "GB") return "UK";
  return OVERVIEW_MARKETS.some((market) => market.code === upper)
    ? upper
    : "";
}

function isActiveTopicItem(item: TopicRadarItem): boolean {
  return (
    item.status !== "archived" &&
    (item.usage_priority ?? "").trim() !== "不建议使用"
  );
}

function isLiveVerifiedItem(item: TopicRadarItem): boolean {
  return resolveLiveVerificationState(item) === "live_with_volume";
}

function effectiveTopicDelta(item: TopicRadarItem): number {
  const heatDelta = asFiniteNumber(item.heat_delta);
  if (heatDelta !== null) {
    return heatDelta;
  }
  const previousVolume = asFiniteNumber(item.previous_primary_volume);
  const currentVolume = asFiniteNumber(item.primary_volume);
  if (previousVolume !== null && currentVolume !== null) {
    return currentVolume - previousVolume;
  }
  return 0;
}

function roundOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(value)
    : null;
}

function isManualItem(item: TopicRadarItem): boolean {
  return (
    item.data_origin === "manual_import" ||
    item.source_type === "manual" ||
    item.source_type === "direct_input" ||
    normalizePlatformValue(item.platform) === "facebook"
  );
}

function isMonitoredAutoItem(item: TopicRadarItem): boolean {
  return (
    item.status === "monitored" &&
    item.auto_update_enabled === true &&
    normalizePlatformValue(item.platform) !== "facebook"
  );
}

function isCompleteItemList(
  list: TopicRadarItemList | undefined,
): list is TopicRadarItemList {
  if (!list || !Array.isArray(list.items)) return false;
  const total = asFiniteNumber(list.total);
  return total !== null && total <= list.items.length;
}

export function computeDiscreteLevel(
  value: number | null | undefined,
  maxValue: number,
): 0 | 1 | 2 | 3 | 4 {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (!Number.isFinite(maxValue) || maxValue <= 0) return 0;
  if (maxValue <= 4) {
    return Math.min(4, Math.max(1, Math.ceil(value))) as 1 | 2 | 3 | 4;
  }
  const ratio =
    maxValue >= 100
      ? Math.log1p(value) / Math.log1p(maxValue)
      : value / maxValue;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

export function buildMiniBlocks(
  line: Pick<OverviewLineSummary, "total" | "retained" | "monitored" | "pending">,
): readonly (0 | 1 | 2 | 3 | 4)[] {
  const total = asFiniteNumber(line.total);
  if (total === null || total <= 0) {
    return Array.from({ length: MINI_BLOCK_COUNT }, () => 0 as const);
  }
  const monitored = Math.max(0, asFiniteNumber(line.monitored) ?? 0);
  const retained = Math.max(0, asFiniteNumber(line.retained) ?? 0);
  const pending = Math.max(0, asFiniteNumber(line.pending) ?? 0);
  const retainedOnly = Math.max(0, retained - monitored);

  const alloc = (count: number) =>
    count <= 0 ? 0 : Math.max(1, Math.round((count / total) * MINI_BLOCK_COUNT));

  let monitoredBlocks = Math.min(MINI_BLOCK_COUNT, alloc(monitored));
  let retainedOnlyBlocks = Math.min(
    MINI_BLOCK_COUNT - monitoredBlocks,
    alloc(retainedOnly),
  );
  let pendingBlocks = Math.min(
    MINI_BLOCK_COUNT - monitoredBlocks - retainedOnlyBlocks,
    alloc(pending),
  );

  while (monitoredBlocks + retainedOnlyBlocks + pendingBlocks > MINI_BLOCK_COUNT) {
    if (pendingBlocks > 0) pendingBlocks -= 1;
    else if (retainedOnlyBlocks > 0) retainedOnlyBlocks -= 1;
    else if (monitoredBlocks > 0) monitoredBlocks -= 1;
  }

  const blocks: (0 | 1 | 2 | 3 | 4)[] = [];
  for (let i = 0; i < monitoredBlocks; i += 1) blocks.push(4);
  for (let i = 0; i < retainedOnlyBlocks; i += 1) blocks.push(2);
  for (let i = 0; i < pendingBlocks; i += 1) blocks.push(1);
  while (blocks.length < MINI_BLOCK_COUNT) blocks.push(0);
  return blocks;
}

function buildDailyBucketSparkline(
  items: readonly TopicRadarItem[] | undefined,
  pickIso: (item: TopicRadarItem) => string | null | undefined,
  predicate?: (item: TopicRadarItem) => boolean,
): readonly number[] {
  const emptyBuckets = Array.from({ length: SPARKLINE_BUCKETS }, () => 0);
  if (!items || items.length === 0) return emptyBuckets;
  const timestamps: number[] = [];
  for (const item of items) {
    if (predicate && !predicate(item)) continue;
    const raw = pickIso(item);
    if (!raw) continue;
    const parsed = new Date(raw).getTime();
    if (Number.isFinite(parsed)) timestamps.push(parsed);
  }
  if (timestamps.length < 2) return emptyBuckets;
  const maxMs = Math.max(...timestamps);
  const minMs = Math.min(...timestamps);
  const span = maxMs - minMs;
  if (span <= 0) return emptyBuckets;
  const buckets = new Array<number>(SPARKLINE_BUCKETS).fill(0);
  for (const ts of timestamps) {
    const ratio = (ts - minMs) / span;
    const idx = Math.min(
      SPARKLINE_BUCKETS - 1,
      Math.max(0, Math.floor(ratio * SPARKLINE_BUCKETS)),
    );
    buckets[idx] += 1;
  }
  const activeBuckets = buckets.filter((count) => count > 0).length;
  return activeBuckets >= 2 ? buckets : emptyBuckets;
}

function formatSyncTimestamp(isoValue: string | null | undefined): string {
  if (!isoValue) return "待同步";
  const parsed = new Date(isoValue);
  if (!Number.isFinite(parsed.getTime())) return "待同步";
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  const day = String(parsed.getDate()).padStart(2, "0");
  const hour = String(parsed.getHours()).padStart(2, "0");
  const minute = String(parsed.getMinutes()).padStart(2, "0");
  return `最近统计 ${month}-${day} ${hour}:${minute}`;
}

function resolveNativeUnitForPlatform(platformCode: string): {
  label: string;
  unit: string;
  isManual: boolean;
} {
  switch (platformCode) {
    case "IG":
      return { label: "帖子量", unit: "帖", isManual: false };
    case "TT":
      return { label: "视频浏览量", unit: "次浏览", isManual: false };
    case "YT":
      return { label: "视频量", unit: "条视频", isManual: false };
    case "FB":
      return { label: "人工维护", unit: "条", isManual: true };
    default:
      return { label: "待采集", unit: "条", isManual: false };
  }
}

function formatPrimaryVolumeDisplay(item: TopicRadarItem): string {
  const value = asFiniteNumber(item.primary_volume);
  if (value === null || value <= 0) return "待采集";
  const formatted = formatMetricNumber(value) ?? "待采集";
  const code = normalizePlatformValue(item.platform);
  if (code === "instagram") return `${formatted} 帖`;
  if (code === "tiktok") return `${formatted} 次浏览`;
  if (code === "youtube") return `${formatted} 条视频`;
  if (code === "facebook") return `${formatted} 条手工`;
  const unit = sanitizeDisplayText(item.primary_unit ?? "").trim();
  return unit ? `${formatted} ${unit}` : formatted;
}

function buildPlatformRows(
  analytics: AnalyticsLoose | undefined,
  meta: TopicRadarMeta | undefined,
  items: readonly TopicRadarItem[] | undefined,
): readonly OverviewPlatformRow[] {
  const baseRows: PlatformNativeSummaryRow[] = buildPlatformNativeSummaryRows(
    analytics as AnalyticsSummary | undefined,
    meta,
  );
  const itemBuckets = new Map<string, TopicRadarItem[]>();
  for (const item of items ?? []) {
    const key = normalizePlatformValue(item.platform);
    const list = itemBuckets.get(key) ?? [];
    list.push(item);
    itemBuckets.set(key, list);
  }

  return baseRows.map((row) => {
    const platformKey = normalizePlatformValue(row.platform);
    const nativeMeta = resolveNativeUnitForPlatform(row.platformCode);
    const bucket = itemBuckets.get(platformKey) ?? [];
    const fallbackCount = row.count ?? (items ? bucket.length : null);
    const fallbackRising =
      row.risingTrendCount ??
      (items
        ? bucket.filter((entry) => RISING_TRENDS.has((entry.heat_trend ?? "").trim()))
            .length
        : null);
    const fallbackP0P1 =
      row.p0p1Count ??
      (items
        ? bucket.filter(
            (entry) =>
              entry.usage_priority === "P0必须使用" ||
              entry.usage_priority === "P1重点推荐",
          ).length
        : null);
    const fallbackManual =
      row.manualCount ??
      (nativeMeta.isManual && items ? bucket.length : null);

    return {
      platformCode: row.platformCode,
      platform: platformKey,
      displayName: sanitizeDisplayText(row.displayName || row.platformCode),
      nativeCaliberLabel: nativeMeta.label,
      nativeUnit: nativeMeta.unit,
      collectionModeLabel: nativeMeta.isManual ? "手工维护" : "自动更新",
      count: fallbackCount,
      measuredCount: row.measuredCount,
      median: roundOrNull(row.median),
      sampleViewsMedian: roundOrNull(row.sampleViewsMedian),
      risingTrendCount: fallbackRising,
      p0p1Count: fallbackP0P1,
      manualCount: fallbackManual,
      href: `/topic-radar?platform=${encodeURIComponent(platformKey)}`,
      isManual: nativeMeta.isManual,
    };
  });
}

export function buildOverviewHeatmapView(input: {
  mode: HeatmapMode;
  itemsList: TopicRadarItemList | undefined;
  analytics: AnalyticsSummary | undefined;
}): OverviewHeatmapView {
  const { mode, itemsList, analytics } = input;
  const items = itemsList?.items ?? [];
  const totalFromList = asFiniteNumber(itemsList?.total);
  const v5Cells = analytics?.overview_v5_summary?.heatmap_cells;
  const hasV5Heatmap = Array.isArray(v5Cells) && v5Cells.length > 0;
  const isSamplePartial =
    !hasV5Heatmap && totalFromList !== null && totalFromList > items.length;

  const rowLabels = OVERVIEW_MARKETS.map((market) => market.label);
  const colLabels = [...OVERVIEW_SUBCATEGORIES];
  const cellValues = new Map<string, { sum: number; count: number }>();

  if (hasV5Heatmap) {
    for (const cell of v5Cells) {
      const marketCode = normalizeMarketCode(cell.country_code);
      const subCategory = resolveCanonicalSubCategory(cell.sub_category);
      if (!marketCode || !subCategory) continue;
      const key = `${marketCode}::${subCategory}`;
      if (mode === "all") {
        const count = asFiniteNumber(cell.active_count) ?? 0;
        if (count > 0) cellValues.set(key, { sum: count, count: 1 });
      } else if (mode === "retained") {
        const count = asFiniteNumber(cell.retained_count) ?? 0;
        if (count > 0) cellValues.set(key, { sum: count, count: 1 });
      } else if (mode === "monitored") {
        const count = asFiniteNumber(cell.monitored_count) ?? 0;
        if (count > 0) cellValues.set(key, { sum: count, count: 1 });
      } else {
        const avg = asFiniteNumber(cell.avg_heat_score);
        const samples = asFiniteNumber(cell.heat_sample_count) ?? 0;
        if (avg !== null && avg > 0 && samples > 0) {
          cellValues.set(key, { sum: avg * samples, count: samples });
        }
      }
    }
  } else {
    for (const item of items) {
      if (!isActiveTopicItem(item)) continue;
      const marketCode = normalizeMarketCode(resolveCountry(item));
      if (!marketCode) continue;
      const subCategories = resolveItemSubCategories(item);
      if (subCategories.length === 0) continue;

      for (const subCategory of subCategories) {
        const key = `${marketCode}::${subCategory}`;
        const bucket = cellValues.get(key) ?? { sum: 0, count: 0 };
        if (mode === "all") {
          bucket.sum += 1;
          bucket.count += 1;
        } else if (mode === "retained") {
          if (item.status === "monitored") {
            bucket.sum += 1;
            bucket.count += 1;
          }
        } else if (mode === "monitored") {
          if (isMonitoredAutoItem(item)) {
            bucket.sum += 1;
            bucket.count += 1;
          }
        } else {
          const score = asFiniteNumber(item.heat_score);
          if (score !== null && score > 0) {
            bucket.sum += score;
            bucket.count += 1;
          }
        }
        cellValues.set(key, bucket);
      }
    }

    // When items list is empty and mode is retained/all, fall back cleanly to matrix totals if present.
    if (items.length === 0 && (mode === "retained" || mode === "all")) {
      for (const row of analytics?.country_category_matrix?.rows ?? []) {
        const marketCode = normalizeMarketCode(row.country_code);
        if (!marketCode) continue;
        for (const cell of row.cells ?? []) {
          const subCategory = resolveCanonicalSubCategory(cell.applicable_category);
          if (!subCategory) continue;
          const totalCount = asFiniteNumber(cell.total_count);
          if (totalCount !== null && totalCount > 0) {
            cellValues.set(`${marketCode}::${subCategory}`, {
              sum: totalCount,
              count: 1,
            });
          }
        }
      }
    }
  }

  const numericValues: number[] = [];
  for (const market of OVERVIEW_MARKETS) {
    for (const subCategory of OVERVIEW_SUBCATEGORIES) {
      const bucket = cellValues.get(`${market.code}::${subCategory}`);
      const val =
        !bucket || bucket.count === 0
          ? 0
          : mode === "heat"
            ? bucket.sum / bucket.count
            : bucket.sum;
      numericValues.push(val);
    }
  }

  const maxValue = numericValues.length > 0 ? Math.max(...numericValues) : 0;
  const cells: HeatmapCellDatum[] = [];
  let activeCellCount = 0;

  OVERVIEW_MARKETS.forEach((market, rowIndex) => {
    OVERVIEW_SUBCATEGORIES.forEach((subCategory, colIndex) => {
      const bucket = cellValues.get(`${market.code}::${subCategory}`);
      const rawValue =
        !bucket || bucket.count === 0
          ? 0
          : mode === "heat"
            ? Number((bucket.sum / bucket.count).toFixed(1))
            : Math.round(bucket.sum);
      const level = computeDiscreteLevel(rawValue, maxValue);
      if (rawValue > 0) activeCellCount += 1;

      const params = new URLSearchParams();
      params.set("country_code", market.code);
      params.set("applicable_category", subCategory);
      if ((mode === "retained" || mode === "monitored") && rawValue > 0) {
        params.set("status", "monitored");
      }

      const tooltipTitle = `${market.label} · ${subCategory}`;
      let tooltipMeta = "暂无覆盖，点击进入词库补充";
      if (rawValue > 0) {
        if (mode === "all") {
          tooltipMeta = `全量词 ${formatMetricNumber(rawValue)} 条，点击筛选词库`;
        } else if (mode === "retained") {
          tooltipMeta = `保留词 ${formatMetricNumber(rawValue)} 条，点击筛选词库`;
        } else if (mode === "monitored") {
          tooltipMeta = `重点监测 ${formatMetricNumber(rawValue)} 条，点击筛选词库`;
        } else {
          tooltipMeta = `平均热度评分 ${formatMetricNumber(rawValue)}（样本 ${bucket?.count ?? 0} 条），点击筛选词库`;
        }
      }

      cells.push({
        id: `${mode}-${market.code}-${colIndex}`,
        rowIndex,
        colIndex,
        rowLabel: market.label,
        colLabel: subCategory,
        value: rawValue,
        level,
        tooltipTitle,
        tooltipMeta,
        href: `/topic-radar?${params.toString()}`,
      });
    });
  });

  const totalCells = OVERVIEW_MARKETS.length * OVERVIEW_SUBCATEGORIES.length;
  const emptyCellCount = totalCells - activeCellCount;
  const modeLabel =
    mode === "all"
      ? "全量覆盖"
      : mode === "retained"
        ? "保留词量"
        : mode === "monitored"
          ? "重点监测"
          : "实时热度";
  const partialNote = isSamplePartial
    ? `，基于前 ${items.length} 条已读词条统计`
    : "";
  const summaryText = `${modeLabel}视图：${OVERVIEW_MARKETS.length} 个市场 × ${OVERVIEW_SUBCATEGORIES.length} 个细分品类，共 ${totalCells} 格，有覆盖 ${activeCellCount} 格，待补充 ${emptyCellCount} 格${partialNote}。`;

  const legendLabels: readonly [string, string] =
    mode === "heat" ? ["低热度", "高热度"] : ["待补充", "高覆盖"];

  return {
    mode,
    rowLabels,
    colLabels,
    cells,
    legendLabels,
    summaryText,
    activeCellCount,
    emptyCellCount,
    totalCells,
    isSamplePartial,
  };
}

export function buildOverviewViewModel(input: {
  analytics: AnalyticsSummary | undefined;
  itemsList: TopicRadarItemList | undefined;
  overview: TrendWorkbenchOverviewResponse | undefined;
  meta: TopicRadarMeta | undefined;
}): OverviewViewModel {
  const { itemsList, overview, meta } = input;
  const analytics = input.analytics as AnalyticsLoose | undefined;
  const progress = analytics?.mc_triage_progress ?? null;
  const progressLines = Array.isArray(progress?.lines) ? progress.lines : [];
  const matrixRows = Array.isArray(analytics?.product_line_country_matrix?.rows)
    ? analytics?.product_line_country_matrix?.rows ?? []
    : [];
  const loadedItems = itemsList?.items;
  const activeLoadedItems = loadedItems
    ? loadedItems.filter(isActiveTopicItem)
    : undefined;
  const completeItems = isCompleteItemList(itemsList)
    ? itemsList.items.filter(isActiveTopicItem)
    : null;
  const topicCounts =
    analytics?.topic_counts ??
    itemsList?.topic_counts ??
    overview?.metrics?.topic_counts ??
    null;
  const v5Summary = analytics?.overview_v5_summary ?? null;
  const hasV5Summary = v5Summary !== null;
  const itemsTotalCount =
    asFiniteNumber(topicCounts?.active_total) ??
    asFiniteNumber(itemsList?.total);
  const itemsLoadedCount = loadedItems?.length ?? 0;
  const isItemsTruncated =
    !hasV5Summary &&
    itemsTotalCount !== null &&
    itemsTotalCount > itemsLoadedCount;

  const lines: OverviewLineSummary[] = OVERVIEW_PRODUCT_LINES.map((line) => {
    const matched =
      progressLines.find(
        (entry) => normalizeProductLineBase(entry.product_line) === line.base,
      ) ?? null;

    let total = asFiniteNumber(matched?.total_count);
    let retained = asFiniteNumber(matched?.retained_count);
    let monitored = asFiniteNumber(matched?.monitored_count);
    let pending = asFiniteNumber(matched?.pending_count);

    if (completeItems) {
      const lineItems = completeItems.filter(
        (item) => resolveItemLineBase(item) === line.base,
      );
      if (total === null) total = lineItems.length;
      if (retained === null) {
        retained = lineItems.filter((item) => item.status === "monitored").length;
      }
      if (monitored === null) {
        monitored = lineItems.filter((item) => isMonitoredAutoItem(item)).length;
      }
      if (pending === null) {
        pending = lineItems.filter((item) => item.status === "candidate").length;
      }
    }

    let gapCells: number | null = null;
    let thinCells: number | null = null;
    let totalCells: number | null = null;
    if (matrixRows.length > 0) {
      const lineCells = matrixRows.flatMap((row) =>
        (row.cells ?? []).filter(
          (cell) => normalizeProductLineBase(cell.product_line) === line.base,
        ),
      );
      if (lineCells.length > 0) {
        totalCells = lineCells.length;
        gapCells = lineCells.filter((cell) => {
          const retainedCount = asFiniteNumber(cell.retained_count) ?? 0;
          return cell.status === "gap" || retainedCount === 0;
        }).length;
        thinCells = lineCells.filter((cell) => cell.status === "thin").length;
      }
    }

    return {
      value: line.value,
      base: line.base,
      priority: line.priority,
      colorVar: line.colorVar,
      subCategories: line.subCategories,
      total,
      retained,
      monitored,
      pending,
      gapCells,
      thinCells,
      totalCells,
    };
  });

  const retained =
    asFiniteNumber(topicCounts?.retained_count) ??
    asFiniteNumber(overview?.metrics?.retained_count) ??
    asFiniteNumber(progress?.retained_count) ??
    (progressLines.length > 0
      ? sumNullable(progressLines.map((line) => asFiniteNumber(line.retained_count)))
      : null) ??
    sumNullable(lines.map((line) => line.retained)) ??
    (completeItems
      ? completeItems.filter((item) => item.status === "monitored").length
      : null);

  const monitored =
    asFiniteNumber(topicCounts?.monitored_count) ??
    asFiniteNumber(overview?.metrics?.monitored_count) ??
    asFiniteNumber(progress?.monitored_count) ??
    (progressLines.length > 0
      ? sumNullable(progressLines.map((line) => asFiniteNumber(line.monitored_count)))
      : null) ??
    sumNullable(lines.map((line) => line.monitored)) ??
    (completeItems
      ? completeItems.filter((item) => isMonitoredAutoItem(item)).length
      : null);

  const pending =
    asFiniteNumber(topicCounts?.pending_candidate_count) ??
    asFiniteNumber(overview?.metrics?.pending_candidate_count) ??
    asFiniteNumber(progress?.pending_count) ??
    (progressLines.length > 0
      ? sumNullable(progressLines.map((line) => asFiniteNumber(line.pending_count)))
      : null) ??
    sumNullable(lines.map((line) => line.pending)) ??
    (completeItems
      ? completeItems.filter((item) => item.status !== "monitored").length
      : null);

  const total =
    asFiniteNumber(topicCounts?.active_total) ??
    asFiniteNumber(overview?.metrics?.active_total) ??
    (retained !== null && pending !== null ? retained + pending : null) ??
    asFiniteNumber(progress?.total_count) ??
    (progressLines.length > 0
      ? sumNullable(progressLines.map((line) => asFiniteNumber(line.total_count)))
      : null) ??
    asFiniteNumber(overview?.metrics?.topic_radar_total_count) ??
    (completeItems ? completeItems.length : asFiniteNumber(analytics?.total));

  const live =
    asFiniteNumber(topicCounts?.live_with_volume_count) ??
    asFiniteNumber(overview?.metrics?.live_with_volume_count) ??
    asFiniteNumber(overview?.metrics?.topic_radar_live_count) ??
    (completeItems ? completeItems.filter(isLiveVerifiedItem).length : null);

  const manualCount =
    asFiniteNumber(v5Summary?.manual_count) ??
    (activeLoadedItems ? activeLoadedItems.filter(isManualItem).length : null);

  const samplePostCount =
    asFiniteNumber(v5Summary?.sample_post_count) ??
    (activeLoadedItems
      ? activeLoadedItems.reduce((sum, item) => sum + (item.sample_posts?.length ?? 0), 0)
      : null);

  const liveLineCoverage =
    asFiniteNumber(v5Summary?.live_line_coverage) ??
    (activeLoadedItems
      ? new Set(
          activeLoadedItems
            .filter(isLiveVerifiedItem)
            .map(resolveItemLineBase)
            .filter((base) => base.length > 0),
        ).size
      : null);

  const retainedLineCoverage = lines.filter(
    (line) => (line.retained ?? 0) > 0,
  ).length;

  const p0Count =
    asFiniteNumber(v5Summary?.p0_count) ??
    (activeLoadedItems
      ? activeLoadedItems.filter((item) => item.usage_priority === "P0必须使用").length
      : null);
  const p1Count =
    asFiniteNumber(v5Summary?.p1_count) ??
    (activeLoadedItems
      ? activeLoadedItems.filter((item) => item.usage_priority === "P1重点推荐").length
      : null);
  const fresh24hCount =
    asFiniteNumber(v5Summary?.fresh_24h_count) ??
    (activeLoadedItems
      ? activeLoadedItems.filter((item) => resolveFreshnessStatus(item) === "fresh").length
      : null);
  const fbManualCount =
    asFiniteNumber(v5Summary?.fb_manual_count) ??
    (activeLoadedItems
      ? activeLoadedItems.filter(
          (item) => normalizePlatformValue(item.platform) === "facebook",
        ).length
      : null);

  const lineDenominator =
    lines.reduce((sum, line) => sum + Math.max(0, line.total ?? 0), 0) ||
    (total && total > 0 ? total : 0);

  const donutSegments: DonutSegment[] = lines.map((line) => {
    const lineValue = Math.max(0, line.total ?? 0);
    const pct =
      lineDenominator > 0
        ? Number(((lineValue / lineDenominator) * 100).toFixed(1))
        : 0;
    const metaText = `保留 ${formatOverviewCount(line.retained)} · 监测 ${formatOverviewCount(line.monitored)} · 待筛 ${formatOverviewCount(line.pending)}`;
    const hasPending = (line.pending ?? 0) > 0;
    const params = new URLSearchParams();
    if (hasPending) params.set("view", "candidates");
    params.set("product_line", line.value);

    return {
      id: line.value,
      label: line.value,
      value: lineValue,
      displayValue:
        line.total === null ? "待采集" : `${formatOverviewCount(line.total)} 条`,
      pct,
      colorVar: line.colorVar,
      meta: metaText,
      miniBlocks: buildMiniBlocks(line),
      href: `/topic-radar?${params.toString()}`,
      hrefLabel: hasPending ? "去筛词" : "查看词库",
    };
  });

  const platformCodeMap: Readonly<Record<string, string>> = {
    instagram: "IG",
    tiktok: "TT",
    youtube: "YT",
    facebook: "FB",
  };
  const positiveRisingCandidates = (activeLoadedItems ?? []).filter(
    (item) => effectiveTopicDelta(item) > 0,
  );
  const risingByKey = new Map<
    string,
    {
      winner: TopicRadarItem;
      winnerDelta: number;
      platforms: Set<string>;
    }
  >();
  for (const item of positiveRisingCandidates) {
    const rawKey = (
      item.normalized_key ||
      formatHashtag(item.hashtag_display ?? item.keyword).replace(/^#+/, "")
    )
      .trim()
      .toLowerCase();
    if (!rawKey) continue;
    const platform = normalizePlatformValue(item.platform);
    const platformCode = platformCodeMap[platform] ?? platform.toUpperCase();
    const delta = effectiveTopicDelta(item);
    const existing = risingByKey.get(rawKey);
    if (!existing) {
      risingByKey.set(rawKey, {
        winner: item,
        winnerDelta: delta,
        platforms: new Set(platformCode ? [platformCode] : []),
      });
      continue;
    }
    if (platformCode) existing.platforms.add(platformCode);
    const winnerLiveDiff =
      (isLiveVerifiedItem(item) ? 0 : 1) -
      (isLiveVerifiedItem(existing.winner) ? 0 : 1);
    const shouldReplace =
      winnerLiveDiff < 0 ||
      (winnerLiveDiff === 0 &&
        (delta > existing.winnerDelta ||
          (delta === existing.winnerDelta &&
            (asFiniteNumber(item.primary_volume) ?? -1) >
              (asFiniteNumber(existing.winner.primary_volume) ?? -1))));
    if (shouldReplace) {
      existing.winner = item;
      existing.winnerDelta = delta;
    }
  }

  const risingTop: OverviewRisingItem[] = [...risingByKey.values()]
    .sort((left, right) => {
      const liveDiff =
        (isLiveVerifiedItem(left.winner) ? 0 : 1) -
        (isLiveVerifiedItem(right.winner) ? 0 : 1);
      if (liveDiff !== 0) return liveDiff;
      const deltaDiff = right.winnerDelta - left.winnerDelta;
      if (deltaDiff !== 0) return deltaDiff;
      const heatDiff =
        (asFiniteNumber(right.winner.heat_score) ?? -1) -
        (asFiniteNumber(left.winner.heat_score) ?? -1);
      if (heatDiff !== 0) return heatDiff;
      return (
        (asFiniteNumber(right.winner.primary_volume) ?? -1) -
        (asFiniteNumber(left.winner.primary_volume) ?? -1)
      );
    })
    .slice(0, TOP_RISING_LIMIT)
    .map(({ winner: entry, winnerDelta, platforms }) => {
      const platform = normalizePlatformValue(entry.platform);
      const platformCode = platformCodeMap[platform] ?? platform.toUpperCase();
      const normalizedTrend =
        (entry.heat_trend ?? "").trim() === "快速上升" ||
        (entry.heat_trend ?? "").trim() === "稳定上升"
          ? (entry.heat_trend ?? "").trim()
          : "快速上升";
      return {
        id: entry.id,
        hashtag: sanitizeDisplayText(
          formatHashtag(entry.hashtag_display ?? entry.keyword),
        ),
        meaning: entry.meaning_zh
          ? sanitizeDisplayText(entry.meaning_zh)
          : null,
        countryCode: resolveCountry(entry),
        platform,
        platformCode,
        platformCount: platforms.size,
        platforms: [...platforms],
        trendText: sanitizeDisplayText(
          formatHeatTrendText(normalizedTrend, winnerDelta),
        ),
        trendRaw: normalizedTrend,
        heatScore: asFiniteNumber(entry.heat_score),
        primaryVolumeText: formatPrimaryVolumeDisplay(entry),
        briefHref: `/briefs?item_id=${encodeURIComponent(entry.id)}`,
      };
    });

  const latestCollectionMs = (activeLoadedItems ?? []).reduce<number | null>(
    (latest, item) => {
      const raw = item.last_collected_at;
      if (!raw) return latest;
      const ms = new Date(raw).getTime();
      if (!Number.isFinite(ms)) return latest;
      return latest === null || ms > latest ? ms : latest;
    },
    null,
  );
  const syncTimestampSource =
    v5Summary?.latest_collected_at ??
    (latestCollectionMs !== null
      ? new Date(latestCollectionMs).toISOString()
      : analytics?.generated_at ?? null);

  const marketCount = OVERVIEW_MARKETS.length;
  const subCount = OVERVIEW_SUBCATEGORIES.length;
  const workingMomsCount =
    asFiniteNumber(v5Summary?.working_moms_active_count) ?? 0;
  const scopeLabel =
    workingMomsCount > 0
      ? `欧洲 ${marketCount} 市场 · 5 品线 · ${subCount} 细分品类 · 职场妈妈 ${formatMetricNumber(workingMomsCount)} 条`
      : `欧洲 ${marketCount} 市场 · 5 品线 · ${subCount} 细分品类`;

  return {
    total,
    retained,
    monitored,
    pending,
    live,
    manualCount,
    samplePostCount,
    liveLineCoverage,
    retainedLineCoverage,
    p0Count,
    p1Count,
    fresh24hCount,
    fbManualCount,
    isItemsTruncated,
    itemsLoadedCount,
    itemsTotalCount,
    scopeLabel,
    syncSummary: formatSyncTimestamp(syncTimestampSource),
    activitySparkline: buildDailyBucketSparkline(
      activeLoadedItems,
      (item) => item.updated_at || item.created_at,
    ),
    liveSparkline: buildDailyBucketSparkline(
      activeLoadedItems,
      (item) => item.last_collected_at,
      isLiveVerifiedItem,
    ),
    monitoredSparkline: buildDailyBucketSparkline(
      activeLoadedItems,
      (item) => item.last_collected_at || item.updated_at,
      isMonitoredAutoItem,
    ),
    lines,
    donutSegments,
    platformRows: buildPlatformRows(analytics, meta, activeLoadedItems),
    risingTop,
  };
}
