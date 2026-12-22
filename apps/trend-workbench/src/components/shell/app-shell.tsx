"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { FOOTER_IRON_LAW } from "@/lib/navigation";
import { Sidebar } from "@/components/shell/sidebar";
import { TopBar } from "@/components/shell/top-bar";
import { cn } from "@/lib/utils";

const COLLAPSE_STORAGE_KEY = "tw-sidebar-collapsed";

export type AppShellProps = Readonly<{
  children: ReactNode;
}>;

export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname() || "/overview";
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(COLLAPSE_STORAGE_KEY);
      if (saved === "1") setCollapsed(true);
    } catch {
      // 忽略隐私模式下的 localStorage 访问异常，保持默认展开 240px。
    }
  }, []);

  const handleToggleCollapsed = useCallback((): void => {
    setCollapsed((previous) => {
      const next = !previous;
      try {
        window.localStorage.setItem(COLLAPSE_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // 忽略持久化失败。
      }
      return next;
    });
  }, []);

  const handleOpenMobile = useCallback((): void => setMobileOpen(true), []);
  const handleCloseMobile = useCallback((): void => setMobileOpen(false), []);

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--text-primary)]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-[6px] focus:border focus:border-[var(--border-focus)] focus:bg-[var(--canvas)] focus:px-3 focus:py-2 focus:text-[13px] focus:text-[var(--brand-primary)]"
      >
        跳转到主内容
      </a>

      <Sidebar
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onCloseMobile={handleCloseMobile}
        onToggleCollapsed={handleToggleCollapsed}
      />

      <div
        className={cn(
          "flex min-h-screen flex-col transition-[padding] duration-[180ms]",
          collapsed ? "lg:pl-[64px]" : "lg:pl-[240px]",
        )}
      >
        <TopBar
          pathname={pathname}
          mobileOpen={mobileOpen}
          onOpenMobile={handleOpenMobile}
        />

        <main
          id="main"
          className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col gap-5 px-4 py-6 sm:px-6 lg:px-8"
        >
          {children}
        </main>

        <footer
          aria-label="证据边界铁律"
          className="flex h-[32px] shrink-0 items-center border-t border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-4"
        >
          <p
            title={FOOTER_IRON_LAW}
            className="truncate text-[12px] leading-[18px] text-[var(--text-muted)]"
          >
            {FOOTER_IRON_LAW}
          </p>
        </footer>
      </div>
    </div>
  );
}
