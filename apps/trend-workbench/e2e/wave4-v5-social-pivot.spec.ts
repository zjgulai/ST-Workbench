import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const DEMO_EMAIL = process.env.E2E_DEMO_EMAIL ?? "";
const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? "";
const SCREENSHOT_DIR =
  process.env.WAVE4_SCREENSHOT_DIR ??
  "/Users/pray/.gemini/antigravity/brain/889d3dd6-23be-47aa-9697-f1470fd75741";

const ALL_ROUTES = [
  "/overview",
  "/topic-radar",
  "/topic-radar?view=candidates",
  "/topic-radar?view=analytics",
  "/profiles",
  "/watchlist",
  "/voc",
  "/virals",
  "/briefs",
  "/drafts",
  "/sources",
] as const;

const HERO_ROUTES = new Set(["/overview", "/profiles", "/sources"]);
const WORKBENCH_ZERO_HERO_ROUTES = new Set([
  "/topic-radar",
  "/watchlist",
  "/voc",
  "/virals",
  "/briefs",
  "/drafts",
]);

const FORBIDDEN_DOM_TERMS = [
  "实网",
  "离线",
  "话题雷达",
  "/api/",
  "discovery_track",
  "needs_market_variant",
  "excluded_no_content",
  "out_of_scope_minor_line",
  "monid_proxy_first",
  "us_tk_platform_total",
  "pending_platform_verify",
  "authoritative_seed_retained",
  "TIKHUB_API_KEY",
  "MONID_API_KEY",
  "EXA_API_KEY",
  "\u2014",
  "\u2713",
  "\u2717",
  "\u26a0",
  "\u25cf",
  "\u25b2",
  "\u2192",
  "\u2197",
] as const;

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const BROKEN_IG_RE = /instagram\.com\/p\/\d+(?:\/|$|\?)/i;

async function waitSettled(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  await expect
    .poll(async () => page.locator('[aria-busy="true"]').count(), { timeout: 6_000 })
    .toBe(0)
    .catch(() => {});
  await page.waitForTimeout(150);
}

async function login(page: Page): Promise<void> {
  if (!DEMO_EMAIL || !DEMO_PASSWORD) {
    throw new Error("缺少 E2E_DEMO_EMAIL / E2E_DEMO_PASSWORD 环境变量");
  }
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.locator("#login-email").fill(DEMO_EMAIL);
  await page.locator("#login-password").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
    .toBe("/overview");
  await waitSettled(page);
}

