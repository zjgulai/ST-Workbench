import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  D10_STATES,
  D10_STATE_META,
  mapHttpStatusToD10State,
} from "../lib/d10.ts";
import {
  formatMetricNumber,
  resolveMetricTileDisplay,
  type MetricTileProps,
} from "../lib/metric-display.ts";
import {
  buildOverviewMetricTiles,
  formatHeatDelta,
} from "../lib/overview-summary.ts";
import { NAV_ITEMS, TOP_NAV_ITEMS } from "../lib/navigation.ts";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));
const APP_DIR = path.join(SRC_DIR, "app");
const PROJECT_DIR = path.join(SRC_DIR, "..");

const EM_DASH = String.fromCodePoint(0x2014);
const FORBIDDEN_UNICODE_CODEPOINTS = [
  0x2713, // check mark
  0x2717, // ballot x
  0x2718, // heavy ballot x
  0x2714, // heavy check mark
  0x26a0, // warning sign
  0x25cf, // black circle
  0x25b2, // black up triangle
  0x25d0, // circle with left half black
  0x25a0, // black square
  0x25cb, // white circle
  0x2192, // right arrow
  0x2190, // left arrow
  0x2191, // up arrow
  0x2193, // down arrow
  0x2605, // black star
  0x2606, // white star
  0x25bc, // black down triangle
  0x2197, // north east arrow (use Lucide ArrowUpRight instead)
];
const EMOJI_REGEX = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;

function walkFiles(dir: string, extensions: readonly string[]): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = path.join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      results.push(...walkFiles(fullPath, extensions));
    } else if (extensions.some((ext) => entry.endsWith(ext))) {
      results.push(fullPath);
    }
  }
  return results;
}

function walkDirs(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = path.join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      results.push(fullPath, ...walkDirs(fullPath));
    }
  }
  return results;
}

function stripCodeComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function extractCssBlock(css: string, selector: string): string | null {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{`).exec(css);
  if (!match) return null;
  const openIndex = match.index + match[0].length - 1;
  let depth = 0;
  for (let i = openIndex; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return css.slice(openIndex + 1, i);
      }
    }
  }
  return null;
}

function parseCssCustomProps(block: string): Map<string, string> {
  const map = new Map<string, string>();
  const tokenRegex = /--([a-zA-Z0-9-]+)\s*:\s*([^;]+);/g;
  for (const match of block.matchAll(tokenRegex)) {
    map.set(match[1], match[2].trim());
  }
  return map;
}

function hexToHue(hex: string): number {
  const normalized = hex.trim().replace(/^#/, "");
  if (normalized.length !== 6) {
    throw new Error(`Expected 6-digit hex color, got ${hex}`);
  }
  const r = parseInt(normalized.slice(0, 2), 16) / 255;
  const g = parseInt(normalized.slice(2, 4), 16) / 255;
  const b = parseInt(normalized.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return 0;
  let hue: number;
  if (max === r) {
    hue = 60 * (((g - b) / delta) % 6);
  } else if (max === g) {
    hue = 60 * ((b - r) / delta + 2);
  } else {
    hue = 60 * ((r - g) / delta + 4);
  }
  return hue < 0 ? hue + 360 : hue;
}

function hueDistance(h1: number, h2: number): number {
  const diff = Math.abs(h1 - h2);
  return Math.min(diff, 360 - diff);
}

test("#129: src/app does not contain any dashboard route directory", () => {
  assert.equal(existsSync(path.join(APP_DIR, "dashboard")), false);
  const dirs = walkDirs(APP_DIR);
  for (const dir of dirs) {
    assert.notEqual(
      path.basename(dir),
      "dashboard",
      `Found forbidden dashboard segment at ${dir}`,
    );
  }
  for (const item of NAV_ITEMS) {
    assert.equal(
      item.href.toLowerCase().includes("dashboard"),
      false,
      `Navigation item must not target dashboard: ${item.href}`,
    );
  }
});

test("#129: no chart libraries or canvas chart nodes in source", () => {
  const pkg = JSON.parse(
    readFileSync(path.join(PROJECT_DIR, "package.json"), "utf8"),
  ) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const allDeps = {
    ...(pkg.dependencies ?? {}),
    ...(pkg.devDependencies ?? {}),
  };
  const forbiddenDeps = [
    "recharts",
    "chart.js",
    "react-chartjs-2",
    "echarts",
    "victory",
    "plotly.js",
    "apexcharts",
    "highcharts",
    "d3",
  ];
  for (const dep of forbiddenDeps) {
    assert.equal(
      Object.hasOwn(allDeps, dep),
      false,
      `Chart dependency ${dep} is forbidden by #129`,
    );
  }

  const sourceFiles = walkFiles(SRC_DIR, [".ts", ".tsx"]).filter(
    (file) => !file.includes(`${path.sep}__tests__${path.sep}`),
  );
  const chartImportRegex =
    /from\s+["'](?:recharts|chart\.js|react-chartjs-2|echarts|victory|@nivo\/|plotly|d3|apexcharts|highcharts)/;
  for (const file of sourceFiles) {
    const source = stripCodeComments(readFileSync(file, "utf8"));
    assert.equal(
      chartImportRegex.test(source),
      false,
      `Chart library import found in ${file}`,
    );
    assert.equal(
      new RegExp("<" + "canvas[\\s>]").test(source),
      false,
      `Canvas node found in ${file}`,
    );
  }
});

