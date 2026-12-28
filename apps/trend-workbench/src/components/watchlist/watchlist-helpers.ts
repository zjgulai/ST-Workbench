import type {
  SchedulerRunResponse,
  TopicRadarItem,
  WorkspaceTopicCounts,
} from "../../lib/api/topic-radar.ts";
import {
  formatDataUpdatedAt,
  heatDeltaText,
  isCoreUsablePriority,
  normalizePlatformValue,
  resolveFreshnessStatus,
  resolveUsagePriority,
} from "../../lib/topic-radar.ts";

const SPARKLINE_BUCKETS = 12;

export function isActiveWatchlistItem(item: TopicRadarItem): boolean {
  return (
    item.status !== "archived" &&
    (item.usage_priority ?? "").trim() !== "不建议使用"
  );
}

export type SessionBatchRunRecord = Readonly<{
  id: string;
  ranAt: string;
  force: boolean;
  limit: number;
  processed: number;
  succeeded: number;
  failed: number;
}>;

export function toSessionBatchRunRecord(
  outcome: SchedulerRunResponse,
  force: boolean,
  limit: number,
): SessionBatchRunRecord {
  return {
    id: `${Date.now()}-${outcome.processed}`,
    ranAt: new Date().toISOString(),
    force,
    limit,
    processed: outcome.processed,
    succeeded: outcome.succeeded,
    failed: outcome.failed,
  };
}

export function formatLocalDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value.trim().length > 0 ? value : null;
  }
  const pad = (part: number): string => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatLastRefresh(item: TopicRadarItem): string {
  const formatted = formatDataUpdatedAt(item);
  return formatted === "待首次刷新" ? "待更新" : formatted;
}

export type FormatNextRefreshOptions = Readonly<{
  schedulerEnabled?: boolean;
  nowMs?: number;
}>;

export function formatNextRefresh(
  item: TopicRadarItem,
  options?: FormatNextRefreshOptions,
): string {
  if (!item.auto_update_enabled) return "已暂停自动";
  if (options?.schedulerEnabled === false) return "按需手动触发";
  if (!item.next_scheduled_at) return "按需手动触发";
  const nextMs = new Date(item.next_scheduled_at).getTime();
  const nowMs = options?.nowMs ?? Date.now();
  if (!Number.isFinite(nextMs) || nextMs <= nowMs) return "按需手动触发";
  return formatLocalDateTime(item.next_scheduled_at) ?? "按需手动触发";
}

export function freshnessNote(item: TopicRadarItem): string {
  const status = resolveFreshnessStatus(item);
  if (status === "fresh") return "时效正常";
  if (status === "stale") return "距上次刷新已超 24 小时";
  return "尚未采集基准值";
}

export const WATCHLIST_FRESHNESS_LABELS = {
  fresh: "24h 内新鲜",
  stale: "超期待补采",
  unevaluated: "待首次刷新",
} as const;

export function freshnessLabel(item: TopicRadarItem): string {
  const status = resolveFreshnessStatus(item);
  if (status === "fresh") return WATCHLIST_FRESHNESS_LABELS.fresh;
  if (status === "stale") return WATCHLIST_FRESHNESS_LABELS.stale;
  return WATCHLIST_FRESHNESS_LABELS.unevaluated;
}

export function formatWatchlistTrendWithUnit(
  trend: string,
  delta: number | null | undefined,
): string {
  const baseTrend = trend.trim() || "待观察";
  if (delta === null || delta === undefined || !Number.isFinite(delta)) {
    return baseTrend;
  }
  return `${baseTrend} · 热度 ${heatDeltaText(delta)}`;
}

export function freshnessDotVar(item: TopicRadarItem): string {
  const status = resolveFreshnessStatus(item);
  if (status === "fresh") return "var(--dot-healthy)";
  if (status === "stale") return "var(--dot-warning)";
  return "var(--dot-neutral)";
}

export function hasTrendData(item: TopicRadarItem): boolean {
  const rawTrend = item.heat_trend?.trim();
  const delta = item.heat_delta;
  return (
    (rawTrend !== undefined && rawTrend.length > 0) ||
    (delta !== null && delta !== undefined && Number.isFinite(delta))
  );
}

export type WatchlistKpiSummary = Readonly<{
  totalItems: number;
  monitoredCount: number;
  corePriorityCount: number;
  autoEligibleCount: number;
  autoEnabledCount: number;
  manualFbCount: number;
  freshCount: number;
  staleCount: number;
  pendingCount: number;
  dueRefreshCount: number;
}>;

