"use client";

import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { CalendarClock, Compass, Play, RefreshCw } from "lucide-react";
import {
  fetchTrendWorkbenchOverview,
  type TrendWorkbenchDecisionQueue,
  type TrendWorkbenchOverviewMetrics,
  type TrendWorkbenchOverviewResponse,
} from "@/lib/api/trend-workbench";
import {
  fetchTopicRadarMeta,
  runTopicRadarScheduler,
  type SchedulerRunResponse,
} from "@/lib/api/topic-radar";
import {
  assessBriefEvidenceCompleteness,
  formatMillionPlay,
  getViralClusterId,
} from "@/lib/trend-workbench";
import {
  formatHashtag,
  formatHeatTrendText,
  heatDeltaText,
  platformDisplay,
  priorityBadgeVariant,
  trendBadgeVariant,
} from "@/lib/topic-radar";
import {
  formatMetricNumber,
  type MetricTileProps,
} from "@/lib/metric-display";
import {
  getErrorMessage,
  mapApiErrorToD10State,
} from "@/lib/api-client";
import { formatTimestamp, truncateIdentifier } from "@/lib/format";
import { PageHeader } from "@/components/ui/page-header";
import { BoundaryStrip } from "@/components/ui/boundary-strip";
import { InlineMetricSummary } from "@/components/ui/inline-metric-summary";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { EvidenceCard } from "@/components/ui/evidence-card";
import {
  StatusBadge,
  type StatusBadgeVariant,
} from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip } from "@/components/ui/form-controls";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { ExploreModal } from "@/components/topic-radar/explore-modal";

type DecisionQueue = TrendWorkbenchOverviewResponse["decision_queue"];
type QueueHashtagItem = DecisionQueue["high_heat_unbriefed_hashtags"][number];
type QueueBriefItem = DecisionQueue["pending_briefs"][number];
type QueueDraftItem = DecisionQueue["pending_drafts"][number];
type QueueWatchedItem = DecisionQueue["stale_watched_items"][number];
type VocHighlightItem = TrendWorkbenchOverviewResponse["voc_highlights"][number];
type ViralMechanismItem =
  TrendWorkbenchOverviewResponse["viral_low_saturation_mechanisms"][number];
type ProfileCoverageItem =
  TrendWorkbenchOverviewResponse["profile_coverage"][number];

function formatMetricValue(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "未测";
  return formatMetricNumber(value) ?? "未测";
}

function formatPercentShare(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "未测";
  const pct = value <= 1 ? value * 100 : value;
  const rounded = Number.isInteger(pct) ? String(pct) : pct.toFixed(1);
  return `${rounded}%`;
}

