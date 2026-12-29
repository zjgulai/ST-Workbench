"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Activity, Gauge, RefreshCw, Wallet } from "lucide-react";
import {
  fetchSourcesRegistry,
  probeSourceBalances,
  type Phase2LiveEngines,
} from "@/lib/api/trend-workbench";
import { fetchSourcesTelemetry } from "@/lib/api/providers";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import { formatQuotaUsage } from "@/lib/topic-radar-phase2";
import { formatCount } from "@/lib/trend-workbench";
import {
  DiscreteMatrixHeatmap,
  DonutDistributionCard,
  HealthBlockTimeline,
  HeroKpiCard,
} from "@/components/powertools";
import { PageHeader } from "@/components/ui/page-header";
import { SpringSegmentedTabs } from "@/components/ui/SpringSegmentedTabs";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { AdvancedDiagnostics } from "./advanced-diagnostics";
import { SourcesEventsTable } from "./sources-events-table";
import {
  HEATMAP_MODE_OPTIONS,
  HEATMAP_SPAN_OPTIONS,
  TELEMETRY_WINDOW_OPTIONS,
  buildDualChannelSummary,
  buildHealthTimelineRows,
  buildProviderDonutModel,
  buildUsageHeatmapModel,
  computeTotalBalanceSummary,
  formatCheckedUtc,
  formatQuotaPercentNumber,
  formatUsdCap,
  formatUsdFixed,
  type TelemetryWindowDays,
  type UsageHeatmapMode,
  type UsageHeatmapSpan,
} from "./sources-telemetry-helpers";

const DEFAULT_WINDOW_DAYS: TelemetryWindowDays = 7;

