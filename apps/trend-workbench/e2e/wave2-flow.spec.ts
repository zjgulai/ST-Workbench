import { expect, test, type Locator, type Page } from "@playwright/test";

const DEMO_EMAIL = process.env.E2E_DEMO_EMAIL ?? "";
const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? "";
const LOGIN_PASSWORD_SELECTOR = "#login-password";

async function waitForNoLoadingBoundary(page: Page): Promise<void> {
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
  await page.locator(LOGIN_PASSWORD_SELECTOR).fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
    .toBe("/overview");
  await expect(page.locator("#main h1")).toHaveText("词库统计总览");
}

function parseCandidateTotal(text: string): number {
  const match = text.match(/候选池共 (\d+) 条/);
  return match ? Number(match[1]) : Number.NaN;
}

async function pickCandidateCheckbox(
  page: Page,
  pool: Locator,
  preferredHashtags: readonly string[],
): Promise<Locator> {
  for (const hashtag of preferredHashtags) {
    const preferred = pool.getByRole("checkbox", {
      name: `选择候选词 ${hashtag}`,
      exact: true,
    });
    if ((await preferred.count()) > 0) {
      return preferred.first();
    }
  }
  const fallback = pool.locator(
    'input[type="checkbox"][aria-label^="选择候选词 "]',
  );
  const count = await fallback.count();
  expect(count, "候选池应至少存在一条可勾选候选词").toBeGreaterThan(0);
  return fallback.first();
}

