import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  COMMAND_PALETTE_ITEMS,
  SHORTCUT_CHEAT_SHEET_GROUPS,
  filterCommandPaletteItems,
  isEditableTarget,
  moveActiveIndex,
} from "../lib/interaction/command-palette.ts";
import {
  formatWatchlistBatchFeedback,
  getColumnAriaSort,
  nextTableSortState,
  type TableSortState,
} from "../lib/interaction/table-sort.ts";
import { SORT_OPTIONS, formatHashtag } from "../lib/topic-radar.ts";
import { compactSeoHashtag } from "../lib/topic-radar-seo.ts";
import {
  buildTopicRadarExportPath,
  buildTopicRadarItemQuery,
  type SchedulerRunResponse,
} from "../lib/api/topic-radar.ts";
import { SHELL_NO_SIGNAL_TERMS } from "../lib/navigation.ts";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));

test("v4.1 CommandPalette catalog covers all 11 routes, 7 European market views, and 5 workbench actions with zero forbidden jargon", () => {
  const pages = COMMAND_PALETTE_ITEMS.filter((item) => item.group === "pages");
  const markets = COMMAND_PALETTE_ITEMS.filter(
    (item) => item.group === "markets",
  );
  const actions = COMMAND_PALETTE_ITEMS.filter(
    (item) => item.group === "actions",
  );

  assert.equal(pages.length, 11);
  assert.equal(markets.length, 7);
  assert.equal(actions.length, 5);
  assert.equal(COMMAND_PALETTE_ITEMS.length, 23);

  assert.deepEqual(
    pages.map((item) => item.href),
    [
      "/overview",
      "/topic-radar",
      "/topic-radar?view=candidates",
      "/topic-radar?view=analytics",
      "/profiles",
      "/watchlist",
      "/voc",
      "/virals",
      "/briefs",
      "/drafts",
      "/sources",
    ],
  );

  assert.deepEqual(
    markets.map((item) => item.href),
    [
      "/topic-radar?preset=UK",
      "/topic-radar?preset=FR",
      "/topic-radar?preset=DE",
      "/topic-radar?preset=IT",
      "/topic-radar?preset=ES",
      "/topic-radar?preset=PL",
      "/topic-radar?preset=Global",
    ],
  );

  const actionKeys = actions.map((item) => item.href ?? item.action);
  assert.deepEqual(actionKeys, [
    "/topic-radar?action=seo-import",
    "toggle-theme",
    "toggle-density",
    "refresh-page",
    "open-shortcuts",
  ]);

  assert.ok(SHORTCUT_CHEAT_SHEET_GROUPS.length >= 3);

  const extraForbidden = [
    "实网",
    "离线",
    "话题雷达",
    "heat_score",
    "data_origin",
    "live_hybrid",
    "offline_fixture",
    "/api/",
  ];
  for (const item of COMMAND_PALETTE_ITEMS) {
    const combined = `${item.label} ${item.description} ${item.groupLabel}`;
    for (const term of [...SHELL_NO_SIGNAL_TERMS, ...extraForbidden]) {
      assert.equal(
        combined.toLowerCase().includes(term.toLowerCase()),
        false,
        `Forbidden term "${term}" found in palette item "${item.id}": ${combined}`,
      );
    }
  }
});

