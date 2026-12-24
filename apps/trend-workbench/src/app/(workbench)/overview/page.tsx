"use client";

import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { CalendarClock, ListChecks, RefreshCw } from "lucide-react";
import {
  fetchTrendWorkbenchOverview,
  type TrendWorkbenchOverviewResponse,
} from "@/lib/api/trend-workbench";
import {
  fetchTopicRadarAnalytics,
  fetchTopicRadarItems,
  runTopicRadarScheduler,
  type SchedulerRunResponse,
  type TopicRadarItem,
  type TopicRadarItemList,
} from "@/lib/api/topic-radar";
import {
  countryDisplay,
  formatHashtag,
  formatHeatTrendText,
  normalizePlatformValue,
  platformDisplay,
  trendBadgeVariant,
} from "@/lib/topic-radar";
import { formatMetricNumber, type MetricTileProps } from "@/lib/metric-display";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import { PageHeader } from "@/components/ui/page-header";
import { InlineMetricSummary } from "@/components/ui/inline-metric-summary";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip } from "@/components/ui/form-controls";
import { OverlayPanel } from "@/components/ui/overlay-panel";

type ProductLineOption = Readonly<{
  value: string;
  base: string;
  priority: "P0" | "P1";
  subCategories: readonly string[];
}>;

const PRODUCT_LINES: readonly ProductLineOption[] = [
  {
    value: "吸奶器(P0)",
    base: "吸奶器",
    priority: "P0",
    subCategories: ["吸奶器", "乳房按摩仪"],
  },
  {
    value: "喂养(P0)",
    base: "喂养",
    priority: "P0",
    subCategories: ["奶瓶清洗机", "奶瓶消毒机", "暖奶器"],
  },
  {
    value: "婴幼儿(P0)",
    base: "婴幼儿",
    priority: "P0",
    subCategories: ["婴儿监视器", "白噪音机", "吸鼻器"],
  },
  {
    value: "服纺(P1)",
    base: "服纺",
    priority: "P1",
    subCategories: ["哺乳内衣", "吸奶器内衣", "托腹带", "瑜伽球"],
  },
  {
    value: "家纺与出行(P1)",
    base: "家纺与出行",
    priority: "P1",
    subCategories: ["婴儿背带", "孕妇枕", "婴儿推车"],
  },
];

const SUBCATEGORY_ALIASES: Readonly<Record<string, string>> = {
  电动吸奶器: "吸奶器",
  乳房按摩: "乳房按摩仪",
  奶瓶清洗机: "奶瓶清洗机",
  清洗机: "奶瓶清洗机",
  餐具清洗机: "奶瓶清洗机",
  消毒清洗机: "奶瓶清洗机",
  消毒机: "奶瓶消毒机",
  温奶器: "暖奶器",
  监视器: "婴儿监视器",
  白噪音: "白噪音机",
  安抚白噪音机: "白噪音机",
  哺乳枕: "孕妇枕",
  背带: "婴儿背带",
  推车: "婴儿推车",
};

const RISING_TRENDS: readonly string[] = ["快速上升", "稳定上升"];
const TOP_RISING_LIMIT = 6;

const CARD_CLASS =
  "flex min-w-0 flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4";
const CARD_TITLE_CLASS =
  "text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]";
const ROW_LIST_CLASS = "flex flex-col divide-y divide-[var(--border-hairline)]";
const ROW_META_CLASS =
  "min-w-0 truncate text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]";

type TriageLineLoose = Readonly<{
  product_line?: string | null;
  priority?: string | null;
  total_count?: number | null;
  retained_count?: number | null;
  monitored_count?: number | null;
  pending_count?: number | null;
}>;

type McTriageProgressLoose = Readonly<{
  lines?: readonly TriageLineLoose[] | null;
  total_count?: number | null;
  retained_count?: number | null;
  monitored_count?: number | null;
  pending_count?: number | null;
}>;

type MatrixCellLoose = Readonly<{
  product_line?: string | null;
  retained_count?: number | null;
  monitored_count?: number | null;
  pending_count?: number | null;
  status?: string | null;
}>;

type MatrixRowLoose = Readonly<{
  country_code?: string | null;
  cells?: readonly MatrixCellLoose[] | null;
}>;

type ProductLineCountryMatrixLoose = Readonly<{
  product_lines?: readonly Readonly<{
    value?: string | null;
    sub_categories?: readonly string[] | null;
  }>[] | null;
  countries?: readonly string[] | null;
  rows?: readonly MatrixRowLoose[] | null;
}>;

