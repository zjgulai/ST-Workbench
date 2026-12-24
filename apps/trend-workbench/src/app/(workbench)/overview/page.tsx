"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { CalendarClock, ChevronRight, Compass, RefreshCw } from "lucide-react";
import {
  fetchTrendWorkbenchOverview,
  type TrendWorkbenchOverviewResponse,
} from "@/lib/api/trend-workbench";
import {
  fetchTopicRadarMeta,
  runTopicRadarScheduler,
  type SchedulerRunResponse,
} from "@/lib/api/topic-radar";
import {
  countryDisplay,
  formatHashtag,
  formatHeatTrendText,
  normalizePlatformValue,
  platformDisplay,
  priorityBadgeVariant,
  trendBadgeVariant,
} from "@/lib/topic-radar";
import { formatMetricNumber, type MetricTileProps } from "@/lib/metric-display";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import { PageHeader } from "@/components/ui/page-header";
import { InlineMetricSummary } from "@/components/ui/inline-metric-summary";
import { HorizontalTabs } from "@/components/ui/horizontal-tabs";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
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
type ProfileCoverageItem =
  TrendWorkbenchOverviewResponse["profile_coverage"][number];

type PriorityTabId = "hashtags" | "briefs-drafts" | "stale";

type BriefDraftRow =
  | { kind: "brief"; entry: QueueBriefItem }
  | { kind: "draft"; entry: QueueDraftItem };

const TOP_ROW_LIMIT = 6;
const VOC_HIGHLIGHT_LIMIT = 2;

const CARD_CLASS =
  "flex min-w-0 flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4";
const CARD_TITLE_CLASS =
  "text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]";
const ROW_LIST_CLASS = "flex flex-col divide-y divide-[var(--border-hairline)]";
const ROW_CLASS = "flex min-w-0 items-center justify-between gap-3 py-2";
const ROW_TITLE_CLASS =
  "min-w-0 max-w-[40%] shrink truncate text-[14px] leading-[22px] font-medium text-[var(--text-primary)]";
const ROW_META_CLASS =
  "min-w-0 truncate text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]";
const NUMERIC_CLASS = "tabular-nums";

function resolveCount(primary: unknown, fallbackList: unknown): number | null {
  if (typeof primary === "number" && Number.isFinite(primary)) return primary;
  if (Array.isArray(fallbackList)) return fallbackList.length;
  return null;
}

function formatCount(value: number | null | undefined): string {
  return formatMetricNumber(value) ?? "未测";
}

function briefStatusMeta(status: string | null | undefined): {
  label: string;
  variant: StatusBadgeVariant;
  actionLabel: string;
} {
  switch (status) {
    case "pending_approval":
      return { label: "待拍板", variant: "warning", actionLabel: "去拍板" };
    case "rejected":
      return { label: "已退回补证", variant: "danger", actionLabel: "去拍板" };
    case "approved":
    case "converted_to_draft":
      return { label: "已批准", variant: "success", actionLabel: "去定稿" };
    default:
      return {
        label: status && status.trim().length > 0 ? status : "未测",
        variant: "neutral",
        actionLabel: "去拍板",
      };
  }
}

function draftProgressMeta(entry: QueueDraftItem): {
  label: string;
  variant: StatusBadgeVariant;
} {
  const raw = entry.checklist_progress?.trim();
  if (raw && raw.length > 0) {
    const matched = raw.match(/^(\d+)\s*\/\s*(\d+)$/);
    if (matched) {
      const checked = Number(matched[1]);
      const total = Number(matched[2]);
      return {
        label: `复选 ${checked}/${total}`,
        variant:
          total > 0 && checked === total
            ? "success"
            : total > 0
              ? "warning"
              : "neutral",
      };
    }
    return { label: `复选 ${raw}`, variant: "neutral" };
  }
  const checklist = entry.approval_checklist ?? [];
  const total = checklist.length;
  if (total === 0) return { label: "复选待核对", variant: "neutral" };
  const checked = checklist.filter((item) => item.checked).length;
  return {
    label: `复选 ${checked}/${total}`,
    variant: checked === total ? "success" : "warning",
  };
}

