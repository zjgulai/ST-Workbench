import { cn } from "@/lib/utils";

export type SparklinePrimitiveProps = Readonly<{
  values: readonly number[];
  width?: number;
  height?: number;
  strokeVar?: string;
  ariaLabel: string;
  className?: string;
}>;

/**
 * 纯几何内联 SVG 迷你平滑曲线原语：
 * 全宽响应式、100% 实色 CSS 变量、单条三次贝塞尔曲线、零填充、零渐变、零 Canvas。
 */
export function SparklinePrimitive({
  values,
  width = 280,
  height = 36,
  strokeVar = "var(--brand-primary)",
  ariaLabel,
  className,
}: SparklinePrimitiveProps) {
  const safeValues = values.filter(
    (entry) => typeof entry === "number" && Number.isFinite(entry),
  );
  const padX = 2;
  const padY = 4;
  const innerW = Math.max(width - padX * 2, 1);
  const innerH = Math.max(height - padY * 2, 1);

  if (safeValues.length === 0 || safeValues.every((value) => value === 0)) {
    return (
      <div
        data-testid="sparkline-zero-state"
        style={{ height: `${height}px` }}
        className={cn("relative flex w-full items-center justify-center", className)}
      >
        <svg
          role="img"
          aria-label={ariaLabel}
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          className="absolute inset-0 block h-full w-full"
        >
          <line
            x1={padX}
            y1={height / 2}
            x2={width - padX}
            y2={height / 2}
            stroke="var(--border-hairline)"
            strokeWidth={1.25}
            strokeDasharray="4 4"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span className="relative z-10 rounded-[4px] bg-[var(--bg-card)] px-2 text-[11px] leading-[16px] text-[var(--text-muted)]">
          当前周期暂无波动
        </span>
      </div>
    );
  }

  const minVal = Math.min(...safeValues);
  const maxVal = Math.max(...safeValues);
  const span = maxVal - minVal;

  const points = safeValues.map((value, index) => {
    const ratioX =
      safeValues.length === 1 ? 0.5 : index / (safeValues.length - 1);
    const ratioY = span === 0 ? 0.5 : (value - minVal) / span;
    const x = padX + ratioX * innerW;
    const y = padY + (1 - ratioY) * innerH;
    return { x, y };
  });

  // 水平切线三次贝塞尔曲线：段内严格单调不过冲，视觉顺滑且不越界。
  const smoothPath = points.reduce((pathAcc, pt, idx) => {
    if (idx === 0) return `M${pt.x.toFixed(2)},${pt.y.toFixed(2)}`;
    const prev = points[idx - 1];
    if (!prev) return pathAcc;
    const midX = (prev.x + pt.x) / 2;
    return `${pathAcc} C${midX.toFixed(2)},${prev.y.toFixed(2)} ${midX.toFixed(2)},${pt.y.toFixed(2)} ${pt.x.toFixed(2)},${pt.y.toFixed(2)}`;
  }, "");

  const onlyPt = points.length === 1 ? points[0] : null;

  return (
    <svg
      role="img"
      data-testid="hero-kpi-sparkline"
      aria-label={ariaLabel}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      style={{ height: `${height}px` }}
      className={cn("block w-full", className)}
    >
      {onlyPt ? (
        <line
          x1={padX}
          y1={onlyPt.y}
          x2={width - padX}
          y2={onlyPt.y}
          stroke={strokeVar}
          strokeWidth={1.75}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      ) : (
        <path
          d={smoothPath}
          fill="none"
          stroke={strokeVar}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}