type AnalyticsLoose = Readonly<{
  total?: number | null;
  mc_triage_progress?: McTriageProgressLoose | null;
  product_line_country_matrix?: ProductLineCountryMatrixLoose | null;
}>;

type LineSummary = Readonly<{
  value: string;
  base: string;
  priority: "P0" | "P1";
  subCategories: readonly string[];
  total: number | null;
  retained: number | null;
  monitored: number | null;
  pending: number | null;
  gapCells: number | null;
  thinCells: number | null;
  totalCells: number | null;
}>;

type OverviewModel = Readonly<{
  lines: readonly LineSummary[];
  retained: number | null;
  monitored: number | null;
  pending: number | null;
  total: number | null;
  live: number | null;
  risingTop: readonly TopicRadarItem[];
}>;

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function formatCount(value: number | null | undefined): string {
  return formatMetricNumber(value) ?? "未测";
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
  const direct = PRODUCT_LINES.find(
    (line) => line.base === stripped || line.value === trimmed,
  );
  if (direct) return direct.base;
  for (const line of PRODUCT_LINES) {
    const canonical = SUBCATEGORY_ALIASES[trimmed] ?? trimmed;
    if (line.subCategories.includes(canonical)) return line.base;
  }
  return "";
}

function resolveItemLineBase(item: TopicRadarItem): string {
  const explicit = (item as TopicRadarItem & { product_line?: string | null })
    .product_line;
  const fromExplicit = normalizeProductLineBase(explicit);
  if (fromExplicit.length > 0) return fromExplicit;
  const categories = item.applicable_categories ?? [];
  for (const category of categories) {
    const matched = normalizeProductLineBase(category);
    if (matched.length > 0) return matched;
  }
  return "";
}

function isCompleteItemList(
  list: TopicRadarItemList | undefined,
): list is TopicRadarItemList {
  if (!list || !Array.isArray(list.items)) return false;
  const total = asFiniteNumber(list.total);
  return total !== null && total <= list.items.length;
}

