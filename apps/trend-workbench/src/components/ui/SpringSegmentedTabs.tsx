"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import {
  SPRING_DEFAULT_DAMPING,
  SPRING_DEFAULT_STIFFNESS,
  isSpringSettled,
  stepSpring,
  type SpringState,
} from "@/lib/interaction/spring";
import { cn } from "@/lib/utils";

export {
  SPRING_DEFAULT_DAMPING,
  SPRING_DEFAULT_STIFFNESS,
  isSpringSettled,
  stepSpring,
  type SpringState,
};

export type SegmentedTabItem = Readonly<{
  id: string;
  label: string;
  href?: string;
  badge?: string | number | null;
  badgeLoading?: boolean;
  loading?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
}>;

export type SpringSegmentedTabsProps = Readonly<{
  items: readonly SegmentedTabItem[];
  value: string;
  onValueChange?: (id: string) => void;
  size?: "sm" | "md";
  loading?: boolean;
  ariaLabel: string;
  className?: string;
}>;

type IndicatorRect = Readonly<{
  left: number;
  width: number;
}>;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function SpringSegmentedTabs({
  items,
  value,
  onValueChange,
  size = "md",
  loading = false,
  ariaLabel,
  className,
}: SpringSegmentedTabsProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Map<string, HTMLElement>>(new Map());

  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);
  const hasMountedRectRef = useRef(false);
  const targetRectRef = useRef<IndicatorRect | null>(null);
  const xSpringRef = useRef<SpringState>({ position: 0, velocity: 0 });
  const wSpringRef = useRef<SpringState>({ position: 0, velocity: 0 });

  const [indicator, setIndicator] = useState<IndicatorRect | null>(null);

  const isNavMode = items.some((item) => Boolean(item.href));

  const stopAnimation = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    lastTsRef.current = null;
  }, []);

  const animateToRect = useCallback(
    (next: IndicatorRect) => {
      targetRectRef.current = next;

      if (!hasMountedRectRef.current || prefersReducedMotion()) {
        hasMountedRectRef.current = true;
        stopAnimation();
        xSpringRef.current = { position: next.left, velocity: 0 };
        wSpringRef.current = { position: next.width, velocity: 0 };
        setIndicator(next);
        return;
      }

      if (rafRef.current !== null) {
        return;
      }

      const tick = (timestamp: number) => {
        const target = targetRectRef.current;
        if (!target) {
          stopAnimation();
          return;
        }
        const dt =
          lastTsRef.current === null
            ? 1 / 60
            : (timestamp - lastTsRef.current) / 1000;
        lastTsRef.current = timestamp;

        const nextX = stepSpring(xSpringRef.current, target.left, dt);
        const nextW = stepSpring(wSpringRef.current, target.width, dt);
        xSpringRef.current = nextX;
        wSpringRef.current = nextW;

        setIndicator({ left: nextX.position, width: nextW.position });

        if (
          isSpringSettled(nextX, target.left) &&
          isSpringSettled(nextW, target.width)
        ) {
          xSpringRef.current = { position: target.left, velocity: 0 };
          wSpringRef.current = { position: target.width, velocity: 0 };
          setIndicator(target);
          stopAnimation();
          return;
        }

        rafRef.current = window.requestAnimationFrame(tick);
      };

      rafRef.current = window.requestAnimationFrame(tick);
    },
    [stopAnimation],
  );

  const measureActive = useCallback(() => {
    const track = trackRef.current;
    const activeEl = itemRefs.current.get(value);
    if (!track || !activeEl) {
      setIndicator(null);
      return;
    }
    const left = activeEl.offsetLeft;
    const width = activeEl.offsetWidth;
    if (width <= 0) return;
    animateToRect({ left, width });
  }, [animateToRect, value]);

  useLayoutEffect(() => {
    measureActive();
  }, [measureActive, items]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === "undefined") {
      return () => stopAnimation();
    }
    const observer = new ResizeObserver(() => {
      const activeEl = itemRefs.current.get(value);
      if (!activeEl) return;
      const next = { left: activeEl.offsetLeft, width: activeEl.offsetWidth };
      if (next.width <= 0) return;
      stopAnimation();
      hasMountedRectRef.current = true;
      targetRectRef.current = next;
      xSpringRef.current = { position: next.left, velocity: 0 };
      wSpringRef.current = { position: next.width, velocity: 0 };
      setIndicator(next);
    });
    observer.observe(track);
    return () => {
      observer.disconnect();
      stopAnimation();
    };
  }, [stopAnimation, value]);

  const setItemRef = useCallback((id: string, node: HTMLElement | null) => {
    if (node) {
      itemRefs.current.set(id, node);
    } else {
      itemRefs.current.delete(id);
    }
  }, []);

  const enabledItems = items.filter((item) => !item.disabled);

  const handleTabKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, currentId: string) => {
      if (isNavMode || enabledItems.length === 0) return;
      const idx = enabledItems.findIndex((item) => item.id === currentId);
      if (idx < 0) return;
      let nextIdx = -1;
      if (event.key === "ArrowRight") nextIdx = (idx + 1) % enabledItems.length;
      else if (event.key === "ArrowLeft")
        nextIdx = (idx - 1 + enabledItems.length) % enabledItems.length;
      else if (event.key === "Home") nextIdx = 0;
      else if (event.key === "End") nextIdx = enabledItems.length - 1;
      if (nextIdx < 0) return;

      event.preventDefault();
      const target = enabledItems[nextIdx];
      if (!target) return;
      onValueChange?.(target.id);
      itemRefs.current.get(target.id)?.focus();
    },
    [enabledItems, isNavMode, onValueChange],
  );

  const itemSizeClass =
    size === "sm"
      ? "min-h-[32px] px-[12px] py-[5px] text-[12px] leading-[18px]"
      : "min-h-[34px] px-[14px] py-[6px] text-[13px] leading-[18px]";

  const baseItemClass = cn(
    "relative z-10 inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[9999px] font-medium transition-colors duration-[120ms]",
    itemSizeClass,
  );

  const content = (
    <div
      ref={trackRef}
      role={isNavMode ? undefined : "tablist"}
      aria-label={isNavMode ? undefined : ariaLabel}
      className={cn(
        "relative inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-[9999px] bg-[var(--bg-subtle)] p-[4px]",
        className,
      )}
    >
      {indicator ? (
        <span
          aria-hidden="true"
          style={{
            width: `${indicator.width}px`,
            transform: `translate3d(${indicator.left}px, 0, 0)`,
          }}
          className="pointer-events-none absolute top-[4px] bottom-[4px] left-0 rounded-[9999px] bg-[var(--bg-elevated)] shadow-[var(--shadow-pill-active)] will-change-transform"
        />
      ) : null}

      {items.map((item) => {
        const active = item.id === value;
        const textColor = item.disabled
          ? "text-[var(--ink-disabled)] cursor-not-allowed"
          : active
            ? "font-semibold text-[var(--text-primary)]"
            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]";

        const showBadgeSkeleton =
          item.badgeLoading ||
          item.loading ||
          item.badge === null ||
          (loading && item.badge !== undefined);

        const badgeNode = showBadgeSkeleton ? (
          <span
            aria-hidden="true"
            className="skeleton-metric h-[14px] w-6"
          />
        ) : item.badge !== undefined ? (
          <span
            className={cn(
              "tabular-nums text-[11px] leading-[16px]",
              active
                ? "text-[var(--brand-primary)]"
                : "text-[var(--text-muted)]",
            )}
          >
            {item.badge}
          </span>
        ) : null;

        if (item.href) {
          if (item.disabled) {
            return (
              <span
                key={item.id}
                aria-disabled="true"
                aria-label={item.ariaLabel ?? item.label}
                className={cn(baseItemClass, textColor)}
              >
                <span>{item.label}</span>
                {badgeNode}
              </span>
            );
          }

          return (
            <Link
              key={item.id}
              ref={(node) => setItemRef(item.id, node)}
              href={item.href}
              aria-current={active ? "page" : undefined}
              aria-label={item.ariaLabel ?? item.label}
              onClick={() => onValueChange?.(item.id)}
              className={cn(baseItemClass, textColor)}
            >
              <span>{item.label}</span>
              {badgeNode}
            </Link>
          );
        }

        return (
          <button
            key={item.id}
            ref={(node) => setItemRef(item.id, node)}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={item.ariaLabel ?? item.label}
            aria-disabled={item.disabled || undefined}
            disabled={item.disabled}
            tabIndex={active ? 0 : -1}
            onClick={() => {
              if (!item.disabled) onValueChange?.(item.id);
            }}
            onKeyDown={(event) => handleTabKeyDown(event, item.id)}
            className={cn(baseItemClass, textColor)}
          >
            <span>{item.label}</span>
            {badgeNode}
          </button>
        );
      })}
    </div>
  );

  if (isNavMode) {
    return (
      <nav aria-label={ariaLabel} className="inline-flex max-w-full">
        {content}
      </nav>
    );
  }

  return content;
}