export function buildWatchlistKpiSummary(
  items: readonly TopicRadarItem[],
  topicCounts?: WorkspaceTopicCounts | null,
): WatchlistKpiSummary {
  const activeItems = items.filter(isActiveWatchlistItem);
  const monitoredItems = activeItems.filter(
    (item) => item.status === "monitored",
  );

  let corePriorityCount = 0;
  for (const item of activeItems) {
    if (isCoreUsablePriority(resolveUsagePriority(item))) {
      corePriorityCount += 1;
    }
  }

  let autoEligibleCount = 0;
  let autoEnabledCount = 0;
  let manualFbCount = 0;
  let freshCount = 0;
  let staleCount = 0;
  let pendingCount = 0;

  for (const item of monitoredItems) {
    const isFb = normalizePlatformValue(item.platform) === "facebook";
    if (isFb) {
      manualFbCount += 1;
    } else {
      autoEligibleCount += 1;
      if (item.auto_update_enabled) autoEnabledCount += 1;
    }
    const freshness = resolveFreshnessStatus(item);
    if (freshness === "fresh") freshCount += 1;
    else if (freshness === "stale") staleCount += 1;
    else pendingCount += 1;
  }

  const dueRefreshCount = staleCount + pendingCount;
  const totalItems =
    typeof topicCounts?.active_total === "number" &&
    Number.isFinite(topicCounts.active_total)
      ? topicCounts.active_total
      : activeItems.length;
  const monitoredCount =
    typeof topicCounts?.retained_count === "number" &&
    Number.isFinite(topicCounts.retained_count)
      ? topicCounts.retained_count
      : monitoredItems.length;
  const resolvedAutoEnabled =
    typeof topicCounts?.monitored_count === "number" &&
    Number.isFinite(topicCounts.monitored_count)
      ? topicCounts.monitored_count
      : autoEnabledCount;

  return {
    totalItems,
    monitoredCount,
    corePriorityCount,
    autoEligibleCount,
    autoEnabledCount: resolvedAutoEnabled,
    manualFbCount,
    freshCount,
    staleCount,
    pendingCount,
    dueRefreshCount,
  };
}

function buildBucketSparkline(
  items: readonly TopicRadarItem[],
  pickIso: (item: TopicRadarItem) => string | null | undefined,
): number[] {
  const empty = Array.from({ length: SPARKLINE_BUCKETS }, () => 0);
  const timestamps: number[] = [];
  for (const item of items) {
    const raw = pickIso(item);
    if (!raw) continue;
    const ms = new Date(raw).getTime();
    if (Number.isFinite(ms)) timestamps.push(ms);
  }
  if (timestamps.length < 2) return empty;
  const minMs = Math.min(...timestamps);
  const maxMs = Math.max(...timestamps);
  const span = maxMs - minMs;
  if (span <= 0) return empty;
  const buckets = new Array<number>(SPARKLINE_BUCKETS).fill(0);
  for (const ts of timestamps) {
    const ratio = (ts - minMs) / span;
    const idx = Math.min(
      SPARKLINE_BUCKETS - 1,
      Math.max(0, Math.floor(ratio * SPARKLINE_BUCKETS)),
    );
    buckets[idx] += 1;
  }
  return buckets.filter((value) => value > 0).length >= 2 ? buckets : empty;
}

export type WatchlistSparklines = Readonly<{
  monitored: readonly number[];
  autoEnabled: readonly number[];
  dueRefresh: readonly number[];
}>;

export function buildWatchlistSparklines(
  items: readonly TopicRadarItem[],
): WatchlistSparklines {
  const monitoredItems = items.filter(
    (item) => isActiveWatchlistItem(item) && item.status === "monitored",
  );
  const autoItems = monitoredItems.filter(
    (item) =>
      normalizePlatformValue(item.platform) !== "facebook" &&
      item.auto_update_enabled,
  );
  const dueItems = monitoredItems.filter(
    (item) => resolveFreshnessStatus(item) !== "fresh",
  );
  return {
    monitored: buildBucketSparkline(
      monitoredItems,
      (item) => item.updated_at || item.created_at,
    ),
    autoEnabled: buildBucketSparkline(
      autoItems,
      (item) => item.last_collected_at || item.updated_at,
    ),
    dueRefresh: buildBucketSparkline(
      dueItems,
      (item) => item.last_collected_at || item.updated_at || item.created_at,
    ),
  };
}