async function scanDomHygiene(page: Page, route: string): Promise<void> {
  const report = await page.evaluate(
    ({ terms }) => {
      const text = document.body.innerText ?? "";
      const hits: string[] = [];
      for (const term of terms) {
        if (text.includes(term)) hits.push(term);
      }
      const canvases = document.querySelectorAll("canvas").length;
      const gradients: string[] = [];
      const nodes = document.querySelectorAll<HTMLElement>("body *");
      for (let i = 0; i < Math.min(nodes.length, 600); i += 1) {
        const bg = getComputedStyle(nodes[i]!).backgroundImage;
        if (bg && /(linear|radial|conic)-gradient\(/i.test(bg)) {
          gradients.push(`${nodes[i]!.tagName}:${bg.slice(0, 48)}`);
          if (gradients.length >= 3) break;
        }
      }
      const links = Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]")).map(
        (a) => a.href,
      );
      const navTabs = document.querySelectorAll(
        'header.sticky [aria-label="主导航"] [role="tab"], header.sticky [aria-label="主导航"] a, header.sticky [aria-label="主导航"] button',
      ).length;
      const heroCount = document.querySelectorAll("#main .num-hero").length;
      const firstRow = document.querySelector("#main table tbody tr");
      const firstRowY = firstRow ? firstRow.getBoundingClientRect().top : null;
      return {
        hits,
        canvases,
        gradients,
        links,
        navTabs,
        heroCount,
        firstRowY,
        sampleText: text.slice(0, 40000),
      };
    },
    { terms: FORBIDDEN_DOM_TERMS },
  );

  expect(report.hits, `${route} 不得含禁用词/符号：${report.hits.join(", ")}`).toEqual([]);
  expect(EMOJI_RE.test(report.sampleText), `${route} 不得含 Emoji`).toBe(false);
  expect(report.canvases, `${route} 不得渲染 <canvas>`).toBe(0);
  expect(report.gradients, `${route} 不得含 CSS 渐变：${report.gradients.join(", ")}`).toEqual([]);
  const brokenIg = report.links.filter((href) => BROKEN_IG_RE.test(href));
  expect(brokenIg, `${route} 不得存在 IG 纯数字死链`).toEqual([]);
  expect(report.navTabs, `${route} 顶栏必须恰好 5 枚胶囊`).toBe(5);

  const basePath = route.split("?")[0]!;
  if (HERO_ROUTES.has(basePath) && route === basePath) {
    expect(report.heroCount, `${route} 应有 3 张 HeroKpiCard`).toBe(3);
  }
  if (WORKBENCH_ZERO_HERO_ROUTES.has(basePath) && route === basePath) {
    expect(report.heroCount, `${route} 作业页必须 0 个 .num-hero`).toBe(0);
  }
  if (route === "/topic-radar") {
    expect(report.firstRowY, `${route} 应渲染主表首行`).not.toBeNull();
    expect(
      report.firstRowY!,
      `${route} 首行 Y (${Math.round(report.firstRowY!)}px) 须 <= 270px`,
    ).toBeLessThanOrEqual(270);
  }
}

test.describe.configure({ mode: "serial" });

