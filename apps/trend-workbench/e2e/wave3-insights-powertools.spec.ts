import { expect, test, type Page } from "@playwright/test";

const DEMO_EMAIL = process.env.E2E_DEMO_EMAIL ?? "";
const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? "";

const ALL_NINE_ROUTES = [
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

async function stubClipboard(page: Page): Promise<void> {
  try {
    await page.context().grantPermissions(
      ["clipboard-read", "clipboard-write"],
      { origin: new URL(page.url()).origin },
    );
  } catch {
    // 浏览器上下文不支持权限授予时回退到 navigator.clipboard stub。
  }
  await page.evaluate(() => {
    const target = window as unknown as { __copiedText?: string };
    try {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            target.__copiedText = text;
          },
        },
      });
    } catch {
      // 保留原生 clipboard（已授权）。
    }
  });
}

async function setTheme(page: Page, desired: "light" | "dark"): Promise<void> {
  const current = await page.evaluate(
    () => document.documentElement.getAttribute("data-theme") ?? "light",
  );
  if (current === desired) return;
  const toggle = page
    .locator("header.sticky")
    .getByRole("button", { name: /切换为深色主题|切换为浅色主题/ })
    .first();
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.getAttribute("data-theme")),
    )
    .toBe(desired);
}

test.describe.configure({ mode: "serial" });

test("Wave 3 check 1: /voc compact summary strip、即时复制确认、原文展开收起与跳建选题单", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);

  await page.goto("/voc", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main h1")).toHaveText("用户痛点原声");
  await waitForSettled(page);
  await stubClipboard(page);

  const main = page.locator("#main");
  await expect(main.locator('[data-testid="voc-summary-strip"]')).toBeVisible();
  await expect(main.locator(".num-hero")).toHaveCount(0);

  const cardStream = main.locator('[aria-label="用户痛点原声卡片流"]');
  const firstCard = cardStream.locator("article").first();
  await expect(firstCard).toBeVisible({ timeout: 15_000 });

  // 即时复制确认（<16ms 切为“已复制”）。
  const copyButton = firstCard.getByRole("button", {
    name: "复制开场白",
    exact: true,
  });
  await expect(copyButton).toBeEnabled();
  await copyButton.click();
  await expect(copyButton).toContainText("已复制");

  // 展开与收起评论原文。
  const expandButtons = cardStream.getByRole("button", {
    name: "展开全文",
    exact: true,
  });
  expect(
    await expandButtons.count(),
    "/voc 首屏应至少存在 1 条支持展开全文的评论卡片",
  ).toBeGreaterThan(0);
  const expandButton = expandButtons.first();
  const cardIndex = await expandButton.evaluate((btn) => {
    const articles = Array.from(
      document.querySelectorAll('[aria-label="用户痛点原声卡片流"] article'),
    );
    return articles.findIndex((article) => article.contains(btn));
  });
  expect(cardIndex).toBeGreaterThanOrEqual(0);
  const expandableCard = cardStream.locator("article").nth(cardIndex);
  const quote = expandableCard.locator("blockquote");
  await expect(quote).toHaveClass(/line-clamp-3/);
  await expandButton.click();
  await expect(
    expandableCard.getByRole("button", { name: "收起", exact: true }),
  ).toBeVisible();
  await expect(quote).not.toHaveClass(/line-clamp-3/);
  await expandableCard.getByRole("button", { name: "收起", exact: true }).click();
  await expect(
    expandableCard.getByRole("button", { name: "展开全文", exact: true }),
  ).toBeVisible();
  await expect(quote).toHaveClass(/line-clamp-3/);

  // 携带 voc_id 跳转 /briefs。
  await firstCard
    .getByRole("button", { name: "用此痛点建选题单", exact: true })
    .click();
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 15_000 })
    .toBe("/briefs");
  expect(new URL(page.url()).searchParams.get("voc_id")).toBeTruthy();
});

