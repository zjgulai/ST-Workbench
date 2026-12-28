"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Info, type LucideIcon } from "lucide-react";
import { Icon } from "@/components/ui/icon";
import { SparklinePrimitive } from "@/components/powertools/SparklinePrimitive";
import { cn } from "@/lib/utils";

export type HeroKpiBreakdownItem = Readonly<{
  label: string;
  value: string | number;
  dotColorVar: string;
}>;

export type HeroKpiCardProps = Readonly<{
  label: string;
  value: string | number;
  unit?: string;
  subtitle?: string;
  icon: LucideIcon;
  breakdown?: readonly HeroKpiBreakdownItem[];
  sparkline?: readonly number[];
  sparklineColorVar?: string;
  sparklineAriaLabel?: string;
  infoText?: string;
  loading?: boolean;
  auxiliaryContent?: ReactNode;
  footer?: ReactNode;
  className?: string;
}>;

/**
 * Powertools Craft v4.0 核心 KPI 卡片：
 * 严格三段式垂直锁定：
 * 1. 顶部：指标标题与口径说明 + 32x32 图标块；
 * 2. 中部：32px 光学基线数值 + min-h-[40px] 固定高度明细/副标题区；
 * 3. 底部：可选全宽 36px 迷你曲线或零波动基线占位。
 */
export function HeroKpiCard({
  label,
  value,
  unit,
  subtitle,
  icon,
  breakdown,
  sparkline,
  sparklineColorVar = "var(--brand-primary)",
  sparklineAriaLabel,
  infoText,
  loading = false,
  auxiliaryContent,
  footer,
  className,
}: HeroKpiCardProps) {
  const [infoOpen, setInfoOpen] = useState(false);
  const popoverId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!infoOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setInfoOpen(false);
    };
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setInfoOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [infoOpen]);

  const hasSparklineBand = sparkline !== undefined;

  return (
    <section
      aria-busy={loading ? "true" : undefined}
      className={cn(
        "powertools-card relative flex min-w-0 flex-col justify-between gap-3 p-[var(--density-card-pad)]",
        className,
      )}
    >
      {/* Band 1: Top title + info trigger & 32x32 icon block */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 pt-1">
          <span className="truncate text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
            {label}
          </span>
          {infoText ? (
            <div ref={containerRef} className="relative inline-flex shrink-0">
              <button
                type="button"
                aria-label={`${label}说明`}
                aria-expanded={infoOpen}
                aria-controls={popoverId}
                onClick={() => setInfoOpen((prev) => !prev)}
                className="inline-flex h-5 w-5 items-center justify-center rounded-[9999px] text-[var(--text-muted)] transition-colors duration-[120ms] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <Icon icon={Info} size={13} />
              </button>
              {infoOpen ? (
                <div
                  id={popoverId}
                  role="dialog"
                  aria-label={`${label}口径说明`}
                  className="absolute top-6 left-0 z-30 w-64 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-[12px] leading-[18px] text-[var(--text-secondary)] shadow-[var(--shadow-popover)]"
                >
                  {infoText}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <span
          aria-hidden="true"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--bg-icon-soft)] text-[var(--brand-primary)]"
        >
          <Icon icon={icon} size={16} />
        </span>
      </div>

      {/* Band 2: 32px optical hero value + fixed min-h-[40px] breakdown/subtitle zone */}
      <div className="flex min-w-0 flex-col gap-2">
        {!loading && auxiliaryContent ? (
          <div className="flex min-h-[36px] items-center">
            {auxiliaryContent}
          </div>
        ) : (
          <div className="metric-unit-baseline min-h-[36px] text-[var(--text-primary)]">
            {loading ? (
              <>
                <span
                  aria-hidden="true"
                  className="skeleton-metric h-[32px] w-24"
                />
                <span className="sr-only">指标读取中</span>
              </>
            ) : (
              <>
                <span className="num-hero tabular-nums">{value}</span>
                {unit ? (
                  <span className="text-[13px] leading-[18px] font-medium text-[var(--text-muted)]">
                    {unit}
                  </span>
                ) : null}
              </>
            )}
          </div>
        )}

        <div className="flex min-h-[40px] flex-col justify-start gap-1">
          {loading ? (
            <>
              <span
                aria-hidden="true"
                className="skeleton-metric h-[14px] w-36"
              />
              <span
                aria-hidden="true"
                className="skeleton-metric h-[14px] w-48"
              />
            </>
          ) : (
            <>
              {subtitle ? (
                <p className="m-0 truncate text-[12px] leading-[18px] text-[var(--text-muted)]">
                  {subtitle}
                </p>
              ) : null}
              {breakdown && breakdown.length > 0 ? (
                <ul className="m-0 flex list-none flex-wrap items-center gap-x-3.5 gap-y-1 p-0 text-[12px] leading-[18px]">
                  {breakdown.map((item) => (
                    <li
                      key={item.label}
                      className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]"
                    >
                      <span
                        aria-hidden="true"
                        className="status-dot"
                        style={{ backgroundColor: item.dotColorVar }}
                      />
                      <span>{item.label}</span>
                      <span className="tabular-nums font-semibold text-[var(--text-primary)]">
                        {item.value}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </div>
      </div>

      {/* Band 3: Full-width 36px smooth sparkline or zero-variance baseline */}
      {hasSparklineBand ? (
        <div className="h-[36px] w-full shrink-0">
          {loading ? (
            <span
              aria-hidden="true"
              className="skeleton-metric h-[36px] w-full"
            />
          ) : (
            <SparklinePrimitive
              values={sparkline}
              strokeVar={sparklineColorVar}
              ariaLabel={sparklineAriaLabel ?? `${label}趋势`}
            />
          )}
        </div>
      ) : null}

      {footer ? (
        <div className="border-t border-[var(--border-subtle)] pt-2.5">
          {footer}
        </div>
      ) : null}
    </section>
  );
}
