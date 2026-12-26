"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckSquare } from "lucide-react";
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
  formatCandidateSourceLabel,
  formatDataOrigin,
  formatDataUpdatedAt,
  formatHashtag,
  formatMeaning,
  formatPrimaryVolume,
  formatVolumeUnitLabel,
  metaOptionList,
  platformDisplay,
  priorityBadgeVariant,
  resolveCountry,
  resolveDataOrigin,
  resolveItemEnglishRef,
  resolveItemProductLineLabel,
  resolveStatCaliber,
  resolveUsagePriority,
} from "@/lib/topic-radar";
import { formatMcTriageFeedback } from "@/lib/topic-radar-analytics";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import {
  useTriageCommandQueue,
  type TriageSnapshot,
} from "@/lib/interaction/useTriageCommandQueue";
import { cn } from "@/lib/utils";
import { UndoToastBar } from "@/components/ui/UndoToastBar";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip, SelectField } from "@/components/ui/form-controls";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { StatusBadge } from "@/components/ui/status-badge";
import { Icon } from "@/components/ui/icon";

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
  if (action === "retain_monitor") return "保留+监测";
  if (action === "retain_only") return "仅保留";
  if (action === "exclude") return "剔除";
  return "处理";
}

type PrecisionVariables = Readonly<{
  itemIds: string[];
  ownerName?: string;
}>;

