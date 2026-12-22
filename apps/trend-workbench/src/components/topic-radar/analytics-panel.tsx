"use client";

import { RefreshCw } from "lucide-react";
import type { AnalyticsSummary, TopicRadarMeta } from "@/lib/api/topic-radar";
import { getErrorMessage } from "@/lib/api-client";
import { countryDisplay } from "@/lib/topic-radar";
import {
  buildChannelMatrix,
  buildPlatformSpecRows,
  describeCaliberGroup,
  diagnoseChannel,
  formatCaliberMetric,
  formatRisingRatio,
  getMatrixCellBadge,
  sortCaliberGroups,
  summarizeAnalyticsBoundary,
} from "@/lib/topic-radar-analytics";
import { Button } from "@/components/ui/button";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Icon } from "@/components/ui/icon";
import { StatusBadge } from "@/components/ui/status-badge";

export type AnalyticsPanelProps = Readonly<{
  analytics?: AnalyticsSummary | null;
  meta?: TopicRadarMeta;
  loading: boolean;
  error?: unknown;
  onRetry: () => void;
  onOpenExplore: (countryCode: string, category: string) => void;
}>;

function collectionModeLabel(mode: string): string {
  if (mode === "auto_offline") return "自动采集（离线夹具）";
  if (mode === "manual_only") return "手工维护（不走爬虫）";
  return mode || "未测";
}

