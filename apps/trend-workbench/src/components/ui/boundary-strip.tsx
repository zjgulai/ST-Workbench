import { cn } from "@/lib/utils";

export type BoundaryStripItem = Readonly<{
  label: string;
  value: string;
  tone?: "danger" | "warning" | "success" | "info" | "neutral";
}>;

export type BoundaryStripProps = Readonly<{
  items?: readonly BoundaryStripItem[];
  note?: string;
  className?: string;
}>;

function resolveStripText(
  items: readonly BoundaryStripItem[],
  note?: string,
): string {
  const trimmedNote = note?.trim();
  if (trimmedNote && trimmedNote.length > 0) {
    return trimmedNote;
  }
  const firstItem = items[0];
  if (!firstItem) {
    return "";
  }
  return `${firstItem.label}：${firstItem.value}`.trim();
}

function truncateStripText(text: string): string {
  if (text.length <= 45) {
    return text;
  }
  return `${text.slice(0, 45)}…`;
}

/**
 * 页面级提示条：仅用于阻断、异常或轻量说明，单行纯文本展示。
 */
export function BoundaryStrip({
  items = [],
  note,
  className,
}: BoundaryStripProps) {
  const text = truncateStripText(resolveStripText(items, note));
  if (text.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="提示"
      className={cn(
        "flex items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-3 py-1.5 text-[12px] leading-[18px] text-[var(--text-secondary)]",
        className,
      )}
    >
      <span className="truncate">{text}</span>
    </section>
  );
}
