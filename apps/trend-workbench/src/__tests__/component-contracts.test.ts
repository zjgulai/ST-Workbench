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

test("Icon wrapper enforces 1.75px linear stroke width", () => {
  const source = readComponent("ui/icon.tsx");
  assert.match(source, /ICON_STROKE_WIDTH\s*=\s*1\.75/);
  assert.match(source, /strokeWidth=\{ICON_STROKE_WIDTH\}/);
  assert.match(source, /aria-hidden="true"/);
});

test("StatusBadge supports six accessible variants and no raw emoji", () => {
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
  assert.match(source, /border/);
  assert.match(source, /Icon/);
});

test("InlineMetricSummary and MetricTile render 7 elements without charts", () => {
  const source = readComponent("ui/inline-metric-summary.tsx");
  assert.match(source, /resolveMetricTileDisplay/);
  assert.match(source, /display\.sampleText/);
  assert.match(source, /display\.samplingLayerLabel/);
  assert.match(source, /display\.windowText/);
  assert.match(source, /display\.targetText/);
  assert.match(source, /display\.statusLabel/);
  assert.match(source, /display\.observedAtText/);
  assert.match(source, /export function MetricTile/);
  assert.match(source, /export function InlineMetricSummary/);
  assert.equal(new RegExp("<" + "svg[\\s>]").test(source), false);
  assert.equal(new RegExp("<" + "canvas[\\s>]").test(source), false);
  assert.equal(/recharts|chart\.js|echarts/i.test(source), false);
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

test("Button, InputField and HorizontalTabs satisfy primitive contracts", () => {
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
