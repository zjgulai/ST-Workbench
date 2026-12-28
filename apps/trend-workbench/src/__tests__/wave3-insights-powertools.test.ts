import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  BRIEF_DRAFT_STORAGE_KEY_PREFIX,
  clearBriefLocalDraft,
  createEmptyBriefFormState,
  getBriefDraftStorageKey,
  isBriefFormDifferent,
  loadBriefLocalDraft,
  mergeBriefPrefillAnchors,
  saveBriefLocalDraft,
  type BriefStorageLike,
} from "../lib/machines/briefDraftStorage.ts";
import {
  canTransitionDraftSignoff,
  createInitialDraftSignoffState,
  deriveDraftSignoffPrompt,
  isDraftSignoffReadyToLock,
  reduceDraftSignoffMachine,
  type DraftSignoffStateName,
} from "../lib/machines/draftSignoffMachine.ts";
import type {
  TopicRadarItem,
  TopicRadarProfile,
} from "../lib/api/topic-radar.ts";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));
const EM_DASH = String.fromCodePoint(0x2014);

function createMemoryStorage(): BriefStorageLike & {
  dump(): Record<string, string>;
} {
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
    dump() {
      return Object.fromEntries(data.entries());
    },
  };
}

function stripCodeComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function makeTopicItem(
  overrides: Partial<TopicRadarItem> = {},
): TopicRadarItem {
  return {
    id: "item-de-pump",
    workspace_id: "ws-1",
    profile_id: "profile-de-pump",
    platform: "tiktok",
    locale: "de-DE",
    country_code: "DE",
    category_line: "breast_pump",
    word_type: "core",
    keyword: "Milchpumpe",
    hashtag_display: "#Milchpumpe",
    normalized_key: "milchpumpe",
    seed_keyword: "Milchpumpe",
    source_type: "seed",
    status: "monitored",
    auto_update_enabled: true,
    top_n: 20,
    primary_volume: 12000,
    primary_unit: "posts",
    secondary_volume: 500000,
    secondary_unit: "views",
    heat_score: 88,
    heat_delta: 4.5,
    raw_metrics: {},
    last_task_run_id: null,
    last_raw_record_id: null,
    last_collected_at: null,
    next_scheduled_at: null,
    last_collection_status: null,
    collection_revision: 1,
    query_max_results: 20,
    meaning_zh: "吸奶器",
    applicable_categories: ["吸奶器"],
    marketing_channels: ["TikTok"],
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "2026-10-01T00:00:00Z",
    ...overrides,
  };
}

function makeProfile(
  overrides: Partial<TopicRadarProfile> = {},
): TopicRadarProfile {
  return {
    id: "profile-de-pump",
    workspace_id: "ws-1",
    project_id: null,
    name: "德国吸奶器档案",
    target_locale: "de-DE",
    country_code: "DE",
    category_line: "breast_pump",
    sub_category: "吸奶器",
    product_name: "静音电动吸奶器",
    audience: ["产后妈妈"],
    pain_points: ["夜间噪音"],
    scenarios: ["夜间哺乳"],
    selling_points: ["轻音电机"],
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "2026-10-01T00:00:00Z",
    ...overrides,
  };
}

