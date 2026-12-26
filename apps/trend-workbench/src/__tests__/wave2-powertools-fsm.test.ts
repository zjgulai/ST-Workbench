import assert from "node:assert/strict";
import test from "node:test";

import {
  SEO_IMPORT_DRAFT_STORAGE_KEY,
  canTransitionSeoImport,
  clearSeoImportDraft,
  createInitialSeoImportState,
  loadSeoImportDraft,
  normalizeSeoCollectMode,
  reduceSeoImportMachine,
  saveSeoImportDraft,
} from "../lib/machines/seoImportMachine.ts";
import {
  TRIAGE_UNDO_WINDOW_MS,
  createUndoEntry,
  dequeueTriageCommand,
  enqueueTriageCommand,
  getRemainingUndoSeconds,
  isUndoWindowActive,
  moveFocusedIndex,
  resolveTriageKeyAction,
  shouldIgnoreTriageKeyEvent,
  type TriageCommand,
} from "../lib/interaction/triage-queue.ts";
import {
  DRAWER_DEFAULT_WIDTH,
  DRAWER_HYSTERESIS_PX,
  DRAWER_MAX_WIDTH,
  DRAWER_MIN_WIDTH,
  DRAWER_SNAP_TARGETS,
  DRAWER_SNAP_TOLERANCE_PX,
  applyDrawerSnap,
  clampDrawerWidth,
  resolveDraggedDrawerWidth,
  shouldStartDrawerDrag,
} from "../lib/interaction/resizable-drawer.ts";
import {
  formatDonutCurrency,
  formatVolumeDelta,
  getDonutCenterFontSizeClass,
} from "../lib/powertools-format.ts";
import { extractInitialFiltersFromSearch } from "../lib/topic-radar.ts";

function createMemoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
  };
}

