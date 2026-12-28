"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { X } from "lucide-react";
import {
  DRAWER_DEFAULT_WIDTH,
  DRAWER_MAX_WIDTH,
  DRAWER_MIN_WIDTH,
  clampDrawerWidth,
  resolveDraggedDrawerWidth,
  shouldStartDrawerDrag,
} from "@/lib/interaction/resizable-drawer";
import { useFocusMemory } from "@/lib/interaction/useScrollAndFocusMemory";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export type ResizableDrawerProps = Readonly<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  storageKey?: string;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  headerActions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  ariaLabel?: string;
  className?: string;
}>;

const DEFAULT_STORAGE_KEY = "tw-resizable-drawer-width";

function readPersistedWidth(
  storageKey: string,
  fallback: number,
  minWidth: number,
  maxWidth: number,
): number {
  if (typeof window === "undefined") {
    return clampDrawerWidth(fallback, undefined, minWidth, maxWidth);
  }
  try {
    const raw = window.localStorage.getItem(storageKey);
    const parsed = raw !== null ? Number(raw) : fallback;
    return clampDrawerWidth(parsed, window.innerWidth, minWidth, maxWidth);
  } catch {
    return clampDrawerWidth(fallback, window.innerWidth, minWidth, maxWidth);
  }
}

function persistWidth(storageKey: string, width: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey, String(Math.round(width)));
  } catch {
    // 忽略隐私模式持久化异常。
  }
}

/**
 * 右侧可调宽抽屉：
 * - 默认 460px，拖拽范围 380..680px（不超过 92vw），持久化到 localStorage
 * - 左侧 12px 隐形拖拽热区、4px 起拖迟滞、440/580px +-10px 磁吸
 * - 拖拽中按 Escape 或 PointerCancel 回滚至起拖宽度，常规按 Escape 关闭抽屉
 * - 支持键盘方向键调整宽度并在关闭后恢复触发焦点
 */
