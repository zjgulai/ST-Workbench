import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function read(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

test("runs client preserves the run filter and offset pagination contract", () => {
  const source = read("./runs.ts");

  assert.match(source, /task_run_id/);
  assert.match(source, /params\.offset !== undefined/);
  assert.match(source, /params\.limit !== undefined/);
  assert.match(source, /fetchRunRecords\([\s\S]*limit: params\.limit \?\? 100,[\s\S]*offset: params\.offset \?\? 0/);
  assert.match(source, /signal\?: AbortSignal/);
});

test("assets page loads datasets with server offset pages and reports loaded versus total", () => {
  const source = read("../../app/assets/page.tsx");

  assert.match(source, /useInfiniteQuery/);
  assert.match(source, /fetchDatasets\(\{ limit: DATASETS_PAGE_SIZE, offset: pageParam \}\)/);
  assert.match(source, /已加载 \{items\.length\.toLocaleString\(\)\} 个，共 \{total\.toLocaleString\(\)\} 个/);
  assert.match(source, /isFetchNextPageError \? "重试加载更多" : "加载更多"/);
  assert.match(source, /if \(lastPage\.items\.length === 0\) return undefined/);
  assert.match(source, /数据范围与总数不一致/);
  assert.match(source, /后台刷新失败，当前显示的是上次成功加载的数据/);
  assert.match(source, /role="alert"/);
  assert.match(source, /error && items\.length === 0/);
});

test("run detail loads raw records by offset and exposes a load-more control", () => {
  const source = read("../../app/runs/[runId]/page.tsx");

  assert.match(source, /useInfiniteQuery/);
  assert.match(source, /fetchRunRecords\(runId, \{ limit: RECORDS_PAGE_SIZE, offset: pageParam \}, signal\)/);
  assert.match(source, /已加载 \{records\.length\.toLocaleString\(\)\} 条，共 \{recordsCount\.toLocaleString\(\)\} 条/);
  assert.match(source, /isFetchNextPageError \? "重试加载更多记录" : "加载更多记录"/);
  assert.match(source, /原始记录刷新失败，当前显示的是上次成功加载的数据/);
  assert.match(source, /onClick=\{\(\) => void refetchRecords\(\)\}/);
  assert.match(source, /role="alert"/);
  assert.match(source, /recordsError && !hasRecords/);
});

test("run rows use a native expansion button instead of a clickable table row", () => {
  const source = read("../../app/runs/page.tsx");

  assert.doesNotMatch(source, /<tr\s[^>]*onClick=/);
  assert.match(source, /<button[\s\S]*aria-expanded=\{expanded\}/);
  assert.match(source, /aria-controls=\{detailsId\}/);
});
