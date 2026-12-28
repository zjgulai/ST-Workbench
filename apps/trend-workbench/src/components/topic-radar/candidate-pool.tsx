"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckSquare, ChevronDown, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import {
  batchClassifyTopicRadarItems,
  updateTopicRadarItem,
  type BatchClassifyPayload,
  type McTriageAction,
  type TopicRadarItem,
  type TopicRadarMeta,
} from "@/lib/api/topic-radar";
import { getErrorMessage } from "@/lib/api-client";
import {
  MARKETING_CHANNELS,
  RELEVANCE_LEVELS,
  USAGE_PRIORITIES,
  countryDisplay,
  formatCandidateSourceLabel,
  formatCount,
  formatDataOrigin,
  formatDataUpdatedAt,
  formatHashtag,
  formatMeaning,
  formatVolumeUnitLabel,
  isLiveOriginItem,
  metaOptionList,
  normalizePlatformValue,
  platformDisplay,
  priorityBadgeVariant,
  resolveCountry,
  resolveDataOrigin,
  resolveItemEnglishRef,
  resolveItemProductLineLabel,
  resolveLiveVerificationState,
  resolveStatCaliber,
  resolveUsagePriority,
} from "@/lib/topic-radar";
import { formatMcTriageFeedback } from "@/lib/topic-radar-analytics";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import { useTriageCommandQueue, type TriageSnapshot } from "@/lib/interaction/useTriageCommandQueue";
import { cn } from "@/lib/utils";
import { UndoToastBar } from "@/components/ui/UndoToastBar";
import { Button } from "@/components/ui/button";
import { CheckboxChip, SelectField } from "@/components/ui/form-controls";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { StatusBadge } from "@/components/ui/status-badge";
import { Icon } from "@/components/ui/icon";

const DISABLED_BTN_CLASS =
  "disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)] disabled:hover:bg-[var(--bg-disabled)]";

function toggleValue(current: readonly string[], value: string): string[] {
  return current.includes(value)
    ? current.filter((item) => item !== value)
    : [...current, value];
}

function sourceDotColor(sourceType: string): string {
  if (sourceType === "import") return "var(--dot-info)";
  if (sourceType === "profile_exploration") return "var(--dot-healthy)";
  if (sourceType === "manual") return "var(--dot-warning)";
  return "var(--dot-neutral)";
}

function actionLabelZh(action: string): string {
  if (action === "retain_monitor") return "保留监测";
  if (action === "retain_only") return "仅保留";
  if (action === "exclude") return "剔除";
  return "处理";
}

function formatCompactMetric(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return formatCount(value) ?? String(Math.round(value));
}

function formatShortDate(item: TopicRadarItem): string {
  const full = formatDataUpdatedAt(item);
  if (full === "待首次刷新") return "待刷新";
  return /^\d{4}-(\d{2}-\d{2})/.exec(full)?.[1] ?? full;
}

type ThreeStateVolumeView = Readonly<{
  primaryText: string;
  secondaryText: string;
  statusLabel: string;
  dotVar: string;
}>;

