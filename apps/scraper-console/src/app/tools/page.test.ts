/**
 * 平台目录高成本交互回归测试。
 *
 * 这些断言锁定两个安全边界：批量采集必须先展示并确认完整清单；
 * 关闭深链抽屉只能清除抽屉参数，不能回退到旧抽屉。
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const pagePath = fileURLToPath(new URL("./page.tsx", import.meta.url));
const source = readFileSync(pagePath, "utf8");

function sourceBetween(startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(start, -1, `缺少起始标记：${startMarker}`);
  assert.notEqual(end, -1, `缺少结束标记：${endMarker}`);
  return source.slice(start, end);
}

test("batch collection requires an explicit review before queue creation", () => {
  assert.match(source, /batchReviewOpen/);
  assert.match(source, /确认批量采集/);
  assert.match(source, /确认并逐个启动/);
  assert.match(source, /selectedEndpointList\.map/);

  const toolbar = sourceBetween("{/* Search + batch */}", "{/* result count */}");
  assert.doesNotMatch(toolbar, /onClick=\{startBatchCollect\}/);
});

test("batch review reports hidden selections and offers safe removal actions", () => {
  assert.match(source, /hiddenSelectedCount/);
  assert.match(source, /移除隐藏项/);
  assert.match(source, /清空选择/);
  assert.match(source, /removeHiddenSelections/);
});

test("batch review traps focus, closes on Escape, and returns focus", () => {
  // 源码契约断言，不是浏览器交互测试。
  assert.match(source, /useFocusTrap\(batchReviewOpen, batchReviewRef\)/);
  assert.match(source, /batchReviewTriggerRef/);
  assert.match(source, /event\.key === "Escape"/);
  assert.match(source, /window\.requestAnimationFrame\(\(\) => trigger\?\.focus\(\)\)/);
  assert.match(source, /ref=\{batchReviewRef\}/);
  assert.match(source, /tabIndex=\{-1\}/);
});

test("batch review uses defined overlay tokens", () => {
  // 源码契约断言，不是浏览器样式测试。
  const globalsPath = fileURLToPath(new URL("../globals.css", import.meta.url));
  const globals = readFileSync(globalsPath, "utf8");
  assert.match(globals, /--overlay-scrim:/);
  assert.match(globals, /--shadow-overlay:/);
  assert.match(source, /bg-\[var\(--overlay-scrim\)\]/);
  assert.match(source, /shadow-\[var\(--shadow-overlay\)\]/);
});

test("closing a deep-linked drawer clears only drawer params", () => {
  const closeEndpoint = sourceBetween(
    "function closeEndpoint()",
    "const stats = useMemo",
  );
  assert.match(closeEndpoint, /applyParams\(\{ ep: null, label: null \}\)/);
  assert.doesNotMatch(closeEndpoint, /router\.back\(/);
  assert.doesNotMatch(closeEndpoint, /openedViaPush/);
});
