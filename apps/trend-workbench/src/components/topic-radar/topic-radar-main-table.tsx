"use client";

import { useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { TopicRadarItem } from "@/lib/api/topic-radar";
import {
  HASHTAG_COLUMNS,
  USAGE_PRIORITIES,
  countryDisplay,
  formatAudienceList,
  formatCategoryList,
  formatChannelList,
  formatDataUpdatedAt,
  formatHashtag,
  formatMeaning,
  formatOwner,
  resolveCountry,
  resolveHeatTrend,
  resolveRelevance,
  resolveStatCaliber,
  resolveTagType,
  resolveThreeStateVolumeDisplay,
  resolveUsagePriority,
  toPlatformShortCode,
  trendBadgeVariant,
  type HashtagColumnKey,
} from "@/lib/topic-radar";
import {
  getColumnAriaSort,
  type TableSortDir,
} from "@/lib/interaction/table-sort";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import { cn } from "@/lib/utils";
import { VolumeDeltaPulse } from "@/components/powertools";
import { Button } from "@/components/ui/button";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Icon,
  RefreshCw,
} from "@/components/ui/icon";
import type { TableViewMode } from "./topic-radar-filters";

export type VolumeDeltaEntry = Readonly<{
  delta: number;
  pulseKey: number;
}>;

export type TopicRadarMainTableProps = Readonly<{
  items: readonly TopicRadarItem[];
  viewMode: TableViewMode;
  total: number;
  offset: number;
  limit: number;
  currentPage: number;
  totalPages: number;
  sortBy?: string;
  sortDir?: TableSortDir;
  isFetching?: boolean;
  onToggleSort?: (sortKey: string) => void;
  volumeDeltas: Readonly<Record<string, VolumeDeltaEntry | undefined>>;
  refreshingItemId: string | null;
  savingPriorityItemId: string | null;
  onOpenDrawer: (item: TopicRadarItem) => void;
  onRefreshItem: (item: TopicRadarItem) => void;
  onChangePriority: (item: TopicRadarItem, nextPriority: string) => void;
  onCreateBrief: (item: TopicRadarItem) => void;
  onPrevPage: () => void;
  onNextPage: () => void;
}>;

const COMPACT_COLUMNS: readonly Readonly<{
  key: string;
  label: string;
  align: "left" | "right";
  sortKey?: string;
}>[] = [
  { key: "hashtag", label: "Hashtag", align: "left" },
  { key: "status", label: "状态", align: "left" },
  { key: "country_platform", label: "市场 · 平台", align: "left" },
  {
    key: "primary_volume",
    label: "原生量级",
    align: "right",
    sortKey: "primary_volume",
  },
  { key: "heat_trend", label: "趋势", align: "left", sortKey: "trend" },
  {
    key: "usage_priority",
    label: "使用优先级",
    align: "left",
    sortKey: "priority",
  },
  { key: "marketing_channels", label: "适用渠道", align: "left" },
  { key: "actions", label: "操作", align: "right" },
];

const FULL_SORT_KEY_MAP: Readonly<Partial<Record<HashtagColumnKey, string>>> = {
  primary_volume: "primary_volume",
  heat_trend: "trend",
  usage_priority: "priority",
  data_updated_at: "updated_at",
};

function statusMeta(item: TopicRadarItem): { label: string; dotVar: string } {
  if (item.status === "monitored") {
    return item.auto_update_enabled
      ? { label: "重点监测", dotVar: "var(--dot-healthy)" }
      : { label: "已保留", dotVar: "var(--dot-info)" };
  }
  if (item.status === "archived") {
    return { label: "已归档", dotVar: "var(--dot-neutral)" };
  }
  return { label: "待筛选", dotVar: "var(--dot-warning)" };
}

function priorityDotVar(priority: string): string {
  if (priority === "P0必须使用") return "var(--dot-healthy)";
  if (priority === "P1重点推荐") return "var(--dot-info)";
  if (priority === "不建议使用") return "var(--dot-warning)";
  return "var(--dot-neutral)";
}

function trendTextClass(trend: string): string {
  const variant = trendBadgeVariant(trend);
  if (variant === "success") return "text-[var(--success-fg)]";
  if (variant === "info") return "text-[var(--info-fg)]";
  if (variant === "warning") return "text-[var(--warning-fg)]";
  return "text-[var(--text-secondary)]";
}

