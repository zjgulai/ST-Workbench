import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

const DEMO_EMAIL = process.env.E2E_DEMO_EMAIL ?? "";
const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? "";
const SCREENSHOT_DIR =
  "/Users/pray/.gemini/antigravity/brain/2980a261-5e2d-4e20-b818-93abbc524989";

interface AboveFoldMetric {
  route: string;
  viewport: string;
  firstDataRowTop: number;
  visibleRowCount: number;
  totalRows: number;
}

interface CandidatesProof {
  viewport: string;
  scrollHeight: number;
  needsDocHScroll: boolean;
  needsContainerHScroll: boolean;
  rightmostExcludeRight: number;
  viewportWidth: number;
}

interface PresetStripProof {
  viewport: string;
  stripClientWidth: number;
  stripScrollWidth: number;
  hasOverflow: boolean;
  plFullyVisible: boolean;
  globalFullyVisible: boolean;
  hasStepButtons: boolean;
  gradientCount: number;
}

interface WaveR2TruthReport {
  aboveFold: AboveFoldMetric[];
  candidatesLayout: CandidatesProof[];
  candidatesJFocusBoxShadow: string;
  candidatesPaginationText: string;
  candidatesPaginationRequestUrl: string;
  drawerProof: {
    targetHashtag: string;
    draggedWidth: number;
    bodyScrollTop: number;
    footerOutsideBody: boolean;
    bodyBottom: number;
    footerTop: number;
    overlapPx: number;
    forbiddenMatches: string[];
  };
  presetStrip: PresetStripProof[];
  analyticsGapCheck: {
    topSummaryGap: number | null;
    matrixBadgeGap: number | null;
    cellsWithCi: number;
    cellsWithMonitor: number;
  };
  sourcesProof: {
    totalButtonCount: number;
    eventsHasSnakeCase: boolean;
    eventsSnakeCaseMatches: string[];
    eventsHasDuplicate402: boolean;
    heroNumberCount: number;
    hasProbeBalanceButton: boolean;
  };
  screenshots: Array<{ path: string; caption: string }>;
}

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

async function ensureLightTheme(page: Page): Promise<void> {
  const current = await page.evaluate(
    () => document.documentElement.getAttribute("data-theme") ?? "light",
  );
  if (current === "dark") {
    const toggle = page
      .locator("header.sticky")
      .getByRole("button", { name: /浅色|深色|暗色|主题/ })
      .first();
    await toggle.click();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.getAttribute("data-theme")),
      )
      .not.toBe("dark");
  }
}

async function measureTableAboveFold(
  page: Page,
  route: string,
  viewport: { width: number; height: number },
): Promise<AboveFoldMetric> {
  const table = page.locator("#main table").first();
  await expect(table.locator("tbody tr").first()).toBeVisible({
    timeout: 15_000,
  });
  const metrics = await page.evaluate((vh) => {
    const rows = Array.from(document.querySelectorAll("#main table tbody tr"));
    const firstRect = rows[0]?.getBoundingClientRect();
    const firstDataRowTop = firstRect ? Math.round(firstRect.top) : -1;
    let visibleRowCount = 0;
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (rect.height > 0 && rect.top >= 0 && rect.bottom <= vh) {
        visibleRowCount += 1;
      }
    }
    return {
      firstDataRowTop,
      visibleRowCount,
      totalRows: rows.length,
    };
  }, viewport.height);

  return {
    route,
    viewport: `${viewport.width}x${viewport.height}`,
    ...metrics,
  };
}

async function saveShot(
  page: Page,
  fileName: string,
  caption: string,
  report: WaveR2TruthReport,
): Promise<void> {
  const target = path.join(SCREENSHOT_DIR, fileName);
  await page.screenshot({ path: target, fullPage: false });
  report.screenshots.push({ path: target, caption });
  process.stdout.write(`Screenshot: ${target} | ${caption}\n`);
}

test.describe.configure({ mode: "serial" });