export function ResizableDrawer({
  open,
  onClose,
  title,
  subtitle,
  storageKey = DEFAULT_STORAGE_KEY,
  defaultWidth = DRAWER_DEFAULT_WIDTH,
  minWidth = DRAWER_MIN_WIDTH,
  maxWidth = DRAWER_MAX_WIDTH,
  headerActions,
  footer,
  children,
  ariaLabel,
  className,
}: ResizableDrawerProps) {
  useFocusMemory(open);

  const [width, setWidth] = useState<number>(() =>
    clampDrawerWidth(defaultWidth, undefined, minWidth, maxWidth),
  );
  const [dragging, setDragging] = useState(false);

  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startClientX: number;
    startWidth: number;
    moved: boolean;
  } | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setWidth(readPersistedWidth(storageKey, defaultWidth, minWidth, maxWidth));
  }, [defaultWidth, maxWidth, minWidth, open, storageKey]);

  useEffect(() => {
    if (!open) return;
    const handleResize = () => {
      setWidth((current) =>
        clampDrawerWidth(current, window.innerWidth, minWidth, maxWidth),
      );
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [maxWidth, minWidth, open]);

  const rollbackDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag || !drag.active) return false;
    setWidth(drag.startWidth);
    dragRef.current = null;
    setDragging(false);
    return true;
  }, []);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (rollbackDrag()) {
          return;
        }
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prevOverflow;
      dragRef.current = null;
      setDragging(false);
    };
  }, [onClose, open, rollbackDrag]);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 && event.pointerType === "mouse") return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = {
        active: true,
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startWidth: width,
        moved: false,
      };
      setDragging(true);
    },
    [width],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || !drag.active || drag.pointerId !== event.pointerId) return;
      if (!drag.moved) {
        if (!shouldStartDrawerDrag(event.clientX - drag.startClientX)) {
          return;
        }
        drag.moved = true;
      }
      const nextWidth = resolveDraggedDrawerWidth(
        drag.startWidth,
        drag.startClientX,
        event.clientX,
        window.innerWidth,
        minWidth,
        maxWidth,
      );
      setWidth(nextWidth);
    },
    [maxWidth, minWidth],
  );

  const handlePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || !drag.active || drag.pointerId !== event.pointerId) return;
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // 忽略已释放的 pointerCapture。
      }
      const finalWidth = drag.moved
        ? resolveDraggedDrawerWidth(
            drag.startWidth,
            drag.startClientX,
            event.clientX,
            window.innerWidth,
            minWidth,
            maxWidth,
          )
        : drag.startWidth;
      dragRef.current = null;
      setDragging(false);
      setWidth(finalWidth);
      if (drag.moved) {
        persistWidth(storageKey, finalWidth);
      }
    },
    [maxWidth, minWidth, storageKey],
  );

  const handlePointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // 忽略已释放的 pointerCapture。
      }
      rollbackDrag();
    },
    [rollbackDrag],
  );

  const handleSeparatorKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const step = event.shiftKey ? 32 : 16;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        const next = clampDrawerWidth(
          width + step,
          window.innerWidth,
          minWidth,
          maxWidth,
        );
        setWidth(next);
        persistWidth(storageKey, next);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        const next = clampDrawerWidth(
          width - step,
          window.innerWidth,
          minWidth,
          maxWidth,
        );
        setWidth(next);
        persistWidth(storageKey, next);
      } else if (event.key === "Home") {
        event.preventDefault();
        const next = clampDrawerWidth(
          minWidth,
          window.innerWidth,
          minWidth,
          maxWidth,
        );
        setWidth(next);
        persistWidth(storageKey, next);
      } else if (event.key === "End") {
        event.preventDefault();
        const next = clampDrawerWidth(
          maxWidth,
          window.innerWidth,
          minWidth,
          maxWidth,
        );
        setWidth(next);
        persistWidth(storageKey, next);
      }
    },
    [maxWidth, minWidth, storageKey, width],
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="关闭抽屉遮罩"
        onClick={() => {
          if (!rollbackDrag()) onClose();
        }}
        className="fixed inset-0 cursor-default bg-[var(--overlay-scrim)]"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel ?? title}
        data-testid="resizable-drawer"
        data-drawer-width={width}
        style={{ width: `${width}px`, maxWidth: "92vw" }}
        className={cn(
          "relative z-10 flex h-full shrink-0 flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-canvas)] shadow-[var(--shadow-overlay)]",
          className,
        )}
      >
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="拖动调整抽屉宽度"
          aria-valuemin={minWidth}
          aria-valuemax={maxWidth}
          aria-valuenow={width}
          data-testid="resizable-drawer-handle"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onKeyDown={handleSeparatorKeyDown}
          className="group absolute inset-y-0 -left-[6px] z-20 flex w-[12px] cursor-col-resize touch-none items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--brand-primary)]"
        >
          <span
            aria-hidden="true"
            className={cn(
              "h-10 w-[3px] rounded-full transition-colors duration-[120ms]",
              dragging
                ? "bg-[var(--brand-primary)]"
                : "bg-[var(--border-strong)] group-hover:bg-[var(--brand-primary)]",
            )}
          />
        </div>

        <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
          <div
            data-testid="resizable-drawer-header"
            className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5"
          >
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[16px] leading-[24px] font-semibold text-[var(--text-primary)]">
                {title}
              </h2>
              {subtitle ? (
                <p className="mt-0.5 line-clamp-2 break-words text-[12px] leading-[18px] text-[var(--text-muted)]">
                  {subtitle}
                </p>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {headerActions}
              <Button
                ref={closeButtonRef}
                type="button"
                variant="icon"
                aria-label="关闭抽屉"
                className="rounded-full border-0 bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--border-subtle)] hover:text-[var(--text-primary)]"
                onClick={onClose}
              >
                <Icon icon={X} size={16} />
              </Button>
            </div>
          </div>

          <div
            data-testid="resizable-drawer-body"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4"
          >
            {children}
          </div>

          {footer ? (
            <div
              data-testid="resizable-drawer-footer"
              className="shrink-0 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-5 py-3"
            >
              {footer}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