function buildOverviewModel(input: {
  analytics: AnalyticsLoose | undefined;
  itemsList: TopicRadarItemList | undefined;
  overview: TrendWorkbenchOverviewResponse | undefined;
}): OverviewModel {
  const { analytics, itemsList, overview } = input;
  const progress = analytics?.mc_triage_progress ?? null;
  const progressLines = Array.isArray(progress?.lines) ? progress.lines : [];
  const matrix = analytics?.product_line_country_matrix ?? null;
  const matrixRows = Array.isArray(matrix?.rows) ? matrix.rows : [];
  const completeItems = isCompleteItemList(itemsList) ? itemsList.items : null;

  const lines: LineSummary[] = PRODUCT_LINES.map((line) => {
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
        retained = lineItems.filter((item) => item.status === "monitored")
          .length;
      }
      if (monitored === null) {
        monitored = lineItems.filter(
          (item) =>
            item.status === "monitored" &&
            item.auto_update_enabled === true &&
            normalizePlatformValue(item.platform) !== "facebook",
        ).length;
      }
      if (pending === null) {
        pending = lineItems.filter((item) => item.status === "candidate").length;
      }
    }

    let gapCells: number | null = null;
    let thinCells: number | null = null;
    let totalCells: number | null = null;
    if (matrixRows.length > 0) {
      const cells: MatrixCellLoose[] = [];
      for (const row of matrixRows) {
        for (const cell of row.cells ?? []) {
          if (normalizeProductLineBase(cell.product_line) === line.base) {
            cells.push(cell);
          }
        }
      }
      if (cells.length > 0) {
        totalCells = cells.length;
        gapCells = cells.filter((cell) => {
          const retainedCount = asFiniteNumber(cell.retained_count) ?? 0;
          const pendingCount = asFiniteNumber(cell.pending_count) ?? 0;
          return (
            cell.status === "gap" || retainedCount + pendingCount === 0
          );
        }).length;
        thinCells = cells.filter((cell) => cell.status === "thin").length;
      }
    }

    return {
      value: line.value,
      base: line.base,
      priority: line.priority,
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

  const retainedTotal =
    asFiniteNumber(progress?.retained_count) ??
    (progressLines.length > 0
      ? sumNullable(progressLines.map((line) => asFiniteNumber(line.retained_count)))
      : null) ??
    sumNullable(lines.map((line) => line.retained)) ??
    (completeItems
      ? completeItems.filter((item) => item.status === "monitored").length
      : null);

  const monitoredTotal =
    asFiniteNumber(progress?.monitored_count) ??
    (progressLines.length > 0
      ? sumNullable(
          progressLines.map((line) => asFiniteNumber(line.monitored_count)),
        )
      : null) ??
    sumNullable(lines.map((line) => line.monitored)) ??
    (completeItems
      ? completeItems.filter(
          (item) =>
            item.status === "monitored" &&
            item.auto_update_enabled === true &&
            normalizePlatformValue(item.platform) !== "facebook",
        ).length
      : null);

  const pendingTotal =
    asFiniteNumber(progress?.pending_count) ??
    (progressLines.length > 0
      ? sumNullable(progressLines.map((line) => asFiniteNumber(line.pending_count)))
      : null) ??
    sumNullable(lines.map((line) => line.pending)) ??
    (completeItems
      ? completeItems.filter((item) => item.status === "candidate").length
      : null);

  const totalCount =
    asFiniteNumber(progress?.total_count) ??
    (progressLines.length > 0
      ? sumNullable(progressLines.map((line) => asFiniteNumber(line.total_count)))
      : null) ??
    asFiniteNumber(overview?.metrics?.topic_radar_total_count) ??
    (completeItems ? completeItems.length : asFiniteNumber(analytics?.total));

  const liveFromMetrics = asFiniteNumber(
    overview?.metrics?.topic_radar_live_count,
  );
  const liveFromItems = completeItems
    ? completeItems.filter(
        (item) =>
          typeof item.data_origin === "string" &&
          item.data_origin.startsWith("live_"),
      ).length
    : null;
  const live = liveFromMetrics ?? liveFromItems;

  const risingSet = new Set(RISING_TRENDS);
  const risingTop = (itemsList?.items ?? [])
    .filter((item) => risingSet.has((item.heat_trend ?? "").trim()))
    .slice()
    .sort(
      (left, right) =>
        (asFiniteNumber(right.heat_score) ?? -1) -
        (asFiniteNumber(left.heat_score) ?? -1),
    )
    .slice(0, TOP_RISING_LIMIT);

  return {
    lines,
    retained: retainedTotal,
    monitored: monitoredTotal,
    pending: pendingTotal,
    total: totalCount,
    live,
    risingTop,
  };
}

function TileStatus(value: number | null, loading: boolean): MetricTileProps["status"] {
  if (value === null) return loading ? "computing" : "unevaluated";
  return "evaluated";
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
  const [schedulerFeedback, setSchedulerFeedback] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ["trend-workbench-overview"],
    queryFn: fetchTrendWorkbenchOverview,
    staleTime: 30_000,
    retry: 1,
  });

  const analyticsQuery = useQuery({
    queryKey: ["topic-radar", "analytics", 3],
    queryFn: () => fetchTopicRadarAnalytics(3),
    staleTime: 30_000,
    retry: 1,
  });

  const overviewItemsQuery = useQuery({
    queryKey: ["topic-radar", "overview-items"],
    queryFn: () => fetchTopicRadarItems({ limit: 500 }),
    staleTime: 30_000,
    retry: 1,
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

  const analyticsLoose = analyticsQuery.data as unknown as
    | AnalyticsLoose
    | undefined;

  const model = useMemo(
    () =>
      buildOverviewModel({
        analytics: analyticsLoose,
        itemsList: overviewItemsQuery.data,
        overview: overviewQuery.data,
      }),
    [analyticsLoose, overviewItemsQuery.data, overviewQuery.data],
  );

  const statsLoading = analyticsQuery.isLoading || overviewItemsQuery.isLoading;

  const tiles = useMemo<MetricTileProps[]>(() => {
    const shared = {
      unit: "条",
      window: "当前工作区",
      samplingLayer: "derived" as const,
    };
    return [
      {
        ...shared,
        label: "词库已保留总标签",
        value: model.retained,
        status: TileStatus(model.retained, statsLoading),
        target: "5 大品线正式词库保留合计",
        hint:
          model.retained === null
            ? "分线统计暂未返回"
            : model.total !== null
              ? `共 ${formatCount(model.total)} 条词条`
              : "含重点监测与仅保留",
        explanation:
          "各品线 MC 判断后保留在正式词库的标签总数，包含开启每日更新与仅保留不日更两类。",
      },
      {
        ...shared,
        label: "重点监测日更标签",
        value: model.monitored,
        status: TileStatus(model.monitored, statsLoading),
        target: "保留且开启自动更新的标签",
        hint:
          model.monitored === null
            ? "分线统计暂未返回"
            : "按日更计划自动更新",
        explanation:
          "保留在正式词库且开启自动更新的标签数量；Facebook 为人工维护，不计入自动日更。",
      },
      {
        ...shared,
        label: "待各品线 MC 筛选",
        value: model.pending,
        status: TileStatus(model.pending, statsLoading),
        target: "待筛候选池剩余标签",
        hint:
          model.pending === null
            ? "分线统计暂未返回"
            : "等待各品线 MC 判断",
        explanation:
          "仍留在待筛候选池、尚未由各品线 MC 判断保留或剔除的标签数量。",
      },
      {
        ...shared,
        label: "实时已验量标签",
        value: model.live,
        status:
          model.live === null
            ? TileStatus(null, statsLoading)
            : model.live > 0
              ? "live"
              : "empty",
        samplingLayer: model.live !== null && model.live > 0 ? "live" : "derived",
        target: "已完成实时采集刷新的标签",
        hint:
          model.live === null
            ? "实时核验暂未返回"
            : "已完成实时采集核对",
        explanation:
          "已完成实时采集刷新的标签数量；系统示例与仅手工导入但尚未刷新的条目不计入。",
      },
    ];
  }, [model, statsLoading]);

  const hasPartialError = analyticsQuery.isError || overviewItemsQuery.isError;

  return (
    <>
      <PageHeader
        title="词库统计总览"
        subtitle="先看 5 大品线 MC 筛选进度与缺口，再从上升标签里挑选题"
        actions={
          <>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => router.push("/topic-radar?view=candidates")}
            >
              <Icon icon={ListChecks} size={14} />
              去待筛池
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

      {schedulerFeedback || (schedulerError && !showScheduler) ? (
        <div className="flex flex-col gap-2">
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
          title="正在读取词库统计总览"
          description="正在汇总 5 大品线 MC 筛选进度、缺口格与近期上升标签，请稍候。"
        />
      ) : null}

      {overviewQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(overviewQuery.error)}
          title="读取词库统计总览失败"
          description="读取失败，这不代表当前工作区没有数据；可能是服务暂时不可用或请求超时，请稍后重试。"
          onRetry={() => {
            void overviewQuery.refetch();
            void analyticsQuery.refetch();
            void overviewItemsQuery.refetch();
          }}
          reason="本次读取未成功返回；这不代表没有数据。"
          details={getErrorMessage(overviewQuery.error)}
        />
      ) : null}

      {overviewQuery.data ? (
        <div className="flex flex-col gap-4">
          <section aria-label="词库核心数字">
            <InlineMetricSummary items={tiles} />
          </section>

          {hasPartialError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
            >
              <span>部分统计暂未返回，对应数字显示未测；请稍后重试。</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  if (analyticsQuery.isError) void analyticsQuery.refetch();
                  if (overviewItemsQuery.isError) {
                    void overviewItemsQuery.refetch();
                  }
                }}
              >
                重试读取
              </Button>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,62fr)_minmax(0,38fr)]">
            <section
              aria-label="5 大品线待 MC 筛选与缺口提醒"
              className={CARD_CLASS}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className={CARD_TITLE_CLASS}>
                    5 大品线待 MC 筛选与缺口提醒
                  </h2>
                  <p className={`mt-1 ${ROW_META_CLASS}`}>
                    逐品线查看总采、MC 保留、重点监测、待判断与各市场缺口格数
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => router.push("/topic-radar?view=candidates")}
                  >
                    一键去筛选
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => router.push("/topic-radar?view=analytics")}
                  >
                    去补词
                  </Button>
                </div>
              </div>

              <ul className={ROW_LIST_CLASS}>
                {model.lines.map((line) => (
                  <li
                    key={line.value}
                    className="flex min-w-0 flex-col gap-1.5 py-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="text-[14px] leading-[22px] font-semibold text-[var(--text-primary)]">
                          {line.value}
                        </span>
                        <StatusBadge
                          variant={line.priority === "P0" ? "info" : "neutral"}
                        >
                          {line.priority}
                        </StatusBadge>
                        {line.gapCells === null ? (
                          <StatusBadge variant="neutral">缺口未测</StatusBadge>
                        ) : line.gapCells > 0 ? (
                          <StatusBadge variant="warning">
                            缺口/空白{" "}
                            <span className="tabular-nums">
                              {line.gapCells}
                            </span>{" "}
                            格
                          </StatusBadge>
                        ) : (
                          <StatusBadge variant="success">
                            各市场无空白格
                          </StatusBadge>
                        )}
                        {line.thinCells !== null && line.thinCells > 0 ? (
                          <StatusBadge variant="warning">
                            薄弱{" "}
                            <span className="tabular-nums">
                              {line.thinCells}
                            </span>{" "}
                            格
                          </StatusBadge>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="tertiary"
                          size="sm"
                          onClick={() =>
                            router.push("/topic-radar?view=candidates")
                          }
                        >
                          去待筛池
                        </Button>
                        <Button
                          type="button"
                          variant="tertiary"
                          size="sm"
                          onClick={() =>
                            router.push("/topic-radar?view=analytics")
                          }
                        >
                          去补词
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-[18px] tabular-nums text-[var(--text-secondary)]">
                      <span>
                        总采{" "}
                        <strong className="font-semibold text-[var(--text-primary)]">
                          {formatCount(line.total)}
                        </strong>
                      </span>
                      <span>
                        MC 保留{" "}
                        <strong className="font-semibold text-[var(--text-primary)]">
                          {formatCount(line.retained)}
                        </strong>
                      </span>
                      <span>
                        重点监测{" "}
                        <strong className="font-semibold text-[var(--text-primary)]">
                          {formatCount(line.monitored)}
                        </strong>
                      </span>
                      <span>
                        待判断{" "}
                        <strong className="font-semibold text-[var(--text-primary)]">
                          {formatCount(line.pending)}
                        </strong>
                      </span>
                      <span>
                        缺口/空白格{" "}
                        <strong className="font-semibold text-[var(--text-primary)]">
                          {line.gapCells !== null
                            ? `${line.gapCells} / ${line.totalCells ?? 7}`
                            : "未测"}
                        </strong>
                      </span>
                    </div>

                    <p className={ROW_META_CLASS}>
                      细分品类：{line.subCategories.join(" / ")}
                    </p>
                  </li>
                ))}
              </ul>
            </section>

            <section
              aria-label="近期高热度上升标签 Top 6"
              className={CARD_CLASS}
            >
              <div className="min-w-0">
                <h2 className={CARD_TITLE_CLASS}>
                  近期高热度上升标签 Top 6（一键写选题）
                </h2>
                <p className={`mt-1 ${ROW_META_CLASS}`}>
                  从当前词库筛选快速上升与稳定上升标签，按热度从高到低排列
                </p>
              </div>

              {overviewItemsQuery.isLoading ? (
                <p className={ROW_META_CLASS}>正在读取近期上升标签。</p>
              ) : overviewItemsQuery.isError ? (
                <p className={ROW_META_CLASS}>近期上升标签读取失败，请稍后重试。</p>
              ) : model.risingTop.length === 0 ? (
                <p className={ROW_META_CLASS}>
                  当前没有处于快速上升或稳定上升的标签。
                </p>
              ) : (
                <ul className={ROW_LIST_CLASS}>
                  {model.risingTop.map((entry) => (
                    <li
                      key={entry.id}
                      className="flex min-w-0 items-center justify-between gap-3 py-2"
                    >
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="min-w-0 truncate text-[14px] leading-[22px] font-medium text-[var(--text-primary)]">
                            {formatHashtag(
                              entry.hashtag_display ?? entry.keyword,
                            )}
                          </span>
                          <StatusBadge
                            variant={trendBadgeVariant(entry.heat_trend ?? "")}
                          >
                            {formatHeatTrendText(
                              entry.heat_trend,
                              entry.heat_delta,
                            )}
                          </StatusBadge>
                        </div>
                        <p className={ROW_META_CLASS}>
                          {countryDisplay(entry.country_code)} ·{" "}
                          {platformDisplay(entry.platform)} · 热度{" "}
                          <span className="tabular-nums">
                            {formatMetricNumber(entry.heat_score) ?? "未测"}
                          </span>
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="shrink-0"
                        onClick={() =>
                          router.push(
                            `/briefs?item_id=${encodeURIComponent(entry.id)}`,
                          )
                        }
                      >
                        去写选题
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      ) : null}

      <OverlayPanel
        open={showScheduler}
        onClose={() => setShowScheduler(false)}
        title="更新监测数据"
        description="对已开启自动更新的重点监测标签重新采集最新数据，并重算近期热度变化。人工维护的 Facebook 词条不参与自动更新。"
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
                        <span className="text-[var(--danger-fg)]">
                          {entry.error}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="whitespace-normal text-[12px] leading-[18px] text-[var(--text-muted)]">
                  本次没有需要更新的监测标签；可勾选立即强制刷新，或先在重点监测与日更中开启自动更新。
                </p>
              )}
            </section>
          ) : null}
        </div>
      </OverlayPanel>
    </>
  );
}