test("Wave 4 E2E: 9 routes + views hygiene at 1280x800 and 1440x900", async ({ page }) => {
  test.setTimeout(180_000);
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("response", (resp) => {
    if (resp.status() >= 400 && !resp.url().includes("/favicon")) {
      failedRequests.push(`${resp.status()} ${resp.url()}`);
    }
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page);

  for (const vp of [
    { width: 1280, height: 800 },
    { width: 1440, height: 900 },
  ] as const) {
    await page.setViewportSize(vp);
    for (const route of ALL_ROUTES) {
      const resp = await page.goto(route, { waitUntil: "domcontentloaded" });
      expect(resp?.status(), `${route} HTTP 200`).toBe(200);
      await waitSettled(page);
      await scanDomHygiene(page, route);
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/overview", { waitUntil: "domcontentloaded" });
  await waitSettled(page);
  await page.screenshot({ path: join(SCREENSHOT_DIR, "wave4_overview_1440.png"), fullPage: true });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/topic-radar", { waitUntil: "domcontentloaded" });
  await waitSettled(page);
  await page.screenshot({ path: join(SCREENSHOT_DIR, "wave4_topic_radar_1280.png"), fullPage: false });

  expect(consoleErrors, `console_errors: ${consoleErrors.join(" | ")}`).toEqual([]);
  expect(failedRequests, `failed_requests: ${failedRequests.join(" | ")}`).toEqual([]);
});

test("Wave 4 E2E: /topic-radar interactive filters, drawer, modals, xlsx export, /sources dual channel & theme", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("response", (resp) => {
    if (resp.status() >= 400 && !resp.url().includes("/favicon")) {
      failedRequests.push(`${resp.status()} ${resp.url()}`);
    }
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);

  await page.goto("/topic-radar", { waitUntil: "domcontentloaded" });
  await waitSettled(page);

  // 1) Preset pills: 职场妈妈 & 待当地校验
  const wmBtn = page.getByTestId("preset-working-moms-btn");
  await wmBtn.click();
  await waitSettled(page);
  await expect(page.locator("#main table tbody tr").first()).toBeVisible();

  const variantBtn = page.getByTestId("preset-needs-variant-btn");
  await variantBtn.click();
  await waitSettled(page);
  await expect(page.locator("#main table tbody tr").first()).toBeVisible();

  // Reset back to full list and open ResizableDrawer on first row
  await page.goto("/topic-radar", { waitUntil: "domcontentloaded" });
  await waitSettled(page);
  await page.locator("#main table tbody tr").first().click();
  await waitSettled(page);
  const v5Section = page.getByTestId("drawer-v5-decision-section");
  await expect(v5Section).toBeVisible();
  const drawerText = await v5Section.innerText();
  expect(drawerText).toContain("来源业务搜索词");
  expect(drawerText).toContain("共现原帖数");
  expect(drawerText).toContain("人群与场景");
  expect(drawerText).toContain("补充自然短语");
  await page.screenshot({ path: join(SCREENSHOT_DIR, "wave4_drawer_v5_1440.png"), fullPage: false });
  await page.keyboard.press("Escape");
  await waitSettled(page);

  // 2) Dual-mode social import modal
  await page.getByTestId("open-social-import-btn").click();
  await waitSettled(page);
  const importDialog = page.getByRole("dialog");
  await expect(importDialog).toBeVisible();
  await expect(importDialog).toContainText("导入社媒词表");
  await expect(importDialog).toContainText("上传社媒词表");
  await expect(importDialog).toContainText("飞书表格 / SEO 词表粘贴");
  await page.keyboard.press("Escape");
  await waitSettled(page);

  // 3) Social expand modal dry_run estimate lock
  await page.getByTestId("open-social-expand-btn").click();
  await waitSettled(page);
  const confirmBtn = page.getByTestId("social-expand-confirm-btn");
  await expect(confirmBtn).toBeDisabled();
  await page.getByTestId("social-expand-estimate-btn").click();
  await waitSettled(page);
  await expect(confirmBtn).toBeEnabled();
  await page.screenshot({ path: join(SCREENSHOT_DIR, "wave4_expand_modal_1440.png"), fullPage: false });
  await page.keyboard.press("Escape");
  await waitSettled(page);

  // 4) Export v5 4-sheet wide table (.xlsx) binary verification
  await page.locator('button[aria-controls="excel-io-menu"]').click();
  const [download, exportResp] = await Promise.all([
    page.waitForEvent("download"),
    page.waitForResponse((r) => r.url().includes("v5-candidate-pool.xlsx")),
    page.getByTestId("menu-export-v5-wide-xlsx-btn").click(),
  ]);
  expect(exportResp.status()).toBe(200);
  const dlPath = await download.path();
  expect(dlPath).not.toBeNull();
  const buf = readFileSync(dlPath!);
  expect(buf.length).toBeGreaterThan(100_000);
  expect(buf.subarray(0, 4).toString("binary")).toBe("PK\x03\x04");

  // 5) /sources dual-channel real telemetry card + zero secret leaks
  await page.goto("/sources", { waitUntil: "domcontentloaded" });
  await waitSettled(page);
  const dualCard = page.getByTestId("sources-dual-channel-card");
  await expect(dualCard).toBeVisible();
  const dualText = await dualCard.innerText();
  expect(dualText).toContain("TikHub");
  expect(dualText).toContain("Monid");
  expect(dualText).not.toContain("TIKHUB_API_KEY");
  expect(dualText).not.toContain("MONID_API_KEY");
  await page.screenshot({ path: join(SCREENSHOT_DIR, "wave4_sources_dual_1440.png"), fullPage: true });

  // 6) Light / Dark theme toggle
  const themeBtn = page
    .locator('button[aria-label="切换为深色主题"], button[aria-label="切换为浅色主题"]')
    .first();
  await themeBtn.click();
  await waitSettled(page);
  await page.screenshot({ path: join(SCREENSHOT_DIR, "wave4_sources_dark_1440.png"), fullPage: true });
  await themeBtn.click();
  await waitSettled(page);

  expect(consoleErrors, `console_errors: ${consoleErrors.join(" | ")}`).toEqual([]);
  expect(failedRequests, `failed_requests: ${failedRequests.join(" | ")}`).toEqual([]);
});
