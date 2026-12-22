import { expect, test, type Page } from "@playwright/test";

const FOOTER_IRON_LAW =
  "证据边界铁律：离线夹具与受限样本不等于全网真相 · 机器输出趋势判据与多身份草稿，最终选题与发布须经人工拍板";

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
  const password = process.env.E2E_DEMO_PASSWORD;
  if (!email || !password) {
    throw new Error(
      "缺少 E2E_DEMO_EMAIL 或 E2E_DEMO_PASSWORD 环境变量，请通过 scripts/run-e2e.mjs 运行 E2E。",
    );
  }

  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.locator("#login-email").fill(email);
  await page.locator("#login-password").fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();

  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
    .toBe("/overview");
  await expect(page.locator("#main h1")).toHaveText("今日起势");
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
  const footer = page.locator('footer[aria-label="证据边界铁律"]');

  await expect(sidebar).toBeVisible();
  await expect(topbar).toBeVisible();
  await expect(footer).toBeVisible();

  const expandedBox = await sidebar.boundingBox();
  expect(expandedBox, "主导航边栏展开态应有布局盒模型").not.toBeNull();
  expect(Math.round(expandedBox!.width)).toBe(240);

  const topbarBox = await topbar.boundingBox();
  expect(topbarBox, "顶栏应有布局盒模型").not.toBeNull();
  expect(Math.round(topbarBox!.height)).toBe(56);

  const footerBox = await footer.boundingBox();
  expect(footerBox, "底部证据边界铁律栏应有布局盒模型").not.toBeNull();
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

  const canvasCount = await page.locator("#main canvas").count();
  expect(
    canvasCount,
    `路由 ${route} 的 #main 内不应包含 canvas 节点`,
  ).toBe(0);
}

test.describe.configure({ mode: "serial" });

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
