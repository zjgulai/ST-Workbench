/**
 * 全局指令面板（Cmd+K / Ctrl+K）与键盘快捷键速查表（?）纯逻辑模块。
 * 零运行时 DOM 强依赖，可直接被单元测试与前端组件共同复用。
 */

export type CommandPaletteGroupId = "pages" | "markets" | "actions";

export type CommandPaletteActionId =
  | "toggle-theme"
  | "toggle-density"
  | "refresh-page"
  | "open-shortcuts";

export type CommandPaletteIconKind = "route" | "globe" | "action";

export type CommandPaletteItem = Readonly<{
  id: string;
  group: CommandPaletteGroupId;
  groupLabel: string;
  label: string;
  description: string;
  href?: string;
  action?: CommandPaletteActionId;
  keywords: readonly string[];
  shortcut?: string;
  icon: CommandPaletteIconKind;
}>;

export type ShortcutCheatSheetEntry = Readonly<{
  keys: readonly string[];
  label: string;
}>;

export type ShortcutCheatSheetGroup = Readonly<{
  id: string;
  title: string;
  items: readonly ShortcutCheatSheetEntry[];
}>;

export const COMMAND_PALETTE_ITEMS: readonly CommandPaletteItem[] = [
  // 1. 页面与子视图直达 (11 items)
  {
    id: "route-overview",
    group: "pages",
    groupLabel: "页面与子视图直达",
    label: "总览 · 词库统计总览",
    description: "查看词库保留规模、重点监测进度与上升标签汇总",
    href: "/overview",
    keywords: ["overview", "总览", "词库统计总览", "汇总", "首页"],
    icon: "route",
  },
  {
    id: "route-topic-radar",
    group: "pages",
    groupLabel: "页面与子视图直达",
    label: "词库地图 · Hashtag 词库",
    description: "按市场、品线和社媒平台筛选欧洲热门 Hashtag",
    href: "/topic-radar",
    keywords: ["topic-radar", "词库", "词库地图", "hashtag", "标签"],
    icon: "route",
  },
  {
    id: "route-candidates",
    group: "pages",
    groupLabel: "页面与子视图直达",
    label: "待 MC 筛选",
    description: "使用键盘快速分拣新挖掘与导入的候选 Hashtag",
    href: "/topic-radar?view=candidates",
    keywords: ["candidates", "待筛选", "mc", "候选池", "分拣"],
    icon: "route",
  },
  {
    id: "route-analytics",
    group: "pages",
    groupLabel: "页面与子视图直达",
    label: "品线全景统计",
    description: "查看 6 国品线覆盖矩阵、渠道分布与词库结构",
    href: "/topic-radar?view=analytics",
    keywords: ["analytics", "品线", "全景", "统计", "覆盖矩阵"],
    icon: "route",
  },
  {
    id: "route-profiles",
    group: "pages",
    groupLabel: "页面与子视图直达",
    label: "品线词根档案",
    description: "维护 5 大品线与欧洲各国母语词根、人群和痛点",
    href: "/profiles",
    keywords: ["profiles", "品线词根档案", "词根", "档案", "母语"],
    icon: "route",
  },
  {
    id: "route-watchlist",
    group: "pages",
    groupLabel: "页面与子视图直达",
    label: "重点监测与日更",
    description: "管理每日定时更新词条、鲜度窗口与分批补采",
    href: "/watchlist",
    keywords: ["watchlist", "重点监测", "日更", "定时更新", "补采"],
    icon: "route",
  },
  {
    id: "route-voc",
    group: "pages",
    groupLabel: "页面与子视图直达",
    label: "用户痛点原声",
    description: "按场景查阅欧洲母婴用户的真实评论与关注点",
    href: "/voc",
    keywords: ["voc", "用户痛点原声", "痛点", "原声", "评论"],
    icon: "route",
  },
  {
    id: "route-virals",
    group: "pages",
    groupLabel: "页面与子视图直达",
    label: "热门视频拍法",
    description: "查看欧洲母婴热门短视频的拍摄结构与切入角度",
    href: "/virals",
    keywords: ["virals", "热门视频", "拍法", "短视频", "参考"],
    icon: "route",
  },
  {
    id: "route-briefs",
    group: "pages",
    groupLabel: "页面与子视图直达",
    label: "选题单",
    description: "将词库趋势与用户原声整理为可执行的选题清单",
    href: "/briefs",
    keywords: ["briefs", "选题单", "选题", "排期"],
    icon: "route",
  },
  {
    id: "route-drafts",
    group: "pages",
    groupLabel: "页面与子视图直达",
    label: "脚本草稿",
    description: "编辑与导出达人分享及品牌官方口播脚本草稿",
    href: "/drafts",
    keywords: ["drafts", "脚本草稿", "脚本", "草稿", "口播"],
    icon: "route",
  },
  {
    id: "route-sources",
    group: "pages",
    groupLabel: "页面与子视图直达",
    label: "额度看板 · 数据连接与今日额度",
    description: "查看各社媒连接状态、今日配额消耗与服务健康",
    href: "/sources",
    keywords: ["sources", "额度", "额度看板", "数据连接", "配额"],
    icon: "route",
  },

  // 2. 欧洲分站词库视图 (7 items)
  {
    id: "market-uk",
    group: "markets",
    groupLabel: "欧洲分站词库视图",
    label: "切换到 UK 词库视图",
    description: "直达英国站 Hashtag 词库与原生热度视图",
    href: "/topic-radar?preset=UK",
    keywords: ["uk", "英国", "en-gb", "preset", "分站"],
    icon: "globe",
  },
  {
    id: "market-fr",
    group: "markets",
    groupLabel: "欧洲分站词库视图",
    label: "切换到 FR 词库视图",
    description: "直达法国站 Hashtag 词库与原生热度视图",
    href: "/topic-radar?preset=FR",
    keywords: ["fr", "法国", "fr-fr", "preset", "分站"],
    icon: "globe",
  },
  {
    id: "market-de",
    group: "markets",
    groupLabel: "欧洲分站词库视图",
    label: "切换到 DE 词库视图",
    description: "直达德国站 Hashtag 词库与原生热度视图",
    href: "/topic-radar?preset=DE",
    keywords: ["de", "德国", "de-de", "preset", "分站"],
    icon: "globe",
  },
  {
    id: "market-it",
    group: "markets",
    groupLabel: "欧洲分站词库视图",
    label: "切换到 IT 词库视图",
    description: "直达意大利站 Hashtag 词库与原生热度视图",
    href: "/topic-radar?preset=IT",
    keywords: ["it", "意大利", "it-it", "preset", "分站"],
    icon: "globe",
  },
  {
    id: "market-es",
    group: "markets",
    groupLabel: "欧洲分站词库视图",
    label: "切换到 ES 词库视图",
    description: "直达西班牙站 Hashtag 词库与原生热度视图",
    href: "/topic-radar?preset=ES",
    keywords: ["es", "西班牙", "es-es", "preset", "分站"],
    icon: "globe",
  },
  {
    id: "market-pl",
    group: "markets",
    groupLabel: "欧洲分站词库视图",
    label: "切换到 PL 词库视图",
    description: "直达波兰站 Hashtag 词库与原生热度视图",
    href: "/topic-radar?preset=PL",
    keywords: ["pl", "波兰", "pl-pl", "preset", "分站"],
    icon: "globe",
  },
  {
    id: "market-global",
    group: "markets",
    groupLabel: "欧洲分站词库视图",
    label: "切换到 Global 词库视图",
    description: "直达全球通用母婴 Hashtag 词库视图",
    href: "/topic-radar?preset=Global",
    keywords: ["global", "全球", "preset", "分站"],
    icon: "globe",
  },

  // 3. 高频工作台动作 (5 items)
  {
    id: "action-seo-import",
    group: "actions",
    groupLabel: "高频工作台动作",
    label: "从飞书 SEO 词表生成标签",
    description: "打开 SEO 词表粘贴解析与三档采集确认窗口",
    href: "/topic-radar?action=seo-import",
    keywords: ["seo", "飞书", "词表", "生成标签", "导入"],
    icon: "action",
  },
  {
    id: "action-toggle-theme",
    group: "actions",
    groupLabel: "高频工作台动作",
    label: "切换浅色 / 深色主题",
    description: "在浅色日间与深色暗夜外观之间即时切换",
    action: "toggle-theme",
    keywords: ["theme", "主题", "浅色", "深色", "dark", "light"],
    icon: "action",
  },
  {
    id: "action-toggle-density",
    group: "actions",
    groupLabel: "高频工作台动作",
    label: "切换舒适 / 紧凑密度",
    description: "调整表格行高与卡片留白密度",
    action: "toggle-density",
    keywords: ["density", "密度", "舒适", "紧凑", "compact", "comfortable"],
    icon: "action",
  },
  {
    id: "action-refresh-page",
    group: "actions",
    groupLabel: "高频工作台动作",
    label: "刷新当前页实时数据",
    description: "重新拉取当前页面全部活跃数据并更新刷新时间",
    action: "refresh-page",
    keywords: ["refresh", "刷新", "实时数据", "同步"],
    icon: "action",
  },
  {
    id: "action-open-shortcuts",
    group: "actions",
    groupLabel: "高频工作台动作",
    label: "查看键盘快捷键速查表",
    description: "查看全局导航、面板切换与候选池快捷键清单",
    action: "open-shortcuts",
    shortcut: "?",
    keywords: ["shortcuts", "快捷键", "键盘", "速查表", "?"],
    icon: "action",
  },
] as const;

