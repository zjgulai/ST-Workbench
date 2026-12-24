"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Globe,
  Layers,
  ListFilter,
  Plus,
  RefreshCw,
  RotateCcw,
  TrendingUp,
  Upload,
  type LucideIcon,
} from "lucide-react";
import {
  buildTopicRadarItemQuery,
  downloadTopicRadarExport,
  fetchTopicRadarAnalytics,
  fetchTopicRadarItems,
  fetchTopicRadarMeta,
  refreshTopicRadarItem,
  runTopicRadarImport,
  submitTopicRadarKeywordBatch,
  updateTopicRadarItem,
  type ImportResponse,
  type ItemUpdatePayload,
  type KeywordBatchPayload,
  type SubmissionResponse,
  type TopicRadarItem,
  type TopicRadarItemFilters,
} from "@/lib/api/topic-radar";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import {
  APPLICABLE_CATEGORY_OPTIONS,
  DATA_ORIGIN_FILTER_OPTIONS,
  FRESHNESS_FILTER_OPTIONS,
  HASHTAG_COLUMNS,
  HEAT_TRENDS,
  MARKETING_CHANNELS,
  RELEVANCE_LEVELS,
  SORT_OPTIONS,
  STAT_CALIBERS,
  TAG_TYPES,
  TARGET_AUDIENCE_OPTIONS,
  USAGE_PRIORITIES,
  applyPresetViewFilter,
  buildHashtagClipboardText,
  buildHashtagGuideClipboardText,
  buildTopicRadarMetricTiles,
  buildTopicRadarViewSearch,
  countryDisplay,
  extractPresetFromSearch,
  groupItemsForPreset,
  withPresetInSearch,
  dataOriginBadgeVariant,
  extractInitialFiltersFromSearch,
  formatAudienceList,
  formatCategoryList,
  formatChannelList,
  formatDataOrigin,
  formatDataUpdatedAt,
  formatHashtag,
  formatMeaning,
  formatOwner,
  formatPrimaryVolume,
  formatStatusLabel,
  heatDeltaText,
  metaCountryOptions,
  metaOptionList,
  normalizeTopicRadarTab,
  platformDisplay,
  priorityBadgeVariant,
  resolveCountry,
  resolveDataOrigin,
  resolveHeatTrend,
  resolveRelevance,
  resolveStatCaliber,
  resolveTagType,
  resolveUsagePriority,
  selectHashtagPackageItems,
  toPlatformShortCode,
  trendBadgeVariant,
  TOPIC_RADAR_PRESET_VIEWS,
  COUNTRY_PRESET_VIEWS,
  type HashtagColumnKey,
  type TopicRadarTab,
} from "@/lib/topic-radar";
import { PageHeader } from "@/components/ui/page-header";
import { InlineMetricSummary } from "@/components/ui/inline-metric-summary";
import { HorizontalTabs } from "@/components/ui/horizontal-tabs";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip, SelectField } from "@/components/ui/form-controls";
import { Icon } from "@/components/ui/icon";
import { AnalyticsPanel } from "@/components/topic-radar/analytics-panel";
import { CandidatePool } from "@/components/topic-radar/candidate-pool";
import { ExploreModal } from "@/components/topic-radar/explore-modal";
import { HashtagDrawer } from "@/components/topic-radar/hashtag-drawer";
import {
  ExportModal,
  ImportModal,
} from "@/components/topic-radar/import-export-modals";
import { KeywordBatchModal } from "@/components/topic-radar/keyword-batch-modal";
import { SeoImportModal } from "@/components/topic-radar/seo-import-modal";

const DEFAULT_FILTERS: TopicRadarItemFilters = {
  sort: "priority_desc",
  limit: 50,
  offset: 0,
};

type TableViewMode = "compact" | "full";

const COMPACT_COLUMNS: readonly Readonly<{ key: string; label: string }>[] = [
  { key: "hashtag", label: "Hashtag" },
  { key: "meaning_zh", label: "中文含义" },
  { key: "country_platform", label: "国家 · 平台" },
  { key: "primary_volume", label: "话题量" },
  { key: "heat_trend", label: "趋势" },
  { key: "usage_priority", label: "使用优先级" },
  { key: "marketing_channels", label: "适用渠道" },
  { key: "actions", label: "操作" },
];

const SOURCE_TYPE_OPTIONS = [
  { value: "profile_exploration", label: "产品档案挖掘" },
  { value: "direct_input", label: "原生词直接录入" },
  { value: "manual", label: "手工录入" },
  { value: "import", label: "底表导入" },
];

const PRESET_VIEW_META: Readonly<
  Record<string, { label: string; icon: LucideIcon }>
> = {
  all: { label: "欧洲总地图", icon: Globe },
  must_use: { label: "必带与重点推荐", icon: Layers },
  trending: { label: "高热与上升趋势", icon: TrendingUp },
  by_country: { label: "按国家分组", icon: ListFilter },
  by_category: { label: "按品类分组", icon: ChevronDown },
  UK: { label: "英国", icon: ChevronRight },
  FR: { label: "法国", icon: ChevronRight },
  DE: { label: "德国", icon: ChevronRight },
  IT: { label: "意大利", icon: ChevronRight },
  ES: { label: "西班牙", icon: ChevronRight },
  PL: { label: "波兰", icon: ChevronRight },
  Global: { label: "全球", icon: Globe },
};

function stripViewTabSearchParams(search: string): string {
  const params = new URLSearchParams(search);
  params.delete("view");
  params.delete("tab");
  params.delete("preset");
  return params.toString();
}

function isLiveItem(item: TopicRadarItem): boolean {
  return (item.data_origin ?? "").trim().startsWith("live_");
}

function formatVolumeWithUnit(item: TopicRadarItem): string {
  const caliber = resolveStatCaliber(item);
  if (caliber === "不可获取") return "不可获取";
  const base = formatPrimaryVolume(item);
  if (base === "未测") return "未测";
  if (caliber === "帖子量") return `${base} 帖`;
  if (caliber === "浏览量") return `${base} 次浏览`;
  if (caliber === "视频量") return `${base} 条视频`;
  return base;
}

function dataOriginFilterLabel(value: string | undefined): string {
  if (!value) return "全部";
  if (value === "live") return "实时数据";
  const matched = DATA_ORIGIN_FILTER_OPTIONS.find(
    (option) => option.value === value,
  );
  return matched?.label ?? formatDataOrigin(value);
}

function trendTextClass(trend: string): string {
  const variant = trendBadgeVariant(trend);
  if (variant === "success") return "text-[var(--success-fg)]";
  if (variant === "info") return "text-[var(--info-fg)]";
  if (variant === "warning") return "text-[var(--warning-fg)]";
  return "text-[var(--text-secondary)]";
}

