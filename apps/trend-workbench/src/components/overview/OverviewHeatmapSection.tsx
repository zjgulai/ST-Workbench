"use client";

import { useMemo, useState } from "react";
import type {
  AnalyticsSummary,
  TopicRadarItemList,
} from "@/lib/api/topic-radar";
import { DiscreteMatrixHeatmap } from "@/components/powertools";
import { SpringSegmentedTabs } from "@/components/ui/SpringSegmentedTabs";
import {
  HEATMAP_MODE_TABS,
  buildOverviewHeatmapView,
  type HeatmapMode,
} from "./overview-model";

export type OverviewHeatmapSectionProps = Readonly<{
  analytics: AnalyticsSummary | undefined;
  itemsList: TopicRadarItemList | undefined;
  isLoading: boolean;
}>;

export function OverviewHeatmapSection({
  analytics,
  itemsList,
  isLoading,
}: OverviewHeatmapSectionProps) {
  const [mode, setMode] = useState<HeatmapMode>("retained");

  const tabItems = useMemo(
    () => HEATMAP_MODE_TABS.map((item) => ({ id: item.id, label: item.label })),
    [],
  );

  const heatmap = useMemo(
    () => buildOverviewHeatmapView({ mode, itemsList, analytics }),
    [mode, itemsList, analytics],
  );

  return (
    <section
      aria-label="欧洲 7 市场与 15 细分品类词库热力矩阵"
      className="powertools-card flex min-w-0 flex-col gap-4 p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[16px] leading-[24px] font-semibold text-[var(--text-primary)]">
            欧洲 7 市场 × 15 细分品类词库热力矩阵
          </h2>
          <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
            点击任意格子直接跳转词库并带上市场与细分品类筛选，快速定位空白格与薄弱品线
          </p>
        </div>
        <SpringSegmentedTabs
          items={tabItems}
          value={mode}
          onValueChange={(nextId) => setMode(nextId as HeatmapMode)}
          size="sm"
          ariaLabel="切换热力矩阵统计维度"
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] leading-[18px] text-[var(--text-secondary)]">
        <span className="inline-flex items-center gap-1.5">
          <span
            className="status-dot"
            style={{ backgroundColor: "var(--heat-4)" }}
            aria-hidden="true"
          />
          有覆盖{" "}
          <strong className="font-semibold tabular-nums text-[var(--text-primary)]">
            {heatmap.activeCellCount}
          </strong>{" "}
          格
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="status-dot"
            style={{ backgroundColor: "var(--dot-warning)" }}
            aria-hidden="true"
          />
          待补充{" "}
          <strong className="font-semibold tabular-nums text-[var(--text-primary)]">
            {heatmap.emptyCellCount}
          </strong>{" "}
          格
        </span>
        {heatmap.isSamplePartial ? (
          <span className="text-[var(--text-muted)]">
            当前按已读取的 {itemsList?.items.length ?? 0} 条词条汇总
          </span>
        ) : null}
      </div>

      {isLoading ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-[12px] bg-[var(--bg-subtle)] px-4 py-8 text-center text-[13px] leading-[20px] text-[var(--text-muted)]"
        >
          正在汇总 7 个市场与 15 个细分品类的分布情况
        </div>
      ) : (
        <DiscreteMatrixHeatmap
          rowLabels={heatmap.rowLabels}
          colLabels={heatmap.colLabels}
          cells={heatmap.cells}
          legendLabels={heatmap.legendLabels}
          ariaLabel="欧洲 7 市场与 15 细分品类词库热力矩阵"
          summaryText={heatmap.summaryText}
          compact
        />
      )}
    </section>
  );
}