test("DT-8: zero emoji and zero forbidden Unicode symbols across src", () => {
  const files = walkFiles(SRC_DIR, [".ts", ".tsx", ".css"]);
  assert.ok(files.length > 15, "Expected src files to scan");
  for (const file of files) {
    const content = readFileSync(file, "utf8");
    const emojiMatch = content.match(EMOJI_REGEX);
    assert.equal(
      emojiMatch,
      null,
      `Emoji or symbol-range character found in ${file}: ${emojiMatch?.[0] ?? ""}`,
    );
    for (const codepoint of FORBIDDEN_UNICODE_CODEPOINTS) {
      const symbol = String.fromCodePoint(codepoint);
      assert.equal(
        content.includes(symbol),
        false,
        `Forbidden symbol U+${codepoint.toString(16).toUpperCase()} found in ${file}`,
      );
    }
  }
});

test("A2: UI sources and formatters never collapse missing values to em dash", () => {
  const scanDirs = ["components", "app", "lib"].map((dir) =>
    path.join(SRC_DIR, dir),
  );
  for (const dir of scanDirs) {
    const files = walkFiles(dir, [".ts", ".tsx"]);
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      assert.equal(
        content.includes(EM_DASH),
        false,
        `Em dash placeholder U+2014 found in ${file}`,
      );
    }
  }

  const unevaluated = resolveMetricTileDisplay({
    label: "未评估指标",
    unit: "条",
    window: "尚待采集",
    samplingLayer: "offline_fixture",
    minN: 8,
    status: "unevaluated",
    target: "测试目标",
  });
  assert.equal(unevaluated.mainValue, "未测");
  assert.equal(unevaluated.unit, null);
  assert.equal(unevaluated.statusLabel, "未测");

  const insufficient = resolveMetricTileDisplay({
    label: "小样本指标",
    value: 4,
    unit: "条",
    window: "当前窗口",
    samplingLayer: "snapshot_archive",
    sampleN: 4,
    minN: 8,
    status: "evaluated",
    target: "测试目标",
  });
  assert.equal(insufficient.mainValue, "样本不足");
  assert.equal(insufficient.unit, null);
  assert.equal(insufficient.sampleText, "n=4 / min_n=8");

  const explicitInsufficient = resolveMetricTileDisplay({
    label: "显式样本不足",
    numerator: 0,
    denominator: 0,
    window: "冻结产物",
    samplingLayer: "snapshot_archive",
    sampleN: 0,
    minN: 8,
    status: "insufficient_sample",
    target: "测试目标",
  });
  assert.equal(explicitInsufficient.mainValue, "样本不足");

  const missingWithoutStatus = resolveMetricTileDisplay({
    label: "未提供数值",
    window: "未测窗口",
    samplingLayer: "unmeasured",
    minN: 1,
    target: "测试目标",
  });
  assert.equal(missingWithoutStatus.mainValue, "未测");

  const evaluated = resolveMetricTileDisplay({
    label: "规范记录占比",
    numerator: 423,
    denominator: 430,
    unit: "条",
    window: "冻结产物",
    samplingLayer: "snapshot_archive",
    sampleN: 430,
    minN: 30,
    status: "limited",
    target: "测试目标",
  });
  assert.equal(evaluated.mainValue, "423 / 430");
  assert.equal(evaluated.unit, "条");

  for (const display of [
    unevaluated,
    insufficient,
    explicitInsufficient,
    missingWithoutStatus,
    evaluated,
  ]) {
    for (const value of Object.values(display)) {
      if (typeof value === "string") {
        assert.equal(value.includes(EM_DASH), false);
      }
    }
  }

  assert.equal(formatHeatDelta(null), "未测");
  assert.equal(formatHeatDelta(undefined), "未测");
  assert.equal(formatHeatDelta(3.24), "+3.2");
  assert.equal(formatMetricNumber(Number.NaN), null);

  const overviewTiles = buildOverviewMetricTiles({
    meta: {
      locales: [{ value: "DE-de", label: "德国" }],
      platforms: [
        { value: "instagram", label: "Instagram" },
        { value: "youtube", label: "YouTube" },
      ],
      category_lines: [{ value: "beauty", label: "美妆个护" }],
      default_top_n: 20,
      auto_update_interval_hours: 24,
    },
    totalItems: 0,
    items: [],
    providers: [],
  });
  assert.equal(overviewTiles.length, 5);
  for (const tile of overviewTiles) {
    assert.ok(tile.label);
    assert.ok(tile.window);
    assert.ok(tile.samplingLayer);
    assert.ok(tile.minN !== undefined);
    assert.ok(tile.status);
    assert.ok(tile.target);
    const display = resolveMetricTileDisplay(tile);
    assert.equal(display.mainValue.includes(EM_DASH), false);
  }
});

