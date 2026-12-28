import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  APP_NAV_GROUPS,
  APP_NAME,
  APP_NAME_EN,
  DEFAULT_AUTHENTICATED_ROUTE,
  FOOTER_HEIGHT,
  FOOTER_IRON_LAW,
  NAV_GROUP_BY_ID,
  NAV_ITEMS,
  SHELL_NO_SIGNAL_TERMS,
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_EXPANDED_WIDTH,
  TOPBAR_HEIGHT,
  TOP_NAV_ITEMS,
  findActiveNavItem,
  findActiveTopNav,
  resolvePageMeta,
} from "../lib/navigation.ts";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));
const PROJECT_DIR = path.join(SRC_DIR, "..");
const WORKBENCH_APP_DIR = path.join(SRC_DIR, "app", "(workbench)");

test("AppShell navigation contains exactly 2 primary-secondary groups and 9 routes", () => {
  assert.deepEqual(
    APP_NAV_GROUPS.map((group) => group.id),
    ["collect", "insight"],
  );
  assert.deepEqual(
    APP_NAV_GROUPS.map((group) => group.label),
    ["Hashtag 采集与统计", "内容洞察参考 (2027)"],
  );
  assert.deepEqual(
    APP_NAV_GROUPS.map((group) => group.items.length),
    [5, 4],
  );
  assert.equal(NAV_ITEMS.length, 9);
  assert.equal(DEFAULT_AUTHENTICATED_ROUTE, "/overview");
  assert.deepEqual(Object.keys(NAV_GROUP_BY_ID), ["collect", "insight"]);
  assert.equal(NAV_GROUP_BY_ID.collect.label, "Hashtag 采集与统计");
  assert.equal(NAV_GROUP_BY_ID.insight.label, "内容洞察参考 (2027)");
  assert.deepEqual(
    NAV_ITEMS.map((item) => item.href),
    [
      "/topic-radar",
      "/overview",
      "/watchlist",
      "/profiles",
      "/sources",
      "/virals",
      "/voc",
      "/briefs",
      "/drafts",
    ],
  );
  assert.deepEqual(
    NAV_ITEMS.map((item) => item.label),
    [
      "Hashtag 词库",
      "词库统计总览",
      "重点监测与日更",
      "品线词根档案",
      "采集连接与额度",
      "热门视频参考",
      "用户痛点原声",
      "选题单",
      "脚本草稿",
    ],
  );
});

test("Powertools v4.0 TOP_NAV_ITEMS has strictly 5 capsule items and covers all 9 unique routes", () => {
  assert.ok(TOP_NAV_ITEMS.length <= 5, "Top-level navigation must have <= 5 items");
  assert.equal(TOP_NAV_ITEMS.length, 5);
  assert.deepEqual(
    TOP_NAV_ITEMS.map((item) => item.id),
    ["overview", "topic-radar", "roots-watch", "insights", "sources"],
  );
  assert.deepEqual(
    TOP_NAV_ITEMS.map((item) => item.label),
    ["总览", "词库", "词根与监测", "内容洞察", "额度"],
  );
  assert.deepEqual(
    TOP_NAV_ITEMS.map((item) => item.href),
    ["/overview", "/topic-radar", "/profiles", "/voc", "/sources"],
  );

  const rootsWatch = TOP_NAV_ITEMS.find((item) => item.id === "roots-watch");
  assert.ok(rootsWatch?.subItems, "roots-watch must define secondary subItems");
  assert.deepEqual(
    rootsWatch.subItems.map((sub) => sub.href),
    ["/profiles", "/watchlist"],
  );

  const insights = TOP_NAV_ITEMS.find((item) => item.id === "insights");
  assert.ok(insights?.subItems, "insights must define secondary subItems");
  assert.deepEqual(
    insights.subItems.map((sub) => sub.href),
    ["/voc", "/virals", "/briefs", "/drafts"],
  );

  const coveredRoutes = new Set<string>();
  for (const item of TOP_NAV_ITEMS) {
    for (const matchPath of item.matches) {
      coveredRoutes.add(matchPath);
    }
    for (const sub of item.subItems ?? []) {
      coveredRoutes.add(sub.href);
    }
  }
  assert.equal(coveredRoutes.size, 9);
  assert.deepEqual(
    [...coveredRoutes].sort(),
    NAV_ITEMS.map((item) => item.href).sort(),
  );

  assert.equal(findActiveTopNav("/overview")?.id, "overview");
  assert.equal(findActiveTopNav("/topic-radar")?.id, "topic-radar");
  assert.equal(findActiveTopNav("/profiles")?.id, "roots-watch");
  assert.equal(findActiveTopNav("/watchlist")?.id, "roots-watch");
  assert.equal(findActiveTopNav("/voc")?.id, "insights");
  assert.equal(findActiveTopNav("/virals")?.id, "insights");
  assert.equal(findActiveTopNav("/briefs")?.id, "insights");
  assert.equal(findActiveTopNav("/drafts")?.id, "insights");
  assert.equal(findActiveTopNav("/sources")?.id, "sources");
});