function resolveHashtagTrend(entry: QueueHashtagItem): {
  label: string;
  variant: StatusBadgeVariant;
} {
  const rawTrend = entry.heat_trend;
  const delta = entry.heat_delta ?? null;
  if (!rawTrend || rawTrend.trim().length === 0) {
    if (delta === null) return { label: "待观察", variant: "neutral" };
    return { label: formatHeatTrendText(null, delta), variant: "neutral" };
  }
  return {
    label: formatHeatTrendText(rawTrend, delta),
    variant: trendBadgeVariant(rawTrend),
  };
}

function staleFreshnessText(entry: QueueWatchedItem): string {
  if (
    typeof entry.stale_hours === "number" &&
    Number.isFinite(entry.stale_hours)
  ) {
    return `超过 ${Math.round(entry.stale_hours)} 小时未更新`;
  }
  if (entry.freshness_status === "stale") return "超过 24 小时未更新";
  return "尚未采集";
}

function PriorityRow({
  title,
  badges,
  meta,
  actionLabel,
  onAction,
}: Readonly<{
  title: string;
  badges?: ReactNode;
  meta: ReactNode;
  actionLabel: string;
  onAction: () => void;
}>) {
  return (
    <li className={ROW_CLASS}>
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
        <span className={ROW_TITLE_CLASS}>{title}</span>
        {badges}
        <span className={ROW_META_CLASS}>{meta}</span>
      </div>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="shrink-0"
        onClick={onAction}
      >
        {actionLabel}
      </Button>
    </li>
  );
}

function EmptyRow({ text }: Readonly<{ text: string }>) {
  return <p className={`py-3 ${ROW_META_CLASS}`}>{text}</p>;
}

function ViewAllLink({
  label,
  onClick,
}: Readonly<{ label: string; onClick: () => void }>) {
  return (
    <Button type="button" variant="tertiary" size="sm" onClick={onClick}>
      {label}
      <Icon icon={ChevronRight} size={14} />
    </Button>
  );
}

function HashtagRowList({
  entries,
}: Readonly<{ entries: readonly QueueHashtagItem[] }>) {
  const router = useRouter();
  return (
    <ul className={ROW_LIST_CLASS}>
      {entries.slice(0, TOP_ROW_LIMIT).map((entry) => {
        const trend = resolveHashtagTrend(entry);
        const priority = entry.usage_priority ?? "";
        return (
          <PriorityRow
            key={entry.id}
            title={formatHashtag(entry.hashtag_display ?? entry.keyword)}
            badges={
              <>
                {priority ? (
                  <StatusBadge variant={priorityBadgeVariant(priority)}>
                    {priority}
                  </StatusBadge>
                ) : null}
                <StatusBadge variant={trend.variant}>{trend.label}</StatusBadge>
              </>
            }
            meta={
              <>
                {countryDisplay(entry.country_code)} ·{" "}
                {platformDisplay(entry.platform)} · 热度{" "}
                <span className={NUMERIC_CLASS}>
                  {formatCount(entry.heat_score)}
                </span>
              </>
            }
            actionLabel="去写选题"
            onAction={() => router.push(`/briefs?item_id=${entry.id}`)}
          />
        );
      })}
    </ul>
  );
}

