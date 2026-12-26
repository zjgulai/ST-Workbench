import { expect, test, type Page } from "@playwright/test";

const DEMO_EMAIL = process.env.E2E_DEMO_EMAIL ?? "";
const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? "";

const ALL_ROUTES = [
  "/overview",
  "/topic-radar",
  "/profiles",
  "/watchlist",
  "/sources",
  "/voc",
  "/virals",
  "/briefs",
  "/drafts",
] as const;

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

test.describe.configure({ mode: "serial" });

test("Wave 2 check 1: /overview -> /topic-radar?action=seo-import 自动开窗预填、关窗剥离 action 与草稿持久化", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await waitForSettled(page);

  await page.goto(
    "/topic-radar?product_line=%E5%90%B8%E5%A5%B6%E5%99%A8(P0)&country=DE&action=seo-import",
    { waitUntil: "domcontentloaded" },
  );
  await expect(page.locator("#main h1")).toHaveText("Hashtag 词库");
  await waitForSettled(page);

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByRole("heading", { level: 2 })).toHaveText(
    "从 SEO 词表生成社媒标签",
  );
  await expect(
    dialog.getByLabel("默认国家（可选）", { exact: true }),
  ).toHaveValue("DE");
  await expect(
    dialog.getByLabel("默认品线（可选）", { exact: true }),
  ).toHaveValue("吸奶器(P0)");

  // 三档自主权标签均可见。
  await expect(
    dialog.getByRole("tab", { name: "仅存待筛 (0 额度)", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("tab", { name: "仅查核心词 (推荐)", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("tab", { name: "立即全量查询", exact: true }),
  ).toBeVisible();

  // 输入未提交草稿后刷新页面，关窗前先确认 action 被剥离且刷新不自动重开。
  const textarea = dialog.locator("textarea");
  await textarea.fill("DE\t吸奶器(P0)\t吸奶器\t静音\tMilchpumpe leise\tQuiet Pump");

  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(dialog).toBeHidden();

  await expect
    .poll(() => new URL(page.url()).searchParams.has("action"))
    .toBe(false);
  expect(new URL(page.url()).searchParams.get("country_code") ?? new URL(page.url()).searchParams.get("country")).toBe("DE");

  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForSettled(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // 重新打开弹窗应恢复未提交草稿并支持清空。
  await page
    .locator("#main")
    .getByRole("button", { name: "添加 / 挖掘标签", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "从 SEO 词表生成标签", exact: true })
    .click();
  const reopened = page.getByRole("dialog");
  await expect(reopened).toBeVisible();
  await expect(reopened).toContainText("已恢复上次未提交草稿");
  await expect(reopened.locator("textarea")).toHaveValue(/Milchpumpe leise/);

  await reopened.getByRole("button", { name: "清空", exact: true }).click();
  await expect(reopened.locator("textarea")).toHaveValue("");
  await reopened.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(reopened).toBeHidden();
});

test("Wave 2 check 2: 候选池键盘 1 / 3 分拣与 5s UndoToastBar Z 撤销回滚", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await page.goto("/topic-radar?view=candidates", {
    waitUntil: "domcontentloaded",
  });
  await waitForSettled(page);

  const main = page.locator("#main");
  const pool = main.locator('[aria-label="各品线 MC 待筛候选池列表"]');
  await expect(pool).toBeVisible({ timeout: 15_000 });

  const firstRow = pool.locator("tbody tr").first();
  await expect(firstRow).toBeVisible({ timeout: 15_000 });
  const targetTestId = await firstRow.getAttribute("data-testid");
  expect(targetTestId).toMatch(/^candidate-row-/);

  // 先用键盘 J 聚焦首行，再按 3 触发剔除并出现 5s 撤销条。
  await page.locator("#main h1").click();
  await page.keyboard.press("j");
  await page.keyboard.press("3");

  const undoBar = page.locator('[data-testid="undo-toast-bar"]');
  await expect(undoBar).toBeVisible({ timeout: 10_000 });
  await expect(undoBar).toContainText("撤销");

  // 按 Z 触发回滚 PATCH，恢复该词条回到候选池。
  const undoPatchPromise = page.waitForResponse(
    (resp) =>
      resp.request().method() === "PATCH" &&
      /\/api\/topic-radar\/items\/[^/]+$/.test(new URL(resp.url()).pathname),
    { timeout: 15_000 },
  );
  await page.keyboard.press("z");
  const undoPatchResp = await undoPatchPromise;
  expect(undoPatchResp.status()).toBe(200);
  await expect(undoBar).toBeHidden({ timeout: 10_000 });
  await waitForSettled(page);
  await expect(pool.locator(`[data-testid="${targetTestId}"]`)).toBeVisible({
    timeout: 15_000,
  });
});

test("Wave 2 check 3: ResizableDrawer 拖拽调宽（>4px 迟滞）与拖拽中 Escape 回滚", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await page.goto("/topic-radar", { waitUntil: "domcontentloaded" });
  await waitForSettled(page);

  const firstRow = page.locator("#main table tbody tr").first();
  await expect(firstRow).toBeVisible({ timeout: 15_000 });
  await firstRow.getByRole("button", { name: "详情", exact: true }).click();

  const drawer = page.locator('[data-testid="resizable-drawer"]');
  const handle = page.locator('[data-testid="resizable-drawer-handle"]');
  await expect(drawer).toBeVisible();
  await expect(handle).toBeVisible();

  const startBox = await drawer.boundingBox();
  const handleBox = await handle.boundingBox();
  expect(startBox).not.toBeNull();
  expect(handleBox).not.toBeNull();
  const startWidth = Math.round(startBox!.width);
  const hx = handleBox!.x + handleBox!.width / 2;
  const hy = handleBox!.y + handleBox!.height / 2;

  // 拖拽超过 4px 迟滞后向左拉宽 90px，验证宽度增大。
  await page.mouse.move(hx, hy);
  await page.mouse.down();
  await page.mouse.move(hx - 90, hy, { steps: 6 });
  await page.mouse.up();

  await expect
    .poll(async () => Math.round((await drawer.boundingBox())?.width ?? 0))
    .toBeGreaterThan(startWidth + 20);

  const resizedWidth = Math.round((await drawer.boundingBox())!.width);

  // 再次拖拽途中按 Escape，应回滚到本次拖拽起始宽度（且保持抽屉打开）。
  const h2 = (await handle.boundingBox())!;
  await page.mouse.move(h2.x + h2.width / 2, h2.y + h2.height / 2);
  await page.mouse.down();
  await page.mouse.move(h2.x - 100, h2.y + h2.height / 2, { steps: 5 });
  await page.keyboard.press("Escape");
  await page.mouse.up();

  await expect(drawer).toBeVisible();
  await expect
    .poll(async () => Math.round((await drawer.boundingBox())?.width ?? 0))
    .toBeCloseTo(resizedWidth, 0);

  await drawer.getByRole("button", { name: "关闭抽屉", exact: true }).click();
  await expect(drawer).toBeHidden();
});

test("Wave 2 check 4: 单条刷新渲染 VolumeDeltaPulse（mocked volume_delta，零付费 API 调用）", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await page.goto("/topic-radar", { waitUntil: "domcontentloaded" });
  await waitForSettled(page);

  const firstRow = page.locator('#main tr[data-testid^="topic-row-"]').first();
  await expect(firstRow).toBeVisible({ timeout: 15_000 });
  const rowTestId = await firstRow.getAttribute("data-testid");
  expect(rowTestId).toBeTruthy();
  const itemId = rowTestId!.replace(/^topic-row-/, "");

  // 拦截单条刷新接口返回模拟 volume_delta，绝不触发任何外部付费请求。
  await page.route("**/api/topic-radar/items/*/refresh", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        item_id: itemId,
        status: "success",
        previous_primary_volume: 1748376,
        new_primary_volume: 1818311,
        volume_delta: 69935,
        deduped: false,
        task_run_id: "e2e-mock-run",
      }),
    });
  });

  await firstRow.getByRole("button", { name: /^刷新 / }).click();
  const pulse = page.locator(`[data-testid="volume-delta-${itemId}"]`).first();
  await expect(pulse).toBeVisible({ timeout: 10_000 });
  await expect(pulse).toContainText("+69.9K");
});

