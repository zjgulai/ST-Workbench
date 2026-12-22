import type { StatusBadgeVariant } from "@/lib/metric-display";
import { StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils";

export type BoundaryStripItem = Readonly<{
  label: string;
  value: string;
  tone?: Exclude<StatusBadgeVariant, "numeric">;
}>;

export type BoundaryStripProps = Readonly<{
  items: readonly BoundaryStripItem[];
  note?: string;
  className?: string;
}>;

/**
 * 页面级证据边界条带：显式昭示本页数据的来源模式、五态边界与样本门槛。
 */
export function BoundaryStrip({ items, note, className }: BoundaryStripProps) {
  return (
    <section
      aria-label="证据边界说明"
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-3 py-2 text-[12px] leading-[18px] text-[var(--text-secondary)]",
        className,
      )}
    >
      {items.map((item) => (
        <StatusBadge
          key={`${item.label}-${item.value}`}
          variant={item.tone ?? "neutral"}
        >
          {item.label}：{item.value}
        </StatusBadge>
      ))}
      {note ? <span className="text-[var(--text-muted)]">{note}</span> : null}
    </section>
  );
}
