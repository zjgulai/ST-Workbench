import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));

function readSource(...segments: string[]): string {
  return readFileSync(path.join(SRC_DIR, ...segments), "utf8");
}

test("/topic-radar page wraps Suspense, reads searchParams and syncs tab view into the URL", () => {
  const source = readSource("app", "(workbench)", "topic-radar", "page.tsx");
  assert.match(source, /<Suspense/);
  assert.match(source, /useSearchParams/);
  assert.match(source, /usePathname/);
  assert.match(source, /router\.replace\(/);
  assert.match(source, /buildTopicRadarViewSearch/);
  assert.match(source, /normalizeTopicRadarTab/);
  assert.match(source, /extractInitialFiltersFromSearch/);
  assert.equal(source.includes("window.location.search"), false);
  assert.match(source, /syncTabToUrl\("table"\)/);
});

test("/overview wires deep-link topic-radar views, encoded viral cluster prefill, scheduler and ExploreModal", () => {
  const source = readSource("app", "(workbench)", "overview", "page.tsx");
  assert.equal(
    /router\.push\(["']\/topic-radar["']\)/.test(source),
    false,
    "overview must not use bare /topic-radar navigation",
  );
  assert.match(source, /router\.push\("\/topic-radar\?view=analytics"\)/);
  assert.match(source, /router\.push\("\/topic-radar\?view=candidates"\)/);
  assert.match(
    source,
    /\/briefs\?viral_cluster=\$\{encodeURIComponent\(clusterId\)\}/,
  );
  assert.match(source, /runTopicRadarScheduler\(/);
  assert.match(source, /schedulerMutation\.isPending/);
  assert.match(source, /调度结果：处理/);
  assert.match(source, /ExploreModal/);
  assert.match(source, /onSubmitted=/);
  assert.match(source, /发起探索/);
  assert.match(source, /执行每日更新调度/);
  assert.match(source, /actions=\{/);
});

test("/watchlist empty state deep-links topic radar candidates view", () => {
  const source = readSource("app", "(workbench)", "watchlist", "page.tsx");
  assert.equal(/router\.push\(["']\/topic-radar["']\)/.test(source), false);
  assert.match(source, /router\.push\("\/topic-radar\?view=candidates"\)/);
});

test("/briefs header exposes Markdown and JSON export actions backed by real API client", () => {
  const source = readSource("components", "briefs", "briefs-workbench.tsx");
  const apiSource = readSource("lib", "api", "trend-workbench.ts");

  assert.match(source, /downloadBriefExport/);
  assert.match(source, /from "@\/lib\/api\/trend-workbench"/);
  assert.match(source, /exportFeedback/);
  assert.match(source, /exportError/);
  assert.match(source, /handleExportBrief\("md"\)/);
  assert.match(source, /handleExportBrief\("json"\)/);
  assert.match(
    source,
    /disabled=\{!selectedExistingId \|\| exportingFormat !== null\}/,
  );
  const headerIndex = source.indexOf("<PageHeader");
  const actionsIndex = source.indexOf("actions={", headerIndex);
  assert.ok(headerIndex >= 0, "PageHeader must exist");
  assert.ok(
    actionsIndex > headerIndex,
    "PageHeader must receive actions prop for brief export",
  );

  assert.match(apiSource, /export async function downloadBriefExport\(/);
  assert.match(apiSource, /\/api\/trend-workbench\/briefs\/\$\{encodeURIComponent\(id\)\}\/export/);
});