const TOP_NAV_ITEMS_SPEC = [
  { label: "总览", href: "/overview" },
  { label: "词库", href: "/topic-radar" },
  { label: "词根与监测", href: "/profiles" },
  { label: "内容洞察", href: "/voc" },
  { label: "额度", href: "/sources" },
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

const PRODUCT_LINES = [
  "吸奶器(P0)",
  "喂养(P0)",
  "婴幼儿(P0)",
  "服纺(P1)",
  "家纺与出行(P1)",
] as const;

const COUNTRY_ROWS = [
  "英国 (UK)",
  "法国 (FR)",
  "德国 (DE)",
  "意大利 (IT)",
  "西班牙 (ES)",
  "波兰 (PL)",
  "全球 (Global)",
] as const;

test("Powertools v4.0 导航：64px 顶栏 5 项分段胶囊 + 二级胶囊子导航覆盖全部 9 路由", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await waitForNoLoadingBoundary(page);

  await expect(page.locator('aside[aria-label="主导航边栏"]')).toHaveCount(0);
  const topbar = page.locator("header.sticky");
  await expect(topbar).toBeVisible();
  const topNavLinks = topbar.locator("nav a[href]");
  await expect(topNavLinks).toHaveCount(TOP_NAV_ITEMS_SPEC.length);

  for (let index = 0; index < TOP_NAV_ITEMS_SPEC.length; index += 1) {
    const spec = TOP_NAV_ITEMS_SPEC[index];
    const link = topNavLinks.nth(index);
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", spec.href);
    await expect(link).toContainText(spec.label);
  }

  await expect(
    topbar.getByRole("link", { name: "总览", exact: true }),
  ).toHaveAttribute("aria-current", "page");

  await topbar.getByRole("link", { name: "词根与监测", exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/profiles");
  for (const sub of ROOTS_WATCH_SUBNAV) {
    await expect(
      page.getByRole("link", { name: sub.label, exact: true }).first(),
    ).toHaveAttribute("href", sub.href);
  }

  await topbar.getByRole("link", { name: "内容洞察", exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/voc");
  for (const sub of INSIGHTS_SUBNAV) {
    await expect(
      page.getByRole("link", { name: sub.label, exact: true }).first(),
    ).toHaveAttribute("href", sub.href);
  }
});

test("SEO 粘贴示例转待筛候选池：defer 零外部调用", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await page.goto("/topic-radar", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main h1")).toHaveText("Hashtag 词库");
  await waitForNoLoadingBoundary(page);

  const main = page.locator("#main");
  await main
    .getByRole("button", { name: "从 SEO 词表生成", exact: true })
    .click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { level: 2 })).toHaveText(
    "从 SEO 词表生成社媒标签",
  );

  await dialog
    .getByRole("button", { name: "填入示例行体验", exact: true })
    .click();
  const rawTextarea = dialog.locator("textarea");
  await expect(rawTextarea).toHaveValue(/portable\/wearable breast pump/);
  await expect(rawTextarea).toHaveValue(/Flaschensterilisator/);

  const commitModes: string[] = [];
  const trackRequest = (request: import("@playwright/test").Request): void => {
    try {
      const pathname = new URL(request.url()).pathname;
      if (pathname === "/api/topic-radar/seo-keywords/commit") {
        const payload = request.postDataJSON() as {
          collect_mode?: string;
        } | null;
        if (payload?.collect_mode) {
          commitModes.push(payload.collect_mode);
        }
      }
    } catch {
      // 忽略非 JSON 请求体
    }
  };
  page.on("request", trackRequest);

  const parseResponsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname ===
        "/api/topic-radar/seo-keywords/parse",
    { timeout: 20_000 },
  );
  await dialog
    .getByRole("button", { name: "识别并生成预览", exact: true })
    .click();
  const parseResponse = await parseResponsePromise;
  expect(parseResponse.status()).toBe(200);
  const parseBody = (await parseResponse.json()) as {
    candidates?: { hashtag?: string; keyword?: string }[];
  };
  const parsedCandidates = parseBody.candidates ?? [];
  expect(parsedCandidates.length).toBeGreaterThan(0);
  expect(
    parsedCandidates.some(
      (candidate) =>
        candidate.keyword === "Flaschensterilisator" ||
        candidate.hashtag?.toLowerCase() === "#flaschensterilisator",
    ),
    "解析结果应包含示例中的 Flaschensterilisator 候选词",
  ).toBe(true);
  await expect(dialog.locator("table tbody tr")).toHaveCount(
    parsedCandidates.length,
  );
  await expect(dialog.getByRole("status")).toContainText("已识别");

  await dialog
    .getByRole("tab", { name: "仅存待筛 (0 额度)", exact: true })
    .click();
  const commitResponsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname ===
        "/api/topic-radar/seo-keywords/commit",
    { timeout: 20_000 },
  );
  await dialog
    .getByRole("button", { name: "确认存入待筛池 (0 额度)", exact: true })
    .click();
  const commitResponse = await commitResponsePromise;
  page.off("request", trackRequest);
  expect(commitResponse.status()).toBe(200);

  const commitRequest = commitResponse.request().postDataJSON() as {
    collect_mode?: string;
    candidates?: unknown[];
  } | null;
  expect(commitRequest?.collect_mode).toBe("defer");
  expect(Array.isArray(commitRequest?.candidates)).toBe(true);
  expect(commitModes).toEqual(["defer"]);

  const commitBody = (await commitResponse.json()) as {
    collect_mode?: string;
    runs?: unknown[];
    items_created?: number;
    items_updated?: number;
    items_skipped?: number;
  };
  expect(commitBody.collect_mode).toBe("defer");
  expect(commitBody.runs).toEqual([]);
  expect(
    (commitBody.items_created ?? 0) + (commitBody.items_updated ?? 0),
  ).toBeGreaterThan(0);

  const commitStatus = dialog.getByRole("status");
  await expect(commitStatus).toContainText("已存入待筛池（0 额度）：");
  await expect(commitStatus).toContainText(/新增 \d+ 条，更新 \d+ 条/);

  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(dialog).toBeHidden();

  await main
    .getByRole("tab", { name: /^待 MC 筛选/ })
    .click();
  await expect(
    main.getByRole("tab", { name: /^待 MC 筛选/ }),
  ).toHaveAttribute("aria-selected", "true");
  await expect
    .poll(() => new URL(page.url()).searchParams.get("view"))
    .toBe("candidates");

  await expect(
    main.getByRole("heading", {
      level: 2,
      name: "各品线 MC 待筛候选池",
      exact: true,
    }),
  ).toBeVisible({ timeout: 15_000 });
  const pool = main.locator('[aria-label="各品线 MC 待筛候选池列表"]');
  await expect(pool).toBeVisible({ timeout: 15_000 });

  const importedRowButton = pool
    .getByRole("button", {
      name: "查看词条详情 #Flaschensterilisator",
      exact: true,
    })
    .first();
  await expect(importedRowButton).toBeVisible({ timeout: 15_000 });
  const importedRow = importedRowButton.locator("xpath=ancestor::tr");
  await expect(importedRow).toContainText("SEO 词表转化");
});