test("draftSignoffMachine covers all 7 states, strict transition guards, prompts and locked terminal semantics", () => {
  const visitedStates = new Set<DraftSignoffStateName>();

  const initial = createInitialDraftSignoffState();
  assert.equal(initial.status, "editing");
  visitedStates.add(initial.status);

  // Sync an unlocked draft with 4 unchecked checklist items.
  const synced = reduceDraftSignoffMachine(initial, {
    type: "SYNC_DRAFT",
    draftId: "draft-1",
    isLocked: false,
    checklistTotal: 4,
    checkedCount: 0,
    uncheckedCount: 4,
    failedDisclosureCount: 0,
  });
  assert.equal(synced.status, "editing");
  assert.equal(
    deriveDraftSignoffPrompt(synced),
    "还需勾选 4 项核对清单方可定稿",
  );
  assert.equal(canTransitionDraftSignoff(synced, "START_LOCK"), false);
  assert.deepEqual(
    reduceDraftSignoffMachine(synced, { type: "START_LOCK" }),
    synced,
  );

  // Check 3 of 4 items -> stays in editing and updates prompt to 1 remaining.
  const threeChecked = reduceDraftSignoffMachine(synced, {
    type: "TOGGLE_CHECKLIST",
    checklistTotal: 4,
    checkedCount: 3,
    uncheckedCount: 1,
    failedDisclosureCount: 0,
  });
  assert.equal(threeChecked.status, "editing");
  assert.equal(
    deriveDraftSignoffPrompt(threeChecked),
    "还需勾选 1 项核对清单方可定稿",
  );
  assert.equal(canTransitionDraftSignoff(threeChecked, "START_LOCK"), false);

  // Check all 4 items with no unsaved text edits -> immediately ready_to_lock.
  const ready = reduceDraftSignoffMachine(threeChecked, {
    type: "TOGGLE_CHECKLIST",
    checklistTotal: 4,
    checkedCount: 4,
    uncheckedCount: 0,
    failedDisclosureCount: 0,
  });
  assert.equal(ready.status, "ready_to_lock");
  visitedStates.add(ready.status);
  assert.equal(isDraftSignoffReadyToLock(ready), true);
  assert.equal(canTransitionDraftSignoff(ready, "START_LOCK"), true);
  assert.equal(
    deriveDraftSignoffPrompt(ready),
    "4 项人工核对清单已全部确认，可立即定稿锁定",
  );

  // Unchecking 1 item reverts immediately to editing.
  const backToEditing = reduceDraftSignoffMachine(ready, {
    type: "TOGGLE_CHECKLIST",
    checklistTotal: 4,
    checkedCount: 3,
    uncheckedCount: 1,
    failedDisclosureCount: 0,
  });
  assert.equal(backToEditing.status, "editing");
  assert.equal(canTransitionDraftSignoff(backToEditing, "START_LOCK"), false);

  // Failed disclosure blocks lock even when all 4 checklist items are checked.
  const failedDisclosure = reduceDraftSignoffMachine(synced, {
    type: "TOGGLE_CHECKLIST",
    checklistTotal: 4,
    checkedCount: 4,
    uncheckedCount: 0,
    failedDisclosureCount: 2,
  });
  assert.equal(failedDisclosure.status, "editing");
  assert.equal(
    deriveDraftSignoffPrompt(failedDisclosure),
    "有 2 项合规披露检查未通过，暂不可定稿",
  );
  assert.equal(canTransitionDraftSignoff(failedDisclosure, "START_LOCK"), false);

  // Editing text from ready_to_lock -> dirty_unsaved; blocks START_LOCK until saved.
  const dirty = reduceDraftSignoffMachine(ready, { type: "EDIT_TEXT" });
  assert.equal(dirty.status, "dirty_unsaved");
  visitedStates.add(dirty.status);
  assert.equal(dirty.hasUnsavedTextEdits, true);
  assert.equal(canTransitionDraftSignoff(dirty, "START_LOCK"), false);
  assert.equal(
    deriveDraftSignoffPrompt(dirty),
    "脚本正文有未保存修改，请先保存修改后再定稿锁定",
  );

  // Save flow: START_SAVE blocks concurrent actions, SAVE_ERROR -> error_recoverable, DISMISS_ERROR -> dirty_unsaved.
  const saving = reduceDraftSignoffMachine(dirty, { type: "START_SAVE" });
  assert.equal(saving.isSaving, true);
  assert.equal(canTransitionDraftSignoff(saving, "EDIT_TEXT"), false);
  assert.equal(canTransitionDraftSignoff(saving, "START_LOCK"), false);
  assert.equal(canTransitionDraftSignoff(saving, "START_REGENERATE"), false);

  const saveFailed = reduceDraftSignoffMachine(saving, {
    type: "SAVE_ERROR",
    message: "网络波动",
  });
  assert.equal(saveFailed.status, "error_recoverable");
  visitedStates.add(saveFailed.status);
  assert.equal(saveFailed.lastFailedAction, "save");
  assert.equal(canTransitionDraftSignoff(saveFailed, "START_LOCK"), false);

  const dismissed = reduceDraftSignoffMachine(saveFailed, {
    type: "DISMISS_ERROR",
  });
  assert.equal(dismissed.status, "dirty_unsaved");

  // Save success clears unsaved text edits and immediately enters ready_to_lock.
  const savingAgain = reduceDraftSignoffMachine(dismissed, {
    type: "START_SAVE",
  });
  const savedReady = reduceDraftSignoffMachine(savingAgain, {
    type: "SAVE_SUCCESS",
  });
  assert.equal(savedReady.status, "ready_to_lock");
  assert.equal(savedReady.hasUnsavedTextEdits, false);

  // Regenerating blocks all concurrent actions, then resets to editing on success.
  const regenerating = reduceDraftSignoffMachine(savedReady, {
    type: "START_REGENERATE",
  });
  assert.equal(regenerating.status, "regenerating");
  visitedStates.add(regenerating.status);
  for (const blocked of [
    "EDIT_TEXT",
    "TOGGLE_CHECKLIST",
    "START_SAVE",
    "START_LOCK",
    "START_REGENERATE",
    "SYNC_DRAFT",
  ] as const) {
    assert.equal(canTransitionDraftSignoff(regenerating, blocked), false);
  }
  const regenDone = reduceDraftSignoffMachine(regenerating, {
    type: "REGENERATE_SUCCESS",
    checklistTotal: 4,
    checkedCount: 0,
    uncheckedCount: 4,
    failedDisclosureCount: 0,
  });
  assert.equal(regenDone.status, "editing");
  assert.equal(regenDone.uncheckedCount, 4);

  // Re-check all 4 -> locking -> LOCK_ERROR -> retry START_LOCK -> LOCK_SUCCESS -> locked.
  const readyAgain = reduceDraftSignoffMachine(regenDone, {
    type: "TOGGLE_CHECKLIST",
    checklistTotal: 4,
    checkedCount: 4,
    uncheckedCount: 0,
    failedDisclosureCount: 0,
  });
  const locking = reduceDraftSignoffMachine(readyAgain, { type: "START_LOCK" });
  assert.equal(locking.status, "locking");
  visitedStates.add(locking.status);
  for (const blocked of [
    "EDIT_TEXT",
    "TOGGLE_CHECKLIST",
    "START_SAVE",
    "START_LOCK",
    "START_REGENERATE",
    "SYNC_DRAFT",
  ] as const) {
    assert.equal(canTransitionDraftSignoff(locking, blocked), false);
  }

  const lockError = reduceDraftSignoffMachine(locking, {
    type: "LOCK_ERROR",
    message: "服务端超时",
  });
  assert.equal(lockError.status, "error_recoverable");
  assert.equal(canTransitionDraftSignoff(lockError, "START_LOCK"), true);

  const retryingLock = reduceDraftSignoffMachine(lockError, {
    type: "START_LOCK",
  });
  assert.equal(retryingLock.status, "locking");

  const locked = reduceDraftSignoffMachine(retryingLock, {
    type: "LOCK_SUCCESS",
  });
  assert.equal(locked.status, "locked");
  visitedStates.add(locked.status);
  assert.equal(locked.isLocked, true);
  assert.equal(
    deriveDraftSignoffPrompt(locked),
    "已定稿锁定，全部编辑控件已设为只读，仅可复制与导出。",
  );

  // Locked terminal state rejects ALL edit/checklist/save/lock/regenerate/dismiss events.
  for (const blocked of [
    "EDIT_TEXT",
    "TOGGLE_CHECKLIST",
    "START_SAVE",
    "SAVE_SUCCESS",
    "SAVE_ERROR",
    "START_LOCK",
    "LOCK_SUCCESS",
    "LOCK_ERROR",
    "START_REGENERATE",
    "REGENERATE_SUCCESS",
    "REGENERATE_ERROR",
    "DISMISS_ERROR",
  ] as const) {
    assert.equal(canTransitionDraftSignoff(locked, blocked), false);
  }
  assert.deepEqual(
    reduceDraftSignoffMachine(locked, { type: "EDIT_TEXT" }),
    locked,
  );
  assert.deepEqual(
    reduceDraftSignoffMachine(locked, { type: "START_REGENERATE" }),
    locked,
  );

  // Only SYNC_DRAFT switching to another draft leaves locked state.
  assert.equal(canTransitionDraftSignoff(locked, "SYNC_DRAFT"), true);
  const switched = reduceDraftSignoffMachine(locked, {
    type: "SYNC_DRAFT",
    draftId: "draft-2",
    isLocked: false,
    checklistTotal: 4,
    checkedCount: 2,
    uncheckedCount: 2,
    failedDisclosureCount: 0,
  });
  assert.equal(switched.status, "editing");
  assert.equal(switched.draftId, "draft-2");
  assert.equal(switched.isLocked, false);

  // Confirm all exact 7 states were exercised.
  assert.deepEqual(
    [...visitedStates].sort(),
    [
      "dirty_unsaved",
      "editing",
      "error_recoverable",
      "locked",
      "locking",
      "ready_to_lock",
      "regenerating",
    ],
  );
});

