"use client";

import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { useRouter } from "next/navigation";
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
  cellPrimaryText?: string;
  cellSecondaryText?: string;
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

export type HeatmapPopoverPlacement = Readonly<{
  align: "left" | "center" | "right";
  placement: "above" | "below";
}>;

type AnchorRect = Readonly<{
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
}>;

const LEVEL_BG_VARS: Readonly<Record<0 | 1 | 2 | 3 | 4, string>> = {
  0: "var(--heat-0)",
  1: "var(--heat-1)",
  2: "var(--heat-2)",
  3: "var(--heat-3)",
  4: "var(--heat-4)",
};

/** 计算锚定浮层的防裁切对齐与上下翻转策略。 */
export function resolveHeatmapPopoverPlacement(
  rowIndex: number,
  colIndex: number,
  colCount: number,
): HeatmapPopoverPlacement {
  const align: "left" | "center" | "right" =
    colIndex <= 2 ? "left" : colIndex >= colCount - 3 ? "right" : "center";
  const placement: "above" | "below" = rowIndex === 0 ? "below" : "above";
  return { align, placement };
}

/** 计算矩阵网格键盘 roving tabIndex 的下一个焦点色块。 */
export function resolveNextHeatmapCell(
  cells: readonly HeatmapCellDatum[],
  currentId: string,
  key: string,
): HeatmapCellDatum | null {
  const current = cells.find((cell) => cell.id === currentId);
  if (!current) return cells[0] ?? null;

  if (key === "ArrowRight" || key === "ArrowLeft") {
    const rowCells = cells
      .filter((cell) => cell.rowIndex === current.rowIndex)
      .sort((a, b) => a.colIndex - b.colIndex);
    const idx = rowCells.findIndex((cell) => cell.id === current.id);
    if (idx < 0) return null;
    return key === "ArrowRight"
      ? (rowCells[idx + 1] ?? current)
      : (rowCells[idx - 1] ?? current);
  }

  if (key === "Home" || key === "End") {
    const rowCells = cells
      .filter((cell) => cell.rowIndex === current.rowIndex)
      .sort((a, b) => a.colIndex - b.colIndex);
    if (rowCells.length === 0) return null;
    return key === "Home"
      ? (rowCells[0] ?? null)
      : (rowCells[rowCells.length - 1] ?? null);
  }

  if (key === "ArrowDown" || key === "ArrowUp") {
    const direction = key === "ArrowDown" ? 1 : -1;
    const candidateRows = [...new Set(cells.map((cell) => cell.rowIndex))]
      .filter((rowIdx) =>
        direction > 0 ? rowIdx > current.rowIndex : rowIdx < current.rowIndex,
      )
      .sort((a, b) => (direction > 0 ? a - b : b - a));
    const targetRow = candidateRows[0];
    if (targetRow === undefined) return current;
    const rowCells = cells.filter((cell) => cell.rowIndex === targetRow);
    const exact = rowCells.find((cell) => cell.colIndex === current.colIndex);
    if (exact) return exact;
    return (
      rowCells.reduce<HeatmapCellDatum | null>((best, candidate) => {
        if (!best) return candidate;
        const bestDist = Math.abs(best.colIndex - current.colIndex);
        const candDist = Math.abs(candidate.colIndex - current.colIndex);
        return candDist < bestDist ? candidate : best;
      }, null) ?? current
    );
  }

  return null;
}

function extractCellId(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const el = target.closest("[data-cell-id]");
  return el?.getAttribute("data-cell-id") ?? null;
}

