import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));

function readSrc(...segments: string[]): string {
  return readFileSync(path.join(SRC_DIR, ...segments), "utf8");
}

function stripComments(source: string): string {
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
      if (depth === 0) return css.slice(openIndex + 1, i);
    }
  }
  return null;
}

function parseProps(block: string): Map<string, string> {
  const props = new Map<string, string>();
  for (const match of block.matchAll(/--([a-zA-Z0-9-]+)\s*:\s*([^;]+);/g)) {
    props.set(match[1], match[2].trim());
  }
  return props;
}

test("globals.css dark theme defines exact Wave R1 heat ramp, control borders, overview row and solid skeleton", () => {
  const css = readSrc("app", "globals.css");
  const rootBlock = extractCssBlock(css, ":root");
  const darkBlock = extractCssBlock(css, '[data-theme="dark"]');
  assert.ok(rootBlock, "Missing :root block");
  assert.ok(darkBlock, 'Missing [data-theme="dark"] block');

  const rootProps = parseProps(rootBlock);
  assert.equal(rootProps.get("border-control-focus"), "var(--brand-primary)");
  assert.equal(rootProps.get("bg-overview-row")?.toUpperCase(), "#FAFAFC");

  const darkProps = parseProps(darkBlock);
  const expectedDark: Record<string, string> = {
    "heat-0": "#131B2B",
    "heat-0-border": "#1F2B40",
    "heat-1": "#172554",
    "heat-2": "#1E40AF",
    "heat-3": "#2563EB",
    "heat-4": "#3B82F6",
    "border-control": "#334155",
    "border-control-focus": "#60A5FA",
  };
  for (const [token, expected] of Object.entries(expectedDark)) {
    assert.equal(
      darkProps.get(token)?.toUpperCase(),
      expected,
      `Dark token --${token} expected ${expected}, got ${darkProps.get(token)}`,
    );
  }
  assert.equal(darkProps.get("bg-overview-row"), "var(--bg-subtle)");

  const skeletonBlock = extractCssBlock(css, ".skeleton-metric");
  assert.ok(skeletonBlock, "Missing .skeleton-metric class");
  assert.match(skeletonBlock, /background-color:\s*var\(--bg-subtle\)/);
  assert.match(skeletonBlock, /border-radius:\s*6px/);
  assert.match(skeletonBlock, /display:\s*inline-block/);
  assert.equal(/gradient/i.test(skeletonBlock), false);
});

test("DiscreteMatrixHeatmap uses low-DOM role=grid with 0 <button>/<Link>, roving tabIndex and collision avoidance", () => {
  const source = stripComments(
    readSrc("components", "powertools", "DiscreteMatrixHeatmap.tsx"),
  );

  assert.equal(/<button\b/i.test(source), false, "Must contain 0 <button> elements");
  assert.equal(/<Link\b/.test(source), false, "Must not render per-cell <Link> anchors");
  assert.match(source, /useRouter\(\)/);
  assert.match(source, /router\.push\(cell\.href\)/);
  assert.match(source, /role="region"/);
  assert.match(source, /role="grid"/);
  assert.match(source, /role="row"/);
  assert.match(source, /role="gridcell"/);
  assert.match(source, /data-cell-id=\{cell\.id\}/);
  assert.match(source, /tabIndex=\{cell\.id === rovingId \? 0 : -1\}/);

  for (const keyName of [
    "ArrowLeft",
    "ArrowRight",
    "ArrowUp",
    "ArrowDown",
    "Home",
    "End",
    "Enter",
    "Escape",
  ]) {
    assert.ok(source.includes(`"${keyName}"`), `Missing keyboard handler for ${keyName}`);
  }

  for (const handler of [
    "onPointerOver",
    "onPointerMove",
    "onPointerLeave",
    "onFocus",
    "onBlur",
    "onClick",
    "onKeyDown",
  ]) {
    assert.ok(source.includes(handler), `Missing grid-level delegated handler ${handler}`);
  }

  assert.match(source, /data-testid="heatmap-cell-popover"/);
  assert.match(source, /data-align=\{popoverMeta\.align\}/);
  assert.match(source, /data-placement=\{popoverMeta\.placement\}/);
  assert.match(source, /colIndex <= 2 \? "left" : colIndex >= colCount - 3 \? "right" : "center"/);
  assert.match(source, /rowIndex === 0 \? "below" : "above"/);
});

test("HeroKpiCard locks 3 vertical bands, hides zero while loading and SparklinePrimitive handles zero-variance baseline", () => {
  const hero = stripComments(readSrc("components", "powertools", "HeroKpiCard.tsx"));
  assert.match(hero, /loading\?:\s*boolean/);
  assert.match(hero, /aria-busy=\{loading \? "true" : undefined\}/);
  assert.match(hero, /skeleton-metric/);
  assert.match(hero, /flex min-w-0 flex-col justify-between/);
  assert.match(hero, /h-8 w-8 shrink-0 items-center justify-center rounded-\[10px\]/);
  assert.match(hero, /min-h-\[40px\]/);
  assert.match(hero, /h-\[36px\] w-full/);
  assert.match(hero, /sparkline !== undefined/);
  assert.match(hero, /num-hero/);
  assert.match(hero, /metric-unit-baseline/);
  assert.match(hero, /status-dot/);

  const sparkline = stripComments(
    readSrc("components", "powertools", "SparklinePrimitive.tsx"),
  );
  assert.match(sparkline, /width = 280/);
  assert.match(sparkline, /height = 36/);
  assert.match(sparkline, /preserveAspectRatio="none"/);
  assert.match(sparkline, /vectorEffect="non-scaling-stroke"/);
  assert.match(sparkline, /data-testid="hero-kpi-sparkline"/);
  assert.match(sparkline, /data-testid="sparkline-zero-state"/);
  assert.match(sparkline, /当前周期暂无波动/);
  assert.match(sparkline, /strokeDasharray="4 4"/);
  assert.match(sparkline, /safeValues\.every\(\(value\) => value === 0\)/);
  assert.equal(/areaPath/.test(sparkline), false, "Must not render filled area polygon");
});

