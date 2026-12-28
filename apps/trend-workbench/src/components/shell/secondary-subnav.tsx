"use client";

import { useMemo } from "react";
import { findActiveNavItem, findActiveTopNav } from "@/lib/navigation";
import {
  SpringSegmentedTabs,
  type SegmentedTabItem,
} from "@/components/ui/SpringSegmentedTabs";

export type SecondarySubnavProps = Readonly<{
  pathname: string;
}>;

/**
 * 当处于聚合入口（词根与监测、内容洞察）时，在顶栏下方自动渲染二级胶囊切换条，
 * 确保全部 9 条业务路由保持一键直达且零嵌套卡片边框。
 */
export function SecondarySubnav({ pathname }: SecondarySubnavProps) {
  const activeTop = findActiveTopNav(pathname);
  const activeNav = findActiveNavItem(pathname);

  const items = useMemo<readonly SegmentedTabItem[]>(() => {
    if (!activeTop?.subItems || activeTop.subItems.length === 0) return [];
    return activeTop.subItems.map((sub) => ({
      id: sub.id,
      label: sub.label,
      href: sub.href,
    }));
  }, [activeTop]);

  if (!activeTop || items.length === 0) return null;

  const activeId =
    activeTop.subItems?.find((sub) => sub.href === activeNav?.href)?.id ??
    activeTop.subItems?.[0]?.id ??
    "";

  return (
    <div className="mx-auto flex w-full max-w-[1360px] items-center justify-between gap-3 px-4 pt-2 pb-0 sm:px-6 lg:px-8">
      <SpringSegmentedTabs
        items={items}
        value={activeId}
        size="sm"
        ariaLabel={`${activeTop.label}二级导航`}
      />
    </div>
  );
}
