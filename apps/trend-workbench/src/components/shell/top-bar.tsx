"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Icon,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Rows3,
  Search,
  Sun,
  Telescope,
  User,
  X,
} from "@/components/ui/icon";
import { fetchAuthSession, logout } from "@/lib/api/auth";
import { getErrorMessage } from "@/lib/api-client";
import {
  APP_BRAND_NAME,
  APP_NAME,
  TOP_NAV_ITEMS,
  findActiveNavItem,
  findActiveTopNav,
} from "@/lib/navigation";
import { useThemeDensity } from "@/lib/interaction/theme-density";
import { useFocusMemory } from "@/lib/interaction/useScrollAndFocusMemory";
import {
  SpringSegmentedTabs,
  type SegmentedTabItem,
} from "@/components/ui/SpringSegmentedTabs";
import { Button } from "@/components/ui/button";
import { BoundaryStatusBadge } from "@/components/shell/boundary-status-badge";
import { WorkspaceSwitcher } from "@/components/shell/workspace-switcher";
import { cn } from "@/lib/utils";

export type TopBarProps = Readonly<{
  pathname: string;
  onOpenPalette?: () => void;
  onGlobalRefresh?: () => Promise<void>;
  refreshing?: boolean;
  lastRefreshedAt?: string | null;
}>;

