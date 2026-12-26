"use client";

import { useEffect, useRef, useState } from "react";
import { formatVolumeDelta } from "@/lib/powertools-format";
import { cn } from "@/lib/utils";

export { formatVolumeDelta };

export type VolumeDeltaPulseProps = Readonly<{
  itemId: string;
  delta: number | null | undefined;
  pulseKey?: string | number;
  className?: string;
}>;

/**
 * 实时刷新体量变化微徽标（如 +69.9K / -1.2K）：
 * 仅在有真实增量时渲染，刷新后触发 900ms 实色高亮脉冲（自动遵守 prefers-reduced-motion）。
 */
export function VolumeDeltaPulse({
  itemId,
  delta,
  pulseKey,
  className,
}: VolumeDeltaPulseProps) {
  const token =
    delta === null || delta === undefined || !Number.isFinite(delta)
      ? null
      : `${itemId}:${delta}:${pulseKey ?? ""}`;
  const prevTokenRef = useRef<string | null>(null);
  const [pulsing, setPulsing] = useState(false);

  useEffect(() => {
    if (!token) return;
    if (prevTokenRef.current === token) return;
    prevTokenRef.current = token;
    setPulsing(true);
    const timer = window.setTimeout(() => setPulsing(false), 920);
    return () => window.clearTimeout(timer);
  }, [token]);

  if (
    delta === null ||
    delta === undefined ||
    !Number.isFinite(delta) ||
    delta === 0
  ) {
    return null;
  }

  const label = formatVolumeDelta(delta);
  const positive = delta > 0;

  return (
    <span
      data-testid={`volume-delta-${itemId}`}
      aria-label={`体量变化 ${label}`}
      className={cn(
        "inline-flex shrink-0 items-center rounded-[4px] px-1.5 py-0.5 text-[11px] leading-[14px] font-semibold tabular-nums",
        positive
          ? "text-[var(--success-fg)]"
          : "text-[var(--danger-fg)]",
        pulsing ? "pt-volume-pulse-active" : undefined,
        className,
      )}
    >
      {label}
    </span>
  );
}
