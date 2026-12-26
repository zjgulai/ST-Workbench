import type {
  SchedulerRunResponse,
  TopicRadarItem,
} from "@/lib/api/topic-radar";
import {
  formatDataUpdatedAt,
  isCoreUsablePriority,
  normalizePlatformValue,
  resolveFreshnessStatus,
  resolveUsagePriority,
} from "@/lib/topic-radar";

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

export function formatNextRefresh(item: TopicRadarItem): string {
  return formatLocalDateTime(item.next_scheduled_at) ?? "待更新";
}

export function freshnessNote(item: TopicRadarItem): string {
  const status = resolveFreshnessStatus(item);
  if (status === "fresh") return "24 小时内已刷新";
  if (status === "stale") return "超过 24 小时未刷新";
  return "尚未完成首次刷新";
}

export function freshnessLabel(item: TopicRadarItem): string {
  const status = resolveFreshnessStatus(item);
  if (status === "fresh") return "今日鲜度正常";
  if (status === "stale") return "超过 24 小时";
  return "待首次刷新";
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
}>;

export function buildWatchlistKpiSummary(
  items: readonly TopicRadarItem[],
): WatchlistKpiSummary {
  let monitoredCount = 0;
  let corePriorityCount = 0;
  let autoEligibleCount = 0;
  let autoEnabledCount = 0;
  let manualFbCount = 0;
  let freshCount = 0;
  let staleCount = 0;
  let pendingCount = 0;

  for (const item of items) {
    if (item.status === "monitored") monitoredCount += 1;
    if (
      item.status !== "archived" &&
      isCoreUsablePriority(resolveUsagePriority(item))
    ) {
      corePriorityCount += 1;
    }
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

  return {
    totalItems: items.length,
    monitoredCount,
    corePriorityCount,
    autoEligibleCount,
    autoEnabledCount,
    manualFbCount,
    freshCount,
    staleCount,
    pendingCount,
  };
}