export function TopBar({
  pathname,
  onOpenPalette,
  onGlobalRefresh,
  refreshing: externalRefreshing,
  lastRefreshedAt: externalLastRefreshedAt,
}: TopBarProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { theme, density, toggleTheme, toggleDensity } = useThemeDensity();

  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [localRefreshing, setLocalRefreshing] = useState(false);
  const [localLastRefreshedAt, setLocalLastRefreshedAt] = useState<
    string | null
  >(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const spinTimerRef = useRef<number | null>(null);
  const mobileCloseRef = useRef<HTMLButtonElement | null>(null);

  const refreshing = externalRefreshing ?? localRefreshing;
  const lastRefreshedAt = externalLastRefreshedAt ?? localLastRefreshedAt;

  useFocusMemory(mobileOpen);

  const activeTop = findActiveTopNav(pathname);
  const activeNav = findActiveNavItem(pathname);

  const navItems = useMemo<readonly SegmentedTabItem[]>(
    () =>
      TOP_NAV_ITEMS.map((item) => ({
        id: item.id,
        label: item.label,
        href: item.href,
      })),
    [],
  );

  const sessionQuery = useQuery({
    queryKey: ["auth-session"],
    queryFn: fetchAuthSession,
    staleTime: 60_000,
    retry: 0,
  });

  const logoutMutation = useMutation({
    mutationFn: () => logout(),
    onSuccess: () => {
      setLogoutError(null);
      queryClient.clear();
      router.replace("/login");
      router.refresh();
    },
    onError: (error) => {
      setLogoutError(`退出失败：${getErrorMessage(error)}`);
    },
  });

  const handleLogout = useCallback((): void => {
    logoutMutation.mutate();
  }, [logoutMutation]);

  const handleGlobalRefresh = useCallback(async () => {
    if (onGlobalRefresh) {
      await onGlobalRefresh();
      return;
    }
    setLocalRefreshing(true);
    if (spinTimerRef.current !== null) {
      window.clearTimeout(spinTimerRef.current);
    }
    try {
      await queryClient.invalidateQueries();
      await queryClient.refetchQueries({ type: "active" });
      const now = new Date();
      const pad = (part: number): string => String(part).padStart(2, "0");
      setLocalLastRefreshedAt(
        `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
      );
    } finally {
      spinTimerRef.current = window.setTimeout(() => {
        setLocalRefreshing(false);
        spinTimerRef.current = null;
      }, 540);
    }
  }, [onGlobalRefresh, queryClient]);

  useEffect(() => {
    return () => {
      if (spinTimerRef.current !== null) {
        window.clearTimeout(spinTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    mobileCloseRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileOpen]);

  const userName = sessionQuery.data?.user.name ?? "账号未读取";
  const sessionError = sessionQuery.isError
    ? "当前账号信息读取失败，这不代表会话失效"
    : null;

  const controlBtnClass =
    "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-colors duration-[120ms] hover:bg-[var(--border-subtle)] hover:text-[var(--text-primary)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]";

  return (
    <>
      <header className="sticky top-0 z-30 flex h-[64px] shrink-0 items-center border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
        <div className="mx-auto flex w-full max-w-[1360px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <Button
              type="button"
              variant="icon"
              className="rounded-full border-0 bg-[var(--bg-subtle)] lg:hidden"
              aria-label="打开主导航"
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen(true)}
            >
              <Icon icon={Menu} size={18} />
            </Button>

            <Link
              href="/overview"
              aria-label={APP_BRAND_NAME}
              title={APP_BRAND_NAME}
              className="flex shrink-0 items-center gap-2"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--brand-primary)] text-[var(--text-inverse)]">
                <Icon icon={Telescope} size={17} />
              </span>
              <span className="hidden truncate text-[14px] leading-[20px] font-semibold tracking-[-0.01em] text-[var(--text-primary)] sm:inline">
                {APP_NAME}
              </span>
            </Link>

            <div className="hidden shrink-0 md:flex">
              <WorkspaceSwitcher />
            </div>
          </div>

          <div className="hidden min-w-0 items-center justify-center lg:flex">
            <SpringSegmentedTabs
              items={navItems}
              value={activeTop?.id ?? "overview"}
              size="md"
              ariaLabel="主导航"
            />
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <div className="hidden xl:flex">
              <BoundaryStatusBadge />
            </div>

            <button
              type="button"
              data-testid="command-palette-trigger"
              onClick={onOpenPalette}
              aria-label="打开全局指令面板"
              title="打开全局指令面板（⌘K / Ctrl+K）"
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[var(--bg-subtle)] px-3 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)] transition-colors duration-[120ms] hover:bg-[var(--border-subtle)] hover:text-[var(--text-primary)]"
            >
              <Icon icon={Search} size={13} />
              <span className="font-mono text-[11px]">⌘K</span>
            </button>

            <button
              type="button"
              onClick={toggleDensity}
              aria-label={
                density === "compact" ? "切换为宽松布局" : "切换为紧凑布局"
              }
              aria-pressed={density === "compact"}
              title={density === "compact" ? "当前紧凑密度，点击切换宽松" : "当前宽松密度，点击切换紧凑"}
              className={controlBtnClass}
            >
              <Icon icon={Rows3} size={16} />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === "dark" ? "切换为浅色主题" : "切换为深色主题"
              }
              aria-pressed={theme === "dark"}
              title={theme === "dark" ? "切换为浅色主题" : "切换为深色主题"}
              className={controlBtnClass}
            >
              <Icon icon={theme === "dark" ? Sun : Moon} size={16} />
            </button>

            <button
              type="button"
              data-testid="topbar-refresh-btn"
              data-last-refreshed={lastRefreshedAt ?? ""}
              onClick={() => void handleGlobalRefresh()}
              disabled={refreshing}
              aria-label="刷新页面数据"
              title={
                lastRefreshedAt
                  ? `刷新当前工作区数据（已更新 ${lastRefreshedAt}）`
                  : "刷新当前工作区数据"
              }
              className={controlBtnClass}
            >
              <Icon
                icon={RefreshCw}
                size={15}
                className={cn(refreshing ? "animate-spin" : undefined)}
              />
            </button>

            {lastRefreshedAt ? (
              <span
                data-testid="topbar-last-refreshed"
                className="hidden tabular-nums text-[11px] leading-[16px] text-[var(--text-muted)] xl:inline"
                title={`最近刷新时间 ${lastRefreshedAt}`}
              >
                {lastRefreshedAt}
              </span>
            ) : null}

            <span
              className="hidden items-center gap-1.5 border-l border-[var(--border-hairline)] pl-2 text-[13px] leading-[18px] text-[var(--text-secondary)] 2xl:inline-flex"
              title={userName}
            >
              <Icon icon={User} size={14} />
              <span className="max-w-[120px] truncate">{userName}</span>
            </span>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleLogout}
              disabled={logoutMutation.isPending}
              aria-label="退出登录"
              title={logoutError ?? sessionError ?? `退出登录（${userName}）`}
              className="rounded-full border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--border-subtle)] hover:text-[var(--text-primary)] disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
            >
              <Icon icon={LogOut} size={14} />
              <span className="hidden 2xl:inline">
                {logoutMutation.isPending ? "退出中" : "退出"}
              </span>
            </Button>
          </div>
        </div>
      </header>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="关闭主导航遮罩"
            onClick={() => setMobileOpen(false)}
            className="absolute inset-0 bg-[var(--overlay-scrim)]"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="主导航抽屉"
            className="fixed inset-y-0 left-0 z-50 flex w-[280px] max-w-[85vw] flex-col bg-[var(--bg-canvas)] shadow-[var(--shadow-overlay)]"
          >
            <div className="flex h-[64px] items-center justify-between border-b border-[var(--border-hairline)] px-4">
              <span className="truncate text-[14px] font-semibold text-[var(--text-primary)]">
                {APP_NAME}
              </span>
              <Button
                ref={mobileCloseRef}
                type="button"
                variant="icon"
                className="rounded-full border-0 bg-[var(--bg-subtle)]"
                onClick={() => setMobileOpen(false)}
                aria-label="关闭导航"
              >
                <Icon icon={X} size={16} />
              </Button>
            </div>

            <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
              <div className="md:hidden">
                <WorkspaceSwitcher />
              </div>

              <div className="xl:hidden">
                <BoundaryStatusBadge />
              </div>

              <nav aria-label="移动端主导航" className="flex flex-col gap-1">
                {TOP_NAV_ITEMS.map((item) => {
                  const isGroupActive = activeTop?.id === item.id;
                  return (
                    <div key={item.id} className="flex flex-col gap-1">
                      <Link
                        href={item.href}
                        aria-current={isGroupActive ? "page" : undefined}
                        onClick={() => setMobileOpen(false)}
                        className={cn(
                          "flex min-h-[40px] items-center rounded-[10px] px-3 text-[14px] font-medium transition-colors duration-[120ms]",
                          isGroupActive
                            ? "bg-[var(--bg-icon-soft)] font-semibold text-[var(--brand-primary)]"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]",
                        )}
                      >
                        {item.label}
                      </Link>
                      {item.subItems ? (
                        <div className="flex flex-col gap-0.5 pl-4">
                          {item.subItems.map((sub) => {
                            const isSubActive = activeNav?.href === sub.href;
                            return (
                              <Link
                                key={sub.id}
                                href={sub.href}
                                aria-current={isSubActive ? "page" : undefined}
                                onClick={() => setMobileOpen(false)}
                                className={cn(
                                  "flex min-h-[34px] items-center rounded-[8px] px-3 text-[13px] transition-colors duration-[120ms]",
                                  isSubActive
                                    ? "bg-[var(--bg-subtle)] font-semibold text-[var(--text-primary)]"
                                    : "text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]",
                                )}
                              >
                                {sub.label}
                              </Link>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </nav>
            </div>
          </aside>
        </div>
      ) : null}
    </>
  );
}