test("D10: all ten UI states are defined with required Chinese copy and mapping", () => {
  assert.deepEqual(D10_STATES, [
    "loading",
    "empty",
    "error",
    "unconfigured",
    "unauthorized",
    "insufficient_sample",
    "computing",
    "stale",
    "forbidden",
    "quota_reached",
  ]);
  assert.equal(D10_STATES.length, 10);

  const expectedLabels: Record<string, string> = {
    loading: "加载中",
    empty: "暂无数据",
    error: "读取失败",
    unconfigured: "未接入",
    unauthorized: "未授权",
    insufficient_sample: "样本不足",
    computing: "计算中",
    stale: "数据过期",
    forbidden: "无权限",
    quota_reached: "已达今日上限",
  };
  for (const state of D10_STATES) {
    const meta = D10_STATE_META[state];
    assert.equal(meta.codeLabel, expectedLabels[state]);
    assert.ok(meta.title.length > 0);
    assert.ok(meta.description.length > 0);
  }
  assert.match(
    D10_STATE_META.error.description,
    /这不代表没有数据/,
  );
  assert.equal(mapHttpStatusToD10State(401), "unauthorized");
  assert.equal(mapHttpStatusToD10State(403), "forbidden");
  assert.equal(mapHttpStatusToD10State(429), "quota_reached");
  assert.equal(mapHttpStatusToD10State(500), "error");

  const boundarySource = readFileSync(
    path.join(SRC_DIR, "components", "ui", "d10-state-boundary.tsx"),
    "utf8",
  );
  assert.match(boundarySource, /重试读取/);
  assert.match(boundarySource, /这不代表没有数据/);
  assert.match(boundarySource, /D10_STATES/);
  assert.match(boundarySource, /Icon/);
});

