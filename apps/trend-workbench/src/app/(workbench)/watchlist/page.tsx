"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { CalendarClock, Play } from "lucide-react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Icon,
  RefreshCw,
  Search,
} from "@/components/ui/icon";
import {
  formatWatchlistBatchFeedback,
  getColumnAriaSort,
  nextTableSortState,
  type TableSortDir,
} from "@/lib/interaction/table-sort";
import {
  batchUpdateTopicRadarAutoUpdate,
  batchUpdateTopicRadarStatus,
  fetchTopicRadarItems,
  fetchTopicRadarMeta,
  refreshTopicRadarItem,
  runTopicRadarScheduler,
  updateTopicRadarItem,
  type SchedulerRunResponse,
  type TopicRadarItem,
  type TopicRadarItemFilters,
} from "@/lib/api/topic-radar";
import { fetchSourcesTelemetry } from "@/lib/api/providers";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import {
  FRESHNESS_FILTER_OPTIONS,
  SORT_OPTIONS,
  dataOriginBadgeVariant,
  formatDataOrigin,
  formatHashtag,
  formatMeaning,
  formatPrimaryVolume,
  formatStatusLabel,
  heatDeltaText,
  isCoreUsablePriority,
  metaCountryOptions,
  metaOptionList,
  normalizePlatformValue,
  platformDisplay,
  resolveCountry,
  resolveDataOrigin,
  resolveHeatTrend,
  resolveStatCaliber,
  resolveUsagePriority,
} from "@/lib/topic-radar";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import { VolumeDeltaPulse } from "@/components/powertools";
import { SpringSegmentedTabs } from "@/components/ui/SpringSegmentedTabs";
import { PageHeader } from "@/components/ui/page-header";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip } from "@/components/ui/form-controls";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { WatchlistBatchHistory } from "@/components/watchlist/watchlist-batch-history";
import {
  buildWatchlistKpiSummary,
  formatLastRefresh,
  formatNextRefresh,
  formatWatchlistTrendWithUnit,
  freshnessDotVar,
  freshnessLabel,
  freshnessNote,
  hasTrendData,
  toSessionBatchRunRecord,
  type SessionBatchRunRecord,
} from "@/components/watchlist/watchlist-helpers";

type WatchlistTab = "monitored" | "p0p1" | "all";
type WatchlistSortColumn = "primary_volume" | "freshness" | "updated_at";

const PLATFORM_FILTER_FALLBACK = [
  "instagram",
  "tiktok",
  "youtube",
  "facebook",
] as const;

const PLATFORM_FALLBACK_LABELS: Readonly<Record<string, string>> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  facebook: "Facebook",
};

const ORIGIN_DOT_VARS: Readonly<Record<"success" | "info" | "neutral", string>> = {
  success: "var(--dot-healthy)",
  info: "var(--dot-info)",
  neutral: "var(--dot-neutral)",
};

const AUTO_TOGGLE_DEBOUNCE_MS = 180;

type VolumePulseEntry = Readonly<{
  delta: number | null;
  key: number;
}>;