test("Wave 2 check 5: 全 9 路由零 console/network 404（含 icon.svg）且 Light/Dark 无溢出", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const notFoundUrls: string[] = [];
  const console404s: string[] = [];

  page.on("response", (resp) => {
    if (resp.status() === 404) {
      notFoundUrls.push(resp.url());
    }
  });
  page.on("console", (msg) => {
    if (msg.type() === "error" && msg.text().includes("404")) {
      console404s.push(msg.text());
    }
  });

  await loginAsDemo(page);
  await waitForSettled(page);

  for (const route of ALL_ROUTES) {
    const resp = await page.goto(route, { waitUntil: "domcontentloaded" });
    expect(resp?.status(), `路由 ${route} 应返回 200`).toBe(200);
    await waitForSettled(page);
    await expect(page.locator("#main h1")).toHaveCount(1);
    expect(await page.locator("#main canvas").count()).toBe(0);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow, `${route} Light 不应横向溢出`).toBeLessThanOrEqual(1);
  }

  // 确认 Wave 2 三个核心页面在 Dark 主题下同样零溢出。
  await page
    .locator("header.sticky")
    .getByRole("button", { name: /切换为深色主题|切换为浅色主题/ })
    .first()
    .click();
  for (const route of ["/topic-radar", "/profiles", "/watchlist"] as const) {
    await page.goto(route, { waitUntil: "domcontentloaded" });
    await waitForSettled(page);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow, `${route} Dark 不应横向溢出`).toBeLessThanOrEqual(1);
  }

  expect(notFoundUrls, `发现 404 资源请求: ${notFoundUrls.join(", ")}`).toEqual([]);
  expect(console404s, `发现 404 console 报错: ${console404s.join(", ")}`).toEqual([]);
});