test("seoImportMachine enforces valid transitions, blocks illegal COMMIT while parsing, handles draft persistence and 429 fallback", () => {
  const initial = createInitialSeoImportState();
  assert.equal(initial.status, "idle_empty");
  assert.equal(initial.collectMode, "live_p0_only");
  assert.equal(normalizeSeoCollectMode("invalid"), "live_p0_only");
  assert.equal(normalizeSeoCollectMode("defer"), "defer");
  assert.equal(normalizeSeoCollectMode("live_now"), "live_now");

  // Editing text -> editing_draft -> parsing.
  const editing = reduceSeoImportMachine(initial, {
    type: "EDIT_TEXT",
    rawText: "portable breast pump\nFlaschensterilisator",
  });
  assert.equal(editing.status, "editing_draft");

  // Illegal transition: cannot START_COMMIT directly from editing_draft.
  assert.equal(canTransitionSeoImport(editing, "START_COMMIT"), false);
  const blockedCommit = reduceSeoImportMachine(editing, {
    type: "START_COMMIT",
  });
  assert.deepEqual(blockedCommit, editing);

  // Start parse -> parsing.
  const parsing = reduceSeoImportMachine(editing, { type: "START_PARSE" });
  assert.equal(parsing.status, "parsing");

  // Illegal transitions while parsing: START_COMMIT, EDIT_TEXT, CLEAR_DRAFT all blocked.
  assert.equal(canTransitionSeoImport(parsing, "START_COMMIT"), false);
  assert.equal(canTransitionSeoImport(parsing, "EDIT_TEXT"), false);
  assert.equal(canTransitionSeoImport(parsing, "CLEAR_DRAFT"), false);
  assert.deepEqual(
    reduceSeoImportMachine(parsing, { type: "START_COMMIT" }),
    parsing,
  );
  assert.deepEqual(
    reduceSeoImportMachine(parsing, { type: "EDIT_TEXT", rawText: "x" }),
    parsing,
  );

  // Parse success -> preview_ready -> committing -> HTTP 429 quota_fallback.
  const preview = reduceSeoImportMachine(parsing, { type: "PARSE_SUCCESS" });
  assert.equal(preview.status, "preview_ready");

  const committing = reduceSeoImportMachine(preview, { type: "START_COMMIT" });
  assert.equal(committing.status, "committing");
  assert.equal(canTransitionSeoImport(committing, "SET_COLLECT_MODE"), false);
  assert.equal(canTransitionSeoImport(committing, "RESET"), false);

  const fallback = reduceSeoImportMachine(committing, {
    type: "COMMIT_ERROR",
    status: 429,
    code: "daily_quota_reached",
    message: "今日额度已达上限",
  });
  assert.equal(fallback.status, "quota_fallback");
  assert.equal(fallback.errorStatus, 429);

  // One-click switch to defer fallback preserves rawText and returns to preview_ready.
  const deferred = reduceSeoImportMachine(fallback, {
    type: "SWITCH_TO_DEFER_FALLBACK",
  });
  assert.equal(deferred.status, "preview_ready");
  assert.equal(deferred.collectMode, "defer");
  assert.equal(deferred.rawText, editing.rawText);
  assert.equal(deferred.errorMessage, null);

  // Re-commit succeeds and clears rawText.
  const recommitting = reduceSeoImportMachine(deferred, {
    type: "START_COMMIT",
  });
  const succeeded = reduceSeoImportMachine(recommitting, {
    type: "COMMIT_SUCCESS",
  });
  assert.equal(succeeded.status, "succeeded");
  assert.equal(succeeded.rawText, "");

  // Recoverable parse error allows retry parse but NOT direct commit.
  const parseFail = reduceSeoImportMachine(parsing, {
    type: "PARSE_ERROR",
    status: 500,
    message: "网络波动",
  });
  assert.equal(parseFail.status, "error_recoverable");
  assert.equal(parseFail.lastFailedAction, "parse");
  assert.equal(canTransitionSeoImport(parseFail, "START_PARSE"), true);
  assert.equal(canTransitionSeoImport(parseFail, "START_COMMIT"), false);

  // Draft persistence round-trip and clear.
  const storage = createMemoryStorage();
  saveSeoImportDraft(
    { rawText: "baby monitor", collectMode: "live_now", updatedAt: 12345 },
    storage,
  );
  assert.ok(storage.getItem(SEO_IMPORT_DRAFT_STORAGE_KEY));
  const loaded = loadSeoImportDraft(storage);
  assert.deepEqual(loaded, {
    rawText: "baby monitor",
    collectMode: "live_now",
    updatedAt: 12345,
  });
  const restored = reduceSeoImportMachine(initial, {
    type: "RESTORE_DRAFT",
    draft: loaded!,
  });
  assert.equal(restored.status, "editing_draft");
  assert.equal(restored.restoredFromDraft, true);
  assert.equal(restored.collectMode, "live_now");

  clearSeoImportDraft(storage);
  assert.equal(loadSeoImportDraft(storage), null);
});