export function SourcesWorkbench() {
  const [windowDays, setWindowDays] =
    useState<TelemetryWindowDays>(DEFAULT_WINDOW_DAYS);
  const [heatmapMode, setHeatmapMode] = useState<UsageHeatmapMode>("calls");
  const [heatmapSpan, setHeatmapSpan] = useState<UsageHeatmapSpan>("24h");
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [probeSnapshot, setProbeSnapshot] =
    useState<Phase2LiveEngines | null>(null);

  const registryQuery = useQuery({
    queryKey: ["trend-workbench", "sources", "registry"],
    queryFn: fetchSourcesRegistry,
  });

  const telemetryQuery = useQuery({
    queryKey: ["trend-workbench", "sources", "telemetry", windowDays],
    queryFn: () => fetchSourcesTelemetry(windowDays, 30),
  });

  const probeMutation = useMutation({
    mutationFn: probeSourceBalances,
    onSuccess: (data) => {
      setProbeSnapshot(data.phase2_live_engines);
      void registryQuery.refetch();
      void telemetryQuery.refetch();
    },
  });

  const registry = registryQuery.data;
  const telemetry = telemetryQuery.data;
  const phase2Engines = probeSnapshot ?? registry?.phase2_live_engines ?? null;
  const hero = telemetry?.hero_kpis ?? null;

  const balanceSummary = useMemo(
    () =>
      computeTotalBalanceSummary(phase2Engines, probeMutation.data?.checked_at),
    [phase2Engines, probeMutation.data?.checked_at],
  );

  const dualChannelSummary = useMemo(
    () => buildDualChannelSummary(telemetry, phase2Engines),
    [telemetry, phase2Engines],
  );

  const heatmapModel = useMemo(
    () =>
      buildUsageHeatmapModel(
        telemetry?.usage_heatmap ?? [],
        heatmapMode,
        heatmapSpan,
      ),
    [telemetry?.usage_heatmap, heatmapMode, heatmapSpan],
  );

  const timelineRows = useMemo(
    () => buildHealthTimelineRows(telemetry?.channel_health_timeline ?? []),
    [telemetry?.channel_health_timeline],
  );

  const callsDonut = useMemo(
    () =>
      buildProviderDonutModel(telemetry?.provider_distribution ?? [], "calls"),
    [telemetry?.provider_distribution],
  );

  const costDonut = useMemo(
    () =>
      buildProviderDonutModel(telemetry?.provider_distribution ?? [], "cost"),
    [telemetry?.provider_distribution],
  );

  const initialLoading =
    telemetryQuery.isLoading &&
    registryQuery.isLoading &&
    !telemetry &&
    !phase2Engines;

  const probeStatusText =
    probeMutation.isSuccess && probeMutation.data
      ? `余额已刷新 · 检查时间：${formatCheckedUtc(probeMutation.data.checked_at) || "刚刚"}`
      : null;

  const telemetryUpdatedText = telemetry?.generated_at
    ? `统计更新 ${formatCheckedUtc(telemetry.generated_at)}`
    : "按当前工作空间请求台账实时汇总";

  const quotaPctText = hero ? formatQuotaPercentNumber(hero.quota_usage_pct) : "待查询";

  const handleWindowChange = (id: string) => {
    const matched = TELEMETRY_WINDOW_OPTIONS.find((item) => item.id === id);
    if (matched) setWindowDays(matched.days);
  };

  const handleHeatmapModeChange = (id: string) => {
    if (id === "calls" || id === "cost") setHeatmapMode(id);
  };

  const handleHeatmapSpanChange = (id: string) => {
    if (id === "24h" || id === "7d") setHeatmapSpan(id);
  };

  return (
    <div className="flex min-w-0 flex-col gap-[var(--density-gap)]">
      <PageHeader
        title="数据连接与今日额度"
        subtitle="查看采集请求量、配额健康度与通道可用余额"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SpringSegmentedTabs
              size="sm"
              ariaLabel="统计时间窗口"
              value={String(windowDays)}
              onValueChange={handleWindowChange}
              items={TELEMETRY_WINDOW_OPTIONS.map((opt) => ({
                id: opt.id,
                label: opt.label,
              }))}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="refresh-balances-btn"
              onClick={() => probeMutation.mutate()}
              disabled={probeMutation.isPending}
              className="disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
            >
              <Icon
                icon={RefreshCw}
                size={14}
                className={probeMutation.isPending ? "animate-spin" : undefined}
              />
              {probeMutation.isPending ? "正在刷新余额" : "刷新余额"}
            </Button>
          </div>
        }
      />

      {initialLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在读取采集连接与额度"
          description="正在汇总今日请求统计、通道健康状态与账户余额，请稍候。"
        />
      ) : null}

      {telemetryQuery.isError && !telemetry ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(telemetryQuery.error)}
          title="采集用量统计读取失败"
          description="无法读取分时用量与通道健康记录；这不代表没有数据，请稍后重试。"
          details={getErrorMessage(telemetryQuery.error)}
          onRetry={() => {
            void telemetryQuery.refetch();
          }}
        />
      ) : null}

      {registryQuery.isError && !phase2Engines ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(registryQuery.error)}
          title="通道余额信息读取失败"
          description="无法读取通道配置与余额摘要；这不代表没有数据，请稍后重试。"
          details={getErrorMessage(registryQuery.error)}
          onRetry={() => {
            void registryQuery.refetch();
          }}
        />
      ) : null}

      {probeMutation.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(probeMutation.error)}
          title="余额刷新失败"
          description="未能刷新账户余额；这不代表没有数据，请稍后重试。"
          details={getErrorMessage(probeMutation.error)}
          onRetry={() => probeMutation.mutate()}
        />
      ) : null}

      {probeStatusText ? (
        <p
          role="status"
          className="rounded-[10px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
        >
          {probeStatusText}
        </p>
      ) : null}

      <section
        aria-label="今日采集额度核心指标"
        className="grid grid-cols-1 gap-[var(--density-gap)] md:grid-cols-3"
      >
        <HeroKpiCard
          label="今日采集请求"
          value={hero ? formatCount(hero.today_total_calls) : "待查询"}
          unit={hero ? "次" : undefined}
          subtitle={telemetryUpdatedText}
          icon={Activity}
          infoText="统计当前工作空间今日向外部采集通道发起的请求总数，拆分为成功、失败及缓存或跳过次数。"
          sparkline={hero?.hourly_sparkline}
          sparklineColorVar="var(--brand-primary)"
          sparklineAriaLabel="近 12 个时段采集请求趋势"
          breakdown={
            hero
              ? [
                  {
                    label: "成功",
                    value: formatCount(hero.succeeded_count),
                    dotColorVar: "var(--dot-healthy)",
                  },
                  {
                    label: "失败",
                    value: formatCount(hero.failed_count),
                    dotColorVar: "var(--dot-danger)",
                  },
                  {
                    label: "缓存或跳过",
                    value: formatCount(hero.cached_or_skipped_count),
                    dotColorVar: "var(--dot-neutral)",
                  },
                ]
              : undefined
          }
        />

        <HeroKpiCard
          label="今日配额使用率"
          value={quotaPctText}
          unit={hero ? "%" : undefined}
          subtitle={
            hero
              ? `今日请求 ${formatQuotaUsage(hero.today_total_calls, hero.daily_call_cap)}`
              : "等待读取每日调用上限"
          }
          icon={Gauge}
          infoText="按今日总请求次数占每日调用上限比例计算；同步展示今日美元费用消耗、费用上限与单次均价。"
          breakdown={
            hero
              ? [
                  {
                    label: "费用 / 上限",
                    value: `${formatUsdFixed(hero.today_cost_usd, 4)} / ${formatUsdCap(hero.daily_cost_cap_usd)}`,
                    dotColorVar: "var(--dot-brand)",
                  },
                  {
                    label: "单次均价",
                    value: formatUsdFixed(hero.avg_cost_usd, 4),
                    dotColorVar: "var(--dot-info)",
                  },
                ]
              : undefined
          }
        />

        <HeroKpiCard
          label="通道可用总余额"
          value={balanceSummary.heroValue}
          subtitle={balanceSummary.subtitle}
          icon={Wallet}
          infoText="仅汇总当前接口已返回数值的外部通道余额；Exa 未支持余额查询，未配置密钥通道如实标明。"
          auxiliaryContent={
            !balanceSummary.hasNumericTotal && balanceSummary.needsRefresh ? (
              <button
                type="button"
                onClick={() => probeMutation.mutate()}
                disabled={probeMutation.isPending}
                className="inline-flex h-[32px] items-center gap-1.5 rounded-[9999px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[13px] leading-[18px] font-medium text-[var(--text-primary)] transition-colors duration-[120ms] hover:border-[var(--brand-primary)] hover:text-[var(--brand-primary)] disabled:cursor-not-allowed disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
              >
                <Icon
                  icon={RefreshCw}
                  size={13}
                  className={probeMutation.isPending ? "animate-spin" : undefined}
                />
                <span>
                  {probeMutation.isPending ? "正在核查余额" : "点击核查余额"}
                </span>
              </button>
            ) : undefined
          }
          footer={
            balanceSummary.breakdown.length > 0 ? (
              <ul className="flex flex-col gap-1.5">
                {balanceSummary.breakdown.map((item) => (
                  <li
                    key={item.provider}
                    data-testid={`live-engine-card-${item.provider}`}
                    className="flex items-center justify-between gap-2 rounded-[8px] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[12px] leading-[18px]"
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className="status-dot"
                        style={{ backgroundColor: item.dotColorVar }}
                      />
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {item.label}
                      </span>
                      <span className="tabular-nums text-[var(--text-muted)]">
                        {item.quotaHint}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums font-semibold text-[var(--text-primary)]">
                      {item.value}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                暂无通道余额明细，可点击右上角刷新余额查询。
              </p>
            )
          }
        />
      </section>

      <section
        aria-label="双通道运行与余额对比"
        data-testid="sources-dual-channel-card"
        className="powertools-card flex min-w-0 flex-col gap-3 p-[var(--density-card-pad)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
              双通道运行与余额对比
            </h2>
            <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
              {dualChannelSummary.summaryNote}
            </p>
          </div>
          <span
            data-testid="sources-dual-channel-mode"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-[9999px] bg-[var(--bg-subtle)] px-3 py-1 text-[12px] leading-[18px] font-medium text-[var(--text-primary)]"
          >
            <span
              aria-hidden="true"
              className="status-dot"
              style={{ backgroundColor: dualChannelSummary.modeDotColorVar }}
            />
            <span>{dualChannelSummary.modeLabel}</span>
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {dualChannelSummary.channels.map((channel) => (
            <div
              key={channel.channelId}
              data-testid={`dual-channel-item-${channel.channelId}`}
              className="flex min-w-0 flex-col gap-3 rounded-[10px] bg-[var(--bg-subtle)] p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="status-dot"
                    style={{ backgroundColor: channel.dotColorVar }}
                  />
                  <span className="truncate text-[13px] leading-[20px] font-semibold text-[var(--text-primary)]">
                    {channel.label}
                  </span>
                </span>
                <span className="shrink-0 text-[12px] leading-[18px] text-[var(--text-muted)]">
                  {channel.roleLabel}
                </span>
              </div>

              <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                    调用次数
                  </dt>
                  <dd className="m-0 text-[13px] leading-[20px] font-semibold tabular-nums text-[var(--text-primary)]">
                    {channel.totalCallsText}
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                    成功率
                  </dt>
                  <dd className="m-0 text-[13px] leading-[20px] font-semibold tabular-nums text-[var(--text-primary)]">
                    {channel.successRateText}
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                    平均耗时
                  </dt>
                  <dd className="m-0 text-[13px] leading-[20px] font-semibold tabular-nums text-[var(--text-primary)]">
                    {channel.avgLatencyText}
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                    累计费用
                  </dt>
                  <dd className="m-0 text-[13px] leading-[20px] font-semibold tabular-nums text-[var(--text-primary)]">
                    {channel.totalCostText}
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                    实时余额
                  </dt>
                  <dd className="m-0 text-[13px] leading-[20px] font-semibold tabular-nums text-[var(--text-primary)]">
                    {channel.balanceText}
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                    成功 / 失败
                  </dt>
                  <dd className="m-0 text-[13px] leading-[20px] font-semibold tabular-nums text-[var(--text-secondary)]">
                    {channel.succeededText} / {channel.failedText}
                  </dd>
                </div>
              </dl>

              <p className="m-0 text-[12px] leading-[18px] text-[var(--text-muted)]">
                {channel.noteText}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section
        aria-label="分时采集用量热力图"
        className="powertools-card flex min-w-0 flex-col gap-4 p-[var(--density-card-pad)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
              分时采集用量热力图
            </h2>
            <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
              {heatmapSpan === "24h"
                ? "默认聚焦最新活跃日按小时聚合（UTC），悬停或聚焦查看单格明细"
                : `近 ${windowDays} 天按日期与小时聚合（UTC），悬停或聚焦查看单格明细`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SpringSegmentedTabs
              size="sm"
              ariaLabel="热力图时间范围"
              value={heatmapSpan}
              onValueChange={handleHeatmapSpanChange}
              items={HEATMAP_SPAN_OPTIONS.map((opt) => ({
                id: opt.id,
                label: opt.label,
              }))}
            />
            <SpringSegmentedTabs
              size="sm"
              ariaLabel="热力图统计维度"
              value={heatmapMode}
              onValueChange={handleHeatmapModeChange}
              items={HEATMAP_MODE_OPTIONS.map((opt) => ({
                id: opt.id,
                label: opt.label,
              }))}
            />
          </div>
        </div>

        <DiscreteMatrixHeatmap
          rowLabels={heatmapModel.rowLabels}
          colLabels={heatmapModel.colLabels}
          cells={heatmapModel.cells}
          legendLabels={
            heatmapMode === "cost" ? ["低费用", "高费用"] : ["少", "多"]
          }
          ariaLabel="分时采集用量热力图"
          summaryText={heatmapModel.summaryText}
          compact
        />
      </section>

      <section
        aria-label="采集引擎与平台通道健康时间线"
        className="powertools-card flex min-w-0 flex-col gap-4 p-[var(--density-card-pad)]"
      >
        <div className="min-w-0">
          <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            采集引擎与平台通道健康时间线
          </h2>
          <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
            近 {windowDays} 天 5 个核心采集通道的 28 个时段状态与成功率
          </p>
        </div>

        <HealthBlockTimeline
          rows={timelineRows}
          ariaLabel="采集引擎与平台通道健康时间线"
        />
      </section>

      <section
        aria-label="通道调用与费用分布"
        className="grid grid-cols-1 gap-[var(--density-gap)] lg:grid-cols-2"
      >
        <DonutDistributionCard
          title="调用分布"
          subtitle={`近 ${windowDays} 天各通道请求次数占比`}
          centerValue={callsDonut.centerValue}
          centerLabel={callsDonut.centerLabel}
          segments={callsDonut.segments}
          size={148}
          layout="compact"
          emptyLabel="暂无调用分布记录"
          ariaLabel="各采集通道调用分布环形图"
        />

        <DonutDistributionCard
          title="费用分布"
          subtitle={`近 ${windowDays} 天各通道美元费用占比`}
          centerValue={costDonut.centerValue}
          centerLabel={costDonut.centerLabel}
          segments={costDonut.segments}
          size={148}
          layout="compact"
          emptyLabel="暂无费用分布记录"
          ariaLabel="各采集通道费用分布环形图"
        />
      </section>

      <SourcesEventsTable
        events={telemetry?.recent_events ?? []}
        windowDays={windowDays}
      />

      <details
        className="powertools-card px-[var(--density-card-pad)] py-3"
        onToggle={(e) => setDiagnosticsOpen(e.currentTarget.open)}
      >
        <summary className="cursor-pointer text-[13px] leading-[20px] font-medium text-[var(--text-secondary)]">
          系统底层连接诊断
        </summary>
        {diagnosticsOpen ? (
          <div className="mt-4">
            <AdvancedDiagnostics
              registry={registry}
              isLoading={registryQuery.isLoading}
              isError={registryQuery.isError}
              error={registryQuery.error}
              isFetching={registryQuery.isFetching}
              onRefresh={() => {
                void registryQuery.refetch();
              }}
            />
          </div>
        ) : null}
      </details>
    </div>
  );
}