test("AppShell dimensions match Powertools v4.0 contract (64px topbar / 32px footer)", () => {
  assert.equal(TOPBAR_HEIGHT, 64);
  assert.equal(FOOTER_HEIGHT, 32);
  assert.equal(SIDEBAR_EXPANDED_WIDTH, 240);
  assert.equal(SIDEBAR_COLLAPSED_WIDTH, 64);
  assert.equal(APP_NAME, "欧洲母婴社媒工作台");
  assert.equal(APP_NAME_EN, "Social Trend Workbench");
});

test("footer plain-language note matches verbatim", () => {
  assert.equal(
    FOOTER_IRON_LAW,
    "欧洲母婴社媒选词与脚本工作台 · 平台数据供选词排期参考，发布前请核对当地广告规范",
  );
  const shellSource = readFileSync(
    path.join(SRC_DIR, "components", "shell", "app-shell.tsx"),
    "utf8",
  );
  assert.match(shellSource, /FOOTER_IRON_LAW/);
  assert.match(shellSource, /<footer/);
  assert.match(shellSource, /h-\[32px\]/);
  assert.match(shellSource, /<main\s+id="main"/);
});

test("shellNoSignal forbidden terms do not appear in nav, shell or workbench pages", () => {
  const navStrings = [
    APP_NAME,
    APP_NAME_EN,
    FOOTER_IRON_LAW,
    ...TOP_NAV_ITEMS.flatMap((item) => [
      item.label,
      item.href,
      ...(item.subItems ?? []).flatMap((sub) => [sub.label, sub.href]),
    ]),
    ...APP_NAV_GROUPS.flatMap((group) => [
      group.label,
      ...group.items.flatMap((item) => [
        item.label,
        item.href,
        item.description,
      ]),
    ]),
  ];
  for (const text of navStrings) {
    for (const term of SHELL_NO_SIGNAL_TERMS) {
      assert.equal(
        text.toLowerCase().includes(term.toLowerCase()),
        false,
        `shellNoSignal term "${term}" found in "${text}"`,
      );
    }
  }

  const shellFiles = [
    path.join(SRC_DIR, "components", "shell", "app-shell.tsx"),
    path.join(SRC_DIR, "components", "shell", "top-bar.tsx"),
    path.join(SRC_DIR, "components", "shell", "secondary-subnav.tsx"),
    path.join(SRC_DIR, "components", "shell", "workspace-switcher.tsx"),
    path.join(SRC_DIR, "components", "shell", "boundary-status-badge.tsx"),
  ];
  for (const file of shellFiles) {
    const source = readFileSync(file, "utf8");
    for (const term of SHELL_NO_SIGNAL_TERMS) {
      assert.equal(
        source.toLowerCase().includes(term.toLowerCase()),
        false,
        `shellNoSignal term "${term}" found in ${file}`,
      );
    }
  }

  for (const item of NAV_ITEMS) {
    const pagePath = path.join(
      WORKBENCH_APP_DIR,
      item.href.replace(/^\//, ""),
      "page.tsx",
    );
    assert.equal(
      existsSync(pagePath),
      true,
      `Missing page file for route ${item.href}: ${pagePath}`,
    );
    const source = readFileSync(pagePath, "utf8");
    for (const term of SHELL_NO_SIGNAL_TERMS) {
      assert.equal(
        source.toLowerCase().includes(term.toLowerCase()),
        false,
        `shellNoSignal term "${term}" found in ${pagePath}`,
      );
    }
    assert.equal(
      /<h1[\s>]/.test(source),
      false,
      `Route page must render its unique h1 via PageHeader, not inline <h1>: ${pagePath}`,
    );
  }

  const delegatedWorkbenchFiles = [
    path.join(SRC_DIR, "components", "voc", "voc-workbench.tsx"),
    path.join(SRC_DIR, "components", "virals", "virals-workbench.tsx"),
    path.join(SRC_DIR, "components", "briefs", "briefs-workbench.tsx"),
    path.join(SRC_DIR, "components", "drafts", "drafts-workbench.tsx"),
    path.join(SRC_DIR, "components", "sources", "sources-workbench.tsx"),
  ];
  for (const file of delegatedWorkbenchFiles) {
    const source = readFileSync(file, "utf8");
    for (const term of SHELL_NO_SIGNAL_TERMS) {
      assert.equal(
        source.toLowerCase().includes(term.toLowerCase()),
        false,
        `shellNoSignal term "${term}" found in ${file}`,
      );
    }
  }
});

test("each of the 9 workbench routes renders exactly one PageHeader and no inline h1", () => {
  const routeOwners: ReadonlyArray<{
    route: string;
    ownerFile: string;
    pageFile?: string;
    componentName?: string;
  }> = [
    {
      route: "/topic-radar",
      ownerFile: path.join(WORKBENCH_APP_DIR, "topic-radar", "page.tsx"),
    },
    {
      route: "/overview",
      ownerFile: path.join(WORKBENCH_APP_DIR, "overview", "page.tsx"),
    },
    {
      route: "/watchlist",
      ownerFile: path.join(WORKBENCH_APP_DIR, "watchlist", "page.tsx"),
    },
    {
      route: "/profiles",
      ownerFile: path.join(WORKBENCH_APP_DIR, "profiles", "page.tsx"),
    },
    {
      route: "/sources",
      ownerFile: path.join(SRC_DIR, "components", "sources", "sources-workbench.tsx"),
      pageFile: path.join(WORKBENCH_APP_DIR, "sources", "page.tsx"),
      componentName: "SourcesWorkbench",
    },
    {
      route: "/virals",
      ownerFile: path.join(SRC_DIR, "components", "virals", "virals-workbench.tsx"),
      pageFile: path.join(WORKBENCH_APP_DIR, "virals", "page.tsx"),
      componentName: "ViralsWorkbench",
    },
    {
      route: "/voc",
      ownerFile: path.join(SRC_DIR, "components", "voc", "voc-workbench.tsx"),
      pageFile: path.join(WORKBENCH_APP_DIR, "voc", "page.tsx"),
      componentName: "VocWorkbench",
    },
    {
      route: "/briefs",
      ownerFile: path.join(SRC_DIR, "components", "briefs", "briefs-workbench.tsx"),
      pageFile: path.join(WORKBENCH_APP_DIR, "briefs", "page.tsx"),
      componentName: "BriefsWorkbench",
    },
    {
      route: "/drafts",
      ownerFile: path.join(SRC_DIR, "components", "drafts", "drafts-workbench.tsx"),
      pageFile: path.join(WORKBENCH_APP_DIR, "drafts", "page.tsx"),
      componentName: "DraftsWorkbench",
    },
  ];

  assert.deepEqual(
    routeOwners.map((entry) => entry.route),
    NAV_ITEMS.map((item) => item.href),
  );

  for (const entry of routeOwners) {
    const source = readFileSync(entry.ownerFile, "utf8");
    const pageHeaderMatches = source.match(/<PageHeader\b/g) ?? [];
    assert.equal(
      pageHeaderMatches.length,
      1,
      `Route ${entry.route} must render exactly one PageHeader in ${entry.ownerFile}`,
    );
    assert.equal(
      /<h1[\s>]/.test(source),
      false,
      `Route ${entry.route} must not render inline <h1> in ${entry.ownerFile}`,
    );
    if (entry.pageFile && entry.componentName) {
      assert.equal(
        existsSync(entry.pageFile),
        true,
        `Missing route page wrapper: ${entry.pageFile}`,
      );
      const pageSource = readFileSync(entry.pageFile, "utf8");
      assert.match(pageSource, new RegExp(entry.componentName));
      assert.match(pageSource, new RegExp(`<${entry.componentName}\\b`));
    }
  }
});

test("PageHeader is the sole h1 source and AppShell uses 64px topbar without 240px sidebar", () => {
  const pageHeaderSource = readFileSync(
    path.join(SRC_DIR, "components", "ui", "page-header.tsx"),
    "utf8",
  );
  assert.match(pageHeaderSource, /<h1(?:\s+[^>]*)?>\{title\}<\/h1>/);

  const shellSource = readFileSync(
    path.join(SRC_DIR, "components", "shell", "app-shell.tsx"),
    "utf8",
  );
  assert.equal(/<Sidebar\b/.test(shellSource), false, "AppShell must not mount 240px Sidebar");
  assert.equal(
    /lg:pl-\[240px\]|pl-\[240px\]/.test(shellSource),
    false,
    "AppShell must not reserve 240px left sidebar padding",
  );
  assert.match(shellSource, /SecondarySubnav/);
  assert.equal(/<h1[\s>]/.test(shellSource), false);
});

test("top bar wires 64px capsule nav, theme/density toggles, refresh, workspace switching and logout", () => {
  const switcherSource = readFileSync(
    path.join(SRC_DIR, "components", "shell", "workspace-switcher.tsx"),
    "utf8",
  );
  assert.match(switcherSource, /fetchWorkspaces/);
  assert.match(switcherSource, /activateWorkspace/);
  assert.match(switcherSource, /invalidateQueries/);
  assert.match(switcherSource, /formatWorkspaceDisplayName/);
  assert.match(switcherSource, /Momcozy 欧洲母婴/);
  assert.equal(/<select[\s>]/.test(switcherSource), false);
  assert.equal(switcherSource.includes("max-w-[170px]"), false);

  const badgeSource = readFileSync(
    path.join(SRC_DIR, "components", "shell", "boundary-status-badge.tsx"),
    "utf8",
  );
  assert.match(badgeSource, /fetchTopicRadarMeta/);
  assert.match(badgeSource, /实网通道已连接/);
  assert.equal(badgeSource.includes("实时采集中"), false);
  assert.match(badgeSource, /示例数据模式/);
  assert.equal(badgeSource.includes("离线夹具"), false);
  assert.equal(badgeSource.includes("provider=offline"), false);

  const topBarSource = readFileSync(
    path.join(SRC_DIR, "components", "shell", "top-bar.tsx"),
    "utf8",
  );
  assert.match(topBarSource, /h-\[64px\]/);
  assert.match(topBarSource, /SpringSegmentedTabs/);
  assert.match(topBarSource, /TOP_NAV_ITEMS/);
  assert.match(topBarSource, /logout/);
  assert.match(topBarSource, /invalidateQueries/);
  assert.match(topBarSource, /WorkspaceSwitcher/);
  assert.match(topBarSource, /BoundaryStatusBadge/);
  assert.equal(/<h1[\s>]/.test(topBarSource), false);

  const subnavSource = readFileSync(
    path.join(SRC_DIR, "components", "shell", "secondary-subnav.tsx"),
    "utf8",
  );
  assert.match(subnavSource, /SpringSegmentedTabs/);
  assert.match(subnavSource, /subItems/);
});

test("active navigation uses longest prefix match and breadcrumb mapping", () => {
  assert.equal(findActiveNavItem("/overview")?.href, "/overview");
  assert.equal(findActiveNavItem("/topic-radar")?.href, "/topic-radar");
  assert.equal(findActiveNavItem("/topic-radar/detail")?.href, "/topic-radar");
  assert.equal(findActiveNavItem("/topic-radar-archive"), null);
  assert.equal(findActiveNavItem("/unknown"), null);

  const draftsMeta = resolvePageMeta("/drafts");
  assert.equal(draftsMeta.group?.label, "内容洞察参考 (2027)");
  assert.equal(draftsMeta.item?.label, "脚本草稿");

  const overviewMeta = resolvePageMeta("/overview");
  assert.equal(overviewMeta.group?.label, "Hashtag 采集与统计");
  assert.equal(overviewMeta.item?.label, "词库统计总览");

  const topicRadarMeta = resolvePageMeta("/topic-radar");
  assert.equal(topicRadarMeta.item?.label, "Hashtag 词库");
});

test("login page uses light analytics sys and seed hint without hardcoded credentials", () => {
  const loginPageSource = readFileSync(
    path.join(SRC_DIR, "app", "login", "page.tsx"),
    "utf8",
  );
  assert.match(loginPageSource, /\u003cLoginForm\b/);
  assert.match(loginPageSource, /登录后默认进入词库统计总览/);
  assert.equal(loginPageSource.includes("登录后默认进入今日待办"), false);
  assert.match(loginPageSource, /searchParams:\s*Promise/);
  assert.match(loginPageSource, /await searchParams/);
  assert.match(loginPageSource, /process\.env\.NODE_ENV\s*===\s*"development"/);
  assert.match(
    loginPageSource,
    /process\.env\.NEXT_PUBLIC_SHOW_DEV_HINTS\s*===\s*"true"/,
  );
  assert.match(loginPageSource, /\.\/scripts\/seed-topic-radar\.sh/);
  assert.match(loginPageSource, /已启用会话安全保护 · 如需开通账号请联系管理员/);
  assert.equal(loginPageSource.includes("topic-radar-demo@example.com"), false);

  const loginFormSource = readFileSync(
    path.join(SRC_DIR, "components", "login", "login-form.tsx"),
    "utf8",
  );
  assert.match(loginFormSource, /await login\(/);
  assert.match(loginFormSource, /resolveSafeNextPath/);
  assert.equal(/useState\(["'][^"']+["']\)/.test(loginFormSource), false);
});

test("next.config.ts keeps standalone output and delegates /api proxy to runtime route handler", () => {
  const configSource = readFileSync(
    path.join(PROJECT_DIR, "next.config.ts"),
    "utf8",
  );
  assert.match(configSource, /output:\s*"standalone"/);
  assert.doesNotMatch(configSource, /source:\s*"\/api\/:path\*"/);
  assert.doesNotMatch(configSource, /API_INTERNAL_URL/);
  assert.doesNotMatch(configSource, /rewrites\s*\(/);
  assert.equal(
    existsSync(path.join(PROJECT_DIR, "package-lock.json")),
    false,
  );

  const proxyRoutePath = path.join(
    PROJECT_DIR,
    "src",
    "app",
    "api",
    "[...path]",
    "route.ts",
  );
  assert.equal(
    existsSync(proxyRoutePath),
    true,
    `Missing runtime API proxy route: ${proxyRoutePath}`,
  );
  const proxySource = readFileSync(proxyRoutePath, "utf8");
  assert.match(proxySource, /process\.env\.API_INTERNAL_URL/);
  assert.match(proxySource, /process\.env\.NEXT_PUBLIC_API_URL/);
  assert.match(proxySource, /export\s+const\s+dynamic\s*=\s*"force-dynamic"/);
  assert.match(proxySource, /export\s+const\s+runtime\s*=\s*"nodejs"/);
});
