import type { SchedulerRunResponse } from "../api/topic-radar.ts";

export type TableSortDir = "asc" | "desc";

export type TableSortState = Readonly<{
  sortBy: string;
  sortDir?: TableSortDir;
}>;

export type AriaSortValue = "ascending" | "descending" | "none";

/**
 * 表头三态排序循环：none -> descending -> ascending -> none（恢复默认推荐排序）。
 */
export function nextTableSortState(
  current: TableSortState,
  columnKey: string,
): TableSortState {
  if (current.sortBy !== columnKey || !current.sortDir) {
    return { sortBy: columnKey, sortDir: "desc" };
  }
  if (current.sortDir === "desc") {
    return { sortBy: columnKey, sortDir: "asc" };
  }
  return { sortBy: "default", sortDir: undefined };
}

export function getColumnAriaSort(
  current: TableSortState,
  columnKey: string,
): AriaSortValue {
  if (current.sortBy !== columnKey || !current.sortDir) return "none";
  return current.sortDir === "asc" ? "ascending" : "descending";
}

export type WatchlistBatchFeedback = Readonly<{
  refreshed: number;
  remaining: number;
  banner: string;
  modalSummary: string;
  modalProgress: string;
}>;

export function formatWatchlistBatchFeedback(
  outcome: SchedulerRunResponse,
): WatchlistBatchFeedback {
  const refreshed =
    typeof outcome.refreshed_count === "number" &&
    Number.isFinite(outcome.refreshed_count)
      ? outcome.refreshed_count
      : outcome.succeeded;
  const remaining =
    typeof outcome.remaining_due_count === "number" &&
    Number.isFinite(outcome.remaining_due_count)
      ? outcome.remaining_due_count
      : 0;
  const modalSummary = `刷新完成：共处理 ${outcome.processed} 条，成功 ${outcome.succeeded} 条，失败 ${outcome.failed} 条`;
  const modalProgress = `本次已优先刷新 ${refreshed} 个超期核心词（剩余 ${remaining} 个待补采，可继续点击分批执行）`;
  const banner = `批量刷新完成：处理 ${outcome.processed} 条，成功 ${outcome.succeeded} 条，失败 ${outcome.failed} 条 · ${modalProgress}`;
  return {
    refreshed,
    remaining,
    banner,
    modalSummary,
    modalProgress,
  };
}