test("DT-5 and A6: 25 core color tokens exist in :root and five state hues stay >= 15deg from brand", () => {
  const css = readFileSync(path.join(APP_DIR, "globals.css"), "utf8");
  const rootBlock = extractCssBlock(css, ":root");
  assert.ok(rootBlock, "Missing :root token block in globals.css");
  const tokenMap = parseCssCustomProps(rootBlock);

  const expectedTokens: Record<string, string> = {
    canvas: "#FFFFFF",
    "surface-secondary": "#F8FAFC",
    "border-hairline": "#E2E8F0",
    "border-control": "#7C8BA1",
    "text-primary": "#0F172A",
    "text-secondary": "#334155",
    "text-muted": "#556377",
    "brand-primary": "#1D4ED8",
    "brand-hover": "#0F3A8A",
    "quote-bar": "#60A5FA",
    "danger-fg": "#B91C1C",
    "danger-bg": "#FEF2F2",
    "danger-border": "#FECACA",
    "warning-fg": "#B45309",
    "warning-bg": "#FFFBEB",
    "warning-border": "#FDE68A",
    "success-fg": "#047857",
    "success-bg": "#ECFDF5",
    "success-border": "#A7F3D0",
    "info-fg": "#0369A1",
    "info-bg": "#F0F9FF",
    "info-border": "#BAE6FD",
    "neutral-fg": "#3F3F46",
    "neutral-bg": "#F4F4F5",
    "neutral-border": "#D4D4D8",
  };
  const entries = Object.entries(expectedTokens);
  assert.equal(entries.length, 25);

  for (const [name, expectedHex] of entries) {
    const actual = tokenMap.get(name);
    assert.ok(actual, `Missing DT-5 token --${name}`);
    assert.equal(
      actual.toUpperCase(),
      expectedHex,
      `Token --${name} expected ${expectedHex}, got ${actual}`,
    );
  }

  assert.equal(
    tokenMap.get("border-focus"),
    "var(--brand-primary)",
    "--border-focus must alias --brand-primary",
  );

  const forbiddenWarmTokens = [
    "#f7f2ed",
    "#9b4355",
    "#f8e6e2",
    "#fffdfb",
    "#f4ece7",
    "#ded3cc",
    "--accent-1",
    "--surface-canvas",
  ];
  const loweredCss = css.toLowerCase();
  for (const forbidden of forbiddenWarmTokens) {
    assert.equal(
      loweredCss.includes(forbidden),
      false,
      `Warm rose opendesign token must not leak into globals.css: ${forbidden}`,
    );
  }

  const brandHue = hexToHue(expectedTokens["brand-primary"]);
  for (const stateKey of [
    "danger-fg",
    "warning-fg",
    "success-fg",
    "info-fg",
    "neutral-fg",
  ]) {
    const hue = hexToHue(expectedTokens[stateKey]);
    const distance = hueDistance(brandHue, hue);
    assert.ok(
      distance >= 15,
      `${stateKey} hue ${hue.toFixed(1)} must be >= 15deg from brand hue ${brandHue.toFixed(1)}, got ${distance.toFixed(1)}`,
    );
  }

  assert.match(css, /:focus-visible\s*\{[\s\S]*outline:\s*2px solid var\(--border-focus\)/);
  assert.match(css, /:focus-visible\s*\{[\s\S]*outline-offset:\s*2px/);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
});

test("Powertools v4.0: dual theme, density, disabled, heat-0..4, cat-1..6 tokens and optical typography utilities exist", () => {
  const css = readFileSync(path.join(APP_DIR, "globals.css"), "utf8");
  const rootBlock = extractCssBlock(css, ":root");
  const darkBlock = extractCssBlock(css, '[data-theme="dark"]');
  const comfortableBlock = extractCssBlock(css, '[data-density="comfortable"]');
  const compactBlock = extractCssBlock(css, '[data-density="compact"]');

  assert.ok(rootBlock, "Missing :root block in globals.css");
  assert.ok(darkBlock, 'Missing [data-theme="dark"] block in globals.css');
  assert.ok(
    comfortableBlock,
    'Missing [data-density="comfortable"] block in globals.css',
  );
  assert.ok(
    compactBlock,
    'Missing [data-density="compact"] block in globals.css',
  );

  const rootTokens = parseCssCustomProps(rootBlock);
  const darkTokens = parseCssCustomProps(darkBlock);
  const requiredPowertoolsTokens = [
    "bg-canvas",
    "bg-card",
    "bg-subtle",
    "bg-icon-soft",
    "bg-disabled",
    "ink-disabled",
    "border-disabled",
    "heat-0",
    "heat-1",
    "heat-2",
    "heat-3",
    "heat-4",
    "cat-1",
    "cat-2",
    "cat-3",
    "cat-4",
    "cat-5",
    "cat-6",
  ];
  for (const token of requiredPowertoolsTokens) {
    assert.ok(rootTokens.has(token), `Missing :root Powertools token --${token}`);
    assert.ok(
      darkTokens.has(token),
      `Missing [data-theme="dark"] Powertools token --${token}`,
    );
  }

  // Disabled CSS rules must enforce opacity: 1 and never fade out controls.
  assert.match(css, /:disabled[\s\S]*?opacity:\s*1\b/);
  assert.match(css, /\[aria-disabled="true"\][\s\S]*?opacity:\s*1\b/);
  for (const utility of [
    ".num-hero",
    ".metric-unit-baseline",
    ".num-stacked-cell",
    ".status-dot",
  ]) {
    assert.ok(
      css.includes(utility),
      `Missing Powertools utility class ${utility} in globals.css`,
    );
  }
  assert.match(css, /tabular-nums\s+lining-nums/);
});

test("Powertools v4.0: TOP_NAV_ITEMS enforces at most 5 primary navigation items", () => {
  assert.ok(
    TOP_NAV_ITEMS.length > 0 && TOP_NAV_ITEMS.length <= 5,
    `TOP_NAV_ITEMS must contain 1..5 items, got ${TOP_NAV_ITEMS.length}`,
  );
});

test("Powertools Wave 2: app/icon.svg exists and contains zero gradients", () => {
  const iconPath = path.join(APP_DIR, "icon.svg");
  assert.equal(existsSync(iconPath), true, "Missing src/app/icon.svg favicon");
  const svg = readFileSync(iconPath, "utf8");
  assert.match(svg, /<svg\b/);
  assert.equal(
    /linear-gradient|radial-gradient|<linearGradient|<radialGradient/i.test(svg),
    false,
    "src/app/icon.svg must use pure solid colors with zero gradients",
  );
});

test("Powertools v4.0: all non-test src files contain zero CSS/SVG gradients", () => {
  const files = walkFiles(SRC_DIR, [".ts", ".tsx", ".css"]).filter(
    (file) => !file.includes(`${path.sep}__tests__${path.sep}`),
  );
  assert.ok(files.length >= 30, "Expected full-site src files to scan");
  const gradientRegex =
    /linear-gradient\s*\(|radial-gradient\s*\(|<linearGradient\b|<radialGradient\b/i;
  for (const file of files) {
    const source = stripCodeComments(readFileSync(file, "utf8"));
    assert.equal(
      gradientRegex.test(source),
      false,
      `Gradient found in ${file}`,
    );
  }
});

test("Powertools v4.0: all non-test src files avoid opacity-based disabled styling", () => {
  const files = walkFiles(SRC_DIR, [".ts", ".tsx", ".css"]).filter(
    (file) => !file.includes(`${path.sep}__tests__${path.sep}`),
  );
  assert.ok(files.length >= 30, "Expected full-site src files to scan");
  const cssDisabledOpacityRegex =
    /(?::disabled|\[aria-disabled="true"\])[^{]*\{[^}]*opacity\s*:\s*0?\.\d+/i;
  for (const file of files) {
    const source = stripCodeComments(readFileSync(file, "utf8"));
    assert.equal(
      /disabled:opacity-|aria-disabled:opacity-|opacity-(?:50|60|70|80)\b/.test(
        source,
      ),
      false,
      `Opacity-based disabled styling found in ${file}`,
    );
    if (file.endsWith(".css")) {
      assert.equal(
        cssDisabledOpacityRegex.test(source),
        false,
        `CSS disabled rule with opacity < 1 found in ${file}`,
      );
    }
  }
});

test("Powertools v4.0: inline <svg> is restricted to SparklinePrimitive, DonutDistributionCard and icon wrapper", () => {
  const allowedSuffixes = [
    path.join("components", "powertools", "SparklinePrimitive.tsx"),
    path.join("components", "powertools", "DonutDistributionCard.tsx"),
    path.join("components", "ui", "icon.tsx"),
  ];
  const files = walkFiles(SRC_DIR, [".ts", ".tsx"]).filter(
    (file) => !file.includes(`${path.sep}__tests__${path.sep}`),
  );
  const svgRegex = new RegExp("<" + "svg[\\s>]");
  for (const file of files) {
    const source = stripCodeComments(readFileSync(file, "utf8"));
    if (svgRegex.test(source)) {
      const allowed = allowedSuffixes.some((suffix) => file.endsWith(suffix));
      assert.equal(
        allowed,
        true,
        `Unexpected inline <svg> outside Powertools allowlist in ${file}`,
      );
    }
  }
});

test("Wave UX-3: src/app and src/components use design tokens instead of raw hex colors", () => {
  const files = [
    ...walkFiles(APP_DIR, [".ts", ".tsx"]),
    ...walkFiles(path.join(SRC_DIR, "components"), [".ts", ".tsx"]),
  ];
  const rawHexPattern = /#[0-9a-fA-F]{3,8}\b/;
  for (const file of files) {
    const source = stripCodeComments(readFileSync(file, "utf8"));
    assert.equal(
      rawHexPattern.test(source),
      false,
      `Raw hex color found in ${file}`,
    );
  }
});
