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
  footer?: ReactNode;
  className?: string;
}>;

/**
 * Powertools Craft v4.0 核心 KPI 卡片：
 * 单层 1px 外框、16px 圆角、32px 光学基线数字、6px 纯 CSS 圆点构成明细与可选迷你折线。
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

  return (
    <section
      className={cn(
        "powertools-card relative flex min-w-0 flex-col justify-between gap-3 p-[var(--density-card-pad)]",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
              {label}
            </span>
            {infoText ? (
              <div ref={containerRef} className="relative inline-flex">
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

          <div className="metric-unit-baseline mt-2 text-[var(--text-primary)]">
            <span className="num-hero">{value}</span>
            {unit ? (
              <span className="text-[13px] leading-[18px] font-medium text-[var(--text-muted)]">
                {unit}
              </span>
            ) : null}
          </div>

          {subtitle ? (
            <p className="mt-1 truncate text-[12px] leading-[18px] text-[var(--text-muted)]">
              {subtitle}
            </p>
          ) : null}
        </div>

        <span
          aria-hidden="true"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[var(--bg-icon-soft)] text-[var(--brand-primary)]"
        >
          <Icon icon={icon} size={18} />
        </span>
      </div>

      {(breakdown && breakdown.length > 0) ||
      (sparkline && sparkline.length > 0) ? (
        <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
          {breakdown && breakdown.length > 0 ? (
            <ul className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[12px] leading-[18px]">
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
          ) : (
            <span />
          )}

          {sparkline && sparkline.length > 0 ? (
            <SparklinePrimitive
              values={sparkline}
              strokeVar={sparklineColorVar}
              ariaLabel={sparklineAriaLabel ?? `${label}趋势`}
            />
          ) : null}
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
