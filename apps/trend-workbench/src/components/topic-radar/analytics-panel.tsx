"use client";

import Link from "next/link";
import { RefreshCw } from "lucide-react";
import type { AnalyticsSummary, TopicRadarMeta } from "@/lib/api/topic-radar";
import { getErrorMessage } from "@/lib/api-client";
import { countryDisplay, formatCount } from "@/lib/topic-radar";
import {
  buildMcTriageProgressView,
  buildPlatformNativeSummaryRows,
  buildProductLineMatrixView,
  formatCaliberMetric,
  platformNativeTitle,
  summarizeAnalyticsBoundary,
} from "@/lib/topic-radar-analytics";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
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
  onOpenExplore?: (countryCode: string, category: string) => void;
  onOpenSeoImport?: (countryCode: string, productLine: string) => void;
}>;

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
  onOpenSeoImport,
}: AnalyticsPanelProps) {
  if (loading && !analytics) {
    return (
      <D10StateBoundary
        state="loading"
        title="正在读取词库全景数据"
        description="正在汇总各国家、各品线候选词与平台原生口径。"
      />
    );
  }

  if (error) {
    return (
      <D10StateBoundary
        state="error"
        title="词库全景读取失败"
        description="暂时无法读取词库全景统计；这不代表当前没有词条数据，请稍后重试。"
        details={getErrorMessage(error)}
        onRetry={onRetry}
      />
    );
  }

  if (!analytics) {
    return (
      <D10StateBoundary
        state="empty"
        title="暂无词库全景数据"
        description="当前还没有可统计的词条，可先添加或导入 Hashtag。"
      />
    );
  }

  const matrix = buildProductLineMatrixView(analytics);
  const progress = buildMcTriageProgressView(analytics);
  const platformRows = buildPlatformNativeSummaryRows(analytics, meta);
  const networkLabel =
    analytics.network_mode === "live" ? "实时采集" : "系统示例";

  return (
    <div className="flex flex-col gap-5" aria-label="词库全景仪表盘">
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
        aria-labelledby="product-line-matrix-heading"
        className="flex flex-col gap-2"
      >
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-[12px] leading-[18px] font-medium text-[var(--brand-primary)]">
              词库全景仪表盘
            </p>
            <h2
              id="product-line-matrix-heading"
              className="mt-0.5 text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]"
            >
              欧洲 6 国 × 5 大品线(P0/P1) 关键词梳理与重点监测统计表
            </h2>
            <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
              按国家与品线查看已保留词数和重点监测词数；空白格可点击带入 SEO 词表并预填国家与品线，解析与写入由你在弹窗内确认。
            </p>
          </div>
        </div>

        {matrix ? (
          <div
            role="region"
            aria-label="欧洲 6 国与 5 大品线关键词梳理统计表"
            tabIndex={0}
            className="overflow-x-auto rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)]"
          >
            <table className="w-full min-w-[1080px] border-collapse text-left text-[12px] leading-[18px]">
              <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    国家 / 地区
                  </th>
                  {matrix.productLines.map((line) => (
                    <th
                      key={line.value}
                      scope="col"
                      className="min-w-[150px] px-2 py-2 align-top font-medium"
                    >
                      <span className="block text-[12px] leading-[18px] text-[var(--text-primary)]">
                        {line.label}
                      </span>
                      {line.subCategories.length > 0 ? (
                        <span className="mt-0.5 block text-[11px] leading-[16px] font-normal text-[var(--text-muted)]">
                          {line.subCategories.join("、")}
                        </span>
                      ) : null}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.rows.map((row) => (
                  <tr
                    key={row.countryCode}
                    className="border-t border-[var(--border-hairline)]"
                  >
                    <th
                      scope="row"
                      className="whitespace-nowrap px-3 py-2 font-medium text-[var(--text-primary)]"
                    >
                      {countryDisplay(row.countryCode)}
                    </th>
                    {row.cells.map((cell) => {
                      if (!cell.hasCell) {
                        return (
                          <td
                            key={`${row.countryCode}-${cell.productLineBase}`}
                            className="px-1.5 py-1.5"
                          >
                            <span className="block px-2 py-1.5 text-center tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                              未测
                            </span>
                          </td>
                        );
                      }
                      const line =
                        matrix.productLines.find(
                          (entry) => entry.base === cell.productLineBase,
                        ) ??
                        matrix.productLines.find(
                          (entry) => entry.value === cell.productLine,
                        );
                      if (cell.isGap) {
                        const productLineValue = line?.value ?? cell.productLine;
                        return (
                          <td
                            key={`${row.countryCode}-${cell.productLineBase}`}
                            className="px-1.5 py-1.5 text-center"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                onOpenSeoImport?.(
                                  row.countryCode,
                                  productLineValue,
                                )
                              }
                              title={`为 ${countryDisplay(row.countryCode)} 的 ${line?.label ?? cell.productLine} 预填 SEO 词表`}
                              className="inline-flex items-center justify-center whitespace-nowrap rounded-[9999px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-2 py-1 text-[11px] leading-[16px] font-medium text-[var(--danger-fg)] tabular-nums transition-colors duration-[120ms] hover:bg-[var(--danger-border)]"
                            >
                              0 词 · 去导入 SEO 词
                            </button>
                          </td>
                        );
                      }
                      const retainedText =
                        formatCount(cell.retainedCount) ?? "未测";
                      const monitoredText =
                        formatCount(cell.monitoredCount) ?? "未测";
                      const pendingText =
                        formatCount(cell.pendingCount) ?? "未测";
                      const exploreTarget = line?.base ?? cell.productLineBase;
                      const cellBody = (
                        <>
                          <span className="tabular-nums text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                            {retainedText} 词
                          </span>
                          <span className="tabular-nums text-[11px] leading-[16px] text-[var(--text-muted)]">
                            (重点监测 {monitoredText})
                          </span>
                          {cell.status === "thin" ? (
                            <span className="tabular-nums text-[10px] leading-[14px] text-[var(--warning-fg)]">
                              样本不足
                            </span>
                          ) : null}
                        </>
                      );
                      return (
                        <td
                          key={`${row.countryCode}-${cell.productLineBase}`}
                          className="px-1.5 py-1.5"
                        >
                          {onOpenExplore ? (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenExplore(row.countryCode, exploreTarget)
                              }
                              title={`${countryDisplay(row.countryCode)} · ${line?.label ?? cell.productLine}：已保留 ${retainedText} 词，重点监测 ${monitoredText} 词，待判断 ${pendingText} 词`}
                              className="flex w-full flex-col items-center gap-0.5 rounded-[4px] bg-[var(--surface-secondary)] px-2 py-1.5 text-center transition-colors duration-[120ms] hover:bg-[var(--border-hairline)]"
                            >
                              {cellBody}
                            </button>
                          ) : (
                            <div className="flex w-full flex-col items-center gap-0.5 rounded-[4px] bg-[var(--surface-secondary)] px-2 py-1.5 text-center">
                              {cellBody}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <D10StateBoundary
            state="empty"
            title="未测"
            description="词库全景矩阵字段尚未返回，这不代表当前没有词条数据。"
            className="bg-[var(--surface-secondary)] p-3"
          />
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section
          aria-labelledby="mc-triage-progress-heading"
          className="flex min-w-0 flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2
                id="mc-triage-progress-heading"
                className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]"
              >
                各品线 MC 人工筛选与重点监测进度
              </h2>
              <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                展示 5 大品线的总采、MC 保留、重点监测与待判断数量，纯色进度条表示 MC 保留占已采词条比例。
              </p>
            </div>
            <Link
              href="/topic-radar?view=candidates"
              className="inline-flex min-h-[32px] shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-control)] bg-[var(--canvas)] px-2.5 py-1 text-[13px] leading-[18px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
            >
              去清零待筛池
            </Link>
          </div>

          {!progress.hasData ? (
            <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              进度统计字段尚未返回，以下数值显示未测。
            </p>
          ) : null}

          <div className="flex flex-col gap-3">
            {progress.rows.map((row) => {
              const percent =
                row.retainedRatio === null
                  ? 0
                  : Math.max(
                      0,
                      Math.min(100, Math.round(row.retainedRatio * 100)),
                    );
              const totalText = formatCount(row.totalCount) ?? "未测";
              const retainedText = formatCount(row.retainedCount) ?? "未测";
              const monitoredText =
                formatCount(row.monitoredCount) ?? "未测";
              const pendingText = formatCount(row.pendingCount) ?? "未测";
              return (
                <div
                  key={row.productLineBase}
                  className="flex flex-col gap-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                      {row.label}
                    </span>
                    <span className="tabular-nums text-[12px] leading-[18px] text-[var(--text-secondary)]">
                      总采 {totalText} / MC保留 {retainedText} / 重点监测{" "}
                      {monitoredText} / 待判断 {pendingText}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`${row.label} MC 保留进度`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={
                      row.retainedRatio === null ? undefined : percent
                    }
                    aria-valuetext={`总采 ${totalText}，MC保留 ${retainedText}，重点监测 ${monitoredText}，待判断 ${pendingText}`}
                    className="h-2 w-full overflow-hidden rounded-[9999px] bg-[var(--surface-secondary)]"
                  >
                    <div
                      className="h-full rounded-[9999px] bg-[var(--brand-primary)]"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section
          aria-labelledby="platform-native-heading"
          className="flex min-w-0 flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4"
        >
          <div>
            <h2
              id="platform-native-heading"
              className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]"
            >
              各社媒平台原生口径统计（不跨平台混加）
            </h2>
            <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
              各平台按自身原生口径独立展示词数、中位数与上升词数，不做跨平台求和。
            </p>
          </div>

          <div className="flex flex-col divide-y divide-[var(--border-hairline)]">
            {platformRows.map((row) => (
              <article
                key={row.platformCode}
                className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                      {platformNativeTitle(row.platformCode)}
                    </h3>
                    <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      {row.displayName}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge variant="neutral" className="tabular-nums">
                      {collectionModeLabel(row.collectionMode)}
                    </StatusBadge>
                    {!row.hasData ? (
                      <StatusBadge variant="warning">未测</StatusBadge>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-[18px] text-[var(--text-secondary)]">
                  <span className="tabular-nums">
                    词数 {formatCount(row.count) ?? "未测"} 条
                  </span>
                  <span className="tabular-nums">
                    中位数 {formatCaliberMetric(row.median)}
                  </span>
                  <span className="tabular-nums">
                    上升词数{" "}
                    {formatCount(row.risingTrendCount) ?? "未测"} 条
                  </span>
                  <span className="tabular-nums">
                    P0/P1 {formatCount(row.p0p1Count) ?? "未测"} 条
                  </span>
                  {row.platformCode === "FB" ? (
                    <span className="tabular-nums">
                      手工维护 {formatCount(row.manualCount) ?? "未测"} 条
                    </span>
                  ) : null}
                  <span className="tabular-nums">
                    已测 {formatCount(row.measuredCount) ?? "未测"} 条
                  </span>
                </div>
                {row.platformCode === "YT" ? (
                  <p className="tabular-nums text-[12px] leading-[18px] text-[var(--text-secondary)]">
                    播放量参考（样本累计播放量中位）：
                    {formatCaliberMetric(row.sampleViewsMedian)}
                  </p>
                ) : null}
                {row.primaryCaliber ? (
                  <p className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                    原生口径：{sanitizeDisplayText(row.primaryCaliber)}
                    {row.boundaryNote
                      ? ` · ${sanitizeDisplayText(row.boundaryNote)}`
                      : ""}
                  </p>
                ) : null}
              </article>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
