import { expect, test, type Page } from "@playwright/test";

const DEMO_EMAIL = process.env.E2E_DEMO_EMAIL ?? "";
const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? "";

async function waitForSettled(page: Page): Promise<void> {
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

async function loginAsDemo(page: Page): Promise<void> {
  if (!DEMO_EMAIL || !DEMO_PASSWORD) {
    throw new Error(
      "缺少 E2E_DEMO_EMAIL 或 E2E_DEMO_PASSWORD 环境变量，请通过 scripts/run-e2e.mjs 运行 E2E。",
    );
  }
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.locator("#login-email").fill(DEMO_EMAIL);
  await page.locator("#login-password").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
    .toBe("/overview");
  await expect(page.locator("#main h1")).toHaveText("词库统计总览");
}

function parsePositiveNumber(raw: string | null): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[,，\s]/g, "");
  const match = /-?\d+(?:\.\d+)?/.exec(cleaned);
  return match ? Number(match[0]) : 0;
}

test.describe.configure({ mode: "serial" });

test("Wave R1: /login prod HTML cleanroom, topbar capsule switcher & /watchlist non-zero KPIs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  // 1) /login HTML/DOM has 0 matches for seed-topic-radar.sh and shows "已启用会话安全保护".
  const loginResp = await page.request.get("/login");
  expect(loginResp.status()).toBe(200);
  const loginHtml = await loginResp.text();
  expect(loginHtml).not.toContain("seed-topic-radar.sh");

  await page.goto("/login", { waitUntil: "domcontentloaded" });
  const loginDomText = await page.evaluate(() => document.body.innerText);
  expect(loginDomText).not.toContain("seed-topic-radar.sh");
  expect(loginDomText).toContain("已启用会话安全保护");

  // 2) Topbar workspace switcher has 0 <select> elements and shows "Momcozy 欧洲母婴" without truncation.
  await loginAsDemo(page);
  await waitForSettled(page);

  const topbar = page.locator("header.sticky");
  await expect(topbar).toBeVisible();
  const switcherTrigger = topbar
    .getByRole("button", { name: /切换工作区/ })
    .first();
  await expect(switcherTrigger).toBeVisible();
  await expect(switcherTrigger.locator("select")).toHaveCount(0);
  await expect(topbar.locator("select")).toHaveCount(0);
  await expect(switcherTrigger).toContainText("Momcozy 欧洲母婴");

  const truncated = await switcherTrigger.evaluate((el) => {
    const labelEl =
      el.querySelector("span.truncate, [data-testid='workspace-name']") ?? el;
    return labelEl.scrollWidth > labelEl.clientWidth + 1;
  });
  expect(truncated, "工作区切换胶囊不应截断 Momcozy 欧洲母婴").toBe(false);

  // 3) /watchlist uses compact summary strip (0 .num-hero), non-zero 日更监测中 count > 0 and 今日剩余额度.
  await page.goto("/watchlist", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main h1")).toHaveText("定时更新管理");
  await waitForSettled(page);

  const summaryStrip = page.locator('[data-testid="watchlist-summary-strip"]');
  await expect(summaryStrip).toBeVisible();
  await expect(page.locator("#main .num-hero")).toHaveCount(0);

  const stripText = await summaryStrip.innerText();
  const autoMatch = /日更监测中\s*([\d,，]+)\s*词/.exec(stripText);
  expect(
    autoMatch,
    `摘要条应包含「日更监测中 X 词」，实际文本：${stripText}`,
  ).not.toBeNull();
  expect(
    parsePositiveNumber(autoMatch![1] ?? null),
    `日更监测中数量应 > 0，实际文本：${stripText}`,
  ).toBeGreaterThan(0);
  expect(
    stripText,
    `摘要条应包含「今日剩余额度」，实际文本：${stripText}`,
  ).toContain("今日剩余额度");
});

test("Wave R1: /overview 5 product-line mini-block bars share X and 3 KPI sparklines share bottom Y at 1440x900 & 1280x800", async ({
  page,
}) => {
  await loginAsDemo(page);
  await waitForSettled(page);

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
  ] as const) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForSettled(page);

    // 4) 5 product-line 15-block bars have count === 5 and identical Math.round(box.x).
    const miniBlocks = page.locator('[data-testid="product-line-mini-blocks"]');
    await expect(miniBlocks).toHaveCount(5);
    const barXs: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const box = await miniBlocks.nth(i).boundingBox();
      expect(box, `第 ${i + 1} 行 15 格条带应存在盒模型`).not.toBeNull();
      barXs.push(Math.round(box!.x));
    }
    expect(
      new Set(barXs).size,
      `视口 ${viewport.width}x${viewport.height} 下 5 行 15 格条带 X 坐标必须完全一致：${barXs.join(", ")}`,
    ).toBe(1);

    // 5) 3 KPI sparklines inside [aria-label="词库核心统计"] have identical bottom Y (<= 1px tolerance).
    const kpiSection = page.locator('[aria-label="词库核心统计"]');
    const sparklines = kpiSection.locator(
      '[data-testid="hero-kpi-sparkline"], [data-testid="sparkline-zero-state"]',
    );
    await expect(sparklines).toHaveCount(3);
    const bottomYs: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const box = await sparklines.nth(i).boundingBox();
      expect(box, `第 ${i + 1} 张 KPI sparkline 应存在盒模型`).not.toBeNull();
      bottomYs.push(box!.y + box!.height);
    }
    for (let i = 1; i < bottomYs.length; i += 1) {
      expect(
        Math.abs(bottomYs[i]! - bottomYs[0]!),
        `视口 ${viewport.width}x${viewport.height} 下 sparkline 底边 Y 应齐平：${bottomYs.join(", ")}`,
      ).toBeLessThanOrEqual(1);
    }
  }
});