export const SHORTCUT_CHEAT_SHEET_GROUPS: readonly ShortcutCheatSheetGroup[] = [
  {
    id: "global",
    title: "全局效率",
    items: [
      { keys: ["⌘K", "Ctrl+K"], label: "打开或关闭全局指令面板" },
      { keys: ["?"], label: "打开或关闭键盘快捷键速查表" },
      { keys: ["Esc"], label: "关闭当前弹窗或抽屉并归还焦点" },
    ],
  },
  {
    id: "palette",
    title: "指令面板导航",
    items: [
      { keys: ["Up", "Down"], label: "在筛选结果中上下循环移动选中项" },
      { keys: ["Enter"], label: "立即执行或跳转到当前选中项" },
    ],
  },
  {
    id: "triage",
    title: "待 MC 筛选候选池",
    items: [
      { keys: ["J", "K"], label: "向下或向上移动当前焦点词条" },
      { keys: ["1"], label: "保留并加入重点监测" },
      { keys: ["2"], label: "仅保留到词库" },
      { keys: ["3"], label: "剔除归档（5 秒内支持撤销）" },
      { keys: ["Z"], label: "撤销最近一次剔除操作" },
    ],
  },
] as const;

function isSubsequenceMatch(needle: string, haystack: string): boolean {
  if (needle.length === 0) return true;
  let pos = 0;
  for (let i = 0; i < haystack.length && pos < needle.length; i += 1) {
    if (haystack[i] === needle[pos]) {
      pos += 1;
    }
  }
  return pos === needle.length;
}

