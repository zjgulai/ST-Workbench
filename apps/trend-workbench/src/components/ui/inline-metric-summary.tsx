import type { MetricTileProps } from "@/lib/metric-display";
import { resolveMetricTileDisplay } from "@/lib/metric-display";
import { StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils";

export type { MetricTileProps };

/**
 * 7 要素指标瓷砖（#129）。
 * 严禁渲染任何矢量或画布格式的统计图表与迷你图，仅用结构化文本与语义徽标表达。
 */
export function MetricTile({ className, ...props }: MetricTileProps) {
  const display = resolveMetricTileDisplay(props);

  return (
    <div
      className={cn(
        "flex min-w-[220px] flex-1 flex-col gap-2 bg-[var(--canvas)] px-4 py-3",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
          {props.label}
        </span>
        <StatusBadge variant={display.statusVariant}>
          {display.statusLabel}
        </StatusBadge>
      </div>

      <div className="flex flex-wrap items-baseline gap-1.5">
        <span className="kpi-value text-[24px] leading-[32px] font-semibold text-[var(--text-primary)]">
          {display.mainValue}
        </span>
        {display.unit ? (
          <span className="text-[13px] leading-[18px] text-[var(--text-muted)]">
            {display.unit}
          </span>
        ) : null}
      </div>

      <dl className="grid gap-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
        <div className="flex flex-wrap gap-x-1.5">
          <dt>样本门槛</dt>
          <dd className="tabular-nums text-[var(--text-secondary)]">
            {display.sampleText}
          </dd>
        </div>
        <div className="flex flex-wrap gap-x-1.5">
          <dt>采样层</dt>
          <dd className="text-[var(--text-secondary)]">
            {display.samplingLayerLabel}
          </dd>
          <span aria-hidden="true">·</span>
          <dt>观测窗口</dt>
          <dd className="text-[var(--text-secondary)]">{display.windowText}</dd>
        </div>
        <div className="flex flex-wrap gap-x-1.5">
          <dt>目标口径</dt>
          <dd className="text-[var(--text-secondary)]">{display.targetText}</dd>
        </div>
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <dt>新鲜度</dt>
          <dd className="text-[var(--text-secondary)]">
            {display.observedAtText}
          </dd>
          {display.staleLabel ? (
            <StatusBadge variant="warning">{display.staleLabel}</StatusBadge>
          ) : null}
        </div>
        {display.basisText ? (
          <div className="flex flex-wrap gap-x-1.5">
            <dt>口径说明</dt>
            <dd className="text-[var(--text-secondary)]">{display.basisText}</dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}

export type InlineMetricSummaryProps =
  | Readonly<{
      items: readonly MetricTileProps[];
      className?: string;
      "aria-label"?: string;
    }>
  | Readonly<
      {
        items?: undefined;
        className?: string;
      } & MetricTileProps
    >;

export function InlineMetricSummary(props: InlineMetricSummaryProps) {
  if ("items" in props && Array.isArray(props.items)) {
    const { items, className } = props;
    const ariaLabel =
      "aria-label" in props && props["aria-label"]
        ? props["aria-label"]
        : "核心指标摘要";
    return (
      <section
        aria-label={ariaLabel}
        className={cn(
          "flex flex-wrap gap-px overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--border-hairline)]",
          className,
        )}
      >
        {items.map((item, index) => (
          <MetricTile
            key={`${item.label}-${index}`}
            {...item}
            className={cn("border-0", item.className)}
          />
        ))}
      </section>
    );
  }

  const { className, ...tileProps } = props as MetricTileProps & {
    className?: string;
  };
  return <MetricTile {...tileProps} className={className} />;
}
