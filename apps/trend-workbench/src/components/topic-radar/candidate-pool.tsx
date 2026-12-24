"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckSquare } from "lucide-react";
import {
  batchClassifyTopicRadarItems,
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
  dataOriginBadgeVariant,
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

function sourceBadgeVariant(
  sourceType: string,
): "info" | "success" | "warning" | "neutral" {
  if (sourceType === "import") return "info";
  if (sourceType === "profile_exploration") return "success";
  if (sourceType === "manual") return "warning";
  return "neutral";
}

type CandidateActionVariables = Readonly<{
  mode: "mc" | "precision";
  itemIds: string[];
  mcAction?: McTriageAction;
  ownerName?: string;
}>;

export type CandidatePoolProps = Readonly<{
  meta?: TopicRadarMeta;
  candidates: readonly TopicRadarItem[];
  total: number;
  loading: boolean;
  error?: unknown;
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
  onRetry,
  onClassified,
  onOpenDrawer,
}: CandidatePoolProps) {
  const queryClient = useQueryClient();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [usagePriority, setUsagePriority] = useState("P1重点推荐");
  const [relevanceLevel, setRelevanceLevel] = useState("高");
  const [selectedChannels, setSelectedChannels] = useState<string[]>([]);
  const [ownerName, setOwnerName] = useState("");
  const [promoteToMonitored, setPromoteToMonitored] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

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

  const hasCandidates = candidates.length > 0;
  const allSelected =
    hasCandidates &&
    candidates.every((item) => selectedIds.includes(item.id));

  const mutation = useMutation({
    mutationFn: (variables: CandidateActionVariables) => {
      if (variables.mode === "mc") {
        if (!variables.mcAction) {
          throw new Error("缺少分拣动作，请重试。");
        }
        const payload: BatchClassifyPayload = {
          item_ids: variables.itemIds,
          mc_action: variables.mcAction,
          owner_name: variables.ownerName?.trim() || undefined,
        };
        return batchClassifyTopicRadarItems(payload);
      }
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
    onSuccess: (data, variables) => {
      if (
        !data ||
        typeof data.updated_count !== "number" ||
        !Number.isFinite(data.updated_count) ||
        !Array.isArray(data.items)
      ) {
        setFeedback(null);
        setErrorText("批量操作结果字段不完整，未能确认处理结果");
        return;
      }
      if (variables.mode === "mc" && variables.mcAction) {
        setFeedback(
          formatMcTriageFeedback(variables.mcAction, data.updated_count),
        );
      } else {
        setFeedback(
          `已批量定级 ${data.updated_count} 条候选词${
            promoteToMonitored
              ? "并转入重点监测（Facebook 之外的词条会自动开启每日更新）"
              : ""
          }`,
        );
      }
      setErrorText(null);
      if (variables.mode === "mc" && variables.itemIds.length === 1) {
        setSelectedIds((current) =>
          current.filter((id) => id !== variables.itemIds[0]),
        );
      } else {
        setSelectedIds([]);
      }
      void queryClient.invalidateQueries({ queryKey: ["topic-radar"] });
      void queryClient.invalidateQueries({ queryKey: ["overview-probes"] });
      onClassified?.();
    },
    onError: (mutationError) => {
      setFeedback(null);
      setErrorText(getErrorMessage(mutationError));
    },
  });

  function runMcAction(
    itemIds: readonly string[],
    action: McTriageAction,
  ): void {
    const ids = itemIds.filter((id) => id.trim().length > 0);
    if (ids.length === 0 || mutation.isPending) return;
    setFeedback(null);
    setErrorText(null);
    mutation.mutate({
      mode: "mc",
      itemIds: ids,
      mcAction: action,
      ownerName: ownerName.trim() || undefined,
    });
  }

  function runPrecisionClassify(): void {
    if (selectedIds.length === 0 || mutation.isPending) return;
    setFeedback(null);
    setErrorText(null);
    mutation.mutate({
      mode: "precision",
      itemIds: [...selectedIds],
      ownerName: ownerName.trim() || undefined,
    });
  }

  if (loading && candidates.length === 0) {
    return (
      <D10StateBoundary
        state="loading"
        title="正在读取各品线 MC 待筛候选池"
        description="加载待筛选候选词，可按品线负责人与三键极速分拣处理。"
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

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-[8px] bg-[var(--surface-secondary)] p-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
              各品线 MC 待筛候选池
            </h2>
            <p className="mt-1 tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
              候选池共 {total} 条，当前展示 {candidates.length} 条；已选中{" "}
              {selectedIds.length} 条。使用三键极速分拣，或展开精细定级补充属性。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() =>
                setSelectedIds(candidates.map((item) => item.id))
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

        <div className="mt-3 flex flex-col gap-3 rounded-[6px] bg-[var(--canvas)] p-3">
          <InputField
            label="品线 MC 负责人"
            value={ownerName}
            placeholder="未指派"
            hint="用于批量指派负责人；填写后单行与批量分拣会同步写入。"
            onChange={(event) => setOwnerName(event.target.value)}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={selectedIds.length === 0 || mutation.isPending}
              onClick={() => runMcAction(selectedIds, "retain_monitor")}
            >
              保留+监测
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={selectedIds.length === 0 || mutation.isPending}
              onClick={() => runMcAction(selectedIds, "retain_only")}
            >
              仅保留
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-fg)] hover:bg-[var(--danger-border)] hover:text-[var(--danger-fg)]"
              disabled={selectedIds.length === 0 || mutation.isPending}
              onClick={() => runMcAction(selectedIds, "exclude")}
            >
              剔除
            </Button>
            <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              {mutation.isPending
                ? "正在提交分拣，请稍候。"
                : "先勾选候选词再用顶部按钮，或直接在行尾分拣。"}
            </span>
          </div>
        </div>

        <details className="mt-3 rounded-[6px] bg-[var(--canvas)] p-3">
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
              disabled={selectedIds.length === 0 || mutation.isPending}
              onClick={runPrecisionClassify}
            >
              <Icon icon={CheckSquare} size={14} />
              {mutation.isPending && mutation.variables?.mode === "precision"
                ? "正在批量定级"
                : (
                    <>
                      批量定级（已选{" "}
                      <span className="tabular-nums">
                        {selectedIds.length}
                      </span>{" "}
                      条）
                    </>
                  )}
            </Button>
            <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              定级后词条会进入 Hashtag 词库，可随时点开继续完善属性。
            </span>
          </div>
        </details>

        {feedback ? (
          <p
            role="status"
            className="mt-3 rounded-[6px] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)] tabular-nums"
          >
            {feedback}
          </p>
        ) : null}
        {errorText ? (
          <p
            role="alert"
            className="mt-3 rounded-[6px] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
          >
            {errorText}
          </p>
        ) : null}
      </section>

      {!hasCandidates ? (
        <D10StateBoundary
          state="empty"
          title="当前没有待筛候选词"
          description="可通过「手动批量添加标签」、「从产品档案挖掘」或「从 SEO 词表生成标签」生成新的候选词，再回到这里进行三键分拣。"
        />
      ) : (
        <div
          role="region"
          aria-label="各品线 MC 待筛候选池列表"
          tabIndex={0}
          className="overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]"
        >
          <table className="w-full min-w-[1280px] border-collapse text-left text-[12px] leading-[18px]">
            <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
              <tr>
                <th scope="col" className="w-10 px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label="全选候选词"
                    className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
                    checked={allSelected}
                    onChange={(event) =>
                      setSelectedIds(
                        event.target.checked
                          ? candidates.map((item) => item.id)
                          : [],
                      )
                    }
                  />
                </th>
                <th scope="col" className="min-w-[170px] px-3 py-2 font-medium">
                  Hashtag
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  来源标签
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  国家 · 平台
                </th>
                <th
                  scope="col"
                  className="min-w-[180px] px-3 py-2 font-medium"
                >
                  所属品线 / 英语参考
                </th>
                <th
                  scope="col"
                  className="px-3 py-2 text-right font-medium"
                >
                  实测话题量（原生口径+单位）
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  当前优先级
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  数据来源 / 更新时间
                </th>
                <th
                  scope="col"
                  className="min-w-[260px] px-3 py-2 font-medium"
                >
                  快速分拣
                </th>
              </tr>
            </thead>
            <tbody>
              {candidates.map((item) => {
                const checked = selectedIds.includes(item.id);
                const dataOrigin = resolveDataOrigin(item);
                const hashtag = formatHashtag(
                  item.hashtag_display ?? item.keyword,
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
                const englishRef = resolveItemEnglishRef(item);
                const meaningText = sanitizeDisplayText(
                  formatMeaning(item.meaning_zh),
                );
                const heatTrendText = sanitizeDisplayText(
                  item.heat_trend || "未测",
                );
                return (
                  <tr
                    key={item.id}
                    onClick={() => onOpenDrawer?.(item)}
                    className="cursor-pointer border-t border-[var(--border-hairline)] align-top hover:bg-[var(--surface-secondary)]"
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
                          onOpenDrawer?.(item);
                        }}
                        aria-label={`查看词条详情 ${hashtag}`}
                        className="font-mono font-medium text-[var(--brand-primary)] hover:underline"
                      >
                        {hashtag}
                      </button>
                      <span
                        className="mt-0.5 block max-w-[220px] truncate text-[11px] leading-[16px] text-[var(--text-muted)]"
                        title={meaningText}
                      >
                        {meaningText}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge
                        variant={sourceBadgeVariant(item.source_type)}
                        className="w-fit"
                      >
                        {sourceLabel}
                      </StatusBadge>
                    </td>
                    <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                      <span className="font-medium text-[var(--text-primary)]">
                        {resolveCountry(item)}
                      </span>
                      <span className="mt-0.5 block">
                        {platformDisplay(item.platform)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                      <span className="block font-medium text-[var(--text-primary)]">
                        {productLineLabel}
                      </span>
                      <span className="mt-0.5 block break-words">
                        {englishRef}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-[var(--text-primary)]">
                      <span className="font-medium">{volumeWithUnit}</span>
                      <span className="mt-0.5 block text-[11px] leading-[16px] text-[var(--text-muted)]">
                        {caliber}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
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
                    <td className="px-3 py-2.5">
                      <StatusBadge
                        variant={dataOriginBadgeVariant(dataOrigin)}
                        className="w-fit"
                      >
                        {formatDataOrigin(dataOrigin)}
                      </StatusBadge>
                      <span className="mt-1 block tabular-nums text-[11px] leading-[16px] text-[var(--text-muted)]">
                        {formatDataUpdatedAt(item)}
                      </span>
                    </td>
                    <td
                      className="px-3 py-2.5"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          disabled={mutation.isPending}
                          aria-label={`${hashtag} 保留+监测`}
                          onClick={() =>
                            runMcAction([item.id], "retain_monitor")
                          }
                        >
                          保留+监测
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={mutation.isPending}
                          aria-label={`${hashtag} 仅保留`}
                          onClick={() =>
                            runMcAction([item.id], "retain_only")
                          }
                        >
                          仅保留
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-fg)] hover:bg-[var(--danger-border)] hover:text-[var(--danger-fg)]"
                          disabled={mutation.isPending}
                          aria-label={`${hashtag} 剔除`}
                          onClick={() => runMcAction([item.id], "exclude")}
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
    </div>
  );
}