test("MC 分拣：候选池选中后点击保留监测并显示成功提示", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await page.goto("/topic-radar?view=candidates", {
    waitUntil: "domcontentloaded",
  });
  await waitForNoLoadingBoundary(page);

  const main = page.locator("#main");
  await expect(
    main.getByRole("tab", { name: /^待 MC 筛选/ }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    main.getByRole("heading", {
      level: 2,
      name: "各品线 MC 待筛候选池",
      exact: true,
    }),
  ).toBeVisible({ timeout: 15_000 });

  const poolPanel = main
    .locator("section")
    .filter({
      has: page.getByRole("heading", {
        level: 2,
        name: "各品线 MC 待筛候选池",
        exact: true,
      }),
    })
    .first();
  const pool = main.locator('[aria-label="各品线 MC 待筛候选池列表"]');
  await expect(pool).toBeVisible({ timeout: 15_000 });

  const totalSummary = main.getByText(/候选池共 \d+ 条/).first();
  await expect(totalSummary).toBeVisible();
  const beforeTotal = parseCandidateTotal(await totalSummary.innerText());
  expect(beforeTotal).toBeGreaterThan(0);

  const checkbox = await pickCandidateCheckbox(page, pool, [
    "#StillenMarke",
    "#PumpenVergleich",
    "#ElternTipps2026",
    "#BottleWarmerTips",
    "#RuidoBlancoBebe",
  ]);
  const ariaLabel = await checkbox.getAttribute("aria-label");
  expect(ariaLabel, "候选词复选框应包含稳定的 aria-label").toMatch(
    /^选择候选词 /,
  );
  const beforeLabelCount = await pool
    .getByRole("checkbox", { name: ariaLabel!, exact: true })
    .count();
  expect(beforeLabelCount).toBeGreaterThan(0);

  await checkbox.check();
  await expect(checkbox).toBeChecked();

  const retainButton = poolPanel.getByRole("button", {
    name: "保留监测",
    exact: true,
  });
  await expect(retainButton).toBeEnabled();

  const batchResponsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname ===
        "/api/topic-radar/items/batch-classify",
    { timeout: 20_000 },
  );
  await retainButton.click();
  const batchResponse = await batchResponsePromise;
  expect(batchResponse.status()).toBe(200);

  const batchPayload = batchResponse.request().postDataJSON() as {
    item_ids?: string[];
    mc_action?: string;
  } | null;
  expect(batchPayload?.mc_action).toBe("retain_monitor");
  expect(batchPayload?.item_ids).toHaveLength(1);

  const batchBody = (await batchResponse.json()) as {
    updated_count?: number;
    items?: unknown[];
  };
  expect(batchBody.updated_count).toBe(1);
  expect(Array.isArray(batchBody.items)).toBe(true);

  await expect(poolPanel.getByRole("status")).toContainText(
    "已将 1 条词条保留并开启重点监测",
  );
  await expect
    .poll(async () => parseCandidateTotal(await totalSummary.innerText()))
    .toBe(beforeTotal - 1);
  await expect
    .poll(
      async () =>
        pool.getByRole("checkbox", { name: ariaLabel!, exact: true }).count(),
    )
    .toBe(beforeLabelCount - 1);
});

