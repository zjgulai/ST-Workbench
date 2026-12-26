"use client";

import { RotateCcw, X } from "lucide-react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export type UndoToastBarProps = Readonly<{
  open: boolean;
  message: string;
  remainingSeconds?: number;
  onUndo: () => void;
  onDismiss: () => void;
  undoLabel?: string;
  className?: string;
}>;

/**
 * 5 秒可撤销操作提示条：实色高对比度表面、快捷键 Z 提示与键盘可访问按钮。
 */
export function UndoToastBar({
  open,
  message,
  remainingSeconds,
  onUndo,
  onDismiss,
  undoLabel = "撤销",
  className,
}: UndoToastBarProps) {
  if (!open) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="undo-toast-bar"
      className={cn(
        "fixed bottom-12 left-1/2 z-50 flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-3 rounded-[12px] bg-[var(--tooltip-bg)] px-4 py-2.5 text-[13px] leading-[18px] text-[var(--tooltip-fg)] shadow-[var(--shadow-tooltip)]",
        className,
      )}
    >
      <span className="truncate font-medium">{message}</span>

      {remainingSeconds !== undefined && remainingSeconds > 0 ? (
        <span className="tabular-nums shrink-0 text-[12px] text-[var(--tooltip-muted)]">
          {remainingSeconds}s
        </span>
      ) : null}

      <button
        type="button"
        onClick={onUndo}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--brand-primary)] px-3 py-1 text-[12px] leading-[16px] font-semibold text-[var(--text-inverse)] transition-colors duration-[120ms] hover:bg-[var(--brand-hover)]"
      >
        <Icon icon={RotateCcw} size={13} />
        <span>{undoLabel}</span>
        <kbd className="rounded-[4px] bg-[var(--bg-elevated)] px-1 py-0.5 font-mono text-[10px] leading-[12px] text-[var(--text-primary)]">
          Z
        </kbd>
      </button>

      <button
        type="button"
        onClick={onDismiss}
        aria-label="关闭撤销提示"
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--tooltip-muted)] transition-colors duration-[120ms] hover:text-[var(--tooltip-fg)]"
      >
        <Icon icon={X} size={14} />
      </button>
    </div>
  );
}