test("Wave 3 check 2: /briefs 本地草稿自动保存 -> /virals J/K 切行带入 -> 合并 viral_cluster 且保留自定义文案", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);

  // 先从 /voc 携带一条 voc_id 进入 /briefs，确保新建态干净且含初始原声锚点。
  await page.goto("/voc", { waitUntil: "domcontentloaded" });
  await waitForSettled(page);
  await page.evaluate(() => {
    window.localStorage.removeItem("tw-brief-draft-v4:new");
  });

  const firstVocCard = page
    .locator('#main [aria-label="用户痛点原声卡片流"] article')
    .first();
  await expect(firstVocCard).toBeVisible({ timeout: 15_000 });
  await firstVocCard
    .getByRole("button", { name: "用此痛点建选题单", exact: true })
    .click();

  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 15_000 })
    .toBe("/briefs");
  await expect(page.locator("#main h1")).toHaveText("选题单");
  await waitForSettled(page);

  const briefsMain = page.locator("#main");
  await expect(
    briefsMain.locator('[data-testid="briefs-summary-strip"]'),
  ).toBeVisible();
  await expect(briefsMain.locator(".num-hero")).toHaveCount(0);

  const customTitle = "Wave3 E2E 德国夜间静音吸奶器跨页保留验证";
  const customPain = "凌晨两三点吸奶噪音吵醒宝宝，且单手穿戴容易漏奶";

  const titleInput = briefsMain.getByLabel("选题标题", { exact: true });
  const painTextarea = briefsMain.getByLabel("核心痛点与热度信号", {
    exact: true,
  });
  await expect(titleInput).toBeVisible({ timeout: 15_000 });
  await titleInput.fill(customTitle);
  await painTextarea.fill(customPain);

  await expect(
    briefsMain
      .getByRole("status")
      .filter({ hasText: "本地草稿已自动保存" })
      .first(),
  ).toBeVisible({ timeout: 10_000 });

  // 跳转到 /virals，验证 compact summary strip、J/K 键盘切行，并带入选题单。
  await page.goto("/virals", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main h1")).toHaveText("热门视频拍法参考");
  await waitForSettled(page);

  const viralsMain = page.locator("#main");
  await expect(
    viralsMain.locator('[data-testid="virals-summary-strip"]'),
  ).toBeVisible();
  await expect(viralsMain.locator(".num-hero")).toHaveCount(0);

  const mechanismList = viralsMain.locator('[aria-label="拍法类型列表"]');
  const rowButtons = mechanismList.locator("tbody tr button[aria-pressed]");
  const rowCount = await rowButtons.count();
  expect(rowCount).toBeGreaterThan(1);

  const getSelectedRowIndex = async (): Promise<number> =>
    mechanismList.locator("tbody tr button[aria-pressed]").evaluateAll((btns) =>
      btns.findIndex((btn) => btn.getAttribute("aria-pressed") === "true"),
    );

  const initialIndex = await getSelectedRowIndex();
  expect(initialIndex).toBeGreaterThanOrEqual(0);

  // 点击非输入区域后用 J / K 切换行。
  await page.locator("#main h1").click();
  await page.keyboard.press("j");
  const expectedNextIndex = Math.min(rowCount - 1, initialIndex + 1);
  await expect.poll(getSelectedRowIndex).toBe(expectedNextIndex);

  await page.keyboard.press("k");
  await expect.poll(getSelectedRowIndex).toBe(initialIndex);

  // 切到下一条拍法并带入选题单。
  await page.keyboard.press("j");
  await expect.poll(getSelectedRowIndex).toBe(expectedNextIndex);
  await waitForSettled(page);

  await viralsMain
    .getByRole("button", { name: "带入选题单", exact: true })
    .click();

  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 15_000 })
    .toBe("/briefs");
  const mergedCluster = new URL(page.url()).searchParams.get("viral_cluster");
  expect(mergedCluster).toBeTruthy();
  await waitForSettled(page);

  const returnedMain = page.locator("#main");
  await expect(
    returnedMain.getByLabel("选题标题", { exact: true }),
  ).toHaveValue(customTitle);
  await expect(
    returnedMain.getByLabel("核心痛点与热度信号", { exact: true }),
  ).toHaveValue(customPain);
  await expect(
    returnedMain.getByLabel("爆款拍法参考", { exact: true }),
  ).toHaveValue(mergedCluster!.toUpperCase());
  await expect(
    returnedMain
      .getByRole("status")
      .filter({ hasText: "本地草稿已自动保存" })
      .first(),
  ).toBeVisible();

  // 清理测试草稿避免污染后续用例。
  await returnedMain
    .getByRole("button", { name: "清空", exact: true })
    .click();
});

