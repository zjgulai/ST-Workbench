"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { FOOTER_IRON_LAW } from "@/lib/navigation";
import { useScrollMemory } from "@/lib/interaction/useScrollAndFocusMemory";
import { TopBar } from "@/components/shell/top-bar";
import { SecondarySubnav } from "@/components/shell/secondary-subnav";

export type AppShellProps = Readonly<{
  children: ReactNode;
}>;

/**
 * v4.0 Powertools Craft 全宽壳层：
 * - 移除 240px 常驻侧边栏
 * - 64px 吸顶顶栏 + 5 项弹簧胶囊导航
 * - 聚合模块自动渲染二级胶囊切换条，保留全部 9 条业务路由一键直达
 */
export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname() || "/overview";
  useScrollMemory(pathname);

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-[6px] focus:border focus:border-[var(--border-focus)] focus:bg-[var(--bg-canvas)] focus:px-3 focus:py-2 focus:text-[13px] focus:text-[var(--brand-primary)]"
      >
        跳转到主内容
      </a>

      <TopBar pathname={pathname} />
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
    </div>
  );
}
