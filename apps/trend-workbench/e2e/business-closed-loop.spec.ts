import { expect, test, type Page } from "@playwright/test";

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

test.describe.configure({ mode: "serial" });

test.describe("鉴权闭环", () => {
  // 强制空上下文（无预置 Cookie），验证未登录拦截与登录回跳。
  test.use({ storageState: { cookies: [], origins: [] } });

  test("未登录拦截、登录回跳与已登录 /login 重定向", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/topic-radar", { waitUntil: "domcontentloaded" });

    await expect
      .poll(() => {
        const url = new URL(page.url());
        return `${url.pathname}|${url.searchParams.get("next") ?? ""}`;
      })
      .toBe("/login|/topic-radar");
    expect(page.url()).toContain("/login?next=%2Ftopic-radar");

    await page.locator("#login-email").fill(DEMO_EMAIL);
    await page.locator(LOGIN_PASSWORD_SELECTOR).fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "登录", exact: true }).click();

    await expect
      .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
      .toBe("/topic-radar");
    await expect(page.locator("#main h1")).toHaveText("Hashtag 词库");

    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await expect
      .poll(() => new URL(page.url()).pathname, { timeout: 15_000 })
      .toBe("/overview");
    await expect(page.locator("#main h1")).toHaveText("词库统计总览");
  });
});