test("DonutDistributionCard renders borderless --bg-overview-row 2-row cards with dedicated Row 2 strip", () => {
  const donut = stripComments(
    readSrc("components", "powertools", "DonutDistributionCard.tsx"),
  );
  assert.match(donut, /bg-\[var\(--bg-overview-row,var\(--bg-subtle\)\)\]/);
  assert.match(donut, /seg\.pct\.toFixed\(1\)/);
  assert.match(donut, /seg\.meta \?\? seg\.displayValue/);
  assert.match(donut, /ArrowUpRight/);
  const stripBlockMatch = donut.match(
    /data-testid="product-line-mini-blocks"[\s\S]*?<\/div>/,
  );
  assert.ok(stripBlockMatch, "Missing product-line-mini-blocks Row 2 container");
  assert.equal(
    /seg\.meta/.test(stripBlockMatch[0]),
    false,
    "Row 2 mini-blocks strip must have no preceding text",
  );
});

test("WorkspaceSwitcher renders capsule listbox mapping demo names to Momcozy 欧洲母婴 with 0 <select>", () => {
  const switcher = stripComments(
    readSrc("components", "shell", "workspace-switcher.tsx"),
  );
  assert.equal(/<select\b/i.test(switcher), false, "Must render 0 <select> elements");
  assert.equal(switcher.includes("max-w-[170px]"), false);
  assert.equal(switcher.includes("未测"), false);
  assert.match(switcher, /rounded-\[9999px\]/);
  assert.match(switcher, /border-\[var\(--border-hairline\)\]/);
  assert.match(switcher, /bg-\[var\(--bg-subtle\)\]/);
  assert.match(switcher, /aria-label="切换工作区"/);
  assert.match(switcher, /role="listbox"/);
  assert.match(switcher, /role="option"/);
  assert.match(switcher, /skeleton-metric/);
  assert.match(switcher, /formatWorkspaceDisplayName/);
  for (const demoName of [
    "data intelligence demo",
    "demo workspace",
    "default",
  ]) {
    assert.ok(switcher.includes(`"${demoName}"`), `Missing demo alias ${demoName}`);
  }
  assert.ok(switcher.includes("Momcozy 欧洲母婴"));
});

test("LoginPage gates seed hint strictly behind development flag with 400px cleanroom card and quiet footer", () => {
  const loginPage = stripComments(readSrc("app", "login", "page.tsx"));
  const loginForm = stripComments(readSrc("components", "login", "login-form.tsx"));
  const inputField = stripComments(readSrc("components", "ui", "input-field.tsx"));

  assert.match(
    loginPage,
    /process\.env\.NODE_ENV === "development"\s*&&\s*process\.env\.NEXT_PUBLIC_SHOW_DEV_HINTS === "true"\s*\?[\s\S]*seed-topic-radar\.sh/,
  );
  assert.match(loginPage, /max-w-\[400px\]/);
  assert.match(loginPage, /rounded-\[16px\]/);
  assert.match(loginPage, /已启用会话安全保护 · 如需开通账号请联系管理员/);
  assert.equal(
    /border-\[var\(--border-hairline\)\]/.test(
      loginForm.slice(0, loginForm.indexOf("<div className=\"flex flex-col gap-4\">")),
    ),
    false,
    "LoginForm wrapper must not nest a second outer card border inside LoginPage",
  );
  assert.match(inputField, /border-\[var\(--border-control\)\]/);
  assert.match(inputField, /focus:border-\[var\(--border-control-focus\)\]/);
});

test("InlineMetricSummary and SpringSegmentedTabs support skeleton loading states without rendering 0", () => {
  const summary = stripComments(
    readSrc("components", "ui", "inline-metric-summary.tsx"),
  );
  assert.match(summary, /loading\?:\s*boolean/);
  assert.match(summary, /aria-busy=\{loading \? "true" : undefined\}/);
  assert.match(summary, /skeleton-metric/);

  const tabs = stripComments(
    readSrc("components", "ui", "SpringSegmentedTabs.tsx"),
  );
  assert.match(tabs, /badgeLoading\?:\s*boolean/);
  assert.match(tabs, /loading\?:\s*boolean/);
  assert.match(tabs, /skeleton-metric/);
});

test("BoundaryStatusBadge uses 实网通道已连接 and anti-jargon-gate exempts only that exact phrase there", () => {
  const badge = stripComments(
    readSrc("components", "shell", "boundary-status-badge.tsx"),
  );
  assert.match(badge, /实网通道已连接/);
  assert.equal(badge.includes("实时采集中"), false);

  const gate = readSrc("__tests__", "anti-jargon-gate.test.ts");
  assert.match(gate, /BOUNDARY_BADGE_EXEMPT_PHRASE = "实网通道已连接"/);
  assert.match(gate, /relPath === BOUNDARY_BADGE_REL_PATH/);
});