test("briefDraftStorage persists scoped drafts and merges cross-page anchors without overwriting typed copy", () => {
  assert.equal(BRIEF_DRAFT_STORAGE_KEY_PREFIX, "tw-brief-draft-v4:");
  assert.equal(getBriefDraftStorageKey("new"), "tw-brief-draft-v4:new");
  assert.equal(getBriefDraftStorageKey(null), "tw-brief-draft-v4:new");
  assert.equal(
    getBriefDraftStorageKey("brief-abc"),
    "tw-brief-draft-v4:brief:brief-abc",
  );
  assert.equal(
    getBriefDraftStorageKey("brief:brief-abc"),
    "tw-brief-draft-v4:brief:brief-abc",
  );

  const storage = createMemoryStorage();
  const empty = createEmptyBriefFormState();
  assert.equal(isBriefFormDifferent(empty, createEmptyBriefFormState()), false);

  // User types copy into a new brief.
  const typedForm = {
    ...empty,
    title: "德国产后夜间静音吸奶选题",
    trend_signal_summary: "德国宝妈高频反馈夜间吸奶电机声音吵醒宝宝",
    hook_three_seconds: "凌晨 2 点实拍客厅分贝仪特写开场",
    identity_division: "达人讲夜间实测体验，官方讲降噪结构参数",
    voc_record_ids: ["voc-existing-1"],
  };
  assert.equal(isBriefFormDifferent(typedForm, empty), true);

  saveBriefLocalDraft("new", typedForm, storage, 1_700_000_000);
  const loaded = loadBriefLocalDraft("new", storage);
  assert.ok(loaded);
  assert.equal(loaded.updatedAt, 1_700_000_000);
  assert.deepEqual(loaded.form, typedForm);

  // Existing brief scope is isolated from "new" scope.
  saveBriefLocalDraft(
    "brief-42",
    { ...empty, title: "已有选题单本地修改" },
    storage,
    1_700_000_001,
  );
  assert.equal(loadBriefLocalDraft("new", storage)?.form.title, typedForm.title);
  assert.equal(
    loadBriefLocalDraft("brief-42", storage)?.form.title,
    "已有选题单本地修改",
  );

  // Cross-page anchor merge 1: returning with ?voc_id=voc-new-2 preserves all typed copy and dedupe-appends voc_id.
  const mergedVoc = mergeBriefPrefillAnchors(
    typedForm,
    { itemId: null, vocId: "voc-new-2", viralCluster: null, briefId: null },
    undefined,
    [],
  );
  assert.equal(mergedVoc.title, typedForm.title);
  assert.equal(mergedVoc.trend_signal_summary, typedForm.trend_signal_summary);
  assert.equal(mergedVoc.hook_three_seconds, typedForm.hook_three_seconds);
  assert.equal(mergedVoc.identity_division, typedForm.identity_division);
  assert.deepEqual(mergedVoc.voc_record_ids, ["voc-existing-1", "voc-new-2"]);

  // Duplicate voc_id is deduplicated cleanly.
  const mergedVocDup = mergeBriefPrefillAnchors(
    mergedVoc,
    { itemId: null, vocId: "voc-existing-1", viralCluster: null, briefId: null },
    undefined,
    [],
  );
  assert.deepEqual(mergedVocDup.voc_record_ids, ["voc-existing-1", "voc-new-2"]);

  // Cross-page anchor merge 2: returning with ?viral_cluster=m03 sets uppercase viral_cluster_id and preserves copy.
  const mergedViral = mergeBriefPrefillAnchors(
    mergedVocDup,
    { itemId: null, vocId: null, viralCluster: "m03", briefId: null },
    undefined,
    [],
  );
  assert.equal(mergedViral.viral_cluster_id, "M03");
  assert.equal(mergedViral.title, typedForm.title);
  assert.equal(
    mergedViral.hook_three_seconds,
    typedForm.hook_three_seconds,
  );

  // Cross-page anchor merge 3: returning with ?item_id=item-de-pump sets primary_item_id, dedupe-appends hashtag_ids,
  // fills ONLY empty/default country/locale/profile/categories/channels, and NEVER overwrites typed title or copy.
  const item = makeTopicItem();
  const profiles = [makeProfile()];
  const mergedItem = mergeBriefPrefillAnchors(
    mergedViral,
    {
      itemId: item.id,
      vocId: null,
      viralCluster: null,
      briefId: null,
    },
    item,
    profiles,
  );
  assert.equal(mergedItem.primary_item_id, "item-de-pump");
  assert.deepEqual(mergedItem.hashtag_ids, ["item-de-pump"]);
  assert.equal(mergedItem.title, typedForm.title);
  assert.equal(mergedItem.trend_signal_summary, typedForm.trend_signal_summary);
  assert.equal(mergedItem.hook_three_seconds, typedForm.hook_three_seconds);
  assert.equal(mergedItem.identity_division, typedForm.identity_division);
  assert.equal(mergedItem.profile_id, "profile-de-pump");
  assert.equal(mergedItem.country_code, "DE");
  assert.equal(mergedItem.locale, "de-DE");
  assert.deepEqual(mergedItem.applicable_categories, ["吸奶器"]);
  assert.deepEqual(mergedItem.marketing_channels, ["TikTok"]);
  assert.deepEqual(mergedItem.voc_record_ids, ["voc-existing-1", "voc-new-2"]);
  assert.equal(mergedItem.viral_cluster_id, "M03");

  // When title IS empty, ?item_id fills a clean default title.
  const freshFromItem = mergeBriefPrefillAnchors(
    empty,
    { itemId: item.id, vocId: null, viralCluster: null, briefId: null },
    item,
    profiles,
  );
  assert.equal(freshFromItem.title, "#Milchpumpe 吸奶器 选题单");

  // Corrupted storage payload degrades safely to null.
  storage.setItem(getBriefDraftStorageKey("corrupt-1"), "{not valid json");
  assert.equal(loadBriefLocalDraft("corrupt-1", storage), null);

  // Clear removes only targeted scope.
  clearBriefLocalDraft("new", storage);
  assert.equal(loadBriefLocalDraft("new", storage), null);
  assert.ok(loadBriefLocalDraft("brief-42", storage));
});

