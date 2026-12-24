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

const NAV_GROUPS = [
  {
    title: "Hashtag 采集与统计",
    items: [
      { label: "Hashtag 词库", href: "/topic-radar" },
      { label: "词库统计总览", href: "/overview" },
      { label: "重点监测与日更", href: "/watchlist" },
      { label: "品线词根档案", href: "/profiles" },
      { label: "采集连接与额度", href: "/sources" },
    ],
  },
  {
    title: "内容洞察参考 (2027)",
    items: [
      { label: "热门视频参考", href: "/virals" },
      { label: "用户痛点原声", href: "/voc" },
      { label: "选题单", href: "/briefs" },
      { label: "脚本草稿", href: "/drafts" },
    ],
  },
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

test("Wave 2 新导航：Hashtag 采集与统计 5 项 + 内容洞察参考 (2027) 4 项", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await waitForNoLoadingBoundary(page);

  const sidebar = page.locator('aside[aria-label="主导航边栏"]');
  const nav = sidebar.locator('nav[aria-label="主导航"]');
  await expect(nav).toBeVisible();

  const groups = nav.locator(":scope > div");
  await expect(groups).toHaveCount(NAV_GROUPS.length);

  for (let groupIndex = 0; groupIndex < NAV_GROUPS.length; groupIndex += 1) {
    const groupSpec = NAV_GROUPS[groupIndex];
    const group = groups.nth(groupIndex);
    await expect(group.locator("p").first()).toHaveText(groupSpec.title);
    const links = group.locator("ul > li > a");
    await expect(links).toHaveCount(groupSpec.items.length);

    for (let itemIndex = 0; itemIndex < groupSpec.items.length; itemIndex += 1) {
      const item = groupSpec.items[itemIndex];
      const link = links.nth(itemIndex);
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("aria-label", item.label);
      await expect(link).toHaveAttribute("href", item.href);
      await expect(link).toContainText(item.label);
    }
  }

  await expect(
    groups
      .nth(0)
      .getByRole("link", { name: "词库统计总览", exact: true }),
  ).toHaveAttribute("aria-current", "page");
});

