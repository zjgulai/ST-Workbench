import { expect, test, type Page } from "@playwright/test";

const DEMO_EMAIL = process.env.E2E_DEMO_EMAIL ?? "";
const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? "";

interface BorderDepthMeasurement {
  maxBorderDepth: number;
  deepestChain: string[];
}

interface WaveR3TruthReport {
  vocScrollHeight1440: number;
  vocScrollHeight1280: number;
  vocSummaryHeight1440: number;
  vocSummaryHeight1280: number;
  vocAngleCounts1440: Record<string, number>;
  vocAngleCounts1280: Record<string, number>;
  vocCardCount1440: number;
  vocCardCount1280: number;
  vocPaginationRequestUrl: string;
  vocMaxBorderDepth1440: number;
  vocMaxBorderDepth1280: number;
  viralsMaxBorderDepth1440: number;
  viralsMaxBorderDepth1280: number;
  viralsInitialReady1440: boolean;
  viralsInitialReady1280: boolean;
  viralsLoadingTextCount1440: number;
  viralsLoadingTextCount1280: number;
  viralsSummaryText: string;
  briefsPrimaryBtnCount1440: number;
  briefsPrimaryBtnCount1280: number;
  briefsAutoSelectedTitle: string;
  briefsMaxBorderDepth1440: number;
  briefsMaxBorderDepth1280: number;
  draftsHookDeltaY1440: number;
  draftsHookDeltaY1280: number;
  draftsScrollHeight1440: number;
  draftsScrollHeight1280: number;
  draftsMaxInternalScrollOverflow1440: number;
  draftsMaxInternalScrollOverflow1280: number;
  draftsMaxBorderDepth1440: number;
  draftsMaxBorderDepth1280: number;
  draftsDisclosureText: string;
  draftsDisclosureDuplicate: boolean;
  draftsHasDuplicateHashtagOutside: boolean;
  borderDepthDetails: Record<string, string[]>;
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
      .getByRole("button", { name: /切换为深色主题|切换为浅色主题/ })
      .first();
    await toggle.click();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.getAttribute("data-theme")),
      )
      .not.toBe("dark");
  }
}

async function measureMaxBorderDepth(
  page: Page,
  rootSelector = "#main",
): Promise<BorderDepthMeasurement> {
  return page.evaluate((selector) => {
    const root = document.querySelector(selector);
    if (!root) {
      return { maxBorderDepth: 0, deepestChain: [] };
    }

    const CONTROL_SELECTOR =
      'input, select, textarea, button, [role="tab"], [role="tablist"]';

    function parseAlpha(color: string): number {
      const value = color.trim().toLowerCase();
      if (!value || value === "transparent") return 0;
      const rgbaMatch = /^rgba\(\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*([0-9.]+)\s*\)$/.exec(
        value,
      );
      if (rgbaMatch) return Number.parseFloat(rgbaMatch[1]);
      if (/^rgb\(/.test(value)) return 1;
      const slashMatch = /\/\s*([0-9.]+)(%?)\s*\)$/.exec(value);
      if (slashMatch) {
        const raw = Number.parseFloat(slashMatch[1]);
        return slashMatch[2] === "%" ? raw / 100 : raw;
      }
      return 1;
    }

    function hasFourSidedVisibleBorder(el: Element): boolean {
      if (el.matches(CONTROL_SELECTOR)) return false;
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") {
        return false;
      }
      const sides: Array<{ width: string; style: string; color: string }> = [
        {
          width: style.borderTopWidth,
          style: style.borderTopStyle,
          color: style.borderTopColor,
        },
        {
          width: style.borderRightWidth,
          style: style.borderRightStyle,
          color: style.borderRightColor,
        },
        {
          width: style.borderBottomWidth,
          style: style.borderBottomStyle,
          color: style.borderBottomColor,
        },
        {
          width: style.borderLeftWidth,
          style: style.borderLeftStyle,
          color: style.borderLeftColor,
        },
      ];
      return sides.every((side) => {
        const widthPx = Number.parseFloat(side.width);
        if (!Number.isFinite(widthPx) || widthPx < 1) return false;
        if (side.style === "none" || side.style === "hidden") return false;
        return parseAlpha(side.color) > 0;
      });
    }

    function describeElement(el: Element): string {
      const tag = el.tagName.toLowerCase();
      const testId = el.getAttribute("data-testid");
      if (testId) return `${tag}[data-testid="${testId}"]`;
      const aria = el.getAttribute("aria-label");
      if (aria) return `${tag}[aria-label="${aria}"]`;
      const cls =
        typeof el.className === "string"
          ? el.className.trim().split(/\s+/).slice(0, 3).join(".")
          : "";
      return cls ? `${tag}.${cls}` : tag;
    }

    let maxBorderDepth = 0;
    let deepestChain: string[] = [];

    const allNodes = Array.from(root.querySelectorAll("*"));
    for (const node of allNodes) {
      if (node.matches(CONTROL_SELECTOR)) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      const chain: string[] = [];
      let cursor: Element | null = node;
      while (cursor && cursor !== document.body && cursor !== document.documentElement) {
        if (hasFourSidedVisibleBorder(cursor)) {
          chain.unshift(describeElement(cursor));
        }
        cursor = cursor.parentElement;
      }

      if (chain.length > maxBorderDepth) {
        maxBorderDepth = chain.length;
        deepestChain = chain;
      }
    }

    return { maxBorderDepth, deepestChain };
  }, rootSelector);
}

