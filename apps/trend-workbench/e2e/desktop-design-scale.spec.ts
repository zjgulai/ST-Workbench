import { expect, test, type Page } from "@playwright/test";

const FOOTER_IRON_LAW =
  "欧洲母婴社媒选词与脚本工作台 · 平台数据供选词排期参考，发布前请核对当地广告规范";

const EXPECTED_H1_BY_ROUTE: Readonly<Record<string, string>> = {
  "/overview": "词库统计总览",
  "/topic-radar": "Hashtag 词库",
  "/virals": "热门视频拍法参考",
  "/voc": "用户痛点原声",
  "/briefs": "选题单",
  "/drafts": "脚本草稿",
  "/profiles": "品线词根档案",
  "/watchlist": "定时更新管理",
  "/sources": "数据连接与今日额度",
};

const SHELL_ROUTES = [
  "/overview",
  "/topic-radar",
  "/virals",
  "/voc",
  "/briefs",
  "/drafts",
  "/profiles",
  "/watchlist",
  "/sources",
] as const;

const EXPECTED_NAV_GROUP_LABELS = [
  "Hashtag 采集与统计",
  "内容洞察参考 (2027)",
] as const;

const EXPECTED_NAV_LABELS = [
  "Hashtag 词库",
  "词库统计总览",
  "重点监测与日更",
  "品线词根档案",
  "采集连接与额度",
  "热门视频参考",
  "用户痛点原声",
  "选题单",
  "脚本草稿",
] as const;

const EXPECTED_NAV_GROUP_SIZES = [5, 4] as const;

/** UX-3 全站可见正文禁词表（默认页面可见文本，不含默认折叠的诊断区）。 */
const BANNED_JARGON_TERMS = [
  "G7",
  "G7 BLOCKED",
  "metric_rows",
  "7 要素",
  "离线夹具",
  "冻结快照",
  "话题雷达",
  "多身份",
  "abi_migtest",
  "snapshot_only",
  "source_status",
  "FC-01",
  "replicability 评估层",
  "replicability",
] as const;

const EMOJI_REGEX =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EM_DASH = "\u2014";
const FORBIDDEN_SYMBOLS = [
  0x2713, // check mark
  0x2717, // ballot x
  0x26a0, // warning sign
  0x25cf, // black circle
  0x25b2, // black up triangle
  0x25d0, // circle with left half black
  0x25a0, // black square
  0x25cb, // white circle
  0x2192, // right arrow
].map((codepoint) => String.fromCodePoint(codepoint));

async function loginAsDemo(page: Page): Promise<void> {
  const email = process.env.E2E_DEMO_EMAIL;
  const demoPassword = process.env.E2E_DEMO_PASSWORD;
  if (!email || !demoPassword) {
    throw new Error(
      "缺少 E2E_DEMO_EMAIL 或 E2E_DEMO_PASSWORD 环境变量，请通过 scripts/run-e2e.mjs 运行 E2E。",
    );
  }

  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.locator("#login-email").fill(email);
  await page.locator("#login-password").fill(demoPassword);
  await page.getByRole("button", { name: "登录", exact: true }).click();

  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
    .toBe("/overview");
  await expect(page.locator("#main h1")).toHaveText("词库统计总览");
}

async function waitForPageSettled(page: Page): Promise<void> {
  await page
    .waitForLoadState("networkidle", { timeout: 8_000 })
    .catch(() => {});
  await expect
    .poll(async () => page.locator('[aria-busy="true"]').count(), {
      timeout: 12_000,
    })
    .toBe(0)
    .catch(() => {});
}

