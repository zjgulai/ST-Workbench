"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  CalendarClock,
  Database,
  Sparkles,
  Target,
} from "lucide-react";
import { fetchTrendWorkbenchOverview } from "@/lib/api/trend-workbench";
import {
  fetchTopicRadarAnalytics,
  fetchTopicRadarItems,
  fetchTopicRadarMeta,
  runTopicRadarScheduler,
  type SchedulerRunResponse,
} from "@/lib/api/topic-radar";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import { PageHeader } from "@/components/ui/page-header";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import {
  DonutDistributionCard,
  HeroKpiCard,
} from "@/components/powertools";
import {
  buildOverviewViewModel,
  formatOverviewCount,
} from "@/components/overview/overview-model";
import { OverviewHeatmapSection } from "@/components/overview/OverviewHeatmapSection";
import { OverviewPlatformTable } from "@/components/overview/OverviewPlatformTable";
import { OverviewSchedulerModal } from "@/components/overview/OverviewSchedulerModal";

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

  const metaQuery = useQuery({
    queryKey: ["topic-radar", "meta"],
    queryFn: fetchTopicRadarMeta,
    staleTime: 60_000,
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

  const model = useMemo(
    () =>
      buildOverviewViewModel({
        analytics: analyticsQuery.data,
        itemsList: overviewItemsQuery.data,
        overview: overviewQuery.data,
        meta: metaQuery.data,
      }),
    [
      analyticsQuery.data,
      overviewItemsQuery.data,
      overviewQuery.data,
      metaQuery.data,
    ],
  );

  const hasPartialError = analyticsQuery.isError || overviewItemsQuery.isError;
  const statsLoading = analyticsQuery.isLoading || overviewItemsQuery.isLoading;

  const isAllEmpty =
    Boolean(overviewQuery.data) &&
    !statsLoading &&
    !hasPartialError &&
    (model.total === 0 || model.total === null) &&
    model.itemsLoadedCount === 0;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <PageHeader
        title="词库统计总览"
        subtitle="全局检视欧洲 7 市场 × 15 细分品类覆盖密度、五大品线梳理进度与各平台原生口径"
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 rounded-full bg-[var(--bg-subtle)] px-3.5 py-1.5 text-[12px] leading-[18px] font-medium text-[var(--text-primary)]">
            <span
              className="status-dot"
              style={{ backgroundColor: "var(--dot-brand)" }}
              aria-hidden="true"
            />
            {model.scopeLabel}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
            <span
              className="status-dot"
              style={{
                backgroundColor: hasPartialError
                  ? "var(--dot-warning)"
                  : model.live && model.live > 0
                    ? "var(--dot-healthy)"
                    : "var(--dot-neutral)",
              }}
              aria-hidden="true"
            />
            {model.syncSummary}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="tertiary"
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
          <Link
            href="/topic-radar?action=seo-import"
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[8px] border border-[var(--border-control)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[13px] leading-[18px] font-medium whitespace-nowrap text-[var(--text-primary)] transition-colors duration-[120ms] hover:bg-[var(--bg-subtle)]"
          >
            <Icon icon={Sparkles} size={14} />
            从 SEO 词表生成标签
          </Link>
          <Link
            href="/topic-radar"
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[8px] bg-[var(--brand-primary)] px-3.5 py-1.5 text-[13px] leading-[18px] font-medium whitespace-nowrap text-[var(--text-inverse)] transition-colors duration-[120ms] hover:bg-[var(--brand-hover)]"
          >
            <span>进入词库</span>
            <Icon icon={ArrowUpRight} size={14} />
          </Link>
        </div>
      </div>

      {schedulerFeedback || (schedulerError && !showScheduler) ? (
        <div className="flex flex-col gap-2">
          {schedulerFeedback ? (
            <p
              role="status"
              className="rounded-[10px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3.5 py-2.5 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
            >
              {schedulerFeedback}
            </p>
          ) : null}
          {schedulerError && !showScheduler ? (
            <p
              role="alert"
              className="rounded-[10px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2.5 text-[12px] leading-[18px] text-[var(--danger-fg)]"
            >
              {sanitizeDisplayText(schedulerError)}
            </p>
          ) : null}
        </div>
      ) : null}

      {overviewQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在读取词库统计总览"
          description="正在汇总五大品线词量分布、市场覆盖热力与各平台原生统计口径，请稍候。"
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
            void metaQuery.refetch();
          }}
          reason="本次读取未成功返回；这不代表没有数据。"
          details={sanitizeDisplayText(getErrorMessage(overviewQuery.error))}
        />
      ) : null}

      {overviewQuery.data ? (
        <div className="flex min-w-0 flex-col gap-5">
          {hasPartialError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-2.5 text-[12px] leading-[18px] text-[var(--danger-fg)]"
            >
              <span>部分分线统计暂未返回，对应数值显示待采集；请稍后重试。</span>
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

          {isAllEmpty ? (
            <D10StateBoundary
              state="empty"
              title="当前工作区暂无词库标签"
              description="可先从 SEO 词表导入生成候选标签，或前往词库手动补录。"
              actionLabel="前往词库"
              onAction={() => router.push("/topic-radar?action=seo-import")}
            />
          ) : null}

          {/* Layer 1: 3 Hero KPI Cards */}
          <section
            aria-label="词库核心统计"
            className="grid grid-cols-1 gap-4 lg:grid-cols-3"
          >
            {statsLoading && model.total === null ? (
              [0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  aria-busy="true"
                  className="powertools-card flex min-w-0 flex-col justify-between gap-3 p-[var(--density-card-pad)]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-1 flex-col gap-2">
                      <span className="skeleton-metric h-4 w-24 rounded-[6px] bg-[var(--bg-subtle)]" />
                      <span className="skeleton-metric h-8 w-28 rounded-[6px] bg-[var(--bg-subtle)]" />
                      <span className="skeleton-metric h-4 w-40 rounded-[6px] bg-[var(--bg-subtle)]" />
                    </div>
                    <span className="skeleton-metric h-8 w-8 shrink-0 rounded-[10px] bg-[var(--bg-subtle)]" />
                  </div>
                  <span className="skeleton-metric h-[36px] w-full rounded-[6px] bg-[var(--bg-subtle)]" />
                </div>
              ))
            ) : (
              <>
                <HeroKpiCard
                  label="词库总标签"
                  value={formatOverviewCount(model.total)}
                  unit={model.total !== null ? "条" : undefined}
                  subtitle="正式词库保留与待筛池合计"
                  icon={Database}
                  sparkline={model.activitySparkline ?? []}
                  sparklineColorVar="var(--cat-1)"
                  sparklineAriaLabel="近期词库标签更新分布"
                  infoText="统计当前工作区内已保留、待各品线 MC 筛选及手工补录的全部标签总量。"
                  breakdown={[
                    {
                      label: "已保留",
                      value: formatOverviewCount(model.retained),
                      dotColorVar: "var(--dot-healthy)",
                    },
                    {
                      label: "待 MC 筛选",
                      value: formatOverviewCount(model.pending),
                      dotColorVar: "var(--dot-warning)",
                    },
                    {
                      label: model.isItemsTruncated ? "手工补录(已读)" : "手工补录",
                      value: formatOverviewCount(model.manualCount),
                      dotColorVar: "var(--cat-4)",
                    },
                  ]}
                />

                <HeroKpiCard
                  label="实时已验量标签"
                  value={formatOverviewCount(model.live)}
                  unit={model.live !== null ? "条" : undefined}
                  subtitle="已完成实时采集核验的词条"
                  icon={Activity}
                  sparkline={model.liveSparkline ?? []}
                  sparklineColorVar="var(--cat-2)"
                  sparklineAriaLabel="近期实时采集核验趋势"
                  infoText="仅计入已完成实时采集核验且有真实话题量的词条；系统示例与待核总量的样本词条不计入。"
                  breakdown={[
                    {
                      label: model.isItemsTruncated ? "原帖样本(已读)" : "原帖样本",
                      value:
                        model.samplePostCount === null
                          ? "待采集"
                          : `${formatOverviewCount(model.samplePostCount)} 条`,
                      dotColorVar: "var(--dot-brand)",
                    },
                    {
                      label: "已验品线覆盖",
                      value:
                        model.liveLineCoverage === null
                          ? "待采集"
                          : `${model.liveLineCoverage} / 5 线`,
                      dotColorVar: "var(--cat-2)",
                    },
                  ]}
                />

                <HeroKpiCard
                  label="重点监测与必带词"
                  value={formatOverviewCount(model.monitored)}
                  unit={model.monitored !== null ? "条" : undefined}
                  subtitle="保留且开启自动更新的重点监测标签"
                  icon={Target}
                  sparkline={model.monitoredSparkline ?? []}
                  sparklineColorVar="var(--cat-3)"
                  sparklineAriaLabel="近期重点监测词更新趋势"
                  infoText={`按日更计划自动更新的重点词条；Facebook 人工维护词条（${model.fbManualCount === null ? "待统计" : `${formatOverviewCount(model.fbManualCount)} 条`}）不计入自动日更。`}
                  breakdown={[
                    {
                      label: "P0 必带",
                      value: formatOverviewCount(model.p0Count),
                      dotColorVar: "var(--dot-healthy)",
                    },
                    {
                      label: "P1 推荐",
                      value: formatOverviewCount(model.p1Count),
                      dotColorVar: "var(--dot-info)",
                    },
                    {
                      label: "24h 新鲜",
                      value: formatOverviewCount(model.fresh24hCount),
                      dotColorVar: "var(--cat-3)",
                    },
                  ]}
                />
              </>
            )}
          </section>

          {/* Layer 2: 7 Markets x 15 Subcategories Discrete Matrix Heatmap */}
          <OverviewHeatmapSection
            analytics={analyticsQuery.data}
            itemsList={overviewItemsQuery.data}
            isLoading={statsLoading}
          />

          {/* Layer 3: 5 Product Lines Donut Distribution */}
          <section aria-label="五大品线词量分布与 MC 梳理进度">
            <DonutDistributionCard
              title="五大品线词量分布与 MC 梳理进度"
              subtitle="环形展示各品线词量占比，右侧 15 格条带映射监测、仅保留、待筛与未覆盖进度"
              centerValue={formatOverviewCount(model.total)}
              centerLabel="词库总标签"
              segments={model.donutSegments}
              size={168}
              layout="split"
              emptyLabel="暂无数据"
              ariaLabel="五大品线词量分布与 MC 梳理进度"
            />
          </section>

          {/* Layer 4: Borderless Platform Native Table + Top 6 Rising Hashtags */}
          <OverviewPlatformTable
            platformRows={model.platformRows}
            risingTop={model.risingTop}
            isLoading={overviewItemsQuery.isLoading}
            isError={overviewItemsQuery.isError}
          />
        </div>
      ) : null}

      <OverviewSchedulerModal
        open={showScheduler}
        onClose={() => setShowScheduler(false)}
        limit={schedulerLimit}
        force={schedulerForce}
        isPending={schedulerMutation.isPending}
        result={schedulerResult}
        error={schedulerError}
        onLimitChange={setSchedulerLimit}
        onForceChange={setSchedulerForce}
        onRun={() => schedulerMutation.mutate()}
      />
    </div>
  );
}
