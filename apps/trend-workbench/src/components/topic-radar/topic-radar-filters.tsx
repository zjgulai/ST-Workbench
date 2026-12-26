"use client";

import { useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  Globe,
  Layers,
  ListFilter,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  TrendingUp,
  X,
  type LucideIcon,
} from "lucide-react";
import type { TopicRadarItemFilters } from "@/lib/api/topic-radar";
import {
  COUNTRY_PRESET_VIEWS,
  DATA_ORIGIN_FILTER_OPTIONS,
  FRESHNESS_FILTER_OPTIONS,
  PRODUCT_LINE_KEYS_SUFFIXED,
  SORT_OPTIONS,
  TOPIC_RADAR_PRESET_VIEWS,
} from "@/lib/topic-radar";
import { cn } from "@/lib/utils";
import { Icon } from "@/components/ui/icon";
import { Button } from "@/components/ui/button";
import { CheckboxChip, SelectField } from "@/components/ui/form-controls";
import { SpringSegmentedTabs } from "@/components/ui/SpringSegmentedTabs";

export type TableViewMode = "compact" | "full";

export type FilterOption = Readonly<{ value: string; label: string }>;

const SOURCE_TYPE_OPTIONS: readonly FilterOption[] = [
  { value: "profile_exploration", label: "产品档案挖掘" },
  { value: "direct_input", label: "原生词直接录入" },
  { value: "manual", label: "手工录入" },
  { value: "import", label: "底表导入" },
];

const PRODUCT_LINE_OPTIONS: readonly FilterOption[] =
  PRODUCT_LINE_KEYS_SUFFIXED.map((line) => ({ value: line, label: line }));

const PRESET_VIEW_META: Readonly<
  Record<string, { label: string; icon: LucideIcon }>
> = {
  all: { label: "全部词条", icon: Globe },
  must_use: { label: "必带与推荐", icon: Layers },
  trending: { label: "高热上升", icon: TrendingUp },
  by_country: { label: "按市场分组", icon: ListFilter },
  by_category: { label: "按品类分组", icon: ChevronDown },
  UK: { label: "英国", icon: Globe },
  FR: { label: "法国", icon: Globe },
  DE: { label: "德国", icon: Globe },
  IT: { label: "意大利", icon: Globe },
  ES: { label: "西班牙", icon: Globe },
  PL: { label: "波兰", icon: Globe },
  Global: { label: "全球", icon: Globe },
};

const PILL_SELECT_CLASS =
  "h-[36px] max-w-[168px] cursor-pointer rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 text-[12px] leading-[18px] font-medium text-[var(--text-primary)] transition-colors duration-[120ms] hover:border-[var(--border-strong)] focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]";

export type TopicRadarFiltersProps = Readonly<{
  qInput: string;
  onQInputChange: (value: string) => void;
  filters: TopicRadarItemFilters;
  onUpdateFilter: (key: keyof TopicRadarItemFilters, value: string) => void;
  onResetFilters: () => void;
  activePreset: string;
  onPresetChange: (presetKey: string) => void;
  presetCounts: Readonly<Record<string, number | undefined>>;
  viewMode: TableViewMode;
  onViewModeChange: (mode: TableViewMode) => void;
  exportIncludeSeoCols: boolean;
  onExportIncludeSeoColsChange: (checked: boolean) => void;
  copyBusy: boolean;
  guideCopyBusy: boolean;
  onCopyPackage: () => void;
  onCopyGuidePackage: () => void;
  copyFeedback: string | null;
  copyError: string | null;
  guideCopyFeedback: string | null;
  guideCopyError: string | null;
  hiddenByFiltersBanner: string | null;
  countryOptions: readonly FilterOption[];
  platformOptions: readonly FilterOption[];
  priorityOptions: readonly FilterOption[];
  localeOptions: readonly FilterOption[];
  categoryLineOptions: readonly FilterOption[];
  tagTypeOptions: readonly FilterOption[];
  trendOptions: readonly FilterOption[];
  caliberOptions: readonly FilterOption[];
  categoryOptions: readonly FilterOption[];
  audienceOptions: readonly FilterOption[];
  relevanceOptions: readonly FilterOption[];
  channelOptions: readonly FilterOption[];
  statusOptions: readonly FilterOption[];
}>;