async function assertShellDesignScale(page: Page): Promise<void> {
  const sidebar = page.locator('aside[aria-label="主导航边栏"]');
  const topbar = page.locator("header.sticky");
  const footer = page.locator('footer[aria-label="页脚说明"]');

  await expect(sidebar).toBeVisible();
  await expect(topbar).toBeVisible();
  await expect(footer).toBeVisible();

  await expect(
    sidebar.getByText("欧洲母婴社媒工作台", { exact: true }),
  ).toBeVisible();
  const mainNav = sidebar.locator('nav[aria-label="主导航"]');
  await expect(mainNav).toBeVisible();
  for (const groupLabel of EXPECTED_NAV_GROUP_LABELS) {
    await expect(
      mainNav.getByText(groupLabel, { exact: true }),
    ).toBeVisible();
  }
  const navGroups = mainNav.locator(":scope > div");
  await expect(navGroups).toHaveCount(EXPECTED_NAV_GROUP_SIZES.length);
  for (let index = 0; index < EXPECTED_NAV_GROUP_SIZES.length; index += 1) {
    await expect(
      navGroups.nth(index).locator("ul > li > a"),
    ).toHaveCount(EXPECTED_NAV_GROUP_SIZES[index]);
  }
  for (const label of EXPECTED_NAV_LABELS) {
    await expect(
      sidebar.getByRole("link", { name: label, exact: true }),
    ).toBeVisible();
  }
  await expect(
    topbar.getByText(/实时采集中|示例数据模式/).first(),
  ).toBeVisible();

  const expandedBox = await sidebar.boundingBox();
  expect(expandedBox, "主导航边栏展开态应有布局盒模型").not.toBeNull();
  expect(Math.round(expandedBox!.width)).toBe(240);

  const topbarBox = await topbar.boundingBox();
  expect(topbarBox, "顶栏应有布局盒模型").not.toBeNull();
  expect(Math.round(topbarBox!.height)).toBe(56);

  const footerBox = await footer.boundingBox();
  expect(footerBox, "底部说明栏应有布局盒模型").not.toBeNull();
  expect(Math.round(footerBox!.height)).toBe(32);
  await expect(footer).toHaveText(FOOTER_IRON_LAW);
  const footerText = (await footer.innerText()).trim();
  expect(footerText).toBe(FOOTER_IRON_LAW);

  await expect(
    page.getByRole("button", { name: "收起侧边栏", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "收起侧边栏", exact: true })
    .click();
  await expect
    .poll(async () => Math.round((await sidebar.boundingBox())?.width ?? 0), {
      timeout: 5_000,
    })
    .toBe(64);

  await expect(
    page.getByRole("button", { name: "展开侧边栏", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "展开侧边栏", exact: true })
    .click();
  await expect
    .poll(async () => Math.round((await sidebar.boundingBox())?.width ?? 0), {
      timeout: 5_000,
    })
    .toBe(240);
}

async function assertNoForbiddenContent(page: Page, route: string): Promise<void> {
  const bodyText = await page.evaluate(() => document.body.innerText);

  const emojiMatch = bodyText.match(EMOJI_REGEX);
  expect(
    emojiMatch,
    `路由 ${route} 出现 Emoji 字符：${emojiMatch?.[0] ?? ""}`,
  ).toBeNull();

  expect(
    bodyText.includes(EM_DASH),
    `路由 ${route} 出现禁用 em dash（U+2014）`,
  ).toBe(false);

  expect(
    bodyText.includes("大盘"),
    `路由 ${route} 出现禁用词「大盘」`,
  ).toBe(false);

  for (const symbol of FORBIDDEN_SYMBOLS) {
    expect(
      bodyText.includes(symbol),
      `路由 ${route} 出现禁用符号字符「${symbol}」`,
    ).toBe(false);
  }

  for (const term of BANNED_JARGON_TERMS) {
    expect(
      bodyText.includes(term),
      `路由 ${route} 可见正文出现禁用术语「${term}」`,
    ).toBe(false);
  }

  const canvasCount = await page.locator("#main canvas").count();
  expect(
    canvasCount,
    `路由 ${route} 的 #main 内不应包含 canvas 节点`,
  ).toBe(0);
}

test.describe.configure({ mode: "serial" });

test("桌面端 /overview 首屏信息密度：核心指标与首条品线缺口提醒在 1440x900 首屏可见", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await waitForPageSettled(page);
  await page.evaluate(() => window.scrollTo(0, 0));

  const main = page.locator("#main");
  await expect(main).not.toContainText("证据边界铁律");
  await expect(main).not.toContainText("7 要素");
  await expect(main.locator('[role="note"]')).toHaveCount(0);

  const kpiSection = page.locator('#main section[aria-label="词库核心数字"]');
  await expect(kpiSection).toBeVisible();
  const kpiCards = kpiSection.locator(
    'section[aria-label="核心指标摘要"] > div',
  );
  await expect(kpiCards).toHaveCount(4);
  for (let index = 0; index < 4; index += 1) {
    const card = kpiCards.nth(index);
    await expect(card).toBeVisible();
    const box = await card.boundingBox();
    expect(box, `第 ${index + 1} 张 KPI 卡片应有布局盒模型`).not.toBeNull();
    expect(box!.height, `第 ${index + 1} 张 KPI 卡片高度应 <= 96px`).toBeLessThanOrEqual(
      96,
    );
  }

  const kpiBox = await kpiSection.boundingBox();
  expect(kpiBox, "核心指标区块应有布局盒模型").not.toBeNull();
  expect(kpiBox!.y).toBeGreaterThanOrEqual(0);
  expect(kpiBox!.y + kpiBox!.height).toBeLessThanOrEqual(900);

  const lineSection = page.locator(
    '#main section[aria-label="5 大品线待 MC 筛选与缺口提醒"]',
  );
  await expect(lineSection).toBeVisible();
  await expect(
    lineSection.getByRole("heading", {
      name: "5 大品线待 MC 筛选与缺口提醒",
      exact: true,
    }),
  ).toBeVisible();
  const lineItems = lineSection.locator("ul > li");
  await expect(lineItems).toHaveCount(5);
  const firstLine = lineItems.first();
  await expect(firstLine).toBeVisible();
  const firstLineBox = await firstLine.boundingBox();
  expect(firstLineBox, "首条品线筛选提醒应有布局盒模型").not.toBeNull();
  expect(firstLineBox!.y).toBeGreaterThanOrEqual(0);
  expect(firstLineBox!.y + firstLineBox!.height).toBeLessThanOrEqual(900);
});

test("桌面端设计尺度、9 个主路由完整巡检与 /dashboard 404 门禁", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  await loginAsDemo(page);
  await waitForPageSettled(page);

  for (const route of SHELL_ROUTES) {
    await test.step(`巡检路由 ${route}`, async () => {
      const response = await page.goto(route, {
        waitUntil: "domcontentloaded",
      });
      expect(response, `访问 ${route} 应返回 HTTP 响应`).not.toBeNull();
      expect(response!.status(), `访问 ${route} 应返回 200`).toBe(200);
      expect(new URL(page.url()).pathname).toBe(route);

      const mainHeading = page.locator("#main h1").first();
      await expect(mainHeading).toBeVisible();
      await waitForPageSettled(page);

      const h1Count = await page.locator("#main h1").count();
      expect(h1Count, `路由 ${route} 的 #main 内必须恰好有 1 个 h1`).toBe(1);
      await expect(mainHeading).toHaveText(EXPECTED_H1_BY_ROUTE[route]);

      await assertNoForbiddenContent(page, route);

      if (route === "/overview") {
        await assertShellDesignScale(page);
      }
    });
  }

  await test.step("验证 /dashboard 路由返回 404 且不回落到首页", async () => {
    const response = await page.goto("/dashboard", {
      waitUntil: "domcontentloaded",
    });
    expect(response, "访问 /dashboard 应返回 HTTP 响应").not.toBeNull();
    const finalUrl = new URL(page.url());
    expect(finalUrl.pathname).not.toBe("/overview");
    expect(response!.status()).toBe(404);

    await expect(page.getByText("404").first()).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "页面不存在" }),
    ).toBeVisible();
  });
});
