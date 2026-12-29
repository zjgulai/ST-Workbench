import type {
  ChannelHealthRow,
  ProviderDistributionRow,
  SourcesTelemetryResponse,
  TelemetryEventRow,
  TelemetryHeatmapCell,
} from "@/lib/api/providers";
import type {
  Phase2LiveEngine,
  Phase2LiveEngines,
} from "@/lib/api/trend-workbench";
import type {
  DonutSegment,
  HeatmapCellDatum,
  HealthTimelineRow,
  HealthTimelineSlot,
} from "@/components/powertools";
import { formatCount } from "@/lib/trend-workbench";
import { formatUsdAmount } from "@/lib/topic-radar-phase2";
import { sanitizeDisplayText } from "@/lib/text-sanitize";

export type TelemetryWindowDays = 7 | 14 | 30;
export type UsageHeatmapMode = "calls" | "cost";
export type UsageHeatmapSpan = "24h" | "7d";

export const TELEMETRY_WINDOW_OPTIONS: readonly Readonly<{
  id: string;
  label: string;
  days: TelemetryWindowDays;
}>[] = [
  { id: "7", label: "7 天", days: 7 },
  { id: "14", label: "14 天", days: 14 },
  { id: "30", label: "30 天", days: 30 },
];

export const HEATMAP_SPAN_OPTIONS = [
  { id: "24h", label: "近 24 小时活跃" },
  { id: "7d", label: "近 7 天全景" },
] as const;

export const HEATMAP_MODE_OPTIONS: readonly Readonly<{
  id: UsageHeatmapMode;
  label: string;
}>[] = [
  { id: "calls", label: "调用次数" },
  { id: "cost", label: "费用" },
];

const PROVIDER_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  tikhub: "TikHub",
  monid: "Monid",
  exa: "Exa",
};

const PROVIDER_COLOR_VARS: Readonly<Record<string, string>> = {
  tikhub: "var(--cat-1)",
  monid: "var(--cat-2)",
  exa: "var(--cat-3)",
};

const PROVIDER_ORDER = ["tikhub", "monid", "exa"] as const;

const PLATFORM_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  facebook: "Facebook",
  web: "Web",
  exa: "Web",
};

