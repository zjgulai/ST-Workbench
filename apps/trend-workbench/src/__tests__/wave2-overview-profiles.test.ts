import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  APP_NAV_GROUPS,
  DEFAULT_AUTHENTICATED_ROUTE,
  NAV_GROUP_BY_ID,
  NAV_ITEMS,
  resolvePageMeta,
} from "../lib/navigation.ts";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));
const EM_DASH = String.fromCodePoint(0x2014);
const EMOJI_REGEX =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;

function readSource(...segments: string[]): string {
  return readFileSync(path.join(SRC_DIR, ...segments), "utf8");
}

function assertDesignSafe(source: string, label: string): void {
  assert.equal(source.includes(EM_DASH), false, `${label} must not contain em dash`);
  assert.equal(
    EMOJI_REGEX.test(source),
    false,
    `${label} must not contain emoji or symbol-range glyphs`,
  );
  assert.equal(
    /linear-gradient|radial-gradient/i.test(source),
    false,
    `${label} must not contain gradients`,
  );
  assert.equal(
    /disabled:opacity-|opacity-(?:50|60|70|80)\b/.test(source),
    false,
    `${label} must not contain opacity-based disabled styling`,
  );
  assert.equal(
    new RegExp("<" + "svg[\\s>]").test(source),
    false,
    `${label} must not contain raw svg`,
  );
  assert.equal(
    new RegExp("<" + "canvas[\\s>]").test(source),
    false,
    `${label} must not contain canvas`,
  );
}

test("Wave 2 navigation splits into primary collect group of 5 and insight group of 4", () => {
  assert.equal(APP_NAV_GROUPS.length, 2);
  assert.deepEqual(
    APP_NAV_GROUPS.map((group) => group.id),
    ["collect", "insight"],
  );
  assert.deepEqual(
    APP_NAV_GROUPS.map((group) => group.label),
    ["Hashtag 采集与统计", "内容洞察参考 (2027)"],
  );
  assert.deepEqual(
    APP_NAV_GROUPS.map((group) => group.items.length),
    [5, 4],
  );
  assert.deepEqual(
    NAV_ITEMS.map((item) => item.href),
    [
      "/topic-radar",
      "/overview",
      "/watchlist",
      "/profiles",
      "/sources",
      "/virals",
      "/voc",
      "/briefs",
      "/drafts",
    ],
  );
  assert.deepEqual(
    NAV_ITEMS.map((item) => item.label),
    [
      "Hashtag 词库",
      "词库统计总览",
      "重点监测与日更",
      "品线词根档案",
      "采集连接与额度",
      "热门视频参考",
      "用户痛点原声",
      "选题单",
      "脚本草稿",
    ],
  );
  assert.equal(DEFAULT_AUTHENTICATED_ROUTE, "/overview");
  assert.deepEqual(Object.keys(NAV_GROUP_BY_ID), ["collect", "insight"]);
  assert.equal(resolvePageMeta("/overview").group?.label, "Hashtag 采集与统计");
  assert.equal(resolvePageMeta("/drafts").group?.label, "内容洞察参考 (2027)");
  assert.equal(resolvePageMeta("/profiles").item?.label, "品线词根档案");
});

