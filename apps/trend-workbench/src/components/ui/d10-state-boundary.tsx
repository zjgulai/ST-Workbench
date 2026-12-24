"use client";

import type { ReactNode } from "react";
import {
  CircleAlert,
  Clock,
  Gauge,
  Inbox,
  KeyRound,
  Loader2,
  PlugZap,
  RefreshCw,
  ShieldX,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import {
  D10_STATE_META,
  D10_STATES,
  type D10IconName,
  type D10State,
  type D10Tone,
} from "@/lib/d10";
import { formatMetricNumber } from "@/lib/metric-display";
import { StatusBadge, type StatusBadgeVariant } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export { D10_STATES, D10_STATE_META };
export type { D10State };

const D10_ICONS: Record<D10IconName, LucideIcon> = {
  loader: Loader2,
  inbox: Inbox,
  "circle-alert": CircleAlert,
  "plug-zap": PlugZap,
  "key-round": KeyRound,
  "triangle-alert": TriangleAlert,
  "refresh-cw": RefreshCw,
  clock: Clock,
  "shield-x": ShieldX,
  gauge: Gauge,
};

const TONE_CONTAINER: Record<D10Tone, string> = {
  danger: "border-[var(--danger-border)] bg-[var(--danger-bg)]",
  warning: "border-[var(--warning-border)] bg-[var(--warning-bg)]",
  info: "border-[var(--info-border)] bg-[var(--info-bg)]",
  neutral: "border-[var(--border-hairline)] bg-[var(--surface-secondary)]",
};

const TONE_ICON: Record<D10Tone, string> = {
  danger: "text-[var(--danger-fg)]",
  warning: "text-[var(--warning-fg)]",
  info: "text-[var(--info-fg)]",
  neutral: "text-[var(--text-secondary)]",
};

const TONE_BADGE: Record<D10Tone, StatusBadgeVariant> = {
  danger: "danger",
  warning: "warning",
  info: "info",
  neutral: "neutral",
};

export type D10StateBoundaryProps = Readonly<{
  state: D10State;
  title?: string;
  description?: string;
  sampleN?: number | string | null;
  minN?: number | string | null;
  reason?: string | null;
  observedAt?: string | null;
  details?: string | null;
  onRetry?: () => void;
  actionLabel?: string;
  onAction?: () => void;
  extra?: ReactNode;
  className?: string;
}>;

/**
 * D10 十种界面状态统一容器。
 * 所有状态均使用 1.75px 线性 SVG 图标配明确中文文案。
 */
export function D10StateBoundary({
  state,
  title,
  description,
  sampleN,
  minN,
  reason,
  observedAt,
  details,
  onRetry,
  actionLabel,
  onAction,
  extra,
  className,
}: D10StateBoundaryProps) {
  const meta = D10_STATE_META[state];
  const IconComponent = D10_ICONS[meta.iconName];

  const resolvedTitle = title ?? meta.title;
  let resolvedDescription = description ?? meta.description;
  if (state === "error" && !resolvedDescription.includes("这不代表没有数据")) {
    resolvedDescription = resolvedDescription.trim().length > 0
      ? `${resolvedDescription} 这不代表没有数据。`
      : meta.description;
  }

  const sampleFormatted = formatMetricNumber(sampleN);
  const minNFormatted = formatMetricNumber(minN);
  const isSpinning =
    state === "loading" || state === "computing";

  return (
    <section
      role={state === "error" || state === "forbidden" ? "alert" : undefined}
      aria-busy={state === "loading" ? true : undefined}
      aria-live={
        state === "loading" || state === "computing" ? "polite" : undefined
      }
      className={cn(
        "rounded-[8px] border p-4",
        TONE_CONTAINER[meta.tone],
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            className={cn(
              "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-current/20 bg-[var(--canvas)]",
              TONE_ICON[meta.tone],
            )}
          >
            <Icon
              icon={IconComponent}
              size={18}
              className={isSpinning ? "animate-spin" : undefined}
            />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge variant={TONE_BADGE[meta.tone]}>
                {meta.codeLabel}
              </StatusBadge>
              <p className="text-[14px] leading-[22px] font-semibold text-[var(--text-primary)]">
                {resolvedTitle}
              </p>
            </div>
            <p className="mt-1.5 text-[13px] leading-[18px] text-[var(--text-secondary)]">
              {resolvedDescription}
            </p>

            {state === "insufficient_sample" ||
            sampleFormatted !== null ||
            minNFormatted !== null ? (
              <p className="mt-2 text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
                当前样本 {sampleFormatted ?? "未测"} 条
                {minNFormatted !== null ? ` · 统计门槛：${minNFormatted} 条` : ""}
                {reason ? ` · 原因：${reason}` : ""}
              </p>
            ) : null}

            {state === "stale" || observedAt ? (
              <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                最后观测时间：{observedAt ?? "未测"}
              </p>
            ) : null}

            {reason && state !== "insufficient_sample" ? (
              <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                原因：{reason}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {state === "error" ? (
            <Button
              type="button"
              variant="secondary"
              onClick={
                onRetry ??
                (() => {
                  if (typeof window !== "undefined") window.location.reload();
                })
              }
            >
              <Icon icon={RefreshCw} size={14} />
              重试读取
            </Button>
          ) : null}

          {onAction && actionLabel && state !== "error" ? (
            <Button type="button" variant="secondary" onClick={onAction}>
              {actionLabel}
            </Button>
          ) : null}

          {extra}
        </div>
      </div>

      {details ? (
        <details className="mt-3 border-t border-current/10 pt-2 text-[12px] leading-[18px]">
          <summary className="cursor-pointer font-medium text-[var(--text-secondary)]">
            技术诊断
          </summary>
          <pre className="mt-2 overflow-x-auto rounded-[4px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-2 font-mono text-[12px] text-[var(--text-muted)]">
            {details}
          </pre>
        </details>
      ) : null}
    </section>
  );
}