test("全景仪表盘：7×5 矩阵、gap 胶囊、品线进度条与四平台原生口径卡", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);

  // 种子数据 7 国家 × 5 品线均无空白格；先在候选池真实剔除德国 × 家纺与出行唯一候选，
  // 使该格在仪表盘中呈现真实 gap 胶囊，再验证胶囊导入联动。
  await page.goto("/topic-radar?view=candidates", {
    waitUntil: "domcontentloaded",
  });
  await waitForNoLoadingBoundary(page);
  const candidatesMain = page.locator("#main");
  const pool = candidatesMain.locator(
    '[aria-label="各品线 MC 待筛候选池列表"]',
  );
  await expect(pool).toBeVisible({ timeout: 15_000 });
  const totalSummary = candidatesMain.getByText(/候选池共 \d+ 条/).first();
  await expect(totalSummary).toBeVisible();

  const searchInput = candidatesMain.getByLabel("搜索候选词", { exact: true });
  await expect(searchInput).toBeVisible({ timeout: 15_000 });
  const searchResponsePromise = page.waitForResponse(
    (resp) => {
      try {
        const u = new URL(resp.url());
        return (
          u.pathname === "/api/topic-radar/items" &&
          u.searchParams.get("q") === "KinderwagenTipps"
        );
      } catch {
        return false;
      }
    },
    { timeout: 15_000 },
  );
  await searchInput.fill("KinderwagenTipps");
  await searchResponsePromise;
  await waitForNoLoadingBoundary(page);

  const strollerRow = pool
    .locator("tbody tr")
    .filter({ hasText: "#KinderwagenTipps" })
    .filter({ hasText: "家纺与出行(P1)" })
    .first();
  const excludeButton = strollerRow.getByRole("button", {
    name: "#KinderwagenTipps 剔除",
    exact: true,
  });
  if ((await excludeButton.count()) > 0) {
    const beforeTotal = parseCandidateTotal(await totalSummary.innerText());
    expect(beforeTotal).toBeGreaterThan(0);
    const excludeResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname ===
          "/api/topic-radar/items/batch-classify",
      { timeout: 20_000 },
    );
    await excludeButton.click();
    const excludeResponse = await excludeResponsePromise;
    expect(excludeResponse.status()).toBe(200);
    const excludePayload = excludeResponse.request().postDataJSON() as {
      mc_action?: string;
      item_ids?: string[];
    } | null;
    expect(excludePayload?.mc_action).toBe("exclude");
    expect(excludePayload?.item_ids).toHaveLength(1);
    const excludeBody = (await excludeResponse.json()) as {
      updated_count?: number;
    };
    expect(excludeBody.updated_count).toBe(1);

    const poolPanel = candidatesMain
      .locator("section")
      .filter({
        has: page.getByRole("heading", {
          level: 2,
          name: "各品线 MC 待筛候选池",
          exact: true,
        }),
      })
      .first();
    await expect(poolPanel.locator('p[role="status"]').first()).toContainText(
      "已将 1 条词条剔除并归档",
    );
    await expect
      .poll(async () => parseCandidateTotal(await totalSummary.innerText()))
      .toBe(beforeTotal - 1);
  }

  await page.goto("/topic-radar?view=analytics", {
    waitUntil: "domcontentloaded",
  });
  await waitForNoLoadingBoundary(page);
  const main = page.locator("#main");
  await expect(main.getByRole("tab", { name: /^品线全景统计/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  const dashboard = main.locator('[aria-label="词库全景仪表盘"]');
  await expect(dashboard).toBeVisible({ timeout: 20_000 });

  const matrixSection = dashboard.locator(
    'section[aria-labelledby="product-line-matrix-heading"]',
  );
  await expect(matrixSection).toBeVisible();
  await expect(
    matrixSection.getByRole("heading", { level: 2 }),
  ).toContainText("覆盖矩阵");
  await expect(
    matrixSection.locator('[role="region"][aria-label="各市场与五大品线关键词覆盖离散矩阵"]'),
  ).toBeVisible();

  const gapButton = matrixSection
    .getByRole("button", { name: /德国 \(DE\).*家纺与出行\(P1\).*0 词/ })
    .first();
  await expect(gapButton).toBeVisible();
  await gapButton.click();

  const prefillDialog = page.getByRole("dialog");
  await expect(prefillDialog).toBeVisible();
  await expect(prefillDialog.getByRole("heading", { level: 2 })).toHaveText(
    "从 SEO 词表生成社媒标签",
  );
  await expect(
    prefillDialog.getByLabel("默认国家（可选）", { exact: true }),
  ).toHaveValue("DE");
  await expect(
    prefillDialog.getByLabel("默认品线（可选）", { exact: true }),
  ).toHaveValue("家纺与出行(P1)");
  await prefillDialog
    .getByRole("button", { name: "关闭", exact: true })
    .click();
  await expect(prefillDialog).toBeHidden();

  await expect(
    dashboard.getByRole("heading", {
      level: 2,
      name: "各品线 MC 人工筛选与重点监测进度",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    dashboard.getByRole("link", { name: "去清零待筛池", exact: true }),
  ).toHaveAttribute("href", "/topic-radar?view=candidates");
  for (const line of PRODUCT_LINES) {
    await expect(dashboard).toContainText(line);
  }

  const platformCard = dashboard.locator(
    'section[aria-labelledby="platform-native-heading"]',
  );
  await expect(
    platformCard.getByRole("heading", { level: 2 }),
  ).toHaveText("各社媒平台原生口径统计（不跨平台混加）");
  await expect(platformCard.locator("table tbody tr")).toHaveCount(4);
  for (const title of [
    "IG（帖子量）",
    "TT（视频浏览量）",
    "YT（视频量 + 播放量参考）",
    "FB（存量手工维护）",
  ]) {
    await expect(platformCard).toContainText(title);
  }
  await expect(platformCard).toContainText("手工维护");
});