test("Powertools v4.0 static craft, wiring and anti-jargon checks on briefs-workbench and drafts-workbench", () => {
  const briefsPath = path.join(
    SRC_DIR,
    "components",
    "briefs",
    "briefs-workbench.tsx",
  );
  const draftsPath = path.join(
    SRC_DIR,
    "components",
    "drafts",
    "drafts-workbench.tsx",
  );
  const briefsRaw = readFileSync(briefsPath, "utf8");
  const draftsRaw = readFileSync(draftsPath, "utf8");
  const briefsCode = stripCodeComments(briefsRaw);
  const draftsCode = stripCodeComments(draftsRaw);

  // Shared v4.0 redlines across both workbenches.
  for (const [name, raw, code] of [
    ["briefs-workbench.tsx", briefsRaw, briefsCode],
    ["drafts-workbench.tsx", draftsRaw, draftsCode],
  ] as const) {
    assert.equal(
      /#[0-9a-fA-F]{3,8}\b/.test(code),
      false,
      `${name} must not contain raw hex colors`,
    );
    assert.equal(
      /linear-gradient|radial-gradient/i.test(code),
      false,
      `${name} must not contain CSS gradients`,
    );
    assert.equal(
      /disabled:opacity-|opacity-(?:50|60|70|80)\b/.test(code),
      false,
      `${name} must not use opacity-based disabled styling`,
    );
    assert.equal(
      new RegExp("<" + "svg[\\s>]").test(code),
      false,
      `${name} must not contain raw inline <svg>`,
    );
    assert.equal(
      new RegExp("<" + "canvas[\\s>]").test(code),
      false,
      `${name} must not contain <canvas>`,
    );
    assert.equal(
      raw.includes(EM_DASH),
      false,
      `${name} must not contain em dash U+2014`,
    );
    assert.equal(
      /<h1[\s>]/.test(code),
      false,
      `${name} must not render inline <h1>`,
    );
    assert.equal(
      /\bHeroKpiCard\b/.test(code),
      false,
      `${name} must not import or render HeroKpiCard`,
    );
    assert.match(code, /status-dot/);
    assert.match(code, /disabled:bg-\[var\(--bg-disabled\)\]/);
    assert.match(code, /disabled:text-\[var\(--ink-disabled\)\]/);
    assert.match(code, /disabled:border-\[var\(--border-disabled\)\]/);
    assert.equal(
      code.includes("拍板"),
      false,
      `${name} must never use banned word 拍板`,
    );
  }

  // Briefs v4.2 specifics.
  assert.match(briefsCode, /data-testid=["']briefs-summary-strip["']/);
  assert.match(briefsCode, /选题单总数/);
  assert.match(briefsCode, /待确认与草稿队列/);
  assert.match(briefsCode, /当前选题素材齐备度/);
  assert.match(briefsCode, /lg:grid-cols-\[minmax\(0,36fr\)_minmax\(0,64fr\)\]/);
  assert.match(briefsCode, /搜索选题标题或市场/);
  assert.match(briefsCode, /本地草稿已自动保存/);
  assert.match(briefsCode, /恢复默认/);
  assert.match(briefsCode, /saveBriefLocalDraft/);
  assert.match(briefsCode, /loadBriefLocalDraft/);
  assert.match(briefsCode, /clearBriefLocalDraft/);
  assert.match(briefsCode, /mergeBriefPrefillAnchors/);

  // Drafts v4.2 specifics.
  assert.match(draftsCode, /data-testid=["']drafts-summary-strip["']/);
  assert.match(draftsCode, /data-testid=["']drafts-split-grid["']/);
  assert.match(draftsCode, /data-testid=["']drafts-hashtag-editor["']/);
  assert.match(draftsCode, /脚本草稿总量/);
  assert.match(draftsCode, /当前人工核对进度/);
  assert.match(draftsCode, /当地广告合规标识/);
  assert.match(draftsCode, /SpringSegmentedTabs/);
  assert.match(draftsCode, /双栏并排对照/);
  assert.match(draftsCode, /达人种草稿单栏/);
  assert.match(draftsCode, /品牌官方稿单栏/);
  assert.match(draftsCode, /复制含合规标识全文/);
  assert.match(draftsCode, /reduceDraftSignoffMachine/);
  assert.match(draftsCode, /canTransitionDraftSignoff/);
  assert.match(draftsCode, /deriveDraftSignoffPrompt/);
  assert.match(draftsCode, /readOnly=\{isLocked\}/);
});
