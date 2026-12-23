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
  Compass,
  Copy,
  Download,
  Plus,
  RefreshCw,
  RotateCcw,
  Upload,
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
import {
  getErrorMessage,
  mapApiErrorToD10State,
} from "@/lib/api-client";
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
  buildHashtagClipboardText,
  buildTopicRadarMetricTiles,
  buildTopicRadarViewSearch,
  countryDisplay,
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
  type HashtagColumnKey,
  type TopicRadarTab,
} from "@/lib/topic-radar";
import { PageHeader } from "@/components/ui/page-header";
import { BoundaryStrip } from "@/components/ui/boundary-strip";
import { InlineMetricSummary } from "@/components/ui/inline-metric-summary";
import { HorizontalTabs } from "@/components/ui/horizontal-tabs";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { SelectField } from "@/components/ui/form-controls";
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

const DEFAULT_FILTERS: TopicRadarItemFilters = {
  sort: "priority_desc",
  limit: 50,
  offset: 0,
};

function stripViewTabSearchParams(search: string): string {
  const params = new URLSearchParams(search);
  params.delete("view");
  params.delete("tab");
  return params.toString();
}

const SOURCE_TYPE_OPTIONS = [
  { value: "profile_exploration", label: "产品档案挖掘" },
  { value: "direct_input", label: "原生词直接录入" },
  { value: "manual", label: "手工沉淀" },
  { value: "import", label: "底表导入" },
];

function relevanceVariant(
  level: string,
): "success" | "neutral" | "warning" {
  if (level === "高") return "success";
  if (level === "低") return "warning";
  return "neutral";
}

function renderCell(item: TopicRadarItem, key: HashtagColumnKey): ReactNode {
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
          {formatPrimaryVolume(item)}
        </span>
      );
    case "heat_trend":
      return (
        <StatusBadge variant={trendBadgeVariant(resolveHeatTrend(item))}>
          {resolveHeatTrend(item)}
        </StatusBadge>
      );
    case "country_code":
      return (
        <span className="font-medium text-[var(--text-primary)]">
          {resolveCountry(item)}
        </span>
      );
    case "platform":
      return (
        <span className="text-[var(--text-secondary)]">
          {platformDisplay(item.platform)}
        </span>
      );
    case "stat_caliber": {
      const caliber = resolveStatCaliber(item);
      return (
        <StatusBadge variant={caliber === "不可获取" ? "neutral" : "info"}>
          {caliber}
        </StatusBadge>
      );
    }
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
    case "relevance_level": {
      const relevance = resolveRelevance(item);
      return (
        <StatusBadge variant={relevanceVariant(relevance)}>
          {relevance}
        </StatusBadge>
      );
    }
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

function TopicRadarPageContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchKey = searchParams ? searchParams.toString() : "";
  const queryClient = useQueryClient();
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

  const [exploreState, setExploreState] = useState<{
    open: boolean;
    countryCode?: string;
    category?: string;
    profileId?: string;
  }>({ open: false });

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
    const filterKey = stripViewTabSearchParams(searchKey);
    if (appliedFilterKeyRef.current !== filterKey) {
      appliedFilterKeyRef.current = filterKey;
      setFilters({ ...DEFAULT_FILTERS, ...parsed.filters, offset: 0 });
      setQInput(parsed.filters.q ?? "");
    }
  }, [searchKey]);

  function handleTabChange(id: string): void {
    const nextTab = normalizeTopicRadarTab(id);
    if (!nextTab) return;
    setActiveTab(nextTab);
    syncTabToUrl(nextTab);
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
        minN: analyticsQuery.data?.min_n ?? 3,
      }),
    [workspaceItemsQuery.data, analyticsQuery.data, networkMode],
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
      metaOptionList(meta, "statuses", [
        "candidate",
        "monitored",
        "archived",
      ]),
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
      setDrawerFeedback("已保存 15 列治理属性并同步主底表与分析矩阵");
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
        `已完成增量刷新：热度变化 ${heatDeltaText(outcome.item.heat_delta)}，近期热度趋势 ${resolveHeatTrend(outcome.item)}，采集运行 ${outcome.run.task_run_id.slice(0, 8)}`,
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
        `提交完成：采集运行 ${data.runs.length} 次，新增 ${data.items_created} 条，更新 ${data.items_updated} 条，合并去重 ${data.items_merged} 条`,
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
          `已复制 ${packageItems.length} 条按优先级排序的原生 Hashtag 选词包${truncatedNote}`,
        );
      } else {
        setCopyFeedback(
          `当前浏览器不支持自动剪贴板，已生成 ${packageItems.length} 条 Hashtag 选词包：${text.slice(0, 120)}`,
        );
      }
    } catch (error) {
      setCopyError(`复制选词包失败：${getErrorMessage(error)}`);
    } finally {
      setCopyBusy(false);
    }
  }

  async function handleExport(
    format: "xlsx" | "csv" | "json",
  ): Promise<void> {
    setExportingFormat(format);
    setExportError(null);
    setExportFeedback(null);
    try {
      const outcome = await downloadTopicRadarExport(filters, format);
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

  function handleExploreViewInRadar(
    countryCode?: string,
    category?: string,
  ): void {
    setExploreState((previous) => ({ ...previous, open: false }));
    setActiveTab("table");
    syncTabToUrl("table");
    setQInput("");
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
      entries.push(`适用国家 ${countryDisplay(filters.country_code)}`);
    }
    if (filters.platform) {
      entries.push(`社媒平台 ${platformDisplay(filters.platform)}`);
    }
    if (filters.locale) entries.push(`语种 ${filters.locale}`);
    if (filters.category_line) entries.push(`品类线 ${filters.category_line}`);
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
      entries.push(`新鲜度 ${filters.freshness_status}`);
    }
    if (filters.source_type) entries.push(`来源 ${filters.source_type}`);
    if (filters.data_origin) {
      entries.push(`数据来源 ${formatDataOrigin(filters.data_origin)}`);
    }
    if (filters.q) entries.push(`关键词 ${filters.q}`);
    return entries.length > 0
      ? `当前筛选：${entries.join(" · ")}`
      : "当前筛选：全部词表（未设置筛选条件）";
  }, [filters]);

  const items = itemsQuery.data?.items ?? [];
  const total = itemsQuery.data?.total ?? 0;
  const limit = 50;
  const offset = filters.offset ?? 0;
  const currentPage = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const tabs = useMemo(
    () => [
      {
        id: "table",
        label: "Hashtag 地图主底表 (15 列标准台账)",
        count: itemsQuery.data?.total,
      },
      { id: "analytics", label: "基础数据分析与口径对照" },
      {
        id: "candidates",
        label: "候选挖掘与去重筛选池",
        count: candidatesQuery.data?.total,
      },
    ],
    [itemsQuery.data?.total, candidatesQuery.data?.total],
  );

  return (
    <>
      <PageHeader
        title="话题雷达"
        subtitle="欧洲 6 国 + Global 原生语言关键词与 15 列《欧洲社媒 Hashtag 地图及使用指南》标准底表工作台：支持 IG / YT / TT 自动采集、FB 手工沉淀、产品档案挖掘、Excel 原样导入导出与覆盖口径分析。"
        meta={
          <>
            <StatusBadge variant={networkMode === "live" ? "success" : "warning"}>
              {networkMode === "live" ? "实网采集" : "离线夹具 · 受限样本"}
            </StatusBadge>
            <StatusBadge variant="neutral">15 列标准底表</StatusBadge>
            <StatusBadge variant="info">欧洲 6 国 + Global</StatusBadge>
          </>
        }
        actions={
          <>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                setBatchResult(null);
                setBatchFeedback(null);
                setBatchError(null);
                setShowBatch(true);
              }}
            >
              <Icon icon={Plus} size={14} />
              批量录入原生词
            </Button>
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
              导入 Excel/CSV 底表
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
              导出 15 列标准 Excel/CSV
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() =>
                setExploreState({ open: true, countryCode: undefined })
              }
            >
              <Icon icon={Compass} size={14} />
              基于产品档案挖掘
            </Button>
          </>
        }
      />

      <BoundaryStrip
        items={[
          {
            label: "来源模式",
            value:
              networkMode === "live"
                ? "实网采集"
                : "离线夹具（provider=offline）",
            tone: networkMode === "live" ? "info" : "warning",
          },
          {
            label: "平台口径",
            value: "IG 帖子量 / YT·TT 浏览量 / FB 手工维护",
            tone: "info",
          },
          {
            label: "标准底表",
            value: "15 列《欧洲社媒 Hashtag 地图及使用指南》",
            tone: "neutral",
          },
          {
            label: "去重规范",
            value: "Unicode NFC 保真 · 不做机翻",
            tone: "neutral",
          },
        ]}
        note="直接录入或由产品档案挖掘原生语言词条；FB 不走自动爬虫，仅作为手工存量沉淀。"
      />

      <section aria-label="话题雷达核心指标" className="flex flex-col gap-2">
        <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
          核心指标摘要（7 要素）
        </h2>
        <InlineMetricSummary items={metricTiles} />
      </section>

      {metaQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(metaQuery.error)}
          title="话题雷达元数据读取失败"
          description="元数据读取失败时不展示伪造枚举与默认口径；这不代表当前工作区没有数据。"
          details={getErrorMessage(metaQuery.error)}
          onRetry={() => void metaQuery.refetch()}
        />
      ) : null}

      <HorizontalTabs
        tabs={tabs}
        value={activeTab}
        onChange={handleTabChange}
        ariaLabel="话题雷达业务视图切换"
      />

      {activeTab === "table" ? (
        <section
          role="tabpanel"
          id="tabpanel-table"
          aria-labelledby="tab-table"
          className="flex flex-col gap-4"
        >
          <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                  多维组合筛选与选词包
                </h2>
                <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                  支持按国家、平台、统计口径、11 类标签类型、适用品类、目标人群、相关性、P0 到 P3 优先级、营销渠道、热度趋势、新鲜度与关键词组合过滤；点击任意行打开右侧治理抽屉。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleCopyPackage}
                  disabled={copyBusy}
                >
                  <Icon icon={copyBusy ? RefreshCw : Copy} size={14} />
                  {copyBusy
                    ? "正在生成选词包"
                    : "一键复制当前筛选渠道 Hashtag 选词包"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={resetFilters}
                >
                  <Icon icon={RotateCcw} size={14} />
                  重置筛选
                </Button>
              </div>
            </div>

            {copyFeedback ? (
              <p
                role="status"
                className="mt-2 rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-1.5 text-[12px] leading-[18px] text-[var(--success-fg)]"
              >
                {copyFeedback}
              </p>
            ) : null}
            {copyError ? (
              <p
                role="alert"
                className="mt-2 rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-1.5 text-[12px] leading-[18px] text-[var(--danger-fg)]"
              >
                {copyError}
              </p>
            ) : null}

            <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
              <InputField
                label="关键词 / 释义 / 负责人搜索"
                value={qInput}
                placeholder="输入 #StillenMama 或 吸奶器"
                onChange={(event) => setQInput(event.target.value)}
              />
              <SelectField
                label="适用国家"
                value={filters.country_code ?? ""}
                onChange={(value) => updateFilter("country_code", value)}
                options={countryOptions}
                placeholder="全部国家"
              />
              <SelectField
                label="社媒平台"
                value={filters.platform ?? ""}
                onChange={(value) => updateFilter("platform", value)}
                options={platformOptions}
                placeholder="全部平台"
              />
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
                label="标签类型（11 类）"
                value={filters.tag_type ?? ""}
                onChange={(value) => updateFilter("tag_type", value)}
                options={tagTypeOptions}
                placeholder="全部标签类型"
              />
              <SelectField
                label="使用优先级"
                value={filters.usage_priority ?? ""}
                onChange={(value) => updateFilter("usage_priority", value)}
                options={priorityOptions}
                placeholder="全部优先级"
              />
              <SelectField
                label="近期热度趋势"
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
                label="适用品类"
                value={filters.applicable_category ?? ""}
                onChange={(value) => updateFilter("applicable_category", value)}
                options={categoryOptions}
                placeholder="全部适用品类"
              />
              <SelectField
                label="目标人群"
                value={filters.target_audience ?? ""}
                onChange={(value) => updateFilter("target_audience", value)}
                options={audienceOptions}
                placeholder="全部目标人群"
              />
              <SelectField
                label="品牌/品类相关性"
                value={filters.relevance_level ?? ""}
                onChange={(value) => updateFilter("relevance_level", value)}
                options={relevanceOptions}
                placeholder="全部相关性"
              />
              <SelectField
                label="适用营销渠道"
                value={filters.marketing_channel ?? ""}
                onChange={(value) => updateFilter("marketing_channel", value)}
                options={channelOptions}
                placeholder="全部营销渠道"
              />
              <SelectField
                label="监测状态"
                value={filters.status ?? ""}
                onChange={(value) => updateFilter("status", value)}
                options={statusOptions}
                placeholder="全部状态"
              />
              <SelectField
                label="新鲜度状态"
                value={filters.freshness_status ?? ""}
                onChange={(value) => updateFilter("freshness_status", value)}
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
                label="数据来源"
                value={filters.data_origin ?? ""}
                onChange={(value) => updateFilter("data_origin", value)}
                options={DATA_ORIGIN_FILTER_OPTIONS}
                placeholder="全部数据来源"
              />
              <SelectField
                label="排序方式"
                value={filters.sort ?? "priority_desc"}
                onChange={(value) => updateFilter("sort", value)}
                options={SORT_OPTIONS}
              />
            </div>
            <p className="mt-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
              选词包规则：自动排除「不建议使用」，按 P0 到 P3 优先级、相关性、热度依次排序，按 normalized_key 去重后输出空格分隔的原生 #Hashtag 串。
            </p>
          </div>

          {itemsQuery.isLoading ? (
            <D10StateBoundary
              state="loading"
              title="正在读取 15 列 Hashtag 地图主底表"
              description="按当前筛选条件请求 /api/topic-radar/items。"
            />
          ) : null}

          {itemsQuery.isError ? (
            <D10StateBoundary
              state={mapApiErrorToD10State(itemsQuery.error)}
              title="主底表读取失败"
              description="无法读取词条列表；这不代表当前工作区没有数据。"
              details={getErrorMessage(itemsQuery.error)}
              onRetry={() => void itemsQuery.refetch()}
            />
          ) : null}

          {!itemsQuery.isLoading && !itemsQuery.isError && items.length === 0 ? (
            <D10StateBoundary
              state="empty"
              title="当前筛选条件下暂无 Hashtag 词条"
              description="可重置筛选、批量录入原生词、导入标准 Excel 底表，或基于产品档案挖掘新话题。"
              actionLabel="重置筛选"
              onAction={resetFilters}
            />
          ) : null}

          {!itemsQuery.isError && items.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
                <p className="tabular-nums">
                  共 {total} 条 · 第 {currentPage} / {totalPages} 页 · 每页 {limit} 条
                </p>
                <p>
                  点击任意行打开右侧治理抽屉，直接编辑 15 列属性或触发单条增量刷新。
                </p>
              </div>
              <div className="overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]">
                <table className="w-full min-w-[1760px] border-collapse text-left text-[12px] leading-[18px]">
                  <caption className="sr-only">
                    《欧洲社媒 Hashtag 地图及使用指南》15 列标准台账
                  </caption>
                  <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
                    <tr>
                      {HASHTAG_COLUMNS.map((column) => (
                        <th
                          key={column.key}
                          scope="col"
                          className="whitespace-nowrap px-3 py-2.5 font-medium"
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
                            className="px-3 py-2.5 whitespace-nowrap"
                          >
                            {column.key === "hashtag" ? (
                              <div className="flex flex-wrap items-center gap-2">
                                {renderCell(item, column.key)}
                                <StatusBadge
                                  variant={dataOriginBadgeVariant(
                                    resolveDataOrigin(item),
                                  )}
                                >
                                  {formatDataOrigin(resolveDataOrigin(item))}
                                </StatusBadge>
                                <Button
                                  type="button"
                                  variant="icon"
                                  size="sm"
                                  className="h-6 min-h-[24px] w-6 min-w-[24px] p-0"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    router.push(`/briefs?item_id=${item.id}`);
                                  }}
                                  aria-label="立项选题简报"
                                  title="立项选题简报"
                                >
                                  <Icon icon={Plus} size={14} />
                                </Button>
                              </div>
                            ) : (
                              renderCell(item, column.key)
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                  当前展示第 {offset + 1} 至 {Math.min(offset + limit, total)} 条，共 {total} 条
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
            正在加载话题雷达工作台
          </p>
          <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">
            正在准备 Hashtag 地图主底表、基础数据分析与候选挖掘视图。
          </p>
        </section>
      }
    >
      <TopicRadarPageContent />
    </Suspense>
  );
}