function renderFullCell(item: TopicRadarItem, key: HashtagColumnKey): ReactNode {
  switch (key) {
    case "hashtag":
      return (
        <span className="font-mono text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
          {formatHashtag(item.hashtag_display ?? item.keyword)}
        </span>
      );
    case "meaning_zh":
      return (
        <span className="text-[var(--text-secondary)]">
          {formatMeaning(item.meaning_zh)}
        </span>
      );
    case "primary_volume":
      return (
        <span className="tabular-nums font-medium text-[var(--text-primary)]">
          {formatVolumeWithUnit(item)}
        </span>
      );
    case "heat_trend": {
      const trend = resolveHeatTrend(item);
      return <span className={trendTextClass(trend)}>{trend}</span>;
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
          {platformDisplay(item.platform)}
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
          {resolveTagType(item)}
        </span>
      );
    case "applicable_categories":
      return (
        <span className="text-[var(--text-secondary)]">
          {formatCategoryList(item.applicable_categories)}
        </span>
      );
    case "target_audiences":
      return (
        <span className="text-[var(--text-secondary)]">
          {formatAudienceList(item.target_audiences)}
        </span>
      );
    case "relevance_level":
      return (
        <span className="text-[var(--text-secondary)]">
          {resolveRelevance(item)}
        </span>
      );
    case "usage_priority": {
      const priority = resolveUsagePriority(item);
      return (
        <StatusBadge variant={priorityBadgeVariant(priority)}>
          {priority}
        </StatusBadge>
      );
    }
    case "marketing_channels":
      return (
        <span className="text-[var(--text-secondary)]">
          {formatChannelList(item.marketing_channels)}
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
          {formatOwner(item.owner_name)}
        </span>
      );
    default:
      return <span className="text-[var(--text-muted)]">未测</span>;
  }
}

function PresetViewCapsuleButton({
  presetKey,
  activePreset,
  onPick,
}: {
  presetKey: string;
  activePreset: string;
  onPick: (next: string) => void;
}): ReactNode {
  const meta = PRESET_VIEW_META[presetKey] ?? { label: presetKey, icon: Globe };
  const isActive = activePreset === presetKey;
  return (
    <button
      type="button"
      aria-pressed={isActive}
      onClick={() => onPick(presetKey)}
      className={
        isActive
          ? "inline-flex items-center gap-1 rounded-full border border-[var(--brand-primary)] bg-[var(--brand-primary)] px-3 py-1 text-[12px] leading-[18px] font-medium text-[var(--text-inverse)]"
          : "inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--canvas)] px-3 py-1 text-[12px] leading-[18px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-control)] hover:text-[var(--text-primary)]"
      }
    >
      <Icon icon={meta.icon} size={12} />
      {meta.label}
    </button>
  );
}

function PresetViewBar({
  activePreset,
  onPick,
}: {
  activePreset: string;
  onPick: (next: string) => void;
}): ReactNode {
  return (
    <div
      role="group"
      aria-label="预设业务视图"
      className="flex flex-wrap items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] px-3 py-2"
    >
      <span className="mr-1 text-[12px] leading-[18px] font-medium text-[var(--text-muted)]">
        快捷视图
      </span>
      {TOPIC_RADAR_PRESET_VIEWS.map((key) => (
        <PresetViewCapsuleButton
          key={key}
          presetKey={key}
          activePreset={activePreset}
          onPick={onPick}
        />
      ))}
      <span
        aria-hidden="true"
        className="mx-1 h-4 w-px bg-[var(--border-hairline)]"
      />
      {COUNTRY_PRESET_VIEWS.map((key) => (
        <PresetViewCapsuleButton
          key={key}
          presetKey={key}
          activePreset={activePreset}
          onPick={onPick}
        />
      ))}
    </div>
  );
}

function PresetItemRows({
  items,
  openDrawer,
}: {
  items: readonly TopicRadarItem[];
  openDrawer: (item: TopicRadarItem) => void;
}): ReactNode {
  return (
    <ul className="flex flex-col divide-y divide-[var(--border-hairline)]">
      {items.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            onClick={() => openDrawer(item)}
            className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left text-[13px] leading-[20px] hover:bg-[var(--surface-secondary)]"
          >
            <span className="font-mono text-[13px] font-semibold text-[var(--text-primary)]">
              {formatHashtag(item.hashtag_display ?? item.keyword)}
            </span>
            {isLiveItem(item) ? (
              <StatusBadge
                variant={dataOriginBadgeVariant(resolveDataOrigin(item))}
              >
                实时
              </StatusBadge>
            ) : null}
            <span className="min-w-[12rem] flex-1 text-[var(--text-secondary)]">
              {formatMeaning(item.meaning_zh)}
            </span>
            <span className="text-[var(--text-muted)]">
              {countryDisplay(resolveCountry(item))} · {toPlatformShortCode(item.platform)}
            </span>
            <span className="tabular-nums font-medium text-[var(--text-primary)]">
              {formatVolumeWithUnit(item)}
            </span>
            <span className={trendTextClass(resolveHeatTrend(item))}>
              {resolveHeatTrend(item)}
            </span>
            <StatusBadge variant={priorityBadgeVariant(resolveUsagePriority(item))}>
              {resolveUsagePriority(item)}
            </StatusBadge>
          </button>
        </li>
      ))}
    </ul>
  );
}