function countActiveAdvancedFilters(filters: TopicRadarItemFilters): number {
  const keys: (keyof TopicRadarItemFilters)[] = [
    "country_code",
    "locale",
    "category_line",
    "applicable_category",
    "tag_type",
    "heat_trend",
    "stat_caliber",
    "target_audience",
    "relevance_level",
    "marketing_channel",
    "status",
    "freshness_status",
    "source_type",
  ];
  let count = 0;
  for (const key of keys) {
    const val = filters[key];
    if (typeof val === "string" && val.trim().length > 0) count += 1;
  }
  return count;
}

function PresetCapsule({
  presetKey,
  count,
  active,
  onPick,
}: {
  presetKey: string;
  count: number | undefined;
  active: boolean;
  onPick: (key: string) => void;
}): ReactNode {
  const meta = PRESET_VIEW_META[presetKey] ?? { label: presetKey, icon: Globe };
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => onPick(presetKey)}
      className={cn(
        "inline-flex shrink-0 snap-start items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] leading-[18px] font-medium whitespace-nowrap transition-colors duration-[120ms]",
        active
          ? "bg-[var(--brand-primary)] text-[var(--text-inverse)]"
          : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--border-subtle)] hover:text-[var(--text-primary)]",
      )}
    >
      <Icon icon={meta.icon} size={12} />
      <span>{meta.label}</span>
      {typeof count === "number" ? (
        <span
          className={cn(
            "tabular-nums text-[11px] leading-[16px]",
            active ? "text-[var(--text-inverse)]" : "text-[var(--text-muted)]",
          )}
        >
          {count}
        </span>
      ) : null}
    </button>
  );
}

