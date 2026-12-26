"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useHoverIntentGroup } from "@/lib/interaction/useHoverIntentGroup";
import { cn } from "@/lib/utils";

export type HeatmapCellDatum = Readonly<{
  id: string;
  rowIndex: number;
  colIndex: number;
  rowLabel: string;
  colLabel: string;
  value: number;
  level: 0 | 1 | 2 | 3 | 4;
  tooltipTitle: string;
  tooltipMeta: string;
  href?: string;
}>;

export type DiscreteMatrixHeatmapProps = Readonly<{
  rowLabels: readonly string[];
  colLabels: readonly string[];
  cells: readonly HeatmapCellDatum[];
  legendLabels?: readonly [string, string];
  ariaLabel: string;
  summaryText: string;
  onCellClick?: (cell: HeatmapCellDatum) => void;
  compact?: boolean;
  className?: string;
}>;

const LEVEL_BG_VARS: Readonly<Record<0 | 1 | 2 | 3 | 4, string>> = {
  0: "var(--heat-0)",
  1: "var(--heat-1)",
  2: "var(--heat-2)",
  3: "var(--heat-3)",
  4: "var(--heat-4)",
};

/**
 * 纯 CSS Grid 离散圆角块热力矩阵：
 * 配合 useHoverIntentGroup（90ms 防抖 / 140ms 保活 / 0ms Warm-Handoff 切换）与键盘焦点。
 */
export function DiscreteMatrixHeatmap({
  rowLabels,
  colLabels,
  cells,
  legendLabels = ["低", "高"],
  ariaLabel,
  summaryText,
  onCellClick,
  compact = false,
  className,
}: DiscreteMatrixHeatmapProps) {
  const hover = useHoverIntentGroup();

  const cellMap = useMemo(() => {
    const map = new Map<string, HeatmapCellDatum>();
    for (const cell of cells) {
      map.set(`${cell.rowIndex}:${cell.colIndex}`, cell);
    }
    return map;
  }, [cells]);

  const activeCell = useMemo(
    () => (hover.activeId ? cells.find((c) => c.id === hover.activeId) ?? null : null),
    [cells, hover.activeId],
  );

  const cellHeightClass = compact
    ? "h-[20px] rounded-[4px]"
    : "h-[var(--density-cell-size)] rounded-[6px]";

  const minColPx = colLabels.length > 18 ? 20 : 34;

  return (
    <div className={cn("relative min-w-0", className)}>
      <p className="sr-only">{summaryText}</p>

      <div
        role="region"
        aria-label={ariaLabel}
        className="overflow-x-auto pb-1"
      >
        <div
          className="grid min-w-max items-center gap-[4px]"
          style={{
            gridTemplateColumns: `auto repeat(${colLabels.length}, minmax(${minColPx}px, 1fr))`,
          }}
        >
          <div aria-hidden="true" />
          {colLabels.map((colLabel, colIndex) => (
            <div
              key={`${colLabel}-${colIndex}`}
              className="tabular-nums truncate px-0.5 pb-1 text-center text-[11px] leading-[16px] font-medium text-[var(--text-muted)]"
            >
              {colLabel}
            </div>
          ))}

          {rowLabels.map((rowLabel, rowIndex) => (
            <div key={`${rowLabel}-${rowIndex}`} className="contents">
              <div className="truncate pr-2 text-right text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
                {rowLabel}
              </div>

              {colLabels.map((colLabel, colIndex) => {
                const cell = cellMap.get(`${rowIndex}:${colIndex}`);
                if (!cell) {
                  return (
                    <span
                      key={`empty-${rowIndex}-${colIndex}`}
                      aria-hidden="true"
                      className={cn("block w-full bg-[var(--heat-0)]", cellHeightClass)}
                    />
                  );
                }

                const isActive = hover.activeId === cell.id;
                const sharedClass = cn(
                  "block w-full transition-transform duration-[120ms] focus-visible:z-10",
                  cellHeightClass,
                  cell.level === 0
                    ? "ring-1 ring-inset ring-[var(--heat-0-border)]"
                    : undefined,
                  isActive ? "scale-[1.06] ring-2 ring-[var(--brand-primary)] ring-offset-1 ring-offset-[var(--bg-card)]" : undefined,
                  cell.href || onCellClick ? "cursor-pointer" : "cursor-default",
                );
                const cellStyle = {
                  backgroundColor: LEVEL_BG_VARS[cell.level],
                };
                const cellLabel = `${cell.tooltipTitle}，${cell.tooltipMeta}`;
                const intentProps = hover.getItemProps(cell.id);

                if (cell.href) {
                  return (
                    <Link
                      key={cell.id}
                      href={cell.href}
                      aria-label={cellLabel}
                      className={sharedClass}
                      style={cellStyle}
                      {...intentProps}
                    />
                  );
                }

                return (
                  <button
                    key={cell.id}
                    type="button"
                    aria-label={cellLabel}
                    onClick={() => onCellClick?.(cell)}
                    className={cn(sharedClass, "border-0 p-0")}
                    style={cellStyle}
                    {...intentProps}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
        <div className="min-h-[24px] flex-1">
          {activeCell ? (
            <div
              role="status"
              aria-live="polite"
              className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-[8px] bg-[var(--tooltip-bg)] px-2.5 py-1 text-[12px] leading-[18px] text-[var(--tooltip-fg)] shadow-[var(--shadow-tooltip)]"
            >
              <span className="font-semibold">{activeCell.tooltipTitle}</span>
              <span className="tabular-nums text-[var(--tooltip-muted)]">
                {activeCell.tooltipMeta}
              </span>
            </div>
          ) : (
            <span className="text-[12px] text-[var(--text-muted)]">
              悬停或聚焦色块查看明细，点击可下钻筛选
            </span>
          )}
        </div>

        <div className="inline-flex shrink-0 items-center gap-1.5">
          <span>{legendLabels[0]}</span>
          {([0, 1, 2, 3, 4] as const).map((level) => (
            <span
              key={level}
              aria-hidden="true"
              className={cn(
                "inline-block h-3 w-3 rounded-[3px]",
                level === 0
                  ? "ring-1 ring-inset ring-[var(--heat-0-border)]"
                  : undefined,
              )}
              style={{ backgroundColor: LEVEL_BG_VARS[level] }}
            />
          ))}
          <span>{legendLabels[1]}</span>
        </div>
      </div>
    </div>
  );
}
