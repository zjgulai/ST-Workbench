/**
 * 起势 · 内容趋势观星台 导航与壳层常量（纯数据模块，零运行时依赖）。
 * 严格遵守 docs/design/DESIGN-social-trend-workbench.md 与 shellNoSignal 禁词约束。
 */

export const APP_NAME = "起势 · 内容趋势观星台";
export const APP_NAME_EN = "Social Trend Workbench";
export const APP_BRAND_NAME = APP_NAME;

export const FOOTER_IRON_LAW =
  "证据边界铁律：离线夹具与受限样本不等于全网真相 · 机器输出趋势判据与多身份草稿，最终选题与发布须经人工拍板";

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

export type NavGroupId = "observe" | "create" | "govern";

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
    id: "observe",
    label: "趋势观星",
    items: [
      {
        id: "overview",
        label: "今日起势",
        href: "/overview",
        group: "observe",
        icon: "telescope",
        description: "当前工作区趋势总览与人工待拍板队列",
      },
      {
        id: "topic-radar",
        label: "话题雷达",
        href: "/topic-radar",
        group: "observe",
        icon: "radar",
        description: "欧洲六语种、六品类线与三平台话题热度",
      },
      {
        id: "virals",
        label: "爆款拆解",
        href: "/virals",
        group: "observe",
        icon: "flame",
        description: "爆款视频母题、机制族与可复刻性拆解",
      },
      {
        id: "voc",
        label: "评论洞察",
        href: "/voc",
        group: "observe",
        icon: "messages",
        description: "真实评论语义、四类框架计数账本与证据评级",
      },
    ],
  },
  {
    id: "create",
    label: "内容策源",
    items: [
      {
        id: "briefs",
        label: "选题简报",
        href: "/briefs",
        group: "create",
        icon: "clipboard",
        description: "将趋势判据、爆款机制与评论需求收敛为选题简报",
      },
      {
        id: "drafts",
        label: "多身份草稿",
        href: "/drafts",
        group: "create",
        icon: "pen-line",
        description: "素人号与品牌官号多稿对比及事实与披露隔离标注",
      },
      {
        id: "profiles",
        label: "产品档案",
        href: "/profiles",
        group: "create",
        icon: "package",
        description: "管理目标市场产品档案与原生语种词素",
      },
    ],
  },
  {
    id: "govern",
    label: "采集治理",
    items: [
      {
        id: "watchlist",
        label: "重点监测与调度",
        href: "/watchlist",
        group: "govern",
        icon: "list-checks",
        description: "重点监测话题状态、自动更新与最近运行状态",
      },
      {
        id: "sources",
        label: "数据源与能力边界",
        href: "/sources",
        group: "govern",
        icon: "database",
        description: "各平台数据源可用状态、五态边界与新鲜度",
      },
    ],
  },
] as const;

export const NAV_ITEMS: readonly NavItem[] = APP_NAV_GROUPS.flatMap(
  (group) => group.items,
);

export const NAV_GROUP_BY_ID: Readonly<Record<NavGroupId, NavGroup>> = {
  observe: APP_NAV_GROUPS[0],
  create: APP_NAV_GROUPS[1],
  govern: APP_NAV_GROUPS[2],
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
