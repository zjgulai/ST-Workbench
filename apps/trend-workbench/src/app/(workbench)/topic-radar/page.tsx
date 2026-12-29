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
  ChevronDown,
  ChevronRight,
  Copy,
  RefreshCw,
} from "lucide-react";
import {
  applyTopicRadarBotMutations,
  buildTopicRadarItemQuery,
  downloadTopicRadarExport,
  downloadV5CandidatePoolXlsx,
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
  type RefreshItemResponse,
  type SubmissionResponse,
  type TopicRadarItem,
  type TopicRadarItemFilters,
  type TopicRadarItemList,
} from "@/lib/api/topic-radar";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import {
  APPLICABLE_CATEGORY_OPTIONS,
  COUNTRY_PRESET_VIEWS,
  DATA_ORIGIN_FILTER_OPTIONS,
  FRESHNESS_FILTER_OPTIONS,
  HEAT_TRENDS,
  MARKETING_CHANNELS,
  RELEVANCE_LEVELS,
  STAT_CALIBERS,
  TAG_TYPES,
  TARGET_AUDIENCE_OPTIONS,
  USAGE_PRIORITIES,
  WORKING_MOMS_SCENE_TAG,
  applyPresetViewFilter,
  buildHashtagClipboardText,
  buildHashtagGuideClipboardText,
  buildTopicRadarViewSearch,
  countryDisplay,
  extractInitialFiltersFromSearch,
  extractPresetFromSearch,
  extractSeoImportActionFromSearch,
  formatDataOrigin,
  formatDiscoveryTrack,
  formatHashtag,
  formatMeaning,
  formatPrimaryVolume,
  formatStatusLabel,
  groupItemsForPreset,
  heatDeltaText,
  metaCountryOptions,
  metaOptionList,
  normalizeTopicRadarTab,
  platformDisplay,
  priorityBadgeVariant,
  resolveCountry,
  resolveHeatTrend,
  resolveStatCaliber,
  resolveUsagePriority,
  selectHashtagPackageItems,
  stripActionFromSearch,
  toPlatformShortCode,
  trendBadgeVariant,
  withPresetInSearch,
  type TopicRadarTab,
} from "@/lib/topic-radar";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import { PageHeader } from "@/components/ui/page-header";
import { SpringSegmentedTabs } from "@/components/ui/SpringSegmentedTabs";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import {
  AnalyticsPanel,
  type AnalyticsSeoImportPrefill,
} from "@/components/topic-radar/analytics-panel";
import { CandidatePool } from "@/components/topic-radar/candidate-pool";
import { ExploreModal } from "@/components/topic-radar/explore-modal";
import { HashtagDrawer } from "@/components/topic-radar/hashtag-drawer";
import {
  ExportModal,
  ImportModal,
} from "@/components/topic-radar/import-export-modals";
import { KeywordBatchModal } from "@/components/topic-radar/keyword-batch-modal";
import {
  SeoImportModal,
  type SeoImportModalMode,
} from "@/components/topic-radar/seo-import-modal";
import { SocialExpandModal } from "@/components/topic-radar/social-expand-modal";
import {
  TopicRadarFilters,
  type TableViewMode,
} from "@/components/topic-radar/topic-radar-filters";
import {
  TopicRadarMainTable,
  type VolumeDeltaEntry,
} from "@/components/topic-radar/topic-radar-main-table";
import { nextTableSortState } from "@/lib/interaction/table-sort";

const DEFAULT_FILTERS: TopicRadarItemFilters = {
  limit: 50,
  offset: 0,
};

const SOURCE_TYPE_LABELS_MAP: Readonly<Record<string, string>> = {
  profile_exploration: "产品档案挖掘",
  direct_input: "原生词直接录入",
  manual: "手工录入",
  import: "底表导入",
};

function stripViewAndActionSearchParams(search: string): string {
  const params = new URLSearchParams(search);
  params.delete("view");
  params.delete("tab");
  params.delete("preset");
  params.delete("action");
  return params.toString();
}

function isLiveItem(item: TopicRadarItem): boolean {
  return (item.data_origin ?? "").trim().startsWith("live_");
}

