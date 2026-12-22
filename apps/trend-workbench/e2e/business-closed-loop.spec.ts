import { expect, test, type Page } from "@playwright/test";

const DEMO_EMAIL = process.env.E2E_DEMO_EMAIL ?? "";
const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? "";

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
  await page.locator("#login-password").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
    .toBe("/overview");
  await expect(page.locator("#main h1")).toHaveText("今日起势");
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
    await page.locator("#login-password").fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "登录", exact: true }).click();

    await expect
      .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
      .toBe("/topic-radar");
    await expect(page.locator("#main h1")).toHaveText("话题雷达");

    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await expect
      .poll(() => new URL(page.url()).pathname, { timeout: 15_000 })
      .toBe("/overview");
    await expect(page.locator("#main h1")).toHaveText("今日起势");
  });
});

test("主业务闭环：话题治理、分析导出、VOC/Virals 边界、简报拍板、草稿锁稿、调度与数据源审计", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);

  await test.step("话题雷达：筛选、编辑 15 列治理属性并验证持久化与双分析表", async () => {
    await page.goto("/topic-radar", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main h1")).toHaveText("话题雷达");
    await waitForNoLoadingBoundary(page);
    await expect(page.locator("#main table tbody tr").first()).toBeVisible();

    const categorySelect = page.getByLabel("品类线", { exact: true });
    await expect(categorySelect).toBeVisible();
    await categorySelect.selectOption("mother_baby");
    await waitForNoLoadingBoundary(page);

    const prioritySelect = page.getByLabel("使用优先级", { exact: true });
    await expect(prioritySelect).toBeVisible();
    const filteredItemsResponse = page.waitForResponse(
      (resp) => {
        try {
          const parsed = new URL(resp.url());
          return (
            parsed.pathname === "/api/topic-radar/items" &&
            parsed.searchParams.get("category_line") === "mother_baby" &&
            parsed.searchParams.get("usage_priority") === "P0必须使用"
          );
        } catch {
          return false;
        }
      },
      { timeout: 15_000 },
    );
    await prioritySelect.selectOption("P0必须使用");
    await filteredItemsResponse;
    await waitForNoLoadingBoundary(page);

    const firstRow = page.locator("#main table tbody tr").first();
    await expect(firstRow).toBeVisible();
    const firstRowText = await firstRow.innerText();
    expect(firstRowText).toContain("P0必须使用");
    const firstHashtag = (
      await firstRow.locator("td").first().innerText()
    )
      .split("\n")[0]
      .trim();

    await firstRow.click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("heading", { level: 2 })).toContainText(
      "治理词条",
    );

    const ownerInput = drawer.getByLabel("负责人（列 15）", { exact: true });
    await expect(ownerInput).toBeVisible();
    const persistedOwner = "E2E负责人";
    await ownerInput.fill(persistedOwner);

    const saveButton = drawer.getByRole("button", {
      name: "保存治理属性",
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

    await waitForNoLoadingBoundary(page);
    await expect
      .poll(
        async () => {
          const rows = page.locator("#main table tbody tr");
          const count = await rows.count();
          for (let i = 0; i < Math.min(count, 10); i += 1) {
            const text = await rows.nth(i).innerText();
            if (text.includes(persistedOwner)) {
              return true;
            }
          }
          return false;
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    await expect
      .poll(
        async () => {
          const rows = page.locator("#main table tbody tr");
          const count = await rows.count();
          for (let i = 0; i < Math.min(count, 10); i += 1) {
            const text = await rows.nth(i).innerText();
            if (text.includes(firstHashtag) && text.includes(persistedOwner)) {
              return true;
            }
          }
          return false;
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    await page
      .getByRole("tab", { name: "基础数据分析与口径对照", exact: true })
      .click();
    await expect(
      page.getByText(
        "表 A 《欧洲 6 国 × 母婴品类 Hashtag 覆盖与缺口矩阵》",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText("表 B 《多平台话题量统计口径对照与声量分位表》", {
        exact: true,
      }),
    ).toBeVisible();
  });

  await test.step("话题雷达：导出 15 列标准 Excel 并校验二进制响应", async () => {
    await page
      .getByRole("button", { name: "导出 15 列标准 Excel/CSV", exact: true })
      .click();
    const exportModal = page.getByRole("dialog");
    await expect(exportModal).toBeVisible();
    await expect(exportModal.getByRole("heading", { level: 2 })).toContainText(
      "导出 15 列标准 Excel / CSV",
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
        .getByRole("button", {
          name: "导出 15 列标准 Excel",
          exact: true,
        })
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
    if (await exportModal.isVisible().catch(() => false)) {
      await exportModal
        .getByRole("button", { name: "关闭弹窗", exact: true })
        .click();
      await expect(exportModal).toBeHidden();
    }
  });

  await test.step("评论洞察：G7 阻断与未测边界显式展示", async () => {
    await page.goto("/voc", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main h1")).toHaveText("评论洞察");
    await waitForNoLoadingBoundary(page);

    const main = page.locator("#main");
    await expect(main).toContainText("G7 阻断");
    const metricsSection = page.locator(
      'section[aria-label="评论洞察核心指标"]',
    );
    await expect(metricsSection).toBeVisible();
    await expect(metricsSection).toContainText("未测");

    const mainText = await main.innerText();
    expect(mainText).toMatch(/metric_rows|g7_status=BLOCKED/);
  });

  await test.step("爆款拆解：288 条快照与万圣节 22.2% 样本边界可见", async () => {
    await page.goto("/virals", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main h1")).toHaveText("爆款拆解");
    await waitForNoLoadingBoundary(page);

    const main = page.locator("#main");
    await expect(main).toContainText("288");
    await expect(main).toContainText("22.2%");
    await expect(main).toContainText("万圣节");
  });

  await test.step("选题简报拍板立项至多身份草稿四步复选锁稿与 Markdown 导出", async () => {
    await page.goto("/briefs", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main h1")).toHaveText("选题简报");
    await waitForNoLoadingBoundary(page);

    const briefQueue = page.locator("#main aside ul").first();
    await expect(briefQueue).toBeVisible();

    const deBriefButton = briefQueue
      .locator("button")
      .filter({ hasText: "德国吸奶器" })
      .first();

    let navigatedViaBrief = false;
    if (await deBriefButton.isVisible().catch(() => false)) {
      const briefText = await deBriefButton.innerText();
      if (briefText.includes("待拍板")) {
        await deBriefButton.click();
        const approveButton = page.getByRole("button", {
          name: "拍板立项并生成双身份草稿",
          exact: true,
        });
        await expect(approveButton).toBeEnabled();
        await approveButton.click();
        await page.waitForURL(/\/drafts\?draft_id=/, { timeout: 25_000 });
        navigatedViaBrief = true;
      }
    }

    if (!navigatedViaBrief) {
      await page.goto("/drafts", { waitUntil: "domcontentloaded" });
    }

    await expect(page.locator("#main h1")).toHaveText("多身份草稿");
    expect(new URL(page.url()).pathname).toBe("/drafts");
    await waitForNoLoadingBoundary(page);

    if (!navigatedViaBrief) {
      const draftList = page.locator('aside[aria-label="双身份草稿列表"]');
      await expect(draftList).toBeVisible();
      const pendingDraftRow = draftList
        .locator("button")
        .filter({ hasText: "待签认" })
        .first();
      await expect(pendingDraftRow).toBeVisible();
      await pendingDraftRow.click();
    }

    const pageHeader = page.locator("#main > header");
    await expect(pageHeader).toContainText("待签认");

    const checklistSection = page.locator(
      'section[aria-label="人工拍板复选清单"]',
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

    const lockButton = page.getByRole("button", {
      name: "完成人工拍板并锁稿",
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

    await expect(page.getByText(/已完成人工拍板并锁稿/).first()).toBeVisible();
    const gatePanel = page.locator(
      'section[aria-label="事实锚点 · 披露隔离 · 人工拍板门禁面板"]',
    );
    await expect(
      gatePanel.getByText("已锁稿", { exact: true }).first(),
    ).toBeVisible();
    await expect(pageHeader).toContainText("已锁稿");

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
      page
        .getByRole("button", { name: "导出 Markdown (.md)", exact: true })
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
      const draftId = new URL(page.url()).searchParams.get("draft_id");
      expect(draftId, "应能从 /drafts?draft_id=... 获取草稿 ID").toBeTruthy();
      const verifyResp = await page.request.get(
        `/api/trend-workbench/drafts/${encodeURIComponent(draftId!)}/export?format=md`,
      );
      expect(verifyResp.status()).toBe(200);
      mdText = await verifyResp.text();
    }
    expect(mdText.length).toBeGreaterThan(100);
  });

  await test.step("重点监测与调度：执行每日更新调度并确认返回结果", async () => {
    await page.goto("/watchlist", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main h1")).toHaveText("重点监测与调度");
    await waitForNoLoadingBoundary(page);

    await page
      .getByRole("button", { name: "执行每日更新调度", exact: true })
      .click();

    const schedulerModal = page.getByRole("dialog");
    await expect(schedulerModal).toBeVisible();
    await expect(
      schedulerModal.getByRole("heading", { level: 2 }),
    ).toContainText("执行每日更新调度");

    await schedulerModal
      .getByRole("button", { name: "开始执行每日更新调度", exact: true })
      .click();

    await expect(
      schedulerModal.getByText(/调度结果：处理/).first(),
    ).toBeVisible({ timeout: 25_000 });
    await expect(
      page.locator("#main").getByText(/每日更新调度执行完成/).first(),
    ).toBeVisible();

    await schedulerModal
      .getByRole("button", { name: "关闭弹窗", exact: true })
      .click();
    await expect(schedulerModal).toBeHidden();
  });

  await test.step("数据源注册表：指标汇总、搜索过滤与底层采集器审计抽屉", async () => {
    await page.goto("/sources", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#main h1")).toHaveText(
      "数据源注册表与能力边界台",
    );
    await waitForNoLoadingBoundary(page);

    const main = page.locator("#main");
    await expect(main).toContainText("4 / 90");
    await expect(main).toContainText("33 / 90");
    await expect(main).toContainText("53 / 90");
    await expect(main).toContainText("未测");

    const searchInput = page
      .locator(
        '#main input[placeholder*="搜索"], #main input[placeholder*="Collector"], #main input[aria-label*="搜索"], #main input[aria-label*="Collector"], #main input[type="search"]',
      )
      .or(main.getByLabel(/搜索|Collector/i))
      .first();
    await expect(searchInput).toBeVisible();

    const tikhubRow = page
      .getByTestId("sources-group-row-tikhub_social_pack")
      .or(main.getByText("TikHub 社媒多平台聚合包"))
      .first();

    await searchInput.fill("tikhub_social");
    await expect(tikhubRow).toBeVisible();
    await expect(
      page.getByText("instagram_topic_search", { exact: true }),
    ).toHaveCount(0);

    await searchInput.fill("instagram_topic_search");
    await expect
      .poll(
        async () => {
          const tikhubVisible = await tikhubRow.isVisible().catch(() => false);
          if (tikhubVisible) return false;
          const europeGroup = page
            .locator('[data-testid^="sources-group-row-"]')
            .filter({
              hasText: /欧洲|离线|Europe|offline|instagram_topic_search/i,
            })
            .first();
          if (await europeGroup.isVisible().catch(() => false)) return true;
          return await page
            .getByText("instagram_topic_search")
            .first()
            .isVisible()
            .catch(() => false);
        },
        { timeout: 10_000 },
      )
      .toBe(true);

    await searchInput.fill("");
    await expect(tikhubRow).toBeVisible();

    await tikhubRow.click();
    const sourcesDialog = page.getByRole("dialog");
    await expect(sourcesDialog).toBeVisible();
    await expect(sourcesDialog).toContainText("底层采集器审计");
    await expect(sourcesDialog).toContainText("tikhub_social");
    await expect(
      sourcesDialog.getByText(/已配置|未配置/).first(),
    ).toBeVisible();

    await sourcesDialog
      .getByRole("button", { name: "关闭弹窗", exact: true })
      .click();
    await expect(sourcesDialog).toBeHidden();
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
