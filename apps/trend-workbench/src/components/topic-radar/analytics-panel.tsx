"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import type { AnalyticsSummary, TopicRadarMeta } from "@/lib/api/topic-radar";
import { getErrorMessage } from "@/lib/api-client";
import { countryDisplay, formatCount } from "@/lib/topic-radar";
import {
  buildMcTriageProgressView,
  buildPlatformNativeSummaryRows,
  buildProductLineMatrixView,
  formatCaliberMetric,
  platformNativeTitle,
} from "@/lib/topic-radar-analytics";
import {
  V5_SUBCATEGORIES,
  WORKING_MOMS_SCENE_TAG,
  formatDiscoveryTrack,
} from "@/lib/topic-radar-v5";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import {
  DiscreteMatrixHeatmap,
  DonutDistributionCard,
  type DonutSegment,
  type HeatmapCellDatum,
} from "@/components/powertools";
import { Button } from "@/components/ui/button";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Icon } from "@/components/ui/icon";
import { StatusBadge } from "@/components/ui/status-badge";

export type AnalyticsSeoImportPrefill = Readonly<{
  countryCode?: string;
  productLine?: string;
}>;

export type AnalyticsPanelProps = Readonly<{
  analytics?: AnalyticsSummary | null;
  meta?: TopicRadarMeta;
  loading: boolean;
  error?: unknown;
  onRetry: () => void;
  onOpenExplore?: (countryCode: string, category: string) => void;
  onOpenSeoImport?: (prefill: AnalyticsSeoImportPrefill) => void;
}>;

const PRODUCT_LINE_COLORS = [
  "var(--cat-1)",
  "var(--cat-2)",
  "var(--cat-3)",
  "var(--cat-4)",
  "var(--cat-5)",
] as const;

const PLATFORM_DOT_COLORS: Readonly<Record<string, string>> = {
  IG: "var(--cat-4)",
  TT: "var(--cat-1)",
  YT: "var(--cat-3)",
  FB: "var(--cat-2)",
};

type MatrixCellMeta = Readonly<{
  countryCode: string;
  productLineValue: string;
  productLineBase: string;
  productLineLabel: string;
  isGap: boolean;
  hasCell: boolean;
}>;

function collectionModeLabel(mode: string): string {
  if (mode.startsWith("auto")) return "自动采集";
  if (mode === "manual_only") return "手工维护";
  return "未测";
}

function buildSeoImportHref(countryCode: string, productLine: string): string {
  const params = new URLSearchParams();
  if (countryCode.trim()) params.set("country_code", countryCode.trim());
  if (productLine.trim()) params.set("product_line", productLine.trim());
  params.set("action", "seo-import");
  return `/topic-radar?${params.toString()}`;
}