function resolveCandidateVolumeView(item: TopicRadarItem): ThreeStateVolumeView {
  const platform = normalizePlatformValue(item.platform);
  const caliber = resolveStatCaliber(item);
  const primaryVol = Number(item.primary_volume ?? 0);
  const hasPrimary = Number.isFinite(primaryVol) && primaryVol > 0;
  const secondaryVol = Number(item.secondary_volume ?? 0);
  const hasSecondary = Number.isFinite(secondaryVol) && secondaryVol > 0;
  const sampleCount = Array.isArray(item.sample_posts) ? item.sample_posts.length : 0;
  const liveState = resolveLiveVerificationState(item);
  const isLive = isLiveOriginItem(item) || liveState !== "pending_live";
  const unit = formatVolumeUnitLabel(caliber);

  if (platform === "facebook" || item.manual_maintenance === true) {
    return {
      primaryText: hasPrimary ? `${formatCompactMetric(primaryVol)}${unit ? ` ${unit}` : ""}` : "手工维护",
      secondaryText: hasPrimary ? caliber : "人工录入",
      statusLabel: "手工维护",
      dotVar: "var(--dot-neutral)",
    };
  }
  if (isLive && hasPrimary) {
    let secondaryText = caliber;
    if (hasSecondary) {
      if (platform === "instagram") secondaryText = `均互动 ${formatCompactMetric(secondaryVol)}`;
      else if (platform === "tiktok") secondaryText = `${formatCompactMetric(secondaryVol)} 条视频`;
      else if (platform === "youtube") secondaryText = `播放参考 ${formatCompactMetric(secondaryVol)}`;
      else secondaryText = `样本均值 ${formatCompactMetric(secondaryVol)}`;
    } else if (sampleCount > 0) {
      secondaryText = `样本 ${sampleCount} 帖`;
    }
    return {
      primaryText: `${formatCompactMetric(primaryVol)}${unit ? ` ${unit}` : ""}`,
      secondaryText,
      statusLabel: "实时验量",
      dotVar: "var(--dot-healthy)",
    };
  }
  if (isLive && !hasPrimary && (liveState === "live_sample_only" || hasSecondary || sampleCount > 0)) {
    const primaryText = hasSecondary
      ? platform === "tiktok"
        ? `${formatCompactMetric(secondaryVol)} 条视频`
        : platform === "youtube"
          ? `播放 ${formatCompactMetric(secondaryVol)}`
          : `均互动 ${formatCompactMetric(secondaryVol)}`
      : "样本已采集";
    return { primaryText, secondaryText: "平台未公开总帖数", statusLabel: "样本窗口", dotVar: "var(--dot-info)" };
  }
  return { primaryText: "待首次核查", secondaryText: caliber, statusLabel: "待首次核查", dotVar: "var(--dot-warning)" };
}

function matchesLocalSearch(item: TopicRadarItem, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  return [
    item.hashtag_display,
    item.keyword,
    item.meaning_zh,
    item.english_ref,
    item.product_line,
    item.country_code,
    item.platform,
  ].some((entry) => typeof entry === "string" && entry.toLowerCase().includes(normalized));
}

type PrecisionVariables = Readonly<{ itemIds: string[]; ownerName?: string }>;

export type CandidatePoolProps = Readonly<{
  meta?: TopicRadarMeta;
  candidates: readonly TopicRadarItem[];
  total: number;
  loading: boolean;
  error?: unknown;
  keyboardActive?: boolean;
  limit?: number;
  offset?: number;
  searchQuery?: string;
  fetching?: boolean;
  onLimitChange?: (next: 25 | 50) => void;
  onOffsetChange?: (next: number) => void;
  onSearchChange?: (q: string) => void;
  onRetry: () => void;
  onClassified?: () => void;
  onOpenDrawer?: (item: TopicRadarItem) => void;
}>;

