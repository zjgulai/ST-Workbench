import { cn } from "@/lib/utils";

export type SparklinePrimitiveProps = Readonly<{
  values: readonly number[];
  width?: number;
  height?: number;
  strokeVar?: string;
  fillVar?: string;
  ariaLabel: string;
  className?: string;
}>;

/**
 * 纯几何内联 SVG 迷你折线原语：100% 实色 CSS 变量，零渐变、零 Canvas、零外部图表库。
 */
export function SparklinePrimitive({
  values,
  width = 112,
  height = 28,
  strokeVar = "var(--brand-primary)",
  fillVar = "var(--bg-icon-soft)",
  ariaLabel,
  className,
}: SparklinePrimitiveProps) {
  const safeValues = values.filter(
    (entry) => typeof entry === "number" && Number.isFinite(entry),
  );
  const padX = 2;
  const padY = 3;
  const innerW = Math.max(width - padX * 2, 1);
  const innerH = Math.max(height - padY * 2, 1);

  if (safeValues.length === 0) {
    return (
      <svg
        role="img"
        aria-label={ariaLabel}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className={cn("block shrink-0", className)}
      >
        <line
          x1={padX}
          y1={height / 2}
          x2={width - padX}
          y2={height / 2}
          stroke="var(--border-hairline)"
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      </svg>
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

  const linePath = points
    .map((pt, idx) =>
      `${idx === 0 ? "M" : "L"}${pt.x.toFixed(2)},${pt.y.toFixed(2)}`,
    )
    .join(" ");

  const firstPt = points[0];
  const lastPt = points[points.length - 1];
  const baselineY = (height - padY).toFixed(2);
  const areaPath =
    firstPt && lastPt && points.length > 1
      ? `${linePath} L${lastPt.x.toFixed(2)},${baselineY} L${firstPt.x.toFixed(2)},${baselineY} Z`
      : null;

  return (
    <svg
      role="img"
      aria-label={ariaLabel}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={cn("block shrink-0", className)}
    >
      {areaPath ? <path d={areaPath} fill={fillVar} /> : null}
      {points.length > 1 ? (
        <path
          d={linePath}
          fill="none"
          stroke={strokeVar}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
      {lastPt ? (
        <circle cx={lastPt.x} cy={lastPt.y} r={2.25} fill={strokeVar} />
      ) : null}
    </svg>
  );
}