export type CandidatePoolProps = Readonly<{
  meta?: TopicRadarMeta;
  candidates: readonly TopicRadarItem[];
  total: number;
  loading: boolean;
  error?: unknown;
  keyboardActive?: boolean;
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
  onRetry,
  onClassified,
  onOpenDrawer,
}: CandidatePoolProps) {
  const queryClient = useQueryClient();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [hiddenIds, setHiddenIds] = useState<readonly string[]>([]);
  const [usagePriority, setUsagePriority] = useState("P1重点推荐");
  const [relevanceLevel, setRelevanceLevel] = useState("高");
  const [selectedChannels, setSelectedChannels] = useState<string[]>([]);
  const [ownerName, setOwnerName] = useState("");
  const [promoteToMonitored, setPromoteToMonitored] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const rowRefs = useRef<Map<string, HTMLTableRowElement>>(new Map());

  const priorityOptions = useMemo(
    () => metaOptionList(meta, "usage_priorities", USAGE_PRIORITIES),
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

  const visibleCandidates = useMemo(
    () => candidates.filter((item) => !hiddenIds.includes(item.id)),
    [candidates, hiddenIds],
  );
  const visibleItemIds = useMemo(
    () => visibleCandidates.map((item) => item.id),
    [visibleCandidates],
  );
  const candidateById = useMemo(() => {
    const map = new Map<string, TopicRadarItem>();
    for (const item of candidates) {
      map.set(item.id, item);
    }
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
        keyword: sanitizeDisplayText(
          formatHashtag(target.hashtag_display ?? target.keyword),
        ),
        status: target.status || "candidate",
        usage_priority: target.usage_priority ?? null,
        auto_update_enabled: target.auto_update_enabled === true,
        owner_name: target.owner_name ?? null,
      };
    },
    [candidateById],
  );

  const getRowElement = useCallback(
    (itemId: string): HTMLElement | null => rowRefs.current.get(itemId) ?? null,
    [],
  );

  const handleOpenItem = useCallback(
    (itemId: string) => {
      const target = candidateById.get(itemId);
      if (target) onOpenDrawer?.(target);
    },
    [candidateById, onOpenDrawer],
  );

  const handleOptimisticAction = useCallback((itemId: string) => {
    setHiddenIds((current) =>
      current.includes(itemId) ? current : [...current, itemId],
    );
    setSelectedIds((current) => current.filter((id) => id !== itemId));
  }, []);

  const handleExecuteSingleAction = useCallback(
    async (
      itemId: string,
      action: McTriageAction,
    ): Promise<void> => {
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
        const message = getErrorMessage(err);
        setErrorText(message);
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
        setHiddenIds((current) =>
          current.filter((id) => id !== snapshot.itemId),
        );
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
    mutationFn: ({
      itemIds,
      mcAction,
    }: {
      itemIds: string[];
      mcAction: McTriageAction;
    }) =>
      batchClassifyTopicRadarItems({
        item_ids: itemIds,
        mc_action: mcAction,
        owner_name: ownerName.trim() || undefined,
      }),
    onSuccess: (data, variables) => {
      setFeedback(
        formatMcTriageFeedback(variables.mcAction, data.updated_count),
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

  const precisionMutation = useMutation({
    mutationFn: (variables: PrecisionVariables) => {
      const payload: BatchClassifyPayload = {
        item_ids: variables.itemIds,
        usage_priority: usagePriority,
        relevance_level: relevanceLevel,
        marketing_channels:
          selectedChannels.length > 0 ? selectedChannels : undefined,
        owner_name: variables.ownerName?.trim() || undefined,
        promote_to_monitored: promoteToMonitored ? true : undefined,
      };
      return batchClassifyTopicRadarItems(payload);
    },
    onSuccess: (data) => {
      setFeedback(
        `已批量定级 ${data.updated_count} 条候选词${
          promoteToMonitored
            ? "并转入重点监测（Facebook 之外的词条会自动开启每日更新）"
            : ""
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
  const allSelected =
    hasCandidates &&
    visibleCandidates.every((item) => selectedIds.includes(item.id));
  const isBatchPending =
    batchMcMutation.isPending || precisionMutation.isPending;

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
    <div className="flex flex-col gap-4">
      <section className="powertools-card flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
              各品线 MC 待筛候选池
            </h2>
            <p className="mt-1 tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
              候选池共 {Math.max(0, total - hiddenIds.length)} 条，当前展示{" "}
              {visibleCandidates.length} 条；已选中 {selectedIds.length} 条。
              {queue.pendingCount > 0
                ? ` 正在提交 ${queue.pendingCount} 项操作。`
                : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() =>
                setSelectedIds(visibleCandidates.map((item) => item.id))
              }
              disabled={!hasCandidates || allSelected}
            >
              全选当前展示
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setSelectedIds([])}
              disabled={selectedIds.length === 0}
            >
              清空选择
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-3 rounded-[12px] bg-[var(--bg-subtle)] p-3.5">
          <div className="grid gap-3 md:grid-cols-[minmax(0,280px)_1fr] md:items-end">
            <InputField
              label="品线 MC 负责人"
              value={ownerName}
              placeholder="未指派"
              hint="填写后单行与批量分拣会同步写入"
              onChange={(event) => setOwnerName(event.target.value)}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={selectedIds.length === 0 || isBatchPending}
                onClick={() => runBatchMcAction("retain_monitor")}
              >
                保留+监测
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={selectedIds.length === 0 || isBatchPending}
                onClick={() => runBatchMcAction("retain_only")}
              >
                仅保留
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-fg)] hover:bg-[var(--danger-border)] hover:text-[var(--danger-fg)]"
                disabled={selectedIds.length === 0 || isBatchPending}
                onClick={() => runBatchMcAction("exclude")}
              >
                剔除
              </Button>
              <span
                aria-label="快捷键提示"
                className="ml-auto inline-flex flex-wrap items-center gap-1.5 text-[11px] leading-[16px] text-[var(--text-muted)]"
              >
                <kbd className="rounded-[4px] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)]">
                  J / K
                </kbd>
                <span>上下</span>
                <kbd className="rounded-[4px] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)]">
                  Enter
                </kbd>
                <span>详情</span>
                <kbd className="rounded-[4px] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)]">
                  1 / 2 / 3
                </kbd>
                <span>极速分拣</span>
                <kbd className="rounded-[4px] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)]">
                  Z
                </kbd>
                <span>撤销</span>
              </span>
            </div>
          </div>
        </div>

        <details className="rounded-[10px] bg-[var(--bg-subtle)] p-3">
          <summary className="cursor-pointer text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
            精细定级与补充属性（可选）
          </summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
              <CheckboxChip
                label="同步转入重点监测"
                checked={promoteToMonitored}
                onChange={setPromoteToMonitored}
              />
            </div>
          </div>

          <div className="mt-3">
            <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
              批量适用营销渠道（留空则保留各词条原渠道）
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {channelOptions.map((option) => (
                <CheckboxChip
                  key={option.value}
                  label={option.label}
                  checked={selectedChannels.includes(option.value)}
                  onChange={() =>
                    setSelectedChannels((current) =>
                      toggleValue(current, option.value),
                    )
                  }
                />
              ))}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={selectedIds.length === 0 || isBatchPending}
              onClick={() =>
                precisionMutation.mutate({
                  itemIds: [...selectedIds],
                  ownerName: ownerName.trim() || undefined,
                })
              }
            >
              <Icon icon={CheckSquare} size={14} />
              {precisionMutation.isPending ? (
                "正在批量定级"
              ) : (
                <>
                  批量定级（已选{" "}
                  <span className="tabular-nums">{selectedIds.length}</span>{" "}
                  条）
                </>
              )}
            </Button>
          </div>
        </details>

        {feedback ? (
          <p
            role="status"
            className="rounded-[8px] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
          >
            {sanitizeDisplayText(feedback)}
          </p>
        ) : null}
        {errorText || queue.errorMessage ? (
          <p
            role="alert"
            className="rounded-[8px] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
          >
            {sanitizeDisplayText(errorText ?? queue.errorMessage ?? "")}
          </p>
        ) : null}
      </section>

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
          <table className="w-full min-w-[1180px] border-collapse text-left text-[12px] leading-[18px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                <th scope="col" className="w-10 px-3 py-3">
                  <input
                    type="checkbox"
                    aria-label="全选候选词"
                    className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
                    checked={allSelected}
                    onChange={(event) =>
                      setSelectedIds(
                        event.target.checked
                          ? visibleCandidates.map((item) => item.id)
                          : [],
                      )
                    }
                  />
                </th>
                <th scope="col" className="min-w-[180px] px-3 py-3 font-medium">
                  Hashtag
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  来源
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  市场 · 平台
                </th>
                <th scope="col" className="min-w-[160px] px-3 py-3 font-medium">
                  所属品线 / 英语参考
                </th>
                <th scope="col" className="px-3 py-3 text-right font-medium">
                  实测话题量
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  当前优先级
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  数据来源 / 更新
                </th>
                <th
                  scope="col"
                  className="min-w-[270px] px-3 py-3 text-right font-medium"
                >
                  极速分拣（1 / 2 / 3）
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {visibleCandidates.map((item) => {
                const checked = selectedIds.includes(item.id);
                const isFocused = queue.focusedItemId === item.id;
                const dataOrigin = resolveDataOrigin(item);
                const hashtag = sanitizeDisplayText(
                  formatHashtag(item.hashtag_display ?? item.keyword),
                );
                const caliber = resolveStatCaliber(item);
                const volumeText = formatPrimaryVolume(item);
                const unit = formatVolumeUnitLabel(caliber);
                const volumeWithUnit =
                  volumeText === "未测" || volumeText === "不可获取"
                    ? volumeText
                    : unit.length > 0
                      ? `${volumeText} ${unit}`
                      : volumeText;
                const sourceLabel = formatCandidateSourceLabel(item.source_type);
                const productLineLabel = resolveItemProductLineLabel(item);
                const englishRef = sanitizeDisplayText(
                  resolveItemEnglishRef(item),
                );
                const meaningText = sanitizeDisplayText(
                  formatMeaning(item.meaning_zh),
                );
                const heatTrendText = sanitizeDisplayText(
                  item.heat_trend || "待观察",
                );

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
                      "h-[54px] cursor-pointer align-middle transition-colors duration-[120ms]",
                      isFocused
                        ? "bg-[var(--brand-soft)]"
                        : "hover:bg-[var(--bg-subtle)]",
                    )}
                  >
                    <td
                      className="px-3 py-2.5"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        aria-label={`选择候选词 ${hashtag}`}
                        className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
                        checked={checked}
                        onChange={() =>
                          setSelectedIds((current) =>
                            toggleValue(current, item.id),
                          )
                        }
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          queue.setFocusedItemId(item.id);
                          onOpenDrawer?.(item);
                        }}
                        aria-label={`查看词条详情 ${hashtag}`}
                        className="font-mono text-[13px] font-semibold text-[var(--brand-primary)] hover:underline"
                      >
                        {hashtag}
                      </button>
                      <span
                        className="mt-0.5 block max-w-[210px] truncate text-[11px] leading-[16px] text-[var(--text-muted)]"
                        title={meaningText}
                      >
                        {meaningText}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                        <span
                          aria-hidden="true"
                          className="status-dot"
                          style={{
                            backgroundColor: sourceDotColor(item.source_type),
                          }}
                        />
                        {sourceLabel}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-[var(--text-secondary)]">
                      <span className="font-medium text-[var(--text-primary)]">
                        {resolveCountry(item)}
                      </span>
                      <span className="mt-0.5 block text-[11px]">
                        {platformDisplay(item.platform)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                      <span className="block font-medium text-[var(--text-primary)]">
                        {productLineLabel}
                      </span>
                      <span className="mt-0.5 block max-w-[180px] truncate text-[11px]">
                        {englishRef}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="num-stacked-cell">
                        <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                          {volumeWithUnit}
                        </span>
                        <span className="text-[11px] text-[var(--text-muted)]">
                          {caliber}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <StatusBadge
                        variant={priorityBadgeVariant(
                          resolveUsagePriority(item),
                        )}
                      >
                        {resolveUsagePriority(item)}
                      </StatusBadge>
                      <span className="mt-1 block tabular-nums text-[11px] leading-[16px] text-[var(--text-muted)]">
                        趋势：{heatTrendText}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                        {formatDataOrigin(dataOrigin)}
                      </span>
                      <span className="mt-0.5 block tabular-nums text-[11px] leading-[16px] text-[var(--text-muted)]">
                        {formatDataUpdatedAt(item)}
                      </span>
                    </td>
                    <td
                      className="px-3 py-2.5 text-right whitespace-nowrap"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          disabled={isBatchPending}
                          aria-label={`${hashtag} 保留+监测`}
                          onClick={() =>
                            runSingleTriage(item.id, "retain_monitor")
                          }
                        >
                          保留+监测
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={isBatchPending}
                          aria-label={`${hashtag} 仅保留`}
                          onClick={() =>
                            runSingleTriage(item.id, "retain_only")
                          }
                        >
                          仅保留
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-fg)] hover:bg-[var(--danger-border)] hover:text-[var(--danger-fg)]"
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
