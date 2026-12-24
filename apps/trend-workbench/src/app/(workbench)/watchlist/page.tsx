"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { CalendarClock, Play, RefreshCw } from "lucide-react";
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
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import {
  FRESHNESS_FILTER_OPTIONS,
  SORT_OPTIONS,
  buildWatchlistMetricTiles,
  dataOriginBadgeVariant,
  formatDataOrigin,
  formatDataUpdatedAt,
  formatHashtag,
  formatHeatTrendText,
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
  resolveFreshnessStatus,
  resolveHeatTrend,
  resolveStatCaliber,
  resolveUsagePriority,
  trendBadgeVariant,
} from "@/lib/topic-radar";
import { PageHeader } from "@/components/ui/page-header";
import {
  InlineMetricSummary,
  type MetricTileProps,
} from "@/components/ui/inline-metric-summary";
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

const PLATFORM_FALLBACK_LABELS: Readonly<Record<string, string>> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  facebook: "Facebook",
};

const DATA_ORIGIN_TEXT_CLASS: Record<"success" | "info" | "neutral", string> = {
  success: "text-[var(--success-fg)]",
  info: "text-[var(--info-fg)]",
  neutral: "text-[var(--text-muted)]",
};

const WATCHLIST_TILE_COPY = [
  {
    label: "重点监测话题",
    hint: "当前工作区监测占比",
    window: "当前工作区",
    explanation:
      "显示当前工作区中处于重点监测状态的话题数量；分母为工作区全部词条数量。每日定时刷新会优先更新这些话题。",
  },
  {
    label: "已开启每日定时刷新",
    hint: "不含手工维护词条",
    window: "每日定时刷新池",
    explanation:
      "显示已开启每日定时刷新的话题数量；分母为可自动刷新的全部话题，不包含 Facebook 手工维护词条。",
  },
  {
    label: "待更新话题",
    hint: "超过 24 小时未刷新",
    window: "近 24 小时",
    explanation:
      "显示上次刷新时间超过 24 小时、需要尽快立即刷新的话题数量。",
  },
  {
    label: "P0/P1 核心词池",
    hint: "必须使用与重点推荐",
    window: "当前工作区",
    explanation:
      "显示使用优先级为必须使用或重点推荐的核心话题数量；分母为工作区全部词条数量。",
  },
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

function formatLastRefresh(item: TopicRadarItem): string {
  const formatted = formatDataUpdatedAt(item);
  return formatted === "待首次刷新" ? "待更新" : formatted;
}

function formatNextRefresh(item: TopicRadarItem): string {
  return formatLocalDateTime(item.next_scheduled_at) ?? "待更新";
}

function freshnessNote(item: TopicRadarItem): string {
  const status = resolveFreshnessStatus(item);
  if (status === "fresh") return "24 小时内已刷新";
  if (status === "stale") return "超过 24 小时未刷新";
  return "尚未完成首次刷新";
}

function hasTrendData(item: TopicRadarItem): boolean {
  const rawTrend = item.heat_trend?.trim();
  const delta = item.heat_delta;
  return (
    (rawTrend !== undefined && rawTrend.length > 0) ||
    (delta !== null && delta !== undefined && Number.isFinite(delta))
  );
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
      if (
        activeTab === "p0p1" &&
        (!isCoreUsablePriority(resolveUsagePriority(item)) ||
          item.status === "archived")
      ) {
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

  const metricTiles = useMemo<MetricTileProps[]>(() => {
    const rawTiles = buildWatchlistMetricTiles({
      items: workspaceItemsQuery.data?.items ?? [],
    });
    return rawTiles.slice(0, 4).map((tile, index) => {
      const copy = WATCHLIST_TILE_COPY[index] ?? WATCHLIST_TILE_COPY[0];
      return {
        ...tile,
        label: copy.label,
        hint: copy.hint,
        explanation: copy.explanation,
        window: copy.window,
        target: undefined,
        basis: undefined,
        status: tile.status === "empty" ? "unevaluated" : tile.status,
      };
    });
  }, [workspaceItemsQuery.data]);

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
    onSuccess: (updated) => {
      setActionError(null);
      setFeedback(
        `已${updated.auto_update_enabled ? "恢复" : "暂停"} ${formatHashtag(updated.hashtag_display ?? updated.keyword)} 的每日定时刷新`,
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
        `已完成 ${formatHashtag(outcome.item.hashtag_display ?? outcome.item.keyword)} 刷新：热度变化 ${heatDeltaText(outcome.item.heat_delta)}，当前趋势 ${formatHeatTrendText(resolveHeatTrend(outcome.item), outcome.item.heat_delta)}`,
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
        `批量刷新完成：处理 ${outcome.processed} 条，成功 ${outcome.succeeded} 条，失败 ${outcome.failed} 条`,
      );
      invalidateAll();
    },
    onError: (error) => {
      setSchedulerResult(null);
      setSchedulerError(getErrorMessage(error));
    },
  });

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
    updateItemMutation.mutate({
      itemId: item.id,
      auto_update_enabled: !item.auto_update_enabled,
    });
  }

  return (
    <>
      <PageHeader
        title="定时更新管理"
        subtitle="管理话题的每日定时刷新与更新状态"
        meta={
          <>
            <StatusBadge variant="info">
              每 {meta?.auto_update_interval_hours ?? 24} 小时自动刷新
            </StatusBadge>
            <StatusBadge variant="neutral">Facebook 手工维护</StatusBadge>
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
              onClick={() => router.push("/topic-radar?view=candidates")}
            >
              去 Hashtag 词库
            </Button>
          </>
        }
      />

      {feedback ? (
        <p
          role="status"
          className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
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

      <InlineMetricSummary items={metricTiles} aria-label="定时更新摘要" />

      <HorizontalTabs
        tabs={tabs}
        value={activeTab}
        onChange={(id) => setActiveTab(id as WatchlistTab)}
        ariaLabel="定时更新清单切换"
      />

      <section
        role="tabpanel"
        aria-label="定时更新筛选与批量操作"
        className="flex flex-col gap-3"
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
            label="刷新时效"
            value={freshnessFilter}
            onChange={setFreshnessFilter}
            options={FRESHNESS_FILTER_OPTIONS}
            placeholder="全部时效"
          />
          <SelectField
            label="排序方式"
            value={sort}
            onChange={setSort}
            options={sortOptions}
          />
        </div>

        <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
          每 {meta?.auto_update_interval_hours ?? 24} 小时自动刷新一次；
          Facebook 词条为手工维护，不参与自动刷新；勾选词条后可批量暂停或恢复自动更新。
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <CheckboxChip
              label="仅看已开启每日刷新"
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
              全选当前
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="tabular-nums"
              disabled={selectedIds.length === 0}
              onClick={() => setSelectedIds([])}
            >
              {`清空选择（${selectedIds.length}）`}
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
              批量恢复自动更新
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={selectedIds.length === 0 || autoUpdateMutation.isPending}
              onClick={() => handleBulkAutoUpdate(false)}
            >
              批量暂停自动更新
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
          title="正在读取定时更新清单"
          description="正在读取词条的更新状态、最近刷新时间与自动更新设置，请稍候。"
        />
      ) : null}

      {listQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(listQuery.error)}
          title="定时更新清单读取失败"
          description="无法读取当前清单；这不代表没有数据。"
          details={getErrorMessage(listQuery.error)}
          onRetry={() => void listQuery.refetch()}
        />
      ) : null}

      {!listQuery.isLoading &&
      !listQuery.isError &&
      displayItems.length === 0 ? (
        <D10StateBoundary
          state="empty"
          title="当前视图下暂无符合条件的词条"
          description="可切换至「P0/P1 核心词池」或「全部状态词条」，或先在 Hashtag 词库将候选词设为 P0/P1 并转入重点监测。"
          actionLabel="前往 Hashtag 词库"
          onAction={() => router.push("/topic-radar?view=candidates")}
        />
      ) : null}

      {!listQuery.isError && displayItems.length > 0 ? (
        <section aria-label="定时更新词条清单" className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
            <p className="tabular-nums">
              当前展示 {displayItems.length} 条 / 共 {listQuery.data?.total ?? 0} 条
            </p>
            <p>
              点击「立即刷新」更新单条数据；热度趋势由上次与本次话题量自动推算。
            </p>
          </div>

          <div className="overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]">
            <table className="w-full min-w-[980px] border-collapse text-left text-[12px] leading-[18px]">
              <caption className="sr-only">
                定时更新词条的当前话题量、趋势、上次更新时间、自动更新状态与操作
              </caption>
              <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
                <tr>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    Hashtag
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    国家 · 平台
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-medium"
                  >
                    当前话题量
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    趋势
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    上次更新时间
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    自动更新状态
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    操作
                  </th>
                </tr>
              </thead>
              <tbody>
                {displayItems.map((item) => {
                  const isFb =
                    normalizePlatformValue(item.platform) === "facebook";
                  const selected = selectedIds.includes(item.id);
                  const trend = resolveHeatTrend(item);
                  const trendReady = hasTrendData(item);
                  const dataOrigin = resolveDataOrigin(item);
                  const meaning = formatMeaning(item.meaning_zh);
                  const volumeText = formatPrimaryVolume(item);
                  const caliber = resolveStatCaliber(item);
                  return (
                    <tr
                      key={item.id}
                      className="border-t border-[var(--border-hairline)] align-top"
                    >
                      <td className="px-3 py-2.5">
                        <div className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            aria-label={`选择 ${formatHashtag(item.hashtag_display ?? item.keyword)}`}
                            className="mt-1 h-3.5 w-3.5 shrink-0 accent-[var(--brand-primary)]"
                            checked={selected}
                            onChange={() => toggleSelection(item.id)}
                          />
                          <div className="min-w-0">
                            <p className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                              {formatHashtag(
                                item.hashtag_display ?? item.keyword,
                              )}
                            </p>
                            {meaning !== "未标注" ? (
                              <p className="mt-0.5 text-[var(--text-secondary)]">
                                {meaning}
                              </p>
                            ) : null}
                            <p
                              className={`mt-0.5 text-[12px] leading-[16px] ${DATA_ORIGIN_TEXT_CLASS[dataOriginBadgeVariant(dataOrigin)]}`}
                            >
                              {formatDataOrigin(dataOrigin)}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="text-[var(--text-primary)]">
                          {resolveCountry(item)} ·{" "}
                          {platformDisplay(item.platform)}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <p className="tabular-nums text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                          {volumeText}
                        </p>
                        {volumeText !== "不可获取" &&
                        caliber !== "不可获取" ? (
                          <p className="mt-0.5 text-[var(--text-muted)]">
                            {caliber}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge
                          variant={
                            trendReady ? trendBadgeVariant(trend) : "neutral"
                          }
                        >
                          {trendReady
                            ? formatHeatTrendText(trend, item.heat_delta)
                            : "暂无"}
                        </StatusBadge>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="tabular-nums text-[var(--text-primary)]">
                          {formatLastRefresh(item)}
                        </p>
                        <p className="mt-0.5 text-[var(--text-muted)]">
                          {freshnessNote(item)}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">
                        {isFb ? (
                          <p className="text-[var(--text-muted)]">
                            手工维护（不支持自动抓取）
                          </p>
                        ) : (
                          <>
                            <StatusBadge
                              variant={
                                item.auto_update_enabled ? "success" : "neutral"
                              }
                            >
                              {item.auto_update_enabled
                                ? "每日定时刷新"
                                : "已暂停"}
                            </StatusBadge>
                            <p className="mt-1 tabular-nums text-[var(--text-muted)]">
                              {item.auto_update_enabled
                                ? `下次刷新：${formatNextRefresh(item)}`
                                : "恢复后按每日计划刷新"}
                            </p>
                          </>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {isFb ? (
                          <span className="text-[var(--text-muted)]">
                            手工维护
                          </span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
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
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={updateItemMutation.isPending}
                              onClick={() => handleToggleAutoUpdate(item)}
                            >
                              {item.auto_update_enabled ? "暂停" : "恢复"}
                            </Button>
                          </div>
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
              onClick={() => schedulerMutation.mutate()}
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
            <InputField
              label="单次最多刷新条数"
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
              className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
            >
              {schedulerError}
            </p>
          ) : null}

          {schedulerResult ? (
            <section className="flex flex-col gap-2 text-[12px] leading-[18px]">
              <p className="font-medium tabular-nums text-[var(--text-primary)]">
                刷新完成：共处理 {schedulerResult.processed} 条，成功{" "}
                {schedulerResult.succeeded} 条，失败 {schedulerResult.failed} 条
              </p>
              {schedulerResult.results.length > 0 ? (
                <ul className="flex max-h-[260px] flex-col gap-2 overflow-y-auto">
                  {schedulerResult.results.map((entry) => (
                    <li
                      key={`${entry.item_id}-${entry.task_run_id ?? "run"}`}
                      className="flex flex-wrap items-center gap-2"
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
                            : "已处理"}
                      </StatusBadge>
                      <span className="font-medium text-[var(--text-primary)]">
                        {formatHashtag(entry.keyword)}
                      </span>
                      <span className="text-[var(--text-muted)]">
                        {platformDisplay(entry.platform)}
                      </span>
                      {entry.error ? (
                        <span className="text-[var(--danger-fg)]">
                          {entry.error}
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
    </>
  );
}