export function TopicRadarFilters({
  qInput,
  onQInputChange,
  filters,
  onUpdateFilter,
  onResetFilters,
  activePreset,
  onPresetChange,
  presetCounts,
  viewMode,
  onViewModeChange,
  exportIncludeSeoCols,
  onExportIncludeSeoColsChange,
  copyBusy,
  guideCopyBusy,
  onCopyPackage,
  onCopyGuidePackage,
  copyFeedback,
  copyError,
  guideCopyFeedback,
  guideCopyError,
  hiddenByFiltersBanner,
  countryOptions,
  platformOptions,
  priorityOptions,
  localeOptions,
  categoryLineOptions,
  tagTypeOptions,
  trendOptions,
  caliberOptions,
  categoryOptions,
  audienceOptions,
  relevanceOptions,
  channelOptions,
  statusOptions,
}: TopicRadarFiltersProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const advancedCount = countActiveAdvancedFilters(filters);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {/* Horizontal snap-scrolling preset capsule strip */}
      <div
        role="group"
        aria-label="预设业务视图"
        className="flex snap-x snap-proximity items-center gap-1.5 overflow-x-auto pb-1"
      >
        {TOPIC_RADAR_PRESET_VIEWS.map((key) => (
          <PresetCapsule
            key={key}
            presetKey={key}
            count={presetCounts[key]}
            active={activePreset === key}
            onPick={onPresetChange}
          />
        ))}
        <span
          aria-hidden="true"
          className="mx-1 h-4 w-px shrink-0 bg-[var(--border-hairline)]"
        />
        {COUNTRY_PRESET_VIEWS.map((key) => (
          <PresetCapsule
            key={key}
            presetKey={key}
            count={presetCounts[key]}
            active={activePreset === key}
            onPick={onPresetChange}
          />
        ))}
      </div>

      {/* Full-rounded search & facet bar */}
      <div className="powertools-card flex min-w-0 flex-col gap-3 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Left full-rounded search pill */}
          <div className="relative flex min-w-[220px] flex-1 items-center">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 flex items-center text-[var(--text-muted)]"
            >
              <Icon icon={Search} size={15} />
            </span>
            <input
              type="search"
              value={qInput}
              onChange={(event) => onQInputChange(event.target.value)}
              placeholder="搜索 #Hashtag、中文含义或关键词"
              aria-label="关键词搜索"
              className="h-[38px] w-full rounded-full border border-transparent bg-[var(--bg-search-pill)] pr-9 pl-9 text-[13px] leading-[18px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-[120ms] focus:border-[var(--brand-primary)] focus:bg-[var(--bg-elevated)] focus:outline-none"
            />
            {qInput.length > 0 ? (
              <button
                type="button"
                aria-label="清空搜索词"
                onClick={() => onQInputChange("")}
                className="absolute right-2.5 inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--border-subtle)] hover:text-[var(--text-primary)]"
              >
                <Icon icon={X} size={13} />
              </button>
            ) : null}
          </div>

          {/* Right white rounded-full filter pills */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="按品线筛选"
              value={filters.product_line ?? ""}
              onChange={(event) =>
                onUpdateFilter("product_line", event.target.value)
              }
              className={PILL_SELECT_CLASS}
            >
              <option value="">全部品线</option>
              {PRODUCT_LINE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>

            <select
              aria-label="按平台筛选"
              value={filters.platform ?? ""}
              onChange={(event) =>
                onUpdateFilter("platform", event.target.value)
              }
              className={PILL_SELECT_CLASS}
            >
              <option value="">全部平台</option>
              {platformOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>

            <select
              aria-label="按优先级筛选"
              value={filters.usage_priority ?? ""}
              onChange={(event) =>
                onUpdateFilter("usage_priority", event.target.value)
              }
              className={PILL_SELECT_CLASS}
            >
              <option value="">全部优先级</option>
              {priorityOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>

            <select
              aria-label="按数据来源筛选"
              value={filters.data_origin ?? ""}
              onChange={(event) =>
                onUpdateFilter("data_origin", event.target.value)
              }
              className={PILL_SELECT_CLASS}
            >
              {DATA_ORIGIN_FILTER_OPTIONS.map((option) => (
                <option key={option.value || "all"} value={option.value}>
                  {option.value === "" ? "全部来源" : option.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((prev) => !prev)}
              className={cn(
                "inline-flex h-[36px] items-center gap-1.5 rounded-full border px-3 text-[12px] leading-[18px] font-medium whitespace-nowrap transition-colors duration-[120ms]",
                moreOpen || advancedCount > 0
                  ? "border-[var(--brand-primary)] bg-[var(--bg-icon-soft)] text-[var(--brand-primary)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]",
              )}
            >
              <Icon icon={SlidersHorizontal} size={13} />
              <span>更多筛选</span>
              {advancedCount > 0 ? (
                <span className="tabular-nums rounded-full bg-[var(--brand-primary)] px-1.5 py-0 text-[11px] leading-[16px] text-[var(--text-inverse)]">
                  {advancedCount}
                </span>
              ) : null}
            </button>
          </div>
        </div>

        {/* Action & column-density row */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onCopyPackage}
              disabled={copyBusy}
            >
              <Icon icon={copyBusy ? RefreshCw : Copy} size={13} />
              {copyBusy ? "正在复制" : "复制当前筛选"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onCopyGuidePackage}
              disabled={guideCopyBusy}
            >
              <Icon icon={guideCopyBusy ? RefreshCw : Check} size={13} />
              {guideCopyBusy ? "正在生成" : "复制分层指南"}
            </Button>
            <Button
              type="button"
              variant="tertiary"
              size="sm"
              onClick={onResetFilters}
            >
              <Icon icon={RotateCcw} size={13} />
              重置筛选
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <CheckboxChip
              label="导出含 SEO 扩展列（19 列）"
              checked={exportIncludeSeoCols}
              onChange={onExportIncludeSeoColsChange}
              title="勾选后导出文件追加 SEO 扩展列"
            />
            <SpringSegmentedTabs
              items={[
                { id: "compact", label: "8列" },
                { id: "full", label: "15列" },
              ]}
              value={viewMode}
              onValueChange={(id) => onViewModeChange(id as TableViewMode)}
              size="sm"
              ariaLabel="视图列数切换"
            />
          </div>
        </div>

        {/* Expandable low-frequency facet controls (borderless subtle surface) */}
        {moreOpen ? (
          <div className="grid gap-2.5 rounded-[12px] bg-[var(--bg-subtle)] p-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
            <SelectField
              label="国家 / 市场"
              value={filters.country_code ?? ""}
              onChange={(value) => onUpdateFilter("country_code", value)}
              options={countryOptions}
              placeholder="全部市场"
            />
            <SelectField
              label="细分品类"
              value={filters.applicable_category ?? ""}
              onChange={(value) =>
                onUpdateFilter("applicable_category", value)
              }
              options={categoryOptions}
              placeholder="全部细分品类"
            />
            <SelectField
              label="语种"
              value={filters.locale ?? ""}
              onChange={(value) => onUpdateFilter("locale", value)}
              options={localeOptions}
              placeholder="全部语种"
            />
            <SelectField
              label="品类线"
              value={filters.category_line ?? ""}
              onChange={(value) => onUpdateFilter("category_line", value)}
              options={categoryLineOptions}
              placeholder="全部品类线"
            />
            <SelectField
              label="标签类型"
              value={filters.tag_type ?? ""}
              onChange={(value) => onUpdateFilter("tag_type", value)}
              options={tagTypeOptions}
              placeholder="全部标签类型"
            />
            <SelectField
              label="热度趋势"
              value={filters.heat_trend ?? ""}
              onChange={(value) => onUpdateFilter("heat_trend", value)}
              options={trendOptions}
              placeholder="全部趋势"
            />
            <SelectField
              label="话题量统计口径"
              value={filters.stat_caliber ?? ""}
              onChange={(value) => onUpdateFilter("stat_caliber", value)}
              options={caliberOptions}
              placeholder="全部口径"
            />
            <SelectField
              label="目标人群"
              value={filters.target_audience ?? ""}
              onChange={(value) => onUpdateFilter("target_audience", value)}
              options={audienceOptions}
              placeholder="全部目标人群"
            />
            <SelectField
              label="相关性"
              value={filters.relevance_level ?? ""}
              onChange={(value) => onUpdateFilter("relevance_level", value)}
              options={relevanceOptions}
              placeholder="全部相关性"
            />
            <SelectField
              label="营销渠道"
              value={filters.marketing_channel ?? ""}
              onChange={(value) => onUpdateFilter("marketing_channel", value)}
              options={channelOptions}
              placeholder="全部渠道"
            />
            <SelectField
              label="监测状态"
              value={filters.status ?? ""}
              onChange={(value) => onUpdateFilter("status", value)}
              options={statusOptions}
              placeholder="全部状态"
            />
            <SelectField
              label="新鲜度"
              value={filters.freshness_status ?? ""}
              onChange={(value) => onUpdateFilter("freshness_status", value)}
              options={FRESHNESS_FILTER_OPTIONS}
              placeholder="全部新鲜度"
            />
            <SelectField
              label="来源类型"
              value={filters.source_type ?? ""}
              onChange={(value) => onUpdateFilter("source_type", value)}
              options={SOURCE_TYPE_OPTIONS}
              placeholder="全部来源"
            />
            <SelectField
              label="排序方式"
              value={filters.sort ?? "priority_desc"}
              onChange={(value) => onUpdateFilter("sort", value)}
              options={SORT_OPTIONS}
            />
          </div>
        ) : null}

        {hiddenByFiltersBanner ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--info-bg)] px-3.5 py-2 text-[12px] leading-[18px] text-[var(--info-fg)]"
          >
            <span>{hiddenByFiltersBanner}</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onResetFilters}
            >
              一键重置筛选查看
            </Button>
          </div>
        ) : null}

        {copyFeedback ? (
          <p
            role="status"
            className="rounded-[8px] bg-[var(--success-bg)] px-3 py-1.5 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
          >
            {copyFeedback}
          </p>
        ) : null}
        {copyError ? (
          <p
            role="alert"
            className="rounded-[8px] bg-[var(--danger-bg)] px-3 py-1.5 text-[12px] leading-[18px] text-[var(--danger-fg)]"
          >
            {copyError}
          </p>
        ) : null}
        {guideCopyFeedback ? (
          <p
            role="status"
            className="rounded-[8px] bg-[var(--success-bg)] px-3 py-1.5 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
          >
            {guideCopyFeedback}
          </p>
        ) : null}
        {guideCopyError ? (
          <p
            role="alert"
            className="rounded-[8px] bg-[var(--danger-bg)] px-3 py-1.5 text-[12px] leading-[18px] text-[var(--danger-fg)]"
          >
            {guideCopyError}
          </p>
        ) : null}
      </div>
    </div>
  );
}