function BriefDraftRowList({ rows }: Readonly<{ rows: readonly BriefDraftRow[] }>) {
  const router = useRouter();
  return (
    <ul className={ROW_LIST_CLASS}>
      {rows.slice(0, TOP_ROW_LIMIT).map((row) => {
        if (row.kind === "brief") {
          const statusMeta = briefStatusMeta(row.entry.status);
          return (
            <PriorityRow
              key={`brief-${row.entry.id}`}
              title={row.entry.title || "未命名选题单"}
              badges={
                <StatusBadge variant={statusMeta.variant}>
                  {statusMeta.label}
                </StatusBadge>
              }
              meta={countryDisplay(row.entry.country_code)}
              actionLabel={statusMeta.actionLabel}
              onAction={() => router.push(`/briefs?brief_id=${row.entry.id}`)}
            />
          );
        }
        const progress = draftProgressMeta(row.entry);
        return (
          <PriorityRow
            key={`draft-${row.entry.id}`}
            title={
              row.entry.title ?? row.entry.brief_title ?? "未命名脚本草稿"
            }
            badges={
              <StatusBadge className={NUMERIC_CLASS} variant={progress.variant}>
                {progress.label}
              </StatusBadge>
            }
            meta={
              <>
                {countryDisplay(row.entry.country_code)} ·{" "}
                {row.entry.locale || "未测"}
              </>
            }
            actionLabel="去定稿"
            onAction={() => router.push(`/drafts?draft_id=${row.entry.id}`)}
          />
        );
      })}
    </ul>
  );
}

function StaleRowList({
  entries,
}: Readonly<{ entries: readonly QueueWatchedItem[] }>) {
  const router = useRouter();
  return (
    <ul className={ROW_LIST_CLASS}>
      {entries.slice(0, TOP_ROW_LIMIT).map((entry) => (
        <PriorityRow
          key={entry.id}
          title={formatHashtag(entry.keyword)}
          meta={
            <>
              {countryDisplay(entry.country_code)} ·{" "}
              {platformDisplay(entry.platform)} · {staleFreshnessText(entry)}
            </>
          }
          actionLabel="去刷新"
          onAction={() => router.push("/watchlist")}
        />
      ))}
    </ul>
  );
}

function VocHighlightCard({
  record,
  expanded,
  onToggle,
}: Readonly<{
  record: VocHighlightItem;
  expanded: boolean;
  onToggle: () => void;
}>) {
  const originalText = record.quote || record.text || record.title || "";
  return (
    <article className="flex flex-col gap-1.5">
      <p className="text-[13px] leading-[20px]">
        <span className={ROW_META_CLASS}>核心痛点：</span>
        <span className="font-semibold text-[var(--text-primary)]">
          {record.pain_mechanism_criterion || "未测"}
        </span>
      </p>
      <p className="text-[13px] leading-[20px]">
        <span className={ROW_META_CLASS}>开场钩子：</span>
        <span className="font-semibold text-[var(--text-primary)]">
          {record.reusable_hook_3s || "未测"}
        </span>
      </p>
      <p
        className={`text-[12px] leading-[18px] text-[var(--text-secondary)] ${
          expanded ? "" : "line-clamp-3"
        }`}
      >
        {originalText}
      </p>
      <div className="flex items-center justify-between gap-2">
        <span className={ROW_META_CLASS}>{platformDisplay(record.platform)}</span>
        <Button
          type="button"
          variant="tertiary"
          size="sm"
          aria-expanded={expanded}
          onClick={onToggle}
        >
          {expanded ? "收起原文" : "展开原文"}
        </Button>
      </div>
    </article>
  );
}

