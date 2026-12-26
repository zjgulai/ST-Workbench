"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { FOOTER_IRON_LAW } from "@/lib/navigation";
import { useScrollMemory } from "@/lib/interaction/useScrollAndFocusMemory";
import { TopBar } from "@/components/shell/top-bar";
import { SecondarySubnav } from "@/components/shell/secondary-subnav";
import {
  CommandPalette,
  type CommandPaletteCloseOptions,
  type CommandPaletteMode,
} from "@/components/shell/CommandPalette";

export type AppShellProps = Readonly<{
  children: ReactNode;
}>;

function formatTimeClock(date: Date): string {
  const pad = (part: number): string => String(part).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * v4.0 Powertools Craft 全宽壳层：
 * - 移除 240px 常驻侧边栏
 * - 64px 吸顶顶栏 + 5 项弹簧胶囊导航 + 全局指令面板（⌘K / ?）
 * - 聚合模块自动渲染二级胶囊切换条，保留全部 9 条业务路由一键直达
 */
export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname() || "/overview";
  const queryClient = useQueryClient();
  useScrollMemory(pathname);

  const [paletteMode, setPaletteMode] = useState<CommandPaletteMode>("closed");
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);

  const spinTimerRef = useRef<number | null>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const shouldRestoreFocusRef = useRef<boolean>(true);
  const wasOpenRef = useRef<boolean>(false);

  const captureCurrentFocus = useCallback(() => {
    if (typeof document === "undefined") return;
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      lastFocusRef.current = active;
    }
  }, []);

  const openPalette = useCallback(() => {
    setPaletteMode((prev) => {
      if (prev === "closed") {
        captureCurrentFocus();
      }
      shouldRestoreFocusRef.current = true;
      return "palette";
    });
  }, [captureCurrentFocus]);

  const openShortcuts = useCallback(() => {
    setPaletteMode((prev) => {
      if (prev === "closed") {
        captureCurrentFocus();
      }
      shouldRestoreFocusRef.current = true;
      return "shortcuts";
    });
  }, [captureCurrentFocus]);

  const closeOverlay = useCallback((options?: CommandPaletteCloseOptions) => {
    shouldRestoreFocusRef.current = options?.restoreFocus !== false;
    setPaletteMode("closed");
  }, []);

  useEffect(() => {
    if (paletteMode !== "closed") {
      wasOpenRef.current = true;
      return;
    }
    if (!wasOpenRef.current) return;
    wasOpenRef.current = false;
    const target = lastFocusRef.current;
    const shouldRestore = shouldRestoreFocusRef.current;
    lastFocusRef.current = null;
    shouldRestoreFocusRef.current = true;
    if (
      shouldRestore &&
      target &&
      target.isConnected &&
      typeof target.focus === "function"
    ) {
      target.focus();
    }
  }, [paletteMode]);

  const triggerGlobalRefresh = useCallback(async () => {
    setRefreshing(true);
    if (spinTimerRef.current !== null) {
      window.clearTimeout(spinTimerRef.current);
    }
    try {
      await queryClient.invalidateQueries();
      await queryClient.refetchQueries({ type: "active" });
      setLastRefreshedAt(formatTimeClock(new Date()));
    } finally {
      spinTimerRef.current = window.setTimeout(() => {
        setRefreshing(false);
        spinTimerRef.current = null;
      }, 540);
    }
  }, [queryClient]);

  useEffect(() => {
    return () => {
      if (spinTimerRef.current !== null) {
        window.clearTimeout(spinTimerRef.current);
      }
    };
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-[6px] focus:border focus:border-[var(--border-focus)] focus:bg-[var(--bg-canvas)] focus:px-3 focus:py-2 focus:text-[13px] focus:text-[var(--brand-primary)]"
      >
        跳转到主内容
      </a>

      <TopBar
        pathname={pathname}
        onOpenPalette={openPalette}
        onGlobalRefresh={triggerGlobalRefresh}
        refreshing={refreshing}
        lastRefreshedAt={lastRefreshedAt}
      />
      <SecondarySubnav pathname={pathname} />

      <main
        id="main"
        className="mx-auto flex w-full max-w-[1360px] flex-1 flex-col gap-[var(--density-gap)] px-4 py-5 sm:px-6 lg:px-8"
      >
        {children}
      </main>

      <footer
        aria-label="页脚说明"
        className="flex h-[32px] shrink-0 items-center justify-center border-t border-[var(--border-hairline)] bg-[var(--bg-card)] px-4"
      >
        <p
          title={FOOTER_IRON_LAW}
          className="truncate text-[12px] leading-[18px] text-[var(--text-muted)]"
        >
          {FOOTER_IRON_LAW}
        </p>
      </footer>

      <CommandPalette
        mode={paletteMode}
        onOpenPalette={openPalette}
        onOpenShortcuts={openShortcuts}
        onClose={closeOverlay}
        onRefreshPage={triggerGlobalRefresh}
      />
    </div>
  );
}