test("triage-queue buffers rapid commands FIFO, ignores form inputs and enforces 5s undo window", () => {
  assert.equal(TRIAGE_UNDO_WINDOW_MS, 5000);

  // Ignore keyboard shortcuts inside form elements and contentEditable.
  assert.equal(shouldIgnoreTriageKeyEvent({ tagName: "input" }), true);
  assert.equal(shouldIgnoreTriageKeyEvent({ tagName: "TEXTAREA" }), true);
  assert.equal(shouldIgnoreTriageKeyEvent({ tagName: "SELECT" }), true);
  assert.equal(shouldIgnoreTriageKeyEvent({ tagName: "option" }), true);
  assert.equal(
    shouldIgnoreTriageKeyEvent({ tagName: "DIV", isContentEditable: true }),
    true,
  );
  assert.equal(shouldIgnoreTriageKeyEvent({ tagName: "DIV" }), false);
  assert.equal(shouldIgnoreTriageKeyEvent({ tagName: "BUTTON" }), false);
  assert.equal(shouldIgnoreTriageKeyEvent(null), false);

  // Key intent mapping.
  assert.equal(resolveTriageKeyAction("j"), "next");
  assert.equal(resolveTriageKeyAction("ArrowDown"), "next");
  assert.equal(resolveTriageKeyAction("K"), "prev");
  assert.equal(resolveTriageKeyAction("ArrowUp"), "prev");
  assert.equal(resolveTriageKeyAction("Enter"), "open");
  assert.equal(resolveTriageKeyAction(" "), "open");
  assert.equal(resolveTriageKeyAction("1"), "retain_monitor");
  assert.equal(resolveTriageKeyAction("2"), "retain_only");
  assert.equal(resolveTriageKeyAction("3"), "exclude");
  assert.equal(resolveTriageKeyAction("z"), "undo");
  assert.equal(resolveTriageKeyAction("Z"), "undo");
  assert.equal(resolveTriageKeyAction("x"), null);

  // Focus index clamping.
  assert.equal(moveFocusedIndex(-1, 0, "next"), -1);
  assert.equal(moveFocusedIndex(-1, 3, "next"), 0);
  assert.equal(moveFocusedIndex(0, 3, "next"), 1);
  assert.equal(moveFocusedIndex(2, 3, "next"), 2);
  assert.equal(moveFocusedIndex(0, 3, "prev"), 0);
  assert.equal(moveFocusedIndex(-1, 3, "prev"), 2);

  // FIFO command buffer preserves rapid consecutive keys with zero drops.
  const c1: TriageCommand = { id: "1", itemId: "a", action: "retain_monitor", createdAt: 1 };
  const c2: TriageCommand = { id: "2", itemId: "b", action: "retain_only", createdAt: 2 };
  const c3: TriageCommand = { id: "3", itemId: "c", action: "exclude", createdAt: 3 };
  let q: TriageCommand[] = [];
  q = enqueueTriageCommand(q, c1);
  q = enqueueTriageCommand(q, c2);
  q = enqueueTriageCommand(q, c3);
  assert.equal(q.length, 3);

  const d1 = dequeueTriageCommand(q);
  assert.deepEqual(d1.next, c1);
  const d2 = dequeueTriageCommand(d1.rest);
  assert.deepEqual(d2.next, c2);
  const d3 = dequeueTriageCommand(d2.rest);
  assert.deepEqual(d3.next, c3);
  assert.deepEqual(dequeueTriageCommand(d3.rest), { next: null, rest: [] });

  // 5-second undo window and snapshot fidelity.
  const snapshot = {
    itemId: "item-9",
    keyword: "#stillen",
    status: "candidate",
    usage_priority: "P1重点推荐",
    auto_update_enabled: false,
    owner_name: "林岚",
  };
  const entry = createUndoEntry(snapshot, "exclude", 10_000);
  assert.deepEqual(entry.snapshot, snapshot);
  assert.equal(isUndoWindowActive(entry, 10_000), true);
  assert.equal(isUndoWindowActive(entry, 14_999), true);
  assert.equal(getRemainingUndoSeconds(entry, 10_000), 5);
  assert.equal(getRemainingUndoSeconds(entry, 14_200), 1);
  assert.equal(isUndoWindowActive(entry, 15_000), false);
  assert.equal(getRemainingUndoSeconds(entry, 15_000), 0);
  assert.equal(isUndoWindowActive(null, 10_000), false);
});