test("SEO 粘贴示例转待筛候选池：defer 零外部调用", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await page.goto("/topic-radar", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main h1")).toHaveText("Hashtag 词库");
  await waitForNoLoadingBoundary(page);

  const main = page.locator("#main");
  await main
    .getByRole("button", { name: "添加 / 挖掘标签", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "从 SEO 词表生成标签", exact: true })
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

  const commitResponsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname ===
        "/api/topic-radar/seo-keywords/commit",
    { timeout: 20_000 },
  );
  await dialog
    .getByRole("button", { name: "先存入词库（不耗额度）", exact: true })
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
  await expect(commitStatus).toContainText("已存入词库（不耗额度）：");
  await expect(commitStatus).toContainText(/新增 \d+ 条，更新 \d+ 条/);

  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(dialog).toBeHidden();

  await main
    .getByRole("tab", { name: /^待筛选候选词/ })
    .click();
  await expect(
    main.getByRole("tab", { name: /^待筛选候选词/ }),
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

test("MC 分拣：候选池选中后点击保留+监测并显示成功提示", async ({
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
    main.getByRole("tab", { name: /^待筛选候选词/ }),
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
    name: "保留+监测",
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
    await expect(poolPanel.getByRole("status")).toContainText(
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
  await expect(main.getByRole("tab", { name: /^覆盖缺口与平台分布/ })).toHaveAttribute(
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
  ).toHaveText("欧洲 6 国 × 5 大品线(P0/P1) 关键词梳理与重点监测统计表");

  const matrixTable = matrixSection
    .locator(
      '[role="region"][aria-label="欧洲 6 国与 5 大品线关键词梳理统计表"]',
    )
    .locator("table");
  await expect(matrixTable).toBeVisible();
  await expect(matrixTable.locator("thead th")).toHaveCount(6);
  await expect(matrixTable.locator("tbody tr")).toHaveCount(7);
  await expect(matrixTable.locator("tbody td")).toHaveCount(35);

  for (let index = 0; index < PRODUCT_LINES.length; index += 1) {
    await expect(matrixTable.locator("thead th").nth(index + 1)).toContainText(
      PRODUCT_LINES[index],
    );
  }
  const rowHeaders = matrixTable.locator('tbody th[scope="row"]');
  await expect(rowHeaders).toHaveCount(7);
  for (let index = 0; index < COUNTRY_ROWS.length; index += 1) {
    await expect(rowHeaders.nth(index)).toHaveText(COUNTRY_ROWS[index]);
  }

  const deRow = matrixTable
    .locator("tbody tr")
    .filter({ hasText: "德国 (DE)" });
  await expect(deRow).toHaveCount(1);
  const gapCapsule = deRow.getByRole("button", {
    name: "0 词 · 去导入 SEO 词",
    exact: true,
  });
  await expect(gapCapsule).toBeVisible();
  await expect(gapCapsule).toHaveAttribute(
    "title",
    "为 德国 (DE) 的 家纺与出行(P1) 预填 SEO 词表",
  );

  await gapCapsule.click();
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

  const progressCard = dashboard.locator(
    'section[aria-labelledby="mc-triage-progress-heading"]',
  );
  await expect(
    progressCard.getByRole("heading", { level: 2 }),
  ).toHaveText("各品线 MC 人工筛选与重点监测进度");
  const progressBars = progressCard.getByRole("progressbar");
  await expect(progressBars).toHaveCount(5);
  for (let index = 0; index < 5; index += 1) {
    await expect(progressBars.nth(index)).toHaveAttribute(
      "aria-valuemin",
      "0",
    );
    await expect(progressBars.nth(index)).toHaveAttribute(
      "aria-valuemax",
      "100",
    );
    await expect(progressBars.nth(index)).toHaveAttribute(
      "aria-valuenow",
      /^\d+$/,
    );
  }
  await expect(
    progressCard.getByRole("link", { name: "去清零待筛池", exact: true }),
  ).toHaveAttribute("href", "/topic-radar?view=candidates");
  for (const line of PRODUCT_LINES) {
    await expect(progressCard).toContainText(line);
  }
  await expect(progressCard).toContainText(
    /总采 \d+ \/ MC保留 \d+ \/ 重点监测 \d+ \/ 待判断 \d+/,
  );

  const platformCard = dashboard.locator(
    'section[aria-labelledby="platform-native-heading"]',
  );
  await expect(
    platformCard.getByRole("heading", { level: 2 }),
  ).toHaveText("各社媒平台原生口径统计（不跨平台混加）");
  const platformArticles = platformCard.locator("article");
  await expect(platformArticles).toHaveCount(4);
  const platformTitles = [
    "IG（帖子量）",
    "TT（视频浏览量）",
    "YT（视频量 + 播放量参考）",
    "FB（存量手工维护）",
  ] as const;
  for (const title of platformTitles) {
    const article = platformArticles.filter({
      has: page.getByRole("heading", { level: 3, name: title, exact: true }),
    });
    await expect(article).toHaveCount(1);
    await expect(article).toContainText("词数");
    await expect(article).toContainText("中位数");
    await expect(article).toContainText("上升词数");
  }
  const ytArticle = platformArticles.filter({
    has: page.getByRole("heading", {
      level: 3,
      name: "YT（视频量 + 播放量参考）",
      exact: true,
    }),
  });
  await expect(ytArticle).toContainText(
    "播放量参考（样本累计播放量中位）：",
  );
  const fbArticle = platformArticles.filter({
    has: page.getByRole("heading", {
      level: 3,
      name: "FB（存量手工维护）",
      exact: true,
    }),
  });
  await expect(fbArticle).toContainText("手工维护");
});