export function CandidatePool({
  meta,
  candidates,
  total,
  loading,
  error,
  keyboardActive = true,
  limit = 25,
  offset = 0,
  searchQuery = "",
  fetching = false,
  onLimitChange,
  onOffsetChange,
  onSearchChange,
  onRetry,
  onClassified,
  onOpenDrawer,
}: CandidatePoolProps) {
  const queryClient = useQueryClient();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [hiddenIds, setHiddenIds] = useState<readonly string[]>([]);
  const [precisionOpen, setPrecisionOpen] = useState(false);
  const [usagePriority, setUsagePriority] = useState("P1重点推荐");
  const [relevanceLevel, setRelevanceLevel] = useState("高");
  const [selectedChannels, setSelectedChannels] = useState<string[]>([]);
  const [ownerName, setOwnerName] = useState("");
  const [promoteToMonitored, setPromoteToMonitored] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState(searchQuery);

  const rowRefs = useRef<Map<string, HTMLTableRowElement>>(new Map());
  const lastEmittedSearchRef = useRef(searchQuery);

  useEffect(() => {
    if (searchQuery !== lastEmittedSearchRef.current) {
      lastEmittedSearchRef.current = searchQuery;
      setSearchInput(searchQuery);
    }
  }, [searchQuery]);

  const handleSearchInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const nextValue = event.target.value;
      setSearchInput(nextValue);
      lastEmittedSearchRef.current = nextValue;
      onSearchChange?.(nextValue);
    },
    [onSearchChange],
  );

  const priorityOptions = useMemo(() => metaOptionList(meta, "usage_priorities", USAGE_PRIORITIES), [meta]);
  const relevanceOptions = useMemo(() => metaOptionList(meta, "relevance_levels", RELEVANCE_LEVELS), [meta]);
  const channelOptions = useMemo(() => metaOptionList(meta, "marketing_channels", MARKETING_CHANNELS), [meta]);

  const visibleCandidates = useMemo(() => {
    const notHidden = candidates.filter((item) => !hiddenIds.includes(item.id));
    if (onSearchChange || searchInput.trim().length === 0) return notHidden;
    return notHidden.filter((item) => matchesLocalSearch(item, searchInput));
  }, [candidates, hiddenIds, onSearchChange, searchInput]);

  const visibleItemIds = useMemo(() => visibleCandidates.map((item) => item.id), [visibleCandidates]);
  const candidateById = useMemo(() => {
    const map = new Map<string, TopicRadarItem>();
    for (const item of candidates) map.set(item.id, item);
    return map;
  }, [candidates]);

  const invalidateQueries = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["topic-radar"] });
    void queryClient.invalidateQueries({ queryKey: ["overview-probes"] });
    onClassified?.();
  }, [queryClient, onClassified]);

  const getSnapshot = useCallback(
    (itemId: string): TriageSnapshot | null => {
      const target = candidateById.get(itemId);
      if (!target) return null;
      return {
        itemId: target.id,
        keyword: sanitizeDisplayText(formatHashtag(target.hashtag_display ?? target.keyword)),
        status: target.status || "candidate",
        usage_priority: target.usage_priority ?? null,
        auto_update_enabled: target.auto_update_enabled === true,
        owner_name: target.owner_name ?? null,
      };
    },
    [candidateById],
  );

  const getRowElement = useCallback((itemId: string): HTMLElement | null => rowRefs.current.get(itemId) ?? null, []);
  const handleOpenItem = useCallback(
    (itemId: string) => {
      const target = candidateById.get(itemId);
      if (target) onOpenDrawer?.(target);
    },
    [candidateById, onOpenDrawer],
  );
  const handleOptimisticAction = useCallback((itemId: string) => {
    setHiddenIds((current) => (current.includes(itemId) ? current : [...current, itemId]));
    setSelectedIds((current) => current.filter((id) => id !== itemId));
  }, []);

  const handleExecuteSingleAction = useCallback(
    async (itemId: string, action: McTriageAction): Promise<void> => {
      try {
        const outcome = await batchClassifyTopicRadarItems({
          item_ids: [itemId],
          mc_action: action,
          owner_name: ownerName.trim() || undefined,
        });
        setFeedback(formatMcTriageFeedback(action, outcome.updated_count));
        setErrorText(null);
        invalidateQueries();
      } catch (err) {
        setHiddenIds((current) => current.filter((id) => id !== itemId));
        setErrorText(getErrorMessage(err));
        throw err;
      }
    },
    [invalidateQueries, ownerName],
  );

  const handleUndoSnapshot = useCallback(
    async (snapshot: TriageSnapshot): Promise<void> => {
      try {
        await updateTopicRadarItem(snapshot.itemId, {
          status: snapshot.status,
          usage_priority: snapshot.usage_priority ?? undefined,
          auto_update_enabled: snapshot.auto_update_enabled,
          owner_name: snapshot.owner_name,
        });
        setHiddenIds((current) => current.filter((id) => id !== snapshot.itemId));
        setFeedback(`已撤销对 ${snapshot.keyword ?? "该词条"} 的操作并恢复为待筛`);
        setErrorText(null);
        invalidateQueries();
      } catch (err) {
        setErrorText(getErrorMessage(err));
        throw err;
      }
    },
    [invalidateQueries],
  );

  const queue = useTriageCommandQueue({
    itemIds: visibleItemIds,
    active: keyboardActive && visibleCandidates.length > 0,
    getSnapshot,
    getRowElement,
    onOpenItem: handleOpenItem,
    onOptimisticAction: handleOptimisticAction,
    onExecuteAction: handleExecuteSingleAction,
    onUndoSnapshot: handleUndoSnapshot,
  });

  const batchMcMutation = useMutation({
    mutationFn: ({ itemIds, mcAction }: { itemIds: string[]; mcAction: McTriageAction }) =>
      batchClassifyTopicRadarItems({
        item_ids: itemIds,
        mc_action: mcAction,
        owner_name: ownerName.trim() || undefined,
      }),
    onSuccess: (data, variables) => {
      setFeedback(formatMcTriageFeedback(variables.mcAction, data.updated_count));
      setErrorText(null);
      setSelectedIds([]);
      invalidateQueries();
    },
    onError: (mutationError) => {
      setFeedback(null);
      setErrorText(getErrorMessage(mutationError));
    },
  });

  const precisionMutation = useMutation({
    mutationFn: (variables: PrecisionVariables) => {
      const payload: BatchClassifyPayload = {
        item_ids: variables.itemIds,
        usage_priority: usagePriority,
        relevance_level: relevanceLevel,
        marketing_channels: selectedChannels.length > 0 ? selectedChannels : undefined,
        owner_name: variables.ownerName?.trim() || undefined,
        promote_to_monitored: promoteToMonitored ? true : undefined,
      };
      return batchClassifyTopicRadarItems(payload);
    },
    onSuccess: (data) => {
      setFeedback(
        `已批量定级 ${data.updated_count} 条候选词${
          promoteToMonitored ? "并转入重点监测（Facebook 之外的词条会自动开启每日更新）" : ""
        }`,
      );
      setErrorText(null);
      setSelectedIds([]);
      invalidateQueries();
    },
    onError: (mutationError) => {
      setFeedback(null);
      setErrorText(getErrorMessage(mutationError));
    },
  });

  const hasCandidates = visibleCandidates.length > 0;
  const allSelected = hasCandidates && visibleCandidates.every((item) => selectedIds.includes(item.id));
  const isBatchPending = batchMcMutation.isPending || precisionMutation.isPending;

  const safeLimit = limit > 0 ? limit : 25;
  const safeOffset = Math.max(0, offset);
  const hiddenVisibleCount = candidates.reduce((count, item) => count + (hiddenIds.includes(item.id) ? 1 : 0), 0);
  const effectiveTotal = Math.max(0, total - hiddenVisibleCount);
  const totalPages = Math.max(1, Math.ceil(effectiveTotal / safeLimit));
  const currentPage = Math.min(totalPages, Math.floor(safeOffset / safeLimit) + 1);
  const startItem = effectiveTotal === 0 || visibleCandidates.length === 0 ? 0 : safeOffset + 1;
  const endItem =
    effectiveTotal === 0 || visibleCandidates.length === 0
      ? 0
      : Math.min(effectiveTotal, safeOffset + visibleCandidates.length);
  const canPrev = safeOffset > 0 && Boolean(onOffsetChange);
  const canNext = safeOffset + safeLimit < total && Boolean(onOffsetChange);

  function runSingleTriage(itemId: string, action: McTriageAction): void {
    setFeedback(null);
    setErrorText(null);
    queue.setFocusedItemId(itemId);
    queue.enqueueAction(itemId, action);
  }

  function runBatchMcAction(action: McTriageAction): void {
    if (selectedIds.length === 0 || isBatchPending) return;
    setFeedback(null);
    setErrorText(null);
    batchMcMutation.mutate({ itemIds: [...selectedIds], mcAction: action });
  }

  if (loading && candidates.length === 0) {
    return (
      <D10StateBoundary
        state="loading"
        title="正在读取各品线 MC 待筛候选池"
        description="加载待筛选候选词，可使用键盘 1 / 2 / 3 极速分拣与 Z 撤销。"
      />
    );
  }

  if (error) {
    return (
      <D10StateBoundary
        state="error"
        title="待筛候选池读取失败"
        description="无法读取候选词列表；这不代表当前没有候选词。"
        details={getErrorMessage(error)}
        onRetry={onRetry}
      />
    );
  }

  const undoToastMessage = queue.undoEntry
    ? `已将 ${queue.undoEntry.snapshot.keyword ?? "该词条"} 标记为${actionLabelZh(queue.undoEntry.action)}`
    : "";

  return (
    <div className="flex flex-col gap-2">
      <section
        aria-label="候选池操作工具栏"
        className="powertools-card flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="shrink-0 whitespace-nowrap text-[14px] leading-[20px] font-semibold text-[var(--text-primary)]">
            各品线 MC 待筛候选池
          </h2>
          <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
            <span>
              候选池共 {effectiveTotal} 条 · 已选 {selectedIds.length}
            </span>
            {queue.pendingCount > 0 ? <span>· 提交中 {queue.pendingCount}</span> : null}
            {fetching ? (
              <Icon icon={RefreshCw} size={12} className="animate-spin text-[var(--brand-primary)]" />
            ) : null}
          </span>
          <input
            type="search"
            aria-label="搜索候选词"
            placeholder="搜候选词..."
            value={searchInput}
            onChange={handleSearchInputChange}
            className="h-[30px] w-[128px] shrink-0 rounded-full border border-transparent bg-[var(--bg-search-pill)] px-2.5 text-[12px] leading-[18px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-control-focus)] focus:outline-none"
          />
          <input
            type="text"
            aria-label="品线 MC 负责人"
            placeholder="MC 负责人"
            value={ownerName}
            onChange={(event) => setOwnerName(event.target.value)}
            className="h-[30px] w-[112px] shrink-0 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-[12px] leading-[18px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-control-focus)] focus:outline-none"
          />
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className={cn("h-[30px] min-h-[30px] whitespace-nowrap px-2 text-[12px]", DISABLED_BTN_CLASS)}
            onClick={() => setSelectedIds(visibleCandidates.map((item) => item.id))}
            disabled={!hasCandidates || allSelected}
          >
            全选本页
          </Button>
          {selectedIds.length > 0 ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className={cn("h-[30px] min-h-[30px] whitespace-nowrap px-2 text-[12px]", DISABLED_BTN_CLASS)}
              onClick={() => setSelectedIds([])}
            >
              清空
            </Button>
          ) : null}
          <Button
            type="button"
            variant="primary"
            size="sm"
            className={cn("h-[30px] min-h-[30px] whitespace-nowrap px-2.5 text-[12px]", DISABLED_BTN_CLASS)}
            disabled={selectedIds.length === 0 || isBatchPending}
            onClick={() => runBatchMcAction("retain_monitor")}
          >
            保留监测
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className={cn("h-[30px] min-h-[30px] whitespace-nowrap px-2.5 text-[12px]", DISABLED_BTN_CLASS)}
            disabled={selectedIds.length === 0 || isBatchPending}
            onClick={() => runBatchMcAction("retain_only")}
          >
            仅保留
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className={cn(
              "h-[30px] min-h-[30px] whitespace-nowrap border-[var(--danger-border)] bg-[var(--danger-bg)] px-2.5 text-[12px] text-[var(--danger-fg)] hover:bg-[var(--danger-border)] hover:text-[var(--danger-fg)]",
              DISABLED_BTN_CLASS,
            )}
            disabled={selectedIds.length === 0 || isBatchPending}
            onClick={() => runBatchMcAction("exclude")}
          >
            剔除
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-expanded={precisionOpen}
            aria-controls="candidate-precision-panel"
            className="h-[30px] min-h-[30px] gap-1 whitespace-nowrap px-2 text-[12px]"
            onClick={() => setPrecisionOpen((open) => !open)}
          >
            <span>精细定级</span>
            <Icon
              icon={ChevronDown}
              size={12}
              className={cn("transition-transform duration-[120ms]", precisionOpen ? "rotate-180" : undefined)}
            />
          </Button>
          <span
            aria-label="快捷键提示"
            className="hidden shrink-0 whitespace-nowrap font-mono text-[10px] leading-[14px] text-[var(--text-muted)] xl:inline-flex"
          >
            J/K 1/2/3 Z
          </span>
        </div>
      </section>

      {precisionOpen ? (
        <section
          id="candidate-precision-panel"
          aria-label="精细定级与补充属性"
          className="flex flex-col gap-3 rounded-[12px] bg-[var(--bg-subtle)] p-3.5"
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SelectField
              label="批量使用优先级"
              value={usagePriority}
              onChange={setUsagePriority}
              options={priorityOptions}
            />
            <SelectField
              label="批量品牌/品类相关性"
              value={relevanceLevel}
              onChange={setRelevanceLevel}
              options={relevanceOptions}
            />
            <div className="flex flex-col justify-end gap-1.5">
              <CheckboxChip label="同步转入重点监测" checked={promoteToMonitored} onChange={setPromoteToMonitored} />
            </div>
          </div>

          <div>
            <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
              批量适用营销渠道（留空则保留各词条原渠道）
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {channelOptions.map((option) => (
                <CheckboxChip
                  key={option.value}
                  label={option.label}
                  checked={selectedChannels.includes(option.value)}
                  onChange={() => setSelectedChannels((current) => toggleValue(current, option.value))}
                />
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              className={DISABLED_BTN_CLASS}
              disabled={selectedIds.length === 0 || isBatchPending}
              onClick={() =>
                precisionMutation.mutate({ itemIds: [...selectedIds], ownerName: ownerName.trim() || undefined })
              }
            >
              <Icon icon={CheckSquare} size={14} />
              {precisionMutation.isPending ? (
                "正在批量定级"
              ) : (
                <>
                  批量定级（已选 <span className="tabular-nums">{selectedIds.length}</span> 条）
                </>
              )}
            </Button>
          </div>
        </section>
      ) : null}

      {feedback ? (
        <p
          role="status"
          className="rounded-[8px] bg-[var(--success-bg)] px-3 py-1.5 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
        >
          {sanitizeDisplayText(feedback)}
        </p>
      ) : null}
      {errorText || queue.errorMessage ? (
        <p
          role="alert"
          className="rounded-[8px] bg-[var(--danger-bg)] px-3 py-1.5 text-[12px] leading-[18px] text-[var(--danger-fg)]"
        >
          {sanitizeDisplayText(errorText ?? queue.errorMessage ?? "")}
        </p>
      ) : null}

      {!hasCandidates ? (
        <D10StateBoundary
          state="empty"
          title="当前没有待筛候选词"
          description="可通过「手动批量添加标签」、「从产品档案挖掘」或「从 SEO 词表生成标签」生成新的候选词，再回到这里进行极速分拣。"
        />
      ) : (
        <div
          role="region"
          aria-label="各品线 MC 待筛候选池列表"
          tabIndex={0}
          className="powertools-card overflow-x-auto"
        >
          <table className="w-full table-fixed border-collapse text-left text-[12px] leading-[17px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                <th scope="col" className="w-[34px] px-2 py-2">
                  <input
                    type="checkbox"
                    aria-label="全选候选词"
                    className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
                    checked={allSelected}
                    onChange={(event) =>
                      setSelectedIds(event.target.checked ? visibleCandidates.map((item) => item.id) : [])
                    }
                  />
                </th>
                <th scope="col" className="w-auto px-2 py-2 font-medium">Hashtag</th>
                <th scope="col" className="w-[10%] px-2 py-2 font-medium">国家 · 平台</th>
                <th scope="col" className="w-[15%] px-2 py-2 font-medium">品线 · 英语参考</th>
                <th scope="col" className="w-[12%] px-2 py-2 text-right font-medium">实测声量</th>
                <th scope="col" className="w-[11%] px-2 py-2 font-medium">优先级</th>
                <th scope="col" className="w-[11%] px-2 py-2 font-medium">核验状态</th>
                <th scope="col" className="w-[224px] px-2 py-2 text-right font-medium">MC 分拣</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {visibleCandidates.map((item) => {
                const checked = selectedIds.includes(item.id);
                const isFocused = queue.focusedItemId === item.id;
                const dataOrigin = resolveDataOrigin(item);
                const hashtag = sanitizeDisplayText(formatHashtag(item.hashtag_display ?? item.keyword));
                const sourceLabel = formatCandidateSourceLabel(item.source_type);
                const countryText = countryDisplay(resolveCountry(item));
                const platformText = platformDisplay(item.platform);
                const productLineLabel = resolveItemProductLineLabel(item);
                const englishRef = sanitizeDisplayText(resolveItemEnglishRef(item));
                const meaningText = sanitizeDisplayText(formatMeaning(item.meaning_zh));
                const heatTrendText = sanitizeDisplayText(item.heat_trend || "待观察");
                const volumeView = resolveCandidateVolumeView(item);
                const originLabel = formatDataOrigin(dataOrigin);
                const shortDate = formatShortDate(item);

                return (
                  <tr
                    key={item.id}
                    ref={(node) => {
                      if (node) rowRefs.current.set(item.id, node);
                      else rowRefs.current.delete(item.id);
                    }}
                    data-testid={`candidate-row-${item.id}`}
                    data-focused={isFocused ? "true" : "false"}
                    onClick={() => {
                      queue.setFocusedItemId(item.id);
                      onOpenDrawer?.(item);
                    }}
                    className={cn(
                      "h-[46px] cursor-pointer align-middle transition-colors duration-[120ms]",
                      isFocused
                        ? "bg-[var(--brand-soft)] shadow-[inset_3px_0_0_var(--brand-primary)]"
                        : "hover:bg-[var(--bg-subtle)]",
                    )}
                  >
                    <td
                      className={cn(
                        "w-[34px] px-2 py-1",
                        isFocused ? "shadow-[inset_3px_0_0_var(--brand-primary)]" : undefined,
                      )}
                      onClick={(event) => event.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        aria-label={`选择候选词 ${hashtag}`}
                        className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
                        checked={checked}
                        onChange={() => setSelectedIds((current) => toggleValue(current, item.id))}
                      />
                    </td>
                    <td className="min-w-0 px-2 py-1">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          queue.setFocusedItemId(item.id);
                          onOpenDrawer?.(item);
                        }}
                        aria-label={`查看词条详情 ${hashtag}`}
                        className="block max-w-full truncate text-left font-mono text-[12px] leading-[16px] font-semibold text-[var(--brand-primary)] hover:underline"
                        title={hashtag}
                      >
                        {hashtag}
                      </button>
                      <span className="block truncate text-[11px] leading-[15px] text-[var(--text-muted)]" title={meaningText}>
                        {meaningText}
                      </span>
                    </td>
                    <td
                      className="min-w-0 px-2 py-1 text-[var(--text-secondary)]"
                      title={`${countryText} · ${platformText} · 来源：${sourceLabel}`}
                    >
                      <span className="block truncate text-[12px] leading-[16px] font-medium text-[var(--text-primary)]">
                        {countryText}
                      </span>
                      <span className="flex min-w-0 items-center gap-1 text-[11px] leading-[15px]">
                        <span
                          aria-hidden="true"
                          className="status-dot"
                          style={{ backgroundColor: sourceDotColor(item.source_type) }}
                        />
                        <span className="truncate">{platformText}</span>
                      </span>
                    </td>
                    <td className="min-w-0 px-2 py-1 text-[var(--text-secondary)]">
                      <span
                        className="block truncate text-[12px] leading-[16px] font-medium text-[var(--text-primary)]"
                        title={productLineLabel}
                      >
                        {productLineLabel}
                      </span>
                      <span className="block truncate text-[11px] leading-[15px] text-[var(--text-muted)]" title={englishRef}>
                        {englishRef}
                      </span>
                    </td>
                    <td className="min-w-0 px-2 py-1 text-right">
                      <div className="num-stacked-cell">
                        <span className="max-w-full truncate text-[12px] leading-[16px] font-semibold text-[var(--text-primary)]">
                          {volumeView.primaryText}
                        </span>
                        <span className="max-w-full truncate text-[11px] leading-[15px] text-[var(--text-muted)]">
                          {volumeView.secondaryText}
                        </span>
                      </div>
                    </td>
                    <td className="min-w-0 px-2 py-1">
                      <div className="flex min-w-0 flex-col items-start gap-0.5">
                        <StatusBadge
                          variant={priorityBadgeVariant(resolveUsagePriority(item))}
                          className="max-w-full px-2 py-0.5 text-[11px] leading-[16px] [&>span]:truncate"
                        >
                          {resolveUsagePriority(item)}
                        </StatusBadge>
                        <span className="block max-w-full truncate tabular-nums text-[11px] leading-[14px] text-[var(--text-muted)]">
                          {heatTrendText}
                        </span>
                      </div>
                    </td>
                    <td className="min-w-0 px-2 py-1">
                      <span className="flex min-w-0 items-center gap-1.5 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]">
                        <span
                          aria-hidden="true"
                          className="status-dot"
                          style={{ backgroundColor: volumeView.dotVar }}
                        />
                        <span className="truncate">{volumeView.statusLabel}</span>
                      </span>
                      <span
                        className="block truncate tabular-nums text-[11px] leading-[15px] text-[var(--text-muted)]"
                        title={`${sourceLabel} · ${originLabel} · ${formatDataUpdatedAt(item)}`}
                      >
                        {sourceLabel !== "未测" ? sourceLabel : originLabel} · {shortDate}
                      </span>
                    </td>
                    <td
                      className="w-[224px] px-2 py-1 text-right whitespace-nowrap"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <div className="inline-flex items-center justify-end gap-1">
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          className={cn("min-h-[30px] whitespace-nowrap px-2.5 text-[12px]", DISABLED_BTN_CLASS)}
                          disabled={isBatchPending}
                          aria-label={`${hashtag} 保留监测`}
                          onClick={() => runSingleTriage(item.id, "retain_monitor")}
                        >
                          保留监测
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className={cn("min-h-[30px] whitespace-nowrap px-2.5 text-[12px]", DISABLED_BTN_CLASS)}
                          disabled={isBatchPending}
                          aria-label={`${hashtag} 仅保留`}
                          onClick={() => runSingleTriage(item.id, "retain_only")}
                        >
                          仅保留
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className={cn(
                            "min-h-[30px] whitespace-nowrap border-[var(--danger-border)] bg-[var(--danger-bg)] px-2.5 text-[12px] text-[var(--danger-fg)] hover:bg-[var(--danger-border)] hover:text-[var(--danger-fg)]",
                            DISABLED_BTN_CLASS,
                          )}
                          disabled={isBatchPending}
                          aria-label={`${hashtag} 剔除`}
                          onClick={() => runSingleTriage(item.id, "exclude")}
                        >
                          剔除
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div
            data-testid="candidates-pagination"
            className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-2 text-[12px] leading-[18px] text-[var(--text-secondary)]"
          >
            <span className="tabular-nums">
              第 {startItem}-{endItem} 条 / 共 {effectiveTotal} 条
            </span>

            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="每页条数" className="inline-flex items-center gap-1">
                {([25, 50] as const).map((size) => {
                  const active = safeLimit === size;
                  return (
                    <button
                      key={size}
                      type="button"
                      aria-pressed={active}
                      disabled={!onLimitChange}
                      onClick={() => onLimitChange?.(size)}
                      className={cn(
                        "inline-flex h-[28px] items-center rounded-full border px-2.5 text-[12px] leading-[16px] tabular-nums transition-colors duration-[120ms]",
                        active
                          ? "border-[var(--brand-primary)] bg-[var(--brand-soft)] font-semibold text-[var(--brand-soft-fg)]"
                          : "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]",
                        DISABLED_BTN_CLASS,
                      )}
                    >
                      {size} 条/页
                    </button>
                  );
                })}
              </div>

              <div className="inline-flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className={cn("h-[28px] min-h-[28px] gap-1 px-2 text-[12px]", DISABLED_BTN_CLASS)}
                  disabled={!canPrev}
                  onClick={() => onOffsetChange?.(Math.max(0, safeOffset - safeLimit))}
                >
                  <Icon icon={ChevronLeft} size={13} />
                  <span>上一页</span>
                </Button>
                <span className="min-w-[44px] text-center tabular-nums text-[12px] font-medium text-[var(--text-primary)]">
                  {currentPage} / {totalPages}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className={cn("h-[28px] min-h-[28px] gap-1 px-2 text-[12px]", DISABLED_BTN_CLASS)}
                  disabled={!canNext}
                  onClick={() => onOffsetChange?.(safeOffset + safeLimit)}
                >
                  <span>下一页</span>
                  <Icon icon={ChevronRight} size={13} />
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <UndoToastBar
        open={queue.undoEntry !== null}
        message={undoToastMessage}
        remainingSeconds={queue.remainingSeconds}
        onUndo={queue.undoLast}
        onDismiss={queue.dismissUndo}
      />
    </div>
  );
}
