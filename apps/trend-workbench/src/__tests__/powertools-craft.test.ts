import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  SPRING_DEFAULT_DAMPING,
  SPRING_DEFAULT_STIFFNESS,
  isSpringSettled,
  stepSpring,
} from "../lib/interaction/spring.ts";
import {
  HOVER_ENTER_DELAY_MS,
  HOVER_LEAVE_GRACE_MS,
  createInitialHoverIntentState,
  reduceHoverIntent,
} from "../lib/interaction/useHoverIntentGroup.ts";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));
const POWERTOOLS_DIR = path.join(SRC_DIR, "components", "powertools");

const EM_DASH = String.fromCodePoint(0x2014);
const EMOJI_REGEX =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const FORBIDDEN_SYMBOLS = [
  0x2713, 0x2717, 0x2718, 0x2714, 0x26a0, 0x25cf, 0x25b2, 0x25d0, 0x25a0,
  0x25cb, 0x2192, 0x2190, 0x2191, 0x2193, 0x2605, 0x2606, 0x25bc, 0x2197,
].map((cp) => String.fromCodePoint(cp));

function readPowertools(filename: string): string {
  return readFileSync(path.join(POWERTOOLS_DIR, filename), "utf8");
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

test("stepSpring defaults to critical-damped parameters (stiffness 420, damping 34) and converges cleanly", () => {
  assert.equal(SPRING_DEFAULT_STIFFNESS, 420);
  assert.equal(SPRING_DEFAULT_DAMPING, 34);

  let state = { position: 0, velocity: 0 };
  const target = 240;
  let maxPosition = 0;

  for (let frame = 0; frame < 120; frame += 1) {
    state = stepSpring(state, target, 1 / 60);
    maxPosition = Math.max(maxPosition, state.position);
  }

  assert.equal(state.position, target);
  assert.equal(state.velocity, 0);
  assert.equal(isSpringSettled(state, target), true);
  // 临界阻尼附近无大幅过冲（允许 <5% 极轻微过冲或零过冲）。
  assert.ok(
    maxPosition <= target * 1.05,
    `Unexpected large spring overshoot: max=${maxPosition} vs target=${target}`,
  );
});

test("stepSpring preserves continuous velocity on mid-flight retargeting", () => {
  let state = { position: 0, velocity: 0 };
  for (let frame = 0; frame < 5; frame += 1) {
    state = stepSpring(state, 300, 1 / 60);
  }
  assert.ok(state.velocity > 0, "Spring must have positive velocity mid-flight");

  const prevPosition = state.position;
  const prevVelocity = state.velocity;

  // 中途突然反向切换目标至 0，位置和速度应连续变化而非瞬间归零或瞬移。
  const retargeted = stepSpring(state, 0, 1 / 60);
  assert.notEqual(retargeted.position, 0, "Retarget must not jump straight to 0");
  assert.ok(
    Math.abs(retargeted.position - prevPosition) < 40,
    "Position change per frame must remain continuous",
  );
  assert.ok(
    retargeted.velocity < prevVelocity,
    "Velocity must decelerate smoothly toward the new target",
  );

  // dt=0 保持原状态不变。
  const unchanged = stepSpring(state, 0, 0);
  assert.deepEqual(unchanged, state);

  // 继续推进最终收敛至新目标 0。
  let settled = retargeted;
  for (let frame = 0; frame < 120; frame += 1) {
    settled = stepSpring(settled, 0, 1 / 60);
  }
  assert.equal(settled.position, 0);
  assert.equal(settled.velocity, 0);
});

test("SpringSegmentedTabs snaps instantaneously when prefers-reduced-motion is enabled", () => {
  const source = readFileSync(
    path.join(SRC_DIR, "components", "ui", "SpringSegmentedTabs.tsx"),
    "utf8",
  );
  assert.match(source, /prefers-reduced-motion:\s*reduce/);
  assert.match(
    source,
    /if\s*\(!hasMountedRectRef\.current\s*\|\|\s*prefersReducedMotion\(\)\)\s*\{[\s\S]*?stopAnimation\(\);[\s\S]*?setIndicator\(next\);[\s\S]*?return;/,
  );
});

test("useHoverIntentGroup state machine enforces 90ms enter delay, 140ms leave grace, 0ms warm handoff and Escape close", () => {
  assert.equal(HOVER_ENTER_DELAY_MS, 90);
  assert.equal(HOVER_LEAVE_GRACE_MS, 140);

  // 1. 初始态冷启动划入：调度 90ms 延迟，不立即打开（防掠过闪烁）。
  const initial = createInitialHoverIntentState();
  assert.deepEqual(initial, { activeId: null, pendingId: null, isWarm: false });

  const coldEnter = reduceHoverIntent(initial, {
    type: "pointer-enter",
    id: "cell-a",
  });
  assert.equal(coldEnter.state.activeId, null);
  assert.equal(coldEnter.state.pendingId, "cell-a");
  assert.equal(coldEnter.state.isWarm, false);
  assert.equal(coldEnter.scheduleEnterMs, 90);
  assert.equal(coldEnter.cancelEnter, true);

  // 2. 90ms 内划出：取消入场计时器，保持关闭。
  const quickLeave = reduceHoverIntent(coldEnter.state, {
    type: "pointer-leave",
    id: "cell-a",
  });
  assert.equal(quickLeave.state.activeId, null);
  assert.equal(quickLeave.state.pendingId, null);
  assert.equal(quickLeave.cancelEnter, true);
  assert.equal(quickLeave.scheduleLeaveMs, null);

  // 3. 过期 enter-timeout 不应误激活已被取消或被替换的节点。
  const staleTimeout = reduceHoverIntent(quickLeave.state, {
    type: "enter-timeout",
    id: "cell-a",
  });
  assert.deepEqual(staleTimeout.state, quickLeave.state);

  // 4. 停留满 90ms 后触发 enter-timeout：打开并进入 warm 状态。
  const opened = reduceHoverIntent(coldEnter.state, {
    type: "enter-timeout",
    id: "cell-a",
  });
  assert.deepEqual(opened.state, {
    activeId: "cell-a",
    pendingId: null,
    isWarm: true,
  });

  // 5. Warm Handoff：已打开时滑入相邻节点 cell-b，0ms 瞬时切换（无需调度 enterDelay）。
  const warmSwap = reduceHoverIntent(opened.state, {
    type: "pointer-enter",
    id: "cell-b",
  });
  assert.deepEqual(warmSwap.state, {
    activeId: "cell-b",
    pendingId: null,
    isWarm: true,
  });
  assert.equal(warmSwap.scheduleEnterMs, null);
  assert.equal(warmSwap.cancelLeave, true);

  // 6. 移出当前打开节点：保持打开并调度 140ms leaveGrace。
  const leaving = reduceHoverIntent(warmSwap.state, {
    type: "pointer-leave",
    id: "cell-b",
  });
  assert.equal(leaving.state.activeId, "cell-b");
  assert.equal(leaving.scheduleLeaveMs, 140);

  // 7. leaveGrace 期间重新移入：取消 leave 计时器，维持打开。
  const reenter = reduceHoverIntent(leaving.state, {
    type: "pointer-enter",
    id: "cell-b",
  });
  assert.equal(reenter.state.activeId, "cell-b");
  assert.equal(reenter.cancelLeave, true);

  // 8. leaveTimeout 到期：彻底关闭并回到冷启动态。
  const closed = reduceHoverIntent(leaving.state, { type: "leave-timeout" });
  assert.deepEqual(closed.state, initial);

  // 9. 键盘 focus 立即打开，Escape 立即关闭（无等待）。
  const focused = reduceHoverIntent(initial, { type: "focus", id: "slot-1" });
  assert.deepEqual(focused.state, {
    activeId: "slot-1",
    pendingId: null,
    isWarm: true,
  });
  const escaped = reduceHoverIntent(focused.state, { type: "escape" });
  assert.deepEqual(escaped.state, initial);
  assert.equal(escaped.cancelEnter, true);
  assert.equal(escaped.cancelLeave, true);

  // 10. blur 仅关闭当前匹配节点。
  const unrelatedBlur = reduceHoverIntent(focused.state, {
    type: "blur",
    id: "slot-other",
  });
  assert.deepEqual(unrelatedBlur.state, focused.state);
  const matchingBlur = reduceHoverIntent(focused.state, {
    type: "blur",
    id: "slot-1",
  });
  assert.deepEqual(matchingBlur.state, initial);
});

test("All 5 Powertools components satisfy static, SVG/canvas, accessibility and anti-jargon contracts", () => {
  const componentFiles = [
    "HeroKpiCard.tsx",
    "SparklinePrimitive.tsx",
    "DiscreteMatrixHeatmap.tsx",
    "HealthBlockTimeline.tsx",
    "DonutDistributionCard.tsx",
  ] as const;

  const svgAllowed = new Set(["SparklinePrimitive.tsx", "DonutDistributionCard.tsx"]);
  const forbiddenJargon = [
    "dashboard",
    "驾驶舱",
    "数据大盘",
    "大盘",
    "实时监控",
    "实网",
    "离线",
    "话题雷达",
    "离线夹具",
    "heat_score",
    "topic_radar_items",
    "last_collected_at",
    "run_id",
    "赋能",
  ];

  for (const filename of componentFiles) {
    const raw = readPowertools(filename);
    const source = stripComments(raw);

    assert.equal(
      new RegExp("<" + "canvas[\\s>]").test(source),
      false,
      `${filename} must never render <canvas>`,
    );
    assert.equal(
      /linear-gradient|radial-gradient|<linearGradient|<radialGradient/i.test(source),
      false,
      `${filename} must never use CSS/SVG gradients`,
    );
    assert.equal(
      /disabled:opacity-|opacity-(?:50|60|70|80)\b/.test(source),
      false,
      `${filename} must never use opacity-based disabled styling`,
    );
    assert.equal(
      raw.includes(EM_DASH),
      false,
      `${filename} must not contain em dash U+2014`,
    );
    assert.equal(
      EMOJI_REGEX.test(raw),
      false,
      `${filename} must not contain emoji`,
    );
    for (const sym of FORBIDDEN_SYMBOLS) {
      assert.equal(
        raw.includes(sym),
        false,
        `${filename} must not contain forbidden symbol ${sym}`,
      );
    }
    for (const term of forbiddenJargon) {
      assert.equal(
        source.toLowerCase().includes(term.toLowerCase()),
        false,
        `${filename} must not contain jargon "${term}"`,
      );
    }
    if (!svgAllowed.has(filename)) {
      assert.equal(
        new RegExp("<" + "svg[\\s>]").test(source),
        false,
        `${filename} must not contain raw inline <svg>`,
      );
    }
  }

  const hero = readPowertools("HeroKpiCard.tsx");
  assert.match(hero, /num-hero/);
  assert.match(hero, /metric-unit-baseline/);
  assert.match(hero, /status-dot/);
  assert.match(hero, /tabular-nums/);
  assert.match(hero, /SparklinePrimitive/);
  assert.match(hero, /aria-expanded/);
  assert.match(hero, /Escape/);

  const sparkline = readPowertools("SparklinePrimitive.tsx");
  assert.match(sparkline, /role="img"/);
  assert.match(sparkline, /aria-label=\{ariaLabel\}/);
  assert.match(sparkline, /<svg/);

  const heatmap = readPowertools("DiscreteMatrixHeatmap.tsx");
  assert.match(heatmap, /useHoverIntentGroup/);
  assert.match(heatmap, /sr-only/);
  assert.match(heatmap, /role="region"/);
  assert.match(heatmap, /aria-label=\{ariaLabel\}/);
  assert.match(heatmap, /--heat-0/);
  assert.match(heatmap, /--heat-4/);
  assert.match(heatmap, /tabular-nums/);

  const timeline = readPowertools("HealthBlockTimeline.tsx");
  assert.match(timeline, /useHoverIntentGroup/);
  assert.match(timeline, /role="region"/);
  assert.match(timeline, /aria-label=\{ariaLabel\}/);
  assert.match(timeline, /num-stacked-cell/);
  assert.match(timeline, /status-dot/);
  assert.match(timeline, /暂无/);

  const donut = readPowertools("DonutDistributionCard.tsx");
  assert.match(donut, /role="img"/);
  assert.match(donut, /aria-label=\{ariaLabel\}/);
  assert.match(donut, /strokeDasharray/);
  assert.match(donut, /strokeDashoffset/);
  assert.match(donut, /ArrowUpRight/);
  assert.match(donut, /tabular-nums/);
  assert.match(donut, /--bg-subtle/);

  const barrel = readPowertools("index.ts");
  for (const name of [
    "HeroKpiCard",
    "SparklinePrimitive",
    "DiscreteMatrixHeatmap",
    "HealthBlockTimeline",
    "DonutDistributionCard",
  ]) {
    assert.match(barrel, new RegExp(`\\b${name}\\b`));
  }
});