function PresetGroupSection({
  title,
  priorityLabel,
  totalCount,
  mustUseCount,
  mustUseHashtags,
  items,
  groupKey,
  copyBusy,
  copyFeedback,
  onCopy,
  openDrawer,
}: {
  title: string;
  priorityLabel: string | null;
  totalCount: number;
  mustUseCount: number;
  mustUseHashtags: readonly string[];
  items: readonly TopicRadarItem[];
  groupKey: string;
  copyBusy: boolean;
  copyFeedback: string | null;
  onCopy: () => void;
  openDrawer: (item: TopicRadarItem) => void;
}): ReactNode {
  const [expanded, setExpanded] = useState(true);
  return (
    <section
      aria-label={`分组 ${title}`}
      className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]"
    >
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((previous) => !previous)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <Icon icon={expanded ? ChevronDown : ChevronRight} size={14} />
          <span className="text-[13px] leading-[20px] font-semibold text-[var(--text-primary)]">
            {title}
          </span>
          {priorityLabel ? (
            <StatusBadge variant={priorityBadgeVariant(priorityLabel)}>
              {priorityLabel}
            </StatusBadge>
          ) : null}
          <span className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
            共 {totalCount} 条 · 必带词 {mustUseCount} 条
          </span>
        </button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={copyBusy}
          onClick={onCopy}
        >
          <Icon icon={copyBusy ? RefreshCw : Copy} size={12} />
          {copyBusy ? "正在复制" : "复制本组必带词"}
        </Button>
      </div>
      {copyFeedback ? (
        <p
          role="status"
          className="px-3 pb-1 text-[12px] leading-[18px] text-[var(--success-fg)]"
        >
          {copyFeedback}
        </p>
      ) : null}
      {expanded ? (
        <div className="px-3 pb-3">
          {mustUseHashtags.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-hairline)] pb-2">
              {mustUseHashtags.map((tag, index) => (
                <span
                  key={`${groupKey}-${index}`}
                  className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-1.5 py-0.5 font-mono text-[12px] leading-[18px] text-[var(--text-primary)]"
                >
                  {tag}
                </span>
              ))}
            </div>
          ) : null}
          {items.length > 0 ? (
            <PresetItemRows items={items} openDrawer={openDrawer} />
          ) : (
            <p className="py-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
              本分组暂无词条。
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}

function TopicRadarPageContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchKey = searchParams ? searchParams.toString() : "";
  const queryClient = useQueryClient();
  const chooserRef = useRef<HTMLDivElement | null>(null);

  const [initialState] = useState(() => {
    const parsed = extractInitialFiltersFromSearch(searchKey);
    return {
      tab: parsed.tab ?? ("table" as TopicRadarTab),
      filters:
        Object.keys(parsed.filters).length > 0
          ? { ...DEFAULT_FILTERS, ...parsed.filters, offset: 0 }
          : DEFAULT_FILTERS,
      qInput: parsed.filters.q ?? "",
    };
  });
  const [activeTab, setActiveTab] = useState<TopicRadarTab>(initialState.tab);
  const [filters, setFilters] = useState<TopicRadarItemFilters>(
    initialState.filters,
  );
  const [qInput, setQInput] = useState(initialState.qInput);
  const [viewMode, setViewMode] = useState<TableViewMode>("compact");
  const [chooserOpen, setChooserOpen] = useState(false);
  const appliedSearchKeyRef = useRef<string>(searchKey);
  const appliedFilterKeyRef = useRef<string>(
    stripViewTabSearchParams(searchKey),
  );
  const [copyBusy, setCopyBusy] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  const [drawerItem, setDrawerItem] = useState<TopicRadarItem | null>(null);
  const [drawerFeedback, setDrawerFeedback] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [showBatch, setShowBatch] = useState(false);
  const [batchResult, setBatchResult] = useState<SubmissionResponse | null>(null);
  const [batchFeedback, setBatchFeedback] = useState<string | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);

  const [showImport, setShowImport] = useState(false);
  const [importResult, setImportResult] = useState<ImportResponse | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const [showExport, setShowExport] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<
    "xlsx" | "csv" | "json" | null
  >(null);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportIncludeSeoCols, setExportIncludeSeoCols] = useState(false);

  const [exploreState, setExploreState] = useState<{
    open: boolean;
    countryCode?: string;
    category?: string;
    profileId?: string;
  }>({ open: false });

  const [showSeoImport, setShowSeoImport] = useState(false);
  const [seoImportPrefill, setSeoImportPrefill] = useState<{
    country?: string;
    productLine?: string;
  }>({});
  const [activePreset, setActivePreset] = useState<string>(() =>
    extractPresetFromSearch(searchKey),
  );
  const [groupCopyBusyKey, setGroupCopyBusyKey] = useState<string | null>(null);
  const [groupCopyFeedback, setGroupCopyFeedback] = useState<string | null>(
    null,
  );
  const [guideCopyBusy, setGuideCopyBusy] = useState(false);
  const [guideCopyFeedback, setGuideCopyFeedback] = useState<string | null>(
    null,
  );
  const [guideCopyError, setGuideCopyError] = useState<string | null>(null);

  const invalidateAll = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["topic-radar"] });
    void queryClient.invalidateQueries({ queryKey: ["overview-probes"] });
  }, [queryClient]);

  const syncTabToUrl = useCallback(
    (nextTab: TopicRadarTab) => {
      const currentQuery = searchKey;
      const nextSearch = buildTopicRadarViewSearch(currentQuery, nextTab);
      const nextQuery = nextSearch.startsWith("?")
        ? nextSearch.slice(1)
        : nextSearch;
      if (nextQuery === currentQuery) return;
      const basePath =
        pathname && pathname.length > 0 ? pathname : "/topic-radar";
      router.replace(
        nextQuery.length > 0 ? `${basePath}?${nextQuery}` : basePath,
        { scroll: false },
      );
    },
    [pathname, router, searchKey],
  );

  useEffect(() => {
    if (appliedSearchKeyRef.current === searchKey) return;
    appliedSearchKeyRef.current = searchKey;
    const parsed = extractInitialFiltersFromSearch(searchKey);
    setActiveTab(parsed.tab ?? "table");
    setActivePreset(extractPresetFromSearch(searchKey));
    const filterKey = stripViewTabSearchParams(searchKey);
    if (appliedFilterKeyRef.current !== filterKey) {
      appliedFilterKeyRef.current = filterKey;
      setFilters({ ...DEFAULT_FILTERS, ...parsed.filters, offset: 0 });
      setQInput(parsed.filters.q ?? "");
    }
  }, [searchKey]);

  useEffect(() => {
    if (!chooserOpen) return;
    function handlePointerDown(event: MouseEvent): void {
      if (!chooserRef.current) return;
      if (!chooserRef.current.contains(event.target as Node)) {
        setChooserOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") setChooserOpen(false);
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [chooserOpen]);

  function handleTabChange(id: string): void {
    const nextTab = normalizeTopicRadarTab(id);
    if (!nextTab) return;
    setActiveTab(nextTab);
    syncTabToUrl(nextTab);
  }

  const replaceSearch = useCallback(
    (nextSearch: string) => {
      const nextQuery = nextSearch.startsWith("?")
        ? nextSearch.slice(1)
        : nextSearch;
      if (nextQuery === searchKey) return;
      const basePath =
        pathname && pathname.length > 0 ? pathname : "/topic-radar";
      router.replace(
        nextQuery.length > 0 ? `${basePath}?${nextQuery}` : basePath,
        { scroll: false },
      );
    },
    [pathname, router, searchKey],
  );

  function handlePresetChange(nextPreset: string): void {
    setActivePreset(nextPreset);
    replaceSearch(withPresetInSearch(searchKey, nextPreset));
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((previous) => {
        if ((previous.q ?? "") === qInput) return previous;
        return { ...previous, q: qInput, offset: 0 };
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [qInput]);

  const metaQuery = useQuery({
    queryKey: ["topic-radar", "meta"],
    queryFn: fetchTopicRadarMeta,
  });

  const itemParams = useMemo<TopicRadarItemFilters>(
    () => ({
      ...filters,
      limit: 50,
      offset: filters.offset ?? 0,
    }),
    [filters],
  );
  const itemQueryString = buildTopicRadarItemQuery(itemParams).toString();

  const itemsQuery = useQuery({
    queryKey: ["topic-radar", "items", itemQueryString],
    queryFn: () => fetchTopicRadarItems(itemParams),
  });

  const workspaceItemsQuery = useQuery({
    queryKey: ["topic-radar", "workspace-items"],
    queryFn: () => fetchTopicRadarItems({ limit: 500, sort: "priority_desc" }),
  });

  const presetSearchParams = useMemo(
    () => buildTopicRadarItemQuery({ ...filters, limit: 500, offset: 0 }),
    [filters],
  );
  const presetQueryEnabled = activePreset !== "all";
  const presetItemsQuery = useQuery({
    queryKey: ["topic-radar", "preset-items", presetSearchParams.toString()],
    queryFn: () =>
      fetchTopicRadarItems({ ...filters, limit: 500, offset: 0 }),
    enabled: presetQueryEnabled,
  });

  const analyticsQuery = useQuery({
    queryKey: ["topic-radar", "analytics", 3],
    queryFn: () => fetchTopicRadarAnalytics(3),
  });

  const candidatesQuery = useQuery({
    queryKey: ["topic-radar", "candidates"],
    queryFn: () =>
      fetchTopicRadarItems({
        status: "candidate",
        limit: 200,
        sort: "updated_desc",
      }),
  });

  const meta = metaQuery.data;
  const networkMode =
    meta?.network_mode ?? analyticsQuery.data?.network_mode ?? "offline";

  const metricTiles = useMemo(
    () =>
      buildTopicRadarMetricTiles({
        workspaceItems: workspaceItemsQuery.data?.items ?? [],
        totalItems:
          workspaceItemsQuery.data?.total ?? analyticsQuery.data?.total,
        analytics: analyticsQuery.data,
        networkMode,
        candidateCount: candidatesQuery.data?.total ?? null,
      }),
    [
      workspaceItemsQuery.data,
      analyticsQuery.data,
      candidatesQuery.data?.total,
      networkMode,
    ],
  );

  const countryOptions = useMemo(() => metaCountryOptions(meta), [meta]);
  const platformOptions = useMemo(
    () =>
      metaOptionList(meta, "platforms", [
        "instagram",
        "youtube",
        "tiktok",
        "facebook",
      ]).map((option) => ({
        value: option.value,
        label: `${toPlatformShortCode(option.value)} · ${option.label}`,
      })),
    [meta],
  );
  const localeOptions = useMemo(
    () =>
      metaOptionList(meta, "locales", [
        "de-DE",
        "fr-FR",
        "es-ES",
        "it-IT",
        "en-GB",
        "pl-PL",
        "Global",
      ]),
    [meta],
  );
  const categoryLineOptions = useMemo(
    () =>
      metaOptionList(meta, "category_lines", [
        "mother_baby",
        "beauty",
        "fashion",
        "home",
        "electronics",
        "health",
        "food",
      ]),
    [meta],
  );
  const tagTypeOptions = useMemo(
    () => metaOptionList(meta, "tag_types", TAG_TYPES),
    [meta],
  );
  const priorityOptions = useMemo(
    () => metaOptionList(meta, "usage_priorities", USAGE_PRIORITIES),
    [meta],
  );
  const trendOptions = useMemo(
    () => metaOptionList(meta, "heat_trends", HEAT_TRENDS),
    [meta],
  );
  const caliberOptions = useMemo(
    () => metaOptionList(meta, "stat_calibers", STAT_CALIBERS),
    [meta],
  );
  const categoryOptions = useMemo(
    () =>
      metaOptionList(meta, "applicable_categories", APPLICABLE_CATEGORY_OPTIONS),
    [meta],
  );
  const audienceOptions = useMemo(
    () => metaOptionList(meta, "target_audiences", TARGET_AUDIENCE_OPTIONS),
    [meta],
  );
  const relevanceOptions = useMemo(
    () => metaOptionList(meta, "relevance_levels", RELEVANCE_LEVELS),
    [meta],
  );
  const channelOptions = useMemo(
    () => metaOptionList(meta, "marketing_channels", MARKETING_CHANNELS),
    [meta],
  );
  const statusOptions = useMemo(
    () =>
      metaOptionList(meta, "statuses", ["candidate", "monitored", "archived"]),
    [meta],
  );

  const saveItemMutation = useMutation({
    mutationFn: ({
      itemId,
      payload,
    }: {
      itemId: string;
      payload: ItemUpdatePayload;
    }) => updateTopicRadarItem(itemId, payload),
    onSuccess: (updated) => {
      setDrawerItem(updated);
      setDrawerFeedback("已保存词条属性并同步词库");
      setDrawerError(null);
      invalidateAll();
    },
    onError: (error) => {
      setDrawerError(getErrorMessage(error));
      setDrawerFeedback(null);
    },
  });

  const refreshItemMutation = useMutation({
    mutationFn: (itemId: string) => refreshTopicRadarItem(itemId),
    onSuccess: (outcome) => {
      setDrawerItem(outcome.item);
      setDrawerFeedback(
        `已完成刷新：热度变化 ${heatDeltaText(outcome.item.heat_delta)}，趋势 ${resolveHeatTrend(outcome.item)}`,
      );
      setDrawerError(null);
      invalidateAll();
    },
    onError: (error) => {
      setDrawerError(getErrorMessage(error));
      setDrawerFeedback(null);
    },
  });

  const keywordBatchMutation = useMutation({
    mutationFn: (payload: KeywordBatchPayload) =>
      submitTopicRadarKeywordBatch(payload),
    onSuccess: (data) => {
      setBatchResult(data);
      setBatchFeedback(
        `提交完成：新增 ${data.items_created} 条，更新 ${data.items_updated} 条，合并去重 ${data.items_merged} 条`,
      );
      setBatchError(null);
      invalidateAll();
    },
    onError: (error) => {
      setBatchError(getErrorMessage(error));
      setBatchFeedback(null);
      setBatchResult(null);
    },
  });

  const importMutation = useMutation({
    mutationFn: ({
      file,
      cleanExamplePrefix,
    }: {
      file: File;
      cleanExamplePrefix: boolean;
    }) => runTopicRadarImport(file, cleanExamplePrefix),
    onSuccess: (data) => {
      setImportResult(data);
      setImportError(null);
      invalidateAll();
    },
    onError: (error) => {
      setImportError(getErrorMessage(error));
      setImportResult(null);
    },
  });

  function updateFilter(key: keyof TopicRadarItemFilters, value: string): void {
    setFilters((previous) => ({ ...previous, [key]: value, offset: 0 }));
  }

  function resetFilters(): void {
    setQInput("");
    setFilters(DEFAULT_FILTERS);
    setCopyFeedback(null);
    setCopyError(null);
    handlePresetChange("all");
  }

  function openBatchModal(): void {
    setChooserOpen(false);
    setBatchResult(null);
    setBatchFeedback(null);
    setBatchError(null);
    setShowBatch(true);
  }

  function openExploreModal(): void {
    setChooserOpen(false);
    setExploreState({ open: true, countryCode: undefined });
  }

  function openSeoImportModal(): void {
    setChooserOpen(false);
    setSeoImportPrefill({});
    setShowSeoImport(true);
  }

  function openSeoImportForCell(
    countryCode: string,
    productLine: string,
  ): void {
    setChooserOpen(false);
    setSeoImportPrefill({ country: countryCode, productLine });
    setShowSeoImport(true);
  }

  async function handleCopyPackage(): Promise<void> {
    setCopyBusy(true);
    setCopyError(null);
    setCopyFeedback(null);
    try {
      const result = await fetchTopicRadarItems({
        ...filters,
        limit: 500,
        offset: 0,
      });
      const packageItems = selectHashtagPackageItems(result.items);
      const text = buildHashtagClipboardText(result.items);
      if (text.length === 0) {
        setCopyFeedback("当前筛选范围内没有可复制的 Hashtag（已排除不建议使用）");
        return;
      }
      if (
        typeof navigator !== "undefined" &&
        navigator.clipboard &&
        navigator.clipboard.writeText
      ) {
        await navigator.clipboard.writeText(text);
        const truncatedNote =
          result.total > result.items.length
            ? `（按前 ${result.items.length} 条生成，筛选共命中 ${result.total} 条）`
            : "";
        setCopyFeedback(
          `已复制 ${packageItems.length} 条按优先级排序的 Hashtag${truncatedNote}`,
        );
      } else {
        setCopyFeedback(
          `当前浏览器不支持自动剪贴板，已生成 ${packageItems.length} 条 Hashtag：${text.slice(0, 120)}`,
        );
      }
    } catch (error) {
      setCopyError(`复制失败：${getErrorMessage(error)}`);
    } finally {
      setCopyBusy(false);
    }
  }

  async function handleExport(
    format: "xlsx" | "csv" | "json",
    includeSeoCols: boolean = exportIncludeSeoCols,
  ): Promise<void> {
    setExportingFormat(format);
    setExportError(null);
    setExportFeedback(null);
    try {
      const outcome = await downloadTopicRadarExport(filters, format, {
        include_seo_cols: includeSeoCols,
      });
      setExportFeedback(
        `已导出 ${outcome.filename}（${outcome.byteLength} 字节）`,
      );
    } catch (error) {
      setExportError(getErrorMessage(error));
    } finally {
      setExportingFormat(null);
    }
  }

  function openDrawer(item: TopicRadarItem): void {
    setDrawerItem(item);
    setDrawerFeedback(null);
    setDrawerError(null);
  }

  async function handleCopyGuidePackage(): Promise<void> {
    setGuideCopyBusy(true);
    setGuideCopyError(null);
    setGuideCopyFeedback(null);
    try {
      const result = await fetchTopicRadarItems({
        ...filters,
        limit: 500,
        offset: 0,
      });
      const packageItems = selectHashtagPackageItems(result.items);
      const plainText = buildHashtagClipboardText(result.items);
      const guideText = buildHashtagGuideClipboardText(result.items);
      if (plainText.length === 0 && guideText.length === 0) {
        setGuideCopyFeedback(
          "当前筛选范围内没有可复制的标签（已排除不建议使用）",
        );
        return;
      }
      const parts: string[] = [];
      if (plainText.length > 0) {
        parts.push(plainText);
      }
      if (guideText.length > 0) {
        parts.push(guideText);
      }
      const combined = parts.join("\n\n");
      if (
        typeof navigator !== "undefined" &&
        navigator.clipboard &&
        navigator.clipboard.writeText
      ) {
        await navigator.clipboard.writeText(combined);
        setGuideCopyFeedback(
          `已复制双份内容：纯标签串 ${packageItems.length} 条 + 分层使用指南（按 P0/P1/P2 分层，共 ${result.items.length} 条词条）`,
        );
      } else {
        setGuideCopyFeedback(
          `当前浏览器不支持自动剪贴板，已生成双份内容：${combined.slice(0, 160)}`,
        );
      }
    } catch (error) {
      setGuideCopyError(`复制失败：${getErrorMessage(error)}`);
    } finally {
      setGuideCopyBusy(false);
    }
  }

  async function handleCopyGroupHashtags(
    groupKey: string,
    hashtags: readonly string[],
  ): Promise<void> {
    setGroupCopyBusyKey(groupKey);
    setGroupCopyFeedback(null);
    try {
      if (
        typeof navigator !== "undefined" &&
        navigator.clipboard &&
        navigator.clipboard.writeText &&
        hashtags.length > 0
      ) {
        await navigator.clipboard.writeText(hashtags.join(" "));
        setGroupCopyFeedback(`已复制「${groupKey}」的 ${hashtags.length} 条必带词`);
      } else if (hashtags.length === 0) {
        setGroupCopyFeedback(`「${groupKey}」暂无必带词可复制`);
      } else {
        setGroupCopyFeedback(
          `当前浏览器不支持自动剪贴板，本组必带词：${hashtags.slice(0, 8).join(" ")}`,
        );
      }
    } catch (error) {
      setGroupCopyFeedback(`复制失败：${getErrorMessage(error)}`);
    } finally {
      setGroupCopyBusyKey(null);
    }
  }

  function handleExploreViewInRadar(
    countryCode?: string,
    category?: string,
  ): void {
    setExploreState((previous) => ({ ...previous, open: false }));
    setActiveTab("table");
    syncTabToUrl("table");
    setQInput("");
    handlePresetChange("all");
    setFilters((previous) => ({
      ...previous,
      q: "",
      country_code: countryCode ?? previous.country_code,
      applicable_category: category ?? previous.applicable_category,
      sort: "updated_desc",
      offset: 0,
    }));
    invalidateAll();
  }

  const activeFilterSummary = useMemo(() => {
    const entries: string[] = [];
    if (filters.country_code) {
      entries.push(`国家 ${countryDisplay(filters.country_code)}`);
    }
    if (filters.platform) {
      entries.push(`平台 ${platformDisplay(filters.platform)}`);
    }
    if (filters.locale) entries.push(`语种 ${filters.locale}`);
    if (filters.category_line) {
      const label =
        categoryLineOptions.find(
          (option) => option.value === filters.category_line,
        )?.label ?? filters.category_line;
      entries.push(`品类线 ${label}`);
    }
    if (filters.tag_type) entries.push(`标签类型 ${filters.tag_type}`);
    if (filters.usage_priority) {
      entries.push(`使用优先级 ${filters.usage_priority}`);
    }
    if (filters.heat_trend) entries.push(`近期热度趋势 ${filters.heat_trend}`);
    if (filters.stat_caliber) {
      entries.push(`话题量统计口径 ${filters.stat_caliber}`);
    }
    if (filters.applicable_category) {
      entries.push(`适用品类 ${filters.applicable_category}`);
    }
    if (filters.target_audience) {
      entries.push(`目标人群 ${filters.target_audience}`);
    }
    if (filters.relevance_level) {
      entries.push(`相关性 ${filters.relevance_level}`);
    }
    if (filters.marketing_channel) {
      entries.push(`营销渠道 ${filters.marketing_channel}`);
    }
    if (filters.status) entries.push(`状态 ${formatStatusLabel(filters.status)}`);
    if (filters.freshness_status) {
      const label =
        FRESHNESS_FILTER_OPTIONS.find(
          (option) => option.value === filters.freshness_status,
        )?.label ?? "未测";
      entries.push(`新鲜度 ${label}`);
    }
    if (filters.source_type) {
      const label =
        SOURCE_TYPE_OPTIONS.find(
          (option) => option.value === filters.source_type,
        )?.label ?? filters.source_type;
      entries.push(`来源 ${label}`);
    }
    if (filters.data_origin) {
      entries.push(`数据来源 ${dataOriginFilterLabel(filters.data_origin)}`);
    }
    if (filters.q) entries.push(`关键词 ${filters.q}`);
    return entries.length > 0
      ? `当前筛选：${entries.join(" · ")}`
      : "当前筛选：全部词库（未设置筛选条件）";
  }, [categoryLineOptions, filters]);

  const items = itemsQuery.data?.items ?? [];
  const presetSourceItems = presetItemsQuery.data?.items ?? [];
  const presetFilteredItems = useMemo(
    () => applyPresetViewFilter(presetSourceItems, activePreset),
    [presetSourceItems, activePreset],
  );
  const presetGroups = useMemo(
    () => groupItemsForPreset(presetFilteredItems, activePreset),
    [presetFilteredItems, activePreset],
  );
  const presetGroupedByCountry = activePreset === "by_country";
  const presetGroupedByCategory = activePreset === "by_category";
  const presetListActive =
    activePreset !== "all" && !presetGroupedByCountry && !presetGroupedByCategory;
  const total = itemsQuery.data?.total ?? 0;
  const limit = 50;
  const offset = filters.offset ?? 0;
  const currentPage = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const tabs = useMemo(
    () => [
      { id: "table", label: "全部词库", count: itemsQuery.data?.total },
      { id: "analytics", label: "覆盖缺口与平台分布" },
      {
        id: "candidates",
        label: "待筛选候选词",
        count: candidatesQuery.data?.total,
      },
    ],
    [itemsQuery.data?.total, candidatesQuery.data?.total],
  );

  return (
    <>
      <PageHeader
        title="Hashtag 词库"
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setImportResult(null);
                setImportError(null);
                setShowImport(true);
              }}
            >
              <Icon icon={Upload} size={14} />
              导入 Excel
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setExportFeedback(null);
                setExportError(null);
                setShowExport(true);
              }}
            >
              <Icon icon={Download} size={14} />
              导出标准 Excel
            </Button>
            <div ref={chooserRef} className="relative">
              <Button
                type="button"
                variant="primary"
                size="sm"
                aria-haspopup="menu"
                aria-expanded={chooserOpen}
                aria-controls="add-tag-menu"
                onClick={() => setChooserOpen((previous) => !previous)}
              >
                <Icon icon={Plus} size={14} />
                添加 / 挖掘标签
              </Button>
              {chooserOpen ? (
                <div
                  id="add-tag-menu"
                  role="menu"
                  aria-label="添加或挖掘标签"
                  className="absolute right-0 top-full z-30 mt-1.5 flex w-56 flex-col gap-0.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-1 shadow-[var(--shadow-panel)]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] leading-[18px] text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
                    onClick={openBatchModal}
                  >
                    手动批量添加标签
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] leading-[18px] text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
                    onClick={openExploreModal}
                  >
                    从产品档案挖掘
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-left text-[13px] leading-[18px] text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
                    onClick={openSeoImportModal}
                  >
                    从 SEO 词表生成标签
                  </button>
                </div>
              ) : null}
            </div>
          </>
        }
      />

      <section aria-label="Hashtag 词库核心指标">
        <InlineMetricSummary items={metricTiles} />
      </section>

      {metaQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(metaQuery.error)}
          title="词库配置读取失败"
          description="读取失败时不展示伪造枚举与默认口径；这不代表当前工作区没有数据。"
          details={getErrorMessage(metaQuery.error)}
          onRetry={() => void metaQuery.refetch()}
        />
      ) : null}

      <HorizontalTabs
        tabs={tabs}
        value={activeTab}
        onChange={handleTabChange}
        ariaLabel="Hashtag 词库视图切换"
      />

      {activeTab === "table" ? (
        <section
          role="tabpanel"
          id="tabpanel-table"
          aria-labelledby="tab-table"
          className="flex flex-col gap-4"
        >
          <div className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
              <InputField
                label="关键词搜索"
                value={qInput}
                placeholder="输入 #StillenMama 或 吸奶器"
                onChange={(event) => setQInput(event.target.value)}
              />
              <SelectField
                label="国家"
                value={filters.country_code ?? ""}
                onChange={(value) => updateFilter("country_code", value)}
                options={countryOptions}
                placeholder="全部国家"
              />
              <SelectField
                label="平台"
                value={filters.platform ?? ""}
                onChange={(value) => updateFilter("platform", value)}
                options={platformOptions}
                placeholder="全部平台"
              />
              <SelectField
                label="母婴品类"
                value={filters.applicable_category ?? ""}
                onChange={(value) =>
                  updateFilter("applicable_category", value)
                }
                options={categoryOptions}
                placeholder="全部品类"
              />
              <SelectField
                label="优先级 P0~P3"
                value={filters.usage_priority ?? ""}
                onChange={(value) => updateFilter("usage_priority", value)}
                options={priorityOptions}
                placeholder="全部优先级"
              />
              <SelectField
                label="营销渠道"
                value={filters.marketing_channel ?? ""}
                onChange={(value) => updateFilter("marketing_channel", value)}
                options={channelOptions}
                placeholder="全部渠道"
              />
              <SelectField
                label="数据来源"
                value={filters.data_origin ?? ""}
                onChange={(value) => updateFilter("data_origin", value)}
                options={DATA_ORIGIN_FILTER_OPTIONS}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handleCopyPackage}
                  disabled={copyBusy}
                >
                  <Icon icon={copyBusy ? RefreshCw : Copy} size={14} />
                  {copyBusy ? "正在复制" : "复制当前筛选 Hashtag"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleCopyGuidePackage}
                  disabled={guideCopyBusy}
                >
                  <Icon icon={guideCopyBusy ? RefreshCw : Check} size={14} />
                  {guideCopyBusy ? "正在生成" : "复制双份内容（纯标签串 + 分层指南）"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={resetFilters}
                >
                  <Icon icon={RotateCcw} size={14} />
                  重置
                </Button>
                <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                  复制时自动排除不建议使用，按优先级、相关性、热度排序
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                  视图：
                </span>
                <div
                  role="group"
                  aria-label="视图列数切换"
                  className="inline-flex items-center gap-0.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={viewMode === "compact"}
                    onClick={() => setViewMode("compact")}
                    className={
                      viewMode === "compact"
                        ? "rounded-[4px] bg-[var(--brand-primary)] px-2.5 py-1 text-[12px] leading-[18px] font-medium text-[var(--text-inverse)]"
                        : "rounded-[4px] px-2.5 py-1 text-[12px] leading-[18px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }
                  >
                    精简 8 列
                  </button>
                  <button
                    type="button"
                    aria-pressed={viewMode === "full"}
                    onClick={() => setViewMode("full")}
                    className={
                      viewMode === "full"
                        ? "rounded-[4px] bg-[var(--brand-primary)] px-2.5 py-1 text-[12px] leading-[18px] font-medium text-[var(--text-inverse)]"
                        : "rounded-[4px] px-2.5 py-1 text-[12px] leading-[18px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }
                  >
                    完整 15 列
                  </button>
                </div>
                <CheckboxChip
                  label="导出含 SEO 扩展列（19 列）"
                  checked={exportIncludeSeoCols}
                  onChange={setExportIncludeSeoCols}
                  title="勾选后导出文件追加 SEO 扩展列"
                />
              </div>
            </div>

            <details className="text-[12px] leading-[18px]">
              <summary className="cursor-pointer text-[var(--text-secondary)]">
                更多筛选条件
              </summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
                <SelectField
                  label="语种"
                  value={filters.locale ?? ""}
                  onChange={(value) => updateFilter("locale", value)}
                  options={localeOptions}
                  placeholder="全部语种"
                />
                <SelectField
                  label="品类线"
                  value={filters.category_line ?? ""}
                  onChange={(value) => updateFilter("category_line", value)}
                  options={categoryLineOptions}
                  placeholder="全部品类线"
                />
                <SelectField
                  label="标签类型"
                  value={filters.tag_type ?? ""}
                  onChange={(value) => updateFilter("tag_type", value)}
                  options={tagTypeOptions}
                  placeholder="全部标签类型"
                />
                <SelectField
                  label="热度趋势"
                  value={filters.heat_trend ?? ""}
                  onChange={(value) => updateFilter("heat_trend", value)}
                  options={trendOptions}
                  placeholder="全部趋势"
                />
                <SelectField
                  label="话题量统计口径"
                  value={filters.stat_caliber ?? ""}
                  onChange={(value) => updateFilter("stat_caliber", value)}
                  options={caliberOptions}
                  placeholder="全部统计口径"
                />
                <SelectField
                  label="目标人群"
                  value={filters.target_audience ?? ""}
                  onChange={(value) => updateFilter("target_audience", value)}
                  options={audienceOptions}
                  placeholder="全部目标人群"
                />
                <SelectField
                  label="相关性"
                  value={filters.relevance_level ?? ""}
                  onChange={(value) => updateFilter("relevance_level", value)}
                  options={relevanceOptions}
                  placeholder="全部相关性"
                />
                <SelectField
                  label="监测状态"
                  value={filters.status ?? ""}
                  onChange={(value) => updateFilter("status", value)}
                  options={statusOptions}
                  placeholder="全部状态"
                />
                <SelectField
                  label="新鲜度"
                  value={filters.freshness_status ?? ""}
                  onChange={(value) =>
                    updateFilter("freshness_status", value)
                  }
                  options={FRESHNESS_FILTER_OPTIONS}
                  placeholder="全部新鲜度"
                />
                <SelectField
                  label="来源类型"
                  value={filters.source_type ?? ""}
                  onChange={(value) => updateFilter("source_type", value)}
                  options={SOURCE_TYPE_OPTIONS}
                  placeholder="全部来源"
                />
                <SelectField
                  label="排序方式"
                  value={filters.sort ?? "priority_desc"}
                  onChange={(value) => updateFilter("sort", value)}
                  options={SORT_OPTIONS}
                />
              </div>
            </details>

            {copyFeedback ? (
              <p
                role="status"
                className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1.5 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
              >
                {copyFeedback}
              </p>
            ) : null}
            {copyError ? (
              <p
                role="alert"
                className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-1.5 text-[12px] leading-[18px] text-[var(--danger-fg)]"
              >
                {copyError}
              </p>
            ) : null}
            {guideCopyFeedback ? (
              <p
                role="status"
                className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1.5 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
              >
                {guideCopyFeedback}
              </p>
            ) : null}
            {guideCopyError ? (
              <p
                role="alert"
                className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-1.5 text-[12px] leading-[18px] text-[var(--danger-fg)]"
              >
                {guideCopyError}
              </p>
            ) : null}
          </div>

          <PresetViewBar activePreset={activePreset} onPick={handlePresetChange} />

          {groupCopyFeedback ? (
            <p
              role="status"
              className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1.5 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
            >
              {groupCopyFeedback}
            </p>
          ) : null}

          {presetListActive ? (
            <div
              aria-label="快捷视图结果"
              className="flex flex-col gap-3"
            >
              {presetItemsQuery.isLoading ? (
                <D10StateBoundary
                  state="loading"
                  title="正在读取快捷视图词条"
                  description="正在按当前快捷视图加载词条，请稍候。"
                />
              ) : null}
              {presetItemsQuery.isError ? (
                <D10StateBoundary
                  state={mapApiErrorToD10State(presetItemsQuery.error)}
                  title="快捷视图读取失败"
                  description="无法读取词条列表；这不代表当前工作区没有数据。"
                  details={getErrorMessage(presetItemsQuery.error)}
                  onRetry={() => void presetItemsQuery.refetch()}
                />
              ) : null}
              {!presetItemsQuery.isLoading &&
              !presetItemsQuery.isError &&
              presetFilteredItems.length === 0 ? (
                <D10StateBoundary
                  state="empty"
                  title="当前快捷视图暂无词条"
                  description="可切回总览视图，或调整筛选条件后再试。"
                  actionLabel="切回总览视图"
                  onAction={() => handlePresetChange("all")}
                />
              ) : null}
              {presetFilteredItems.length > 0 ? (
                <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]">
                  <p className="border-b border-[var(--border-hairline)] px-3 py-2 text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
                    共 {presetFilteredItems.length} 条词条
                  </p>
                  <PresetItemRows
                    items={presetFilteredItems}
                    openDrawer={openDrawer}
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {presetGroupedByCountry || presetGroupedByCategory ? (
            <div
              aria-label="分组视图结果"
              className="flex flex-col gap-3"
            >
              {presetItemsQuery.isLoading ? (
                <D10StateBoundary
                  state="loading"
                  title="正在读取分组词条"
                  description="正在按当前分组视图加载词条，请稍候。"
                />
              ) : null}
              {presetItemsQuery.isError ? (
                <D10StateBoundary
                  state={mapApiErrorToD10State(presetItemsQuery.error)}
                  title="分组视图读取失败"
                  description="无法读取词条列表；这不代表当前工作区没有数据。"
                  details={getErrorMessage(presetItemsQuery.error)}
                  onRetry={() => void presetItemsQuery.refetch()}
                />
              ) : null}
              {!presetItemsQuery.isLoading &&
              !presetItemsQuery.isError &&
              presetFilteredItems.length === 0 ? (
                <D10StateBoundary
                  state="empty"
                  title="当前分组视图暂无词条"
                  description="可切回总览视图，或调整筛选条件后再试。"
                  actionLabel="切回总览视图"
                  onAction={() => handlePresetChange("all")}
                />
              ) : null}
              {presetGroups.map((group) => (
                <PresetGroupSection
                  key={group.key}
                  groupKey={group.key}
                  title={
                    presetGroupedByCountry
                      ? countryDisplay(group.title)
                      : group.title
                  }
                  priorityLabel={
                    presetGroupedByCountry
                      ? null
                      : ((group as { productLinePriority?: string })
                          .productLinePriority ?? null)
                  }
                  totalCount={group.totalCount}
                  mustUseCount={group.mustUseCount}
                  mustUseHashtags={group.mustUseHashtags}
                  items={group.items}
                  copyBusy={groupCopyBusyKey === group.key}
                  copyFeedback={groupCopyFeedback}
                  onCopy={() =>
                    void handleCopyGroupHashtags(
                      presetGroupedByCountry
                        ? countryDisplay(group.title)
                        : group.title,
                      group.mustUseHashtags,
                    )
                  }
                  openDrawer={openDrawer}
                />
              ))}
            </div>
          ) : null}

          {itemsQuery.isLoading && activePreset === "all" ? (
            <D10StateBoundary
              state="loading"
              title="正在读取 Hashtag 词库"
              description="正在按当前筛选条件加载词条，请稍候。"
            />
          ) : null}

          {itemsQuery.isError && activePreset === "all" ? (
            <D10StateBoundary
              state={mapApiErrorToD10State(itemsQuery.error)}
              title="词库读取失败"
              description="无法读取词条列表；这不代表当前工作区没有数据。"
              details={getErrorMessage(itemsQuery.error)}
              onRetry={() => void itemsQuery.refetch()}
            />
          ) : null}

          {!itemsQuery.isLoading && !itemsQuery.isError && items.length === 0 ? (
            <D10StateBoundary
              state="empty"
              title="当前筛选条件下暂无 Hashtag 词条"
              description="可重置筛选、手动批量添加标签、导入 Excel 底表，或从产品档案挖掘新话题。"
              actionLabel="重置筛选"
              onAction={resetFilters}
            />
          ) : null}

          {!itemsQuery.isError && items.length > 0 && activePreset === "all" ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
                <p className="tabular-nums">
                  共 {total} 条 · 第 {currentPage} / {totalPages} 页 · 每页{" "}
                  {limit} 条
                </p>
                <p>点击任意行查看词条详情与编辑属性。</p>
              </div>

              <div className="overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]">
                {viewMode === "compact" ? (
                  <table className="w-full min-w-[960px] border-collapse text-left text-[13px] leading-[20px]">
                    <caption className="sr-only">
                      Hashtag 词库精简 8 列视图
                    </caption>
                    <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
                      <tr>
                        {COMPACT_COLUMNS.map((column) => (
                          <th
                            key={column.key}
                            scope="col"
                            className="whitespace-nowrap px-4 py-3 font-medium"
                          >
                            {column.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item) => (
                        <tr
                          key={item.id}
                          tabIndex={0}
                          onClick={() => openDrawer(item)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              openDrawer(item);
                            }
                          }}
                          className="cursor-pointer border-t border-[var(--border-hairline)] align-middle hover:bg-[var(--surface-secondary)]"
                        >
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                                {formatHashtag(
                                  item.hashtag_display ?? item.keyword,
                                )}
                              </span>
                              {isLiveItem(item) ? (
                                <StatusBadge
                                  variant={dataOriginBadgeVariant(
                                    resolveDataOrigin(item),
                                  )}
                                >
                                  实时
                                </StatusBadge>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span className="text-[var(--text-secondary)]">
                              {formatMeaning(item.meaning_zh)}
                            </span>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-[var(--text-secondary)]">
                            {countryDisplay(resolveCountry(item))} ·{" "}
                            {toPlatformShortCode(item.platform)}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap tabular-nums font-medium text-[var(--text-primary)]">
                            {formatVolumeWithUnit(item)}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span
                              className={trendTextClass(
                                resolveHeatTrend(item),
                              )}
                            >
                              {resolveHeatTrend(item)}
                            </span>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <StatusBadge
                              variant={priorityBadgeVariant(
                                resolveUsagePriority(item),
                              )}
                            >
                              {resolveUsagePriority(item)}
                            </StatusBadge>
                          </td>
                          <td className="px-4 py-3 text-[var(--text-secondary)]">
                            {formatChannelList(item.marketing_channels)}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  router.push(`/briefs?item_id=${item.id}`);
                                }}
                              >
                                写选题
                              </Button>
                              <Button
                                type="button"
                                variant="tertiary"
                                size="sm"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  openDrawer(item);
                                }}
                              >
                                详情
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full min-w-[1760px] border-collapse text-left text-[12px] leading-[18px]">
                    <caption className="sr-only">
                      《欧洲社媒 Hashtag 地图》完整 15 列视图
                    </caption>
                    <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
                      <tr>
                        {HASHTAG_COLUMNS.map((column) => (
                          <th
                            key={column.key}
                            scope="col"
                            className="whitespace-nowrap px-3 py-3 font-medium"
                          >
                            {column.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item) => (
                        <tr
                          key={item.id}
                          tabIndex={0}
                          onClick={() => openDrawer(item)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              openDrawer(item);
                            }
                          }}
                          className="cursor-pointer border-t border-[var(--border-hairline)] align-top hover:bg-[var(--surface-secondary)]"
                        >
                          {HASHTAG_COLUMNS.map((column) => (
                            <td
                              key={`${item.id}-${column.key}`}
                              className="px-3 py-3 whitespace-nowrap"
                            >
                              {column.key === "hashtag" ? (
                                <div className="flex items-center gap-2">
                                  {renderFullCell(item, column.key)}
                                  <StatusBadge
                                    variant={dataOriginBadgeVariant(
                                      resolveDataOrigin(item),
                                    )}
                                  >
                                    {formatDataOrigin(
                                      resolveDataOrigin(item),
                                    )}
                                  </StatusBadge>
                                </div>
                              ) : (
                                renderFullCell(item, column.key)
                              )}
                            </td>
                          ))}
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
                    onClick={() =>
                      setFilters((previous) => ({
                        ...previous,
                        offset: Math.max(0, (previous.offset ?? 0) - limit),
                      }))
                    }
                  >
                    上一页
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={offset + limit >= total}
                    onClick={() =>
                      setFilters((previous) => ({
                        ...previous,
                        offset: (previous.offset ?? 0) + limit,
                      }))
                    }
                  >
                    下一页
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {activeTab === "analytics" ? (
        <section
          role="tabpanel"
          id="tabpanel-analytics"
          aria-labelledby="tab-analytics"
        >
          <AnalyticsPanel
            analytics={analyticsQuery.data}
            meta={meta}
            loading={analyticsQuery.isLoading}
            error={analyticsQuery.error}
            onRetry={() => void analyticsQuery.refetch()}
            onOpenExplore={(countryCode, category) =>
              setExploreState({
                open: true,
                countryCode,
                category,
              })
            }
            onOpenSeoImport={openSeoImportForCell}
          />
        </section>
      ) : null}

      {activeTab === "candidates" ? (
        <section
          role="tabpanel"
          id="tabpanel-candidates"
          aria-labelledby="tab-candidates"
        >
          <CandidatePool
            meta={meta}
            candidates={candidatesQuery.data?.items ?? []}
            total={candidatesQuery.data?.total ?? 0}
            loading={candidatesQuery.isLoading}
            error={candidatesQuery.error}
            onRetry={() => void candidatesQuery.refetch()}
            onClassified={invalidateAll}
            onOpenDrawer={openDrawer}
          />
        </section>
      ) : null}

      <HashtagDrawer
        item={drawerItem}
        meta={meta}
        saving={saveItemMutation.isPending}
        refreshing={refreshItemMutation.isPending}
        feedback={drawerFeedback}
        errorText={drawerError}
        onClose={() => setDrawerItem(null)}
        onSave={(item, payload) =>
          saveItemMutation.mutate({ itemId: item.id, payload })
        }
        onRefresh={(item) => {
          setDrawerFeedback(null);
          setDrawerError(null);
          refreshItemMutation.mutate(item.id);
        }}
        onCreateBrief={(item) => {
          setDrawerItem(null);
          router.push(`/briefs?item_id=${item.id}`);
        }}
      />

      <KeywordBatchModal
        open={showBatch}
        meta={meta}
        submitting={keywordBatchMutation.isPending}
        result={batchResult}
        feedback={batchFeedback}
        errorText={batchError}
        onClose={() => setShowBatch(false)}
        onSubmit={(payload) => keywordBatchMutation.mutate(payload)}
      />

      <ImportModal
        open={showImport}
        onClose={() => setShowImport(false)}
        importing={importMutation.isPending}
        result={importResult}
        errorText={importError}
        onImport={(file, cleanExamplePrefix) =>
          importMutation.mutate({ file, cleanExamplePrefix })
        }
      />

      <ExportModal
        open={showExport}
        meta={meta}
        filterSummary={activeFilterSummary}
        exportingFormat={exportingFormat}
        feedback={exportFeedback}
        errorText={exportError}
        onClose={() => setShowExport(false)}
        onExport={(format) => void handleExport(format)}
      />

      <ExploreModal
        open={exploreState.open}
        meta={meta}
        initialCountry={exploreState.countryCode ?? null}
        initialCategory={exploreState.category ?? null}
        initialProfileId={exploreState.profileId ?? null}
        onClose={() =>
          setExploreState((previous) => ({ ...previous, open: false }))
        }
        onViewInRadar={handleExploreViewInRadar}
      />

      <SeoImportModal
        open={showSeoImport}
        onClose={() => setShowSeoImport(false)}
        onCommitted={() => {
          invalidateAll();
        }}
        initialCountry={seoImportPrefill.country}
        initialProductLine={seoImportPrefill.productLine}
      />
    </>
  );
}

export default function TopicRadarPage() {
  return (
    <Suspense
      fallback={
        <section
          aria-busy="true"
          aria-live="polite"
          className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-4"
        >
          <p className="text-[14px] leading-[22px] font-semibold text-[var(--text-primary)]">
            正在加载 Hashtag 词库
          </p>
          <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">
            正在准备全部词库、覆盖缺口与候选词视图。
          </p>
        </section>
      }
    >
      <TopicRadarPageContent />
    </Suspense>
  );
}
