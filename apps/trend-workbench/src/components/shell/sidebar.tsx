"use client";

export type SidebarProps = Readonly<{
  collapsed?: boolean;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  onToggleCollapsed?: () => void;
}>;

/**
 * v4.0 Powertools Craft 已由 64px 顶栏五项胶囊导航取代侧边栏。
 * 保留空实现导出仅用于避免旧引用路径中断。
 */
export function Sidebar(_props: SidebarProps) {
  return null;
}
