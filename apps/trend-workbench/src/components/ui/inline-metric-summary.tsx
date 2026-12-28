"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Info } from "lucide-react";
import {
  resolveMetricExplanationText,
  resolveMetricHint,
  resolveMetricTileDisplay,
  type MetricTileProps,
} from "@/lib/metric-display";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export type { MetricTileProps };

export type MetricTileComponentProps = MetricTileProps &
  Readonly<{
    loading?: boolean;
  }>;

/**
 * 三层极简指标卡（#129）：
 * 1. 顶部：业务指标名称 + 右侧「说明」触发器；
 * 2. 中部：大号等宽数字与单位；
 * 3. 底部：单行提示或入口链接。
 * 统计细节仅在用户点击或聚焦「说明」后展开，不展示图表或画布。
 */
export function MetricTile({
  className,
  loading = false,
  ...props
}: MetricTileComponentProps) {
  const [isOpen, setIsOpen] = useState(false);
  const popoverId = useId();
  const display = resolveMetricTileDisplay(props);
  const hintText = resolveMetricHint(props);
  const explanationText = resolveMetricExplanationText(props);
  const hasCustomExplanation =
    typeof props.explanation === "string" &&
    props.explanation.trim().length > 0;
  const supplementalExplanationText = hasCustomExplanation
    ? resolveMetricExplanationText({ ...props, explanation: undefined })
    : null;

  return (
    <div
      aria-busy={loading ? "true" : undefined}
      className={cn(
        "relative flex min-w-0 flex-1 flex-col gap-0.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] px-4 py-2.5",
        className,
      )}
      onBlur={(event) => {
        const nextTarget = event.relatedTarget;
        if (nextTarget === null) {
          setIsOpen(false);
          return;
        }
        if (
          nextTarget instanceof Node &&
          !event.currentTarget.contains(nextTarget)
        ) {
          setIsOpen(false);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setIsOpen(false);
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
          {props.label}
        </span>
        <button
          type="button"
          role="button"
          aria-expanded={isOpen}
          aria-controls={popoverId}
          className="inline-flex shrink-0 items-center gap-1 rounded-[4px] px-1 py-0.5 text-[12px] leading-[16px] text-[var(--text-muted)] hover:text-[var(--brand-primary)]"
          onClick={() => setIsOpen((previous) => !previous)}
          onFocus={() => setIsOpen(true)}
        >
          <Icon icon={Info} size={13} className="shrink-0" />
          <span>说明</span>
        </button>
      </div>

      <div className="flex min-w-0 items-baseline gap-1.5">
        {loading ? (
          <>
            <span
              aria-hidden="true"
              className="skeleton-metric h-[28px] w-20"
            />
            <span className="sr-only">指标读取中</span>
          </>
        ) : (
          <>
            <span className="kpi-value tabular-nums min-w-0 truncate text-[26px] leading-[30px] font-bold text-[var(--text-primary)]">
              {display.mainValue}
            </span>
            {display.unit ? (
              <span className="shrink-0 text-[12px] leading-[16px] text-[var(--text-muted)]">
                {display.unit}
              </span>
            ) : null}
          </>
        )}
      </div>

      {loading ? (
        <span
          aria-hidden="true"
          className="skeleton-metric mt-0.5 h-[14px] w-28"
        />
      ) : props.hintHref ? (
        <Link
          href={props.hintHref}
          className="block truncate text-[12px] leading-[16px] text-[var(--text-muted)] underline underline-offset-2 hover:text-[var(--brand-primary)]"
        >
          {hintText}
        </Link>
      ) : (
        <p className="m-0 truncate text-[12px] leading-[16px] text-[var(--text-muted)]">
          {hintText}
        </p>
      )}

      {isOpen ? (
        <div
          id={popoverId}
          role="tooltip"
          className="absolute right-0 top-full z-20 mt-1.5 w-56 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-2.5 text-[12px] leading-[18px] text-[var(--text-secondary)] shadow-[var(--shadow-panel)]"
        >
          <p className="m-0">{explanationText}</p>
          {supplementalExplanationText ? (
            <p className="mt-1.5 border-t border-[var(--border-hairline)] pt-1.5 text-[var(--text-muted)]">
              {supplementalExplanationText}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export type InlineMetricSummaryProps =
  | Readonly<{
      items: readonly MetricTileComponentProps[];
      loading?: boolean;
      className?: string;
      "aria-label"?: string;
    }>
  | Readonly<
      {
        items?: undefined;
        className?: string;
      } & MetricTileComponentProps
    >;

export function InlineMetricSummary(props: InlineMetricSummaryProps) {
  if ("items" in props && Array.isArray(props.items)) {
    const { items, className, loading = false } = props;
    const ariaLabel =
      "aria-label" in props && props["aria-label"]
        ? props["aria-label"]
        : "核心指标摘要";
    return (
      <section
        aria-label={ariaLabel}
        aria-busy={loading ? "true" : undefined}
        className={cn(
          "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4",
          className,
        )}
      >
        {items.map((item, index) => (
          <MetricTile
            key={`${item.label}-${index}`}
            {...item}
            loading={item.loading ?? loading}
          />
        ))}
      </section>
    );
  }

  const { className, ...tileProps } = props as MetricTileComponentProps & {
    className?: string;
  };
  return <MetricTile {...tileProps} className={className} />;
}
