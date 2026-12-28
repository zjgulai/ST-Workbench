import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));
const COMPONENTS_DIR = path.join(SRC_DIR, "components");

function readComponent(relativePath: string): string {
  return readFileSync(path.join(COMPONENTS_DIR, relativePath), "utf8");
}

function extractHeightPixels(source: string): number[] {
  const heights: number[] = [];
  for (const match of source.matchAll(/(?:min-h|h)-\[(\d+)px\]/g)) {
    heights.push(Number(match[1]));
  }
  return heights;
}

test("Icon wrapper enforces 1.75px linear stroke width", () => {
  const source = readComponent("ui/icon.tsx");
  assert.match(source, /ICON_STROKE_WIDTH\s*=\s*1\.75/);
  assert.match(source, /strokeWidth=\{ICON_STROKE_WIDTH\}/);
  assert.match(source, /aria-hidden="true"/);
});

test("StatusBadge supports six accessible variants with capsule padding of at least 4px", () => {
  const source = readComponent("ui/status-badge.tsx");
  for (const variant of [
    "danger",
    "warning",
    "success",
    "info",
    "neutral",
    "numeric",
  ]) {
    assert.match(source, new RegExp(`${variant}:`));
  }
  assert.match(source, /rounded-\[9999px\]/);
  assert.match(source, /text-\[12px\]/);
  assert.match(source, /py-1(?![.\d])/);
  assert.equal(/py-0\.5/.test(source), false);
  assert.match(source, /border/);
  assert.match(source, /Icon/);
});

