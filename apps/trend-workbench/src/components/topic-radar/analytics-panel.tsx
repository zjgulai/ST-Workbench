"use client";

import { RefreshCw } from "lucide-react";
import type { AnalyticsSummary, TopicRadarMeta } from "@/lib/api/topic-radar";
import { getErrorMessage } from "@/lib/api-client";
import { countryDisplay, formatCount } from "@/lib/topic-radar";
import {
  buildPlatformSpecRows,
  getMatrixCellBadge,
  getMatrixCellTone,
  summarizeAnalyticsBoundary,
  type MatrixCellTone,
} from "@/lib/topic-radar-analytics";
import { Button } from "@/components/ui/button";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Icon } from "@/components/ui/icon";
import { StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils";

export type AnalyticsPanelProps = Readonly<{
  analytics?: AnalyticsSummary | null;
  meta?: TopicRadarMeta;
  loading: boolean;
  error?: unknown;
  onRetry: () => void;
  onOpenExplore: (countryCode: string, category: string) => void;
}>;

const CELL_TONE_CLASS: Record<MatrixCellTone, string> = {
  success:
    "bg-[var(--success-bg)] text-[var(--success-fg)] hover:bg-[var(--success-border)]",
  warning:
    "bg-[var(--warning-bg)] text-[var(--warning-fg)] hover:bg-[var(--warning-border)]",
  danger:
    "bg-[var(--danger-bg)] text-[var(--danger-fg)] hover:bg-[var(--danger-border)]",
  neutral:
    "bg-[var(--surface-secondary)] text-[var(--text-muted)] hover:bg-[var(--border-hairline)]",
};

function collectionModeLabel(mode: string): string {
  if (mode.startsWith("auto")) return "自动采集";
  if (mode === "manual_only") return "手工维护";
  return "未测";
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
        title="正在读取覆盖与缺口分析"
        description="正在汇总各国、各品类的词库覆盖情况。"
      />
    );
  }

  if (error) {
    return (
      <D10StateBoundary
        state="error"
        title="覆盖分析读取失败"
        description="暂时无法读取覆盖与缺口分析；这不代表当前没有词条数据，请稍后重试。"
        details={getErrorMessage(error)}
        onRetry={onRetry}
      />
    );
  }

  if (!analytics) {
    return (
      <D10StateBoundary
        state="empty"
        title="暂无覆盖分析数据"
        description="当前还没有可统计的词条，可先添加或导入 Hashtag。"
      />
    );
  }

  const matrix = analytics.country_category_matrix;
  const breakdown = analytics.platform_caliber_breakdown;
  const categories = matrix.categories.slice(0, 8);
  const coreRows = matrix.rows.filter((row) => row.is_core_eu);
  const matrixRows = coreRows.length > 0 ? coreRows : matrix.rows;
  const specRows = buildPlatformSpecRows(meta);
  const networkLabel =
    analytics.network_mode === "live" ? "实时采集" : "系统示例";

  const platformSummaries = specRows.map((spec) => {
    const groups = breakdown.groups.filter(
      (group) => group.platform_code === spec.platformCode,
    );
    const hasGroups = groups.length > 0;
    return {
      ...spec,
      total: hasGroups
        ? groups.reduce((sum, group) => sum + group.count, 0)
        : null,
      p0p1: hasGroups
        ? groups.reduce((sum, group) => sum + group.p0_p1_count, 0)
        : null,
      measured: hasGroups
        ? groups.reduce((sum, group) => sum + group.measured_count, 0)
        : null,
    };
  });

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] bg-[var(--surface-secondary)] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2 text-[12px] leading-[18px] text-[var(--text-secondary)]">
          <StatusBadge
            variant={analytics.network_mode === "live" ? "success" : "neutral"}
          >
            {networkLabel}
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
          {loading ? "刷新中" : "刷新数据"}
        </Button>
      </section>

      <section
        aria-label="欧洲 6 国 × 8 大母婴品类缺口表"
        className="flex flex-col gap-2"
      >
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="tabular-nums text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
              欧洲 6 国 × 8 大母婴品类缺口表
            </h2>
            <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
              点任意格子可直接为对应国家与品类挖掘话题；标红格子表示尚未备词。
            </p>
          </div>
          <p className="tabular-nums text-[12px] leading-[18px] text-[var(--text-secondary)]">
            无缺口 {matrix.core_no_gap_cells} / {matrix.core_total_cells} 格
            {" · "}已覆盖 {matrix.core_covered_cells} 格{" · "}样本不足{" "}
            {matrix.thin_cells} 格{" · "}缺词 {matrix.gap_cells} 格
          </p>
        </div>

        <div className="overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]">
          <table className="w-full min-w-[980px] border-collapse text-left text-[12px] leading-[18px]">
            <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  国家
                </th>
                {categories.map((category) => (
                  <th
                    key={category}
                    scope="col"
                    className="px-2 py-2 font-medium"
                  >
                    {category}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrixRows.map((row) => (
                <tr
                  key={row.country_code}
                  className="border-t border-[var(--border-hairline)]"
                >
                  <th
                    scope="row"
                    className="whitespace-nowrap px-3 py-2 font-medium text-[var(--text-primary)]"
                  >
                    {countryDisplay(row.country_code)}
                  </th>
                  {categories.map((category) => {
                    const cell = row.cells.find(
                      (entry) => entry.applicable_category === category,
                    );
                    if (!cell) {
                      return (
                        <td
                          key={`${row.country_code}-${category}`}
                          className="px-1.5 py-1.5"
                        >
                          <span className="block px-2 py-1.5 text-center text-[12px] leading-[18px] text-[var(--text-muted)]">
                            未测
                          </span>
                        </td>
                      );
                    }
                    const badge = getMatrixCellBadge(cell.status);
                    const tone = getMatrixCellTone(cell.status);
                    const label =
                      cell.status === "gap" ? "缺词 · 去补充" : badge.label;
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
                          title={`为 ${countryDisplay(cell.country_code)} 的 ${category} 挖掘或补充话题`}
                          className={cn(
                            "flex w-full flex-col items-start gap-0.5 rounded-[4px] px-2 py-1.5 text-left transition-colors duration-[120ms]",
                            CELL_TONE_CLASS[tone],
                          )}
                        >
                          {cell.status === "gap" ? (
                            <span className="text-[12px] leading-[16px] font-semibold">
                              {label}
                            </span>
                          ) : (
                            <>
                              <span className="tabular-nums text-[14px] leading-[18px] font-semibold">
                                {cell.total_count} 词
                              </span>
                              <span className="tabular-nums text-[11px] leading-[16px]">
                                {cell.status === "thin"
                                  ? label
                                  : `P0/P1 ${cell.p0_p1_count}`}
                              </span>
                            </>
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-label="平台分布" className="flex flex-col gap-2">
        <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
          平台分布
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {platformSummaries.map((platform) => (
            <article
              key={platform.platformCode}
              className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  {platform.displayName}
                </p>
                <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                  {platform.platformCode}
                </span>
              </div>
              <p className="kpi-value tabular-nums text-[24px] leading-[30px] font-bold text-[var(--text-primary)]">
                {formatCount(platform.total) ?? "未测"}
                <span className="ml-1 text-[12px] leading-[18px] font-normal text-[var(--text-muted)]">
                  条
                </span>
              </p>
              <p className="tabular-nums text-[12px] leading-[18px] text-[var(--text-secondary)]">
                P0/P1 {formatCount(platform.p0p1) ?? "未测"} 条{" · "}已刷新{" "}
                {formatCount(platform.measured) ?? "未测"} 条
              </p>
              <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                {collectionModeLabel(platform.collectionMode)}
              </p>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
