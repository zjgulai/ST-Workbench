"use client";

import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { useHoverIntentGroup } from "@/lib/interaction/useHoverIntentGroup";
import { cn } from "@/lib/utils";

export type HealthTimelineSlot = Readonly<{
  id: string;
  label: string;
  status: "idle" | "healthy" | "warning" | "error";
  detail: string;
}>;

export type HealthTimelineRow = Readonly<{
  id: string;
  label: string;
  sublabel?: string;
  successRatePct: number | null;
  totalCalls?: number;
  slots: readonly HealthTimelineSlot[];
}>;

export type HealthBlockTimelineProps = Readonly<{
  rows: readonly HealthTimelineRow[];
  ariaLabel: string;
  className?: string;
}>;

const SLOT_COLOR_VARS: Readonly<Record<HealthTimelineSlot["status"], string>> = {
  idle: "var(--status-idle)",
  healthy: "var(--status-healthy)",
  warning: "var(--status-warning)",
  error: "var(--status-error)",
};

const SLOT_STATUS_LABELS: Readonly<
  Record<HealthTimelineSlot["status"], string>
> = {
  idle: "无请求",
  healthy: "正常",
  warning: "波动",
  error: "异常",
};

function extractSlotId(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const el = target.closest("[data-slot-id]");
  return el?.getAttribute("data-slot-id") ?? null;
}

/**
 * 采集通道 28 格分时健康时间线：无边框底色行、纯 CSS 状态块、roving focus 与右对齐等宽成功率。
 */
export function HealthBlockTimeline({
  rows,
  ariaLabel,
  className,
}: HealthBlockTimelineProps) {
  const hover = useHoverIntentGroup();
  const rowsRef = useRef<HTMLDivElement | null>(null);
  const [focusedSlotId, setFocusedSlotId] = useState<string | null>(null);

  const orderedSlotIds = useMemo(
    () => rows.flatMap((row) => row.slots.map((slot) => slot.id)),
    [rows],
  );

  const slotIdSet = useMemo(() => new Set(orderedSlotIds), [orderedSlotIds]);

  const rovingSlotId = useMemo(() => {
    if (focusedSlotId && slotIdSet.has(focusedSlotId)) {
      return focusedSlotId;
    }
    return orderedSlotIds[0] ?? null;
  }, [focusedSlotId, orderedSlotIds, slotIdSet]);

  const activeInfo = useMemo(() => {
    if (!hover.activeId) return null;
    for (const row of rows) {
      const slot = row.slots.find((entry) => entry.id === hover.activeId);
      if (slot) return { row, slot };
    }
    return null;
  }, [hover.activeId, rows]);

  const handleRowsFocus = useCallback((event: FocusEvent<HTMLDivElement>) => {
    const slotId = extractSlotId(event.target);
    if (slotId) {
      setFocusedSlotId(slotId);
    }
  }, []);

  const handleRowsKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Escape") {
        event.preventDefault();
        hover.closeImmediately();
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
        return;
      }
      const currentId = extractSlotId(event.target);
      if (!currentId) return;
      const idx = orderedSlotIds.indexOf(currentId);
      if (idx < 0) return;
      const nextIdx =
        event.key === "ArrowRight"
          ? Math.min(orderedSlotIds.length - 1, idx + 1)
          : Math.max(0, idx - 1);
      if (nextIdx === idx) return;
      const nextId = orderedSlotIds[nextIdx];
      if (!nextId) return;
      event.preventDefault();
      setFocusedSlotId(nextId);
      hover.dispatch({ type: "focus", id: nextId });
      const container = rowsRef.current;
      if (container) {
        const target = [...container.querySelectorAll("[data-slot-id]")].find(
          (node) => node.getAttribute("data-slot-id") === nextId,
        );
        if (target instanceof HTMLElement) {
          target.focus();
        }
      }
    },
    [hover, orderedSlotIds],
  );

  if (rows.length === 0) {
    return (
      <div
        role="region"
        aria-label={ariaLabel}
        className={cn(
          "rounded-[10px] bg-[var(--bg-subtle)] px-4 py-6 text-center text-[13px] text-[var(--text-muted)]",
          className,
        )}
      >
        暂无通道健康时间线记录
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label={ariaLabel}
      className={cn("flex min-w-0 flex-col gap-2", className)}
    >
      <div
        ref={rowsRef}
        onFocus={handleRowsFocus}
        onKeyDown={handleRowsKeyDown}
        className="flex flex-col gap-2 overflow-x-auto"
      >
        {rows.map((row) => {
          const rateText =
            row.successRatePct === null
              ? "暂无"
              : `${row.successRatePct.toFixed(1)}%`;

          return (
            <div
              key={row.id}
              className="grid min-w-[680px] grid-cols-[180px_minmax(0,1fr)_88px] items-center gap-3 rounded-[10px] bg-[var(--bg-subtle)] px-3 py-2.5"
            >
              <div className="min-w-0">
                <p className="truncate text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                  {row.label}
                </p>
                {row.sublabel ? (
                  <p className="truncate text-[11px] leading-[16px] text-[var(--text-muted)]">
                    {row.sublabel}
                  </p>
                ) : null}
              </div>

              <div
                role="list"
                aria-label={`${row.label} 时段健康度`}
                className="flex items-center gap-[3px]"
              >
                {row.slots.map((slot) => {
                  const isActive = hover.activeId === slot.id;
                  const intentProps = hover.getItemProps(slot.id);
                  return (
                    <div
                      key={slot.id}
                      role="listitem"
                      tabIndex={slot.id === rovingSlotId ? 0 : -1}
                      data-slot-id={slot.id}
                      aria-label={`${row.label} ${slot.label} ${SLOT_STATUS_LABELS[slot.status]} ${slot.detail}`}
                      className={cn(
                        "h-[var(--density-slot-height)] min-w-0 flex-1 cursor-pointer rounded-[4px] border-0 p-0 transition-transform duration-[120ms] focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-subtle)]",
                        isActive
                          ? "scale-y-[1.16] ring-2 ring-[var(--brand-primary)] ring-offset-1 ring-offset-[var(--bg-subtle)]"
                          : undefined,
                      )}
                      style={{ backgroundColor: SLOT_COLOR_VARS[slot.status] }}
                      {...intentProps}
                    />
                  );
                })}
              </div>

              <div className="num-stacked-cell">
                <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                  {rateText}
                </span>
                {row.totalCalls !== undefined ? (
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {row.totalCalls} 次
                  </span>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
        <div className="min-h-[24px] flex-1">
          {activeInfo ? (
            <div
              role="status"
              aria-live="polite"
              className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-[8px] bg-[var(--tooltip-bg)] px-2.5 py-1 text-[12px] leading-[18px] text-[var(--tooltip-fg)] shadow-[var(--shadow-tooltip)]"
            >
              <span className="font-semibold">{activeInfo.row.label}</span>
              <span className="tabular-nums text-[var(--tooltip-muted)]">
                {activeInfo.slot.label}
              </span>
              <span>{SLOT_STATUS_LABELS[activeInfo.slot.status]}</span>
              <span className="tabular-nums text-[var(--tooltip-muted)]">
                {activeInfo.slot.detail}
              </span>
            </div>
          ) : (
            <span>悬停或聚焦时段块查看调用结果与延迟明细</span>
          )}
        </div>

        <div className="inline-flex shrink-0 items-center gap-3">
          {(["healthy", "warning", "error", "idle"] as const).map((status) => (
            <span key={status} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="status-dot"
                style={{ backgroundColor: SLOT_COLOR_VARS[status] }}
              />
              <span>{SLOT_STATUS_LABELS[status]}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