function resolveDiscreteLevel(
  retainedCount: number | null,
  pendingCount: number | null,
  hasCell: boolean,
  isGap: boolean,
  maxRetained: number,
): 0 | 1 | 2 | 3 | 4 {
  if (!hasCell || isGap) return 0;
  const retained = retainedCount ?? 0;
  const pending = pendingCount ?? 0;
  if (retained <= 0) return pending > 0 ? 1 : 0;
  if (maxRetained <= 0) return 1;
  const ratio = retained / maxRetained;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

function buildMcMiniBlocks(
  totalCount: number | null,
  retainedCount: number | null,
  monitoredCount: number | null,
  pendingCount: number | null,
): readonly (0 | 1 | 2 | 3 | 4)[] {
  const blockCount = 15;
  if (totalCount === null || totalCount <= 0) {
    return Array.from({ length: blockCount }, () => 0 as const);
  }
  const safeMonitored = Math.max(0, monitoredCount ?? 0);
  const safeRetained = Math.max(0, retainedCount ?? 0);
  const safePending = Math.max(0, pendingCount ?? 0);
  const monitoredBlocks = Math.min(
    blockCount,
    Math.round((safeMonitored / totalCount) * blockCount),
  );
  const retainedBlocks = Math.min(
    blockCount,
    Math.round((safeRetained / totalCount) * blockCount),
  );
  const pendingBlocks = Math.min(
    blockCount - retainedBlocks,
    Math.round((safePending / totalCount) * blockCount),
  );
  return Array.from({ length: blockCount }, (_, idx): 0 | 1 | 2 | 3 | 4 => {
    if (idx < monitoredBlocks) return 4;
    if (idx < retainedBlocks) return 2;
    if (idx < retainedBlocks + pendingBlocks) return 1;
    return 0;
  });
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
  const router = useRouter();

  const matrix = useMemo(
    () => (analytics ? buildProductLineMatrixView(analytics) : null),
    [analytics],
  );
  const progress = useMemo(
    () => buildMcTriageProgressView(analytics),
    [analytics],
  );
  const platformRows = useMemo(
    () => buildPlatformNativeSummaryRows(analytics, meta),
    [analytics, meta],
  );

  const heatmapData = useMemo(() => {
    if (!matrix) {
      return {
        rowLabels: [] as string[],
        colLabels: [] as string[],
        cells: [] as HeatmapCellDatum[],
        metaById: new Map<string, MatrixCellMeta>(),
        gapCells: [] as MatrixCellMeta[],
      };
    }

    let maxRetained = 0;
    for (const row of matrix.rows) {
      for (const cell of row.cells) {
        if (cell.retainedCount !== null && cell.retainedCount > maxRetained) {
          maxRetained = cell.retainedCount;
        }
      }
    }

    const rowLabels = matrix.rows.map((row) => countryDisplay(row.countryCode));
    const colLabels = matrix.productLines.map((line) =>
      sanitizeDisplayText(line.label),
    );
    const cells: HeatmapCellDatum[] = [];
    const metaById = new Map<string, MatrixCellMeta>();
    const gapCells: MatrixCellMeta[] = [];

    matrix.rows.forEach((row, rowIndex) => {
      const countryText = countryDisplay(row.countryCode);
      row.cells.forEach((cell, colIndex) => {
        const line =
          matrix.productLines.find(
            (entry) => entry.base === cell.productLineBase,
          ) ??
          matrix.productLines.find(
            (entry) => entry.value === cell.productLine,
          );
        const productLineValue = line?.value ?? cell.productLine;
        const productLineLabel = sanitizeDisplayText(
          line?.label ?? cell.productLine,
        );
        const cellId = `${row.countryCode}::${cell.productLineBase}`;
        const cellMeta: MatrixCellMeta = {
          countryCode: row.countryCode,
          productLineValue,
          productLineBase: line?.base ?? cell.productLineBase,
          productLineLabel,
          isGap: cell.isGap,
          hasCell: cell.hasCell,
        };
        metaById.set(cellId, cellMeta);

        if (cell.hasCell && cell.isGap) {
          gapCells.push(cellMeta);
        }

        const retainedText = formatCount(cell.retainedCount) ?? "未测";
        const monitoredText = formatCount(cell.monitoredCount) ?? "未测";
        const pendingText = formatCount(cell.pendingCount) ?? "未测";
        let tooltipMeta = "未测";
        if (cell.hasCell && cell.isGap) {
          tooltipMeta =
            (cell.pendingCount ?? 0) > 0
              ? `保留 0 词（待筛 ${pendingText}）· 点击带入 SEO 词表补词`
              : "0 词 · 点击带入 SEO 词表补词";
        } else if (cell.hasCell) {
          const thinSuffix = cell.status === "thin" ? " · 样本不足" : "";
          tooltipMeta = `保留 ${retainedText} 词 · 监测 ${monitoredText} · 待筛 ${pendingText}${thinSuffix}`;
        }

        cells.push({
          id: cellId,
          rowIndex,
          colIndex,
          rowLabel: countryText,
          colLabel: productLineLabel,
          value: cell.retainedCount ?? 0,
          level: resolveDiscreteLevel(
            cell.retainedCount,
            cell.pendingCount,
            cell.hasCell,
            cell.isGap,
            maxRetained,
          ),
          tooltipTitle: `${countryText} · ${productLineLabel}`,
          tooltipMeta,
          cellPrimaryText: cell.hasCell
            ? `${formatCount(cell.retainedCount ?? 0) ?? "0"} 词`
            : "未测",
          cellSecondaryText: cell.hasCell
            ? `${formatCount(cell.monitoredCount ?? 0) ?? "0"} 监测`
            : undefined,
        });
      });
    });

    return { rowLabels, colLabels, cells, metaById, gapCells };
  }, [matrix]);

  const donutData = useMemo(() => {
    const totalRetained = progress.rows.reduce(
      (sum, row) => sum + (row.retainedCount ?? 0),
      0,
    );
    const hasAnyCount = progress.rows.some(
      (row) => row.retainedCount !== null,
    );
    const segments: DonutSegment[] = progress.rows.map((row, idx) => {
      const retained = row.retainedCount ?? 0;
      const pct = totalRetained > 0 ? (retained / totalRetained) * 100 : 0;
      const totalText = formatCount(row.totalCount) ?? "未测";
      const monitoredText = formatCount(row.monitoredCount) ?? "未测";
      const pendingText = formatCount(row.pendingCount) ?? "未测";
      return {
        id: row.productLineBase,
        label: sanitizeDisplayText(row.label),
        value: retained,
        displayValue: `${formatCount(row.retainedCount) ?? "未测"} 词`,
        pct,
        colorVar: PRODUCT_LINE_COLORS[idx % PRODUCT_LINE_COLORS.length],
        meta: `总采 ${totalText} · 监测 ${monitoredText} · 待筛 ${pendingText}`,
        miniBlocks: buildMcMiniBlocks(
          row.totalCount,
          row.retainedCount,
          row.monitoredCount,
          row.pendingCount,
        ),
        href: `/topic-radar?product_line=${encodeURIComponent(row.productLine)}`,
        hrefLabel: "查看明细",
      };
    });

    return {
      centerValue: hasAnyCount ? (formatCount(totalRetained) ?? "0") : "未测",
      segments,
    };
  }, [progress]);

  function openGapSeoImport(countryCode: string, productLine: string): void {
    if (onOpenSeoImport) {
      onOpenSeoImport({ countryCode, productLine });
      return;
    }
    router.push(buildSeoImportHref(countryCode, productLine));
  }

  function handleHeatmapCellClick(cell: HeatmapCellDatum): void {
    const cellMeta = heatmapData.metaById.get(cell.id);
    if (!cellMeta || !cellMeta.hasCell) return;
    if (cellMeta.isGap) {
      openGapSeoImport(cellMeta.countryCode, cellMeta.productLineValue);
      return;
    }
    if (onOpenExplore) {
      onOpenExplore(cellMeta.countryCode, cellMeta.productLineBase);
      return;
    }
    const params = new URLSearchParams();
    params.set("country_code", cellMeta.countryCode);
    params.set("product_line", cellMeta.productLineValue);
    router.push(`/topic-radar?${params.toString()}`);
  }

  if (loading && !analytics) {
    return (
      <D10StateBoundary
        state="loading"
        title="正在读取词库全景数据"
        description="正在汇总各市场、各品线候选词与平台原生口径。"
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

  const networkLabel =
    analytics.network_mode === "live" ? "实时采集" : "系统示例";
  const authoritativeGapCount =
    analytics.topic_counts?.gap_cell_count ??
    analytics.product_line_country_matrix?.gap_cells ??
    heatmapData.gapCells.length;
  const totalSummaryText =
    formatCount(analytics.topic_counts?.active_total ?? analytics.total) ?? "未测";
  const coveredCount = matrix
    ? Math.max(
        0,
        matrix.rows.length * matrix.productLines.length - authoritativeGapCount,
      )
    : analytics.country_category_matrix?.covered_cells;
  const coveredSummaryText = formatCount(coveredCount) ?? "未测";
  const gapSummaryText = formatCount(authoritativeGapCount) ?? "0";
  const topBannerSummary = `全量词条 ${totalSummaryText} 条 · 已覆盖 ${coveredSummaryText} 格 · 缺词 ${gapSummaryText} 格`;
  const matrixHeading = matrix
    ? `${matrix.rows.length} 个市场 × ${matrix.productLines.length} 大品线(P0/P1) 覆盖矩阵`
    : "市场与品线关键词覆盖矩阵";

  return (
    <div className="flex flex-col gap-[var(--density-gap)]" aria-label="词库全景仪表盘">
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] bg-[var(--bg-subtle)] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5 text-[12px] leading-[18px] text-[var(--text-secondary)]">
          <StatusBadge
            variant={analytics.network_mode === "live" ? "success" : "neutral"}
          >
            {networkLabel}
          </StatusBadge>
          <span className="tabular-nums">{topBannerSummary}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/topic-radar?view=candidates"
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-[9999px] bg-[var(--bg-elevated)] px-3 py-1 text-[12px] leading-[18px] font-medium text-[var(--brand-primary)] transition-colors duration-[120ms] hover:bg-[var(--bg-icon-soft)]"
          >
            <span>去清零待筛池</span>
            <Icon icon={ArrowUpRight} size={13} />
          </Link>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onRetry}
            disabled={loading}
            className="rounded-[9999px] disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
          >
            <Icon
              icon={RefreshCw}
              size={14}
              className={loading ? "animate-spin" : undefined}
            />
            {loading ? "刷新中" : "刷新数据"}
          </Button>
        </div>
      </section>

      <section
        aria-labelledby="product-line-matrix-heading"
        className="powertools-card flex min-w-0 flex-col gap-4 p-[var(--density-card-pad)]"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="product-line-matrix-heading"
              className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]"
            >
              {matrixHeading}
            </h2>
            <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
              色阶深浅表示已保留词数密度；点击空白缺口格可直接打开 SEO 词表导入并预填市场与品线。
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2 text-[12px] leading-[18px]">
            <span
              data-testid="analytics-matrix-gap-badge"
              className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]"
            >
              <span
                aria-hidden="true"
                className="status-dot"
                style={{
                  backgroundColor:
                    authoritativeGapCount > 0
                      ? "var(--dot-danger)"
                      : "var(--dot-healthy)",
                }}
              />
              <span className="tabular-nums font-medium text-[var(--text-primary)]">
                {authoritativeGapCount > 0
                  ? `缺词 ${authoritativeGapCount} 格`
                  : "无空白缺口"}
              </span>
            </span>
          </div>
        </div>

        {matrix ? (
          <>
            <DiscreteMatrixHeatmap
              rowLabels={heatmapData.rowLabels}
              colLabels={heatmapData.colLabels}
              cells={heatmapData.cells}
              legendLabels={["缺口 / 较少", "覆盖充足"]}
              ariaLabel="各市场与五大品线关键词覆盖离散矩阵"
              summaryText={`共 ${matrix.rows.length} 个市场，${matrix.productLines.length} 条品线，当前缺词 ${authoritativeGapCount} 格。`}
              onCellClick={handleHeatmapCellClick}
            />

            {heatmapData.gapCells.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
                <span className="text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
                  空白缺口快捷补词：
                </span>
                {heatmapData.gapCells.map((gap) => (
                  <button
                    key={`${gap.countryCode}-${gap.productLineBase}`}
                    type="button"
                    onClick={() =>
                      openGapSeoImport(gap.countryCode, gap.productLineValue)
                    }
                    className="inline-flex items-center gap-1 rounded-[9999px] bg-[var(--danger-bg)] px-2.5 py-1 text-[12px] leading-[16px] font-medium text-[var(--danger-fg)] transition-colors duration-[120ms] hover:bg-[var(--danger-border)]"
                  >
                    <span>
                      {countryDisplay(gap.countryCode)} · {gap.productLineLabel}
                    </span>
                    <span className="tabular-nums">0 词</span>
                    <Icon icon={ArrowUpRight} size={12} />
                  </button>
                ))}
              </div>
            ) : null}
          </>
        ) : (
          <D10StateBoundary
            state="empty"
            title="未测"
            description="词库全景矩阵字段尚未返回，这不代表当前没有词条数据。"
            className="bg-[var(--bg-subtle)] p-4"
          />
        )}
      </section>

      <div className="grid gap-[var(--density-gap)] lg:grid-cols-2">
        <DonutDistributionCard
          title="各品线 MC 人工筛选与重点监测进度"
          subtitle="色条按 15 格显示监测 / 仅保留 / 待筛占比，点击查看该品线明细"
          centerValue={donutData.centerValue}
          centerLabel="MC 已保留"
          segments={donutData.segments}
          size={168}
          layout="split"
          emptyLabel="进度统计字段尚未返回"
          ariaLabel="五大品线 MC 筛选保留分布环图"
        />

        <section
          aria-labelledby="platform-native-heading"
          className="powertools-card flex min-w-0 flex-col gap-4 p-[var(--density-card-pad)]"
        >
          <div className="min-w-0">
            <h2
              id="platform-native-heading"
              className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]"
            >
              各社媒平台原生口径统计（不跨平台混加）
            </h2>
            <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
              各平台按自身原生口径独立呈现词数、中位数与上升词数，不做跨平台求和。
            </p>
          </div>

          <div className="min-w-0 overflow-x-auto">
            <table className="w-full min-w-[440px] border-collapse text-left">
              <thead>
                <tr className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                  <th scope="col" className="pb-2.5 pr-3 font-medium">
                    平台与口径
                  </th>
                  <th scope="col" className="pb-2.5 px-2 text-right font-medium">
                    词数 / 已测
                  </th>
                  <th scope="col" className="pb-2.5 px-2 text-right font-medium">
                    中位数
                  </th>
                  <th scope="col" className="pb-2.5 pl-2 text-right font-medium">
                    上升 / 核心
                  </th>
                </tr>
              </thead>
              <tbody>
                {platformRows.map((row) => {
                  const dotColor =
                    PLATFORM_DOT_COLORS[row.platformCode] ?? "var(--dot-neutral)";
                  const modeText = collectionModeLabel(row.collectionMode);
                  const countText = formatCount(row.count) ?? "未测";
                  const measuredText =
                    row.platformCode === "FB"
                      ? `手工 ${formatCount(row.manualCount) ?? "未测"}`
                      : `已测 ${formatCount(row.measuredCount) ?? "未测"}`;
                  const medianSubText =
                    row.platformCode === "YT"
                      ? `播放参考 ${formatCaliberMetric(row.sampleViewsMedian)}`
                      : sanitizeDisplayText(row.primaryCaliber || "原生口径");
                  const risingText =
                    formatCount(row.risingTrendCount) ?? "未测";
                  const p0p1Text = formatCount(row.p0p1Count) ?? "未测";

                  return (
                    <tr
                      key={row.platformCode}
                      className="border-t border-[var(--border-hairline)]"
                    >
                      <td className="min-w-[170px] py-3 pr-3 align-middle">
                        <div className="flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="status-dot"
                            style={{ backgroundColor: dotColor }}
                          />
                          <span className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                            {platformNativeTitle(row.platformCode)}
                          </span>
                        </div>
                        <p className="mt-0.5 pl-3.5 text-[11px] leading-[16px] text-[var(--text-muted)]">
                          {sanitizeDisplayText(row.displayName)} · {modeText}
                          {!row.hasData ? " · 未测" : ""}
                        </p>
                      </td>
                      <td className="px-2 py-3 text-right align-middle">
                        <div className="num-stacked-cell">
                          <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                            {countText}
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {measuredText}
                          </span>
                        </div>
                      </td>
                      <td className="px-2 py-3 text-right align-middle">
                        <div className="num-stacked-cell">
                          <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                            {formatCaliberMetric(row.median)}
                          </span>
                          <span className="max-w-[128px] truncate text-[11px] text-[var(--text-muted)]">
                            {medianSubText}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 pl-2 text-right align-middle">
                        <div className="num-stacked-cell">
                          <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                            {risingText}
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)]">
                            P0/P1 {p0p1Text}
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="mt-auto border-t border-[var(--border-subtle)] pt-3 text-[11px] leading-[16px] text-[var(--text-muted)]">
            边界说明：各平台计数单位不同（帖子量 / 播放量 / 视频量 / 手工维护），仅在各自平台行内对比。
          </p>
        </section>
      </div>

      <section
        aria-label="细分品类、职场妈妈专题与去重口径"
        data-testid="analytics-v5-breakdown-card"
        className="flex flex-col gap-3 rounded-[12px] bg-[var(--bg-subtle)] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
            21 细分品类、职场妈妈专题与来源轨道分布
          </p>
          <span className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
            同一标签跨品线可复用，汇总声量已去重不累加
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">
              21 细分品类覆盖
            </span>
            <span className="tabular-nums text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
              {analytics.by_sub_category_v5
                ? `${V5_SUBCATEGORIES.filter((sub) => (analytics.by_sub_category_v5?.[sub] ?? 0) > 0).length} / ${V5_SUBCATEGORIES.length} 类已备词`
                : "待汇总"}
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">
              职场妈妈专题
            </span>
            <span className="tabular-nums text-[15px] leading-[22px] font-semibold text-[var(--brand-primary)]">
              {typeof analytics.by_scene_tag?.[WORKING_MOMS_SCENE_TAG] === "number"
                ? `${formatCount(analytics.by_scene_tag[WORKING_MOMS_SCENE_TAG]) ?? "0"} 条`
                : "待汇总"}
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">
              跨品线去重唯一组
            </span>
            <span className="tabular-nums text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
              {analytics.deduped_cross_line_volume
                ? `${formatCount(analytics.deduped_cross_line_volume.deduped_total_unique_tuples) ?? "0"} 组（已折叠 ${formatCount(analytics.deduped_cross_line_volume.duplicate_rows_collapsed) ?? "0"} 条复用）`
                : "待汇总"}
            </span>
          </div>
        </div>

        {analytics.by_discovery_track &&
        Object.keys(analytics.by_discovery_track).length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2.5 text-[12px] leading-[18px]">
            <span className="text-[var(--text-muted)]">来源轨道：</span>
            {Object.entries(analytics.by_discovery_track)
              .filter(([, count]) => count > 0)
              .map(([track, count]) => (
                <span
                  key={track}
                  className="rounded-full bg-[var(--bg-canvas)] px-2 py-0.5 tabular-nums text-[11px] text-[var(--text-secondary)]"
                >
                  {formatDiscoveryTrack(track)} {formatCount(count) ?? count}
                </span>
              ))}
          </div>
        ) : null}

        {analytics.by_sub_category_v5 ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2.5 text-[11px] leading-[16px]">
            <span className="text-[var(--text-muted)]">细分品类词数：</span>
            {V5_SUBCATEGORIES.map((sub) => {
              const cnt = analytics.by_sub_category_v5?.[sub] ?? 0;
              return (
                <span
                  key={sub}
                  className="rounded-full bg-[var(--bg-canvas)] px-2 py-0.5 tabular-nums text-[var(--text-secondary)]"
                >
                  {sub} {formatCount(cnt) ?? cnt}
                </span>
              );
            })}
          </div>
        ) : null}
      </section>
    </div>
  );
}