function scoreItemForTokens(
  item: CommandPaletteItem,
  tokens: readonly string[],
): number {
  const labelLower = item.label.toLowerCase();
  const hrefLower = (item.href ?? "").toLowerCase();
  const keywordJoined = item.keywords.join(" ").toLowerCase();
  const descLower = item.description.toLowerCase();
  const groupLower = item.groupLabel.toLowerCase();
  const primaryHaystack = `${labelLower} ${keywordJoined} ${hrefLower}`;

  let totalScore = 0;
  for (const token of tokens) {
    if (labelLower.startsWith(token)) {
      totalScore += 100;
    } else if (labelLower.includes(token)) {
      totalScore += 80;
    } else if (
      item.keywords.some((kw) => kw.toLowerCase() === token)
    ) {
      totalScore += 75;
    } else if (keywordJoined.includes(token) || hrefLower.includes(token)) {
      totalScore += 60;
    } else if (descLower.includes(token) || groupLower.includes(token)) {
      totalScore += 40;
    } else if (
      /^[a-z0-9/_-]+$/i.test(token) &&
      isSubsequenceMatch(token, primaryHaystack)
    ) {
      totalScore += 20;
    } else {
      return -1;
    }
  }
  return totalScore;
}

export function filterCommandPaletteItems(
  items: readonly CommandPaletteItem[],
  query: string,
): CommandPaletteItem[] {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) return [...items];
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [...items];

  const scored: { item: CommandPaletteItem; score: number; index: number }[] =
    [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    const score = scoreItemForTokens(item, tokens);
    if (score > 0) {
      scored.push({ item, score, index });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.item);
}

export function moveActiveIndex(
  current: number,
  count: number,
  delta: number,
): number {
  if (!Number.isFinite(count) || count <= 0) return -1;
  const safeCount = Math.floor(count);
  const safeDelta = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  if (!Number.isFinite(current) || current < 0 || current >= safeCount) {
    return safeDelta >= 0 ? 0 : safeCount - 1;
  }
  return (((Math.trunc(current) + safeDelta) % safeCount) + safeCount) % safeCount;
}

type EditableLikeTarget = {
  tagName?: unknown;
  isContentEditable?: unknown;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
};

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const candidate = target as EditableLikeTarget;
  const tagName =
    typeof candidate.tagName === "string"
      ? candidate.tagName.toUpperCase()
      : "";
  if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT") {
    return true;
  }
  if (candidate.isContentEditable === true) return true;
  if (typeof candidate.getAttribute === "function") {
    const attr = candidate.getAttribute("contenteditable");
    if (attr === "" || attr === "true" || attr === "plaintext-only") {
      return true;
    }
  }
  if (typeof candidate.closest === "function") {
    if (
      candidate.closest(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"]',
      )
    ) {
      return true;
    }
  }
  return false;
}