test("Wave 3 check 3: /drafts compact summary strip、视图切换、非透明禁用态、4 步核对定稿锁定与全文复制", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);

  await page.goto("/drafts", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main h1")).toHaveText("脚本草稿");
  await waitForSettled(page);

  const draftsMain = page.locator("#main");
  const draftList = draftsMain.locator('aside[aria-label="草稿列表"]');
  await expect(draftList).toBeVisible({ timeout: 15_000 });

  // 优先选用未定稿（待确认）的草稿；若已有草稿均被前序套件锁定，则新建并确认一份选题单生成解锁草稿。
  const pendingDraftButton = draftList
    .locator("button")
    .filter({ hasText: "待确认" })
    .first();
  if ((await pendingDraftButton.count()) > 0) {
    await pendingDraftButton.click();
    await waitForSettled(page);
  } else {
    await page.goto("/briefs", { waitUntil: "domcontentloaded" });
    await waitForSettled(page);
    await page
      .locator("#main")
      .getByRole("button", { name: "+ 新建选题单", exact: true })
      .click();
    await page
      .locator("#main")
      .getByLabel("选题标题", { exact: true })
      .fill("Wave3 E2E 定稿状态机验证选题");
    await page
      .locator("#main")
      .getByLabel("目标国家", { exact: true })
      .selectOption("DE");
    await page
      .locator("#main")
      .getByRole("button", { name: "确认通过并生成脚本", exact: true })
      .click();
    await page.waitForURL(/\/drafts\?draft_id=/, { timeout: 25_000 });
    await waitForSettled(page);
  }

  await expect(
    draftsMain.locator('[data-testid="drafts-summary-strip"]'),
  ).toBeVisible();
  await expect(draftsMain.locator(".num-hero")).toHaveCount(0);

  // SpringSegmentedTabs 视图切换：双栏并排对照 / 达人种草稿单栏 / 品牌官方稿单栏。
  const viewTabs = draftsMain.getByRole("tablist", { name: "脚本视图模式" });
  await expect(viewTabs).toBeVisible();
  const splitTab = viewTabs.getByRole("tab", {
    name: "双栏并排对照",
    exact: true,
  });
  const kocTab = viewTabs.getByRole("tab", {
    name: "达人种草稿单栏",
    exact: true,
  });
  const officialTab = viewTabs.getByRole("tab", {
    name: "品牌官方稿单栏",
    exact: true,
  });

  const kocHeading = draftsMain.getByRole("heading", {
    name: "达人种草稿（第一人称真实体验）",
    exact: true,
  });
  const officialHeading = draftsMain.getByRole("heading", {
    name: "品牌官方稿（专业解答与安全说明）",
    exact: true,
  });

  await expect(splitTab).toHaveAttribute("aria-selected", "true");
  await expect(kocHeading).toBeVisible();
  await expect(officialHeading).toBeVisible();

  await kocTab.click();
  await expect(kocTab).toHaveAttribute("aria-selected", "true");
  await expect(kocHeading).toBeVisible();
  await expect(officialHeading).toHaveCount(0);

  await officialTab.click();
  await expect(officialTab).toHaveAttribute("aria-selected", "true");
  await expect(officialHeading).toBeVisible();
  await expect(kocHeading).toHaveCount(0);

  await splitTab.click();
  await expect(splitTab).toHaveAttribute("aria-selected", "true");
  await expect(kocHeading).toBeVisible();
  await expect(officialHeading).toBeVisible();

  // 4 步定稿核对：未勾选提示文案 + 非 opacity 禁用态（opacity === "1"）。
  const checklistSection = draftsMain.locator('section[aria-label="定稿核对"]');
  await expect(checklistSection).toBeVisible();
  const checkboxes = checklistSection.locator('input[type="checkbox"]');
  await expect(checkboxes).toHaveCount(4);

  for (let i = 0; i < 4; i += 1) {
    const box = checkboxes.nth(i);
    if (await box.isChecked()) {
      await box.uncheck();
    }
  }

  const lockButton = checklistSection.getByRole("button", {
    name: "定稿锁定",
    exact: true,
  });
  await expect(lockButton).toBeDisabled();
  await expect(checklistSection).toContainText(
    "还需勾选 4 项核对清单方可定稿",
  );
  const disabledOpacity = await lockButton.evaluate(
    (el) => window.getComputedStyle(el).opacity,
  );
  expect(disabledOpacity).toBe("1");

  // 逐项勾选并观察剩余计数递减，勾选满 4 项后解锁定稿按钮。
  await checkboxes.nth(0).check();
  await expect(checklistSection).toContainText(
    "还需勾选 3 项核对清单方可定稿",
  );
  await expect(lockButton).toBeDisabled();

  for (let i = 1; i < 4; i += 1) {
    await checkboxes.nth(i).check();
  }
  await expect(lockButton).toBeEnabled();
  await lockButton.click();

  await expect(draftsMain.getByText(/已定稿锁定/).first()).toBeVisible({
    timeout: 15_000,
  });
  await expect(checklistSection).toContainText("已定稿锁定");
  await expect(lockButton).toBeDisabled();

  // 定稿锁定后所有核对复选框与脚本文本框均进入只读/禁用态。
  for (let i = 0; i < 4; i += 1) {
    await expect(checkboxes.nth(i)).toBeDisabled();
  }
  const textareas = draftsMain.locator("textarea");
  const textareaCount = await textareas.count();
  expect(textareaCount).toBeGreaterThanOrEqual(6);
  for (let i = 0; i < textareaCount; i += 1) {
    await expect(textareas.nth(i)).toBeDisabled();
    await expect(textareas.nth(i)).toHaveAttribute("readonly", "");
  }

  // 定稿后仍可一键复制含合规标识全文，并同步切为“已复制”。
  await stubClipboard(page);
  const fullCopyButton = draftsMain
    .getByRole("button", { name: "复制含合规标识全文", exact: true })
    .first();
  await expect(fullCopyButton).toBeVisible();
  await expect(fullCopyButton).toBeEnabled();
  await fullCopyButton.click();
  await expect(
    draftsMain.getByRole("button", { name: "已复制", exact: true }).first(),
  ).toBeVisible();
});