export default function WatchlistPage() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<WatchlistTab>("monitored");
  const [qInput, setQInput] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [countryFilter, setCountryFilter] = useState("");
  const [platformFilter, setPlatformFilter] = useState("");
  const [freshnessFilter, setFreshnessFilter] = useState("");
  const [sort, setSort] = useState("default");
  const [sortBy, setSortBy] = useState<string>("default");
  const [sortDir, setSortDir] = useState<TableSortDir | undefined>(undefined);
  const [sortColumn, setSortColumn] = useState<WatchlistSortColumn | null>(null);
  const [autoOnly, setAutoOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [optimisticAutoMap, setOptimisticAutoMap] = useState<
    Record<string, boolean>
  >({});
  const [pendingAutoIds, setPendingAutoIds] = useState<Record<string, boolean>>(
    {},
  );
  const debounceTimersRef = useRef<Map<string, number>>(new Map());
  const baselineAutoRef = useRef<Map<string, boolean>>(new Map());

  const [volumePulseMap, setVolumePulseMap] = useState<
    Record<string, VolumePulseEntry>
  >({});
  const [refreshingItemId, setRefreshingItemId] = useState<string | null>(null);

  const [showScheduler, setShowScheduler] = useState(false);
  const [schedulerForce, setSchedulerForce] = useState(false);
  const [schedulerLimit, setSchedulerLimit] = useState<number>(4);
  const [schedulerResult, setSchedulerResult] =
    useState<SchedulerRunResponse | null>(null);
  const [schedulerError, setSchedulerError] = useState<string | null>(null);
  const [sessionBatchRuns, setSessionBatchRuns] = useState<
    SessionBatchRunRecord[]
  >([]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQ(qInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [qInput]);

  useEffect(() => {
    setSelectedIds([]);
  }, [activeTab, countryFilter, platformFilter, freshnessFilter, debouncedQ]);

  useEffect(() => {
    const timers = debounceTimersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  const metaQuery = useQuery({
    queryKey: ["topic-radar", "meta"],
    queryFn: fetchTopicRadarMeta,
  });

  const workspaceItemsQuery = useQuery({
    queryKey: ["topic-radar", "watchlist-workspace"],
    queryFn: () => fetchTopicRadarItems({ limit: 500, sort: "priority_desc" }),
  });

  const telemetryQuery = useQuery({
    queryKey: ["trend-workbench", "sources", "telemetry", 7, 1],
    queryFn: () => fetchSourcesTelemetry(7, 1),
  });

  const listFilters = useMemo<TopicRadarItemFilters>(() => {
    const base: TopicRadarItemFilters = {
      country_code: countryFilter || undefined,
      platform: platformFilter || undefined,
      freshness_status: freshnessFilter || undefined,
      q: debouncedQ || undefined,
      sort: sortDir ? undefined : sort === "default" ? undefined : sort,
      sort_by: sortBy && sortBy !== "default" ? sortBy : undefined,
      sort_dir: sortDir,
    };
    if (activeTab === "monitored") {
      return { ...base, status: "monitored", limit: 200, offset: 0 };
    }
    if (activeTab === "all") {
      return { ...base, limit: 200, offset: 0 };
    }
    return { ...base, limit: 500, offset: 0 };
  }, [
    activeTab,
    countryFilter,
    platformFilter,
    freshnessFilter,
    debouncedQ,
    sort,
    sortBy,
    sortDir,
  ]);

  const listKey = JSON.stringify(listFilters);

  const listQuery = useQuery({
    queryKey: ["topic-radar", "watchlist-list", listKey],
    queryFn: () => fetchTopicRadarItems(listFilters),
  });

  const displayItems = useMemo(() => {
    const raw = listQuery.data?.items ?? [];
    return raw.filter((item) => {
      if (
        activeTab === "p0p1" &&
        (!isCoreUsablePriority(resolveUsagePriority(item)) ||
          item.status === "archived")
      ) {
        return false;
      }
      if (autoOnly) {
        const effectiveAuto =
          optimisticAutoMap[item.id] ?? item.auto_update_enabled;
        if (
          !effectiveAuto ||
          normalizePlatformValue(item.platform) === "facebook"
        ) {
          return false;
        }
      }
      return true;
    });
  }, [listQuery.data, activeTab, autoOnly, optimisticAutoMap]);

  const workspaceItems = useMemo(
    () => workspaceItemsQuery.data?.items ?? [],
    [workspaceItemsQuery.data],
  );

  const kpi = useMemo(
    () =>
      buildWatchlistKpiSummary(
        workspaceItems,
        workspaceItemsQuery.data?.topic_counts,
      ),
    [workspaceItems, workspaceItemsQuery.data?.topic_counts],
  );

  const heroTelemetry = telemetryQuery.data?.hero_kpis;
  const remainingQuota = heroTelemetry
    ? Math.max(0, heroTelemetry.daily_call_cap - heroTelemetry.today_total_calls)
    : null;
  const isSummaryLoading =
    workspaceItemsQuery.isLoading || telemetryQuery.isLoading;

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["topic-radar"] });
    void queryClient.invalidateQueries({ queryKey: ["overview-probes"] });
  };

  const autoUpdateMutation = useMutation({
    mutationFn: ({ ids, enabled }: { ids: string[]; enabled: boolean }) =>
      batchUpdateTopicRadarAutoUpdate(ids, enabled),
    onSuccess: (updated, variables) => {
      setActionError(null);
      setFeedback(
        `已${variables.enabled ? "恢复" : "暂停"} ${updated.length} 条词条的每日定时刷新（Facebook 词条保持手工维护）`,
      );
      setSelectedIds([]);
      invalidateAll();
    },
    onError: (error) => {
      setFeedback(null);
      setActionError(getErrorMessage(error));
    },
  });

  const batchStatusMutation = useMutation({
    mutationFn: ({ ids, status }: { ids: string[]; status: string }) =>
      batchUpdateTopicRadarStatus(ids, status),
    onSuccess: (updated, variables) => {
      setActionError(null);
      setFeedback(
        `已将 ${updated.length} 条词条设为「${formatStatusLabel(variables.status)}」`,
      );
      setSelectedIds([]);
      invalidateAll();
    },
    onError: (error) => {
      setFeedback(null);
      setActionError(getErrorMessage(error));
    },
  });

  const updateItemMutation = useMutation({
    mutationFn: ({
      itemId,
      auto_update_enabled,
    }: {
      itemId: string;
      auto_update_enabled: boolean;
    }) => updateTopicRadarItem(itemId, { auto_update_enabled }),
    onSuccess: (updated, variables) => {
      baselineAutoRef.current.delete(variables.itemId);
      setPendingAutoIds((prev) => {
        const next = { ...prev };
        delete next[variables.itemId];
        return next;
      });
      setOptimisticAutoMap((prev) => {
        const next = { ...prev };
        delete next[variables.itemId];
        return next;
      });
      setActionError(null);
      setFeedback(
        `已${updated.auto_update_enabled ? "恢复" : "暂停"} ${sanitizeDisplayText(formatHashtag(updated.hashtag_display ?? updated.keyword))} 的每日定时刷新`,
      );
      invalidateAll();
    },
    onError: (error, variables) => {
      const rollback = baselineAutoRef.current.get(variables.itemId);
      baselineAutoRef.current.delete(variables.itemId);
      setPendingAutoIds((prev) => {
        const next = { ...prev };
        delete next[variables.itemId];
        return next;
      });
      setOptimisticAutoMap((prev) => {
        const next = { ...prev };
        delete next[variables.itemId];
        return next;
      });
      setFeedback(null);
      setActionError(
        `自动更新状态切换失败，已回滚为「${rollback ? "每日自动" : "已暂停"}」：${getErrorMessage(error)}`,
      );
    },
  });

  const refreshItemMutation = useMutation({
    mutationFn: (item: TopicRadarItem) => {
      setRefreshingItemId(item.id);
      return refreshTopicRadarItem(item.id);
    },
    onSuccess: (outcome, item) => {
      setRefreshingItemId(null);
      const outcomeExt = outcome as typeof outcome & {
        previous_primary_volume?: number | null;
        volume_delta?: number | null;
      };
      const computedDelta =
        typeof outcomeExt.volume_delta === "number" &&
        Number.isFinite(outcomeExt.volume_delta)
          ? outcomeExt.volume_delta
          : typeof outcomeExt.previous_primary_volume === "number" &&
              typeof outcome.item.primary_volume === "number"
            ? outcome.item.primary_volume - outcomeExt.previous_primary_volume
            : typeof item.primary_volume === "number" &&
                typeof outcome.item.primary_volume === "number"
              ? outcome.item.primary_volume - item.primary_volume
              : null;

      setVolumePulseMap((prev) => ({
        ...prev,
        [outcome.item.id]: {
          delta: computedDelta,
          key: (prev[outcome.item.id]?.key ?? 0) + 1,
        },
      }));
      setActionError(null);
      setFeedback(
        `已完成 ${sanitizeDisplayText(formatHashtag(outcome.item.hashtag_display ?? outcome.item.keyword))} 刷新：热度变化 ${heatDeltaText(outcome.item.heat_delta)}，当前趋势 ${formatWatchlistTrendWithUnit(resolveHeatTrend(outcome.item), outcome.item.heat_delta)}`,
      );
      invalidateAll();
    },
    onError: (error) => {
      setRefreshingItemId(null);
      setFeedback(null);
      setActionError(getErrorMessage(error));
    },
  });

  const schedulerMutation = useMutation({
    mutationFn: (override?: { force?: boolean; limit?: number }) => {
      const requestedLimit = override?.limit ?? schedulerLimit;
      const safeLimit = Number.isFinite(requestedLimit)
        ? Math.max(1, Math.min(500, requestedLimit))
        : 4;
      const effectiveForce = override?.force ?? schedulerForce;
      return runTopicRadarScheduler({
        force: effectiveForce,
        limit: safeLimit,
        max_items: safeLimit,
      });
    },
    onSuccess: (outcome, override) => {
      const requestedLimit = override?.limit ?? schedulerLimit;
      const safeLimit = Number.isFinite(requestedLimit)
        ? Math.max(1, Math.min(500, requestedLimit))
        : 4;
      const effectiveForce = override?.force ?? schedulerForce;
      const formatted = formatWatchlistBatchFeedback(outcome);
      setSchedulerResult(outcome);
      setSchedulerError(null);
      setActionError(null);
      setSessionBatchRuns((prev) => [
        toSessionBatchRunRecord(outcome, effectiveForce, safeLimit),
        ...prev.slice(0, 19),
      ]);
      setFeedback(formatted.banner);
      invalidateAll();
    },
    onError: (error) => {
      setSchedulerResult(null);
      setSchedulerError(getErrorMessage(error));
      setActionError(getErrorMessage(error));
    },
  });

  function handleToggleWatchlistSort(column: WatchlistSortColumn): void {
    const next = nextTableSortState(
      { sortBy: sortColumn ?? "default", sortDir },
      column,
    );
    if (next.sortDir) {
      setSortColumn(column);
      setSortBy(column === "freshness" ? "updated_at" : column);
      setSortDir(next.sortDir);
    } else {
      setSortColumn(null);
      setSort("default");
      setSortBy("default");
      setSortDir(undefined);
    }
  }

  const countryOptions = useMemo(
    () => metaCountryOptions(metaQuery.data),
    [metaQuery.data],
  );
  const platformOptions = useMemo(
    () =>
      metaOptionList(metaQuery.data, "platforms", PLATFORM_FILTER_FALLBACK).map(
        (option) => ({
          value: option.value,
          label:
            option.label === option.value
              ? (PLATFORM_FALLBACK_LABELS[option.value.toLowerCase()] ??
                option.label)
              : option.label,
        }),
      ),
    [metaQuery.data],
  );

  const meta = metaQuery.data;
  const allVisibleSelected =
    displayItems.length > 0 &&
    displayItems.every((item) => selectedIds.includes(item.id));

  function toggleSelection(itemId: string): void {
    setSelectedIds((prev) =>
      prev.includes(itemId)
        ? prev.filter((id) => id !== itemId)
        : [...prev, itemId],
    );
  }

  function handleBulkAutoUpdate(enabled: boolean): void {
    setActionError(null);
    const selectedItems = displayItems.filter((item) =>
      selectedIds.includes(item.id),
    );
    const eligible = selectedItems.filter(
      (item) => normalizePlatformValue(item.platform) !== "facebook",
    );
    const skippedFb = selectedItems.length - eligible.length;
    if (eligible.length === 0) {
      setActionError(
        selectedItems.length > 0
          ? "所选词条均为 Facebook 手工维护词条，不支持自动刷新"
          : "请先勾选至少一条词条",
      );
      return;
    }
    if (skippedFb > 0 && enabled) {
      setFeedback(
        `已跳过 ${skippedFb} 条 Facebook 手工维护词条，仅对其余 ${eligible.length} 条恢复每日定时刷新`,
      );
    }
    autoUpdateMutation.mutate({
      ids: eligible.map((item) => item.id),
      enabled,
    });
  }

  function handleBulkStatus(status: string): void {
    setActionError(null);
    if (selectedIds.length === 0) {
      setActionError("请先勾选至少一条词条");
      return;
    }
    batchStatusMutation.mutate({ ids: selectedIds, status });
  }

  function handleToggleAutoUpdate(item: TopicRadarItem): void {
    if (normalizePlatformValue(item.platform) === "facebook") return;
    if (!baselineAutoRef.current.has(item.id)) {
      baselineAutoRef.current.set(item.id, item.auto_update_enabled);
    }
    const currentEffective =
      optimisticAutoMap[item.id] ?? item.auto_update_enabled;
    const nextEnabled = !currentEffective;

    setOptimisticAutoMap((prev) => ({ ...prev, [item.id]: nextEnabled }));

    const prevTimer = debounceTimersRef.current.get(item.id);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
    }

    const timerId = window.setTimeout(() => {
      debounceTimersRef.current.delete(item.id);
      const baseline = baselineAutoRef.current.get(item.id);
      if (baseline === nextEnabled) {
        baselineAutoRef.current.delete(item.id);
        setOptimisticAutoMap((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
        return;
      }
      setPendingAutoIds((prev) => ({ ...prev, [item.id]: true }));
      updateItemMutation.mutate({
        itemId: item.id,
        auto_update_enabled: nextEnabled,
      });
    }, AUTO_TOGGLE_DEBOUNCE_MS);

    debounceTimersRef.current.set(item.id, timerId);
  }

  const tabItems = useMemo(
    () => [
      {
        id: "monitored",
        label: "重点监测",
        badge: workspaceItemsQuery.isLoading ? undefined : kpi.monitoredCount,
      },
      {
        id: "p0p1",
        label: "P0/P1 核心词",
        badge: workspaceItemsQuery.isLoading
          ? undefined
          : kpi.corePriorityCount,
      },
      {
        id: "all",
        label: "全部词条",
        badge: workspaceItemsQuery.isLoading ? undefined : kpi.totalItems,
      },
    ],
    [
      workspaceItemsQuery.isLoading,
      kpi.monitoredCount,
      kpi.corePriorityCount,
      kpi.totalItems,
    ],
  );

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <PageHeader
        compact
        className="pb-1"
        title="定时更新管理"
        inlineTabs={
          <SpringSegmentedTabs
            size="sm"
            ariaLabel="定时更新清单切换"
            value={activeTab}
            onValueChange={(id) => setActiveTab(id as WatchlistTab)}
            items={tabItems}
          />
        }
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label="单次补采条数"
              value={schedulerLimit}
              onChange={(event) =>
                setSchedulerLimit(Number(event.target.value))
              }
              className="h-[32px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-[12px] leading-[18px] text-[var(--text-primary)]"
            >
              <option value={4}>4 条（快速批）</option>
              <option value={8}>8 条</option>
              {schedulerLimit !== 4 && schedulerLimit !== 8 ? (
                <option value={schedulerLimit}>
                  {schedulerLimit} 条（自定义）
                </option>
              ) : null}
            </select>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={schedulerMutation.isPending}
              onClick={() =>
                schedulerMutation.mutate({
                  force: false,
                  limit: schedulerLimit,
                })
              }
              className="whitespace-nowrap disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
            >
              <Icon
                icon={schedulerMutation.isPending ? RefreshCw : Play}
                size={14}
                className={
                  schedulerMutation.isPending ? "animate-spin" : undefined
                }
              />
              立即补采监测词
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                setSchedulerError(null);
                setSchedulerResult(null);
                setShowScheduler(true);
              }}
              className="whitespace-nowrap"
            >
              <Icon icon={CalendarClock} size={14} />
              批量刷新
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                void workspaceItemsQuery.refetch();
                void listQuery.refetch();
                void metaQuery.refetch();
                void telemetryQuery.refetch();
              }}
              disabled={listQuery.isFetching}
              className="whitespace-nowrap disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
            >
              <Icon
                icon={RefreshCw}
                size={14}
                className={listQuery.isFetching ? "animate-spin" : undefined}
              />
              {listQuery.isFetching ? "读取中" : "刷新列表"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => router.push("/topic-radar?view=candidates")}
              className="whitespace-nowrap"
            >
              去 Hashtag 词库
            </Button>
          </div>
        }
      />

      {feedback ? (
        <p
          role="status"
          className="rounded-[10px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1.5 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
        >
          {feedback}
        </p>
      ) : null}
      {actionError ? (
        <p
          role="alert"
          className="rounded-[10px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-1.5 text-[12px] leading-[18px] text-[var(--danger-fg)]"
        >
          {actionError}
        </p>
      ) : null}

      <section
        aria-label="重点监测核心指标"
        data-testid="watchlist-summary-strip"
        aria-busy={isSummaryLoading ? "true" : undefined}
        className="flex min-h-[26px] flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-0.5 text-[12px] leading-[16px]"
      >
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              aria-hidden="true"
              className="status-dot"
              style={{ backgroundColor: "var(--dot-brand)" }}
            />
            <span>日更监测中</span>
            {workspaceItemsQuery.isLoading ? (
              <span
                aria-hidden="true"
                className="skeleton-metric inline-block h-[16px] w-10 rounded-[4px] bg-[var(--bg-subtle)]"
              />
            ) : (
              <strong className="font-semibold tabular-nums text-[var(--text-primary)]">
                {kpi.autoEnabledCount}
              </strong>
            )}
            <span>词</span>
          </span>

          <span aria-hidden="true" className="text-[var(--text-muted)]">
            ·
          </span>

          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              aria-hidden="true"
              className="status-dot"
              style={{ backgroundColor: "var(--dot-healthy)" }}
            />
            <span>24h 内新鲜</span>
            {workspaceItemsQuery.isLoading ? (
              <span
                aria-hidden="true"
                className="skeleton-metric inline-block h-[16px] w-10 rounded-[4px] bg-[var(--bg-subtle)]"
              />
            ) : (
              <strong className="font-semibold tabular-nums text-[var(--text-primary)]">
                {kpi.freshCount}
              </strong>
            )}
            <span>词</span>
          </span>

          <span aria-hidden="true" className="text-[var(--text-muted)]">
            ·
          </span>

          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              aria-hidden="true"
              className="status-dot"
              style={{ backgroundColor: "var(--dot-warning)" }}
            />
            <span>超期待补采</span>
            {workspaceItemsQuery.isLoading ? (
              <span
                aria-hidden="true"
                className="skeleton-metric inline-block h-[16px] w-10 rounded-[4px] bg-[var(--bg-subtle)]"
              />
            ) : (
              <strong className="font-semibold tabular-nums text-[var(--text-primary)]">
                {kpi.dueRefreshCount}
              </strong>
            )}
            <span>词</span>
          </span>

          <span aria-hidden="true" className="text-[var(--text-muted)]">
            ·
          </span>

          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              aria-hidden="true"
              className="status-dot"
              style={{
                backgroundColor:
                  remainingQuota !== null && remainingQuota > 0
                    ? "var(--dot-info)"
                    : "var(--dot-neutral)",
              }}
            />
            <span>今日剩余额度</span>
            {telemetryQuery.isLoading ? (
              <span
                aria-hidden="true"
                className="skeleton-metric inline-block h-[16px] w-10 rounded-[4px] bg-[var(--bg-subtle)]"
              />
            ) : remainingQuota !== null ? (
              <>
                <strong className="font-semibold tabular-nums text-[var(--text-primary)]">
                  {remainingQuota}
                </strong>
                <span>次</span>
              </>
            ) : (
              <span className="font-medium text-[var(--text-muted)]">
                待查询
              </span>
            )}
          </span>
        </div>

        <span className="shrink-0 text-[11px] leading-[16px] text-[var(--text-muted)]">
          每 {meta?.auto_update_interval_hours ?? 24}h 周期 · FB 手工维护
        </span>
      </section>

      <section
        aria-label="定时更新筛选与批量操作"
        className="flex flex-wrap items-center justify-between gap-1.5"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <div className="relative flex h-[28px] min-w-[200px] max-w-[260px] flex-1 items-center rounded-full bg-[var(--bg-search-pill)] px-3">
            <Icon
              icon={Search}
              size={13}
              className="shrink-0 text-[var(--text-muted)]"
            />
            <input
              type="search"
              value={qInput}
              onChange={(event) => setQInput(event.target.value)}
              placeholder="搜索 Hashtag、释义或负责人"
              aria-label="搜索关键词 / 释义 / 负责人"
              className="h-[28px] w-full bg-transparent px-2 text-[12px] leading-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
          </div>

          <label
            className={
              autoOnly
                ? "inline-flex h-[28px] cursor-pointer select-none items-center gap-1.5 rounded-full border border-[var(--brand-primary)] bg-[var(--bg-icon-soft)] px-2.5 text-[12px] leading-[16px] font-medium whitespace-nowrap text-[var(--brand-primary)] transition-colors duration-[120ms]"
                : "inline-flex h-[28px] cursor-pointer select-none items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-[12px] leading-[16px] font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors duration-[120ms] hover:text-[var(--text-primary)]"
            }
          >
            <input
              type="checkbox"
              checked={autoOnly}
              onChange={(event) => setAutoOnly(event.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
            />
            <span>仅看已开启每日刷新</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="适用国家"
            value={countryFilter}
            onChange={(event) => setCountryFilter(event.target.value)}
            className="h-[28px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-[12px] leading-[16px] text-[var(--text-primary)]"
          >
            <option value="">全部国家</option>
            {countryOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="社媒平台"
            value={platformFilter}
            onChange={(event) => setPlatformFilter(event.target.value)}
            className="h-[28px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-[12px] leading-[16px] text-[var(--text-primary)]"
          >
            <option value="">全部平台</option>
            {platformOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="刷新时效"
            value={freshnessFilter}
            onChange={(event) => setFreshnessFilter(event.target.value)}
            className="h-[28px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-[12px] leading-[16px] text-[var(--text-primary)]"
          >
            <option value="">全部时效</option>
            {FRESHNESS_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="排序方式"
            value={sort}
            onChange={(event) => {
              const value = event.target.value;
              setSort(value);
              setSortColumn(null);
              setSortBy(value === "default" ? "default" : "");
              setSortDir(undefined);
            }}
            className="h-[28px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2.5 text-[12px] leading-[16px] text-[var(--text-primary)]"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={displayItems.length === 0 || allVisibleSelected}
            onClick={() => setSelectedIds(displayItems.map((item) => item.id))}
            className="h-[28px] min-h-[28px] rounded-full px-2.5 py-0 text-[12px] whitespace-nowrap disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
          >
            全选当前
          </Button>
          {selectedIds.length > 0 ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={autoUpdateMutation.isPending}
                onClick={() => handleBulkAutoUpdate(true)}
                className="h-[28px] min-h-[28px] rounded-full px-2.5 py-0 text-[12px] whitespace-nowrap disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
              >
                恢复日更 ({selectedIds.length})
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={autoUpdateMutation.isPending}
                onClick={() => handleBulkAutoUpdate(false)}
                className="h-[28px] min-h-[28px] rounded-full px-2.5 py-0 text-[12px] whitespace-nowrap disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
              >
                暂停日更
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={batchStatusMutation.isPending}
                onClick={() => handleBulkStatus("candidate")}
                className="h-[28px] min-h-[28px] rounded-full px-2.5 py-0 text-[12px] whitespace-nowrap disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
              >
                移回待筛
              </Button>
              <Button
                type="button"
                variant="tertiary"
                size="sm"
                onClick={() => setSelectedIds([])}
                className="h-[28px] min-h-[28px] rounded-full px-2 py-0 text-[12px] whitespace-nowrap"
              >
                清空选择
              </Button>
            </>
          ) : null}
        </div>
      </section>

      {listQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在读取监测列表"
          description="正在读取当前筛选下的重点监测词条与更新时效，请稍候。"
        />
      ) : null}

      {listQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(listQuery.error)}
          title="监测列表读取失败"
          description="无法读取定时更新词条；这不代表没有数据，请稍后重试。"
          details={getErrorMessage(listQuery.error)}
          onRetry={() => void listQuery.refetch()}
        />
      ) : null}

      {!listQuery.isLoading && !listQuery.isError && displayItems.length === 0 ? (
        <D10StateBoundary
          state="empty"
          title="当前筛选下暂无监测词条"
          description="可调整上方筛选条件，或前往 Hashtag 词库候选池将重点词条加入监测。"
          actionLabel="去待筛选候选词"
          onAction={() => router.push("/topic-radar?view=candidates")}
        />
      ) : null}

      {!listQuery.isLoading && !listQuery.isError && displayItems.length > 0 ? (
        <section
          aria-label="重点监测清单"
          className="powertools-card overflow-hidden"
        >
          <div className="max-h-[72vh] overflow-auto">
            <table className="w-full min-w-[920px] border-collapse text-left text-[13px] leading-[18px]">
              <thead className="sticky top-0 z-10 bg-[var(--bg-card)]">
                <tr className="border-b border-[var(--border-hairline)] text-[12px] leading-[16px] font-medium text-[var(--text-muted)]">
                  <th
                    scope="col"
                    className="sticky top-0 z-10 w-10 bg-[var(--bg-card)] px-3 py-1"
                  >
                    <input
                      type="checkbox"
                      aria-label="全选当前显示词条"
                      className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
                      checked={allVisibleSelected}
                      onChange={() =>
                        setSelectedIds(
                          allVisibleSelected
                            ? []
                            : displayItems.map((item) => item.id),
                        )
                      }
                    />
                  </th>
                  <th
                    scope="col"
                    className="sticky top-0 z-10 bg-[var(--bg-card)] px-3 py-1 font-medium"
                  >
                    Hashtag
                  </th>
                  {(
                    [
                      {
                        col: "primary_volume" as const,
                        label: "当前话题量",
                        align: "right" as const,
                      },
                      {
                        col: "freshness" as const,
                        label: "刷新时效",
                        align: "left" as const,
                      },
                      {
                        col: "updated_at" as const,
                        label: "上次更新时间",
                        align: "left" as const,
                      },
                    ] as const
                  ).map(({ col, label, align }) => {
                    const ariaSort = getColumnAriaSort(
                      { sortBy: sortColumn ?? "default", sortDir },
                      col,
                    );
                    return (
                      <th
                        key={col}
                        scope="col"
                        aria-sort={ariaSort}
                        className={
                          align === "right"
                            ? "sticky top-0 z-10 bg-[var(--bg-card)] px-3 py-1 text-right font-medium"
                            : "sticky top-0 z-10 bg-[var(--bg-card)] px-3 py-1 font-medium"
                        }
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleWatchlistSort(col)}
                          aria-label={`按${label}排序`}
                          className={
                            align === "right"
                              ? "ml-auto inline-flex items-center justify-end gap-1 font-medium text-inherit transition-colors duration-[120ms] hover:text-[var(--text-primary)]"
                              : "inline-flex items-center justify-start gap-1 font-medium text-inherit transition-colors duration-[120ms] hover:text-[var(--text-primary)]"
                          }
                        >
                          <span>{label}</span>
                          <Icon
                            icon={
                              ariaSort === "ascending"
                                ? ArrowUp
                                : ariaSort === "descending"
                                  ? ArrowDown
                                  : ArrowUpDown
                            }
                            size={12}
                            className={
                              ariaSort === "none"
                                ? "text-[var(--text-muted)]"
                                : "text-[var(--brand-primary)]"
                            }
                          />
                        </button>
                      </th>
                    );
                  })}
                  <th
                    scope="col"
                    className="sticky top-0 z-10 bg-[var(--bg-card)] px-3 py-1 font-medium"
                  >
                    自动更新状态
                  </th>
                  <th
                    scope="col"
                    className="sticky top-0 z-10 bg-[var(--bg-card)] px-3 py-1 text-right font-medium"
                  >
                    操作
                  </th>
                </tr>
              </thead>
              <tbody>
                {displayItems.map((item) => {
                  const isFb =
                    normalizePlatformValue(item.platform) === "facebook";
                  const tagText = sanitizeDisplayText(
                    formatHashtag(item.hashtag_display ?? item.keyword),
                  );
                  const meaning = sanitizeDisplayText(
                    formatMeaning(item.meaning_zh),
                  );
                  const origin = resolveDataOrigin(item);
                  const originVariant = dataOriginBadgeVariant(origin);
                  const originLabel = formatDataOrigin(origin);
                  const effectiveAuto =
                    optimisticAutoMap[item.id] ?? item.auto_update_enabled;
                  const isAutoPending = Boolean(pendingAutoIds[item.id]);
                  const isRefreshing =
                    refreshItemMutation.isPending &&
                    refreshingItemId === item.id;
                  const pulse = volumePulseMap[item.id];
                  const deltaValue =
                    pulse !== undefined
                      ? pulse.delta
                      : ((item as TopicRadarItem & { volume_delta?: number | null })
                          .volume_delta ?? null);
                  const originDotColor =
                    originVariant === "success" ||
                    originVariant === "info" ||
                    originVariant === "neutral"
                      ? ORIGIN_DOT_VARS[originVariant]
                      : "var(--dot-neutral)";

                  return (
                    <tr
                      key={item.id}
                      className="h-[46px] border-b border-[var(--border-subtle)] last:border-b-0"
                    >
                      <td className="px-3 py-1.5">
                        <input
                          type="checkbox"
                          aria-label={`选择 ${tagText}`}
                          className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
                          checked={selectedIds.includes(item.id)}
                          onChange={() => toggleSelection(item.id)}
                        />
                      </td>

                      <td className="px-3 py-1.5">
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[13px] font-medium text-[var(--text-primary)]">
                              {tagText}
                            </span>
                            <span className="text-[11px] leading-[15px] text-[var(--text-muted)]">
                              {platformDisplay(item.platform)} ·{" "}
                              {resolveCountry(item)}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[11px] leading-[15px] text-[var(--text-muted)]">
                              <span
                                aria-hidden="true"
                                className="status-dot"
                                style={{ backgroundColor: originDotColor }}
                              />
                              {originLabel}
                            </span>
                          </div>
                          {meaning && meaning !== "未标注" ? (
                            <p className="truncate text-[11px] leading-[15px] text-[var(--text-muted)]">
                              {meaning}
                            </p>
                          ) : null}
                        </div>
                      </td>

                      <td className="px-3 py-1.5 text-right">
                        <div className="num-stacked-cell">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <VolumeDeltaPulse
                              itemId={item.id}
                              delta={deltaValue}
                              pulseKey={pulse?.key}
                            />
                            <span className="font-semibold text-[var(--text-primary)]">
                              {formatPrimaryVolume(item)}
                            </span>
                          </div>
                          <span className="text-[11px] leading-[15px] text-[var(--text-muted)]">
                            {resolveStatCaliber(item)}
                            {hasTrendData(item)
                              ? ` · ${formatWatchlistTrendWithUnit(resolveHeatTrend(item), item.heat_delta)}`
                              : ""}
                          </span>
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-3 py-1.5">
                        <div className="flex flex-col gap-0.5">
                          <span className="inline-flex items-center gap-1.5 text-[12px] leading-[16px] text-[var(--text-primary)]">
                            <span
                              aria-hidden="true"
                              className="status-dot"
                              style={{ backgroundColor: freshnessDotVar(item) }}
                            />
                            <span>{freshnessLabel(item)}</span>
                          </span>
                          <span className="text-[11px] leading-[15px] text-[var(--text-muted)]">
                            {freshnessNote(item)}
                          </span>
                        </div>
                      </td>

                      <td className="tabular-nums whitespace-nowrap px-3 py-1.5">
                        <div className="flex flex-col gap-0.5">
                          <span className="text-[12px] leading-[16px] text-[var(--text-primary)]">
                            {formatLastRefresh(item)}
                          </span>
                          <span className="text-[11px] leading-[15px] text-[var(--text-muted)]">
                            下次：
                            {isFb
                              ? "手工维护"
                              : formatNextRefresh(item, {
                                  schedulerEnabled: meta?.scheduler_enabled,
                                })}
                          </span>
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-3 py-1.5">
                        {isFb ? (
                          <span className="text-[12px] leading-[16px] text-[var(--text-muted)]">
                            手工维护（不支持自动抓取）
                          </span>
                        ) : (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={effectiveAuto}
                            aria-label={`${tagText} 每日自动更新`}
                            disabled={isAutoPending}
                            onClick={() => handleToggleAutoUpdate(item)}
                            className={
                              effectiveAuto
                                ? "inline-flex min-h-[28px] items-center gap-1.5 rounded-[9999px] bg-[var(--success-bg)] px-2.5 py-0.5 text-[12px] leading-[16px] font-medium text-[var(--success-fg)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
                                : "inline-flex min-h-[28px] items-center gap-1.5 rounded-[9999px] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
                            }
                          >
                            <span
                              aria-hidden="true"
                              className="status-dot"
                              style={{
                                backgroundColor: effectiveAuto
                                  ? "var(--dot-healthy)"
                                  : "var(--dot-neutral)",
                              }}
                            />
                            <span>
                              {isAutoPending
                                ? "保存中"
                                : effectiveAuto
                                  ? "每日自动"
                                  : "已暂停"}
                            </span>
                          </button>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-3 py-1.5 text-right">
                        {isFb ? (
                          <span className="text-[12px] text-[var(--text-muted)]">
                            仅手工更新
                          </span>
                        ) : (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={refreshItemMutation.isPending}
                            onClick={() => refreshItemMutation.mutate(item)}
                            className="min-h-[28px] py-0.5 disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
                          >
                            <Icon
                              icon={RefreshCw}
                              size={13}
                              className={isRefreshing ? "animate-spin" : undefined}
                            />
                            {isRefreshing ? "刷新中" : "立即刷新"}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <WatchlistBatchHistory runs={sessionBatchRuns} />

      <OverlayPanel
        open={showScheduler}
        onClose={() => setShowScheduler(false)}
        title="批量刷新词条"
        description="对已开启每日定时刷新且非 Facebook 的词条执行一次刷新，并重新计算热度趋势。"
        widthClassName="max-w-[760px]"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowScheduler(false)}
            >
              关闭
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={schedulerMutation.isPending}
              onClick={() => schedulerMutation.mutate(undefined)}
              className="disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
            >
              <Icon
                icon={schedulerMutation.isPending ? RefreshCw : Play}
                size={14}
                className={
                  schedulerMutation.isPending ? "animate-spin" : undefined
                }
              />
              {schedulerMutation.isPending ? "正在刷新" : "开始批量刷新"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <section className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
                  快捷步长
                </span>
                <select
                  aria-label="弹窗单次补采条数"
                  value={schedulerLimit}
                  onChange={(event) =>
                    setSchedulerLimit(Number(event.target.value))
                  }
                  className="h-[32px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-[12px] leading-[18px] text-[var(--text-primary)]"
                >
                  <option value={4}>4 条（快速批）</option>
                  <option value={8}>8 条</option>
                  {schedulerLimit !== 4 && schedulerLimit !== 8 ? (
                    <option value={schedulerLimit}>
                      {schedulerLimit} 条（自定义）
                    </option>
                  ) : null}
                </select>
              </div>
              <InputField
                label="单次最多刷新条数"
                type="number"
                min={1}
                max={500}
                value={schedulerLimit}
                hint="默认每次优先补采 4 条，允许范围 1 到 500 条"
                onChange={(event) =>
                  setSchedulerLimit(Number(event.target.value))
                }
              />
            </div>
            <div className="flex flex-col justify-end gap-1.5">
              <CheckboxChip
                label="忽略预定时间，立即强制刷新"
                checked={schedulerForce}
                onChange={setSchedulerForce}
              />
              <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                未勾选时只刷新已到期的词条；Facebook 词条始终不参与自动刷新。
              </p>
            </div>
          </section>

          {schedulerError ? (
            <p
              role="alert"
              className="rounded-[10px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
            >
              {schedulerError}
            </p>
          ) : null}

          {schedulerResult ? (
            <section className="flex flex-col gap-2 text-[12px] leading-[18px]">
              <p className="font-medium tabular-nums text-[var(--text-primary)]">
                {formatWatchlistBatchFeedback(schedulerResult).modalSummary}
              </p>
              <p className="tabular-nums text-[var(--text-secondary)]">
                {formatWatchlistBatchFeedback(schedulerResult).modalProgress}
              </p>
              {schedulerResult.results.length > 0 ? (
                <ul className="flex max-h-[260px] flex-col divide-y divide-[var(--border-subtle)] overflow-y-auto">
                  {schedulerResult.results.map((entry) => (
                    <li
                      key={`${entry.item_id}-${entry.task_run_id ?? "run"}`}
                      className="flex flex-wrap items-center gap-2 py-1.5"
                    >
                      <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)]">
                        <span
                          aria-hidden="true"
                          className="status-dot"
                          style={{
                            backgroundColor: entry.error
                              ? "var(--dot-danger)"
                              : entry.status === "success"
                                ? "var(--dot-healthy)"
                                : "var(--dot-neutral)",
                          }}
                        />
                        {entry.error
                          ? "失败"
                          : entry.status === "success"
                            ? "成功"
                            : "已处理"}
                      </span>
                      <span className="font-medium text-[var(--text-primary)]">
                        {sanitizeDisplayText(formatHashtag(entry.keyword))}
                      </span>
                      <span className="text-[var(--text-muted)]">
                        {platformDisplay(entry.platform)}
                      </span>
                      {entry.error ? (
                        <span className="text-[var(--danger-fg)]">
                          {sanitizeDisplayText(entry.error)}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[var(--text-muted)]">
                  当前没有到期或匹配的词条；可勾选立即强制刷新，或先在列表恢复自动更新。
                </p>
              )}
            </section>
          ) : null}
        </div>
      </OverlayPanel>
    </div>
  );
}