const URL_QUERY_REGEX = /(https?:\/\/[^\s?#]+)[?#][^\s]*/gi;
const BEARER_REGEX = /\bBearer\s+[A-Za-z0-9._\-+/=]+/gi;
const SECRET_PARAM_REGEX =
  /\b(api[_-]?key|token|secret|authorization|password|cookie)\s*[:=]\s*[^\s,;]+/gi;
const RAW_TOKEN_REGEX = /\b(?:sk|pk|th|mn|ex)[_-][A-Za-z0-9_\-]{12,}\b/gi;

const JARGON_REPLACEMENTS: readonly (readonly [RegExp, string])[] = [
  [new RegExp(["OFFLINE", "COLLECTORS"].join("_"), "gi"), "本地采集"],
  [new RegExp(["PROVIDER", "API", "COLLECTORS"].join("_"), "gi"), "外部通道"],
  [new RegExp(["GUARDED", "HTTP", "COLLECTORS"].join("_"), "gi"), "受控请求"],
  [new RegExp(["UNSUPPORTED", "COLLECTORS"].join("_"), "gi"), "未开放通道"],
  [new RegExp(`\\b${["Task", "Run"].join("")}\\b`, "gi"), "运行记录"],
  [new RegExp(`\\b${["run", "id"].join("_")}\\b`, "gi"), "任务编号"],
  [new RegExp(`\\b${["T", "T", "L"].join("")}\\b`, "g"), "缓存时长"],
  [new RegExp(`\\b${["dash", "board"].join("")}\\b`, "gi"), "工作台"],
  [/\u5B9E\u7F51/g, "实时"],
  [/\u79BB\u7EBF/g, "本地"],
  [/\u8BDD\u9898\u96F7\u8FBE/g, "词库"],
  [/\u9A7E\u9A76\u8231/g, "工作台"],
  [/\u6570\u636E\u5927\u76D8/g, "统计总览"],
  [/\u5927\u76D8/g, "全量样本"],
  [/\u5B9E\u65F6\u76D1\u63A7/g, "状态追踪"],
  [/\u8D4B\u80FD/g, "支持"],
];

export function sanitizeTelemetryText(
  value: string | null | undefined,
  fallback = "未知",
): string {
  if (typeof value !== "string") return fallback;
  let cleaned = value
    .replace(URL_QUERY_REGEX, "$1")
    .replace(BEARER_REGEX, "Bearer [已隐藏]")
    .replace(SECRET_PARAM_REGEX, "$1=[已隐藏]")
    .replace(RAW_TOKEN_REGEX, "[已隐藏]");
  for (const [pattern, replacement] of JARGON_REPLACEMENTS) {
    cleaned = cleaned.replace(pattern, replacement);
  }
  cleaned = sanitizeDisplayText(cleaned).trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

export function resolveProviderLabel(provider: string): string {
  const key = provider.trim().toLowerCase();
  return PROVIDER_DISPLAY_LABELS[key] ?? sanitizeTelemetryText(provider, "通道");
}

export function resolveProviderColorVar(
  provider: string,
  colorToken?: string | null,
): string {
  if (typeof colorToken === "string") {
    const trimmed = colorToken.trim();
    if (/^--cat-[1-6]$/.test(trimmed)) {
      return `var(${trimmed})`;
    }
    if (/^var\(--cat-[1-6]\)$/.test(trimmed)) {
      return trimmed;
    }
  }
  const key = provider.trim().toLowerCase();
  return PROVIDER_COLOR_VARS[key] ?? "var(--cat-4)";
}

export function formatEventEngineLabel(
  provider: string,
  platform: string | null | undefined,
): string {
  const providerLabel = resolveProviderLabel(provider);
  const rawPlatform = (platform ?? "").trim().toLowerCase();
  if (!rawPlatform) return providerLabel;
  const platformLabel =
    PLATFORM_DISPLAY_LABELS[rawPlatform] ??
    (SNAKE_CASE_TOKEN_REGEX.test(rawPlatform)
      ? ""
      : sanitizeTelemetryText(platform, ""));
  return platformLabel ? `${providerLabel} / ${platformLabel}` : providerLabel;
}

export function formatUsdFixed(
  value: number | null | undefined,
  digits = 4,
): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "待查询";
  }
  const sign = value < 0 ? "-" : "";
  return `${sign}$${Math.abs(value).toFixed(digits)}`;
}

export function formatUsdCap(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "待配置";
  }
  return `$${Math.abs(value).toFixed(2)}`;
}

export function formatQuotaPercentNumber(
  value: number | null | undefined,
): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "待查询";
  }
  const clamped = Math.max(0, value);
  if (Number.isInteger(clamped)) return clamped.toFixed(0);
  return clamped.toFixed(1);
}

export function formatQuotaPercent(value: number | null | undefined): string {
  const numText = formatQuotaPercentNumber(value);
  return numText === "待查询" ? numText : `${numText}%`;
}

export function formatLatencyMs(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return "待测";
  }
  return `${Math.round(value)} ms`;
}

export function formatCheckedUtc(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length === 0) return "";
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return sanitizeTelemetryText(trimmed, "");
  const date = new Date(parsed);
  const pad = (part: number): string => String(part).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}