function parseVocAngles(text: string): Record<string, number> {
  const labels = ["痛点吐槽", "使用场景", "竞品对比", "下单顾虑"];
  const counts: Record<string, number> = {};
  for (const label of labels) {
    const match = new RegExp(`${label}\\s*([\\d,]+)`).exec(text);
    if (match) {
      counts[label] = Number.parseInt(match[1].replace(/,/g, ""), 10);
    }
  }
  return counts;
}

test.describe.configure({ mode: "serial" });

test("Wave R3: /voc /virals /briefs /drafts compact strips, border nesting, zero-wait, auto-select & 2x6 alignment", async ({
  page,
}) => {
  const report: WaveR3TruthReport = {
    vocScrollHeight1440: 0,
    vocScrollHeight1280: 0,
    vocSummaryHeight1440: 0,
    vocSummaryHeight1280: 0,
    vocAngleCounts1440: {},
    vocAngleCounts1280: {},
    vocCardCount1440: 0,
    vocCardCount1280: 0,
    vocPaginationRequestUrl: "",
    vocMaxBorderDepth1440: 0,
    vocMaxBorderDepth1280: 0,
    viralsMaxBorderDepth1440: 0,
    viralsMaxBorderDepth1280: 0,
    viralsInitialReady1440: false,
    viralsInitialReady1280: false,
    viralsLoadingTextCount1440: -1,
    viralsLoadingTextCount1280: -1,
    viralsSummaryText: "",
    briefsPrimaryBtnCount1440: 0,
    briefsPrimaryBtnCount1280: 0,
    briefsAutoSelectedTitle: "",
    briefsMaxBorderDepth1440: 0,
    briefsMaxBorderDepth1280: 0,
    draftsHookDeltaY1440: -1,
    draftsHookDeltaY1280: -1,
    draftsScrollHeight1440: 0,
    draftsScrollHeight1280: 0,
    draftsMaxInternalScrollOverflow1440: 0,
    draftsMaxInternalScrollOverflow1280: 0,
    draftsMaxBorderDepth1440: 0,
    draftsMaxBorderDepth1280: 0,
    draftsDisclosureText: "",
    draftsDisclosureDuplicate: false,
    draftsHasDuplicateHashtagOutside: false,
    borderDepthDetails: {},
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAsDemo(page);
  await ensureLightTheme(page);

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
  ] as const) {
    const vpKey = viewport.width === 1440 ? "1440" : "1280";
    await page.setViewportSize(viewport);

    // 1. /voc: compact summary strip, 4-angle counts == 423, taxonomy fix, 20 cards, <= 2800px, border depth <= 1.
    await test.step(`/voc @ ${viewport.width}x${viewport.height}`, async () => {
      await page.goto("/voc", { waitUntil: "domcontentloaded" });
      await expect(page.locator("#main h1")).toHaveText("用户痛点原声");
      await waitForSettled(page);
      await page.evaluate(() => window.scrollTo(0, 0));

      const main = page.locator("#main");
      await expect(main.locator(".num-hero")).toHaveCount(0);

      const strip = main.locator('[data-testid="voc-summary-strip"]');
      await expect(strip).toBeVisible({ timeout: 15_000 });
      const stripBox = await strip.boundingBox();
      const stripHeight = Math.round(stripBox?.height ?? 0);
      const maxStripHeight = viewport.width === 1440 ? 44 : 72;
      expect(
        stripHeight,
        `/voc @ ${vpKey} voc-summary-strip 高度应 <= ${maxStripHeight}px，实际 ${stripHeight}px`,
      ).toBeLessThanOrEqual(maxStripHeight);

      const stripText = (await strip.innerText()).replace(/\s+/g, " ").trim();
      expect(stripText, `/voc 摘要条应包含 423，实际: ${stripText}`).toContain(
        "423",
      );
      const angleCounts = parseVocAngles(stripText);
      const angleValues = Object.values(angleCounts);
      expect(
        angleValues.length,
        `/voc 摘要条应完整显示 4 个角度计数，实际: ${JSON.stringify(angleCounts)}`,
      ).toBe(4);
      const angleSum = angleValues.reduce((acc, n) => acc + n, 0);
      expect(
        angleSum,
        `/voc 4 个角度之和应等于 423，实际 ${angleSum} (${JSON.stringify(angleCounts)})`,
      ).toBe(423);

      const bodyText = await main.innerText();
      expect(
        bodyText.includes("婴幼儿护理(P1)"),
        "/voc 页面不得再出现旧文案 婴幼儿护理(P1)",
      ).toBe(false);

      const cards = main.locator('[aria-label="用户痛点原声卡片流"] article');
      await expect(cards).toHaveCount(20, { timeout: 15_000 });
      const cardCount = await cards.count();

      const scrollHeight = await page.evaluate(
        () => document.documentElement.scrollHeight,
      );
      expect(
        scrollHeight,
        `/voc @ ${vpKey} scrollHeight 应 <= 2800px，实际 ${scrollHeight}px`,
      ).toBeLessThanOrEqual(2800);

      const border = await measureMaxBorderDepth(page);
      report.borderDepthDetails[`voc_${vpKey}`] = border.deepestChain;
      expect(
        border.maxBorderDepth,
        `/voc @ ${vpKey} maxBorderDepth 应 <= 1，实际 ${border.maxBorderDepth}: ${border.deepestChain.join(" -> ")}`,
      ).toBeLessThanOrEqual(1);

      if (vpKey === "1440") {
        report.vocSummaryHeight1440 = stripHeight;
        report.vocAngleCounts1440 = angleCounts;
        report.vocCardCount1440 = cardCount;
        report.vocScrollHeight1440 = scrollHeight;
        report.vocMaxBorderDepth1440 = border.maxBorderDepth;

        // Server pagination check on 1440 viewport after page-1 measurements.
        const pagination = main.locator('[data-testid="voc-pagination"]');
        const nextBtn = (await pagination.count())
          ? pagination.getByRole("button", { name: "下一页", exact: true })
          : main.getByRole("button", { name: "下一页", exact: true });
        await expect(nextBtn).toBeEnabled();

        const page2RespPromise = page.waitForResponse(
          (resp) => {
            try {
              const u = new URL(resp.url());
              return (
                resp.request().method() === "GET" &&
                u.pathname === "/api/trend-workbench/voc/records" &&
                u.searchParams.get("limit") === "20" &&
                u.searchParams.get("offset") === "20"
              );
            } catch {
              return false;
            }
          },
          { timeout: 15_000 },
        );
        await nextBtn.click();
        const page2Resp = await page2RespPromise;
        expect(page2Resp.status()).toBe(200);
        report.vocPaginationRequestUrl = page2Resp.url();
      } else {
        report.vocSummaryHeight1280 = stripHeight;
        report.vocAngleCounts1280 = angleCounts;
        report.vocCardCount1280 = cardCount;
        report.vocScrollHeight1280 = scrollHeight;
        report.vocMaxBorderDepth1280 = border.maxBorderDepth;
      }
    });

    // 2. /virals: compact summary strip, zero-wait initial render, flat border depth <= 1.
    await test.step(`/virals @ ${viewport.width}x${viewport.height}`, async () => {
      await page.goto("/virals", { waitUntil: "domcontentloaded" });
      const main = page.locator("#main");
      const strip = main.locator('[data-testid="virals-summary-strip"]');
      await expect(strip).toBeVisible({ timeout: 15_000 });
      await expect
        .poll(async () => (await strip.innerText()).replace(/\s+/g, " ").trim(), {
          timeout: 15_000,
        })
        .toContain("288");

      // Zero-wait assertion immediately once summary strip renders (no waitForSettled or sleep).
      const threeStep = main.locator('[aria-label="拍法三步拆解"]');
      const initialReady = await threeStep.isVisible();
      const loadingTextCount = await main
        .getByText("正在加载拍法拆解")
        .count();

      expect(
        initialReady,
        `/virals @ ${vpKey} 首屏无等待时 [aria-label="拍法三步拆解"] 必须立即可见`,
      ).toBe(true);
      expect(
        loadingTextCount,
        `/virals @ ${vpKey} 首屏不得出现“正在加载拍法拆解”`,
      ).toBe(0);

      await expect(main.locator(".num-hero")).toHaveCount(0);
      const stripText = (await strip.innerText()).replace(/\s+/g, " ").trim();
      expect(stripText).toMatch(/10\s*类拍法/);
      expect(stripText).toContain("288");
      expect(stripText).toMatch(/2\s*类优先/);
      expect(stripText).toMatch(/7\s*类日常/);
      expect(stripText).toMatch(/1\s*类节日/);
      expect(
        stripText,
        `/virals 摘要条应包含多标签口径说明，实际: ${stripText}`,
      ).toMatch(/可同时命中多个开场机制|独立去重视频总数/);

      const border = await measureMaxBorderDepth(page);
      report.borderDepthDetails[`virals_${vpKey}`] = border.deepestChain;
      expect(
        border.maxBorderDepth,
        `/virals @ ${vpKey} maxBorderDepth 应 <= 1，实际 ${border.maxBorderDepth}: ${border.deepestChain.join(" -> ")}`,
      ).toBeLessThanOrEqual(1);

      if (vpKey === "1440") {
        report.viralsInitialReady1440 = initialReady;
        report.viralsLoadingTextCount1440 = loadingTextCount;
        report.viralsMaxBorderDepth1440 = border.maxBorderDepth;
        report.viralsSummaryText = stripText;
      } else {
        report.viralsInitialReady1280 = initialReady;
        report.viralsLoadingTextCount1280 = loadingTextCount;
        report.viralsMaxBorderDepth1280 = border.maxBorderDepth;
      }
    });

    // 3. /briefs: compact summary strip, bare load auto-selects 1st brief, exactly 1 新建选题单 button, border depth <= 1.
    await test.step(`/briefs @ ${viewport.width}x${viewport.height}`, async () => {
      await page.evaluate(() => {
        window.localStorage.removeItem("tw-brief-draft-v4:new");
      });
      await page.goto("/briefs", { waitUntil: "domcontentloaded" });
      await expect(page.locator("#main h1")).toHaveText("选题单");
      await waitForSettled(page);

      const main = page.locator("#main");
      await expect(
        main.locator('[data-testid="briefs-summary-strip"]'),
      ).toBeVisible({ timeout: 15_000 });
      await expect(main.locator(".num-hero")).toHaveCount(0);

      const titleInput = main.getByLabel("选题标题", { exact: true });
      await expect(titleInput).toBeVisible({ timeout: 15_000 });
      await expect
        .poll(async () => (await titleInput.inputValue()).trim().length, {
          timeout: 15_000,
        })
        .toBeGreaterThan(0);
      const autoSelectedTitle = (await titleInput.inputValue()).trim();

      const pageText = await main.innerText();
      expect(
        pageText.includes("请从左侧选题列表选择一份选题单"),
        "/briefs 裸访问不得停留在空占位提示",
      ).toBe(false);

      const primaryBtnCount = await page.evaluate(() => {
        return Array.from(document.querySelectorAll("button")).filter((btn) =>
          (btn.textContent ?? "").includes("新建选题单"),
        ).length;
      });
      expect(
        primaryBtnCount,
        `/briefs @ ${vpKey} 全页包含“新建选题单”的 <button> 数量必须 === 1，实际 ${primaryBtnCount}`,
      ).toBe(1);

      const border = await measureMaxBorderDepth(page);
      report.borderDepthDetails[`briefs_${vpKey}`] = border.deepestChain;
      expect(
        border.maxBorderDepth,
        `/briefs @ ${vpKey} maxBorderDepth 应 <= 1，实际 ${border.maxBorderDepth}: ${border.deepestChain.join(" -> ")}`,
      ).toBeLessThanOrEqual(1);

      if (vpKey === "1440") {
        report.briefsPrimaryBtnCount1440 = primaryBtnCount;
        report.briefsAutoSelectedTitle = autoSelectedTitle;
        report.briefsMaxBorderDepth1440 = border.maxBorderDepth;
      } else {
        report.briefsPrimaryBtnCount1280 = primaryBtnCount;
        report.briefsMaxBorderDepth1280 = border.maxBorderDepth;
      }
    });

    // 4. /drafts: compact summary strip (no dup disclosure), natural scroll (>950px), 0px hook alignment, single hashtag editor, border depth <= 1.
    await test.step(`/drafts @ ${viewport.width}x${viewport.height}`, async () => {
      await page.goto("/drafts", { waitUntil: "domcontentloaded" });
      await expect(page.locator("#main h1")).toHaveText("脚本草稿");
      await waitForSettled(page);

      const main = page.locator("#main");
      await expect(main.locator(".num-hero")).toHaveCount(0);

      const strip = main.locator('[data-testid="drafts-summary-strip"]');
      await expect(strip).toBeVisible({ timeout: 15_000 });
      const disclosureInfo = await strip.evaluate((el) => {
        const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
        const match =
          /当地广告合规标识\s*(.*?)(?=\s*(?:双栏并排对照|达人种草稿单栏|品牌官方稿单栏|$))/.exec(
            text,
          );
        const rawChunk = match ? match[0].trim() : "";
        const payload = match ? match[1].trim() : "";
        const segments = payload
          .split(/\s*[·|]\s*/)
          .map((seg) => seg.trim().toLowerCase())
          .filter((seg) => seg.length >= 2 && seg !== "未测");
        const seen = new Set<string>();
        let duplicate = false;
        for (const seg of segments) {
          if (seen.has(seg)) {
            duplicate = true;
            break;
          }
          if (/^(.{3,})\s+\1$/.test(seg)) {
            duplicate = true;
            break;
          }
          seen.add(seg);
        }
        return { disclosureText: rawChunk, label: payload, duplicate };
      });
      expect(
        disclosureInfo.duplicate,
        `/drafts 摘要条内合规标识不得重复: ${disclosureInfo.disclosureText}`,
      ).toBe(false);

      const splitTab = main.getByRole("tab", {
        name: "双栏并排对照",
        exact: true,
      });
      if ((await splitTab.getAttribute("aria-selected")) !== "true") {
        await splitTab.click();
      }

      const splitGrid = main.locator('[data-testid="drafts-split-grid"]');
      await expect(splitGrid).toBeVisible({ timeout: 15_000 });
      const kocHook = splitGrid.locator('[data-testid="draft-segment-koc-hook"]');
      const officialHook = splitGrid.locator(
        '[data-testid="draft-segment-official-hook"]',
      );
      await expect(kocHook).toBeVisible();
      await expect(officialHook).toBeVisible();

      const kocRect = await kocHook.boundingBox();
      const officialRect = await officialHook.boundingBox();
      expect(kocRect).not.toBeNull();
      expect(officialRect).not.toBeNull();
      const hookDeltaY = Math.abs(
        (kocRect?.y ?? 0) - (officialRect?.y ?? 0),
      );
      expect(
        hookDeltaY,
        `/drafts @ ${vpKey} 双栏 00-03s 开场顶边差值应 <= 1px，实际 ${hookDeltaY.toFixed(2)}px`,
      ).toBeLessThanOrEqual(1);

      const hashtagEditor = main.locator(
        '[data-testid="drafts-hashtag-editor"]',
      );
      await expect(hashtagEditor).toBeVisible();
      const hasDuplicateHashtagOutside = await main.evaluate(() => {
        const editor = document.querySelector(
          '[data-testid="drafts-hashtag-editor"]',
        );
        if (!editor) return true;
        const labels = Array.from(document.querySelectorAll("#main label"));
        const dupLabel = labels.some(
          (label) =>
            !editor.contains(label) &&
            (label.textContent ?? "").includes("嵌入 Hashtag"),
        );
        const dupChipList = Array.from(
          document.querySelectorAll("#main ul, #main div"),
        ).some(
          (node) =>
            !editor.contains(node) &&
            !node.contains(editor) &&
            /嵌入 Hashtag/.test(node.getAttribute("aria-label") ?? ""),
        );
        return dupLabel || dupChipList;
      });
      expect(
        hasDuplicateHashtagOutside,
        "/drafts 嵌入 Hashtag 只应存在于 drafts-hashtag-editor 内",
      ).toBe(false);

      const scrollMetrics = await page.evaluate(() => {
        const scrollHeight = document.documentElement.scrollHeight;
        let maxInternalScrollOverflow = 0;
        const candidates = Array.from(
          document.querySelectorAll(
            '#main aside ul, #main [aria-label="草稿列表"] ul, #main [data-testid="drafts-split-grid"]',
          ),
        );
        for (const el of candidates) {
          const style = window.getComputedStyle(el);
          if (
            style.overflowY === "auto" ||
            style.overflowY === "scroll"
          ) {
            const overflow = el.scrollHeight - el.clientHeight;
            if (overflow > maxInternalScrollOverflow) {
              maxInternalScrollOverflow = overflow;
            }
          }
        }
        return { scrollHeight, maxInternalScrollOverflow };
      });
      expect(
        scrollMetrics.scrollHeight,
        `/drafts @ ${vpKey} 页面应自然流式展开 (scrollHeight > 950)，实际 ${scrollMetrics.scrollHeight}px`,
      ).toBeGreaterThan(950);
      expect(
        scrollMetrics.maxInternalScrollOverflow,
        `/drafts @ ${vpKey} 不应存在内部滚动锁死，实际溢出 ${scrollMetrics.maxInternalScrollOverflow}px`,
      ).toBeLessThanOrEqual(2);

      const border = await measureMaxBorderDepth(page);
      report.borderDepthDetails[`drafts_${vpKey}`] = border.deepestChain;
      expect(
        border.maxBorderDepth,
        `/drafts @ ${vpKey} maxBorderDepth 应 <= 1，实际 ${border.maxBorderDepth}: ${border.deepestChain.join(" -> ")}`,
      ).toBeLessThanOrEqual(1);

      if (vpKey === "1440") {
        report.draftsHookDeltaY1440 = Number(hookDeltaY.toFixed(2));
        report.draftsScrollHeight1440 = scrollMetrics.scrollHeight;
        report.draftsMaxInternalScrollOverflow1440 =
          scrollMetrics.maxInternalScrollOverflow;
        report.draftsMaxBorderDepth1440 = border.maxBorderDepth;
        report.draftsDisclosureText = disclosureInfo.disclosureText;
        report.draftsDisclosureDuplicate = disclosureInfo.duplicate;
        report.draftsHasDuplicateHashtagOutside = hasDuplicateHashtagOutside;
      } else {
        report.draftsHookDeltaY1280 = Number(hookDeltaY.toFixed(2));
        report.draftsScrollHeight1280 = scrollMetrics.scrollHeight;
        report.draftsMaxInternalScrollOverflow1280 =
          scrollMetrics.maxInternalScrollOverflow;
        report.draftsMaxBorderDepth1280 = border.maxBorderDepth;
      }
    });
  }

  process.stdout.write(`[WAVE_R3_TRUTH_REPORT] ${JSON.stringify(report)}\n`);
});