test("Wave 2 overview renders 4 compact tiles, MC triage panel and rising Top 6 panel", () => {
  const source = readSource("app", "(workbench)", "overview", "page.tsx");

  assert.equal((source.match(/<PageHeader\b/g) ?? []).length, 1);
  assert.equal(new RegExp("<" + "h1[\\s>]").test(source), false);
  assert.match(source, /<PageHeader\b[\s\S]*title="词库统计总览"/);

  for (const label of [
    "词库已保留总标签",
    "重点监测日更标签",
    "待各品线 MC 筛选",
    "实时已验量标签",
  ]) {
    assert.ok(source.includes(label), `Missing overview tile label: ${label}`);
  }
  assert.match(source, /<InlineMetricSummary\b/);
  assert.match(source, /fetchTrendWorkbenchOverview/);
  assert.match(source, /fetchTopicRadarAnalytics\(/);
  assert.match(source, /fetchTopicRadarItems\(\{\s*limit:\s*500\s*\}\)/);
  assert.match(source, /mc_triage_progress/);
  assert.match(source, /product_line_country_matrix/);
  assert.match(source, /isCompleteItemList/);

  assert.ok(source.includes("5 大品线待 MC 筛选与缺口提醒"));
  assert.ok(source.includes("近期高热度上升标签 Top 6（一键写选题）"));
  assert.match(source, /const TOP_RISING_LIMIT = 6;/);
  assert.ok(source.includes("快速上升"));
  assert.ok(source.includes("稳定上升"));
  assert.match(source, /\.slice\(0, TOP_RISING_LIMIT\)/);
  assert.match(source, /\/topic-radar\?view=candidates/);
  assert.match(source, /\/topic-radar\?view=analytics/);
  assert.match(source, /\/briefs\?item_id=\$\{encodeURIComponent\(entry\.id\)\}/);
  assert.ok(source.includes("去写选题"));
  assert.ok(source.includes("去待筛池"));
  assert.ok(source.includes("去补词"));
  assert.ok(source.includes("未测"));
  assert.equal(
    /router\.push\(["'`]\/topic-radar["'`]\)/.test(source),
    false,
    "overview must not navigate to bare /topic-radar",
  );

  for (const banned of [
    "今日待办",
    "话题雷达",
    "实网",
    "离线",
    "大盘",
    "驾驶舱",
    "G7",
    "FC-01",
    "7 要素",
  ]) {
    assert.equal(
      source.includes(banned),
      false,
      `overview must not contain banned or legacy term: ${banned}`,
    );
  }
  assertDesignSafe(source, "overview page");
});

test("Wave 2 profiles binds 5 product lines and 15 subcategories with filter and five-dimension roots", () => {
  const source = readSource("app", "(workbench)", "profiles", "page.tsx");

  assert.equal((source.match(/<PageHeader\b/g) ?? []).length, 1);
  assert.equal(new RegExp("<" + "h1[\\s>]").test(source), false);
  assert.match(source, /<PageHeader\b[\s\S]*title="品线词根档案"/);

  for (const line of [
    "吸奶器(P0)",
    "喂养(P0)",
    "婴幼儿(P0)",
    "服纺(P1)",
    "家纺与出行(P1)",
  ]) {
    assert.ok(source.includes(line), `Missing product line option: ${line}`);
  }
  for (const category of [
    "吸奶器",
    "乳房按摩仪",
    "奶瓶清洗机",
    "奶瓶消毒机",
    "暖奶器",
    "婴儿监视器",
    "白噪音机",
    "吸鼻器",
    "哺乳内衣",
    "吸奶器内衣",
    "托腹带",
    "瑜伽球",
    "婴儿背带",
    "孕妇枕",
    "婴儿推车",
  ]) {
    assert.ok(source.includes(category), `Missing subcategory option: ${category}`);
  }

  assert.ok(source.includes("所属品线（P0/P1）"));
  assert.ok(source.includes("细分品类"));
  assert.ok(source.includes("五维母语词根"));
  assert.ok(source.includes("全部品线"));
  assert.ok(source.includes("按品线筛选"));
  assert.match(source, /category_line:\s*"mother_baby"/);
  assert.match(source, /sub_category:\s*createSubCategory/);
  assert.match(source, /product_line\?:\s*string \| null/);
  assert.match(source, /resolveProfileProductLine\(/);
  assert.match(source, /productLineFilter/);
  assert.match(source, /createSubCategoryOptions/);

  for (const preserved of [
    "产品档案",
    "人群",
    "产品品类",
    "用户痛点",
    "使用场景",
    "核心卖点",
    "检索三平台热门标签",
    "Exa 母语社区拓词",
  ]) {
    assert.ok(
      source.includes(preserved),
      `Profiles page must preserve existing section: ${preserved}`,
    );
  }

  for (const banned of [
    "今日待办",
    "话题雷达",
    "实网",
    "离线",
    "大盘",
    "驾驶舱",
    "G7",
    "FC-01",
    "7 要素",
  ]) {
    assert.equal(
      source.includes(banned),
      false,
      `profiles page must not contain banned or legacy term: ${banned}`,
    );
  }
  assertDesignSafe(source, "profiles page");
});

test("Wave 2 login copy points to word statistics overview without hardcoded credentials", () => {
  const source = readSource("app", "login", "page.tsx");
  assert.ok(source.includes("登录后默认进入词库统计总览"));
  assert.equal(source.includes("登录后默认进入今日待办"), false);
  assert.equal(source.includes("topic-radar-demo@example.com"), false);
  assertDesignSafe(source, "login page");
});
