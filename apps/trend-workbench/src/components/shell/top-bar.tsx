"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, LogOut, Menu, User } from "lucide-react";
import {
  fetchAuthSession,
  logout,
  type AuthSession,
} from "@/lib/api/auth";
import { getErrorMessage } from "@/lib/api-client";
import { APP_NAME, resolvePageMeta } from "@/lib/navigation";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { BoundaryStatusBadge } from "@/components/shell/boundary-status-badge";
import { WorkspaceSwitcher } from "@/components/shell/workspace-switcher";

export type TopBarProps = Readonly<{
  pathname: string;
  mobileOpen: boolean;
  onOpenMobile: () => void;
}>;

export function TopBar({ pathname, mobileOpen, onOpenMobile }: TopBarProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { group, item } = resolvePageMeta(pathname);
  const [logoutError, setLogoutError] = useState<string | null>(null);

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

  const userName = sessionQuery.data?.user.name ?? "账号未读取";
  const sessionError = sessionQuery.isError
    ? "当前账号信息读取失败，这不代表会话失效"
    : null;

  return (
    <header className="sticky top-0 z-20 flex h-[56px] shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--canvas)] px-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-2">
        <Button
          type="button"
          variant="icon"
          className="lg:hidden"
          aria-label="打开主导航"
          aria-expanded={mobileOpen}
          onClick={onOpenMobile}
        >
          <Icon icon={Menu} size={18} />
        </Button>

        <nav
          aria-label="面包屑"
          className="flex min-w-0 items-center gap-1.5 text-[13px] leading-[18px]"
        >
          {group ? (
            <>
              <span className="hidden text-[var(--text-muted)] sm:inline">
                {group.label}
              </span>
              <Icon
                icon={ChevronRight}
                size={14}
                className="hidden shrink-0 text-[var(--text-muted)] sm:inline"
              />
            </>
          ) : null}
          <span
            className="truncate font-medium text-[var(--text-primary)]"
            aria-current="page"
          >
            {item?.label ?? APP_NAME}
          </span>
        </nav>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <div className="hidden md:flex">
          <BoundaryStatusBadge />
        </div>

        <WorkspaceSwitcher />

        <span className="hidden items-center gap-1.5 border-l border-[var(--border-hairline)] pl-2 text-[13px] leading-[18px] text-[var(--text-secondary)] sm:inline-flex">
          <Icon icon={User} size={14} />
          <span className="max-w-[140px] truncate" title={userName}>
            {userName}
          </span>
        </span>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={handleLogout}
          disabled={logoutMutation.isPending}
          aria-label="退出登录"
          title={logoutError ?? sessionError ?? "退出当前账号"}
        >
          <Icon icon={LogOut} size={14} />
          <span className="hidden md:inline">
            {logoutMutation.isPending ? "退出中" : "退出"}
          </span>
        </Button>
      </div>
    </header>
  );
}