test("InlineMetricSummary and MetricTile render a 3-layer compact card with progressive explanation", () => {
  const source = readComponent("ui/inline-metric-summary.tsx");

  assert.match(source, /^\s*["']use client["'];?/m);
  assert.match(source, /export function MetricTile/);
  assert.match(source, /export function InlineMetricSummary/);

  assert.match(source, /from\s+["']@\/lib\/metric-display["']/);
  assert.match(source, /resolveMetricTileDisplay/);
  assert.match(source, /resolveMetricHint/);
  assert.match(source, /resolveMetricExplanationText/);

  // Top layer: label + plain-language 说明 trigger
  assert.match(source, /说明/);
  // Popover only responds to user click or focus
  assert.match(source, /role="button"/);
  assert.match(source, /aria-expanded/);
  assert.match(source, /useState(?:<[^>]+>)?\(false\)/);
  assert.match(source, /onClick=/);
  assert.match(source, /onFocus=/);
  assert.match(source, /onBlur=/);
  assert.match(source, /Escape/);

  // Bottom layer: hint line and optional link support
  assert.match(source, /hint/);

  // Compact <=96px card styling and tabular-nums value
  assert.match(source, /py-2\.5/);
  assert.match(source, /(?:kpi-value|tabular-nums)/);
  for (const pixels of extractHeightPixels(source)) {
    assert.ok(pixels <= 96, `Metric card height ${pixels}px exceeds 96px`);
  }

  // Zero chart/decorative/deprecated visual noise
  assert.equal(new RegExp("<" + "svg[\\s>]").test(source), false);
  assert.equal(new RegExp("<" + "canvas[\\s>]").test(source), false);
  assert.equal(/recharts|chart\.js|echarts/i.test(source), false);
  assert.equal(/linear-gradient|radial-gradient/i.test(source), false);
  assert.equal(/opacity-/.test(source), false);
});

test("PageHeader supports optional subtitle and a single h1 title", () => {
  const source = readComponent("ui/page-header.tsx");
  assert.match(source, /subtitle\?:\s*string/);
  assert.match(source, /<h1(?:\s+[^>]*)?>\{title\}<\/h1>/);
  const h1Matches = source.match(/<h1[\s>]/g) ?? [];
  if (source.includes("if (compact)")) {
    assert.equal(h1Matches.length, 2, "compact and default branches must each render one h1");
  } else {
    assert.equal(h1Matches.length, 1);
  }
});

test("BoundaryStrip renders one-line plain text with 45-char truncation and no badge capsules", () => {
  const source = readComponent("ui/boundary-strip.tsx");
  assert.equal(source.includes("StatusBadge"), false);
  assert.match(source, /slice\(\s*0\s*,\s*45\s*\)/);
  assert.match(source, /truncate/);
  assert.match(source, /…|\.\.\./);
  assert.match(source, /aria-label="提示"/);
});

test("OverlayPanel supports side drawers, Escape close and accessible dialog semantics", () => {
  const source = readComponent("ui/overlay-panel.tsx");
  assert.match(source, /^\s*["']use client["'];?/m);
  assert.match(source, /export function OverlayPanel/);
  assert.match(source, /side\?:\s*boolean/);
  assert.match(source, /role="dialog"/);
  assert.match(source, /aria-modal="true"/);
  assert.match(source, /aria-label=\{ariaLabel \?\? title\}/);
  assert.match(source, /event\.key === "Escape"/);
  assert.match(source, /aria-label="关闭遮罩"/);
  assert.match(source, /aria-label="关闭弹窗"/);
  assert.match(source, /bg-\[var\(--overlay-scrim\)\]/);
  assert.match(source, /overflow-y-auto/);
});

test("EvidenceCard uses quote bar, provenance tags and text-based copy feedback", () => {
  const source = readComponent("ui/evidence-card.tsx");
  assert.match(source, /bg-\[var\(--surface-secondary\)\]/);
  assert.match(source, /border-\[var\(--border-hairline\)\]/);
  assert.match(source, /rounded-\[6px\]/);
  assert.match(source, /border-l-2 border-\[var\(--quote-bar\)\]/);
  assert.match(source, /复制脚本钩子/);
  assert.match(source, /已复制/);
  assert.match(source, /navigator\.clipboard\.writeText/);
  assert.match(source, /icon=\{copyState === "copied" \? Check : Copy\}/);
});

test("Button, InputField and HorizontalTabs satisfy primitive contracts without opacity disabled states", () => {
  const buttonSource = readComponent("ui/button.tsx");
  for (const variant of ["primary", "secondary", "tertiary", "icon"]) {
    assert.match(buttonSource, new RegExp(`${variant}:`));
  }
  assert.match(buttonSource, /rounded-\[6px\]/);

  const inputSource = readComponent("ui/input-field.tsx");
  assert.match(inputSource, /border-\[var\(--border-control\)\]/);
  assert.match(inputSource, /aria-invalid/);
  assert.match(inputSource, /aria-describedby/);

  const tabsSource = readComponent("ui/horizontal-tabs.tsx");
  assert.match(tabsSource, /role="tablist"/);
  assert.match(tabsSource, /role="tab"/);
  assert.match(tabsSource, /min-h-\[36px\]/);
  assert.match(tabsSource, /ArrowRight/);
  assert.match(tabsSource, /ArrowLeft/);
  assert.match(tabsSource, /Home/);
  assert.match(tabsSource, /End/);
  assert.match(tabsSource, /tabIndex/);

  for (const file of [
    "ui/button.tsx",
    "ui/input-field.tsx",
    "ui/form-controls.tsx",
  ]) {
    const source = readComponent(file);
    assert.equal(
      /opacity-/.test(source),
      false,
      `Opacity-based disabled styling found in ${file}`,
    );
  }
});

test("no raw svg or canvas chart nodes exist in UI components", () => {
  const svgPattern = new RegExp("<" + "svg[\\s>]");
  const canvasPattern = new RegExp("<" + "canvas[\\s>]");
  for (const file of [
    "ui/status-badge.tsx",
    "ui/inline-metric-summary.tsx",
    "ui/evidence-card.tsx",
    "ui/d10-state-boundary.tsx",
    "ui/button.tsx",
    "ui/input-field.tsx",
    "ui/horizontal-tabs.tsx",
    "ui/page-header.tsx",
    "ui/boundary-strip.tsx",
    "ui/overlay-panel.tsx",
    "ui/SpringSegmentedTabs.tsx",
  ]) {
    const source = readComponent(file);
    assert.equal(svgPattern.test(source), false, `Raw svg found in ${file}`);
    assert.equal(
      canvasPattern.test(source),
      false,
      `Canvas found in ${file}`,
    );
  }
});

test("SpringSegmentedTabs satisfies Powertools v4.0 physics, reduced-motion and non-opacity disabled contracts", () => {
  const source = readComponent("ui/SpringSegmentedTabs.tsx");
  assert.match(source, /^\s*["']use client["'];?/m);
  assert.match(source, /export function SpringSegmentedTabs/);
  assert.match(source, /SPRING_DEFAULT_STIFFNESS/);
  assert.match(source, /SPRING_DEFAULT_DAMPING/);
  assert.match(source, /requestAnimationFrame/);
  assert.match(source, /prefers-reduced-motion/);
  assert.match(source, /stepSpring/);
  assert.equal(/linear-gradient|radial-gradient/i.test(source), false);
  assert.equal(/disabled:opacity-|opacity-(?:50|60|70|80)\b/.test(source), false);
  assert.equal(/opacity-/.test(source), false);
  assert.match(source, /bg-disabled|ink-disabled|border-disabled/);
});
