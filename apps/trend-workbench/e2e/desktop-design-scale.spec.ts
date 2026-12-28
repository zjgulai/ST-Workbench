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

const TOP_NAV_LABELS = [
  "总览",
  "词库",
  "词根与监测",
  "内容洞察",
  "额度",
] as const;

const ROOTS_WATCH_SUBNAV = [
  { label: "词根档案", href: "/profiles" },
  { label: "重点监测", href: "/watchlist" },
] as const;

const INSIGHTS_SUBNAV = [
  { label: "用户原声", href: "/voc" },
  { label: "热门视频", href: "/virals" },
  { label: "选题单", href: "/briefs" },
  { label: "脚本草稿", href: "/drafts" },
] as const;

/** Powertools v4.0 全站可见正文禁词表（不含默认折叠诊断区）。 */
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
  "replicability",
  "驾驶舱",
  "数据大盘",
  "大盘",
  "实时监控",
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
  0x2197, // north east arrow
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

async function assertPowertoolsShellScale(page: Page): Promise<void> {
  const legacySidebar = page.locator('aside[aria-label="主导航边栏"]');
  await expect(legacySidebar).toHaveCount(0);

  const topbar = page.locator("header.sticky");
  const footer = page.locator('footer[aria-label="页脚说明"]');

  await expect(topbar).toBeVisible();
  await expect(footer).toBeVisible();

  await expect(
    topbar.getByText("欧洲母婴社媒工作台", { exact: true }),
  ).toBeVisible();

  const topbarBox = await topbar.boundingBox();
  expect(topbarBox, "顶栏应有布局盒模型").not.toBeNull();
  expect(Math.round(topbarBox!.height)).toBe(64);

  const footerBox = await footer.boundingBox();
  expect(footerBox, "底部说明栏应有布局盒模型").not.toBeNull();
  expect(Math.round(footerBox!.height)).toBe(32);
  expect((await footer.innerText()).trim()).toBe(FOOTER_IRON_LAW);

  // 严格 5 个一级分段胶囊项。
  for (const label of TOP_NAV_LABELS) {
    await expect(
      topbar.getByRole("link", { name: label, exact: true }),
    ).toBeVisible();
  }
  const topNavLinks = topbar.locator('nav a[href]');
  await expect(topNavLinks).toHaveCount(5);

  await expect(
    topbar.getByText(/实网通道已连接|示例数据模式/).first(),
  ).toBeVisible();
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

  const gradientHits = await page.evaluate(() => {
    const hits: string[] = [];
    const elements = document.querySelectorAll("header, main, footer, header *, main *, footer *");
    for (const el of elements) {
      const style = window.getComputedStyle(el);
      const bg = style.backgroundImage || "";
      if (/linear-gradient|radial-gradient/i.test(bg)) {
        hits.push(`${el.tagName}:${bg.slice(0, 60)}`);
        if (hits.length >= 5) break;
      }
    }
    if (document.querySelectorAll("linearGradient, radialGradient").length > 0) {
      hits.push("svg:gradient");
    }
    return hits;
  });
  expect(
    gradientHits,
    `路由 ${route} 不应包含 CSS/SVG 渐变：${gradientHits.join(", ")}`,
  ).toEqual([]);
}

async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
  expect(overflow, `${label} 不应出现页面级横向溢出`).toBeLessThanOrEqual(1);
}

test.describe.configure({ mode: "serial" });