test("Wave R2: 4 Playwright proofs, visual telemetry report & 6 1440x900 Light screenshots", async ({
  page,
}) => {
  const report: WaveR2TruthReport = {
    aboveFold: [],
    candidatesLayout: [],
    candidatesJFocusBoxShadow: "",
    candidatesPaginationText: "",
    candidatesPaginationRequestUrl: "",
    drawerProof: {
      targetHashtag: "",
      draggedWidth: 0,
      bodyScrollTop: 0,
      footerOutsideBody: false,
      bodyBottom: 0,
      footerTop: 0,
      overlapPx: 0,
      forbiddenMatches: [],
    },
    presetStrip: [],
    analyticsGapCheck: {
      topSummaryGap: null,
      matrixBadgeGap: null,
      cellsWithCi: 0,
      cellsWithMonitor: 0,
    },
    sourcesProof: {
      totalButtonCount: 0,
      eventsHasSnakeCase: false,
      eventsSnakeCaseMatches: [],
      eventsHasDuplicate402: false,
      heroNumberCount: 0,
      hasProbeBalanceButton: false,
    },
    screenshots: [],
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await ensureLightTheme(page);

  // Proof 1: Above-the-fold firstDataRowTop <= 270 and visible rows >= 7 (>= 8 on /topic-radar).
  const aboveFoldRoutes = [
    "/topic-radar",
    "/topic-radar?view=candidates",
    "/watchlist",
  ] as const;

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
  ] as const) {
    await page.setViewportSize(viewport);
    for (const route of aboveFoldRoutes) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await waitForSettled(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      const metric = await measureTableAboveFold(page, route, viewport);
      report.aboveFold.push(metric);

      expect(
        metric.firstDataRowTop,
        `${route} @ ${metric.viewport} firstDataRowTop 应 <= 270，实际 ${metric.firstDataRowTop}`,
      ).toBeLessThanOrEqual(270);
      expect(metric.firstDataRowTop).toBeGreaterThan(0);

      if (viewport.width === 1280 && viewport.height === 800) {
        const minRows = route === "/topic-radar" ? 8 : 7;
        expect(
          metric.visibleRowCount,
          `${route} @ 1280x800 首屏完整可见行应 >= ${minRows}，实际 ${metric.visibleRowCount}`,
        ).toBeGreaterThanOrEqual(minRows);
      }
    }
  }

  // Proof 2: /topic-radar?view=candidates scrollHeight, zero H-scroll, 剔除 edge, J focus bar, server pagination.
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
  ] as const) {
    await page.setViewportSize(viewport);
    await page.goto("/topic-radar?view=candidates", {
      waitUntil: "domcontentloaded",
    });
    await waitForSettled(page);
    await page.evaluate(() => window.scrollTo(0, 0));

    const pool = page.locator('[aria-label="各品线 MC 待筛候选池列表"]');
    await expect(pool).toBeVisible({ timeout: 15_000 });
    await expect(pool.locator("tbody tr").first()).toBeVisible({
      timeout: 15_000,
    });

    const layout = await page.evaluate(() => {
      const scrollHeight = document.documentElement.scrollHeight;
      const needsDocHScroll =
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 1;

      const table = document.querySelector(
        '[aria-label="各品线 MC 待筛候选池列表"] table',
      );
      const container = table?.closest(".overflow-x-auto") ?? table?.parentElement;
      const needsContainerHScroll = container
        ? container.scrollWidth > container.clientWidth + 1
        : false;

      const excludeButtons = Array.from(
        document.querySelectorAll(
          '[aria-label="各品线 MC 待筛候选池列表"] tbody tr button',
        ),
      ).filter((btn) => (btn.textContent ?? "").trim() === "剔除");
      let rightmostExcludeRight = 0;
      for (const btn of excludeButtons) {
        const right = btn.getBoundingClientRect().right;
        if (right > rightmostExcludeRight) rightmostExcludeRight = right;
      }

      return {
        scrollHeight,
        needsDocHScroll,
        needsContainerHScroll,
        rightmostExcludeRight: Math.round(rightmostExcludeRight),
        viewportWidth: window.innerWidth,
      };
    });

    report.candidatesLayout.push({
      viewport: `${viewport.width}x${viewport.height}`,
      ...layout,
    });

    expect(
      layout.scrollHeight,
      `candidates @ ${viewport.width}x${viewport.height} scrollHeight 应 <= 2400，实际 ${layout.scrollHeight}`,
    ).toBeLessThanOrEqual(2400);
    expect(
      layout.needsDocHScroll,
      `candidates @ ${viewport.width}x${viewport.height} 页面级不应横向溢出`,
    ).toBe(false);
    expect(
      layout.needsContainerHScroll,
      `candidates @ ${viewport.width}x${viewport.height} 表格容器不应横向滚动`,
    ).toBe(false);
    expect(
      layout.rightmostExcludeRight,
      `candidates @ ${viewport.width}x${viewport.height} 剔除按钮右边界 ${layout.rightmostExcludeRight} 应 <= ${viewport.width}`,
    ).toBeLessThanOrEqual(viewport.width);
  }

  // Screenshot 2: /topic-radar?view=candidates @ 1440x900 Light + J focus + pagination check.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/topic-radar?view=candidates", {
    waitUntil: "domcontentloaded",
  });
  await waitForSettled(page);
  await ensureLightTheme(page);
  await page.evaluate(() => window.scrollTo(0, 0));

  const pool = page.locator('[aria-label="各品线 MC 待筛候选池列表"]');
  await expect(pool.locator("tbody tr").first()).toBeVisible({
    timeout: 15_000,
  });

  await page.locator("#main h1").click();
  await page.keyboard.press("j");
  const focusedRow = pool.locator('tbody tr[data-focused="true"]').first();
  await expect(focusedRow).toBeVisible({ timeout: 5_000 });
  const focusShadows = await focusedRow.evaluate((el) => {
    const trShadow = window.getComputedStyle(el).boxShadow;
    const firstTd = el.querySelector("td");
    const tdShadow = firstTd ? window.getComputedStyle(firstTd).boxShadow : "none";
    return { trShadow, tdShadow };
  });
  const effectiveFocusShadow =
    focusShadows.trShadow !== "none"
      ? focusShadows.trShadow
      : focusShadows.tdShadow;
  report.candidatesJFocusBoxShadow = `tr=${focusShadows.trShadow} | td=${focusShadows.tdShadow}`;
  expect(
    effectiveFocusShadow,
    `J 键聚焦行应呈现 3px 左侧高亮竖条，实际 boxShadow: ${report.candidatesJFocusBoxShadow}`,
  ).toContain("3px");

  await saveShot(
    page,
    "wave-r2-candidates.png",
    "Candidates queue compact 25-row layout at 1440x900",
    report,
  );

  // Server pagination: click 下一页 -> GET /api/topic-radar/items?status=candidate&limit=25&offset=25.
  const pagination = page.locator('[data-testid="candidates-pagination"]');
  await expect(pagination).toBeVisible();
  const nextPageBtn = pagination.getByRole("button", {
    name: "下一页",
    exact: true,
  });
  await expect(nextPageBtn).toBeEnabled();

  const page2RespPromise = page.waitForResponse(
    (resp) => {
      try {
        const u = new URL(resp.url());
        return (
          resp.request().method() === "GET" &&
          u.pathname === "/api/topic-radar/items" &&
          u.searchParams.get("status") === "candidate" &&
          u.searchParams.get("limit") === "25" &&
          u.searchParams.get("offset") === "25"
        );
      } catch {
        return false;
      }
    },
    { timeout: 15_000 },
  );
  await nextPageBtn.click();
  const page2Resp = await page2RespPromise;
  expect(page2Resp.status()).toBe(200);
  report.candidatesPaginationRequestUrl = page2Resp.url();
  await waitForSettled(page);
  const paginationText = (await pagination.innerText()).replace(/\s+/g, " ").trim();
  report.candidatesPaginationText = paginationText;
  expect(
    paginationText,
    `翻页后应渲染第 2 页区间，实际文本：${paginationText}`,
  ).toContain("第 26-50 条");

  // Proof 4a: /topic-radar preset strip zero clipping @ 1440x900 & 1280x800 + screenshot 1.
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
  ] as const) {
    await page.setViewportSize(viewport);
    await page.goto("/topic-radar", { waitUntil: "domcontentloaded" });
    await waitForSettled(page);
    await page.evaluate(() => window.scrollTo(0, 0));

    const stripProof = await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("#main button"));
      const pressedButtons = buttons.filter((b) =>
        b.hasAttribute("aria-pressed"),
      );
      const plBtn = pressedButtons.find((b) =>
        /^PL(\s*[\d,]+)?$/.test((b.textContent ?? "").trim()),
      );
      const globalBtn = pressedButtons.find((b) =>
        /^全球(\s*[\d,]+)?$/.test((b.textContent ?? "").trim()),
      );
      let stripEl: HTMLElement | null = plBtn?.parentElement ?? null;
      while (stripEl && stripEl.id !== "main") {
        const s = window.getComputedStyle(stripEl);
        if (
          (s.overflowX === "auto" ||
            s.overflowX === "scroll" ||
            s.overflowX === "hidden") &&
          stripEl.contains(globalBtn ?? null)
        ) {
          break;
        }
        stripEl = stripEl.parentElement;
      }
      const targetStrip = stripEl ?? plBtn?.parentElement ?? null;
      const stripRect = targetStrip?.getBoundingClientRect();
      const plRect = plBtn?.getBoundingClientRect();
      const globalRect = globalBtn?.getBoundingClientRect();
      const plFullyVisible = Boolean(
        stripRect &&
          plRect &&
          plRect.left >= stripRect.left - 1 &&
          plRect.right <= stripRect.right + 1,
      );
      const globalFullyVisible = Boolean(
        stripRect &&
          globalRect &&
          globalRect.left >= stripRect.left - 1 &&
          globalRect.right <= stripRect.right + 1,
      );

      const hasStepButtons = buttons.some((btn) =>
        /向左滚动预设视图|向右滚动预设视图/.test(
          btn.getAttribute("aria-label") ?? "",
        ),
      );
      let gradientCount = 0;
      const scope = document.querySelectorAll("header *, main *, footer *");
      for (const el of scope) {
        const bg = window.getComputedStyle(el).backgroundImage || "";
        if (/linear-gradient|radial-gradient/i.test(bg)) {
          gradientCount += 1;
        }
      }
      return {
        stripClientWidth: Math.round(targetStrip?.clientWidth ?? 0),
        stripScrollWidth: Math.round(targetStrip?.scrollWidth ?? 0),
        hasOverflow: targetStrip
          ? targetStrip.scrollWidth > targetStrip.clientWidth + 1
          : false,
        plFullyVisible,
        globalFullyVisible,
        hasStepButtons,
        gradientCount,
      };
    });

    report.presetStrip.push({
      viewport: `${viewport.width}x${viewport.height}`,
      ...stripProof,
    });

    expect(
      stripProof.gradientCount,
      `preset strip @ ${viewport.width}x${viewport.height} 不得存在 CSS 渐变`,
    ).toBe(0);
    expect(
      (stripProof.plFullyVisible && stripProof.globalFullyVisible) ||
        stripProof.hasStepButtons,
      `preset strip @ ${viewport.width}x${viewport.height} PL/全球 胶囊不得半字裁切且无翻页微按钮：${JSON.stringify(stripProof)}`,
    ).toBe(true);
  }

  // Return to 1440x900 Light for /topic-radar & Drawer proof + screenshots.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/topic-radar", { waitUntil: "domcontentloaded" });
  await waitForSettled(page);
  await ensureLightTheme(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await saveShot(
    page,
    "wave-r2-topic-radar.png",
    "Topic radar compact toolbar and above-fold rows",
    report,
  );

  // Proof 3: Drawer physical isolation (#NursingBra or first row).
  const searchInput = page.locator("#main").getByLabel("关键词搜索", {
    exact: true,
  });
  const nursingRespPromise = page
    .waitForResponse(
      (resp) => {
        try {
          const u = new URL(resp.url());
          return (
            u.pathname === "/api/topic-radar/items" &&
            (u.searchParams.get("q") ?? "").toLowerCase().includes("nursingbra")
          );
        } catch {
          return false;
        }
      },
      { timeout: 10_000 },
    )
    .catch(() => null);
  await searchInput.fill("NursingBra");
  await nursingRespPromise;
  await waitForSettled(page);

  const nursingRows = page
    .locator("#main table tbody tr")
    .filter({ hasText: /NursingBra/i });
  if ((await nursingRows.count()) === 0) {
    await page
      .locator("#main")
      .getByRole("button", { name: "重置筛选", exact: true })
      .click();
    await waitForSettled(page);
  }

  const targetRow =
    (await nursingRows.count()) > 0
      ? nursingRows.first()
      : page.locator("#main table tbody tr").first();
  await expect(targetRow).toBeVisible({ timeout: 15_000 });
  report.drawerProof.targetHashtag = (
    await targetRow.locator("td").first().innerText()
  )
    .replace(/\s+/g, " ")
    .trim();
  await targetRow.getByRole("button", { name: "详情", exact: true }).click();

  const drawer = page.locator('[data-testid="resizable-drawer"]');
  const handle = page.locator('[data-testid="resizable-drawer-handle"]');
  const body = page.locator('[data-testid="resizable-drawer-body"]');
  const footer = page.locator('[data-testid="resizable-drawer-footer"]');
  await expect(drawer).toBeVisible();
  await expect(body).toBeVisible();
  await expect(footer).toBeVisible();

  const drawerBox = (await drawer.boundingBox())!;
  const handleBox = (await handle.boundingBox())!;
  const deltaTo660 = 660 - drawerBox.width;
  if (Math.abs(deltaTo660) > 6) {
    const hx = handleBox.x + handleBox.width / 2;
    const hy = handleBox.y + handleBox.height / 2;
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx - deltaTo660, hy, { steps: 10 });
    await page.mouse.up();
  }

  await expect
    .poll(async () => Math.round((await drawer.boundingBox())?.width ?? 0))
    .toBeGreaterThanOrEqual(580);
  report.drawerProof.draggedWidth = Math.round(
    (await drawer.boundingBox())!.width,
  );

  // Scroll drawer body down and verify physical external footer separation (0px overlap).
  const scrollMetrics = await page.evaluate(() => {
    const b = document.querySelector('[data-testid="resizable-drawer-body"]');
    const f = document.querySelector('[data-testid="resizable-drawer-footer"]');
    if (!b || !f) {
      throw new Error("缺少 resizable-drawer-body 或 resizable-drawer-footer");
    }
    b.scrollTop = 180;
    const bodyRect = b.getBoundingClientRect();
    const footerRect = f.getBoundingClientRect();
    const footerOutsideBody = !b.contains(f);
    return {
      bodyScrollTop: Math.round(b.scrollTop),
      footerOutsideBody,
      bodyBottom: Math.round(bodyRect.bottom),
      footerTop: Math.round(footerRect.top),
      overlapPx: Math.max(0, Math.round(bodyRect.bottom) - Math.round(footerRect.top)),
    };
  });
  Object.assign(report.drawerProof, scrollMetrics);

  expect(
    scrollMetrics.footerOutsideBody,
    "resizable-drawer-footer 必须在 resizable-drawer-body 外部独立节点",
  ).toBe(true);
  expect(
    scrollMetrics.bodyBottom,
    `drawer body 底边 ${scrollMetrics.bodyBottom} 必须 <= footer 顶边 ${scrollMetrics.footerTop}`,
  ).toBeLessThanOrEqual(scrollMetrics.footerTop);

  // Risk-zoned footer buttons.
  await expect(
    footer.getByRole("button", { name: "单条刷新 (耗1次额度)", exact: true }),
  ).toBeVisible();
  await expect(
    footer.getByRole("button", { name: /^(归档|已归档)$/ }),
  ).toBeVisible();
  await expect(
    footer.getByRole("button", { name: "去写选题", exact: true }),
  ).toBeVisible();
  await expect(
    footer.getByRole("button", { name: "保存属性", exact: true }),
  ).toBeVisible();

  const drawerText = await drawer.innerText();
  const forbiddenMatches = drawerText.match(/TikHub|hashtag_detail/gi) ?? [];
  report.drawerProof.forbiddenMatches = forbiddenMatches;
  expect(
    forbiddenMatches,
    `抽屉可见正文不得出现 TikHub 或 hashtag_detail：${forbiddenMatches.join(", ")}`,
  ).toEqual([]);

  await saveShot(
    page,
    "wave-r2-drawer-open.png",
    "Hashtag drawer physical external footer at 660px",
    report,
  );

  await drawer.getByRole("button", { name: "关闭抽屉", exact: true }).click();
  await expect(drawer).toBeHidden();

  // Proof 4b: /topic-radar?view=analytics single authoritative gap count + cell 词/监测 text.
  await page.goto("/topic-radar?view=analytics", {
    waitUntil: "domcontentloaded",
  });
  await waitForSettled(page);
  const dashboard = page.locator('[aria-label="词库全景仪表盘"]');
  await expect(dashboard).toBeVisible({ timeout: 20_000 });
  const gapBadge = dashboard.locator('[data-testid="analytics-matrix-gap-badge"]');
  await expect(gapBadge).toBeVisible();

  const analyticsMetrics = await page.evaluate(() => {
    const dash = document.querySelector('[aria-label="词库全景仪表盘"]');
    const badge = document.querySelector(
      '[data-testid="analytics-matrix-gap-badge"]',
    );
    const dashText = dash?.textContent ?? "";
    const topMatch = /缺词\s*(\d+)\s*格/.exec(dashText);
    const badgeText = (badge?.textContent ?? "").trim();
    const badgeMatch = /缺词\s*(\d+)\s*格/.exec(badgeText);
    const matrixBadgeGap = badgeMatch
      ? Number(badgeMatch[1])
      : badgeText.includes("无空白缺口")
        ? 0
        : null;
    const cells = Array.from(
      document.querySelectorAll(
        '[aria-label="各市场与五大品线关键词覆盖离散矩阵"] [role="gridcell"]',
      ),
    );
    const cellsWithCi = cells.filter((c) =>
      /\d+\s*词/.test(c.textContent ?? ""),
    ).length;
    const cellsWithMonitor = cells.filter((c) =>
      /\d+\s*监测/.test(c.textContent ?? ""),
    ).length;
    return {
      topSummaryGap: topMatch ? Number(topMatch[1]) : null,
      matrixBadgeGap,
      cellsWithCi,
      cellsWithMonitor,
    };
  });
  report.analyticsGapCheck = analyticsMetrics;

  expect(analyticsMetrics.matrixBadgeGap).not.toBeNull();
  expect(analyticsMetrics.topSummaryGap).not.toBeNull();
  expect(
    analyticsMetrics.topSummaryGap,
    `顶部摘要缺词格数 ${analyticsMetrics.topSummaryGap} 必须等于矩阵角标 ${analyticsMetrics.matrixBadgeGap}`,
  ).toBe(analyticsMetrics.matrixBadgeGap);
  expect(analyticsMetrics.cellsWithCi).toBeGreaterThan(0);
  expect(analyticsMetrics.cellsWithMonitor).toBeGreaterThan(0);

  // Screenshots: /watchlist and /profiles at 1440x900 Light.
  await page.goto("/watchlist", { waitUntil: "domcontentloaded" });
  await waitForSettled(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await saveShot(
    page,
    "wave-r2-watchlist.png",
    "Watchlist compact summary strip and rows",
    report,
  );

  await page.goto("/profiles", { waitUntil: "domcontentloaded" });
  await waitForSettled(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await saveShot(
    page,
    "wave-r2-profiles.png",
    "Profiles 2x2 plus full-width selling-point card",
    report,
  );

  // Proof 4c: /sources button count < 30 + zero snake_case & duplicate 402 in events table + screenshot.
  await page.goto("/sources", { waitUntil: "domcontentloaded" });
  await waitForSettled(page);
  await page.evaluate(() => window.scrollTo(0, 0));

  const sourcesMetrics = await page.evaluate(() => {
    const totalButtonCount = document.querySelectorAll("button").length;
    const eventsSection = document.querySelector(
      'section[aria-label="近期采集请求事件明细表"]',
    );
    const eventsText = (eventsSection?.textContent ?? "").trim();
    const snakeMatches = Array.from(
      new Set(eventsText.match(/\b[a-z]+_[a-z0-9_]+\b/g) ?? []),
    );
    const hasDuplicate402 = eventsText.includes("HTTP 402 · http_402");
    const heroNumberCount = document.querySelectorAll("#main .num-hero").length;
    const hasProbeBalanceButton = Array.from(
      document.querySelectorAll("#main button"),
    ).some((btn) => (btn.textContent ?? "").trim().includes("点击核查余额"));
    return {
      totalButtonCount,
      eventsHasSnakeCase: snakeMatches.length > 0,
      eventsSnakeCaseMatches: snakeMatches,
      eventsHasDuplicate402: hasDuplicate402,
      heroNumberCount,
      hasProbeBalanceButton,
    };
  });
  report.sourcesProof = sourcesMetrics;

  expect(
    sourcesMetrics.totalButtonCount,
    `/sources 全页 button 总数应 < 30，实际 ${sourcesMetrics.totalButtonCount}`,
  ).toBeLessThan(30);
  expect(
    sourcesMetrics.eventsSnakeCaseMatches,
    `/sources 事件表不应出现 snake_case：${sourcesMetrics.eventsSnakeCaseMatches.join(", ")}`,
  ).toEqual([]);
  expect(
    sourcesMetrics.eventsHasDuplicate402,
    "/sources 事件表不应出现 HTTP 402 · http_402",
  ).toBe(false);

  await saveShot(
    page,
    "wave-r2-sources.png",
    "Sources calm balance state and lean button count",
    report,
  );

  process.stdout.write(`[WAVE_R2_TRUTH_REPORT] ${JSON.stringify(report)}\n`);
});