export function AnalyticsPanel({
  analytics,
  meta,
  loading,
  error,
  onRetry,
  onOpenExplore,
}: AnalyticsPanelProps) {
  if (loading && !analytics) {
    return (
      <D10StateBoundary
        state="loading"
        title="正在计算多维覆盖与口径分析矩阵"
        description="读取国家与品类覆盖矩阵、平台统计口径分位表、标签类型与营销渠道储备矩阵。"
      />
    );
  }

  if (error) {
    return (
      <D10StateBoundary
        state="error"
        title="分析聚合读取失败"
        description="无法读取 /api/topic-radar/analytics/summary；这不代表当前工作区没有底表数据。"
        details={getErrorMessage(error)}
        onRetry={onRetry}
      />
    );
  }

  if (!analytics) {
    return (
      <D10StateBoundary
        state="empty"
        title="暂无分析聚合数据"
        description="当前工作区尚无可用底表词条，可先批量录入原生词或导入标准 Excel 模板。"
      />
    );
  }

  const matrix = analytics.country_category_matrix;
  const breakdown = analytics.platform_caliber_breakdown;
  const priorityMatrix = analytics.tag_type_priority_matrix;
  const channelMatrix = buildChannelMatrix(analytics.channel_coverage);
  const specRows = buildPlatformSpecRows(meta);
  const caliberGroups = sortCaliberGroups(breakdown.groups);

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-3 py-2 text-[12px] leading-[18px] text-[var(--text-secondary)]">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge
            variant={analytics.network_mode === "live" ? "success" : "warning"}
          >
            {analytics.network_mode === "live" ? "实网采集" : "离线夹具模式"}
          </StatusBadge>
          <span className="tabular-nums">
            {summarizeAnalyticsBoundary(analytics)}
          </span>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={onRetry}
          disabled={loading}
        >
          <Icon
            icon={RefreshCw}
            size={14}
            className={loading ? "animate-spin" : undefined}
          />
          {loading ? "刷新中" : "刷新分析矩阵"}
        </Button>
      </section>

      <section
        aria-label="国家与品类覆盖缺口矩阵"
        className="flex flex-col gap-2"
      >
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
              表 A 《欧洲 6 国 × 母婴品类 Hashtag 覆盖与缺口矩阵》
            </h2>
            <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
              单元格含至少 1 条词计为无缺口；词数达到 min_n 计 covered，小于 min_n 计样本不足，0 词计 gap。点击任意单元格直接唤起该国家与品类的产品档案话题挖掘。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge variant="info">
              核心 6 国无缺口 {matrix.core_no_gap_cells} / {matrix.core_total_cells} 格
            </StatusBadge>
            <StatusBadge variant="success">
              核心已覆盖 {matrix.core_covered_cells} 格
            </StatusBadge>
            <StatusBadge variant="warning">
              样本不足 {matrix.thin_cells} 格
            </StatusBadge>
            <StatusBadge variant="danger">
              0 词缺口 {matrix.gap_cells} 格
            </StatusBadge>
            <StatusBadge variant="neutral">
              min_n={matrix.min_n}
            </StatusBadge>
          </div>
        </div>

        <div className="overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]">
          <table className="w-full min-w-[1160px] border-collapse text-left text-[12px] leading-[18px]">
            <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
              <tr>
                <th scope="col" className="px-2.5 py-2 font-medium">
                  适用国家
                </th>
                {matrix.categories.map((category) => (
                  <th
                    key={category}
                    scope="col"
                    className="min-w-[104px] px-2 py-2 font-medium"
                  >
                    {category}
                  </th>
                ))}
                <th scope="col" className="px-2.5 py-2 text-right font-medium">
                  行总词数
                </th>
                <th scope="col" className="px-2.5 py-2 text-right font-medium">
                  行 P0+P1
                </th>
                <th scope="col" className="px-2.5 py-2 text-right font-medium">
                  行缺口格
                </th>
              </tr>
            </thead>
            <tbody>
              {matrix.rows.map((row) => (
                <tr
                  key={row.country_code}
                  className="border-t border-[var(--border-hairline)] align-top"
                >
                  <th
                    scope="row"
                    className="whitespace-nowrap px-2.5 py-2 font-medium text-[var(--text-primary)]"
                  >
                    {countryDisplay(row.country_code)}
                    {row.is_core_eu ? null : (
                      <span className="ml-1 block text-[11px] font-normal text-[var(--text-muted)]">
                        Global 扩展市场
                      </span>
                    )}
                  </th>
                  {matrix.categories.map((category) => {
                    const cell = row.cells.find(
                      (entry) => entry.applicable_category === category,
                    );
                    if (!cell) {
                      return (
                        <td
                          key={`${row.country_code}-${category}`}
                          className="px-1.5 py-1.5"
                        >
                          <span className="text-[var(--text-muted)]">未测</span>
                        </td>
                      );
                    }
                    const badge = getMatrixCellBadge(cell.status);
                    const toneClass =
                      cell.status === "gap"
                        ? "border-[var(--danger-border)] bg-[var(--danger-bg)]"
                        : cell.status === "thin"
                          ? "border-[var(--warning-border)] bg-[var(--warning-bg)]"
                          : "border-[var(--border-hairline)] bg-[var(--canvas)]";
                    return (
                      <td
                        key={`${row.country_code}-${category}`}
                        className="px-1.5 py-1.5"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            onOpenExplore(cell.country_code, category)
                          }
                          title={`点击为 ${countryDisplay(cell.country_code)} 与 ${category} 打开产品档案话题挖掘`}
                          className={`flex w-full flex-col gap-1 rounded-[6px] border px-2 py-1.5 text-left transition-colors duration-[120ms] hover:border-[var(--brand-primary)] ${toneClass}`}
                        >
                          <span className="tabular-nums text-[14px] leading-[18px] font-semibold text-[var(--text-primary)]">
                            {cell.total_count} 词
                          </span>
                          <span className="tabular-nums text-[11px] leading-[16px] text-[var(--text-muted)]">
                            P0+P1 {cell.p0_p1_count} · 自动 {cell.auto_monitor_active_count}
                          </span>
                          <StatusBadge variant={badge.variant}>
                            {badge.label}
                          </StatusBadge>
                        </button>
                      </td>
                    );
                  })}
                  <td className="px-2.5 py-2 text-right tabular-nums font-medium text-[var(--text-primary)]">
                    {row.total_count}
                  </td>
                  <td className="px-2.5 py-2 text-right tabular-nums text-[var(--text-primary)]">
                    {row.p0_p1_count}
                  </td>
                  <td className="px-2.5 py-2 text-right tabular-nums text-[var(--text-muted)]">
                    {row.gap_cells}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section
        aria-label="多平台统计口径对照与声量分位"
        className="flex flex-col gap-2"
      >
        <div>
          <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            表 B 《多平台话题量统计口径对照与声量分位表》
          </h2>
          <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
            {breakdown.caliber_boundary_note}
          </p>
        </div>

        <div className="overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]">
          <table className="w-full min-w-[760px] border-collapse text-left text-[12px] leading-[18px]">
            <caption className="sr-only">
              平台话题量统计口径对照表
            </caption>
            <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  平台短码
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  平台
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  主统计口径
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  辅统计口径
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  采集模式
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  口径边界说明
                </th>
              </tr>
            </thead>
            <tbody>
              {specRows.map((spec) => (
                <tr
                  key={spec.platformCode}
                  className="border-t border-[var(--border-hairline)] align-top"
                >
                  <td className="px-3 py-2 font-mono font-semibold text-[var(--text-primary)]">
                    {spec.platformCode}
                  </td>
                  <td className="px-3 py-2 text-[var(--text-secondary)]">
                    {spec.displayName}
                  </td>
                  <td className="px-3 py-2 font-medium text-[var(--text-primary)]">
                    {spec.primaryCaliber}（{spec.primaryField}）
                  </td>
                  <td className="px-3 py-2 text-[var(--text-secondary)]">
                    {spec.secondaryCaliber}（{spec.secondaryField}）
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge
                      variant={
                        spec.collectionMode === "manual_only"
                          ? "warning"
                          : "info"
                      }
                    >
                      {collectionModeLabel(spec.collectionMode)}
                    </StatusBadge>
                  </td>
                  <td className="px-3 py-2 text-[var(--text-muted)]">
                    {spec.boundaryNote}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]">
          <table className="w-full min-w-[1080px] border-collapse text-left text-[12px] leading-[18px]">
            <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  平台
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  统计口径
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  词条数
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  已测词数
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  均值
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  中位数
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  P75
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  最大值
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  上升趋势词
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  上升占比
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  分组说明
                </th>
              </tr>
            </thead>
            <tbody>
              {caliberGroups.length === 0 ? (
                <tr>
                  <td
                    colSpan={11}
                    className="px-3 py-4 text-center text-[var(--text-muted)]"
                  >
                    暂无按平台与统计口径分组的词条
                  </td>
                </tr>
              ) : (
                caliberGroups.map((group) => (
                  <tr
                    key={`${group.platform_code}-${group.stat_caliber}`}
                    className="border-t border-[var(--border-hairline)] align-top"
                  >
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className="font-mono font-semibold text-[var(--text-primary)]">
                        {group.platform_code}
                      </span>
                      <span className="ml-1.5 text-[var(--text-muted)]">
                        {group.platform}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge
                        variant={
                          group.stat_caliber === "不可获取"
                            ? "neutral"
                            : "info"
                        }
                      >
                        {group.stat_caliber}
                      </StatusBadge>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-[var(--text-primary)]">
                      {group.count}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-[var(--text-secondary)]">
                      {group.measured_count}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-[var(--text-primary)]">
                      {formatCaliberMetric(group.mean)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-[var(--text-primary)]">
                      {formatCaliberMetric(group.median)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-[var(--text-primary)]">
                      {formatCaliberMetric(group.p75)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-[var(--text-primary)]">
                      {formatCaliberMetric(group.max)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-[var(--text-secondary)]">
                      {group.rising_trend_count}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-[var(--text-secondary)]">
                      {formatRisingRatio(group)}
                    </td>
                    <td className="px-3 py-2 text-[var(--text-muted)]">
                      {describeCaliberGroup(group)}
                      {group.count < breakdown.min_n ? (
                        <StatusBadge variant="neutral" className="ml-1.5">
                          样本不足
                        </StatusBadge>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section
        aria-label="标签类型与营销渠道储备矩阵"
        className="flex flex-col gap-2"
      >
        <div>
          <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            表 C 《11 类标签结构 × 6 大营销渠道储备矩阵》
          </h2>
          <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
            交叉统计各营销渠道的 11 类标签储备量，并诊断核心词型（品类词、产品词、功能卖点词、用户需求词、使用场景词、人群标签）是否存在偏科缺口。
          </p>
        </div>

        <div className="overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]">
          <table className="w-full min-w-[880px] border-collapse text-left text-[12px] leading-[18px]">
            <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  标签类型
                </th>
                {channelMatrix.channels.map((channel) => (
                  <th
                    key={channel.channel}
                    scope="col"
                    className="px-2.5 py-2 text-right font-medium"
                  >
                    {channel.channel}
                  </th>
                ))}
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  行合计
                </th>
              </tr>
            </thead>
            <tbody>
              {channelMatrix.rows.map((row) => (
                <tr
                  key={row.tagType}
                  className="border-t border-[var(--border-hairline)]"
                >
                  <th
                    scope="row"
                    className="whitespace-nowrap px-3 py-2 font-medium text-[var(--text-primary)]"
                  >
                    {row.tagType}
                  </th>
                  {channelMatrix.channels.map((channel) => {
                    const count = row.countsByChannel[channel.channel] ?? 0;
                    return (
                      <td
                        key={`${row.tagType}-${channel.channel}`}
                        className={`px-2.5 py-2 text-right tabular-nums ${
                          count === 0
                            ? "text-[var(--text-muted)]"
                            : "font-medium text-[var(--text-primary)]"
                        }`}
                      >
                        {count}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right tabular-nums font-medium text-[var(--text-primary)]">
                    {row.total}
                  </td>
                </tr>
              ))}
              <tr className="border-t-2 border-[var(--border-control)] bg-[var(--surface-secondary)]">
                <th
                  scope="row"
                  className="px-3 py-2 font-semibold text-[var(--text-primary)]"
                >
                  渠道总词数
                </th>
                {channelMatrix.channels.map((channel) => (
                  <td
                    key={`total-${channel.channel}`}
                    className="px-2.5 py-2 text-right tabular-nums font-semibold text-[var(--text-primary)]"
                  >
                    {channelMatrix.totalsByChannel[channel.channel] ?? 0}
                  </td>
                ))}
                <td className="px-3 py-2 text-right tabular-nums font-semibold text-[var(--text-primary)]">
                  {analytics.total}
                </td>
              </tr>
              <tr className="border-t border-[var(--border-hairline)] bg-[var(--surface-secondary)]">
                <th
                  scope="row"
                  className="px-3 py-2 font-medium text-[var(--text-primary)]"
                >
                  P0+P1 核心储备量
                </th>
                {channelMatrix.channels.map((channel) => (
                  <td
                    key={`p0p1-${channel.channel}`}
                    className="px-2.5 py-2 text-right tabular-nums font-medium text-[var(--text-primary)]"
                  >
                    {channelMatrix.p0p1ByChannel[channel.channel] ?? 0}
                  </td>
                ))}
                <td className="px-3 py-2 text-right tabular-nums text-[var(--text-muted)]">
                  按渠道去重
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {channelMatrix.channels.map((channel) => {
            const diagnosis = diagnoseChannel(channel);
            return (
              <article
                key={`diagnosis-${channel.channel}`}
                className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                    {channel.channel}
                  </p>
                  <StatusBadge variant={diagnosis.variant}>
                    {diagnosis.label}
                  </StatusBadge>
                </div>
                <p className="mt-1 tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                  P0+P1 储备 {channel.p0_p1_count} 条 · 总词数 {channel.total_count} 条 · min_n={analytics.channel_coverage.min_n}
                </p>
                <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-secondary)]">
                  {diagnosis.detail}
                </p>
                <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                  {channel.dominant_tag_types.length > 0
                    ? `主力词型：${channel.dominant_tag_types
                        .map((entry) => `${entry.tag_type} ${entry.count}`)
                        .join("、")}`
                    : "暂无该渠道词条储备"}
                </p>
              </article>
            );
          })}
        </div>
      </section>

      <section
        aria-label="标签类型与优先级交叉分布"
        className="flex flex-col gap-2"
      >
        <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
          附：11 类标签 × 5 档使用优先级交叉分布
        </h2>
        <div className="overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]">
          <table className="w-full min-w-[860px] border-collapse text-left text-[12px] leading-[18px]">
            <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  标签类型
                </th>
                {priorityMatrix.priorities.map((priority) => (
                  <th
                    key={priority}
                    scope="col"
                    className="px-2.5 py-2 text-right font-medium"
                  >
                    {priority}
                  </th>
                ))}
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  合计
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  P0+P1
                </th>
              </tr>
            </thead>
            <tbody>
              {priorityMatrix.rows.map((row) => (
                <tr
                  key={row.tag_type}
                  className="border-t border-[var(--border-hairline)]"
                >
                  <th
                    scope="row"
                    className="whitespace-nowrap px-3 py-2 font-medium text-[var(--text-primary)]"
                  >
                    {row.tag_type}
                  </th>
                  {priorityMatrix.priorities.map((priority) => {
                    const count = row.by_priority[priority] ?? 0;
                    return (
                      <td
                        key={`${row.tag_type}-${priority}`}
                        className={`px-2.5 py-2 text-right tabular-nums ${
                          count === 0
                            ? "text-[var(--text-muted)]"
                            : "text-[var(--text-primary)]"
                        }`}
                      >
                        {count}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right tabular-nums font-medium text-[var(--text-primary)]">
                    {row.total}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-[var(--text-primary)]">
                    {row.p0_p1_count}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