test("Wave 3 check 4: 全 9 路由 Light & Dark 双主题巡检（0 console/404、/icon.svg 200、0 canvas、0 渐变、<=1px 溢出、1 个 h1）", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const notFoundUrls: string[] = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });
  page.on("response", (resp) => {
    if (resp.status() === 404) {
      notFoundUrls.push(resp.url());
    }
  });

  await loginAsDemo(page);
  await waitForSettled(page);

  const iconResp = await page.request.get("/icon.svg");
  expect(iconResp.status(), "/icon.svg 必须返回 HTTP 200").toBe(200);
  const iconBody = await iconResp.text();
  expect(iconBody).toContain("<svg");
  expect(iconBody).not.toMatch(/linearGradient|radialGradient|linear-gradient|radial-gradient/i);

  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);

    for (const route of ALL_NINE_ROUTES) {
      await test.step(`${theme} 主题巡检 ${route}`, async () => {
        const resp = await page.goto(route, { waitUntil: "domcontentloaded" });
        expect(resp?.status(), `${theme} ${route} 应返回 200`).toBe(200);
        await waitForSettled(page);

        const activeTheme = await page.evaluate(
          () => document.documentElement.getAttribute("data-theme") ?? "light",
        );
        expect(activeTheme, `${route} 应保持 ${theme} 主题`).toBe(theme);

        await expect(page.locator("#main h1")).toHaveCount(1);
        expect(
          await page.locator("canvas").count(),
          `${theme} ${route} 不应存在 <canvas>`,
        ).toBe(0);

        const gradientHits = await page.evaluate(() => {
          const hits: string[] = [];
          const nodes = document.querySelectorAll(
            "header, main, footer, header *, main *, footer *",
          );
          for (const el of nodes) {
            const bg = window.getComputedStyle(el).backgroundImage || "";
            if (/linear-gradient|radial-gradient/i.test(bg)) {
              hits.push(`${el.tagName}:${bg.slice(0, 60)}`);
              if (hits.length >= 5) break;
            }
          }
          if (
            document.querySelectorAll("linearGradient, radialGradient").length >
            0
          ) {
            hits.push("svg:gradient");
          }
          return hits;
        });
        expect(
          gradientHits,
          `${theme} ${route} 不应包含 CSS/SVG 渐变：${gradientHits.join(", ")}`,
        ).toEqual([]);

        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        expect(
          overflow,
          `${theme} ${route} 横向溢出必须 <= 1px`,
        ).toBeLessThanOrEqual(1);
      });
    }
  }

  // 恢复默认浅色主题。
  await setTheme(page, "light");

  expect(
    consoleErrors,
    `发现 console error: ${consoleErrors.join(" | ")}`,
  ).toEqual([]);
  expect(pageErrors, `发现 pageerror: ${pageErrors.join(" | ")}`).toEqual([]);
  expect(
    notFoundUrls,
    `发现 HTTP 404 资源: ${notFoundUrls.join(", ")}`,
  ).toEqual([]);
});
