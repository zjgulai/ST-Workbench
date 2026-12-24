/**
 * 欧洲母婴社媒工作台 导航与壳层常量（纯数据模块，零运行时依赖）。
 * 严格遵守 shellNoSignal 禁词约束与业务化界面文案规范。
 */

export const APP_NAME = "欧洲母婴社媒工作台";
export const APP_NAME_EN = "Social Trend Workbench";
export const APP_BRAND_NAME = APP_NAME;

export const FOOTER_IRON_LAW =
  "欧洲母婴社媒选词与脚本工作台 · 平台数据供选词排期参考，发布前请核对当地广告规范";

export const DEFAULT_AUTHENTICATED_ROUTE = "/overview";
export const LOGIN_ROUTE = "/login";

export const SIDEBAR_EXPANDED_WIDTH = 240;
export const SIDEBAR_COLLAPSED_WIDTH = 64;
export const TOPBAR_HEIGHT = 56;
export const FOOTER_HEIGHT = 32;

/** shellNoSignal：壳层与导航文案禁止出现营销噪声、假实时与运维台旧称。 */
export const SHELL_NO_SIGNAL_TERMS = [
  "dashboard",
  "Dashboard",
  "驾驶舱",
  "数据大盘",
  "大盘",
  "全网热点",
  "爆款神器",
  "一键生成",
  "AI 驱动",
  "智能赋能",
  "赋能",
  "实时监控",
  "全自动发布",
] as const;

export type NavIconName =
  | "telescope"
  | "radar"
  | "flame"
  | "messages"
  | "clipboard"
  | "pen-line"
  | "package"
  | "list-checks"
  | "database";

export type NavGroupId = "collect" | "insight";

export type NavItem = Readonly<{
  id: string;
  label: string;
  href: string;
  group: NavGroupId;
  icon: NavIconName;
  description: string;
}>;

export type NavGroup = Readonly<{
  id: NavGroupId;
  label: string;
  items: readonly NavItem[];
}>;

export const APP_NAV_GROUPS: readonly NavGroup[] = [
  {
    id: "collect",
    label: "Hashtag 采集与统计",
    items: [
      {
        id: "topic-radar",
        label: "Hashtag 词库",
        href: "/topic-radar",
        group: "collect",
        icon: "radar",
        description: "按国家、品类和平台查看欧洲热门 Hashtag 与搜索热度",
      },
      {
        id: "overview",
        label: "词库统计总览",
        href: "/overview",
        group: "collect",
        icon: "telescope",
        description: "汇总词库保留、重点监测、待 MC 筛选与近期上升标签",
      },
      {
        id: "watchlist",
        label: "重点监测与日更",
        href: "/watchlist",
        group: "collect",
        icon: "list-checks",
        description: "设置重点监测标签的日更计划，并查看最近一次更新时间",
      },
      {
        id: "profiles",
        label: "品线词根档案",
        href: "/profiles",
        group: "collect",
        icon: "package",
        description: "按 5 大品线与 15 细分品类维护各国母语词根与表达习惯",
      },
      {
        id: "sources",
        label: "采集连接与额度",
        href: "/sources",
        group: "collect",
        icon: "database",
        description: "查看各采集连接状态、更新额度与最近采集时间",
      },
    ],
  },
  {
    id: "insight",
    label: "内容洞察参考 (2027)",
    items: [
      {
        id: "virals",
        label: "热门视频参考",
        href: "/virals",
        group: "insight",
        icon: "flame",
        description: "查看欧洲热门母婴视频的拍摄形式、切入角度与可借鉴做法",
      },
      {
        id: "voc",
        label: "用户痛点原声",
        href: "/voc",
        group: "insight",
        icon: "messages",
        description: "按场景整理欧洲妈妈的真实评论、常见抱怨与关注点",
      },
      {
        id: "briefs",
        label: "选题单",
        href: "/briefs",
        group: "insight",
        icon: "clipboard",
        description: "把词库趋势和用户痛点整理成可执行的选词与选题清单",
      },
      {
        id: "drafts",
        label: "脚本草稿",
        href: "/drafts",
        group: "insight",
        icon: "pen-line",
        description: "为普通用户分享和品牌官方账号分别准备短视频口播脚本",
      },
    ],
  },
] as const;

export const NAV_ITEMS: readonly NavItem[] = APP_NAV_GROUPS.flatMap(
  (group) => group.items,
);

export const NAV_GROUP_BY_ID: Readonly<Record<NavGroupId, NavGroup>> = {
  collect: APP_NAV_GROUPS[0],
  insight: APP_NAV_GROUPS[1],
};

/** 最长前缀精确匹配当前导航项。 */
export function findActiveNavItem(pathname: string): NavItem | null {
  const normalized = pathname.split("?")[0]?.split("#")[0] || "/";
  let best: NavItem | null = null;
  for (const item of NAV_ITEMS) {
    const matched =
      normalized === item.href ||
      normalized === `${item.href}/` ||
      normalized.startsWith(`${item.href}/`);
    if (matched && (!best || item.href.length > best.href.length)) {
      best = item;
    }
  }
  return best;
}

export function resolvePageMeta(pathname: string): {
  group: NavGroup | null;
  item: NavItem | null;
} {
  const item = findActiveNavItem(pathname);
  if (!item) return { group: null, item: null };
  const group = APP_NAV_GROUPS.find((entry) => entry.id === item.group) || null;
  return { group, item };
}