test("v4.1 CommandPalette filtering, wraparound navigation, and editable target detection", () => {
  // Empty query returns full catalog
  assert.equal(
    filterCommandPaletteItems(COMMAND_PALETTE_ITEMS, "").length,
    COMMAND_PALETTE_ITEMS.length,
  );

  // Market fuzzy & direct queries prioritize exact match
  const deMatches = filterCommandPaletteItems(COMMAND_PALETTE_ITEMS, "DE");
  assert.ok(deMatches.length >= 1);
  assert.equal(deMatches[0]?.href, "/topic-radar?preset=DE");

  const marketViewMatches = filterCommandPaletteItems(
    COMMAND_PALETTE_ITEMS,
    "词库视图",
  );
  assert.deepEqual(
    marketViewMatches.map((item) => item.href),
    [
      "/topic-radar?preset=UK",
      "/topic-radar?preset=FR",
      "/topic-radar?preset=DE",
      "/topic-radar?preset=IT",
      "/topic-radar?preset=ES",
      "/topic-radar?preset=PL",
      "/topic-radar?preset=Global",
    ],
  );

  const seoMatches = filterCommandPaletteItems(COMMAND_PALETTE_ITEMS, "飞书 SEO");
  assert.ok(seoMatches.length >= 1);
  assert.equal(seoMatches[0]?.href, "/topic-radar?action=seo-import");

  const darkMatches = filterCommandPaletteItems(COMMAND_PALETTE_ITEMS, "深色");
  assert.equal(darkMatches[0]?.action, "toggle-theme");

  // Subsequence match
  const fuzzyMatches = filterCommandPaletteItems(
    COMMAND_PALETTE_ITEMS,
    "wl",
  );
  assert.ok(fuzzyMatches.some((item) => item.href === "/watchlist"));

  // Wraparound index navigation
  assert.equal(moveActiveIndex(0, 0, 1), -1);
  assert.equal(moveActiveIndex(0, 5, 1), 1);
  assert.equal(moveActiveIndex(4, 5, 1), 0);
  assert.equal(moveActiveIndex(0, 5, -1), 4);
  assert.equal(moveActiveIndex(-1, 5, 1), 0);
  assert.equal(moveActiveIndex(-1, 5, -1), 4);

  // Editable target detection
  assert.equal(isEditableTarget(null), false);
  assert.equal(
    isEditableTarget({ tagName: "INPUT" } as unknown as EventTarget),
    true,
  );
  assert.equal(
    isEditableTarget({ tagName: "TEXTAREA" } as unknown as EventTarget),
    true,
  );
  assert.equal(
    isEditableTarget({ tagName: "SELECT" } as unknown as EventTarget),
    true,
  );
  assert.equal(
    isEditableTarget({
      tagName: "DIV",
      isContentEditable: true,
    } as unknown as EventTarget),
    true,
  );
  assert.equal(
    isEditableTarget({
      tagName: "DIV",
      getAttribute: (name: string) =>
        name === "contenteditable" ? "true" : null,
    } as unknown as EventTarget),
    true,
  );
  assert.equal(
    isEditableTarget({ tagName: "BUTTON" } as unknown as EventTarget),
    false,
  );
});

test("v4.1 PascalCase formatHashtag & compactSeoHashtag preserve single-token casing, acronyms, diacritics, and German ß", () => {
  // Multi-word PascalCase
  assert.equal(formatHashtag("nursing bra"), "#NursingBra");
  assert.equal(formatHashtag("lactation massager"), "#LactationMassager");
  assert.equal(formatHashtag("mouche bébé"), "#MoucheBébé");
  assert.equal(formatHashtag("Soutien-gorge"), "#SoutienGorge");
  assert.equal(formatHashtag("HD baby monitor"), "#HDBabyMonitor");
  assert.equal(formatHashtag("ßtest mama"), "#ßtestMama");
  assert.equal(formatHashtag("groß mama"), "#GroßMama");

  // Single token preserves exact casing
  assert.equal(formatHashtag("#KarmieniePiersią"), "#KarmieniePiersią");
  assert.equal(formatHashtag("#MamanAllaitante"), "#MamanAllaitante");
  assert.equal(formatHashtag("  #StillenMama "), "#StillenMama");

  // Empty fallback
  assert.equal(formatHashtag(""), "#");
  assert.equal(formatHashtag("   ###  "), "#");
  assert.equal(formatHashtag(null), "#");

  // compactSeoHashtag matches backend multi-word PascalCase & returns "" when empty
  assert.equal(compactSeoHashtag("nursing bra"), "#NursingBra");
  assert.equal(compactSeoHashtag("lactation massager"), "#LactationMassager");
  assert.equal(compactSeoHashtag("mouche bébé"), "#MoucheBébé");
  assert.equal(compactSeoHashtag("Soutien-gorge"), "#SoutienGorge");
  assert.equal(compactSeoHashtag("#KarmieniePiersią"), "#KarmieniePiersią");
  assert.equal(compactSeoHashtag("#MamanAllaitante"), "#MamanAllaitante");
  assert.equal(compactSeoHashtag("ßtest mama"), "#ßtestMama");
  assert.equal(compactSeoHashtag("   "), "");
});

test("v4.1 SORT_OPTIONS defaults to authenticity+priority smart sort and API query serializes v4.1 filters", () => {
  assert.deepEqual(SORT_OPTIONS[0], {
    value: "default",
    label: "真实性与优先级推荐",
  });
  assert.ok(SORT_OPTIONS.some((opt) => opt.value === "priority_desc"));
  assert.ok(SORT_OPTIONS.some((opt) => opt.value === "primary_desc"));

  const params = buildTopicRadarItemQuery({
    sort_by: "primary_volume",
    sort_dir: "desc",
    exclude_rejected: true,
    include_rejected: false,
    limit: 50,
    offset: 0,
  });
  assert.equal(params.get("sort_by"), "primary_volume");
  assert.equal(params.get("sort_dir"), "desc");
  assert.equal(params.get("exclude_rejected"), "true");
  assert.equal(params.get("include_rejected"), "false");

  const exportPath = buildTopicRadarExportPath(
    {
      sort_by: "trend",
      sort_dir: "asc",
      exclude_rejected: true,
    },
    "xlsx",
  );
  assert.match(exportPath, /sort_by=trend/);
  assert.match(exportPath, /sort_dir=asc/);
  assert.match(exportPath, /exclude_rejected=true/);
});