function formatVolumeWithUnit(item: TopicRadarItem): string {
  const caliber = resolveStatCaliber(item);
  if (caliber === "不可获取") return "不可获取";
  const base = formatPrimaryVolume(item);
  if (base === "未测") return "待采集";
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

function hasAnyUserFilter(filters: TopicRadarItemFilters): boolean {
  const filterKeys: (keyof TopicRadarItemFilters)[] = [
    "q",
    "locale",
    "platform",
    "category_line",
    "word_type",
    "status",
    "profile_id",
    "country_code",
    "stat_caliber",
    "tag_type",
    "applicable_category",
    "target_audience",
    "relevance_level",
    "usage_priority",
    "marketing_channel",
    "heat_trend",
    "source_type",
    "freshness_status",
    "data_origin",
    "product_line",
    "scene_tag",
    "discovery_track",
    "reference_market",
    "source_search_keyword",
  ];
  if (typeof filters.needs_market_variant === "boolean") return true;
  return filterKeys.some((key) => {
    const val = filters[key];
    return typeof val === "string" && val.trim().length > 0;
  });
}

function resolveRefreshVolumeDelta(outcome: RefreshItemResponse): number | null {
  const loose = outcome as RefreshItemResponse & {
    previous_primary_volume?: number | null;
    volume_delta?: number | null;
  };
  if (
    typeof loose.volume_delta === "number" &&
    Number.isFinite(loose.volume_delta)
  ) {
    return loose.volume_delta;
  }
  const prev = loose.previous_primary_volume;
  const next = outcome.item?.primary_volume;
  if (
    typeof prev === "number" &&
    Number.isFinite(prev) &&
    typeof next === "number" &&
    Number.isFinite(next)
  ) {
    return next - prev;
  }
  return null;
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
            className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-left text-[13px] leading-[20px] transition-colors duration-[120ms] hover:bg-[var(--bg-subtle)]"
          >
            <span className="font-mono text-[13px] font-semibold text-[var(--text-primary)]">
              {sanitizeDisplayText(
                formatHashtag(item.hashtag_display ?? item.keyword),
              )}
            </span>
            {isLiveItem(item) ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--success-fg)]">
                <span
                  aria-hidden="true"
                  className="status-dot"
                  style={{ backgroundColor: "var(--dot-healthy)" }}
                />
                实时
              </span>
            ) : null}
            <span className="min-w-[12rem] flex-1 text-[var(--text-secondary)]">
              {sanitizeDisplayText(formatMeaning(item.meaning_zh))}
            </span>
            <span className="text-[12px] text-[var(--text-muted)]">
              {countryDisplay(resolveCountry(item))} ·{" "}
              {toPlatformShortCode(item.platform)}
            </span>
            <span className="tabular-nums font-medium text-[var(--text-primary)]">
              {formatVolumeWithUnit(item)}
            </span>
            <span className={trendTextClass(resolveHeatTrend(item))}>
              {sanitizeDisplayText(resolveHeatTrend(item))}
            </span>
            <StatusBadge
              variant={priorityBadgeVariant(resolveUsagePriority(item))}
            >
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
      className="powertools-card overflow-hidden"
    >
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((previous) => !previous)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <Icon icon={expanded ? ChevronDown : ChevronRight} size={14} />
          <span className="text-[13px] leading-[20px] font-semibold text-[var(--text-primary)]">
            {sanitizeDisplayText(title)}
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
          className="px-4 pb-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
        >
          {sanitizeDisplayText(copyFeedback)}
        </p>
      ) : null}
      {expanded ? (
        <div className="border-t border-[var(--border-subtle)]">
          {mustUseHashtags.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 bg-[var(--bg-subtle)] px-4 py-2.5">
              {mustUseHashtags.map((tag, index) => (
                <span
                  key={`${groupKey}-${index}`}
                  className="rounded-full bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[12px] leading-[18px] text-[var(--text-primary)]"
                >
                  {sanitizeDisplayText(tag)}
                </span>
              ))}
            </div>
          ) : null}
          {items.length > 0 ? (
            <PresetItemRows items={items} openDrawer={openDrawer} />
          ) : (
            <p className="px-4 py-3 text-[12px] leading-[18px] text-[var(--text-muted)]">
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
  const ioMenuRef = useRef<HTMLDivElement | null>(null);
  const pulseCounterRef = useRef(0);

  const [initialState] = useState(() => {
    const parsed = extractInitialFiltersFromSearch(searchKey);
    const seoAction = extractSeoImportActionFromSearch(searchKey);
    return {
      tab: parsed.tab ?? ("table" as TopicRadarTab),
      preset: parsed.preset,
      filters:
        Object.keys(parsed.filters).length > 0
          ? { ...DEFAULT_FILTERS, ...parsed.filters, offset: 0 }
          : DEFAULT_FILTERS,
      qInput: parsed.filters.q ?? "",
      seoAction,
    };
  });

  const [activeTab, setActiveTab] = useState<TopicRadarTab>(initialState.tab);
  const [filters, setFilters] = useState<TopicRadarItemFilters>(
    initialState.filters,
  );
  const [qInput, setQInput] = useState(initialState.qInput);
  const [viewMode, setViewMode] = useState<TableViewMode>("compact");
  const [chooserOpen, setChooserOpen] = useState(false);
  const [ioMenuOpen, setIoMenuOpen] = useState(false);
  const [activePreset, setActivePreset] = useState<string>(initialState.preset);
  const [candidateLimit, setCandidateLimit] = useState<25 | 50>(25);
  const [candidateOffset, setCandidateOffset] = useState(0);
  const [candidateQ, setCandidateQ] = useState("");
  const [debouncedCandidateQ, setDebouncedCandidateQ] = useState("");
  const appliedSearchKeyRef = useRef<string>(searchKey);
  const appliedFilterKeyRef = useRef<string>(
    stripViewAndActionSearchParams(searchKey),
  );

  const [copyBusy, setCopyBusy] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [guideCopyBusy, setGuideCopyBusy] = useState(false);
  const [guideCopyFeedback, setGuideCopyFeedback] = useState<string | null>(
    null,
  );
  const [guideCopyError, setGuideCopyError] = useState<string | null>(null);
  const [groupCopyBusyKey, setGroupCopyBusyKey] = useState<string | null>(null);
  const [groupCopyFeedback, setGroupCopyFeedback] = useState<string | null>(
    null,
  );

  const [drawerItem, setDrawerItem] = useState<TopicRadarItem | null>(null);
  const [drawerFeedback, setDrawerFeedback] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [refreshingItemId, setRefreshingItemId] = useState<string | null>(null);
  const [savingPriorityItemId, setSavingPriorityItemId] = useState<
    string | null
  >(null);
  const [volumeDeltas, setVolumeDeltas] = useState<
    Record<string, VolumeDeltaEntry>
  >({});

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
  const [exportingV5Wide, setExportingV5Wide] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportIncludeSeoCols, setExportIncludeSeoCols] = useState(false);

  const [exploreState, setExploreState] = useState<{
    open: boolean;
    countryCode?: string;
    category?: string;
    profileId?: string;
  }>({ open: false });

  const [showSeoImport, setShowSeoImport] = useState(
    initialState.seoAction.open,
  );
  const [seoImportMode, setSeoImportMode] = useState<SeoImportModalMode>(
    initialState.seoAction.open ? "seo" : "social",
  );
  const [showSocialExpand, setShowSocialExpand] = useState(false);
  const [verifyingLocal, setVerifyingLocal] = useState(false);
  const [seoImportPrefill, setSeoImportPrefill] = useState<{
    countryCode?: string;
    productLine?: string;
  }>({
    countryCode: initialState.seoAction.countryCode,
    productLine: initialState.seoAction.productLine,
  });

  const [recentlyAddedNotice, setRecentlyAddedNotice] = useState<string | null>(
    null,
  );

  const invalidateAll = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["topic-radar"] });
    void queryClient.invalidateQueries({ queryKey: ["overview-probes"] });
  }, [queryClient]);

  const replaceSearch = useCallback(
    (nextSearch: string) => {
      const nextQuery = nextSearch.startsWith("?")
        ? nextSearch.slice(1)
        : nextSearch;
      if (nextQuery === searchKey) return;
      appliedSearchKeyRef.current = nextQuery;
      const basePath =
        pathname && pathname.length > 0 ? pathname : "/topic-radar";
      router.replace(
        nextQuery.length > 0 ? `${basePath}?${nextQuery}` : basePath,
        { scroll: false },
      );
    },
    [pathname, router, searchKey],
  );

  const syncTabToUrl = useCallback(
    (nextTab: TopicRadarTab) => {
      replaceSearch(buildTopicRadarViewSearch(searchKey, nextTab));
    },
    [replaceSearch, searchKey],
  );

  const handleCloseSeoImport = useCallback(() => {
    setShowSeoImport(false);
    const params = new URLSearchParams(searchKey);
    if (params.has("action")) {
      replaceSearch(stripActionFromSearch(searchKey));
    }
  }, [replaceSearch, searchKey]);

  useEffect(() => {
    if (appliedSearchKeyRef.current === searchKey) return;
    appliedSearchKeyRef.current = searchKey;
    const parsed = extractInitialFiltersFromSearch(searchKey);
    setActiveTab(parsed.tab ?? "table");
    setActivePreset(extractPresetFromSearch(searchKey));
    const filterKey = stripViewAndActionSearchParams(searchKey);
    if (appliedFilterKeyRef.current !== filterKey) {
      appliedFilterKeyRef.current = filterKey;
      setFilters({ ...DEFAULT_FILTERS, ...parsed.filters, offset: 0 });
      setQInput(parsed.filters.q ?? "");
    }
    const seoAction = extractSeoImportActionFromSearch(searchKey);
    if (seoAction.open) {
      setSeoImportPrefill({
        countryCode: seoAction.countryCode,
        productLine: seoAction.productLine,
      });
      setSeoImportMode("seo");
      setShowSeoImport(true);
    }
  }, [searchKey]);

  useEffect(() => {
    if (!chooserOpen && !ioMenuOpen) return;
    function handlePointerDown(event: MouseEvent): void {
      const target = event.target as Node;
      if (chooserOpen && chooserRef.current && !chooserRef.current.contains(target)) {
        setChooserOpen(false);
      }
      if (ioMenuOpen && ioMenuRef.current && !ioMenuRef.current.contains(target)) {
        setIoMenuOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setChooserOpen(false);
        setIoMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [chooserOpen, ioMenuOpen]);

  useEffect(() => {
    const trimmed = candidateQ.trim();
    const timer = window.setTimeout(() => {
      setDebouncedCandidateQ(trimmed);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [candidateQ]);

  const handleCandidateSearchChange = useCallback((value: string) => {
    setCandidateQ(value);
    setCandidateOffset(0);
  }, []);

  const handleCandidateLimitChange = useCallback((nextLimit: number) => {
    setCandidateLimit(nextLimit === 50 ? 50 : 25);
    setCandidateOffset(0);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((previous) => {
        if ((previous.q ?? "") === qInput) return previous;
        return { ...previous, q: qInput, offset: 0 };
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [qInput]);

  function handleTabChange(id: string): void {
    const nextTab = normalizeTopicRadarTab(id);
    if (!nextTab) return;
    setActiveTab(nextTab);
    syncTabToUrl(nextTab);
  }

  function handlePresetChange(nextPreset: string): void {
    setActivePreset(nextPreset);
    replaceSearch(withPresetInSearch(searchKey, nextPreset));
  }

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
    placeholderData: (previousData) => previousData,
  });

  const workspaceItemsQuery = useQuery({
    queryKey: ["topic-radar", "workspace-items"],
    queryFn: () => fetchTopicRadarItems({ limit: 500, sort: "priority_desc" }),
  });

  const presetSearchParams = useMemo(
    () => buildTopicRadarItemQuery({ ...filters, limit: 500, offset: 0 }),
    [filters],
  );
  const presetItemsQuery = useQuery({
    queryKey: ["topic-radar", "preset-items", presetSearchParams.toString()],
    queryFn: () => fetchTopicRadarItems({ ...filters, limit: 500, offset: 0 }),
    enabled: activePreset !== "all",
  });

  const analyticsQuery = useQuery({
    queryKey: ["topic-radar", "analytics", 3],
    queryFn: () => fetchTopicRadarAnalytics(3),
  });

  const candidatesQuery = useQuery({
    queryKey: [
      "topic-radar",
      "candidates",
      candidateLimit,
      candidateOffset,
      debouncedCandidateQ,
    ],
    queryFn: () =>
      fetchTopicRadarItems({
        status: "candidate",
        limit: candidateLimit,
        offset: candidateOffset,
        q: debouncedCandidateQ || undefined,
        sort: "updated_desc",
      }),
    placeholderData: (previousData) => previousData,
  });

  useEffect(() => {
    if (candidatesQuery.isFetching || candidatesQuery.isError) return;
    const data = candidatesQuery.data;
    if (!data) return;
    if (data.items.length === 0 && data.total > 0 && candidateOffset > 0) {
      const maxOffset = Math.max(
        0,
        Math.floor((data.total - 1) / candidateLimit) * candidateLimit,
      );
      if (maxOffset !== candidateOffset) {
        setCandidateOffset(maxOffset);
      }
    }
  }, [
    candidateLimit,
    candidateOffset,
    candidatesQuery.data,
    candidatesQuery.isError,
    candidatesQuery.isFetching,
  ]);

  const meta = metaQuery.data;

  const activeTotal =
    analyticsQuery.data?.topic_counts?.active_total ??
    workspaceItemsQuery.data?.topic_counts?.active_total ??
    analyticsQuery.data?.total ??
    workspaceItemsQuery.data?.total;
  const isStatsLoading =
    workspaceItemsQuery.isLoading || analyticsQuery.isLoading;

  const presetCounts = useMemo(() => {
    if (workspaceItemsQuery.isLoading) {
      return {} as Record<string, number | undefined>;
    }
    const source = workspaceItemsQuery.data?.items ?? [];
    const totalCount =
      workspaceItemsQuery.data?.topic_counts?.active_total ??
      workspaceItemsQuery.data?.total ??
      source.length;
    const counts: Record<string, number | undefined> = {
      all: totalCount,
      must_use: applyPresetViewFilter(source, "must_use").length,
      trending: applyPresetViewFilter(source, "trending").length,
      by_country: COUNTRY_PRESET_VIEWS.filter((code) => code !== "Global").length,
      by_category: 15,
    };
    for (const code of COUNTRY_PRESET_VIEWS) {
      counts[code] = applyPresetViewFilter(source, code).length;
    }
    return counts;
  }, [workspaceItemsQuery.data, workspaceItemsQuery.isLoading]);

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

  const inlinePriorityMutation = useMutation({
    mutationFn: ({
      itemId,
      nextPriority,
    }: {
      itemId: string;
      nextPriority: string;
    }) => updateTopicRadarItem(itemId, { usage_priority: nextPriority }),
    onMutate: async ({ itemId, nextPriority }) => {
      setSavingPriorityItemId(itemId);
      const listKey = ["topic-radar", "items", itemQueryString] as const;
      await queryClient.cancelQueries({ queryKey: listKey });
      const previousList = queryClient.getQueryData<TopicRadarItemList>(listKey);
      if (previousList) {
        queryClient.setQueryData<TopicRadarItemList>(listKey, {
          ...previousList,
          items: previousList.items.map((entry) =>
            entry.id === itemId
              ? { ...entry, usage_priority: nextPriority }
              : entry,
          ),
        });
      }
      return { previousList, listKey };
    },
    onError: (_error, _variables, context) => {
      if (context?.previousList) {
        queryClient.setQueryData(context.listKey, context.previousList);
      }
    },
    onSettled: () => {
      setSavingPriorityItemId(null);
      invalidateAll();
    },
  });

  const refreshItemMutation = useMutation({
    mutationFn: (itemId: string) => refreshTopicRadarItem(itemId),
    onMutate: (itemId) => {
      setRefreshingItemId(itemId);
    },
    onSuccess: (outcome, itemId) => {
      const delta = resolveRefreshVolumeDelta(outcome);
      if (delta !== null && delta !== 0) {
        pulseCounterRef.current += 1;
        setVolumeDeltas((prev) => ({
          ...prev,
          [itemId]: { delta, pulseKey: pulseCounterRef.current },
        }));
      }
      if (drawerItem?.id === itemId) {
        setDrawerItem(outcome.item);
        setDrawerFeedback(
          `已完成刷新：热度变化 ${heatDeltaText(outcome.item.heat_delta)}，趋势 ${resolveHeatTrend(outcome.item)}`,
        );
        setDrawerError(null);
      }
      invalidateAll();
    },
    onError: (error, itemId) => {
      if (drawerItem?.id === itemId) {
        setDrawerError(getErrorMessage(error));
        setDrawerFeedback(null);
      }
    },
    onSettled: () => {
      setRefreshingItemId(null);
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
      if (data.items_created > 0 && hasAnyUserFilter(filters)) {
        setRecentlyAddedNotice(
          `已新增 ${data.items_created} 条词条，当前筛选条件可能隐藏了部分新增内容。`,
        );
      }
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
      if (data.imported > 0 && hasAnyUserFilter(filters)) {
        setRecentlyAddedNotice(
          `已导入 ${data.imported} 条词条，当前筛选条件可能隐藏了部分新导入内容。`,
        );
      }
      invalidateAll();
    },
    onError: (error) => {
      setImportError(getErrorMessage(error));
      setImportResult(null);
    },
  });

  function updateFilter(key: keyof TopicRadarItemFilters, value: string): void {
    setRecentlyAddedNotice(null);
    setFilters((previous) => {
      if (key === "sort") {
        return {
          ...previous,
          sort: value === "default" ? undefined : value,
          sort_by: undefined,
          sort_dir: undefined,
          offset: 0,
        };
      }
      return { ...previous, [key]: value, offset: 0 };
    });
  }

  function handleToggleSort(sortKey: string): void {
    setRecentlyAddedNotice(null);
    setFilters((previous) => {
      const next = nextTableSortState(
        { sortBy: previous.sort_by ?? "default", sortDir: previous.sort_dir },
        sortKey,
      );
      return {
        ...previous,
        sort: undefined,
        sort_by: next.sortBy === "default" ? undefined : next.sortBy,
        sort_dir: next.sortDir,
        offset: 0,
      };
    });
  }

  function resetFilters(): void {
    setQInput("");
    setFilters(DEFAULT_FILTERS);
    setRecentlyAddedNotice(null);
    setCopyFeedback(null);
    setCopyError(null);
    setActivePreset("all");
    replaceSearch(buildTopicRadarViewSearch("", activeTab));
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

  function openSeoImportModal(mode: SeoImportModalMode = "seo"): void {
    setChooserOpen(false);
    setSeoImportPrefill({});
    setSeoImportMode(mode);
    setShowSeoImport(true);
  }

  function openSeoImportForCell(prefill: AnalyticsSeoImportPrefill): void {
    setChooserOpen(false);
    setSeoImportPrefill({
      countryCode: prefill.countryCode,
      productLine: prefill.productLine,
    });
    setSeoImportMode("seo");
    setShowSeoImport(true);
  }

  function handleToggleWorkingMoms(): void {
    setRecentlyAddedNotice(null);
    setFilters((previous) => ({
      ...previous,
      scene_tag:
        previous.scene_tag === WORKING_MOMS_SCENE_TAG
          ? undefined
          : WORKING_MOMS_SCENE_TAG,
      offset: 0,
    }));
  }

  function handleToggleNeedsVariant(): void {
    setRecentlyAddedNotice(null);
    setFilters((previous) => ({
      ...previous,
      needs_market_variant:
        previous.needs_market_variant === true ? undefined : true,
      offset: 0,
    }));
  }

  async function handleExportV5Wide(): Promise<void> {
    setExportingV5Wide(true);
    setExportError(null);
    setExportFeedback(null);
    try {
      const outcome = await downloadV5CandidatePoolXlsx();
      setExportFeedback(
        `已导出 ${outcome.filename}（${outcome.byteLength} 字节）`,
      );
    } catch (error) {
      setExportError(getErrorMessage(error));
    } finally {
      setExportingV5Wide(false);
    }
  }

  async function handleVerifyLocalItem(item: TopicRadarItem): Promise<void> {
    setVerifyingLocal(true);
    setDrawerError(null);
    setDrawerFeedback(null);
    try {
      const response = await applyTopicRadarBotMutations({
        mutations: [
          {
            action: "approve_local_variant",
            hashtag: formatHashtag(item.hashtag_display ?? item.keyword),
            country_code: resolveCountry(item),
            platform: item.platform,
          },
        ],
        requested_by: "mc_workbench",
        source_channel: "mc_drawer",
      });
      const receipt = response.receipts[0];
      if (!receipt || !receipt.ok) {
        throw new Error(receipt?.message ?? "标记本地已核验失败，请稍后重试。");
      }
      setDrawerItem({
        ...item,
        status: "monitored",
        needs_market_variant: false,
        raw_metrics: {
          ...item.raw_metrics,
          local_validation_status: "当地业务方已校验转正",
        },
      });
      setDrawerFeedback("已标记为本地已核验，并转入重点监测。");
      invalidateAll();
    } catch (error) {
      setDrawerError(getErrorMessage(error));
    } finally {
      setVerifyingLocal(false);
    }
  }

  async function handleMarkNeedsVariantItem(
    item: TopicRadarItem,
  ): Promise<void> {
    setVerifyingLocal(true);
    setDrawerError(null);
    setDrawerFeedback(null);
    try {
      const updated = await updateTopicRadarItem(item.id, {
        status: "candidate",
      });
      setDrawerItem(updated);
      setDrawerFeedback(
        "已退回候选待筛队列供当地业务方复核（当前更新接口暂未开放独立当地校验标记直写）。",
      );
      invalidateAll();
    } catch (error) {
      setDrawerError(getErrorMessage(error));
    } finally {
      setVerifyingLocal(false);
    }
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
        setGuideCopyFeedback("当前筛选范围内没有可复制的标签（已排除不建议使用）");
        return;
      }
      const parts: string[] = [];
      if (plainText.length > 0) parts.push(plainText);
      if (guideText.length > 0) parts.push(guideText);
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
    setActivePreset("all");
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
    if (filters.product_line) entries.push(`品线 ${filters.product_line}`);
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
        SOURCE_TYPE_LABELS_MAP[filters.source_type] ?? filters.source_type;
      entries.push(`来源 ${label}`);
    }
    if (filters.data_origin) {
      entries.push(`数据来源 ${dataOriginFilterLabel(filters.data_origin)}`);
    }
    if (filters.scene_tag) {
      entries.push(
        `场景 ${filters.scene_tag === WORKING_MOMS_SCENE_TAG ? "职场妈妈" : filters.scene_tag}`,
      );
    }
    if (filters.discovery_track) {
      entries.push(`来源轨道 ${formatDiscoveryTrack(filters.discovery_track)}`);
    }
    if (filters.needs_market_variant === true) {
      entries.push("待当地校验");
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
    activePreset !== "all" &&
    !presetGroupedByCountry &&
    !presetGroupedByCategory;

  const total = itemsQuery.data?.total ?? 0;
  const limit = 50;
  const offset = filters.offset ?? 0;
  const currentPage = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const workspaceTotal =
    workspaceItemsQuery.data?.topic_counts?.active_total ??
    workspaceItemsQuery.data?.total ??
    0;
  const hiddenByFiltersBanner =
    recentlyAddedNotice ??
    (!itemsQuery.isLoading &&
    !itemsQuery.isError &&
    items.length === 0 &&
    hasAnyUserFilter(filters) &&
    workspaceTotal > 0
      ? `当前筛选条件下未命中词条（词库共 ${workspaceTotal} 条）。`
      : null);

  const candidateTotalCount =
    analyticsQuery.data?.topic_counts?.pending_candidate_count ??
    candidatesQuery.data?.total;
  const tableBadgeLoading =
    activeTotal === undefined && (isStatsLoading || itemsQuery.isLoading);
  const candidateBadgeLoading =
    candidateTotalCount === undefined &&
    (analyticsQuery.isLoading || candidatesQuery.isLoading);

  const tabs = useMemo(
    () => [
      {
        id: "table",
        label: "词库地图",
        badge: tableBadgeLoading ? null : (activeTotal ?? itemsQuery.data?.total),
        badgeLoading: tableBadgeLoading,
      },
      {
        id: "candidates",
        label: "待 MC 筛选",
        badge: candidateBadgeLoading ? null : candidateTotalCount,
        badgeLoading: candidateBadgeLoading,
      },
      { id: "analytics", label: "品线全景统计" },
    ],
    [
      tableBadgeLoading,
      activeTotal,
      itemsQuery.data?.total,
      candidateBadgeLoading,
      candidateTotalCount,
    ],
  );

  const anyModalOpen =
    Boolean(drawerItem) ||
    showBatch ||
    showImport ||
    showExport ||
    exploreState.open ||
    showSeoImport ||
    showSocialExpand;

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <PageHeader
        compact
        title="Hashtag 词库"
        inlineTabs={
          <SpringSegmentedTabs
            items={tabs}
            value={activeTab}
            onValueChange={handleTabChange}
            size="sm"
            ariaLabel="Hashtag 词库视图切换"
          />
        }
        actions={
          <>
            <div ref={ioMenuRef} className="relative">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-haspopup="menu"
                aria-expanded={ioMenuOpen}
                aria-controls="excel-io-menu"
                onClick={() => {
                  setChooserOpen(false);
                  setIoMenuOpen((previous) => !previous);
                }}
              >
                导入/导出 Excel
                <Icon icon={ChevronDown} size={13} />
              </Button>
              {ioMenuOpen ? (
                <div
                  id="excel-io-menu"
                  role="menu"
                  aria-label="导入或导出 Excel"
                  className="absolute right-0 top-full z-30 mt-1.5 flex w-44 flex-col gap-0.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-1.5 shadow-[var(--shadow-popover)]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-[13px] leading-[18px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    onClick={() => {
                      setIoMenuOpen(false);
                      setImportResult(null);
                      setImportError(null);
                      setShowImport(true);
                    }}
                  >
                    导入 Excel
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-[13px] leading-[18px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    onClick={() => {
                      setIoMenuOpen(false);
                      setExportFeedback(null);
                      setExportError(null);
                      setShowExport(true);
                    }}
                  >
                    导出标准 Excel
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="menu-export-v5-wide-xlsx-btn"
                    className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-[13px] leading-[18px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    onClick={() => {
                      setIoMenuOpen(false);
                      void handleExportV5Wide();
                    }}
                  >
                    导出 v5 完整候选池大宽表 (.xlsx)
                  </button>
                </div>
              ) : null}
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="open-social-expand-btn"
              onClick={() => setShowSocialExpand(true)}
            >
              实时扩词
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="open-social-import-btn"
              onClick={() => openSeoImportModal("social")}
            >
              导入社媒词表
            </Button>
            <div ref={chooserRef} className="relative">
              <Button
                type="button"
                variant="primary"
                size="sm"
                aria-haspopup="menu"
                aria-expanded={chooserOpen}
                aria-controls="add-tag-menu"
                onClick={() => {
                  setIoMenuOpen(false);
                  setChooserOpen((previous) => !previous);
                }}
              >
                + 新增标签
                <Icon icon={ChevronDown} size={13} />
              </Button>
              {chooserOpen ? (
                <div
                  id="add-tag-menu"
                  role="menu"
                  aria-label="添加或挖掘标签"
                  className="absolute right-0 top-full z-30 mt-1.5 flex w-56 flex-col gap-0.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-1.5 shadow-[var(--shadow-popover)]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-[13px] leading-[18px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    onClick={openBatchModal}
                  >
                    手动批量添加标签
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-[13px] leading-[18px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    onClick={openExploreModal}
                  >
                    从产品档案挖掘
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-[8px] px-3 py-2 text-left text-[13px] leading-[18px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    onClick={() => openSeoImportModal("seo")}
                  >
                    从 SEO 词表生成标签
                  </button>
                </div>
              ) : null}
            </div>
          </>
        }
      />

      {metaQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(metaQuery.error)}
          title="词库配置读取失败"
          description="读取失败时不展示伪造枚举与默认口径；这不代表当前工作区没有数据。"
          details={getErrorMessage(metaQuery.error)}
          onRetry={() => void metaQuery.refetch()}
        />
      ) : null}

      {activeTab === "table" ? (
        <section
          role="tabpanel"
          aria-label="词库地图"
          className="flex flex-col gap-2.5"
        >
          <TopicRadarFilters
            qInput={qInput}
            onQInputChange={setQInput}
            filters={filters}
            onUpdateFilter={updateFilter}
            onResetFilters={resetFilters}
            activePreset={activePreset}
            onPresetChange={handlePresetChange}
            onToggleWorkingMoms={handleToggleWorkingMoms}
            onToggleNeedsVariant={handleToggleNeedsVariant}
            presetCounts={presetCounts}
            summaryCounts={{
              total: activeTotal ?? total,
              live:
                analyticsQuery.data?.topic_counts?.live_with_volume_count ?? 0,
              loading:
                isStatsLoading &&
                analyticsQuery.data?.topic_counts === undefined,
            }}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            exportIncludeSeoCols={exportIncludeSeoCols}
            onExportIncludeSeoColsChange={setExportIncludeSeoCols}
            copyBusy={copyBusy}
            guideCopyBusy={guideCopyBusy}
            onCopyPackage={() => void handleCopyPackage()}
            onCopyGuidePackage={() => void handleCopyGuidePackage()}
            copyFeedback={copyFeedback}
            copyError={copyError}
            guideCopyFeedback={guideCopyFeedback}
            guideCopyError={guideCopyError}
            hiddenByFiltersBanner={hiddenByFiltersBanner}
            countryOptions={countryOptions}
            platformOptions={platformOptions}
            priorityOptions={priorityOptions}
            localeOptions={localeOptions}
            categoryLineOptions={categoryLineOptions}
            tagTypeOptions={tagTypeOptions}
            trendOptions={trendOptions}
            caliberOptions={caliberOptions}
            categoryOptions={categoryOptions}
            audienceOptions={audienceOptions}
            relevanceOptions={relevanceOptions}
            channelOptions={channelOptions}
            statusOptions={statusOptions}
          />

          {groupCopyFeedback ? (
            <p
              role="status"
              className="rounded-[8px] bg-[var(--success-bg)] px-3 py-1.5 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
            >
              {sanitizeDisplayText(groupCopyFeedback)}
            </p>
          ) : null}

          {presetListActive ? (
            <div aria-label="快捷视图结果" className="flex flex-col gap-3">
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
                  description="可切回全部词条视图，或调整筛选条件后再试。"
                  actionLabel="切回全部词条"
                  onAction={() => handlePresetChange("all")}
                />
              ) : null}
              {presetFilteredItems.length > 0 ? (
                <div className="powertools-card overflow-hidden">
                  <p className="border-b border-[var(--border-hairline)] px-4 py-2.5 text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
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
            <div aria-label="分组视图结果" className="flex flex-col gap-3">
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
                  description="可切回全部词条视图，或调整筛选条件后再试。"
                  actionLabel="切回全部词条"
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

          {!itemsQuery.isLoading &&
          !itemsQuery.isError &&
          items.length === 0 &&
          activePreset === "all" ? (
            <D10StateBoundary
              state="empty"
              title="当前筛选条件下暂无 Hashtag 词条"
              description="可重置筛选、手动批量添加标签、导入 Excel 底表，或从产品档案挖掘新话题。"
              actionLabel="重置筛选"
              onAction={resetFilters}
            />
          ) : null}

          {!itemsQuery.isError && items.length > 0 && activePreset === "all" ? (
            <TopicRadarMainTable
              items={items}
              viewMode={viewMode}
              total={total}
              offset={offset}
              limit={limit}
              currentPage={currentPage}
              totalPages={totalPages}
              sortBy={filters.sort_by}
              sortDir={filters.sort_dir}
              isFetching={itemsQuery.isFetching}
              onToggleSort={handleToggleSort}
              volumeDeltas={volumeDeltas}
              refreshingItemId={refreshingItemId}
              savingPriorityItemId={savingPriorityItemId}
              onOpenDrawer={openDrawer}
              onRefreshItem={(entry) => {
                setDrawerFeedback(null);
                setDrawerError(null);
                refreshItemMutation.mutate(entry.id);
              }}
              onChangePriority={(entry, nextPriority) =>
                inlinePriorityMutation.mutate({
                  itemId: entry.id,
                  nextPriority,
                })
              }
              onCreateBrief={(entry) =>
                router.push(`/briefs?item_id=${entry.id}`)
              }
              onPrevPage={() =>
                setFilters((previous) => ({
                  ...previous,
                  offset: Math.max(0, (previous.offset ?? 0) - limit),
                }))
              }
              onNextPage={() =>
                setFilters((previous) => ({
                  ...previous,
                  offset: (previous.offset ?? 0) + limit,
                }))
              }
            />
          ) : null}
        </section>
      ) : null}

      {activeTab === "analytics" ? (
        <section role="tabpanel" aria-label="品线全景统计">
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
        <section role="tabpanel" aria-label="待 MC 筛选">
          <CandidatePool
            meta={meta}
            candidates={candidatesQuery.data?.items ?? []}
            total={candidatesQuery.data?.total ?? 0}
            limit={candidateLimit}
            offset={candidateOffset}
            searchQuery={candidateQ}
            loading={candidatesQuery.isLoading}
            fetching={candidatesQuery.isFetching}
            error={candidatesQuery.error}
            keyboardActive={!anyModalOpen}
            onRetry={() => void candidatesQuery.refetch()}
            onClassified={invalidateAll}
            onOpenDrawer={openDrawer}
            onLimitChange={handleCandidateLimitChange}
            onOffsetChange={setCandidateOffset}
            onSearchChange={handleCandidateSearchChange}
          />
        </section>
      ) : null}

      <HashtagDrawer
        item={drawerItem}
        meta={meta}
        saving={saveItemMutation.isPending}
        refreshing={refreshItemMutation.isPending}
        volumeDelta={drawerItem ? volumeDeltas[drawerItem.id]?.delta ?? null : null}
        volumePulseKey={
          drawerItem ? volumeDeltas[drawerItem.id]?.pulseKey : undefined
        }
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
        onVerifyLocal={(item) => void handleVerifyLocalItem(item)}
        onMarkNeedsVariant={(item) => void handleMarkNeedsVariantItem(item)}
        verifyingLocal={verifyingLocal}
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
        exportingV5Wide={exportingV5Wide}
        feedback={exportFeedback}
        errorText={exportError}
        onClose={() => setShowExport(false)}
        onExport={(format) => void handleExport(format)}
        onExportV5Wide={() => void handleExportV5Wide()}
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
        initialMode={seoImportMode}
        onClose={handleCloseSeoImport}
        onCommitted={() => {
          if (hasAnyUserFilter(filters)) {
            setRecentlyAddedNotice(
              "词表已提交，当前筛选条件可能隐藏了部分新增候选词。",
            );
          }
          invalidateAll();
        }}
        initialCountryCode={seoImportPrefill.countryCode}
        initialProductLine={seoImportPrefill.productLine}
      />

      <SocialExpandModal
        open={showSocialExpand}
        onClose={() => setShowSocialExpand(false)}
        onExpanded={invalidateAll}
      />
    </div>
  );
}

export default function TopicRadarPage() {
  return (
    <Suspense
      fallback={
        <section
          aria-busy="true"
          aria-live="polite"
          className="rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4"
        >
          <p className="text-[14px] leading-[22px] font-semibold text-[var(--text-primary)]">
            正在加载 Hashtag 词库
          </p>
          <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">
            正在准备词库地图、待 MC 筛选与品线全景统计视图。
          </p>
        </section>
      }
    >
      <TopicRadarPageContent />
    </Suspense>
  );
}
