"use client";

import { useCallback, useEffect, useRef } from "react";

export const SCROLL_MEMORY_PREFIX = "tw-scroll:";

const inMemoryScrollPositions = new Map<string, number>();

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function getDefaultStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveRouteScroll(
  routeKey: string,
  scrollY: number,
  storage?: StorageLike | null,
): void {
  const safeY = Number.isFinite(scrollY) && scrollY >= 0 ? Math.round(scrollY) : 0;
  inMemoryScrollPositions.set(routeKey, safeY);
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return;
  try {
    store.setItem(`${SCROLL_MEMORY_PREFIX}${routeKey}`, String(safeY));
  } catch {
    // 忽略隐私模式 sessionStorage 写入失败。
  }
}

export function readRouteScroll(
  routeKey: string,
  storage?: StorageLike | null,
): number | null {
  const cached = inMemoryScrollPositions.get(routeKey);
  if (cached !== undefined) return cached;
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return null;
  try {
    const raw = store.getItem(`${SCROLL_MEMORY_PREFIX}${routeKey}`);
    if (raw === null) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function clearRouteScrollMemory(): void {
  inMemoryScrollPositions.clear();
}

/**
 * 按路由记录滚动位置，仅在浏览器前进/后退（popstate）时恢复，避免主动切换导航产生跳动。
 */
export function useScrollMemory(routeKey: string): void {
  const isPopStateRef = useRef(false);

  useEffect(() => {
    const handlePopState = () => {
      isPopStateRef.current = true;
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    if (isPopStateRef.current) {
      isPopStateRef.current = false;
      const saved = readRouteScroll(routeKey);
      if (saved !== null) {
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: saved, behavior: "auto" });
        });
      }
    }

    const handleScroll = () => {
      saveRouteScroll(routeKey, window.scrollY);
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      saveRouteScroll(routeKey, window.scrollY);
      window.removeEventListener("scroll", handleScroll);
    };
  }, [routeKey]);
}

/**
 * 在弹窗或抽屉打开时记录触发元素，关闭时将键盘焦点归还给原触发器。
 */
export function useFocusMemory(active: boolean) {
  const triggerRef = useRef<HTMLElement | null>(null);

  const captureFocus = useCallback(() => {
    if (typeof document === "undefined") return;
    const el = document.activeElement;
    if (el instanceof HTMLElement) {
      triggerRef.current = el;
    }
  }, []);

  const restoreFocus = useCallback(() => {
    const trigger = triggerRef.current;
    if (
      trigger &&
      trigger.isConnected &&
      typeof trigger.focus === "function"
    ) {
      trigger.focus();
    }
    triggerRef.current = null;
  }, []);

  useEffect(() => {
    if (active) {
      if (!triggerRef.current) {
        captureFocus();
      }
      return () => {
        restoreFocus();
      };
    }
  }, [active, captureFocus, restoreFocus]);

  return { captureFocus, restoreFocus };
}