test("主业务闭环：Hashtag 词库治理、VOC/Virals 参考、选题单到脚本草稿定稿、定时更新与数据连接", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);

  await test.step("Hashtag 词库：精简 8 列、筛选、编辑详情保存并验证持久化与完整 15 列", async () => {
    await page.goto("/topic-radar", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main h1")).toHaveText("Hashtag 词库");
    await waitForNoLoadingBoundary(page);
    const main = page.locator("#main");

    await expect(
      main.getByRole("button", { name: "导入 Excel", exact: true }),
    ).toBeVisible();
    await expect(
      main.getByRole("button", { name: "导出标准 Excel", exact: true }),
    ).toBeVisible();
    await expect(
      main.getByRole("button", { name: "添加 / 挖掘标签", exact: true }),
    ).toBeVisible();

    await expect(
      main.getByRole("tab", { name: /^全部词库/ }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      main.getByRole("tab", { name: /^覆盖缺口与平台分布/ }),
    ).toBeVisible();
    await expect(
      main.getByRole("tab", { name: /^待筛选候选词/ }),
    ).toBeVisible();

    for (const label of [
      "关键词搜索",
      "国家",
      "平台",
      "母婴品类",
      "优先级 P0~P3",
      "营销渠道",
      "数据来源",
    ]) {
      await expect(
        main.getByLabel(label, { exact: true }).first(),
      ).toBeVisible();
    }

    const dataOriginOptions = await main
      .getByLabel("数据来源", { exact: true })
      .locator("option")
      .allInnerTexts();
    expect(dataOriginOptions).toEqual(["全部", "实时数据", "示例数据", "手工导入"]);

    await expect(
      main.getByRole("button", {
        name: "复制当前筛选 Hashtag",
        exact: true,
      }),
    ).toBeVisible();

    const viewSwitch = main.getByRole("group", { name: "视图列数切换" });
    await expect(
      viewSwitch.getByRole("button", { name: "精简 8 列", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      viewSwitch.getByRole("button", { name: "完整 15 列", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");

    const table = main.locator("table").first();
    await expect(table).toBeVisible();
    await expect(table.locator("tbody tr").first()).toBeVisible({
      timeout: 15_000,
    });
    const compactHeaders = (await table.locator("thead th").allInnerTexts()).map(
      (text) => text.trim(),
    );
    expect(compactHeaders).toEqual([
      "Hashtag",
      "中文含义",
      "国家 · 平台",
      "话题量",
      "趋势",
      "使用优先级",
      "适用渠道",
      "操作",
    ]);

    const moreDetails = main
      .locator("details")
      .filter({ has: page.locator("summary", { hasText: "更多筛选条件" }) })
      .first();
    await expect(moreDetails).toBeVisible();
    expect(
      await moreDetails.evaluate((el) => (el as HTMLDetailsElement).open),
    ).toBe(false);
    await moreDetails.locator("summary").first().click();
    await expect(
      moreDetails.getByLabel("品类线", { exact: true }),
    ).toBeVisible();
    await moreDetails.locator("summary").first().click();
    expect(
      await moreDetails.evaluate((el) => (el as HTMLDetailsElement).open),
    ).toBe(false);

    const prioritySelect = main.getByLabel("优先级 P0~P3", { exact: true });
    const filteredPriorityResponse = page.waitForResponse(
      (resp) => {
        try {
          const parsed = new URL(resp.url());
          return (
            parsed.pathname === "/api/topic-radar/items" &&
            parsed.searchParams.get("usage_priority") === "P0必须使用"
          );
        } catch {
          return false;
        }
      },
      { timeout: 15_000 },
    );
    await prioritySelect.selectOption("P0必须使用");
    await filteredPriorityResponse;
    await waitForNoLoadingBoundary(page);

    const dataOriginSelect = main.getByLabel("数据来源", { exact: true });
    const filteredOriginResponse = page.waitForResponse(
      (resp) => {
        try {
          const parsed = new URL(resp.url());
          return (
            parsed.pathname === "/api/topic-radar/items" &&
            parsed.searchParams.get("data_origin") === "offline_fixture"
          );
        } catch {
          return false;
        }
      },
      { timeout: 15_000 },
    );
    await dataOriginSelect.selectOption("offline_fixture");
    await filteredOriginResponse;
    await waitForNoLoadingBoundary(page);

    const firstRow = main.locator("table tbody tr").first();
    await expect(firstRow).toBeVisible();
    const firstRowText = await firstRow.innerText();
    expect(firstRowText).toContain("P0必须使用");
    const firstHashtag = (await firstRow.locator("td").first().innerText()).trim();
    expect(firstHashtag.length).toBeGreaterThan(0);

    await firstRow.getByRole("button", { name: "详情", exact: true }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("heading", { level: 2 })).toContainText(
      "词条详情",
    );
    await expect(
      drawer.locator('section[aria-label="核心话题量"]'),
    ).toBeVisible();
    await expect(
      drawer.locator('section[aria-label="热门原帖参考（Top 3）"]'),
    ).toBeVisible();

    const ownerInput = drawer.getByLabel("品线 MC 负责人", { exact: true });
    await expect(ownerInput).toBeVisible();
    const persistedOwner = "E2E负责人";
    await ownerInput.fill(persistedOwner);

    const saveButton = drawer.getByRole("button", {
      name: "保存修改",
      exact: true,
    });
    await expect(saveButton).toBeEnabled();
    await saveButton.click();
    await expect(drawer.getByRole("status")).toBeVisible();
    await expect(drawer.getByRole("status")).toContainText("已保存");
    await expect(saveButton).toBeEnabled();

    await drawer
      .getByRole("button", { name: "关闭弹窗", exact: true })
      .click();
    await expect(drawer).toBeHidden();

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("#main h1")).toHaveText("Hashtag 词库");
    await waitForNoLoadingBoundary(page);

    await page
      .getByRole("button", { name: "完整 15 列", exact: true })
      .click();
    const fullTable = page.locator("#main table").first();
    await expect(fullTable.locator("tbody tr").first()).toBeVisible({
      timeout: 15_000,
    });
    const fullHeaders = (
      await fullTable.locator("thead th").allInnerTexts()
    ).map((text) => text.trim());
    expect(fullHeaders).toEqual([
      "Hashtag",
      "标签含义",
      "话题量",
      "近期热度趋势",
      "适用国家",
      "社媒平台",
      "话题量统计口径",
      "标签类型",
      "适用品类",
      "目标人群",
      "品牌/品类相关性",
      "使用优先级",
      "适用营销渠道",
      "数据更新时间",
      "负责人",
    ]);

    const searchInput = page
      .locator("#main")
      .getByLabel("关键词搜索", { exact: true });
    const ownerSearchResponse = page.waitForResponse(
      (resp) => {
        try {
          const parsed = new URL(resp.url());
          return (
            parsed.pathname === "/api/topic-radar/items" &&
            parsed.searchParams.get("q") === persistedOwner
          );
        } catch {
          return false;
        }
      },
      { timeout: 15_000 },
    );
    await searchInput.fill(persistedOwner);
    await ownerSearchResponse;
    await waitForNoLoadingBoundary(page);

    await expect
      .poll(
        async () => {
          const rows = page.locator("#main table tbody tr");
          const count = await rows.count();
          for (let i = 0; i < Math.min(count, 10); i += 1) {
            const text = await rows.nth(i).innerText();
            if (text.includes(persistedOwner) && text.includes(firstHashtag)) {
              return true;
            }
          }
          return false;
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    await page
      .locator("#main")
      .getByRole("button", { name: "重置", exact: true })
      .click();
    await waitForNoLoadingBoundary(page);
  });

  await test.step("Hashtag 词库：覆盖缺口与平台分布标签页（词库全景仪表盘）", async () => {
    const main = page.locator("#main");
    await main
      .getByRole("tab", { name: /^覆盖缺口与平台分布/ })
      .click();
    const dashboard = main.locator('[aria-label="词库全景仪表盘"]');
    await expect(dashboard).toBeVisible({ timeout: 15_000 });

    const matrixSection = dashboard.locator(
      'section[aria-labelledby="product-line-matrix-heading"]',
    );
    await expect(matrixSection).toBeVisible();
    await expect(
      matrixSection.getByRole("heading", { level: 2 }),
    ).toHaveText(
      "欧洲 6 国 × 5 大品线(P0/P1) 关键词梳理与重点监测统计表",
    );
    const matrixTable = matrixSection
      .locator('[role="region"][aria-label="欧洲 6 国与 5 大品线关键词梳理统计表"]')
      .locator("table");
    await expect(matrixTable).toBeVisible();
    await expect(matrixTable.locator("thead th")).toHaveCount(6);
    await expect(matrixTable.locator("tbody tr")).toHaveCount(7);
    await expect(matrixTable.locator("tbody td")).toHaveCount(35);
    for (const line of [
      "吸奶器(P0)",
      "喂养(P0)",
      "婴幼儿(P0)",
      "服纺(P1)",
      "家纺与出行(P1)",
    ]) {
      await expect(
        matrixTable.locator("thead th").filter({ hasText: line }),
      ).toHaveCount(1);
    }
    for (const country of [
      "英国 (UK)",
      "法国 (FR)",
      "德国 (DE)",
      "意大利 (IT)",
      "西班牙 (ES)",
      "波兰 (PL)",
      "全球 (Global)",
    ]) {
      await expect(
        matrixTable.locator('tbody th[scope="row"]', { hasText: country }),
      ).toHaveCount(1);
    }

    const progressCard = dashboard.locator(
      'section[aria-labelledby="mc-triage-progress-heading"]',
    );
    await expect(
      progressCard.getByRole("heading", { level: 2 }),
    ).toHaveText("各品线 MC 人工筛选与重点监测进度");
    await expect(progressCard.getByRole("progressbar")).toHaveCount(5);
    await expect(
      progressCard.getByRole("link", { name: "去清零待筛池", exact: true }),
    ).toHaveAttribute("href", "/topic-radar?view=candidates");

    const platformCard = dashboard.locator(
      'section[aria-labelledby="platform-native-heading"]',
    );
    await expect(
      platformCard.getByRole("heading", { level: 2 }),
    ).toHaveText("各社媒平台原生口径统计（不跨平台混加）");
    await expect(platformCard.locator("article")).toHaveCount(4);
    for (const title of [
      "IG（帖子量）",
      "TT（视频浏览量）",
      "YT（视频量 + 播放量参考）",
      "FB（存量手工维护）",
    ]) {
      await expect(
        platformCard.getByRole("heading", { level: 3, name: title, exact: true }),
      ).toBeVisible();
    }
    await expect(platformCard).toContainText(
      "播放量参考（样本累计播放量中位）：",
    );
  });

  await test.step("Hashtag 词库：导出标准 Excel 并校验二进制响应", async () => {
    await page
      .getByRole("button", { name: "导出标准 Excel", exact: true })
      .click();
    const exportModal = page.getByRole("dialog");
    await expect(exportModal).toBeVisible();
    await expect(exportModal.getByRole("heading", { level: 2 })).toContainText(
      "导出 15 列标准 Excel / CSV / JSON",
    );

    const downloadWait = page
      .waitForEvent("download", { timeout: 3_000 })
      .catch(() => null);

    const [exportResponse] = await Promise.all([
      page.waitForResponse(
        (resp) =>
          resp.url().includes("/api/topic-radar/items/export") &&
          resp.url().includes("format=xlsx"),
        { timeout: 20_000 },
      ),
      exportModal
        .getByRole("button", { name: "导出标准 Excel", exact: true })
        .click(),
    ]);
    await downloadWait;

    expect(exportResponse.status()).toBe(200);
    const contentType = exportResponse.headers()["content-type"] ?? "";
    const contentDisposition =
      exportResponse.headers()["content-disposition"] ?? "";
    expect(`${contentType} ${contentDisposition}`.toLowerCase()).toMatch(
      /spreadsheetml|xlsx/,
    );

    let payloadSize = 0;
    try {
      const body = await exportResponse.body();
      payloadSize = body.byteLength;
    } catch {
      payloadSize = 0;
    }
    let statusText = "";
    try {
      statusText = await exportModal
        .getByRole("status")
        .innerText({ timeout: 10_000 });
    } catch {
      statusText = "";
    }
    if (payloadSize === 0) {
      const match = statusText.match(/已导出 .+（(\d+) 字节）/);
      expect(
        match,
        `未能读取导出二进制体且界面状态未包含字节数：${statusText}`,
      ).not.toBeNull();
      payloadSize = Number(match![1]);
    }
    expect(payloadSize).toBeGreaterThan(100);

    await expect(exportModal.getByRole("status")).toBeVisible();
    await exportModal
      .getByRole("button", { name: "关闭弹窗", exact: true })
      .click();
    await expect(exportModal).toBeHidden();
  });

  await test.step("用户痛点原声：423 条样本、卡片流、展开全文与样本说明抽屉", async () => {
    await page.goto("/voc", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main h1")).toHaveText("用户痛点原声");
    await waitForNoLoadingBoundary(page);
    const main = page.locator("#main");

    await expect(main).toContainText("423");
    await expect(main).toContainText("供提炼拍摄痛点与开场白参考");

    const cardStream = main.locator('[aria-label="用户痛点原声卡片流"]');
    await expect(cardStream).toBeVisible();
    const firstCard = cardStream.locator("article").first();
    await expect(firstCard).toBeVisible({ timeout: 15_000 });
    await expect(firstCard).toContainText("痛点提炼");
    await expect(firstCard).toContainText("前 3 秒开场白");
    await expect(firstCard).toContainText(/Reddit|TikTok Shop 已购评价/);
    await expect(
      firstCard.getByRole("button", { name: "复制开场白", exact: true }),
    ).toBeVisible();

    const quote = firstCard.locator("blockquote");
    await expect(quote).toHaveClass(/line-clamp-3/);

    const mainText = await main.innerText();
    for (const forbidden of [
      "G7",
      "metric_rows",
      "FC-01",
      "canonical_id",
      "run-20261029-v2",
      "六层证据链",
    ]) {
      expect(
        mainText.includes(forbidden),
        `/voc 默认页面不应出现「${forbidden}」`,
      ).toBe(false);
    }

    const expandButton = cardStream
      .getByRole("button", { name: "展开全文", exact: true })
      .first();
    if ((await cardStream.getByRole("button", { name: "展开全文", exact: true }).count()) > 0) {
      const cardIndex = await expandButton.evaluate((button) => {
        const articles = Array.from(
          document.querySelectorAll(
            '[aria-label="用户痛点原声卡片流"] article',
          ),
        );
        return articles.findIndex((article) =>
          article.contains(button),
        );
      });
      expect(cardIndex, "应能定位包含展开全文按钮的卡片").toBeGreaterThanOrEqual(0);
      const card = cardStream.locator("article").nth(cardIndex);
      const cardQuote = card.locator("blockquote");
      await expect(cardQuote).toHaveClass(/line-clamp-3/);
      await expandButton.click();
      await expect(
        card.getByRole("button", { name: "收起", exact: true }),
      ).toBeVisible();
      await expect(cardQuote).not.toHaveClass(/line-clamp-3/);
      await card.getByRole("button", { name: "收起", exact: true }).click();
      await expect(
        card.getByRole("button", { name: "展开全文", exact: true }),
      ).toBeVisible();
      await expect(cardQuote).toHaveClass(/line-clamp-3/);
    }

    await main
      .getByRole("button", { name: "样本说明", exact: true })
      .click();
    const sampleDrawer = page.getByRole("dialog");
    await expect(sampleDrawer).toBeVisible();
    await expect(
      sampleDrawer.getByRole("heading", { name: "样本说明", exact: true }),
    ).toBeVisible();
    await expect(sampleDrawer).toContainText("423");
    await expect(sampleDrawer).toContainText(/Reddit/);
    await sampleDrawer
      .getByRole("button", { name: "关闭弹窗", exact: true })
      .click();
    await expect(sampleDrawer).toBeHidden();

    await firstCard
      .getByRole("button", { name: "用此痛点建选题单", exact: true })
      .click();
    await expect
      .poll(() => new URL(page.url()).pathname, { timeout: 15_000 })
      .toBe("/briefs");
    expect(new URL(page.url()).searchParams.get("voc_id")).toBeTruthy();
  });

  await test.step("热门视频拍法参考：288 条样本、三步时间线与评论互动案例", async () => {
    await page.goto("/virals", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main h1")).toHaveText("热门视频拍法参考");
    await waitForNoLoadingBoundary(page);
    const main = page.locator("#main");

    await expect(main).toContainText("288");
    await expect(main).toContainText("基于");
    await expect(main).toContainText("已单独标记节日热点视频");

    const mechanismList = main.locator('[aria-label="拍法类型列表"]');
    await expect(mechanismList).toBeVisible();
    await expect(mechanismList).toContainText("参考视频");
    await expect(mechanismList).toContainText("拍摄难度");
    await expect(mechanismList).toContainText("推荐度");

    await expect(
      main.getByRole("heading", { name: "0-3 秒怎么抓人", exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      main.getByRole("heading", { name: "3-15 秒怎么讲痛点", exact: true }),
    ).toBeVisible();
    await expect(
      main.getByRole("heading", { name: "15-30 秒怎么给方案", exact: true }),
    ).toBeVisible();

    const commentSection = main.locator('[aria-label="评论互动案例"]');
    await expect(commentSection).toBeVisible();
    await expect(commentSection.locator("li").first()).toBeVisible({
      timeout: 15_000,
    });

    const mainText = await main.innerText();
    for (const forbidden of [
      "abi_migtest",
      "snapshot_only",
      "source_status",
      "replicability",
      "离线夹具",
      "冻结快照",
      "G7",
      "7 要素",
      "FC-01",
    ]) {
      expect(
        mainText.includes(forbidden),
        `/virals 默认页面不应出现「${forbidden}」`,
      ).toBe(false);
    }

    const takeToBrief = main.getByRole("button", {
      name: "带入选题单",
      exact: true,
    });
    await expect(takeToBrief.first()).toBeVisible();
    await takeToBrief.first().click();
    await expect
      .poll(() => new URL(page.url()).pathname, { timeout: 15_000 })
      .toBe("/briefs");
    expect(new URL(page.url()).searchParams.get("viral_cluster")).toBeTruthy();
  });

  await test.step("选题单到脚本草稿：三块结构、导出选题单、确认通过生成脚本、定稿核对锁定与 Markdown 导出", async () => {
    await page.goto("/briefs", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main h1")).toHaveText("选题单");
    await waitForNoLoadingBoundary(page);
    const main = page.locator("#main");

    const briefQueue = main.locator('aside[aria-label="选题单列表"]');
    await expect(briefQueue).toBeVisible();

    const deBriefButton = briefQueue
      .locator("button")
      .filter({ hasText: "德国吸奶器" })
      .first();
    await expect(deBriefButton).toBeVisible({ timeout: 15_000 });
    const briefButtonText = await deBriefButton.innerText();
    const alreadyConverted = briefButtonText.includes("已生成脚本");
    await deBriefButton.click();

    await expect(
      main.getByRole("heading", {
        name: "关联标签与目标市场",
        exact: true,
      }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      main.getByRole("heading", {
        name: "核心痛点与前 3 秒拍法",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      main.getByRole("heading", {
        name: "达人稿与官方稿分工",
        exact: true,
      }),
    ).toBeVisible();

    const briefVisibleText = await main.innerText();
    for (const forbidden of ["拍板", "双身份", "G7", "7 要素", "多身份"]) {
      expect(
        briefVisibleText.includes(forbidden),
        `/briefs 可见正文不应出现「${forbidden}」`,
      ).toBe(false);
    }

    const exportBriefButton = main.getByRole("button", {
      name: "导出选题单",
      exact: true,
    });
    await expect(exportBriefButton).toBeVisible();
    if (await exportBriefButton.isEnabled()) {
      const [briefExportResponse] = await Promise.all([
        page.waitForResponse(
          (resp) =>
            /\/api\/trend-workbench\/briefs\/[^/]+\/export\?format=md/.test(
              resp.url(),
            ),
          { timeout: 20_000 },
        ),
        exportBriefButton.click(),
      ]);
      expect(briefExportResponse.status()).toBe(200);
      let briefMd = "";
      try {
        briefMd = await briefExportResponse.text();
      } catch {
        briefMd = "";
      }
      if (briefMd.trim().length <= 20) {
        const parsed = new URL(briefExportResponse.url());
        const verifyResp = await page.request.get(
          `${parsed.pathname}${parsed.search}`,
        );
        expect(verifyResp.status()).toBe(200);
        briefMd = await verifyResp.text();
      }
      expect(briefMd.trim().length).toBeGreaterThan(20);
      await expect(
        main.getByRole("status").filter({ hasText: "已导出选题单" }).first(),
      ).toBeVisible({ timeout: 10_000 });
    }

    const approveButton = main.getByRole("button", {
      name: "确认通过并生成脚本",
      exact: true,
    });
    await expect(approveButton).toBeVisible();
    if (!alreadyConverted && (await approveButton.isEnabled())) {
      await approveButton.click();
      await page.waitForURL(/\/drafts\?draft_id=/, { timeout: 25_000 });
    } else {
      await page.goto("/drafts", { waitUntil: "domcontentloaded" });
    }

    await expect(page.locator("#main h1")).toHaveText("脚本草稿");
    expect(new URL(page.url()).pathname).toBe("/drafts");
    await waitForNoLoadingBoundary(page);
    const draftsMain = page.locator("#main");

    const draftList = draftsMain.locator('aside[aria-label="草稿列表"]');
    await expect(draftList).toBeVisible();
    if (!new URL(page.url()).searchParams.get("draft_id")) {
      const firstDraftButton = draftList.locator("button").first();
      await expect(firstDraftButton).toBeVisible({ timeout: 15_000 });
      await firstDraftButton.click();
    }

    await expect(
      draftsMain.getByRole("heading", {
        name: "达人种草稿（第一人称真实体验）",
        exact: true,
      }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      draftsMain.getByRole("heading", {
        name: "品牌官方稿（专业解答与安全说明）",
        exact: true,
      }),
    ).toBeVisible();

    await draftsMain
      .getByText(/当地广告合作标识：/)
      .first()
      .waitFor({ state: "visible" });
    await expect(draftsMain).toContainText(
      /Anzeige|Collaboration commerciale/,
    );

    try {
      await page.context().grantPermissions(
        ["clipboard-read", "clipboard-write"],
        { origin: new URL(page.url()).origin },
      );
    } catch {
      // 如果浏览器上下文不支持授权，则仅依赖下方 clipboard stub。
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
        // 保留浏览器原生 clipboard（上方已授权）。
      }
    });

    const paragraphCopyButton = draftsMain
      .getByRole("button", { name: "复制开场 0-3 秒", exact: true })
      .first();
    await expect(paragraphCopyButton).toBeVisible();
    await expect(paragraphCopyButton).toBeEnabled();
    await paragraphCopyButton.click();
    await expect(paragraphCopyButton).toContainText("已复制");

    const checklistSection = draftsMain.locator(
      'section[aria-label="定稿核对"]',
    );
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

    for (let i = 0; i < 3; i += 1) {
      await checkboxes.nth(i).check();
    }
    await expect(lockButton).toBeDisabled();

    await checkboxes.nth(3).check();
    await expect(lockButton).toBeEnabled();
    await lockButton.click();

    await expect(
      draftsMain.getByText(/已定稿锁定/).first(),
    ).toBeVisible({ timeout: 15_000 });
    await expect(checklistSection).toContainText("已定稿锁定");
    await expect(lockButton).toBeDisabled();

    const mdDownloadWait = page
      .waitForEvent("download", { timeout: 3_000 })
      .catch(() => null);
    const [mdResponse] = await Promise.all([
      page.waitForResponse(
        (resp) =>
          /\/api\/trend-workbench\/drafts\/[^/]+\/export\?format=md/.test(
            resp.url(),
          ),
        { timeout: 20_000 },
      ),
      draftsMain
        .getByRole("button", { name: "导出 Markdown", exact: true })
        .click(),
    ]);
    await mdDownloadWait;
    expect(mdResponse.status()).toBe(200);

    let mdText = "";
    try {
      mdText = await mdResponse.text();
    } catch {
      mdText = "";
    }
    if (mdText.length <= 100) {
      const exportUrl = new URL(mdResponse.url());
      const match = exportUrl.pathname.match(/\/drafts\/([^/]+)\/export/);
      const draftId =
        decodeURIComponent(match?.[1] ?? "") ||
        new URL(page.url()).searchParams.get("draft_id") ||
        "";
      expect(draftId, "应能获取草稿 ID 以复核 Markdown 导出").toBeTruthy();
      const verifyResp = await page.request.get(
        `/api/trend-workbench/drafts/${encodeURIComponent(draftId)}/export?format=md`,
      );
      expect(verifyResp.status()).toBe(200);
      mdText = await verifyResp.text();
    }
    expect(mdText.length).toBeGreaterThan(100);
    await expect(
      draftsMain.getByText("已导出 Markdown").first(),
    ).toBeVisible({ timeout: 10_000 });
  });

  await test.step("定时更新：7 列表头与批量刷新调度弹窗", async () => {
    await page.goto("/watchlist", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main h1")).toHaveText("定时更新管理");
    await waitForNoLoadingBoundary(page);
    const main = page.locator("#main");

    const table = main.locator(
      'section[aria-label="定时更新词条清单"] table',
    );
    await expect(table).toBeVisible({ timeout: 15_000 });
    const headers = (await table.locator("thead th").allInnerTexts()).map(
      (text) => text.trim(),
    );
    expect(headers).toEqual([
      "Hashtag",
      "国家 · 平台",
      "当前话题量",
      "趋势",
      "上次更新时间",
      "自动更新状态",
      "操作",
    ]);

    await main
      .getByRole("button", { name: "批量刷新", exact: true })
      .click();
    const schedulerModal = page.getByRole("dialog");
    await expect(schedulerModal).toBeVisible();
    await expect(
      schedulerModal.getByRole("heading", { level: 2 }),
    ).toContainText("批量刷新词条");

    await schedulerModal
      .getByRole("button", { name: "开始批量刷新", exact: true })
      .click();

    await expect(
      schedulerModal
        .getByText(/刷新完成：共处理 \d+ 条，成功 \d+ 条，失败 \d+ 条/)
        .first(),
    ).toBeVisible({ timeout: 25_000 });
    await expect(
      main.getByText(/批量刷新完成：处理 \d+ 条/).first(),
    ).toBeVisible();

    await schedulerModal
      .getByRole("button", { name: "关闭弹窗", exact: true })
      .click();
    await expect(schedulerModal).toBeHidden();
  });

  await test.step("数据连接与今日额度：三通道卡片、模块状态与折叠诊断", async () => {
    await page.goto("/sources", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main h1")).toHaveText("数据连接与今日额度");
    await waitForNoLoadingBoundary(page);
    const main = page.locator("#main");

    const engineSection = main.locator(
      'section[aria-label="今日数据通道额度"]',
    );
    await expect(engineSection).toBeVisible({ timeout: 15_000 });
    for (const provider of ["tikhub", "exa", "monid"]) {
      await expect(
        main.locator(`[data-testid="live-engine-card-${provider}"]`),
      ).toBeVisible();
    }
    await expect(engineSection).toContainText("TikHub");
    await expect(engineSection).toContainText("Exa");
    await expect(engineSection).toContainText("Monid");
    await expect(engineSection).toContainText("今日已用次数 / 每日上限");
    await expect(engineSection).toContainText("账户剩余可用余额");
    await expect(
      engineSection.getByRole("button", { name: "刷新余额", exact: true }),
    ).toHaveCount(3);

    const moduleSection = main.locator('section[aria-label="业务模块状态"]');
    await expect(moduleSection).toBeVisible();
    await expect(moduleSection.locator("tbody tr")).toHaveCount(3);
    for (const moduleName of [
      "Hashtag 词库",
      "用户痛点参考",
      "热门视频参考",
    ]) {
      await expect(moduleSection).toContainText(moduleName);
    }

    const defaultMainText = await main.innerText();
    expect(
      defaultMainText.includes("OFFLINE_COLLECTORS"),
      "默认数据连接页面不应出现 OFFLINE_COLLECTORS",
    ).toBe(false);
    expect(
      defaultMainText.includes("tikhub_social_pack"),
      "默认数据连接页面不应出现 tikhub_social_pack",
    ).toBe(false);

    const diagnosticsDetails = main
      .locator("details")
      .filter({
        has: page.locator("summary", {
          hasText: "展开高级系统组件诊断（仅供研发运维排查）",
        }),
      })
      .first();
    await expect(diagnosticsDetails).toBeVisible();
    await expect(diagnosticsDetails.locator("summary").first()).toHaveText(
      "展开高级系统组件诊断（仅供研发运维排查）",
    );
    expect(
      await diagnosticsDetails.evaluate(
        (el) => (el as HTMLDetailsElement).open,
      ),
    ).toBe(false);

    await diagnosticsDetails.locator("summary").first().click();
    expect(
      await diagnosticsDetails.evaluate(
        (el) => (el as HTMLDetailsElement).open,
      ),
    ).toBe(true);
    await expect(diagnosticsDetails).toContainText(
      "数据源注册表与能力边界台（研发诊断）",
    );
    const tikhubGroupRow = diagnosticsDetails
      .locator('[data-testid="sources-group-row-tikhub_social_pack"]')
      .first();
    await expect(tikhubGroupRow).toBeVisible({ timeout: 10_000 });
    await expect(tikhubGroupRow).toContainText("tikhub_social");
  });

  await test.step("运行时代理验证：数据源注册表与导出接口经同源 /api 代理返回 200", async () => {
    const registryResp = await page.request.get(
      "/api/trend-workbench/sources/registry",
    );
    expect(registryResp.status()).toBe(200);
    const registryPayload = (await registryResp.json()) as unknown;
    expect(registryPayload).toBeTruthy();
    expect(typeof registryPayload).toBe("object");

    const exportResp = await page.request.get(
      "/api/trend-workbench/sources/export",
    );
    expect(exportResp.status()).toBe(200);
    const disposition =
      exportResp.headers()["content-disposition"] ??
      exportResp.headers()["Content-Disposition"] ??
      "";
    expect(disposition).toMatch(/filename=/i);
    const exportText = await exportResp.text();
    expect(exportText.length).toBeGreaterThan(0);
  });
});