/**
 * 低 DOM 开销 CSS Grid 热力矩阵（role="grid" + 事件委托 + roving tabIndex）：
 * 配合 useHoverIntentGroup（90ms 防抖 / 140ms 保活 / 0ms Warm-Handoff 切换）与边缘防裁切浮层。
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
  const router = useRouter();
  const hover = useHoverIntentGroup();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const lastPointerCellRef = useRef<string | null>(null);

  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [anchorRect, setAnchorRect] = useState<AnchorRect | null>(null);

  const cellMap = useMemo(() => {
    const map = new Map<string, HeatmapCellDatum>();
    for (const cell of cells) {
      map.set(`${cell.rowIndex}:${cell.colIndex}`, cell);
    }
    return map;
  }, [cells]);

  const cellById = useMemo(() => {
    const map = new Map<string, HeatmapCellDatum>();
    for (const cell of cells) {
      map.set(cell.id, cell);
    }
    return map;
  }, [cells]);

  const rovingId = useMemo(() => {
    if (focusedId && cellById.has(focusedId)) return focusedId;
    return cells[0]?.id ?? null;
  }, [cellById, cells, focusedId]);

  const activeCell = useMemo(
    () => (hover.activeId ? (cellById.get(hover.activeId) ?? null) : null),
    [cellById, hover.activeId],
  );

  const popoverMeta = useMemo(
    () =>
      activeCell
        ? resolveHeatmapPopoverPlacement(
            activeCell.rowIndex,
            activeCell.colIndex,
            colLabels.length,
          )
        : null,
    [activeCell, colLabels.length],
  );

  const measureAnchor = useCallback((cellId: string | null) => {
    const container = containerRef.current;
    const grid = gridRef.current;
    if (!cellId || !container || !grid) {
      setAnchorRect(null);
      return;
    }
    const target = [...grid.querySelectorAll("[data-cell-id]")].find(
      (node) => node.getAttribute("data-cell-id") === cellId,
    );
    if (!(target instanceof HTMLElement)) {
      setAnchorRect(null);
      return;
    }
    const containerRect = container.getBoundingClientRect();
    const cellRect = target.getBoundingClientRect();
    setAnchorRect({
      left: cellRect.left - containerRect.left,
      right: cellRect.right - containerRect.left,
      top: cellRect.top - containerRect.top,
      bottom: cellRect.bottom - containerRect.top,
      width: cellRect.width,
    });
  }, []);

  useLayoutEffect(() => {
    measureAnchor(activeCell?.id ?? null);
  }, [activeCell?.id, measureAnchor]);

  const activateCell = useCallback(
    (cell: HeatmapCellDatum) => {
      setFocusedId(cell.id);
      onCellClick?.(cell);
      if (cell.href) {
        router.push(cell.href);
      }
    },
    [onCellClick, router],
  );

  const handlePointerHover = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const nextId = extractCellId(event.target);
      const prevId = lastPointerCellRef.current;
      if (nextId === prevId) return;
      if (prevId) {
        hover.dispatch({ type: "pointer-leave", id: prevId });
      }
      lastPointerCellRef.current = nextId;
      if (nextId) {
        hover.dispatch({ type: "pointer-enter", id: nextId });
      }
    },
    [hover],
  );

  const handlePointerLeave = useCallback(() => {
    const prevId = lastPointerCellRef.current;
    if (prevId) {
      hover.dispatch({ type: "pointer-leave", id: prevId });
      lastPointerCellRef.current = null;
    }
  }, [hover]);

  const handleFocus = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      const cellId = extractCellId(event.target);
      if (!cellId) return;
      setFocusedId(cellId);
      hover.dispatch({ type: "focus", id: cellId });
    },
    [hover],
  );

  const handleBlur = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      const cellId = extractCellId(event.target);
      const nextTarget = event.relatedTarget;
      if (
        nextTarget instanceof Node &&
        gridRef.current?.contains(nextTarget)
      ) {
        return;
      }
      if (cellId) {
        hover.dispatch({ type: "blur", id: cellId });
      }
    },
    [hover],
  );

  const handleClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const cellId = extractCellId(event.target);
      if (!cellId) return;
      const cell = cellById.get(cellId);
      if (cell) activateCell(cell);
    },
    [activateCell, cellById],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const cellId = extractCellId(event.target);
      if (!cellId) return;
      const currentCell = cellById.get(cellId);
      if (!currentCell) return;

      if (event.key === "Escape") {
        event.preventDefault();
        hover.closeImmediately();
        return;
      }

      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activateCell(currentCell);
        return;
      }

      if (
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight" ||
        event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "Home" ||
        event.key === "End"
      ) {
        const nextCell = resolveNextHeatmapCell(cells, cellId, event.key);
        if (!nextCell) return;
        event.preventDefault();
        setFocusedId(nextCell.id);
        hover.dispatch({ type: "focus", id: nextCell.id });
        const grid = gridRef.current;
        if (grid) {
          const targetEl = [...grid.querySelectorAll("[data-cell-id]")].find(
            (node) => node.getAttribute("data-cell-id") === nextCell.id,
          );
          if (targetEl instanceof HTMLElement) {
            targetEl.focus();
          }
        }
      }
    },
    [activateCell, cellById, cells, hover],
  );

  const hasCellText =
    !compact &&
    cells.some((cell) => Boolean(cell.cellPrimaryText || cell.cellSecondaryText));
  const cellHeightClass = hasCellText
    ? "min-h-[46px] rounded-[8px]"
    : compact
      ? "h-[20px] rounded-[4px]"
      : "h-[var(--density-cell-size)] rounded-[6px]";

  const minColPx = hasCellText ? 112 : colLabels.length > 18 ? 20 : 34;
  const maxLabelLen = rowLabels.reduce((max, label) => Math.max(max, label.length), 4);
  const rowLabelWidthPx = Math.min(120, Math.max(76, maxLabelLen * 10 + 16));
  const gridTemplateColumns = `${rowLabelWidthPx}px repeat(${colLabels.length}, minmax(${minColPx}px, 1fr))`;

  const popoverStyle = (() => {
    if (!popoverMeta || !anchorRect) return undefined;
    const baseTop =
      popoverMeta.placement === "above"
        ? anchorRect.top - 8
        : anchorRect.bottom + 8;
    const baseLeft =
      popoverMeta.align === "left"
        ? Math.max(anchorRect.left, 0)
        : popoverMeta.align === "right"
          ? Math.max(anchorRect.right, 0)
          : anchorRect.left + anchorRect.width / 2;
    const shiftX =
      popoverMeta.align === "left"
        ? "0%"
        : popoverMeta.align === "right"
          ? "-100%"
          : "-50%";
    const shiftY = popoverMeta.placement === "above" ? "-100%" : "0%";
    return {
      top: `${baseTop}px`,
      left: `${baseLeft}px`,
      transform: `translate(${shiftX}, ${shiftY})`,
    };
  })();

  return (
    <div ref={containerRef} className={cn("relative min-w-0", className)}>
      <p className="sr-only">{summaryText}</p>

      <div
        ref={scrollRef}
        role="region"
        aria-label={ariaLabel}
        onScroll={() => measureAnchor(activeCell?.id ?? null)}
        className="overflow-x-auto pb-1"
      >
        <div
          ref={gridRef}
          role="grid"
          aria-label={ariaLabel}
          onPointerOver={handlePointerHover}
          onPointerMove={handlePointerHover}
          onPointerLeave={handlePointerLeave}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onClick={handleClick}
          onKeyDown={handleKeyDown}
          className="flex min-w-max flex-col gap-[4px]"
        >
          <div
            role="row"
            className="grid items-center gap-[4px]"
            style={{ gridTemplateColumns }}
          >
            <div role="columnheader" aria-hidden="true" />
            {colLabels.map((colLabel, colIndex) => (
              <div
                key={`${colLabel}-${colIndex}`}
                role="columnheader"
                className="tabular-nums truncate px-0.5 pb-1 text-center text-[11px] leading-[16px] font-medium text-[var(--text-muted)]"
              >
                {colLabel}
              </div>
            ))}
          </div>

          {rowLabels.map((rowLabel, rowIndex) => (
            <div
              key={`${rowLabel}-${rowIndex}`}
              role="row"
              className="grid items-center gap-[4px]"
              style={{ gridTemplateColumns }}
            >
              <div
                role="rowheader"
                className="truncate pr-2 text-right text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]"
              >
                {rowLabel}
              </div>

              {colLabels.map((colLabel, colIndex) => {
                const cell = cellMap.get(`${rowIndex}:${colIndex}`);
                if (!cell) {
                  return (
                    <div
                      key={`empty-${rowIndex}-${colIndex}`}
                      role="gridcell"
                      aria-label={`${rowLabel} ${colLabel} 暂无数据`}
                      className={cn("block w-full bg-[var(--heat-0)]", cellHeightClass)}
                    />
                  );
                }

                const isActive = hover.activeId === cell.id;
                const cellLabel = `${cell.tooltipTitle}，${cell.tooltipMeta}`;
                const isInteractive = Boolean(cell.href || onCellClick);
                const showInlineText =
                  !compact &&
                  Boolean(cell.cellPrimaryText || cell.cellSecondaryText);

                return (
                  <div
                    key={cell.id}
                    role="gridcell"
                    data-cell-id={cell.id}
                    aria-label={cellLabel}
                    tabIndex={cell.id === rovingId ? 0 : -1}
                    style={{ backgroundColor: LEVEL_BG_VARS[cell.level] }}
                    className={cn(
                      "w-full transition-transform duration-[120ms] focus-visible:z-10",
                      showInlineText
                        ? "flex min-h-[46px] items-center justify-between gap-1.5 rounded-[8px] px-2.5 py-1.5"
                        : cn("block", cellHeightClass),
                      cell.level === 0
                        ? "ring-1 ring-inset ring-[var(--heat-0-border)]"
                        : undefined,
                      isActive
                        ? "z-10 scale-[1.06] ring-2 ring-[var(--brand-primary)] ring-offset-1 ring-offset-[var(--bg-card)]"
                        : undefined,
                      isInteractive ? "cursor-pointer" : "cursor-default",
                    )}
                  >
                    {showInlineText ? (
                      <>
                        {cell.cellPrimaryText ? (
                          <span
                            className={cn(
                              "pointer-events-none truncate tabular-nums text-[12px] leading-[16px] font-semibold",
                              cell.level >= 3
                                ? "text-[var(--canvas)]"
                                : "text-[var(--text-primary)]",
                            )}
                          >
                            {cell.cellPrimaryText}
                          </span>
                        ) : null}
                        {cell.cellSecondaryText ? (
                          <span
                            className={cn(
                              "pointer-events-none shrink-0 tabular-nums text-[11px] leading-[14px]",
                              cell.level >= 3
                                ? "text-[var(--canvas)]"
                                : cell.level === 0
                                  ? "text-[var(--text-muted)]"
                                  : "text-[var(--text-secondary)]",
                            )}
                          >
                            {cell.cellSecondaryText}
                          </span>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {activeCell && popoverMeta ? (
        <div
          data-testid="heatmap-cell-popover"
          data-align={popoverMeta.align}
          data-placement={popoverMeta.placement}
          role="status"
          aria-live="polite"
          style={popoverStyle}
          className="pointer-events-none absolute z-30 max-w-[260px] rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-[12px] leading-[18px] text-[var(--text-primary)] shadow-[var(--shadow-popover)]"
        >
          <p className="m-0 font-semibold text-[var(--text-primary)]">
            {activeCell.tooltipTitle}
          </p>
          <p className="m-0 mt-0.5 tabular-nums text-[var(--text-secondary)]">
            {activeCell.tooltipMeta}
          </p>
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
        <span className="text-[12px] text-[var(--text-muted)]">
          悬停或聚焦色块查看明细，点击可下钻筛选
        </span>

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
