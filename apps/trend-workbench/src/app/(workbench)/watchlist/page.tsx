"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { CalendarClock, Play, RefreshCw, Save } from "lucide-react";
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
import {
  getErrorMessage,
  mapApiErrorToD10State,
} from "@/lib/api-client";
import {
  FRESHNESS_FILTER_OPTIONS,
  SORT_OPTIONS,
  buildWatchlistMetricTiles,
  dataOriginBadgeVariant,
  formatDataOrigin,
  formatDataUpdatedAt,
  formatFreshnessLabel,
  formatHashtag,
  formatHeatTrendText,
  formatMeaning,
  formatOwner,
  formatPrimaryVolume,
  formatStatusLabel,
  freshnessBadgeVariant,
  heatDeltaText,
  isCoreUsablePriority,
  metaCountryOptions,
  metaOptionList,
  normalizePlatformValue,
  platformDisplay,
  priorityBadgeVariant,
  resolveCountry,
  resolveDataOrigin,
  resolveFreshnessStatus,
  resolveHeatTrend,
  resolveRelevance,
  resolveStatCaliber,
  resolveTagType,
  resolveUsagePriority,
  toPlatformShortCode,
  trendBadgeVariant,
} from "@/lib/topic-radar";
import { PageHeader } from "@/components/ui/page-header";
import { BoundaryStrip } from "@/components/ui/boundary-strip";
import { InlineMetricSummary } from "@/components/ui/inline-metric-summary";
import { HorizontalTabs } from "@/components/ui/horizontal-tabs";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip, SelectField } from "@/components/ui/form-controls";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { Icon } from "@/components/ui/icon";

type WatchlistTab = "monitored" | "p0p1" | "all";

const PLATFORM_FILTER_FALLBACK = [
  "instagram",
  "tiktok",
  "youtube",
  "facebook",
] as const;

function formatLocalDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value.trim().length > 0 ? value : null;
  }
  const pad = (part: number): string => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatStaleDuration(item: TopicRadarItem): string {
  if (
    item.stale_hours !== null &&
    item.stale_hours !== undefined &&
    Number.isFinite(item.stale_hours)
  ) {
    if (item.stale_hours >= 1) {
      return `已过 ${item.stale_hours.toFixed(1)} 小时`;
    }
    return `已过 ${Math.round(item.stale_hours * 60)} 分钟`;
  }
  return formatFreshnessLabel(item);
}

function formatNextScheduled(item: TopicRadarItem): string {
  if (normalizePlatformValue(item.platform) === "facebook") {
    return "FB 手工维护不调度";
  }
  if (!item.auto_update_enabled) {
    return "自动更新已关闭";
  }
  return formatLocalDateTime(item.next_scheduled_at) ?? "待首次调度";
}

function statusBadgeVariant(
  status: string,
): "success" | "warning" | "neutral" {
  if (status === "monitored") return "success";
  if (status === "candidate") return "warning";
  return "neutral";
}