test("resizable-drawer math enforces 4px hysteresis, +-10px snap at 440/580 and 380..680 / 92vw clamp", () => {
  assert.equal(DRAWER_DEFAULT_WIDTH, 460);
  assert.equal(DRAWER_MIN_WIDTH, 380);
  assert.equal(DRAWER_MAX_WIDTH, 680);
  assert.equal(DRAWER_HYSTERESIS_PX, 4);
  assert.deepEqual(DRAWER_SNAP_TARGETS, [440, 580]);
  assert.equal(DRAWER_SNAP_TOLERANCE_PX, 10);

  // Hysteresis threshold.
  assert.equal(shouldStartDrawerDrag(0), false);
  assert.equal(shouldStartDrawerDrag(3.9), false);
  assert.equal(shouldStartDrawerDrag(-3.9), false);
  assert.equal(shouldStartDrawerDrag(4), true);
  assert.equal(shouldStartDrawerDrag(-4), true);

  // Magnetic snap at 440 +-10 and 580 +-10.
  assert.equal(applyDrawerSnap(430), 440);
  assert.equal(applyDrawerSnap(449), 440);
  assert.equal(applyDrawerSnap(429), 429);
  assert.equal(applyDrawerSnap(570), 580);
  assert.equal(applyDrawerSnap(590), 580);
  assert.equal(applyDrawerSnap(591), 591);

  // Clamp 380..680 and 92vw viewport cap.
  assert.equal(clampDrawerWidth(300, 1440), 380);
  assert.equal(clampDrawerWidth(900, 1440), 680);
  assert.equal(clampDrawerWidth(650, 600), Math.floor(600 * 0.92));
  assert.equal(clampDrawerWidth(Number.NaN, 1440), DRAWER_DEFAULT_WIDTH);

  // Drag direction: pulling left (smaller clientX) widens right-hand drawer.
  assert.equal(resolveDraggedDrawerWidth(460, 1000, 990, 1440), 470);
  assert.equal(resolveDraggedDrawerWidth(460, 1000, 882, 1440), 580); // 578 snaps to 580
  assert.equal(resolveDraggedDrawerWidth(460, 1000, 1022, 1440), 440); // 438 snaps to 440
  assert.equal(resolveDraggedDrawerWidth(460, 1000, 400, 1440), 680);
});

test("powertools-format handles donut currency precision, adaptive font size and volume delta formatting", () => {
  assert.equal(formatDonutCurrency(0), "$0.00");
  assert.equal(formatDonutCurrency(65.184), "$65.18");
  assert.equal(formatDonutCurrency(1), "$1.00");
  assert.equal(formatDonutCurrency(0.0081), "$0.0081");
  assert.equal(formatDonutCurrency(0.5), "$0.50");
  assert.equal(formatDonutCurrency(0.00001), "<$0.0001");
  assert.equal(formatDonutCurrency(-12.345), "-$12.35");

  assert.equal(getDonutCenterFontSizeClass("$0.00"), "text-[22px] leading-[26px]");
  assert.equal(getDonutCenterFontSizeClass("$123.4567"), "text-[18px] leading-[22px]");
  assert.equal(getDonutCenterFontSizeClass("$12,345.67"), "text-[15px] leading-[20px]");

  assert.equal(formatVolumeDelta(69935), "+69.9K");
  assert.equal(formatVolumeDelta(-1200), "-1.2K");
  assert.equal(formatVolumeDelta(2_000_000), "+2M");
  assert.equal(formatVolumeDelta(0), "0");
  assert.equal(formatVolumeDelta(42), "+42");
  assert.equal(formatVolumeDelta(Number.NaN), "");
});

test("Gate 0.1 extractInitialFiltersFromSearch parses product_line, sub_category, applicable_category, country/country_code, data_origin, preset and view", () => {
  const parsed = extractInitialFiltersFromSearch(
    "?view=table&preset=trending&product_line=%E5%90%B8%E5%A5%B6%E5%99%A8(P0)&applicable_category=%E4%B9%B3%E6%88%BF%E6%8C%89%E6%91%A9%E4%BB%AA&country_code=DE&data_origin=live",
  );
  assert.equal(parsed.tab, "table");
  assert.equal(parsed.preset, "trending");
  assert.equal(parsed.filters.product_line, "吸奶器(P0)");
  assert.equal(parsed.filters.country_code, "DE");
  assert.equal(parsed.filters.data_origin, "live");
  assert.equal(parsed.filters.applicable_category, "乳房按摩仪");

  const withSubCategoryAlias = extractInitialFiltersFromSearch(
    "?view=candidates&country=FR&sub_category=%E5%90%B8%E5%A5%B6%E5%99%A8&data_origin=offline_fixture",
  );
  assert.equal(withSubCategoryAlias.tab, "candidates");
  assert.equal(withSubCategoryAlias.filters.country_code, "FR");
  assert.equal(withSubCategoryAlias.filters.applicable_category, "吸奶器");
  assert.equal(withSubCategoryAlias.filters.data_origin, "offline_fixture");
});