test("Powertools v4.0 64px 顶栏胶囊壳层、二级子导航切换、Light/Dark 与密度持久化", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await waitForPageSettled(page);
  await assertPowertoolsShellScale(page);

  // 主题切换（Light -> Dark）并在 reload 后保持。
  const themeToggle = page
    .locator("header.sticky")
    .getByRole("button", { name: /深色|暗色|浅色|主题/ })
    .first();
  await expect(themeToggle).toBeVisible();
  const initialTheme = await page.evaluate(
    () => document.documentElement.getAttribute("data-theme") ?? "light",
  );
  await themeToggle.click();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.getAttribute("data-theme")),
    )
    .toBe(initialTheme === "dark" ? "light" : "dark");
  const toggledTheme = await page.evaluate(() =>
    document.documentElement.getAttribute("data-theme"),
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForPageSettled(page);
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.getAttribute("data-theme")),
    )
    .toBe(toggledTheme);
  // 切回初始主题避免污染后续用例。
  if (toggledTheme !== initialTheme) {
    await page
      .locator("header.sticky")
      .getByRole("button", { name: /深色|暗色|浅色|主题/ })
      .first()
      .click();
  }

  // 密度切换（comfortable <-> compact）。
  const densityToggle = page
    .locator("header.sticky")
    .getByRole("button", { name: /切换为紧凑布局|切换为宽松布局/ })
    .first();
  await expect(densityToggle).toBeVisible();
  const initialDensity = await page.evaluate(
    () => document.documentElement.getAttribute("data-density") ?? "comfortable",
  );
  await densityToggle.click();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.getAttribute("data-density")),
    )
    .toBe(initialDensity === "compact" ? "comfortable" : "compact");
  // 切回初始密度避免影响后续视口布局测量。
  await page
    .locator("header.sticky")
    .getByRole("button", { name: /切换为紧凑布局|切换为宽松布局/ })
    .first()
    .click();

  // 二级子导航切换：词根与监测 (/profiles <-> /watchlist)。
  await page.locator("header.sticky").getByRole("link", { name: "词根与监测", exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/profiles");
  for (const sub of ROOTS_WATCH_SUBNAV) {
    await expect(page.getByRole("link", { name: sub.label, exact: true }).first()).toBeVisible();
  }
  await page.getByRole("link", { name: "重点监测", exact: true }).first().click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/watchlist");

  // 二级子导航切换：内容洞察 (/voc <-> /virals <-> /briefs <-> /drafts)。
  await page.locator("header.sticky").getByRole("link", { name: "内容洞察", exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/voc");
  for (const sub of INSIGHTS_SUBNAV) {
    await expect(page.getByRole("link", { name: sub.label, exact: true }).first()).toBeVisible();
  }
  await page.getByRole("link", { name: "热门视频", exact: true }).first().click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/virals");
  await page.getByRole("link", { name: "选题单", exact: true }).first().click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/briefs");
  await page.getByRole("link", { name: "脚本草稿", exact: true }).first().click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/drafts");
});

test("Powertools v4.0 /overview：3 HeroKpiCards、热力矩阵模式切换与钻取、品线环图与零溢出平台对比表", async ({
  page,
}) => {
  await loginAsDemo(page);
  await waitForPageSettled(page);

  for (const width of [1280, 1440] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await assertNoHorizontalOverflow(page, `/overview @ ${width}px`);

    const main = page.locator("#main");
    await expect(main.locator(".num-hero")).toHaveCount(3);
    await expect(main.locator("svg[role='img'], svg[aria-label]").first()).toBeVisible();
    await expect(main.locator("table").first()).toBeVisible();
  }

  const main = page.locator("#main");
  await expect(main).toContainText("保留词量");
  await expect(main).toContainText("实时热度");
  await expect(main).toContainText("重点监测");
  await main.getByRole("tab", { name: "实时热度", exact: true }).click();
  await main.getByRole("tab", { name: "保留词量", exact: true }).click();

  // 点击热力矩阵单元格钻取至 /topic-radar?...
  const heatmapLink = main.locator('a[href^="/topic-radar?"]').first();
  if ((await heatmapLink.count()) > 0) {
    const href = await heatmapLink.getAttribute("href");
    expect(href).toContain("/topic-radar?");
    await heatmapLink.click();
    await expect
      .poll(() => new URL(page.url()).pathname, { timeout: 15_000 })
      .toBe("/topic-radar");
  }
});

test("Powertools v4.0 /sources：3 HeroKpiCards、用量热力图切换、5×28 健康时间线、双环图、事件表与默认折叠诊断", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await page.goto("/sources", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main h1")).toHaveText("数据连接与今日额度");
  await waitForPageSettled(page);
  await assertNoHorizontalOverflow(page, "/sources @ 1440px");

  const main = page.locator("#main");
  const probeBalanceBtn = main.getByRole("button", {
    name: "点击核查余额",
    exact: true,
  });
  const unprobedBalance = (await probeBalanceBtn.count()) > 0;
  if (unprobedBalance) {
    await expect(probeBalanceBtn).toBeVisible();
    await expect(main.locator(".num-hero")).toHaveCount(2);
  } else {
    await expect(main.locator(".num-hero")).toHaveCount(3);
  }
  const totalButtonCount = await page.evaluate(
    () => document.querySelectorAll("button").length,
  );
  expect(
    totalButtonCount,
    `/sources 全页 button 总数应 < 30，实际：${totalButtonCount}`,
  ).toBeLessThan(30);

  // 用量热力图：调用次数 | 费用 切换。
  await main.getByRole("tab", { name: "费用", exact: true }).click();
  await main.getByRole("tab", { name: "调用次数", exact: true }).click();

  // 5 通道 × 28 槽位健康时间线与双联环图。
  await expect(main).toContainText("TikHub · Instagram");
  await expect(main).toContainText("TikHub · TikTok");
  await expect(main).toContainText("TikHub · YouTube");
  await expect(main).toContainText("Monid · IG 总量校准");
  await expect(main).toContainText("Exa · 母语社区拓词");
  await expect(main).toContainText("调用分布");
  await expect(main).toContainText("费用分布");

  // 近期事件明细表与默认折叠底层诊断（空台账诚实展示空态文案）。
  const eventsSection = main.locator(
    'section[aria-label="近期采集请求事件明细表"]',
  );
  await expect(eventsSection).toBeVisible();
  await expect(
    eventsSection
      .locator("table")
      .or(eventsSection.getByText("暂无采集事件记录", { exact: true })),
  ).toBeVisible();
  const diagnosticsDetails = main
    .locator("details")
    .filter({ has: page.locator("summary", { hasText: "系统底层连接诊断" }) })
    .first();
  await expect(diagnosticsDetails).toBeVisible();
  expect(
    await diagnosticsDetails.evaluate((el) => (el as HTMLDetailsElement).open),
  ).toBe(false);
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
      await assertNoHorizontalOverflow(page, `${route} @ 1440px`);

      if (route === "/overview") {
        await assertPowertoolsShellScale(page);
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