export default function WatchlistPage() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<WatchlistTab>("monitored");
  const [qInput, setQInput] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [countryFilter, setCountryFilter] = useState("");
  const [platformFilter, setPlatformFilter] = useState("");
  const [freshnessFilter, setFreshnessFilter] = useState("");
  const [sort, setSort] = useState("last_collected_desc");
  const [autoOnly, setAutoOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [topNDrafts, setTopNDrafts] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [showScheduler, setShowScheduler] = useState(false);
  const [schedulerForce, setSchedulerForce] = useState(false);
  const [schedulerLimit, setSchedulerLimit] = useState(20);
  const [schedulerResult, setSchedulerResult] =
    useState<SchedulerRunResponse | null>(null);
  const [schedulerError, setSchedulerError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQ(qInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [qInput]);

  useEffect(() => {
    setSelectedIds([]);
  }, [activeTab, countryFilter, platformFilter, freshnessFilter, debouncedQ]);

  const metaQuery = useQuery({
    queryKey: ["topic-radar", "meta"],
    queryFn: fetchTopicRadarMeta,
  });

  const workspaceItemsQuery = useQuery({
    queryKey: ["topic-radar", "watchlist-workspace"],
    queryFn: () =>
      fetchTopicRadarItems({ limit: 500, sort: "priority_desc" }),
  });

  const listFilters = useMemo<TopicRadarItemFilters>(() => {
    const base: TopicRadarItemFilters = {
      country_code: countryFilter || undefined,
      platform: platformFilter || undefined,
      freshness_status: freshnessFilter || undefined,
      q: debouncedQ || undefined,
      sort,
    };
    if (activeTab === "monitored") {
      return { ...base, status: "monitored", limit: 200, offset: 0 };
    }
    if (activeTab === "all") {
      return { ...base, limit: 200, offset: 0 };
    }
    return { ...base, limit: 500, offset: 0, sort: "priority_desc" };
  }, [
    activeTab,
    countryFilter,
    platformFilter,
    freshnessFilter,
    debouncedQ,
    sort,
  ]);

  const listKey = JSON.stringify(listFilters);

  const listQuery = useQuery({
    queryKey: ["topic-radar", "watchlist-list", listKey],
    queryFn: () => fetchTopicRadarItems(listFilters),
  });

  const displayItems = useMemo(() => {
    const raw = listQuery.data?.items ?? [];
    return raw.filter((item) => {
      if (activeTab === "p0p1" && (!isCoreUsablePriority(resolveUsagePriority(item)) || item.status === "archived")) {
        return false;
      }
      if (
        autoOnly &&
        (!item.auto_update_enabled ||
          normalizePlatformValue(item.platform) === "facebook")
      ) {
        return false;
      }
      return true;
    });
  }, [listQuery.data, activeTab, autoOnly]);

  useEffect(() => {
    const nextDrafts: Record<string, string> = {};
    for (const item of displayItems) {
      nextDrafts[item.id] = String(item.top_n);
    }
    setTopNDrafts(nextDrafts);
  }, [listQuery.data]);

  const metricTiles = useMemo(
    () =>
      buildWatchlistMetricTiles({
        items: workspaceItemsQuery.data?.items ?? [],
      }),
    [workspaceItemsQuery.data],
  );

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["topic-radar"] });
    void queryClient.invalidateQueries({ queryKey: ["overview-probes"] });
  };

  const autoUpdateMutation = useMutation({
    mutationFn: ({
      ids,
      enabled,
    }: {
      ids: string[];
      enabled: boolean;
    }) => batchUpdateTopicRadarAutoUpdate(ids, enabled),
    onSuccess: (updated, variables) => {
      setActionError(null);
      setFeedback(
        `已${variables.enabled ? "开启" : "关闭"} ${updated.length} 条词条的每日自动更新（FB 词条保持手工维护边界）`,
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
    mutationFn: ({
      ids,
      status,
    }: {
      ids: string[];
      status: string;
    }) => batchUpdateTopicRadarStatus(ids, status),
    onSuccess: (updated, variables) => {
      setActionError(null);
      setFeedback(
        `已将 ${updated.length} 条词条状态更新为「${formatStatusLabel(variables.status)}」`,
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
      top_n,
      auto_update_enabled,
    }: {
      itemId: string;
      top_n?: number;
      auto_update_enabled?: boolean;
    }) => updateTopicRadarItem(itemId, { top_n, auto_update_enabled }),
    onSuccess: (updated) => {
      setActionError(null);
      setFeedback(
        `已更新 ${formatHashtag(updated.hashtag_display ?? updated.keyword)} 的调度参数（Top N=${updated.top_n}，自动更新${updated.auto_update_enabled ? "已开启" : "已关闭"}）`,
      );
      invalidateAll();
    },
    onError: (error) => {
      setFeedback(null);
      setActionError(getErrorMessage(error));
    },
  });

  const refreshItemMutation = useMutation({
    mutationFn: (item: TopicRadarItem) => refreshTopicRadarItem(item.id),
    onSuccess: (outcome) => {
      setActionError(null);
      setFeedback(
        `已完成 ${formatHashtag(outcome.item.hashtag_display ?? outcome.item.keyword)} 增量刷新：热度差值 ${heatDeltaText(outcome.item.heat_delta)}，热度趋势 ${formatHeatTrendText(outcome.item.heat_trend, outcome.item.heat_delta)}`,
      );
      invalidateAll();
    },
    onError: (error) => {
      setFeedback(null);
      setActionError(getErrorMessage(error));
    },
  });

  const schedulerMutation = useMutation({
    mutationFn: () =>
      runTopicRadarScheduler({
        force: schedulerForce,
        limit: Number.isFinite(schedulerLimit)
          ? Math.max(1, Math.min(500, schedulerLimit))
          : 20,
      }),
    onSuccess: (outcome) => {
      setSchedulerResult(outcome);
      setSchedulerError(null);
      setFeedback(
        `每日更新调度执行完成：处理 ${outcome.processed} 条，成功 ${outcome.succeeded} 条，失败 ${outcome.failed} 条`,
      );
      invalidateAll();
    },
    onError: (error) => {
      setSchedulerResult(null);
      setSchedulerError(getErrorMessage(error));
    },
  });

  const countryOptions = useMemo(() => metaCountryOptions(metaQuery.data), [metaQuery.data]);
  const platformOptions = useMemo(
    () =>
      metaOptionList(metaQuery.data, "platforms", PLATFORM_FILTER_FALLBACK).map(
        (option) => ({
          value: option.value,
          label: `${toPlatformShortCode(option.value)} · ${option.label}`,
        }),
      ),
    [metaQuery.data],
  );
  const sortOptions = SORT_OPTIONS;

  const meta = metaQuery.data;
  const workspaceItems = workspaceItemsQuery.data?.items ?? [];
  const monitoredCount = workspaceItems.filter(
    (item) => item.status === "monitored",
  ).length;
  const p0p1Count = workspaceItems.filter((item) =>
    isCoreUsablePriority(resolveUsagePriority(item)),
  ).length;

  const tabs = useMemo(
    () => [
      { id: "monitored", label: "重点监测清单", count: monitoredCount },
      { id: "p0p1", label: "P0/P1 核心词池", count: p0p1Count },
      { id: "all", label: "全部状态词条", count: workspaceItemsQuery.data?.total },
    ],
    [monitoredCount, p0p1Count, workspaceItemsQuery.data?.total],
  );

  const allVisibleSelected =
    displayItems.length > 0 &&
    displayItems.every((item) => selectedIds.includes(item.id));

  function toggleSelection(itemId: string): void {
    setSelectedIds((current) =>
      current.includes(itemId)
        ? current.filter((id) => id !== itemId)
        : [...current, itemId],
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
          ? "所选词条均为 FB 手工维护记录，不支持开启自动更新"
          : "请先勾选至少一条词条",
      );
      return;
    }
    if (skippedFb > 0 && enabled) {
      setFeedback(
        `已跳过 ${skippedFb} 条 FB 手工词条，仅对其余 ${eligible.length} 条执行自动更新开关`,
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

  function handleSaveTopN(item: TopicRadarItem): void {
    const raw = topNDrafts[item.id];
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 200) {
      setActionError("Top N 必须在 1 到 200 之间");
      return;
    }
    updateItemMutation.mutate({
      itemId: item.id,
      top_n: Math.round(parsed),
    });
  }

  function handleToggleAutoUpdate(item: TopicRadarItem): void {
    if (normalizePlatformValue(item.platform) === "facebook") return;
    updateItemMutation.mutate({
      itemId: item.id,
      auto_update_enabled: !item.auto_update_enabled,
    });
  }

  const staleCount = workspaceItems.filter(
    (item) => resolveFreshnessStatus(item) === "stale",
  ).length;
  const freshCount = workspaceItems.filter(
    (item) => resolveFreshnessStatus(item) === "fresh",
  ).length;

  return (
    <>
      <PageHeader
        title="重点监测与调度"
        subtitle="管理重点监测词条与 P0/P1 核心词池的每日自动更新调度：查看最近采集鲜度、热度趋势变化、下次调度时间，执行单条增量刷新与批量调度。"
        meta={
          <>
            <StatusBadge
              variant={meta?.network_mode === "live" ? "success" : "warning"}
            >
              {meta?.network_mode === "live"
                ? "实网采集"
                : "离线夹具 · 受限样本"}
            </StatusBadge>
            <StatusBadge variant="info">
              每日自动更新周期 {meta?.auto_update_interval_hours ?? 24}h
            </StatusBadge>
            <StatusBadge variant="neutral">
              FB 仅手工维护，不走自动爬虫
            </StatusBadge>
          </>
        }
        actions={
          <>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                setSchedulerError(null);
                setSchedulerResult(null);
                setShowScheduler(true);
              }}
            >
              <Icon icon={CalendarClock} size={14} />
              执行每日更新调度
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                void workspaceItemsQuery.refetch();
                void listQuery.refetch();
                void metaQuery.refetch();
              }}
              disabled={listQuery.isFetching}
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
              onClick={() => router.push("/overview")}
            >
              联动今日起势总览
            </Button>
          </>
        }
      />

      <BoundaryStrip
        items={[
          {
            label: "监测状态机",
            value: "candidate / monitored / archived",
            tone: "neutral",
          },
          {
            label: "新鲜度窗口",
            value: `24h（近 24h ${freshCount} 条 / 超窗 ${staleCount} 条）`,
            tone: staleCount > 0 ? "warning" : "success",
          },
          {
            label: "平台边界",
            value: "IG / YT / TT 自动采集；FB 手工维护不参与自动刷新",
            tone: "info",
          },
          {
            label: "调度入口",
            value: "POST /api/topic-radar/scheduler/run",
            tone: "neutral",
          },
        ]}
        note="每日更新调度刷新后将按上期与本期主话题量自动推算「近期热度趋势」并同步更新 /overview 只读探针与话题雷达主底表。"
      />

      {feedback ? (
        <p
          role="status"
          className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
        >
          {feedback}
        </p>
      ) : null}
      {actionError ? (
        <p
          role="alert"
          className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
        >
          {actionError}
        </p>
      ) : null}

      <section aria-label="监测调度核心指标" className="flex flex-col gap-2">
        <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
          核心指标摘要（7 要素）
        </h2>
        <InlineMetricSummary items={metricTiles} />
      </section>

      <HorizontalTabs
        tabs={tabs}
        value={activeTab}
        onChange={(id) => setActiveTab(id as WatchlistTab)}
        ariaLabel="重点监测与词池切换"
      />

      <section
        role="tabpanel"
        aria-label="监测调度筛选与批量治理"
        className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3"
      >
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <InputField
            label="搜索关键词 / 释义 / 负责人"
            value={qInput}
            placeholder="输入 #StillenMama 或 吸奶器"
            onChange={(event) => setQInput(event.target.value)}
          />
          <SelectField
            label="适用国家"
            value={countryFilter}
            onChange={setCountryFilter}
            options={countryOptions}
            placeholder="全部国家"
          />
          <SelectField
            label="社媒平台"
            value={platformFilter}
            onChange={setPlatformFilter}
            options={platformOptions}
            placeholder="全部平台"
          />
          <SelectField
            label="新鲜度状态"
            value={freshnessFilter}
            onChange={setFreshnessFilter}
            options={FRESHNESS_FILTER_OPTIONS}
            placeholder="全部新鲜度"
          />
          <SelectField
            label="排序方式"
            value={sort}
            onChange={setSort}
            options={sortOptions}
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <CheckboxChip
              label="仅看已启用自动更新（非 FB）"
              checked={autoOnly}
              onChange={setAutoOnly}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={displayItems.length === 0 || allVisibleSelected}
              onClick={() =>
                setSelectedIds(displayItems.map((item) => item.id))
              }
            >
              全选当前展示
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={selectedIds.length === 0}
              onClick={() => setSelectedIds([])}
            >
              清空选择（{selectedIds.length}）
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={selectedIds.length === 0 || autoUpdateMutation.isPending}
              onClick={() => handleBulkAutoUpdate(true)}
            >
              批量开启自动更新
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={selectedIds.length === 0 || autoUpdateMutation.isPending}
              onClick={() => handleBulkAutoUpdate(false)}
            >
              批量关闭自动更新
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={selectedIds.length === 0 || batchStatusMutation.isPending}
              onClick={() => handleBulkStatus("monitored")}
            >
              批量转入重点监测
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={selectedIds.length === 0 || batchStatusMutation.isPending}
              onClick={() => handleBulkStatus("candidate")}
            >
              批量移出至候选
            </Button>
          </div>
        </div>
      </section>

      {listQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在读取重点监测与调度清单"
          description="请求 /api/topic-radar/items，读取监测状态、自动更新开关、鲜度与下次调度时间。"
        />
      ) : null}

      {listQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(listQuery.error)}
          title="监测清单读取失败"
          description="无法读取当前监测清单；这不代表工作区没有监测词条。"
          details={getErrorMessage(listQuery.error)}
          onRetry={() => void listQuery.refetch()}
        />
      ) : null}

      {!listQuery.isLoading &&
      !listQuery.isError &&
      displayItems.length === 0 ? (
        <D10StateBoundary
          state="empty"
          title="当前视图下暂无符合条件的监测词条"
          description="可切换至「P0/P1 核心词池」或「全部状态词条」，或先在话题雷达将候选词设为 P0/P1 并转入重点监测。"
          actionLabel="前往话题雷达"
          onAction={() => router.push("/topic-radar?view=candidates")}
        />
      ) : null}

      {!listQuery.isError && displayItems.length > 0 ? (
        <section aria-label="重点监测词条清单" className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
            <p className="tabular-nums">
              当前展示 {displayItems.length} 条
              {activeTab === "p0p1"
                ? `（P0/P1 核心词池筛选自 ${listQuery.data?.total ?? 0} 条匹配词条）`
                : ` / 接口命中 ${listQuery.data?.total ?? 0} 条`}
            </p>
            <p>
              热度趋势由上次与本次主话题量自动推算；缺失采集记录显式展示「待首次刷新」。
            </p>
          </div>

          <div className="overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]">
            <table className="w-full min-w-[1480px] border-collapse text-left text-[12px] leading-[18px]">
              <caption className="sr-only">
                重点监测词条的鲜度、热度趋势、自动更新开关与每日调度参数
              </caption>
              <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
                <tr>
                  <th scope="col" className="w-10 px-3 py-2.5 font-medium">
                    选择
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    Hashtag 与业务信息
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    国家 / 平台 / 口径
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    优先级 / 标签类型
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    话题量 / 热度
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    近期热度趋势
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    鲜度与最近刷新
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    状态 / 下次调度
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    自动更新与 Top N
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    单条刷新
                  </th>
                </tr>
              </thead>
              <tbody>
                {displayItems.map((item) => {
                  const isFb = normalizePlatformValue(item.platform) === "facebook";
                  const selected = selectedIds.includes(item.id);
                  const priority = resolveUsagePriority(item);
                  const trend = resolveHeatTrend(item);
                  const relevance = resolveRelevance(item);
                  const freshness = resolveFreshnessStatus(item);
                  const topNValue =
                    topNDrafts[item.id] ?? String(item.top_n);
                  return (
                    <tr
                      key={item.id}
                      className="border-t border-[var(--border-hairline)] align-top"
                    >
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          aria-label={`选择 ${formatHashtag(item.hashtag_display ?? item.keyword)}`}
                          className="mt-1 h-3.5 w-3.5 accent-[var(--brand-primary)]"
                          checked={selected}
                          onChange={() => toggleSelection(item.id)}
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-mono text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                          {formatHashtag(item.hashtag_display ?? item.keyword)}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <StatusBadge
                            variant={dataOriginBadgeVariant(
                              resolveDataOrigin(item),
                            )}
                          >
                            {formatDataOrigin(resolveDataOrigin(item))}
                          </StatusBadge>
                        </div>
                        <p className="mt-0.5 text-[var(--text-secondary)]">
                          {formatMeaning(item.meaning_zh)}
                        </p>
                        <p className="mt-0.5 text-[var(--text-muted)]">
                          负责人：{formatOwner(item.owner_name)}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <StatusBadge variant="neutral">
                            {resolveCountry(item)}
                          </StatusBadge>
                          <StatusBadge variant={isFb ? "warning" : "info"}>
                            {platformDisplay(item.platform)}
                          </StatusBadge>
                        </div>
                        <p className="mt-1 text-[var(--text-muted)]">
                          口径：{resolveStatCaliber(item)}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <StatusBadge variant={priorityBadgeVariant(priority)}>
                            {priority}
                          </StatusBadge>
                          <StatusBadge
                            variant={
                              relevance === "高"
                                ? "success"
                                : relevance === "低"
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {relevance}
                          </StatusBadge>
                        </div>
                        <p className="mt-1 text-[var(--text-muted)]">
                          标签类型：{resolveTagType(item)}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <p className="tabular-nums font-medium text-[var(--text-primary)]">
                          话题量：{formatPrimaryVolume(item)}
                        </p>
                        <p className="mt-0.5 tabular-nums text-[var(--text-secondary)]">
                          热度分：
                          {Number.isFinite(item.heat_score)
                            ? item.heat_score.toFixed(1)
                            : "未测"}
                        </p>
                        <p className="mt-0.5 tabular-nums text-[var(--text-muted)]">
                          差值：{heatDeltaText(item.heat_delta)}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge variant={trendBadgeVariant(trend)}>
                          {formatHeatTrendText(trend, item.heat_delta)}
                        </StatusBadge>
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge variant={freshnessBadgeVariant(item)}>
                          {formatFreshnessLabel(item)}
                        </StatusBadge>
                        <p className="mt-1 tabular-nums text-[var(--text-muted)]">
                          {freshness === "unevaluated"
                            ? "尚未完成首次采集"
                            : formatStaleDuration(item)}
                        </p>
                        <p className="mt-0.5 tabular-nums text-[var(--text-secondary)]">
                          更新：{formatDataUpdatedAt(item)}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge variant={statusBadgeVariant(item.status)}>
                          {formatStatusLabel(item.status)}
                        </StatusBadge>
                        <p className="mt-1 tabular-nums text-[var(--text-muted)]">
                          下次调度：{formatNextScheduled(item)}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-col gap-1.5">
                          <CheckboxChip
                            label={
                              isFb
                                ? "FB 手工维护"
                                : item.auto_update_enabled
                                  ? "每日自动更新已开启"
                                  : "每日自动更新已关闭"
                            }
                            checked={item.auto_update_enabled}
                            disabled={isFb}
                            title={
                              isFb
                                ? "Facebook 平台不走自动爬虫，仅支持底表手工维护"
                                : undefined
                            }
                            onChange={() => handleToggleAutoUpdate(item)}
                          />
                          <div className="flex items-center gap-1.5">
                            <InputField
                              aria-label={`${formatHashtag(item.hashtag_display ?? item.keyword)} 的 Top N`}
                              type="number"
                              min={1}
                              max={200}
                              value={topNValue}
                              containerClassName="w-20"
                              className="min-h-[32px] px-2 py-1 text-[12px] leading-[18px]"
                              onChange={(event) =>
                                setTopNDrafts((current) => ({
                                  ...current,
                                  [item.id]: event.target.value,
                                }))
                              }
                            />
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={updateItemMutation.isPending}
                              onClick={() => handleSaveTopN(item)}
                            >
                              <Icon icon={Save} size={13} />
                              保存
                            </Button>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        {isFb ? (
                          <span className="text-[var(--text-muted)]">
                            手工维护不刷新
                          </span>
                        ) : (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={refreshItemMutation.isPending}
                            onClick={() => refreshItemMutation.mutate(item)}
                          >
                            <Icon
                              icon={
                                refreshItemMutation.isPending
                                  ? RefreshCw
                                  : Play
                              }
                              size={13}
                              className={
                                refreshItemMutation.isPending
                                  ? "animate-spin"
                                  : undefined
                              }
                            />
                            立即刷新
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

      <OverlayPanel
        open={showScheduler}
        onClose={() => setShowScheduler(false)}
        title="执行每日更新调度"
        description="调用 POST /api/topic-radar/scheduler/run，对已开启自动更新且状态非归档的非 FB 词条执行增量采集并自动重算近期热度趋势。"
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
              onClick={() => schedulerMutation.mutate()}
            >
              <Icon
                icon={schedulerMutation.isPending ? RefreshCw : Play}
                size={14}
                className={
                  schedulerMutation.isPending ? "animate-spin" : undefined
                }
              />
              {schedulerMutation.isPending
                ? "正在执行调度"
                : "开始执行每日更新调度"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <section className="grid gap-3 sm:grid-cols-2">
            <InputField
              label="单次调度最大处理条数（limit）"
              type="number"
              min={1}
              max={500}
              value={schedulerLimit}
              hint="允许范围 1 到 500 条"
              onChange={(event) =>
                setSchedulerLimit(Number(event.target.value))
              }
            />
            <div className="flex flex-col justify-end gap-1.5">
              <CheckboxChip
                label="忽略 next_scheduled_at，强制刷新（force=true）"
                checked={schedulerForce}
                onChange={setSchedulerForce}
              />
              <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                未勾选时仅处理已到期的自动更新词条；FB 词条始终不进入自动调度。
              </p>
            </div>
          </section>

          {schedulerError ? (
            <p
              role="alert"
              className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
            >
              {schedulerError}
            </p>
          ) : null}

          {schedulerResult ? (
            <section className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3 text-[12px] leading-[18px]">
              <p className="font-medium text-[var(--text-primary)]">
                调度结果：处理 {schedulerResult.processed} 条 · 成功{" "}
                {schedulerResult.succeeded} 条 · 失败{" "}
                {schedulerResult.failed} 条
              </p>
              {schedulerResult.results.length > 0 ? (
                <ul className="mt-2 flex max-h-[260px] flex-col gap-1.5 overflow-y-auto">
                  {schedulerResult.results.map((entry) => (
                    <li
                      key={`${entry.item_id}-${entry.task_run_id ?? "run"}`}
                      className="flex flex-wrap items-center gap-2 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--canvas)] px-2 py-1.5"
                    >
                      <StatusBadge
                        variant={
                          entry.error
                            ? "danger"
                            : entry.status === "success"
                              ? "success"
                              : "neutral"
                        }
                      >
                        {entry.error
                          ? "失败"
                          : entry.status === "success"
                            ? "成功"
                            : entry.status}
                      </StatusBadge>
                      <span className="font-medium text-[var(--text-primary)]">
                        {platformDisplay(entry.platform)}
                      </span>
                      <span className="font-mono text-[var(--text-secondary)]">
                        {formatHashtag(entry.keyword)}
                      </span>
                      <span className="tabular-nums text-[var(--text-muted)]">
                        热度差值 {heatDeltaText(entry.heat_delta)}
                      </span>
                      {entry.heat_trend ? (
                        <StatusBadge
                          variant={trendBadgeVariant(entry.heat_trend)}
                        >
                          {entry.heat_trend}
                        </StatusBadge>
                      ) : null}
                      {entry.error ? (
                        <span className="text-[var(--danger-fg)]">
                          {entry.error}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1.5 text-[var(--text-muted)]">
                  当前没有到期或匹配的自动更新词条；可勾选强制刷新或先在列表开启自动更新。
                </p>
              )}
            </section>
          ) : null}
        </div>
      </OverlayPanel>
    </>
  );
}