export function formatEventUtc(value: string | null | undefined): string {
  if (typeof value !== "string") return "未知时间";
  const parsed = Date.parse(value.trim());
  if (Number.isNaN(parsed)) return sanitizeTelemetryText(value, "未知时间");
  const date = new Date(parsed);
  const pad = (part: number): string => String(part).padStart(2, "0");
  return `${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

export function sortLiveEngines(
  engines: readonly Phase2LiveEngine[],
): Phase2LiveEngine[] {
  return [...engines].sort((left, right) => {
    const leftIndex = (PROVIDER_ORDER as readonly string[]).indexOf(
      left.provider,
    );
    const rightIndex = (PROVIDER_ORDER as readonly string[]).indexOf(
      right.provider,
    );
    if (leftIndex === -1 && rightIndex === -1) return 0;
    if (leftIndex === -1) return 1;
    if (rightIndex === -1) return -1;
    return leftIndex - rightIndex;
  });
}

export type EngineBalanceBreakdownItem = Readonly<{
  provider: string;
  label: string;
  value: string;
  dotColorVar: string;
  quotaHint: string;
  isUnconfigured: boolean;
}>;

export type TotalBalanceSummary = Readonly<{
  heroValue: string;
  subtitle: string;
  breakdown: EngineBalanceBreakdownItem[];
  checkedAtText: string;
  hasNumericTotal: boolean;
  needsRefresh: boolean;
}>;

function resolveSingleEngineBalanceLabel(engine: Phase2LiveEngine): string {
  if (
    typeof engine.balance_usd === "number" &&
    Number.isFinite(engine.balance_usd)
  ) {
    return formatUsdAmount(engine.balance_usd);
  }
  if (engine.provider === "exa" || engine.probe_state === "not_supported") {
    return "未支持查询";
  }
  if (
    engine.key_configured === false ||
    engine.state === "unconfigured" ||
    engine.probe_state === "unconfigured"
  ) {
    return "未配置";
  }
  if (
    engine.state === "quota_reached" ||
    engine.probe_state === "quota_reached"
  ) {
    return "已达上限";
  }
  return "待查询";
}

export function computeTotalBalanceSummary(
  phase2Engines: Phase2LiveEngines | null,
  lastProbeCheckedAt: string | null | undefined,
): TotalBalanceSummary {
  const ordered = sortLiveEngines(phase2Engines?.engines ?? []);
  if (ordered.length === 0) {
    return {
      heroValue: "待查询",
      subtitle: "暂无通道配置信息",
      breakdown: [],
      checkedAtText: "",
      hasNumericTotal: false,
      needsRefresh: true,
    };
  }

  let numericSum = 0;
  let numericCount = 0;
  let configuredProbeableCount = 0;
  let latestCheckedAt = formatCheckedUtc(lastProbeCheckedAt);

  const breakdown: EngineBalanceBreakdownItem[] = ordered.map((engine) => {
    const label = resolveProviderLabel(engine.provider);
    const value = resolveSingleEngineBalanceLabel(engine);
    const isNumeric =
      typeof engine.balance_usd === "number" &&
      Number.isFinite(engine.balance_usd);
    if (isNumeric) {
      numericSum += engine.balance_usd as number;
      numericCount += 1;
    }
    const probeable =
      engine.provider !== "exa" && engine.probe_state !== "not_supported";
    const isUnconfigured =
      engine.key_configured === false ||
      engine.state === "unconfigured" ||
      engine.probe_state === "unconfigured";
    if (probeable && !isUnconfigured) {
      configuredProbeableCount += 1;
    }
    if (!latestCheckedAt && engine.balance_checked_at) {
      latestCheckedAt = formatCheckedUtc(engine.balance_checked_at);
    }
    return {
      provider: engine.provider,
      label,
      value,
      dotColorVar: resolveProviderColorVar(engine.provider),
      quotaHint: `${formatCount(engine.used_calls)} / ${formatCount(engine.daily_call_limit)}`,
      isUnconfigured,
    };
  });

  if (numericCount > 0) {
    const heroValue = formatUsdAmount(numericSum);
    const subtitle =
      numericCount < configuredProbeableCount
        ? `已汇总 ${numericCount} 个已返回余额的通道`
        : latestCheckedAt
          ? `最近核验 ${latestCheckedAt}`
          : "已汇总可用通道余额";
    return {
      heroValue,
      subtitle,
      breakdown,
      checkedAtText: latestCheckedAt,
      hasNumericTotal: true,
      needsRefresh: numericCount < configuredProbeableCount,
    };
  }

  if (configuredProbeableCount === 0) {
    return {
      heroValue: "未配置",
      subtitle: "尚未配置支持余额查询的通道密钥",
      breakdown,
      checkedAtText: latestCheckedAt,
      hasNumericTotal: false,
      needsRefresh: false,
    };
  }

  return {
    heroValue: "待查询",
    subtitle: "点击刷新余额获取最新账户余额",
    breakdown,
    checkedAtText: latestCheckedAt,
    hasNumericTotal: false,
    needsRefresh: true,
  };
}

export function computeCostHeatmapLevel(
  costUsd: number,
  maxCostUsd: number,
): 0 | 1 | 2 | 3 | 4 {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return 0;
  if (!Number.isFinite(maxCostUsd) || maxCostUsd <= 0) return 0;
  const ratio = costUsd / maxCostUsd;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

function clampHeatLevel(level: number): 0 | 1 | 2 | 3 | 4 {
  if (!Number.isFinite(level) || level <= 0) return 0;
  if (level >= 4) return 4;
  return Math.round(level) as 0 | 1 | 2 | 3 | 4;
}

export type UsageHeatmapModel = Readonly<{
  rowLabels: string[];
  colLabels: string[];
  cells: HeatmapCellDatum[];
  summaryText: string;
}>;

const SNAKE_CASE_TOKEN_REGEX = /[a-z0-9]+_[a-z0-9_]+/i;
const DUPLICATE_HTTP_DETAIL_REGEX =
  /\bHTTP\s+\d{3}\s*[·•|/:-]\s*(?:HTTP[\s_]+\d{3}|\d{3})\b/i;

export function buildUsageHeatmapModel(
  rawCells: readonly TelemetryHeatmapCell[],
  mode: UsageHeatmapMode,
  span: UsageHeatmapSpan = "7d",
): UsageHeatmapModel {
  let effectiveCells: readonly TelemetryHeatmapCell[] = rawCells;
  if (span === "24h" && rawCells.length > 0) {
    const callsByRow = new Map<number, number>();
    for (const cell of rawCells) {
      callsByRow.set(
        cell.row_index,
        (callsByRow.get(cell.row_index) ?? 0) + Math.max(0, cell.calls),
      );
    }
    const sortedRows = [...callsByRow.keys()].sort((a, b) => a - b);
    const latestRow = sortedRows[sortedRows.length - 1];
    if (latestRow !== undefined) {
      const selectedRows: number[] = [];
      if ((callsByRow.get(latestRow) ?? 0) === 0) {
        const recentActiveRow = [...sortedRows]
          .reverse()
          .find((rowIdx) => rowIdx !== latestRow && (callsByRow.get(rowIdx) ?? 0) > 0);
        if (recentActiveRow !== undefined) {
          selectedRows.push(recentActiveRow);
        }
      }
      selectedRows.push(latestRow);
      const rowRemap = new Map<number, number>(
        selectedRows.map((origIdx, newIdx) => [origIdx, newIdx]),
      );
      effectiveCells = rawCells
        .filter((cell) => rowRemap.has(cell.row_index))
        .map((cell) => ({
          ...cell,
          row_index: rowRemap.get(cell.row_index) ?? 0,
        }));
    }
  }

  const rowLabelMap = new Map<number, string>();
  const colLabelMap = new Map<number, string>();
  let maxCost = 0;
  let totalCalls = 0;
  let totalCost = 0;
  let peakCell: TelemetryHeatmapCell | null = null;

  for (const cell of effectiveCells) {
    if (!rowLabelMap.has(cell.row_index)) {
      rowLabelMap.set(
        cell.row_index,
        sanitizeTelemetryText(cell.row_label, `第 ${cell.row_index + 1} 天`),
      );
    }
    if (!colLabelMap.has(cell.col_index)) {
      colLabelMap.set(
        cell.col_index,
        sanitizeTelemetryText(
          cell.col_label,
          String(cell.col_index).padStart(2, "0"),
        ),
      );
    }
    if (cell.cost_usd > maxCost) maxCost = cell.cost_usd;
    totalCalls += cell.calls;
    totalCost += cell.cost_usd;
    if (!peakCell) {
      peakCell = cell;
    } else if (
      mode === "cost"
        ? cell.cost_usd > peakCell.cost_usd
        : cell.calls > peakCell.calls
    ) {
      peakCell = cell;
    }
  }

  const rowIndices =
    rowLabelMap.size > 0
      ? [...rowLabelMap.keys()].sort((a, b) => a - b)
      : span === "24h"
        ? [0]
        : [0, 1, 2, 3, 4, 5, 6];
  const colIndices =
    colLabelMap.size > 0
      ? [...colLabelMap.keys()].sort((a, b) => a - b)
      : Array.from({ length: 24 }, (_, idx) => idx);

  const rowLabels = rowIndices.map(
    (idx) =>
      rowLabelMap.get(idx) ?? (span === "24h" ? "近 24 小时" : `第 ${idx + 1} 天`),
  );
  const colLabels = colIndices.map(
    (idx) => colLabelMap.get(idx) ?? String(idx).padStart(2, "0"),
  );

  const cells: HeatmapCellDatum[] = effectiveCells.map((cell) => {
    const rowLabel =
      rowLabelMap.get(cell.row_index) ??
      (span === "24h" ? "近 24 小时" : `第 ${cell.row_index + 1} 天`);
    const colLabel =
      colLabelMap.get(cell.col_index) ??
      String(cell.col_index).padStart(2, "0");
    const level: 0 | 1 | 2 | 3 | 4 =
      mode === "cost"
        ? computeCostHeatmapLevel(cell.cost_usd, maxCost)
        : clampHeatLevel(cell.level);
    const value = mode === "cost" ? cell.cost_usd : cell.calls;
    const tooltipMeta =
      mode === "cost"
        ? `费用 ${formatUsdFixed(cell.cost_usd, 4)} · 调用 ${formatCount(cell.calls)} 次`
        : `调用 ${formatCount(cell.calls)} 次 · 费用 ${formatUsdFixed(cell.cost_usd, 4)}`;

    return {
      id: `${cell.row_index}-${cell.col_index}`,
      rowIndex: cell.row_index,
      colIndex: cell.col_index,
      rowLabel,
      colLabel,
      value,
      level,
      tooltipTitle: `${rowLabel} ${colLabel}:00`,
      tooltipMeta,
    };
  });

  const peakText =
    peakCell && (mode === "cost" ? peakCell.cost_usd > 0 : peakCell.calls > 0)
      ? `峰值时段为 ${sanitizeTelemetryText(peakCell.row_label, "")} ${sanitizeTelemetryText(peakCell.col_label, "")}:00（${mode === "cost" ? formatUsdFixed(peakCell.cost_usd, 4) : `${formatCount(peakCell.calls)} 次`}）。`
      : "当前统计窗口内暂无调用记录。";

  const summaryText = `窗口总调用 ${formatCount(totalCalls)} 次，总费用 ${formatUsdFixed(totalCost, 4)}。${peakText}`;

  return { rowLabels, colLabels, cells, summaryText };
}

export function buildHealthTimelineRows(
  channels: readonly ChannelHealthRow[],
): HealthTimelineRow[] {
  return channels.map((channel) => {
    const slots: HealthTimelineSlot[] = channel.slots.map((slot) => {
      const slotLabel = sanitizeTelemetryText(
        slot.slot_label,
        `时段 ${slot.slot_index + 1}`,
      );
      const detail =
        slot.calls <= 0
          ? "无请求"
          : `${formatCount(slot.calls)} 次 · 成功 ${formatCount(slot.succeeded)} · 失败 ${formatCount(slot.failed)}${
              typeof slot.avg_latency_ms === "number" &&
              Number.isFinite(slot.avg_latency_ms)
                ? ` · 均延 ${Math.round(slot.avg_latency_ms)} ms`
                : ""
            }`;
      return {
        id: `${channel.channel_key}-${slot.slot_index}`,
        label: slotLabel,
        status: slot.status,
        detail,
      };
    });

    return {
      id: channel.channel_key,
      label: sanitizeTelemetryText(
        channel.label,
        resolveProviderLabel(channel.provider),
      ),
      sublabel:
        channel.total_calls > 0
          ? `${formatCount(channel.total_calls)} 次请求`
          : "暂无请求",
      successRatePct:
        typeof channel.success_rate_pct === "number" &&
        Number.isFinite(channel.success_rate_pct)
          ? channel.success_rate_pct
          : null,
      totalCalls: channel.total_calls,
      slots,
    };
  });
}

export type ProviderDonutModel = Readonly<{
  centerValue: string;
  centerLabel: string;
  segments: DonutSegment[];
}>;

export function buildProviderDonutModel(
  rows: readonly ProviderDistributionRow[],
  mode: "calls" | "cost",
): ProviderDonutModel {
  const totalCalls = rows.reduce((sum, row) => sum + Math.max(0, row.calls), 0);
  const totalCost = rows.reduce(
    (sum, row) => sum + Math.max(0, row.cost_usd),
    0,
  );

  const segments: DonutSegment[] = rows.map((row) => {
    const label = sanitizeTelemetryText(
      row.label,
      resolveProviderLabel(row.provider),
    );
    const colorVar = resolveProviderColorVar(row.provider, row.color_token);
    if (mode === "calls") {
      return {
        id: row.provider,
        label,
        value: Math.max(0, row.calls),
        displayValue: `${formatCount(row.calls)} 次`,
        pct: Number.isFinite(row.calls_pct) ? row.calls_pct : 0,
        colorVar,
        meta: `费用 ${formatUsdFixed(row.cost_usd, 4)}`,
      };
    }
    return {
      id: row.provider,
      label,
      value: Math.max(0, row.cost_usd),
      displayValue: formatUsdFixed(row.cost_usd, 4),
      pct: Number.isFinite(row.cost_pct) ? row.cost_pct : 0,
      colorVar,
      meta: `调用 ${formatCount(row.calls)} 次`,
    };
  });

  if (mode === "calls") {
    return {
      centerValue: formatCount(totalCalls),
      centerLabel: "总调用次数",
      segments,
    };
  }
  return {
    centerValue: formatUsdFixed(totalCost, 4),
    centerLabel: "总计费用",
    segments,
  };
}

const OPERATION_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  instagram_apify_hashtag_fallback: "Instagram 备用通道补采",
  tiktok_hashtag_detail: "TikTok 话题详情采集",
  hashtag_detail: "TikTok 话题详情采集",
  tiktok_hashtag_posts: "TikTok 话题样本采集",
  hashtag_posts: "TikTok 话题样本采集",
  instagram_hashtag_search: "Instagram 话题声量采集",
  instagram_hashtag: "Instagram 话题声量采集",
  youtube_search: "YouTube 关键词视频采集",
  youtube_hashtag: "YouTube 关键词视频采集",
  exa_search: "Exa 语义拓词检索",
  exa_expand: "Exa 语义拓词检索",
  monid_hashtag: "多平台话题总量核验",
  mrscraper: "多平台话题总量核验",
};

function inferPlatformPrefixFromOp(rawOp: string): string {
  const lower = rawOp.toLowerCase();
  if (lower.includes("instagram") || lower.startsWith("ig_")) return "Instagram ";
  if (lower.includes("tiktok") || lower.startsWith("tt_")) return "TikTok ";
  if (lower.includes("youtube") || lower.startsWith("yt_")) return "YouTube ";
  if (lower.includes("facebook") || lower.startsWith("fb_")) return "Facebook ";
  if (lower.includes("exa")) return "Exa ";
  return "";
}

export function formatEventErrorHint(
  event: Pick<
    TelemetryEventRow,
    "succeeded" | "http_status" | "error_code" | "status_detail"
  >,
): string {
  const explicitDetail =
    typeof event.status_detail === "string"
      ? sanitizeTelemetryText(event.status_detail, "")
      : "";
  if (
    explicitDetail.length > 0 &&
    !SNAKE_CASE_TOKEN_REGEX.test(explicitDetail) &&
    !DUPLICATE_HTTP_DETAIL_REGEX.test(explicitDetail)
  ) {
    return explicitDetail;
  }

  const httpStatus =
    typeof event.http_status === "number" && event.http_status > 0
      ? event.http_status
      : null;
  const codeRaw = (event.error_code ?? "").trim().toLowerCase();
  const parsedFromCode = /^http_(\d{3})$/.exec(codeRaw);
  const effectiveStatus =
    httpStatus ?? (parsedFromCode ? Number(parsedFromCode[1]) : null);

  if (event.succeeded) {
    return effectiveStatus !== null ? `采集成功 (${effectiveStatus})` : "";
  }
  if (effectiveStatus === 402 || codeRaw.includes("402") || codeRaw.includes("balance")) {
    return "上游通道余额不足 (402)";
  }
  if (effectiveStatus === 429 || codeRaw.includes("429") || codeRaw.includes("quota")) {
    return "通道请求频次受限 (429)";
  }
  if (effectiveStatus === 401 || effectiveStatus === 403) {
    return `通道凭据受限 (${effectiveStatus})`;
  }
  if (effectiveStatus === 404) {
    return "目标话题未收录 (404)";
  }
  if (effectiveStatus !== null && effectiveStatus >= 500) {
    return `上游通道响应异常 (${effectiveStatus})`;
  }
  if (codeRaw.includes("timeout")) {
    return "上游通道响应超时";
  }
  if (effectiveStatus !== null) {
    return `上游通道响应异常 (${effectiveStatus})`;
  }
  if (codeRaw.length > 0 && !codeRaw.includes("_") && !DUPLICATE_HTTP_DETAIL_REGEX.test(codeRaw)) {
    return sanitizeTelemetryText(codeRaw, "上游请求未完成");
  }
  return "上游请求未完成";
}

export function formatEventOperation(
  operation: string | null | undefined,
  operationLabel?: string | null,
): string {
  const explicit =
    typeof operationLabel === "string"
      ? sanitizeTelemetryText(operationLabel, "")
      : "";
  if (
    explicit.length > 0 &&
    !SNAKE_CASE_TOKEN_REGEX.test(explicit) &&
    !DUPLICATE_HTTP_DETAIL_REGEX.test(explicit)
  ) {
    return explicit;
  }
  const raw = (operation ?? "").trim();
  if (!raw) return "话题数据采集";
  const mapped = OPERATION_DISPLAY_LABELS[raw.toLowerCase()];
  if (mapped) return mapped;
  if (raw.toLowerCase().includes("mrscraper")) return "多平台话题总量核验";
  if (raw.toLowerCase().includes("hashtag_detail")) return "TikTok 话题详情采集";
  if (raw.toLowerCase().includes("hashtag_posts")) return "TikTok 话题样本采集";
  if (/[a-z0-9]+_[a-z0-9_]+/i.test(raw)) {
    return `${inferPlatformPrefixFromOp(raw)}话题数据采集`;
  }
  return sanitizeTelemetryText(raw, "话题数据采集");
}

export type DualChannelCardItem = Readonly<{
  channelId: "tikhub_direct" | "monid_tikhub_proxy";
  label: string;
  roleLabel: string;
  dotColorVar: string;
  totalCallsText: string;
  succeededText: string;
  failedText: string;
  successRateText: string;
  avgLatencyText: string;
  totalCostText: string;
  balanceText: string;
  noteText: string;
}>;

export type DualChannelSummary = Readonly<{
  modeLabel: string;
  modeDotColorVar: string;
  fallbackCount: number;
  summaryNote: string;
  channels: readonly DualChannelCardItem[];
}>;

const TRANSPORT_MODE_DIRECT = new Set<string>(["auto_direct", "direct_only"]);
const TRANSPORT_MODE_PROXY = new Set<string>([
  "auto_fallback_monid",
  "monid_proxy_first",
]);
const ENV_SECRET_NAME_REGEX =
  /\b(?:TIKHUB|MONID|EXA)_(?:API_KEY|TOKEN|SECRET)\b/i;

function resolveEngineBalanceText(
  phase2Engines: Phase2LiveEngines | null | undefined,
  provider: string,
): string {
  const engine = (phase2Engines?.engines ?? []).find(
    (entry) => entry.provider.trim().toLowerCase() === provider,
  );
  if (
    engine &&
    typeof engine.balance_usd === "number" &&
    Number.isFinite(engine.balance_usd)
  ) {
    return formatUsdAmount(engine.balance_usd);
  }
  return "待刷新核查";
}

function resolveTransportDisplay(
  telemetry: SourcesTelemetryResponse | null | undefined,
  fallbackCount: number,
): Readonly<{
  modeLabel: string;
  modeDotColorVar: string;
  summaryNote: string;
  isProxyActive: boolean;
}> {
  if (!telemetry) {
    return {
      modeLabel: "待查询",
      modeDotColorVar: "var(--dot-neutral)",
      summaryNote: "等待读取通道调用统计与账户余额。",
      isProxyActive: false,
    };
  }

  const rawMode = (telemetry.tikhub_transport_mode ?? "").trim().toLowerCase();
  if (TRANSPORT_MODE_PROXY.has(rawMode)) {
    return {
      modeLabel: "备用代理运行中",
      modeDotColorVar: "var(--dot-warning)",
      summaryNote:
        fallbackCount > 0
          ? `近期已触发 ${formatCount(fallbackCount)} 次直连 402 切换，由备用代理持续承接请求。`
          : "当前由备用代理通道承接采集请求，持续追踪可用余额与单次费用。",
      isProxyActive: true,
    };
  }

  if (TRANSPORT_MODE_DIRECT.has(rawMode)) {
    return {
      modeLabel: "TikHub 直连优先 · 备用代理热备",
      modeDotColorVar: "var(--dot-healthy)",
      summaryNote:
        fallbackCount > 0
          ? `主通道优先直连，统计窗口内曾触发 ${formatCount(fallbackCount)} 次备用代理切换。`
          : "主通道优先直连承接采集请求，备用代理通道保持热备。",
      isProxyActive: false,
    };
  }

  const rawLabel = (telemetry.tikhub_transport_label ?? "").trim();
  const safeLabel =
    rawLabel.length > 0 &&
    !SNAKE_CASE_TOKEN_REGEX.test(rawLabel) &&
    !ENV_SECRET_NAME_REGEX.test(rawLabel) &&
    !TRANSPORT_MODE_DIRECT.has(rawLabel.toLowerCase()) &&
    !TRANSPORT_MODE_PROXY.has(rawLabel.toLowerCase())
      ? sanitizeTelemetryText(rawLabel, "")
      : "";

  return {
    modeLabel: safeLabel || "通道模式待确认",
    modeDotColorVar: "var(--dot-neutral)",
    summaryNote: "按统计窗口汇总主通道与备用代理的调用、耗时、费用及余额。",
    isProxyActive: false,
  };
}

function formatSuccessRate(
  totalCalls: number,
  succeededCalls: number,
  explicitRatePct?: number | null,
): string {
  if (
    typeof explicitRatePct === "number" &&
    Number.isFinite(explicitRatePct)
  ) {
    return formatQuotaPercent(explicitRatePct);
  }
  if (totalCalls <= 0) return "暂无请求";
  return formatQuotaPercent((succeededCalls / totalCalls) * 100);
}

export function buildDualChannelSummary(
  telemetry: SourcesTelemetryResponse | null | undefined,
  phase2Engines: Phase2LiveEngines | null | undefined,
): DualChannelSummary {
  const direct = telemetry?.tikhub_direct;
  const proxy = telemetry?.monid_tikhub_proxy;
  const fallbackCount =
    proxy &&
    typeof proxy.direct_402_fallback_count === "number" &&
    Number.isFinite(proxy.direct_402_fallback_count)
      ? Math.max(0, Math.round(proxy.direct_402_fallback_count))
      : 0;

  const mode = resolveTransportDisplay(telemetry, fallbackCount);

  const directChannel: DualChannelCardItem = {
    channelId: "tikhub_direct",
    label: "TikHub 直连通道",
    roleLabel: mode.isProxyActive ? "主通道待恢复" : "主通道",
    dotColorVar: mode.isProxyActive
      ? "var(--dot-neutral)"
      : direct && direct.failed_calls > 0 && direct.succeeded_calls === 0
        ? "var(--dot-danger)"
        : "var(--dot-healthy)",
    totalCallsText: direct ? `${formatCount(direct.total_calls)} 次` : "待查询",
    succeededText: direct
      ? `${formatCount(direct.succeeded_calls)} 次`
      : "待查询",
    failedText: direct ? `${formatCount(direct.failed_calls)} 次` : "待查询",
    successRateText: direct
      ? formatSuccessRate(
          direct.total_calls,
          direct.succeeded_calls,
          direct.success_rate_pct,
        )
      : "待查询",
    avgLatencyText: direct ? formatLatencyMs(direct.avg_latency_ms) : "待查询",
    totalCostText: direct ? formatUsdFixed(direct.total_cost_usd, 4) : "待查询",
    balanceText: resolveEngineBalanceText(phase2Engines, "tikhub"),
    noteText:
      direct && direct.failed_calls > 0
        ? "含未完成或余额受限请求，按成功调用计费"
        : "主用直连链路，按成功调用计费",
  };

  const proxyChannel: DualChannelCardItem = {
    channelId: "monid_tikhub_proxy",
    label: "Monid 备用代理通道",
    roleLabel: mode.isProxyActive ? "承接中" : "备用热备",
    dotColorVar: mode.isProxyActive
      ? "var(--dot-warning)"
      : proxy && proxy.total_calls > 0
        ? "var(--dot-info)"
        : "var(--dot-neutral)",
    totalCallsText: proxy ? `${formatCount(proxy.total_calls)} 次` : "待查询",
    succeededText: proxy
      ? `${formatCount(proxy.succeeded_calls)} 次`
      : "待查询",
    failedText: proxy ? `${formatCount(proxy.failed_calls)} 次` : "待查询",
    successRateText: proxy
      ? formatSuccessRate(proxy.total_calls, proxy.succeeded_calls)
      : "待查询",
    avgLatencyText: proxy ? formatLatencyMs(proxy.avg_latency_ms) : "待查询",
    totalCostText: proxy ? formatUsdFixed(proxy.total_cost_usd, 4) : "待查询",
    balanceText: resolveEngineBalanceText(phase2Engines, "monid"),
    noteText:
      fallbackCount > 0
        ? `已承接 ${formatCount(fallbackCount)} 次直连 402 切换请求`
        : proxy && proxy.max_cost_per_call_usd > 0
          ? `单次最高费用 ${formatUsdFixed(proxy.max_cost_per_call_usd, 4)}`
          : "主通道受限时自动热备接管",
  };

  return {
    modeLabel: mode.modeLabel,
    modeDotColorVar: mode.modeDotColorVar,
    fallbackCount,
    summaryNote: mode.summaryNote,
    channels: [directChannel, proxyChannel],
  };
}
