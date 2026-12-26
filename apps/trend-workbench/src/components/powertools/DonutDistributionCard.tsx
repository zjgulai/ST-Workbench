import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Icon } from "@/components/ui/icon";
import {
  formatDonutCurrency,
  getDonutCenterFontSizeClass,
} from "@/lib/powertools-format";
import { cn } from "@/lib/utils";

export { formatDonutCurrency, getDonutCenterFontSizeClass };

export type DonutSegment = Readonly<{
  id: string;
  label: string;
  value: number;
  displayValue: string;
  pct: number;
  colorVar: string;
  meta?: string;
  miniBlocks?: readonly (0 | 1 | 2 | 3 | 4)[];
  href?: string;
  hrefLabel?: string;
}>;

export type DonutDistributionCardProps = Readonly<{
  title: string;
  subtitle?: string;
  centerValue: string | number;
  centerLabel: string;
  segments: readonly DonutSegment[];
  size?: number;
  layout?: "split" | "compact";
  emptyLabel?: string;
  ariaLabel: string;
  className?: string;
}>;

const MINI_BLOCK_VARS: Readonly<Record<0 | 1 | 2 | 3 | 4, string>> = {
  0: "var(--heat-0)",
  1: "var(--heat-1)",
  2: "var(--heat-2)",
  3: "var(--heat-3)",
  4: "var(--heat-4)",
};

/**
 * 纯几何 SVG 环形分布卡（实色描边、分段 2px 间隙、零渐变、零 Canvas）。
 * 右侧采用无边框 --bg-subtle 表面行，支持 15 格离散进度条与 Lucide ArrowUpRight 跳转。
 */
export function DonutDistributionCard({
  title,
  subtitle,
  centerValue,
  centerLabel,
  segments,
  size = 160,
  layout = "split",
  emptyLabel = "暂无分布数据",
  ariaLabel,
  className,
}: DonutDistributionCardProps) {
  const strokeWidth = layout === "compact" ? 16 : 20;
  const radius = Math.max((size - strokeWidth) / 2, 16);
  const circumference = 2 * Math.PI * radius;
  const center = size / 2;

  const activeSegments = segments.filter((seg) => seg.value > 0);
  const totalValue = activeSegments.reduce((sum, seg) => sum + seg.value, 0);
  const gapPx = activeSegments.length > 1 ? 2 : 0;

  let cumulativeOffset = 0;
  const arcs = activeSegments.map((seg) => {
    const rawLen = totalValue > 0 ? (seg.value / totalValue) * circumference : 0;
    const drawLen = Math.max(rawLen - gapPx, 1);
    const dashOffset = -cumulativeOffset;
    cumulativeOffset += rawLen;
    return { seg, drawLen, dashOffset };
  });

  const isSplit = layout === "split";

  return (
    <section
      className={cn(
        "powertools-card flex min-w-0 flex-col gap-4 p-[var(--density-card-pad)]",
        className,
      )}
    >
      <div className="min-w-0">
        <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
          {title}
        </h2>
        {subtitle ? (
          <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
            {subtitle}
          </p>
        ) : null}
      </div>

      <div
        className={cn(
          "flex min-w-0 gap-5",
          isSplit
            ? "flex-col items-center md:flex-row md:items-center"
            : "flex-col items-center sm:flex-row sm:items-center",
        )}
      >
        <div
          className="relative shrink-0"
          style={{ width: `${size}px`, height: `${size}px` }}
        >
          <svg
            role="img"
            aria-label={ariaLabel}
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            className="-rotate-90 block"
          >
            <circle
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke="var(--heat-0)"
              strokeWidth={strokeWidth}
            />
            {arcs.map(({ seg, drawLen, dashOffset }) => (
              <circle
                key={seg.id}
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                stroke={seg.colorVar}
                strokeWidth={strokeWidth}
                strokeDasharray={`${drawLen.toFixed(2)} ${circumference.toFixed(2)}`}
                strokeDashoffset={dashOffset.toFixed(2)}
                strokeLinecap="butt"
              />
            ))}
          </svg>

          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
            <span
              className={cn(
                "tabular-nums max-w-full truncate font-bold tracking-[-0.02em] text-[var(--text-primary)]",
                getDonutCenterFontSizeClass(centerValue),
              )}
            >
              {centerValue}
            </span>
            <span className="mt-0.5 max-w-[92px] truncate text-[11px] leading-[16px] text-[var(--text-muted)]">
              {centerLabel}
            </span>
          </div>
        </div>

        <div className="flex w-full min-w-0 flex-1 flex-col gap-2">
          {segments.length === 0 ? (
            <div className="rounded-[10px] bg-[var(--bg-subtle)] px-3 py-4 text-center text-[13px] text-[var(--text-muted)]">
              {emptyLabel}
            </div>
          ) : (
            segments.map((seg) => (
              <div
                key={seg.id}
                className="flex min-w-0 flex-col gap-1.5 rounded-[10px] bg-[var(--bg-subtle)] px-3 py-2"
              >
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="status-dot"
                      style={{ backgroundColor: seg.colorVar }}
                    />
                    <span className="truncate text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                      {seg.label}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-baseline gap-2 tabular-nums">
                    <span className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                      {seg.displayValue}
                    </span>
                    <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      {seg.pct.toFixed(1)}%
                    </span>
                  </div>
                </div>

                {seg.meta ||
                (seg.miniBlocks && seg.miniBlocks.length > 0) ||
                seg.href ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      {seg.meta ? (
                        <span className="truncate text-[11px] leading-[16px] text-[var(--text-muted)]">
                          {seg.meta}
                        </span>
                      ) : null}
                      {seg.miniBlocks && seg.miniBlocks.length > 0 ? (
                        <span
                          aria-hidden="true"
                          className="inline-flex items-center gap-[2px]"
                        >
                          {seg.miniBlocks.map((level, idx) => (
                            <span
                              key={idx}
                              className="inline-block h-[8px] w-[6px] rounded-[2px]"
                              style={{ backgroundColor: MINI_BLOCK_VARS[level] }}
                            />
                          ))}
                        </span>
                      ) : null}
                    </div>

                    {seg.href ? (
                      <Link
                        href={seg.href}
                        className="inline-flex shrink-0 items-center gap-0.5 text-[12px] leading-[16px] font-medium text-[var(--brand-primary)] transition-colors duration-[120ms] hover:text-[var(--brand-hover)]"
                      >
                        <span>{seg.hrefLabel ?? "查看明细"}</span>
                        <Icon icon={ArrowUpRight} size={13} />
                      </Link>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