function ProfileProgressTable({
  profiles,
}: Readonly<{ profiles: readonly ProfileCoverageItem[] }>) {
  return (
    <table className="w-full border-collapse text-[12px] leading-[18px]">
      <thead>
        <tr className="text-[var(--text-muted)]">
          <th scope="col" className="py-1.5 text-left font-medium">
            国家 · 产品名
          </th>
          <th scope="col" className="py-1.5 text-right font-medium">
            已备 P0/P1 词数
          </th>
          <th scope="col" className="py-1.5 text-right font-medium">
            脚本数
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-[var(--border-hairline)]">
        {profiles.map((profile, index) => (
          <tr key={profile.profile_id ?? profile.id ?? `profile-${index}`}>
            <td className="py-1.5 text-[var(--text-primary)]">
              {countryDisplay(profile.country_code)} ·{" "}
              {profile.product_name || profile.name}
            </td>
            <td className={`py-1.5 text-right ${NUMERIC_CLASS} text-[var(--text-secondary)]`}>
              {formatCount(profile.p0_p1_count)}
            </td>
            <td className={`py-1.5 text-right ${NUMERIC_CLASS} text-[var(--text-secondary)]`}>
              {formatCount(profile.draft_count)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function OverviewPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<PriorityTabId>("hashtags");
  const [expandedVocIndex, setExpandedVocIndex] = useState<number | null>(null);
  const [showScheduler, setShowScheduler] = useState(false);
  const [schedulerForce, setSchedulerForce] = useState(false);
  const [schedulerLimit, setSchedulerLimit] = useState(20);
  const [schedulerResult, setSchedulerResult] =
    useState<SchedulerRunResponse | null>(null);
  const [schedulerError, setSchedulerError] = useState<string | null>(null);
  const [schedulerFeedback, setSchedulerFeedback] = useState<string | null>(null);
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
    void queryClient.invalidateQueries({ queryKey: ["trend-workbench-overview"] });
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
        `更新完成：共处理 ${outcome.processed} 条，成功 ${outcome.succeeded} 条，失败 ${outcome.failed} 条`,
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
  const staleRefreshable = useMemo(
    () =>
      staleWatched.filter(
        (entry) => normalizePlatformValue(entry.platform) !== "facebook",
      ),
    [staleWatched],
  );
  const vocHighlights = useMemo(
    () => (overview?.voc_highlights ?? []).slice(0, VOC_HIGHLIGHT_LIMIT),
    [overview],
  );
  const profileCoverage = useMemo(
    () => overview?.profile_coverage ?? [],
    [overview],
  );
  const briefDraftRows = useMemo<BriefDraftRow[]>(
    () => [
      ...pendingBriefs.map((entry) => ({ kind: "brief" as const, entry })),
      ...pendingDrafts.map((entry) => ({ kind: "draft" as const, entry })),
    ],
    [pendingBriefs, pendingDrafts],
  );

  const tiles = useMemo<MetricTileProps[]>(() => {
    if (!overview) return [];
    const metrics = overview.metrics;
    const unbriefed = resolveCount(metrics?.unbriefed_p0_p1_count, hashtags);
    const pendingBriefCount =
      resolveCount(metrics?.pending_brief_count, pendingBriefs) ??
      pendingBriefs.length;
    const pendingDraftCount =
      resolveCount(metrics?.pending_draft_count, pendingDrafts) ??
      pendingDrafts.length;
    const activeProfiles =
      resolveCount(metrics?.active_profile_count, profileCoverage) ??
      profileCoverage.length;
    const liveCount = metrics?.topic_radar_live_count ?? 0;
    const totalCount = metrics?.topic_radar_total_count ?? 0;

    return [
      {
        label: "待选题高优标签",
        value: unbriefed,
        status: "evaluated",
        samplingLayer: "derived",
        hint: "P0/P1 尚未排期标签",
        explanation: "尚未关联选题单的高优 Hashtag 数量，按热度与优先级排序。",
      },
      {
        label: "待确认选题与草稿",
        value: pendingBriefCount + pendingDraftCount,
        status: "evaluated",
        samplingLayer: "derived",
        hint: `${pendingBriefCount} 份选题单 · ${pendingDraftCount} 份脚本待定稿`,
        explanation: "待确认的选题单与待定稿脚本草稿合计。",
      },
      {
        label: "超 24h 待更新标签",
        value: staleRefreshable.length,
        status: "evaluated",
        samplingLayer: "derived",
        hint: "点击去批量刷新",
        hintHref: "/watchlist",
        explanation:
          "超过 24 小时未刷新或尚未采集的可自动更新监测标签，不含人工维护的 Facebook。",
      },
      {
        label: "词库实时数据覆盖",
        numerator: liveCount,
        denominator: totalCount,
        value: liveCount,
        status: liveCount > 0 ? "live" : "empty",
        samplingLayer: liveCount > 0 ? "live" : undefined,
        hint: `覆盖欧洲 6 国 · ${activeProfiles} 个母婴档案`,
        hintHref: "/topic-radar",
        explanation: "已完成实时采集刷新的词条数占总词库词条数的比例。",
      },
    ];
  }, [
    overview,
    hashtags,
    pendingBriefs,
    pendingDrafts,
    staleRefreshable,
    profileCoverage,
  ]);

  const totalActionable =
    overview?.decision_queue?.total_actionable ??
    hashtags.length +
      pendingBriefs.length +
      pendingDrafts.length +
      staleWatched.length;

  const allEmpty =
    totalActionable === 0 &&
    vocHighlights.length === 0 &&
    profileCoverage.length === 0;

  const viewAll = useCallback(() => {
    if (activeTab === "hashtags") {
      router.push("/topic-radar?view=candidates");
      return;
    }
    if (activeTab === "briefs-drafts") {
      router.push("/briefs");
      return;
    }
    router.push("/watchlist");
  }, [activeTab, router]);

  return (
    <>
      <PageHeader
        title="今日待办"
        subtitle="每天先看核心数字，再处理最紧迫待办"
        actions={
          <>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setExploreOpen(true)}
            >
              <Icon icon={Compass} size={14} />
              挖掘新标签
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
              更新监测数据
            </Button>
          </>
        }
      />

      {exploreFeedback || schedulerFeedback || (schedulerError && !showScheduler) ? (
        <div className="flex flex-col gap-2">
          {exploreFeedback ? (
            <p
              role="status"
              className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
            >
              {exploreFeedback}
            </p>
          ) : null}
          {schedulerFeedback ? (
            <p
              role="status"
              className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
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
          title="正在读取今日待办"
          description="正在汇总待选题标签、待确认选题与脚本、待更新监测词与用户痛点，请稍候。"
        />
      ) : null}

      {overviewQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(overviewQuery.error)}
          title="读取今日待办失败"
          description="读取失败，这不代表当前工作区没有数据；可能是服务暂时不可用或请求超时，请稍后重试。"
          onRetry={() => {
            void overviewQuery.refetch();
          }}
          reason="本次读取未成功返回；这不代表没有数据。"
          details={getErrorMessage(overviewQuery.error)}
        />
      ) : null}

      {overview ? (
        <div className="flex flex-col gap-4">
          <section aria-label="今日核心数字">
            <InlineMetricSummary items={tiles} />
          </section>

          {allEmpty || overview.d10_state === "empty" ? (
            <D10StateBoundary
              state="empty"
              title="当前工作区暂无待办数据"
              description="还没有待选题标签、待确认选题与脚本、待更新监测词或用户痛点；可先挖掘新标签或维护产品档案。"
              actionLabel="去挖掘新标签"
              onAction={() => setExploreOpen(true)}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,62fr)_minmax(0,38fr)]">
              <section aria-label="优先处理事项" className={CARD_CLASS}>
                <h2 className={CARD_TITLE_CLASS}>优先处理事项</h2>

                <HorizontalTabs
                  tabs={[
                    { id: "hashtags", label: "高优标签待选题", count: hashtags.length },
                    {
                      id: "briefs-drafts",
                      label: "选题与脚本待定稿",
                      count: pendingBriefs.length + pendingDrafts.length,
                    },
                    { id: "stale", label: "监测词待更新", count: staleRefreshable.length },
                  ]}
                  value={activeTab}
                  onChange={(id) => setActiveTab(id as PriorityTabId)}
                  ariaLabel="优先处理事项分类"
                />

                <div
                  role="tabpanel"
                  id={`tabpanel-${activeTab}`}
                  aria-labelledby={`tab-${activeTab}`}
                  className="min-w-0"
                >
                  {activeTab === "hashtags" ? (
                    hashtags.length === 0 ? (
                      <EmptyRow text="当前没有待选题的高优标签。" />
                    ) : (
                      <HashtagRowList entries={hashtags} />
                    )
                  ) : null}

                  {activeTab === "briefs-drafts" ? (
                    briefDraftRows.length === 0 ? (
                      <EmptyRow text="当前没有待确认的选题单或待定稿脚本。" />
                    ) : (
                      <BriefDraftRowList rows={briefDraftRows} />
                    )
                  ) : null}

                  {activeTab === "stale" ? (
                    staleRefreshable.length === 0 ? (
                      <EmptyRow text="当前没有待更新的监测词。" />
                    ) : (
                      <StaleRowList entries={staleRefreshable} />
                    )
                  ) : null}
                </div>

                <div className="flex justify-start">
                  <ViewAllLink label="查看全部" onClick={viewAll} />
                </div>
              </section>

              <div className="flex min-w-0 flex-col gap-4">
                <section aria-label="近期高赞用户痛点" className={CARD_CLASS}>
                  <h2 className={CARD_TITLE_CLASS}>近期高赞用户痛点</h2>

                  {vocHighlights.length === 0 ? (
                    <p className={ROW_META_CLASS}>暂时还没有可展示的用户痛点。</p>
                  ) : (
                    <div className="flex flex-col gap-4">
                      {vocHighlights.map((record, index) => (
                        <VocHighlightCard
                          key={`voc-${index}`}
                          record={record}
                          expanded={expandedVocIndex === index}
                          onToggle={() =>
                            setExpandedVocIndex(
                              expandedVocIndex === index ? null : index,
                            )
                          }
                        />
                      ))}
                    </div>
                  )}

                  <div className="flex justify-start">
                    <ViewAllLink
                      label="查看全部用户痛点"
                      onClick={() => router.push("/voc")}
                    />
                  </div>
                </section>

                <section aria-label="各国产品档案进度" className={CARD_CLASS}>
                  <h2 className={CARD_TITLE_CLASS}>各国产品档案进度</h2>

                  {profileCoverage.length === 0 ? (
                    <p className={ROW_META_CLASS}>当前还没有产品档案。</p>
                  ) : (
                    <ProfileProgressTable profiles={profileCoverage} />
                  )}

                  <div className="flex justify-start">
                    <ViewAllLink
                      label="管理产品档案"
                      onClick={() => router.push("/profiles")}
                    />
                  </div>
                </section>
              </div>
            </div>
          )}
        </div>
      ) : null}

      <OverlayPanel
        open={showScheduler}
        onClose={() => setShowScheduler(false)}
        title="更新监测数据"
        description="对已开启自动更新的监测标签重新采集最新数据，并重算近期热度变化。人工维护的 Facebook 词条不参与自动更新。"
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
                icon={RefreshCw}
                size={14}
                className={schedulerMutation.isPending ? "animate-spin" : undefined}
              />
              {schedulerMutation.isPending ? "正在更新监测数据" : "开始更新监测数据"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <section className="grid gap-3 sm:grid-cols-2">
            <InputField
              label="单次最多更新条数"
              type="number"
              min={1}
              max={500}
              value={schedulerLimit}
              hint="允许范围 1 到 500 条"
              onChange={(event) => setSchedulerLimit(Number(event.target.value))}
            />
            <div className="flex flex-col justify-end gap-1.5">
              <CheckboxChip
                label="忽略预定时间，立即强制刷新"
                checked={schedulerForce}
                onChange={setSchedulerForce}
              />
              <p className={ROW_META_CLASS}>未勾选时只更新已到期的监测标签。</p>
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
                更新完成：共处理 {schedulerResult.processed} 条，成功{" "}
                {schedulerResult.succeeded} 条，失败 {schedulerResult.failed} 条
              </p>
              {schedulerResult.results.length > 0 ? (
                <ul className="flex max-h-[260px] flex-col gap-1.5 overflow-y-auto">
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
                      <span className={ROW_META_CLASS}>
                        {platformDisplay(entry.platform)}
                      </span>
                      {entry.error ? (
                        <span className="text-[var(--danger-fg)]">{entry.error}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="whitespace-normal text-[12px] leading-[18px] text-[var(--text-muted)]">
                  本次没有需要更新的监测标签；可勾选立即强制刷新，或先在监测列表开启自动更新。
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
            `挖掘完成：提交 ${result.themes_submitted ?? 0} 个主题 · 新增 ${result.items_created} 条 · 更新 ${result.items_updated} 条 · 合并去重 ${result.items_merged} 条`,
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
