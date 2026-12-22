import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { StatusBadgeVariant } from "@/lib/metric-display";
import { Icon } from "@/components/ui/icon";

export type { StatusBadgeVariant };

const VARIANT_CLASSES: Record<StatusBadgeVariant, string> = {
  danger:
    "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-fg)]",
  warning:
    "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-fg)]",
  success:
    "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-fg)]",
  info: "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]",
  neutral:
    "border-[var(--neutral-border)] bg-[var(--neutral-bg)] text-[var(--neutral-fg)]",
  numeric:
    "border-[var(--border-hairline)] bg-[var(--canvas)] text-[var(--text-primary)]",
};

export type StatusBadgeProps = Readonly<{
  variant?: StatusBadgeVariant;
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
  title?: string;
}>;

export function StatusBadge({
  variant = "neutral",
  icon,
  children,
  className,
  title,
}: StatusBadgeProps) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-[9999px] border px-2.5 py-0.5 text-[12px] leading-[18px] font-medium",
        variant === "numeric" && "tabular-nums",
        VARIANT_CLASSES[variant],
        className,
      )}
    >
      {icon ? <Icon icon={icon} size={14} className="shrink-0" /> : null}
      <span>{children}</span>
    </span>
  );
}
