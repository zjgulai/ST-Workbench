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

test.describe.configure({ mode: "serial" });

test("v4.1 Powertools check 1: Cmd/Ctrl+K 与 ⌘K 按钮指令面板、键盘跳转 DE 词库、Escape 焦点归还及 ? 快捷键速查表", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await waitForSettled(page);

  // 1. 点击顶栏 ⌘K 按钮打开指令面板，按 Escape 100% 归还焦点给触发按钮。
  const trigger = page.locator('[data-testid="command-palette-trigger"]');
  await expect(trigger).toBeVisible();
  await trigger.click();

  const palette = page.locator('[data-testid="command-palette-dialog"]');
  await expect(palette).toBeVisible();
  const combobox = palette.getByRole("combobox");
  await expect(combobox).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await expect(trigger).toBeFocused();

  // 2. 通过快捷键打开指令面板，模糊搜索「词库视图」后用 ArrowDown 选中 DE 并 Enter 跳转。
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette).toBeVisible();
  await expect(combobox).toBeFocused();

  await combobox.fill("词库视图");
  // UK(0) -> FR(1) -> DE(2)
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  const activeOption = palette.locator('[role="option"][aria-selected="true"]');
  await expect(activeOption).toContainText("切换到 DE 词库视图");

  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect
    .poll(() => {
      const parsed = new URL(page.url());
      return `${parsed.pathname}?preset=${parsed.searchParams.get("preset") ?? ""}`;
    })
    .toBe("/topic-radar?preset=DE");
  await expect(page.locator("#main h1")).toHaveText("Hashtag 词库");

  // 3. 在非输入焦点处按 ? 打开键盘快捷键速查表，按 Escape 关闭。
  await page.locator("#main h1").click();
  await page.keyboard.press("?");
  const shortcutsDialog = page.locator(
    '[data-testid="keyboard-shortcuts-dialog"]',
  );
  await expect(shortcutsDialog).toBeVisible();
  await expect(shortcutsDialog).toContainText("键盘快捷键速查表");

  await page.keyboard.press("Escape");
  await expect(shortcutsDialog).toBeHidden();
});

test("v4.1 Powertools check 2: /topic-radar 与 /watchlist 吸顶表头、aria-sort 列排序切换及顶栏全局刷新联动", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);

  // 1. /topic-radar 吸顶表头 + 列排序切换（none -> descending -> ascending）
  await page.goto("/topic-radar", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main h1")).toHaveText("Hashtag 词库");
  await waitForSettled(page);

  const radarTable = page.locator("#main table").first();
  await expect(radarTable.locator("tbody tr").first()).toBeVisible({
    timeout: 15_000,
  });

  const radarThPosition = await radarTable
    .locator("thead th")
    .first()
    .evaluate((el) => window.getComputedStyle(el).position);
  expect(radarThPosition).toBe("sticky");

  for (const col of [
    { label: "原生量级", sortBy: "primary_volume" },
    { label: "趋势", sortBy: "trend" },
    { label: "使用优先级", sortBy: "priority" },
  ] as const) {
    const th = radarTable.locator("thead th", { hasText: col.label }).first();
    await expect(th).toHaveAttribute("aria-sort", "none");

    const descResp = page.waitForResponse(
      (resp) => {
        try {
          const u = new URL(resp.url());
          return (
            u.pathname === "/api/topic-radar/items" &&
            u.searchParams.get("sort_by") === col.sortBy &&
            u.searchParams.get("sort_dir") === "desc"
          );
        } catch {
          return false;
        }
      },
      { timeout: 15_000 },
    );
    await th.getByRole("button").click();
    await descResp;
    await expect(th).toHaveAttribute("aria-sort", "descending");

    const ascResp = page.waitForResponse(
      (resp) => {
        try {
          const u = new URL(resp.url());
          return (
            u.pathname === "/api/topic-radar/items" &&
            u.searchParams.get("sort_by") === col.sortBy &&
            u.searchParams.get("sort_dir") === "asc"
          );
        } catch {
          return false;
        }
      },
      { timeout: 15_000 },
    );
    await th.getByRole("button").click();
    await ascResp;
    await expect(th).toHaveAttribute("aria-sort", "ascending");
  }

  // 2. 顶栏全局刷新按钮触发活跃查询重拉并更新 data-last-refreshed 时间戳
  const refreshBtn = page.locator('[data-testid="topbar-refresh-btn"]');
  await expect(refreshBtn).toBeVisible();
  const refetchResp = page.waitForResponse(
    (resp) => {
      try {
        return new URL(resp.url()).pathname === "/api/topic-radar/items";
      } catch {
        return false;
      }
    },
    { timeout: 15_000 },
  );
  await refreshBtn.click();
  await refetchResp;
  await expect
    .poll(async () => (await refreshBtn.getAttribute("data-last-refreshed")) ?? "")
    .toMatch(/^\d{2}:\d{2}:\d{2}$/);

  // 3. /watchlist 吸顶表头 + 上次更新时间列排序切换（none -> descending -> ascending）
  await page.goto("/watchlist", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main h1")).toHaveText("定时更新管理");
  await waitForSettled(page);

  const watchlistTable = page.locator("#main table").first();
  await expect(watchlistTable.locator("tbody tr").first()).toBeVisible({
    timeout: 15_000,
  });

  const watchlistThPosition = await watchlistTable
    .locator("thead th")
    .nth(1)
    .evaluate((el) => window.getComputedStyle(el).position);
  expect(watchlistThPosition).toBe("sticky");

  const updatedAtTh = watchlistTable
    .locator("thead th", { hasText: "上次更新时间" })
    .first();
  await expect(updatedAtTh).toHaveAttribute("aria-sort", "none");

  const wlDescResp = page.waitForResponse(
    (resp) => {
      try {
        const u = new URL(resp.url());
        return (
          u.pathname === "/api/topic-radar/items" &&
          u.searchParams.get("sort_by") === "updated_at" &&
          u.searchParams.get("sort_dir") === "desc"
        );
      } catch {
        return false;
      }
    },
    { timeout: 15_000 },
  );
  await updatedAtTh.getByRole("button").click();
  await wlDescResp;
  await expect(updatedAtTh).toHaveAttribute("aria-sort", "descending");

  const wlAscResp = page.waitForResponse(
    (resp) => {
      try {
        const u = new URL(resp.url());
        return (
          u.pathname === "/api/topic-radar/items" &&
          u.searchParams.get("sort_by") === "updated_at" &&
          u.searchParams.get("sort_dir") === "asc"
        );
      } catch {
        return false;
      }
    },
    { timeout: 15_000 },
  );
  await updatedAtTh.getByRole("button").click();
  await wlAscResp;
  await expect(updatedAtTh).toHaveAttribute("aria-sort", "ascending");
});
