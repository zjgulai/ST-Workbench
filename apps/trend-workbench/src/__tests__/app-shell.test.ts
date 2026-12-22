import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  APP_NAV_GROUPS,
  APP_NAME,
  APP_NAME_EN,
  FOOTER_HEIGHT,
  FOOTER_IRON_LAW,
  NAV_ITEMS,
  SHELL_NO_SIGNAL_TERMS,
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_EXPANDED_WIDTH,
  TOPBAR_HEIGHT,
  findActiveNavItem,
  resolvePageMeta,
} from "../lib/navigation.ts";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));
const PROJECT_DIR = path.join(SRC_DIR, "..");
const WORKBENCH_APP_DIR = path.join(SRC_DIR, "app", "(workbench)");

test("AppShell navigation contains exactly 3 groups and 9 routes", () => {
  assert.deepEqual(
    APP_NAV_GROUPS.map((group) => group.label),
    ["趋势观星", "内容策源", "采集治理"],
  );
  assert.deepEqual(
    APP_NAV_GROUPS.map((group) => group.items.length),
    [4, 3, 2],
  );
  assert.equal(NAV_ITEMS.length, 9);
  assert.deepEqual(
    NAV_ITEMS.map((item) => item.href),
    [
      "/overview",
      "/topic-radar",
      "/virals",
      "/voc",
      "/briefs",
      "/drafts",
      "/profiles",
      "/watchlist",
      "/sources",
    ],
  );
  assert.deepEqual(
    NAV_ITEMS.map((item) => item.label),
    [
      "今日起势",
      "话题雷达",
      "爆款拆解",
      "评论洞察",
      "选题简报",
      "多身份草稿",
      "产品档案",
      "重点监测与调度",
      "数据源与能力边界",
    ],
  );
});

test("AppShell dimensions match the contract (240/64/56/32)", () => {
  assert.equal(SIDEBAR_EXPANDED_WIDTH, 240);
  assert.equal(SIDEBAR_COLLAPSED_WIDTH, 64);
  assert.equal(TOPBAR_HEIGHT, 56);
  assert.equal(FOOTER_HEIGHT, 32);
  assert.equal(APP_NAME, "起势 · 内容趋势观星台");
  assert.equal(APP_NAME_EN, "Social Trend Workbench");
});

test("footer iron law copy matches verbatim", () => {
  assert.equal(
    FOOTER_IRON_LAW,
    "证据边界铁律：离线夹具与受限样本不等于全网真相 · 机器输出趋势判据与多身份草稿，最终选题与发布须经人工拍板",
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
    path.join(SRC_DIR, "components", "shell", "sidebar.tsx"),
    path.join(SRC_DIR, "components", "shell", "top-bar.tsx"),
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
});

test("PageHeader is the sole h1 source and sidebar brand area avoids headings", () => {
  const pageHeaderSource = readFileSync(
    path.join(SRC_DIR, "components", "ui", "page-header.tsx"),
    "utf8",
  );
  assert.match(pageHeaderSource, /<h1>\{title\}<\/h1>/);
  const sidebarSource = readFileSync(
    path.join(SRC_DIR, "components", "shell", "sidebar.tsx"),
    "utf8",
  );
  assert.equal(/<h1[\s>]/.test(sidebarSource), false);
  assert.match(sidebarSource, /w-\[240px\]/);
  assert.match(sidebarSource, /w-\[64px\]/);
  assert.match(sidebarSource, /bg-\[var\(--sidebar-active-bg\)\]/);
  assert.match(sidebarSource, /w-\[3px\]/);
  assert.match(sidebarSource, /aria-current=/);
  assert.match(sidebarSource, /role="dialog"/);
  assert.match(sidebarSource, /aria-modal="true"/);
});

test("top bar wires workspace switching, boundary badge and logout", () => {
  const switcherSource = readFileSync(
    path.join(SRC_DIR, "components", "shell", "workspace-switcher.tsx"),
    "utf8",
  );
  assert.match(switcherSource, /fetchWorkspaces/);
  assert.match(switcherSource, /activateWorkspace/);
  assert.match(switcherSource, /invalidateQueries/);

  const badgeSource = readFileSync(
    path.join(SRC_DIR, "components", "shell", "boundary-status-badge.tsx"),
    "utf8",
  );
  assert.match(badgeSource, /fetchTopicRadarMeta/);
  assert.match(badgeSource, /离线夹具/);

  const topBarSource = readFileSync(
    path.join(SRC_DIR, "components", "shell", "top-bar.tsx"),
    "utf8",
  );
  assert.match(topBarSource, /h-\[56px\]/);
  assert.match(topBarSource, /logout/);
  assert.match(topBarSource, /WorkspaceSwitcher/);
  assert.match(topBarSource, /BoundaryStatusBadge/);
  assert.match(topBarSource, /ChevronRight/);
});

test("active navigation uses longest prefix match and breadcrumb mapping", () => {
  assert.equal(findActiveNavItem("/overview")?.href, "/overview");
  assert.equal(findActiveNavItem("/topic-radar")?.href, "/topic-radar");
  assert.equal(findActiveNavItem("/topic-radar/detail")?.href, "/topic-radar");
  assert.equal(findActiveNavItem("/topic-radar-archive"), null);
  assert.equal(findActiveNavItem("/unknown"), null);

  const draftsMeta = resolvePageMeta("/drafts");
  assert.equal(draftsMeta.group?.label, "内容策源");
  assert.equal(draftsMeta.item?.label, "多身份草稿");
});

test("login page uses light analytics sys and seed hint without hardcoded credentials", () => {
  const loginPageSource = readFileSync(
    path.join(SRC_DIR, "app", "login", "page.tsx"),
    "utf8",
  );
  assert.match(loginPageSource, /searchParams:\s*Promise/);
  assert.match(loginPageSource, /await searchParams/);
  assert.match(loginPageSource, /\.\/scripts\/seed-topic-radar\.sh/);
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