test("v4.1 column sort transitions (none -> descending -> ascending -> none) and watchlist batch feedback formatting", () => {
  let state: TableSortState = { sortBy: "default", sortDir: undefined };
  assert.equal(getColumnAriaSort(state, "primary_volume"), "none");

  state = nextTableSortState(state, "primary_volume");
  assert.deepEqual(state, { sortBy: "primary_volume", sortDir: "desc" });
  assert.equal(getColumnAriaSort(state, "primary_volume"), "descending");
  assert.equal(getColumnAriaSort(state, "trend"), "none");

  state = nextTableSortState(state, "primary_volume");
  assert.deepEqual(state, { sortBy: "primary_volume", sortDir: "asc" });
  assert.equal(getColumnAriaSort(state, "primary_volume"), "ascending");

  state = nextTableSortState(state, "primary_volume");
  assert.deepEqual(state, { sortBy: "default", sortDir: undefined });
  assert.equal(getColumnAriaSort(state, "primary_volume"), "none");

  // Switching to another column starts cleanly at descending
  state = nextTableSortState({ sortBy: "primary_volume", sortDir: "asc" }, "priority");
  assert.deepEqual(state, { sortBy: "priority", sortDir: "desc" });

  // Watchlist batch feedback formatting
  const outcome: SchedulerRunResponse = {
    processed: 8,
    succeeded: 7,
    failed: 1,
    results: [],
    refreshed_count: 7,
    failed_count: 1,
    remaining_due_count: 14,
  };
  const formatted = formatWatchlistBatchFeedback(outcome);
  assert.equal(
    formatted.modalSummary,
    "刷新完成：共处理 8 条，成功 7 条，失败 1 条",
  );
  assert.equal(
    formatted.modalProgress,
    "本次已优先刷新 7 个超期核心词（剩余 14 个待补采，可继续点击分批执行）",
  );
  assert.equal(
    formatted.banner,
    "批量刷新完成：处理 8 条，成功 7 条，失败 1 条 · 本次已优先刷新 7 个超期核心词（剩余 14 个待补采，可继续点击分批执行）",
  );

  // Fallback when refreshed_count / remaining_due_count omitted
  const minimalOutcome: SchedulerRunResponse = {
    processed: 3,
    succeeded: 3,
    failed: 0,
    results: [],
  };
  const fallbackFormatted = formatWatchlistBatchFeedback(minimalOutcome);
  assert.equal(fallbackFormatted.refreshed, 3);
  assert.equal(fallbackFormatted.remaining, 0);
  assert.match(fallbackFormatted.banner, /本次已优先刷新 3 个超期核心词（剩余 0 个待补采/);
});

test("v4.1 static wiring contracts: CommandPalette, TopBar refresh linkage, sticky headers and aria-sort", () => {
  const topBar = readFileSync(
    path.join(SRC_DIR, "components", "shell", "top-bar.tsx"),
    "utf8",
  );
  assert.match(topBar, /data-testid="command-palette-trigger"/);
  assert.match(topBar, /data-testid="topbar-refresh-btn"/);
  assert.match(topBar, /data-last-refreshed/);
  assert.match(topBar, /⌘K/);

  const appShell = readFileSync(
    path.join(SRC_DIR, "components", "shell", "app-shell.tsx"),
    "utf8",
  );
  assert.match(appShell, /CommandPalette/);
  assert.match(appShell, /refetchQueries\(\{\s*type:\s*"active"\s*\}\)/);

  const mainTable = readFileSync(
    path.join(SRC_DIR, "components", "topic-radar", "topic-radar-main-table.tsx"),
    "utf8",
  );
  assert.match(mainTable, /max-h-\[74vh\]\s+overflow-auto/);
  assert.match(mainTable, /sticky top-0 z-10/);
  assert.match(mainTable, /aria-sort=\{ariaSort\}/);

  const watchlistPage = readFileSync(
    path.join(SRC_DIR, "app", "(workbench)", "watchlist", "page.tsx"),
    "utf8",
  );
  assert.match(watchlistPage, /max-h-\[72vh\]\s+overflow-auto/);
  assert.match(watchlistPage, /sticky top-0 z-10/);
  assert.match(watchlistPage, /aria-sort=\{ariaSort\}/);
  assert.match(watchlistPage, /max_items:\s*safeLimit/);
  assert.match(watchlistPage, /立即补采监测词/);
});