function readExtraNumber(record: object, key: string): number | null {
  const value = (record as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function briefStatusMeta(status: string | null | undefined): {
  label: string;
  variant: StatusBadgeVariant;
} {
  switch (status) {
    case "pending_approval":
      return { label: "待拍板", variant: "warning" };
    case "draft":
      return { label: "草稿待提交", variant: "neutral" };
    case "rejected":
      return { label: "已退回补证", variant: "danger" };
    case "converted_to_draft":
      return { label: "已立项转草稿", variant: "success" };
    case "approved":
      return { label: "已批准", variant: "success" };
    default:
      return { label: status && status.trim().length > 0 ? status : "未测", variant: "neutral" };
  }
}

function draftStatusMeta(status: string | null | undefined): {
  label: string;
  variant: StatusBadgeVariant;
} {
  if (status === "locked") return { label: "已锁稿", variant: "success" };
  if (status === "pending_signoff") return { label: "待签认锁稿", variant: "warning" };
  if (status === "draft") return { label: "编辑中", variant: "neutral" };
  return { label: status && status.trim().length > 0 ? status : "未测", variant: "neutral" };
}

function coverageStatusMeta(status: string | null | undefined): {
  label: string;
  variant: StatusBadgeVariant;
} {
  switch (status) {
    case "covered":
      return { label: "已覆盖", variant: "success" };
    case "partial":
      return { label: "部分覆盖", variant: "warning" };
    case "gap":
      return { label: "词条缺口", variant: "danger" };
    default:
      return { label: status && status.trim().length > 0 ? status : "未测", variant: "neutral" };
  }
}

function resolveCount(primary: unknown, fallbackList: unknown): number | null {
  if (typeof primary === "number" && Number.isFinite(primary)) return primary;
  if (Array.isArray(fallbackList)) return fallbackList.length;
  return null;
}

function buildOverviewMetricTiles(
  overview: TrendWorkbenchOverviewResponse,
): MetricTileProps[] {
  const metrics = overview.metrics as
    | Partial<TrendWorkbenchOverviewMetrics>
    | undefined;
  const queue = overview.decision_queue as
    | Partial<TrendWorkbenchDecisionQueue>
    | undefined;
  const unbriefed = resolveCount(
    metrics?.unbriefed_p0_p1_count,
    queue?.high_heat_unbriefed_hashtags,
  );
  const pendingBriefs = resolveCount(
    metrics?.pending_brief_count,
    queue?.pending_briefs,
  );
  const pendingDrafts = resolveCount(
    metrics?.pending_draft_count,
    queue?.pending_drafts,
  );
  const staleWatched = resolveCount(
    metrics?.stale_watched_count,
    queue?.stale_watched_items,
  );
  const activeProfiles = resolveCount(
    metrics?.active_profile_count,
    overview.profile_coverage,
  );
  const lockedDrafts =
    typeof metrics?.locked_draft_count === "number" &&
    Number.isFinite(metrics.locked_draft_count)
      ? metrics.locked_draft_count
      : null;
  const totalDrafts =
    pendingDrafts === null || lockedDrafts === null
      ? null
      : pendingDrafts + lockedDrafts;

  return [
    {
      label: "待立项 P0/P1 Hashtag 数",
      value: unbriefed,
      unit: "条",
      window: "当前工作区早会队列",
      samplingLayer: "offline_fixture",
      sampleN: unbriefed,
      minN: 0,
      status: unbriefed === null ? "unevaluated" : "limited",
      target:
        "未关联任何未退回选题简报的 P0必须使用 / P1重点推荐 Hashtag，按 heat_score 降序统计",
      provenance: "offline_fixture",
      basis: "来源为话题雷达离线夹具；不代表实网全网热度",
      observedAt: "当前读取",
    },
    {
      label: "待拍板选题简报数",
      value: pendingBriefs,
      unit: "份",
      window: "当前工作区早会队列",
      samplingLayer: "offline_fixture",
      sampleN: pendingBriefs,
      minN: 0,
      status: pendingBriefs === null ? "unevaluated" : "limited",
      target: "状态为 draft 或 pending_approval 的选题简报数；需人工拍板后才进入草稿",
      provenance: "offline_fixture",
      basis: "按工作区 trend_content_briefs 未决状态计数",
      observedAt: "当前读取",
    },
    {
      label: "双身份草稿待签认 / 已锁稿",
      numerator: pendingDrafts,
      denominator: totalDrafts ?? undefined,
      value: pendingDrafts,
      unit: "份",
      window: "当前工作区早会队列",
      samplingLayer: "offline_fixture",
      sampleN: totalDrafts,
      minN: 0,
      status: pendingDrafts === null ? "unevaluated" : "limited",
      target: `待签认锁稿 ${formatMetricValue(pendingDrafts)} 份 / 已锁稿 ${formatMetricValue(lockedDrafts)} 份；需人工复选，不自动发布`,
      provenance: "offline_fixture",
      basis: "按工作区 trend_identity_drafts 状态计数",
      observedAt: "当前读取",
    },
    {
      label: "过期或待补跑重点监测词数",
      value: staleWatched,
      unit: "条",
      window: "当前工作区早会队列",
      samplingLayer: "offline_fixture",
      sampleN: staleWatched,
      minN: 0,
      status: staleWatched === null ? "unevaluated" : "limited",
      target: "状态为 monitored 且无采集记录或超过 24 小时未刷新的重点监测词",
      provenance: "offline_fixture",
      basis: "按 last_collected_at 距今是否超过 24 小时判定",
      observedAt: "当前读取",
    },
    {
      label: "活跃产品档案数",
      value: activeProfiles,
      unit: "个",
      window: "欧洲 6 国 + Global",
      samplingLayer: "offline_fixture",
      sampleN: activeProfiles,
      minN: 0,
      status: activeProfiles === null ? "unevaluated" : "limited",
      target: "当前工作区已建立的原生语种产品档案覆盖数量",
      provenance: "offline_fixture",
      basis: "按工作区 topic_radar_profiles 计数",
      observedAt: "当前读取",
    },
    {
      label: "VOC 正式定量指标（G7 阻断）",
      value: null,
      unit: "行",
      window: "run-20261029-v2 冻结快照",
      samplingLayer: "snapshot_archive",
      sampleN: 0,
      minN: 8,
      status: "unevaluated",
      target:
        "g7_status=BLOCKED；metric_rows=0；双编码员未校准，定量情绪占比锁定为未测",
      provenance: "snapshot_archive",
      basis: "未授权正式定量情绪率，禁止输出总体情绪占比、排名或跨 frame 混算",
      observedAt: "2026-10-29",
      isStale: true,
    },
  ];
}

function resolveBriefCompleteness(entry: QueueBriefItem): {
  readyCount: number;
  totalCount: number;
  missingLabels: string[];
} {
  const embedded = entry.evidence_completeness;
  const computed = assessBriefEvidenceCompleteness(entry);
  const ready =
    embedded?.ready_count ?? embedded?.readyCount ?? computed.readyCount;
  const total =
    embedded?.total_count ?? embedded?.totalCount ?? computed.totalCount;
  return {
    readyCount: ready,
    totalCount: total,
    missingLabels: computed.missingLabels,
  };
}

function resolveHashtagTrend(entry: QueueHashtagItem): {
  label: string;
  variant: StatusBadgeVariant;
} {
  const rawTrend = entry.heat_trend;
  const delta = entry.heat_delta ?? null;
  if (!rawTrend || rawTrend.trim().length === 0) {
    if (delta === null) return { label: "未测", variant: "neutral" };
    return { label: formatHeatTrendText(null, delta), variant: "neutral" };
  }
  return {
    label: formatHeatTrendText(rawTrend, delta),
    variant: trendBadgeVariant(rawTrend),
  };
}

function resolveStaleFreshness(entry: QueueWatchedItem): {
  label: string;
  variant: StatusBadgeVariant;
} {
  if (!entry.last_collected_at) {
    return { label: "未测（尚无运行记录）", variant: "warning" };
  }
  if (entry.freshness_status === "stale") {
    return { label: "数据过期", variant: "warning" };
  }
  if (typeof entry.stale_hours === "number" && Number.isFinite(entry.stale_hours)) {
    return { label: `待补跑（超 24 小时）`, variant: "warning" };
  }
  return { label: "待补跑", variant: "warning" };
}

function resolveChecklistProgress(entry: QueueDraftItem): {
  checked: number;
  total: number;
  label: string;
  variant: StatusBadgeVariant;
} {
  if (
    typeof entry.checklist_progress === "string" &&
    entry.checklist_progress.trim().length > 0
  ) {
    const rawProgress = entry.checklist_progress.trim();
    const matched = rawProgress.match(/^(\d+)\s*\/\s*(\d+)$/);
    if (matched) {
      const checked = Number(matched[1]);
      const total = Number(matched[2]);
      return {
        checked,
        total,
        label: `复选清单 ${checked}/${total}`,
        variant:
          total > 0 && checked === total
            ? "success"
            : total > 0
              ? "warning"
              : "neutral",
      };
    }
    return {
      checked: 0,
      total: 0,
      label: `复选清单 ${rawProgress}`,
      variant: "neutral",
    };
  }
  const checklist = entry.approval_checklist ?? [];
  const total = checklist.length;
  const checked = checklist.filter((item) => item.checked).length;
  if (total === 0) {
    return {
      checked: 0,
      total: 0,
      label: "拍板清单待核对",
      variant: "neutral",
    };
  }
  if (checked === total) {
    return {
      checked,
      total,
      label: `复选清单 ${checked}/${total}`,
      variant: "success",
    };
  }
  return {
    checked,
    total,
    label: `复选清单 ${checked}/${total}`,
    variant: "warning",
  };
}

export default function OverviewPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [showScheduler, setShowScheduler] = useState(false);
  const [schedulerForce, setSchedulerForce] = useState(false);
  const [schedulerLimit, setSchedulerLimit] = useState(20);
  const [schedulerResult, setSchedulerResult] =
    useState<SchedulerRunResponse | null>(null);
  const [schedulerError, setSchedulerError] = useState<string | null>(null);
  const [schedulerFeedback, setSchedulerFeedback] = useState<string | null>(
    null,
  );
  const [exploreOpen, setExploreOpen] = useState(false);
  const [exploreFeedback, setExploreFeedback] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ["trend-workbench-overview"],
    queryFn: fetchTrendWorkbenchOverview,
    staleTime: 30_000,
    retry: 1,
  });

  const topicRadarMetaQuery = useQuery({
    queryKey: ["topic-radar", "meta"],
    queryFn: fetchTopicRadarMeta,
    staleTime: 60_000,
  });

  const invalidateOverview = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: ["trend-workbench-overview"],
    });
    void queryClient.invalidateQueries({ queryKey: ["topic-radar"] });
  }, [queryClient]);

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
      setSchedulerFeedback(
        `每日更新调度执行完成：处理 ${outcome.processed} 条，成功 ${outcome.succeeded} 条，失败 ${outcome.failed} 条`,
      );
      invalidateOverview();
    },
    onError: (error) => {
      setSchedulerResult(null);
      setSchedulerError(getErrorMessage(error));
      setSchedulerFeedback(null);
    },
  });

  const overview = overviewQuery.data;

  const tiles = useMemo(() => {
    if (!overview) return [];
    return buildOverviewMetricTiles(overview);
  }, [overview]);

  const hashtags = useMemo(
    () => overview?.decision_queue?.high_heat_unbriefed_hashtags ?? [],
    [overview],
  );
  const pendingBriefs = useMemo(
    () => overview?.decision_queue?.pending_briefs ?? [],
    [overview],
  );
  const pendingDrafts = useMemo(
    () => overview?.decision_queue?.pending_drafts ?? [],
    [overview],
  );
  const staleWatched = useMemo(
    () => overview?.decision_queue?.stale_watched_items ?? [],
    [overview],
  );
  const vocHighlights = useMemo(
    () => overview?.voc_highlights ?? [],
    [overview],
  );
  const viralMechanisms = useMemo(
    () => overview?.viral_low_saturation_mechanisms ?? [],
    [overview],
  );
  const profileCoverage = useMemo(
    () => overview?.profile_coverage ?? [],
    [overview],
  );

  const totalActionable =
    overview?.decision_queue?.total_actionable ??
    hashtags.length + pendingBriefs.length + pendingDrafts.length + staleWatched.length;

  const allEmpty =
    totalActionable === 0 &&
    vocHighlights.length === 0 &&
    viralMechanisms.length === 0 &&
    profileCoverage.length === 0;

  return (
    <>
      <PageHeader
        title="今日起势"
        subtitle="聚合当前工作区的待立项 Hashtag、待拍板选题简报、待锁稿双身份草稿、重点监测时效与 VOC / 爆款冻结摘录；所有指标显式标注来源模式、样本门槛与人工拍板边界。"
        meta={
          <>
            <StatusBadge variant="warning">离线夹具 · 受限样本</StatusBadge>
            <StatusBadge variant="neutral">只读汇总 · 人工拍板</StatusBadge>
          </>
        }
        actions={
          <>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setExploreOpen(true)}
            >
              <Icon icon={Compass} size={14} />
              发起探索
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setSchedulerError(null);
                setSchedulerResult(null);
                setShowScheduler(true);
              }}
              disabled={schedulerMutation.isPending}
            >
              <Icon icon={CalendarClock} size={14} />
              执行每日更新调度
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                void overviewQuery.refetch();
              }}
              disabled={overviewQuery.isFetching}
            >
              <Icon
                icon={RefreshCw}
                size={14}
                className={overviewQuery.isFetching ? "animate-spin" : undefined}
              />
              {overviewQuery.isFetching ? "读取中" : "刷新今日总览"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => router.push("/topic-radar?view=analytics")}
            >
              话题雷达
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => router.push("/voc")}
            >
              评论洞察
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => router.push("/virals")}
            >
              爆款拆解
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => router.push("/briefs")}
            >
              选题简报
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => router.push("/drafts")}
            >
              多身份草稿
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => router.push("/watchlist")}
            >
              重点监测
            </Button>
          </>
        }
      />

      <BoundaryStrip
        items={[
          {
            label: "话题雷达来源",
            value: "离线夹具（provider=offline）",
            tone: "warning",
          },
          {
            label: "VOC / 爆款来源",
            value: "冻结快照（run-20261029-v2 / abi_migtest 2026-10）",
            tone: "warning",
          },
          {
            label: "VOC G7 边界",
            value: "G7 BLOCKED · metric_rows=0 · 定量情绪未测",
            tone: "warning",
          },
          {
            label: "最终拍板",
            value: "人工拍板（不自动发布）",
            tone: "neutral",
          },
        ]}
        note="读取 GET /api/trend-workbench/overview；离线夹具与受限快照不等于全网真相，所有立项、拍板与锁稿动作均须人工确认。"
      />

      {exploreFeedback || schedulerFeedback || (schedulerError && !showScheduler) ? (
        <div className="flex flex-col gap-2">
          {exploreFeedback ? (
            <p
              role="status"
              className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
            >
              {exploreFeedback}
            </p>
          ) : null}
          {schedulerFeedback ? (
            <p
              role="status"
              className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
            >
              {schedulerFeedback}
            </p>
          ) : null}
          {schedulerError && !showScheduler ? (
            <p
              role="alert"
              className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
            >
              {schedulerError}
            </p>
          ) : null}
        </div>
      ) : null}

      {overviewQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在读取今日起势总览与早会拍板队列"
          description="请求 /api/trend-workbench/overview，汇聚待立项 Hashtag、待拍板简报、待锁稿双身份草稿、VOC 原声与爆款机制摘录。"
        />
      ) : null}

      {overviewQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(overviewQuery.error)}
          title="读取今日起势总览失败"
          description="读取失败，这不代表当前工作区没有数据；可能是后端服务暂不可用或请求超时，请稍后重试读取。"
          onRetry={() => {
            void overviewQuery.refetch();
          }}
          reason="GET /api/trend-workbench/overview 请求未成功返回；这不代表没有数据。"
          details={getErrorMessage(overviewQuery.error)}
        />
      ) : null}

      {overview ? (
        <div className="flex flex-col gap-4">
          <section aria-label="今日核心指标" className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[18px] leading-[26px] font-semibold text-[var(--text-primary)]">
                核心指标摘要（7 要素）
              </h2>
              <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                来源：话题雷达离线夹具 + VOC / Virals 冻结快照；VOC 定量指标受 G7 阻断锁定为未测
              </p>
            </div>
            <InlineMetricSummary items={tiles} />
          </section>

          {allEmpty || overview.d10_state === "empty" ? (
            <D10StateBoundary
              state="empty"
              title="当前工作区暂无早会待拍板数据"
              description="当前工作区尚未生成待立项 Hashtag、待拍板简报、待锁稿草稿、VOC 原声摘录或产品档案；这不代表采集失败，可先前往话题雷达或产品档案准备输入。"
              reason="GET /api/trend-workbench/overview 返回空队列与空样本"
              actionLabel="前往话题雷达"
              onAction={() => router.push("/topic-radar?view=candidates")}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,62fr)_minmax(0,38fr)]">
              <section
                aria-label="今日早会优先拍板队列"
                className="flex min-w-0 flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-[18px] leading-[26px] font-semibold text-[var(--text-primary)]">
                      今日早会优先拍板队列
                    </h2>
                    <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                      共 {totalActionable} 项待人工处理；点击动作跳转对应工作台由人工确认，不自动外发或自动发布。
                    </p>
                  </div>
                  <StatusBadge variant="neutral">人工拍板入口</StatusBadge>
                </div>

                {totalActionable === 0 ? (
                  <D10StateBoundary
                    state="empty"
                    title="今日早会队列暂无待拍板条目"
                    description="当前工作区没有待立项 P0/P1 Hashtag、待拍板简报、待锁稿草稿或过期重点监测词。"
                    reason="GET /api/trend-workbench/overview 返回 decision_queue.total_actionable=0"
                  />
                ) : null}

                <section
                  aria-label="待立项高热 P0/P1 Hashtag"
                  className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      待立项高热 P0/P1 Hashtag
                      <span className="ml-1.5 tabular-nums text-[12px] font-normal text-[var(--text-muted)]">
                        {hashtags.length} 条
                      </span>
                    </h3>
                    <Button
                      type="button"
                      variant="tertiary"
                      size="sm"
                      onClick={() => router.push("/topic-radar?view=candidates")}
                    >
                      前往话题雷达
                    </Button>
                  </div>
                  {hashtags.length === 0 ? (
                    <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      当前没有待立项的 P0/P1 高势能 Hashtag。
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {hashtags.map((entry) => {
                        const hashtagText = formatHashtag(
                          entry.hashtag_display ?? entry.keyword,
                        );
                        const country =
                          entry.country_code && entry.country_code.trim().length > 0
                            ? entry.country_code
                            : "Global";
                        const locale =
                          entry.locale && entry.locale.trim().length > 0
                            ? entry.locale
                            : "未测";
                        const priority = entry.usage_priority ?? "未测";
                        const heatScore =
                          typeof entry.heat_score === "number" &&
                          Number.isFinite(entry.heat_score)
                            ? entry.heat_score.toFixed(1)
                            : "未测";
                        const trend = resolveHashtagTrend(entry);
                        return (
                          <li
                            key={entry.id}
                            className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[14px] leading-[22px] font-semibold text-[var(--text-primary)]">
                                  {hashtagText}
                                </span>
                                <StatusBadge variant={priorityBadgeVariant(priority)}>
                                  {priority}
                                </StatusBadge>
                                <StatusBadge variant={trend.variant}>
                                  {trend.label}
                                </StatusBadge>
                              </div>
                              <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                                国家/语种：{country} / {locale} · 平台：{platformDisplay(entry.platform)} · 热度 heat_score：
                                <span className="tabular-nums">{heatScore}</span>
                              </p>
                            </div>
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              onClick={() =>
                                router.push(
                                  `/briefs?item_id=${entry.id}`,
                                )
                              }
                            >
                              立项选题简报
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                <section
                  aria-label="待拍板选题简报"
                  className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      待拍板选题简报
                      <span className="ml-1.5 tabular-nums text-[12px] font-normal text-[var(--text-muted)]">
                        {pendingBriefs.length} 份
                      </span>
                    </h3>
                    <Button
                      type="button"
                      variant="tertiary"
                      size="sm"
                      onClick={() => router.push("/briefs")}
                    >
                      前往选题简报
                    </Button>
                  </div>
                  {pendingBriefs.length === 0 ? (
                    <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      当前没有待拍板的选题简报。
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {pendingBriefs.map((entry) => {
                        const completeness = resolveBriefCompleteness(entry);
                        const statusMeta = briefStatusMeta(entry.status);
                        const country =
                          entry.country_code && entry.country_code.trim().length > 0
                            ? entry.country_code
                            : "Global";
                        const completenessText =
                          completeness.missingLabels.length === 0
                            ? `证据齐备 ${completeness.readyCount}/${completeness.totalCount}`
                            : `证据齐备 ${completeness.readyCount}/${completeness.totalCount} · 未关联：${completeness.missingLabels.join("、")}`;
                        return (
                          <li
                            key={entry.id}
                            className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[14px] leading-[22px] font-medium text-[var(--text-primary)]">
                                  {entry.title || "未命名选题简报"}
                                </span>
                                <StatusBadge variant={statusMeta.variant}>
                                  {statusMeta.label}
                                </StatusBadge>
                              </div>
                              <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                                国家：{country} · {completenessText}
                              </p>
                            </div>
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              onClick={() =>
                                router.push(
                                  `/briefs?brief_id=${entry.id}`,
                                )
                              }
                            >
                              进入拍板
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                <section
                  aria-label="待签认锁稿双身份草稿"
                  className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      待签认锁稿双身份草稿
                      <span className="ml-1.5 tabular-nums text-[12px] font-normal text-[var(--text-muted)]">
                        {pendingDrafts.length} 份
                      </span>
                    </h3>
                    <Button
                      type="button"
                      variant="tertiary"
                      size="sm"
                      onClick={() => router.push("/drafts")}
                    >
                      前往多身份草稿
                    </Button>
                  </div>
                  {pendingDrafts.length === 0 ? (
                    <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      当前没有待签认锁稿的双身份草稿。
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {pendingDrafts.map((entry) => {
                        const progress = resolveChecklistProgress(entry);
                        const statusMeta = draftStatusMeta(entry.status);
                        const title =
                          entry.title ??
                          entry.brief_title ??
                          `双身份草稿 ${truncateIdentifier(entry.id, 8)}`;
                        const country =
                          entry.country_code && entry.country_code.trim().length > 0
                            ? entry.country_code
                            : "Global";
                        const locale =
                          entry.locale && entry.locale.trim().length > 0
                            ? entry.locale
                            : "未测";
                        return (
                          <li
                            key={entry.id}
                            className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[14px] leading-[22px] font-medium text-[var(--text-primary)]">
                                  {title}
                                </span>
                                <StatusBadge variant={statusMeta.variant}>
                                  {statusMeta.label}
                                </StatusBadge>
                                <StatusBadge variant={progress.variant}>
                                  {progress.label}
                                </StatusBadge>
                                <StatusBadge variant="numeric">
                                  v{typeof entry.version === "number" ? entry.version : 1}
                                </StatusBadge>
                              </div>
                              <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                                国家/语种：{country} / {locale} · 商业披露隔离与复选清单全部通过后方可锁稿
                              </p>
                            </div>
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              onClick={() =>
                                router.push(
                                  `/drafts?draft_id=${entry.id}`,
                                )
                              }
                            >
                              签认锁稿
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                <section
                  aria-label="过期或待补跑重点监测词"
                  className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      过期 / 待补跑重点监测词
                      <span className="ml-1.5 tabular-nums text-[12px] font-normal text-[var(--text-muted)]">
                        {staleWatched.length} 条
                      </span>
                    </h3>
                    <Button
                      type="button"
                      variant="tertiary"
                      size="sm"
                      onClick={() => router.push("/watchlist")}
                    >
                      前往重点监测与调度
                    </Button>
                  </div>
                  {staleWatched.length === 0 ? (
                    <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      当前没有过期或待补跑的重点监测词。
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {staleWatched.map((entry) => {
                        const keyword = formatHashtag(entry.keyword);
                        const lastCollected = entry.last_collected_at
                          ? formatTimestamp(entry.last_collected_at)
                          : "未测（尚无运行记录）";
                        const freshness = resolveStaleFreshness(entry);
                        return (
                          <li
                            key={entry.id}
                            className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[14px] leading-[22px] font-medium text-[var(--text-primary)]">
                                  {keyword}
                                </span>
                                <StatusBadge variant={freshness.variant}>
                                  {freshness.label}
                                </StatusBadge>
                              </div>
                              <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                                平台：{platformDisplay(entry.platform)} · 最近采集：{lastCollected}
                              </p>
                            </div>
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => router.push("/watchlist")}
                            >
                              前往补跑
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </section>

              <div className="flex min-w-0 flex-col gap-4">
                <section
                  aria-label="高共鸣 VOC 原声摘录"
                  className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-[18px] leading-[26px] font-semibold text-[var(--text-primary)]">
                        高共鸣 VOC 原声摘录
                      </h2>
                      <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                        run-20261029-v2 冻结快照 · 四 frame 独立分母 · G7 阻断下仅作定性原声证据
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => router.push("/voc")}
                    >
                      查看评论洞察
                    </Button>
                  </div>
                  {vocHighlights.length === 0 ? (
                    <D10StateBoundary
                      state={
                        overview.evidence_boundary?.source_state === "not_built"
                          ? "unconfigured"
                          : "empty"
                      }
                      title="暂无高共鸣 VOC 原声摘录"
                      description="VOC 冻结快照尚未接入或当前工作区暂无命中记录；这不代表没有评论数据，可前往评论洞察查看完整框架计数账本。"
                      actionLabel="前往评论洞察"
                      onAction={() => router.push("/voc")}
                    />
                  ) : (
                    <div className="flex flex-col gap-3">
                      {vocHighlights.slice(0, 4).map((record) => {
                        const annotationCount = record.annotations?.length ?? 0;
                        const sampleSize = annotationCount > 0 ? annotationCount : null;
                        const framesText =
                          record.frames && record.frames.length > 0
                            ? ` · frame：${record.frames.join(" / ")}`
                            : "";
                        return (
                          <EvidenceCard
                            key={record.canonical_id}
                            quote={record.quote || record.text || record.title || "未测"}
                            platform={record.platform || record.source || "未测"}
                            locale={record.language || "未测"}
                            sampleSize={sampleSize}
                            sampleNote={`记录 ${truncateIdentifier(record.canonical_id, 8)}${framesText}${annotationCount > 0 ? ` · 标注 ${annotationCount} 项` : ""}`}
                            provenance="本地快照 · run-20261029-v2"
                            mechanism={record.pain_mechanism_criterion || "未测"}
                            hook={record.reusable_hook_3s || "未测"}
                          />
                        );
                      })}
                    </div>
                  )}
                </section>

                <section
                  aria-label="爆款低饱和机制蓝线摘录"
                  className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-[18px] leading-[26px] font-semibold text-[var(--text-primary)]">
                        爆款低饱和机制蓝线摘录
                      </h2>
                      <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                        abi_migtest 2026-10 快照 · n=288 非随机样本 · 万圣节占比 22.2% 偏态隔离
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => router.push("/virals")}
                    >
                      查看爆款拆解
                    </Button>
                  </div>
                  {viralMechanisms.length === 0 ? (
                    <D10StateBoundary
                      state={
                        overview.evidence_boundary?.source_state === "not_built"
                          ? "unconfigured"
                          : "empty"
                      }
                      title="暂无爆款低饱和机制摘录"
                      description="爆款拆解冻结产物尚未接入或暂无高可复刻低饱和机制；当前不展示伪造机制指标。"
                      actionLabel="前往爆款拆解"
                      onAction={() => router.push("/virals")}
                    />
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {viralMechanisms.slice(0, 3).map((mechanism) => {
                        const clusterId =
                          getViralClusterId(mechanism) || "未标记";
                        const saturationStatusLabel =
                          typeof mechanism.saturation?.status_label === "string"
                            ? mechanism.saturation.status_label
                            : null;
                        const statusLabel =
                          mechanism.status_label ??
                          saturationStatusLabel ??
                          "未测";
                        const highShare =
                          mechanism.replicability?.high_share ??
                          readExtraNumber(mechanism, "high_share");
                        return (
                          <li
                            key={clusterId}
                            className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[14px] leading-[22px] font-medium text-[var(--text-primary)]">
                                <span className="mr-1.5 font-mono text-[12px] text-[var(--text-muted)]">
                                  {clusterId}
                                </span>
                                {mechanism.name}
                              </span>
                              <StatusBadge
                                variant={
                                  mechanism.is_high_replicable_low_saturation
                                    ? "success"
                                    : "neutral"
                                }
                              >
                                {statusLabel}
                              </StatusBadge>
                            </div>
                            <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                              中位播放：{formatMillionPlay(mechanism.median_play)} · 高可复刻占比：
                              {formatPercentShare(highShare)}
                              {mechanism.is_seasonal_skewed ? " · 季节偏态隔离" : ""}
                            </p>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                onClick={() =>
                                  router.push(
                                    `/briefs?viral_cluster=${encodeURIComponent(clusterId)}`,
                                  )
                                }
                              >
                                提取到简报
                              </Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                <section
                  aria-label="欧洲 6 国母婴产品档案覆盖台账"
                  className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-[18px] leading-[26px] font-semibold text-[var(--text-primary)]">
                        欧洲 6 国母婴产品档案覆盖台账
                      </h2>
                      <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                        按产品档案统计关联 Hashtag、P0/P1 词条、简报与草稿覆盖状态
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => router.push("/profiles")}
                    >
                      管理产品档案
                    </Button>
                  </div>
                  {profileCoverage.length === 0 ? (
                    <D10StateBoundary
                      state="empty"
                      title="暂无产品档案"
                      description="当前工作区尚未建立欧洲 6 国母婴产品档案，可先前往产品档案录入原生语种五维词素。"
                      actionLabel="前往产品档案"
                      onAction={() => router.push("/profiles")}
                    />
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {profileCoverage.map((profile) => {
                        const coverage = coverageStatusMeta(profile.coverage_status);
                        const profileName = profile.name || "未命名产品档案";
                        return (
                          <li
                            key={profile.profile_id ?? profile.id ?? profileName}
                            className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                                {profileName}
                              </span>
                              <StatusBadge variant={coverage.variant}>
                                {coverage.label}
                              </StatusBadge>
                            </div>
                            <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-secondary)]">
                              {profile.country_code || "未测"} ·{" "}
                              {profile.target_locale || "未测"} ·{" "}
                              {profile.sub_category || "未测"} ·{" "}
                              {profile.product_name || "未测"}
                            </p>
                            <p className="mt-1 text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
                              Hashtag {formatMetricValue(profile.hashtag_count)} ·
                              P0/P1 {formatMetricValue(profile.p0_p1_count)} · 简报{" "}
                              {formatMetricValue(profile.brief_count)} · 草稿{" "}
                              {formatMetricValue(profile.draft_count)}
                            </p>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          )}
        </div>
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
                {schedulerResult.succeeded} 条 · 失败 {schedulerResult.failed} 条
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

      <ExploreModal
        open={exploreOpen}
        meta={topicRadarMetaQuery.data}
        onClose={() => setExploreOpen(false)}
        onSubmitted={(result) => {
          setExploreFeedback(
            `探索完成：提交 ${result.themes_submitted ?? 0} 个主题 · 运行 ${result.runs.length} 次采集 · 新增 ${result.items_created} 条 · 更新 ${result.items_updated} 条 · 合并去重 ${result.items_merged} 条`,
          );
          invalidateOverview();
        }}
        onViewInRadar={(countryCode, category) => {
          setExploreOpen(false);
          const params = new URLSearchParams();
          params.set("view", "table");
          if (countryCode) params.set("country_code", countryCode);
          if (category) params.set("applicable_category", category);
          params.set("sort", "updated_desc");
          router.push(`/topic-radar?${params.toString()}`);
        }}
      />
    </>
  );
}
