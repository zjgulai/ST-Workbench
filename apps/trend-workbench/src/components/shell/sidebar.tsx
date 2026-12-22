"use client";

import { useEffect, useRef, type MouseEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ClipboardList,
  Database,
  Flame,
  ListChecks,
  MessagesSquare,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Radar,
  Telescope,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  APP_BRAND_NAME,
  APP_NAME,
  APP_NAME_EN,
  APP_NAV_GROUPS,
  findActiveNavItem,
  type NavIconName,
} from "@/lib/navigation";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

const NAV_ICONS: Record<NavIconName, LucideIcon> = {
  telescope: Telescope,
  radar: Radar,
  flame: Flame,
  messages: MessagesSquare,
  clipboard: ClipboardList,
  "pen-line": PenLine,
  package: Package,
  "list-checks": ListChecks,
  database: Database,
};

export type SidebarProps = Readonly<{
  collapsed: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onToggleCollapsed: () => void;
}>;

function BrandArea({
  collapsed,
  onNavigate,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link
      href="/overview"
      onClick={onNavigate}
      aria-label={APP_BRAND_NAME}
      title={APP_BRAND_NAME}
      className={cn(
        "flex min-h-[56px] shrink-0 items-center gap-2.5 border-b border-[var(--border-hairline)] px-3",
        collapsed ? "justify-center" : undefined,
      )}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] bg-[var(--brand-primary)] text-[var(--text-inverse)]">
        <Icon icon={Telescope} size={18} />
      </span>
      {!collapsed ? (
        <span className="min-w-0">
          <span className="block truncate text-[14px] leading-[22px] font-semibold text-[var(--text-primary)]">
            {APP_NAME}
          </span>
          <span className="block truncate text-[12px] leading-[18px] text-[var(--text-muted)]">
            {APP_NAME_EN}
          </span>
        </span>
      ) : null}
    </Link>
  );
}

function NavigationList({
  collapsed,
  pathname,
  onNavigate,
}: {
  collapsed: boolean;
  pathname: string;
  onNavigate?: () => void;
}) {
  const activeItem = findActiveNavItem(pathname);

  return (
    <nav aria-label="主导航" className="flex flex-1 flex-col overflow-y-auto py-2">
      {APP_NAV_GROUPS.map((group) => (
        <div key={group.id} className="mb-1">
          {collapsed ? (
            <>
              <span className="sr-only">{group.label}</span>
              <div
                aria-hidden="true"
                className="mx-3 my-2 border-t border-[var(--border-hairline)]"
              />
            </>
          ) : (
            <p className="px-3 pt-3 pb-1.5 text-[12px] leading-[18px] font-medium text-[var(--text-muted)]">
              {group.label}
            </p>
          )}

          <ul className="flex flex-col gap-0.5 px-2">
            {group.items.map((item) => {
              const active = activeItem?.href === item.href;
              const IconComponent = NAV_ICONS[item.icon];
              return (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    aria-label={item.label}
                    title={item.label}
                    className={cn(
                      "relative flex min-h-[36px] items-center rounded-[6px] text-[13px] leading-[18px] transition-colors duration-[120ms]",
                      collapsed ? "justify-center px-2" : "gap-2.5 px-3",
                      active
                        ? "bg-[var(--sidebar-active-bg)] font-semibold text-[var(--brand-primary)]"
                        : "font-medium text-[var(--text-secondary)] hover:bg-[var(--canvas)] hover:text-[var(--text-primary)]",
                    )}
                  >
                    {active ? (
                      <span
                        aria-hidden="true"
                        className="absolute top-0 bottom-0 left-0 w-[3px] bg-[var(--brand-primary)]"
                      />
                    ) : null}
                    <Icon icon={IconComponent} size={16} className="shrink-0" />
                    {!collapsed ? (
                      <span className="truncate">{item.label}</span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function Sidebar({
  collapsed,
  mobileOpen,
  onCloseMobile,
  onToggleCollapsed,
}: SidebarProps) {
  const pathname = usePathname() || "/overview";
  const mobileAsideRef = useRef<HTMLElement | null>(null);
  const mobileCloseRef = useRef<HTMLButtonElement | null>(null);
  const triggerRef = useRef<Element | null>(null);

  useEffect(() => {
    if (!mobileOpen) return;
    triggerRef.current = document.activeElement;
    mobileCloseRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseMobile();
        return;
      }
      if (event.key !== "Tab") return;
      const root = mobileAsideRef.current;
      if (!root) return;
      const focusable = Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey) {
        if (document.activeElement === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      const trigger = triggerRef.current as HTMLElement | null;
      if (trigger && typeof trigger.focus === "function") {
        trigger.focus();
      }
    };
  }, [mobileOpen, onCloseMobile]);

  function handleOverlayClick(event: MouseEvent<HTMLButtonElement>): void {
    if (event.target === event.currentTarget) {
      onCloseMobile();
    }
  }

  return (
    <>
      <aside
        aria-label="主导航边栏"
        className={cn(
          "fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-[var(--border-hairline)] bg-[var(--surface-secondary)] lg:flex",
          collapsed ? "w-[64px]" : "w-[240px]",
        )}
      >
        <BrandArea collapsed={collapsed} />
        <NavigationList collapsed={collapsed} pathname={pathname} />
        <div className="mt-auto border-t border-[var(--border-hairline)] p-2">
          <Button
            type="button"
            variant="tertiary"
            size="sm"
            onClick={onToggleCollapsed}
            aria-label={collapsed ? "展开侧边栏" : "收起侧边栏"}
            aria-pressed={collapsed}
            title={collapsed ? "展开侧边栏" : "收起侧边栏"}
            className={cn(
              "w-full text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              collapsed ? "px-0" : "justify-start",
            )}
          >
            <Icon
              icon={collapsed ? PanelLeftOpen : PanelLeftClose}
              size={16}
            />
            {!collapsed ? (
              <span>{collapsed ? "展开侧边栏" : "收起侧边栏"}</span>
            ) : null}
          </Button>
        </div>
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="关闭主导航遮罩"
            onClick={handleOverlayClick}
            className="absolute inset-0 bg-[var(--overlay-scrim)]"
          />
          <aside
            ref={mobileAsideRef}
            role="dialog"
            aria-modal="true"
            aria-label="主导航抽屉"
            className="fixed inset-y-0 left-0 z-50 flex w-[240px] max-w-[85vw] flex-col border-r border-[var(--border-hairline)] bg-[var(--surface-secondary)] shadow-[var(--shadow-overlay)]"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pr-2">
              <div className="min-w-0 flex-1">
                <BrandArea collapsed={false} onNavigate={onCloseMobile} />
              </div>
              <Button
                ref={mobileCloseRef}
                type="button"
                variant="icon"
                onClick={onCloseMobile}
                aria-label="关闭导航"
              >
                <Icon icon={X} size={16} />
              </Button>
            </div>
            <NavigationList
              collapsed={false}
              pathname={pathname}
              onNavigate={onCloseMobile}
            />
          </aside>
        </div>
      ) : null}
    </>
  );
}