function InlinePrioritySelect({
  item,
  busy,
  onChange,
}: {
  item: TopicRadarItem;
  busy: boolean;
  onChange: (item: TopicRadarItem, nextPriority: string) => void;
}): ReactNode {
  const [editing, setEditing] = useState(false);
  const current = resolveUsagePriority(item);
  const hashtag = sanitizeDisplayText(
    formatHashtag(item.hashtag_display ?? item.keyword),
  );

  if (editing) {
    return (
      <select
        autoFocus
        aria-label={`修改 ${hashtag} 使用优先级`}
        value={current}
        disabled={busy}
        onClick={(event) => event.stopPropagation()}
        onBlur={() => setEditing(false)}
        onChange={(event) => {
          const next = event.target.value;
          setEditing(false);
          if (next !== current) {
            onChange(item, next);
          }
        }}
        className="h-[30px] rounded-[8px] border border-[var(--brand-primary)] bg-[var(--bg-elevated)] px-2 text-[12px] leading-[16px] font-medium text-[var(--text-primary)] focus:outline-none"
      >
        {USAGE_PRIORITIES.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }

  return (
    <button
      type="button"
      disabled={busy}
      aria-label={`${hashtag} 优先级 ${current}，点击修改`}
      onClick={(event) => {
        event.stopPropagation();
        setEditing(true);
      }}
      className="inline-flex items-center gap-1.5 rounded-[8px] px-2 py-1 text-[12px] leading-[18px] font-medium whitespace-nowrap text-[var(--text-primary)] transition-colors duration-[120ms] hover:bg-[var(--bg-subtle)]"
    >
      <span
        aria-hidden="true"
        className="status-dot"
        style={{ backgroundColor: priorityDotVar(current) }}
      />
      <span>{current}</span>
    </button>
  );
}

function renderFullCell(
  item: TopicRadarItem,
  key: HashtagColumnKey,
  deltaEntry: VolumeDeltaEntry | undefined,
  savingPriority: boolean,
  onChangePriority: (item: TopicRadarItem, nextPriority: string) => void,
): ReactNode {
  switch (key) {
    case "hashtag": {
      const volDisplay = resolveThreeStateVolumeDisplay(item);
      return (
        <div className="flex items-center gap-2">
          <span className="font-mono text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
            {sanitizeDisplayText(
              formatHashtag(item.hashtag_display ?? item.keyword),
            )}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] leading-[16px] font-medium text-[var(--text-secondary)]">
            <span
              aria-hidden="true"
              className="status-dot"
              style={{ backgroundColor: volDisplay.dotVar }}
            />
            {volDisplay.badgeLabel}
          </span>
        </div>
      );
    }
    case "meaning_zh":
      return (
        <span className="text-[var(--text-secondary)]">
          {sanitizeDisplayText(formatMeaning(item.meaning_zh))}
        </span>
      );
    case "primary_volume": {
      const volDisplay = resolveThreeStateVolumeDisplay(item);
      return (
        <div className="num-stacked-cell">
          <span className="inline-flex items-center gap-1.5 text-[13px] leading-[17px] font-semibold text-[var(--text-primary)]">
            <span>{volDisplay.primaryText}</span>
            <VolumeDeltaPulse
              itemId={item.id}
              delta={deltaEntry?.delta ?? null}
              pulseKey={deltaEntry?.pulseKey}
            />
          </span>
          <span className="text-[11px] leading-[15px] text-[var(--text-muted)]">
            {volDisplay.secondaryText}
          </span>
        </div>
      );
    }
    case "heat_trend": {
      const trend = resolveHeatTrend(item);
      return (
        <span className={cn("font-medium", trendTextClass(trend))}>
          {sanitizeDisplayText(trend)}
        </span>
      );
    }
    case "country_code":
      return (
        <span className="font-medium text-[var(--text-primary)]">
          {countryDisplay(resolveCountry(item))}
        </span>
      );
    case "platform":
      return (
        <span className="text-[var(--text-secondary)]">
          {toPlatformShortCode(item.platform)}
        </span>
      );
    case "stat_caliber":
      return (
        <span className="text-[var(--text-secondary)]">
          {resolveStatCaliber(item)}
        </span>
      );
    case "tag_type":
      return (
        <span className="text-[var(--text-secondary)]">
          {sanitizeDisplayText(resolveTagType(item))}
        </span>
      );
    case "applicable_categories":
      return (
        <span className="text-[var(--text-secondary)]">
          {sanitizeDisplayText(formatCategoryList(item.applicable_categories))}
        </span>
      );
    case "target_audiences":
      return (
        <span className="text-[var(--text-secondary)]">
          {sanitizeDisplayText(formatAudienceList(item.target_audiences))}
        </span>
      );
    case "relevance_level":
      return (
        <span className="text-[var(--text-secondary)]">
          {resolveRelevance(item)}
        </span>
      );
    case "usage_priority":
      return (
        <InlinePrioritySelect
          item={item}
          busy={savingPriority}
          onChange={onChangePriority}
        />
      );
    case "marketing_channels":
      return (
        <span className="text-[var(--text-secondary)]">
          {sanitizeDisplayText(formatChannelList(item.marketing_channels))}
        </span>
      );
    case "data_updated_at":
      return (
        <span className="tabular-nums text-[var(--text-secondary)]">
          {formatDataUpdatedAt(item)}
        </span>
      );
    case "owner_name":
      return (
        <span className="text-[var(--text-secondary)]">
          {sanitizeDisplayText(formatOwner(item.owner_name))}
        </span>
      );
    default:
      return <span className="text-[var(--text-muted)]">未测</span>;
  }
}

export function TopicRadarMainTable({
  items,
  viewMode,
  total,
  offset,
  limit,
  currentPage,
  totalPages,
  sortBy = "default",
  sortDir,
  isFetching = false,
  onToggleSort,
  volumeDeltas,
  refreshingItemId,
  savingPriorityItemId,
  onOpenDrawer,
  onRefreshItem,
  onChangePriority,
  onCreateBrief,
  onPrevPage,
  onNextPage,
}: TopicRadarMainTableProps) {
  const sortState = { sortBy, sortDir };
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  return (
    <div className="flex flex-col gap-2.5">
      {viewMode === "full" ? (
        <div className="flex h-[32px] items-center justify-between gap-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[12px] leading-[18px] text-[var(--text-muted)]">
          <span>共 15 列 · 左右滑动查看完整底表</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="向左滚动表格"
              onClick={() =>
                scrollContainerRef.current?.scrollBy({
                  left: -360,
                  behavior: "smooth",
                })
              }
              className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <Icon icon={ChevronLeft} size={13} />
            </button>
            <button
              type="button"
              aria-label="向右滚动表格"
              onClick={() =>
                scrollContainerRef.current?.scrollBy({
                  left: 360,
                  behavior: "smooth",
                })
              }
              className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <Icon icon={ChevronRight} size={13} />
            </button>
          </div>
        </div>
      ) : null}

      <div
        ref={scrollContainerRef}
        className="powertools-card max-h-[74vh] overflow-auto"
      >
        {viewMode === "compact" ? (
          <table className="w-full min-w-[980px] border-collapse text-left text-[13px] leading-[20px]">
            <caption className="sr-only">Hashtag 词库精简 8 列视图</caption>
            <thead className="sticky top-0 z-10 bg-[var(--bg-card)]">
              <tr className="border-b border-[var(--border-hairline)] text-[12px] leading-[18px] font-medium text-[var(--text-muted)]">
                {COMPACT_COLUMNS.map((column) => {
                  const ariaSort = column.sortKey
                    ? getColumnAriaSort(sortState, column.sortKey)
                    : undefined;
                  const isSortFetching = Boolean(
                    isFetching && ariaSort && ariaSort !== "none",
                  );
                  return (
                    <th
                      key={column.key}
                      scope="col"
                      aria-sort={ariaSort}
                      data-sort-fetching={isSortFetching ? "true" : undefined}
                      className={cn(
                        "sticky top-0 z-10 whitespace-nowrap bg-[var(--bg-card)] px-3.5 py-2 font-medium",
                        column.align === "right" ? "text-right" : "text-left",
                      )}
                    >
                      {column.sortKey && onToggleSort ? (
                        <button
                          type="button"
                          onClick={() => onToggleSort(column.sortKey!)}
                          aria-label={`按${column.label}排序`}
                          className={cn(
                            "inline-flex items-center gap-1 font-medium text-inherit transition-colors duration-[120ms] hover:text-[var(--text-primary)]",
                            column.align === "right"
                              ? "ml-auto justify-end"
                              : "justify-start",
                          )}
                        >
                          <span>{column.label}</span>
                          <Icon
                            icon={
                              ariaSort === "ascending"
                                ? ArrowUp
                                : ariaSort === "descending"
                                  ? ArrowDown
                                  : ArrowUpDown
                            }
                            size={12}
                            className={
                              ariaSort === "none"
                                ? "text-[var(--text-muted)]"
                                : "text-[var(--brand-primary)]"
                            }
                          />
                          {isSortFetching ? (
                            <Icon
                              icon={RefreshCw}
                              size={11}
                              className="animate-spin text-[var(--brand-primary)]"
                            />
                          ) : null}
                        </button>
                      ) : (
                        column.label
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {items.map((item) => {
                const status = statusMeta(item);
                const volDisplay = resolveThreeStateVolumeDisplay(item);
                const deltaEntry = volumeDeltas[item.id];
                const isFacebook = item.platform === "facebook";
                const isRefreshing = refreshingItemId === item.id;
                const hashtag = sanitizeDisplayText(
                  formatHashtag(item.hashtag_display ?? item.keyword),
                );
                const meaning = sanitizeDisplayText(
                  formatMeaning(item.meaning_zh),
                );
                const trend = sanitizeDisplayText(resolveHeatTrend(item));

                return (
                  <tr
                    key={item.id}
                    data-testid={`topic-row-${item.id}`}
                    tabIndex={0}
                    onClick={() => onOpenDrawer(item)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onOpenDrawer(item);
                      }
                    }}
                    className="h-[46px] cursor-pointer align-middle transition-colors duration-[120ms] hover:bg-[var(--bg-subtle)]"
                  >
                    <td className="px-3.5 py-1.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[13px] leading-[18px] font-semibold whitespace-nowrap text-[var(--text-primary)]">
                            {hashtag}
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] leading-[16px] font-medium text-[var(--text-secondary)]">
                            <span
                              aria-hidden="true"
                              className="status-dot"
                              style={{ backgroundColor: volDisplay.dotVar }}
                            />
                            {volDisplay.badgeLabel}
                          </span>
                        </div>
                        <p className="max-w-[220px] truncate text-[11px] leading-[15px] text-[var(--text-muted)]">
                          {meaning}
                        </p>
                      </div>
                    </td>

                    <td className="px-3.5 py-1.5 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
                        <span
                          aria-hidden="true"
                          className="status-dot"
                          style={{ backgroundColor: status.dotVar }}
                        />
                        <span>{status.label}</span>
                      </span>
                    </td>

                    <td className="px-3.5 py-1.5 whitespace-nowrap text-[12px] leading-[18px] text-[var(--text-secondary)]">
                      {countryDisplay(resolveCountry(item))} ·{" "}
                      {toPlatformShortCode(item.platform)}
                    </td>

                    <td className="px-3.5 py-1.5 text-right whitespace-nowrap">
                      <div className="num-stacked-cell">
                        <span className="inline-flex items-center justify-end gap-1.5 text-[13px] leading-[17px] font-semibold text-[var(--text-primary)]">
                          <span>{volDisplay.primaryText}</span>
                          <VolumeDeltaPulse
                            itemId={item.id}
                            delta={deltaEntry?.delta ?? null}
                            pulseKey={deltaEntry?.pulseKey}
                          />
                        </span>
                        <span className="text-[11px] leading-[15px] text-[var(--text-muted)]">
                          {volDisplay.secondaryText}
                        </span>
                      </div>
                    </td>

                    <td className="px-3.5 py-1.5 whitespace-nowrap text-[12px] font-medium">
                      <span className={trendTextClass(trend)}>{trend}</span>
                    </td>

                    <td className="px-3.5 py-1.5 whitespace-nowrap">
                      <InlinePrioritySelect
                        item={item}
                        busy={savingPriorityItemId === item.id}
                        onChange={onChangePriority}
                      />
                    </td>

                    <td className="max-w-[160px] truncate px-3.5 py-1.5 text-[12px] text-[var(--text-secondary)]">
                      {sanitizeDisplayText(
                        formatChannelList(item.marketing_channels),
                      )}
                    </td>

                    <td
                      className="px-3.5 py-1.5 text-right whitespace-nowrap"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <div className="inline-flex items-center justify-end gap-1">
                        <Button
                          type="button"
                          variant="tertiary"
                          size="sm"
                          disabled={isRefreshing || isFacebook}
                          aria-label={`刷新 ${hashtag}`}
                          title={
                            isFacebook
                              ? "Facebook 仅支持手工维护"
                              : "重新采集该词条并显示体量变化"
                          }
                          onClick={() => onRefreshItem(item)}
                        >
                          <Icon
                            icon={RefreshCw}
                            size={13}
                            className={isRefreshing ? "animate-spin" : undefined}
                          />
                          刷新
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => onCreateBrief(item)}
                        >
                          写选题
                        </Button>
                        <Button
                          type="button"
                          variant="tertiary"
                          size="sm"
                          onClick={() => onOpenDrawer(item)}
                        >
                          详情
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="w-full min-w-[1760px] border-collapse text-left text-[12px] leading-[18px]">
            <caption className="sr-only">
              《欧洲社媒 Hashtag 地图》完整 15 列视图
            </caption>
            <thead className="sticky top-0 z-10 bg-[var(--bg-card)]">
              <tr className="border-b border-[var(--border-hairline)] text-[12px] leading-[18px] font-medium text-[var(--text-muted)]">
                {HASHTAG_COLUMNS.map((column) => {
                  const sortKey = FULL_SORT_KEY_MAP[column.key];
                  const ariaSort = sortKey
                    ? getColumnAriaSort(sortState, sortKey)
                    : undefined;
                  const isSortFetching = Boolean(
                    isFetching && ariaSort && ariaSort !== "none",
                  );
                  const isRight = column.key === "primary_volume";
                  const isStickyFirst = column.key === "hashtag";
                  return (
                    <th
                      key={column.key}
                      scope="col"
                      aria-sort={ariaSort}
                      data-sort-fetching={isSortFetching ? "true" : undefined}
                      className={cn(
                        "sticky top-0 whitespace-nowrap bg-[var(--bg-card)] px-3.5 py-2 font-medium",
                        isStickyFirst
                          ? "left-0 z-30 border-r border-[var(--border-hairline)]"
                          : "z-10",
                        isRight ? "text-right" : "text-left",
                      )}
                    >
                      {sortKey && onToggleSort ? (
                        <button
                          type="button"
                          onClick={() => onToggleSort(sortKey)}
                          aria-label={`按${column.label}排序`}
                          className={cn(
                            "inline-flex items-center gap-1 font-medium text-inherit transition-colors duration-[120ms] hover:text-[var(--text-primary)]",
                            isRight ? "ml-auto justify-end" : "justify-start",
                          )}
                        >
                          <span>{column.label}</span>
                          <Icon
                            icon={
                              ariaSort === "ascending"
                                ? ArrowUp
                                : ariaSort === "descending"
                                  ? ArrowDown
                                  : ArrowUpDown
                            }
                            size={12}
                            className={
                              ariaSort === "none"
                                ? "text-[var(--text-muted)]"
                                : "text-[var(--brand-primary)]"
                            }
                          />
                          {isSortFetching ? (
                            <Icon
                              icon={RefreshCw}
                              size={11}
                              className="animate-spin text-[var(--brand-primary)]"
                            />
                          ) : null}
                        </button>
                      ) : (
                        column.label
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {items.map((item) => (
                <tr
                  key={item.id}
                  tabIndex={0}
                  onClick={() => onOpenDrawer(item)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onOpenDrawer(item);
                    }
                  }}
                  className="group h-[46px] cursor-pointer align-middle transition-colors duration-[120ms] hover:bg-[var(--bg-subtle)]"
                >
                  {HASHTAG_COLUMNS.map((column) => {
                    const isStickyFirst = column.key === "hashtag";
                    return (
                      <td
                        key={`${item.id}-${column.key}`}
                        className={cn(
                          "px-3.5 py-1.5 whitespace-nowrap",
                          isStickyFirst
                            ? "sticky left-0 z-10 border-r border-[var(--border-hairline)] bg-[var(--bg-card)] group-hover:bg-[var(--bg-subtle)]"
                            : undefined,
                          column.key === "primary_volume"
                            ? "text-right"
                            : "text-left",
                        )}
                      >
                        {renderFullCell(
                          item,
                          column.key,
                          volumeDeltas[item.id],
                          savingPriorityItemId === item.id,
                          onChangePriority,
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
          当前展示第 {offset + 1} 至 {Math.min(offset + limit, total)} 条，共{" "}
          {total} 条
        </p>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={offset <= 0}
            onClick={onPrevPage}
          >
            上一页
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={offset + limit >= total}
            onClick={onNextPage}
          >
            下一页
          </Button>
        </div>
      </div>
    </div>
  );
}
