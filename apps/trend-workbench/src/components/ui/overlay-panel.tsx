"use client";

import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export type OverlayPanelProps = Readonly<{
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  side?: boolean;
  widthClassName?: string;
  ariaLabel?: string;
}>;

export function OverlayPanel({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  side = false,
  widthClassName,
  ariaLabel,
}: OverlayPanelProps) {
  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    const previousOverflow = window.document.body.style.overflow;
    window.document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex">
      <button
        type="button"
        aria-label="关闭遮罩"
        className="fixed inset-0 cursor-default bg-[var(--overlay-scrim)]"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel ?? title}
        className={cn(
          "relative z-10 flex flex-col bg-[var(--canvas)] shadow-[var(--shadow-overlay)]",
          side
            ? "ml-auto h-full w-full border-l border-[var(--border-hairline)]"
            : "mx-auto my-6 h-fit max-h-[88vh] w-full rounded-[8px] border border-[var(--border-hairline)] sm:my-10",
          widthClassName ?? (side ? "max-w-[580px]" : "max-w-[820px]"),
        )}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-[16px] leading-[24px] font-semibold text-[var(--text-primary)]">
              {title}
            </h2>
            {description ? (
              <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                {description}
              </p>
            ) : null}
          </div>
          <Button
            type="button"
            variant="icon"
            aria-label="关闭弹窗"
            onClick={onClose}
          >
            <Icon icon={X} size={16} />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {children}
        </div>
        {footer ? (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-4 py-3">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
