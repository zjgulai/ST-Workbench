"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckSquare } from "lucide-react";
import {
  batchClassifyTopicRadarItems,
  type TopicRadarItem,
  type TopicRadarMeta,
} from "@/lib/api/topic-radar";
import { getErrorMessage } from "@/lib/api-client";
import {
  MARKETING_CHANNELS,
  RELEVANCE_LEVELS,
  USAGE_PRIORITIES,
  dataOriginBadgeVariant,
  formatDataOrigin,
  formatDataUpdatedAt,
  formatHashtag,
  formatMeaning,
  formatPrimaryVolume,
  metaOptionList,
  platformDisplay,
  priorityBadgeVariant,
  resolveCountry,
  resolveDataOrigin,
  resolveStatCaliber,
  resolveTagType,
  resolveUsagePriority,
  trendBadgeVariant,
} from "@/lib/topic-radar";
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

export type CandidatePoolProps = Readonly<{
  meta?: TopicRadarMeta;
  candidates: readonly TopicRadarItem[];
  total: number;
  loading: boolean;
  error?: unknown;
  onRetry: () => void;
  onClassified?: () => void;
}>;

export function CandidatePool({
  meta,
  candidates,
  total,
  loading,
  error,
  onRetry,
  onClassified,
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

  const allSelected =
    candidates.length > 0 &&
    candidates.every((item) => selectedIds.includes(item.id));

  const mutation = useMutation({
    mutationFn: () =>
      batchClassifyTopicRadarItems({
        item_ids: selectedIds,
        usage_priority: usagePriority,
        relevance_level: relevanceLevel,
        marketing_channels:
          selectedChannels.length > 0 ? selectedChannels : undefined,
        owner_name: ownerName.trim() || undefined,
        promote_to_monitored: promoteToMonitored ? true : undefined,
      }),
    onSuccess: (data) => {
      setFeedback(
        `已批量定级 ${data.updated_count} 条候选词${promoteToMonitored ? "并转入重点监测（P0/P1 非 FB 自动开启每日更新）" : ""}`,
      );
      setErrorText(null);
      setSelectedIds([]);
      void queryClient.invalidateQueries({ queryKey: ["topic-radar"] });
      void queryClient.invalidateQueries({ queryKey: ["overview-probes"] });
      onClassified?.();
    },
    onError: (mutationError) => {
      setFeedback(null);
      setErrorText(getErrorMessage(mutationError));
    },
  });

  if (loading && candidates.length === 0) {
    return (
      <D10StateBoundary
        state="loading"
        title="正在读取去重候选词池"
        description="加载 status=candidate 的未定级词条，支持多选批量设置优先级、相关性、营销渠道与负责人。"
      />
    );
  }

  if (error) {
    return (
      <D10StateBoundary
        state="error"
        title="候选词池读取失败"
        description="无法读取候选词列表；这不代表当前工作区没有候选词。"
        details={getErrorMessage(error)}
        onRetry={onRetry}
      />
    );
  }

  if (candidates.length === 0) {
    return (
      <D10StateBoundary
        state="empty"
        title="当前没有待定级候选词"
        description="可通过「基于产品档案挖掘」或「批量录入原生词」生成新的候选词条，再回到本页批量定级并纳入重点监测。"
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
              批量定级与纳入重点监测
            </h2>
            <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
              候选池共 {total} 条，当前展示 {candidates.length} 条；已选中 {selectedIds.length} 条。设为 P0必须使用 或 P1重点推荐 且转入重点监测后，非 FB 词条自动开启每日更新。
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
              disabled={allSelected}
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
          <InputField
            label="批量指派负责人"
            value={ownerName}
            placeholder="未指派"
            onChange={(event) => setOwnerName(event.target.value)}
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

        {feedback ? (
          <p
            role="status"
            className="mt-3 rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
          >
            {feedback}
          </p>
        ) : null}
        {errorText ? (
          <p
            role="alert"
            className="mt-3 rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
          >
            {errorText}
          </p>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="primary"
            disabled={selectedIds.length === 0 || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            <Icon icon={CheckSquare} size={14} />
            {mutation.isPending
              ? "正在批量定级"
              : `批量定级（已选 ${selectedIds.length} 条）`}
          </Button>
          <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            定级后词条进入 Hashtag 地图主底表，可在主底表点击行继续编辑 15 列明细。
          </span>
        </div>
      </section>

      <div className="overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]">
        <table className="w-full min-w-[1120px] border-collapse text-left text-[12px] leading-[18px]">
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
              <th scope="col" className="px-3 py-2 font-medium">
                Hashtag
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                标签含义
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                适用国家 / 平台
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                标签类型
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                当前优先级
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                话题量 / 口径
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                来源
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                数据更新时间
              </th>
            </tr>
          </thead>
          <tbody>
            {candidates.map((item) => {
              const checked = selectedIds.includes(item.id);
              const trendVariant = trendBadgeVariant(item.heat_trend);
              return (
                <tr
                  key={item.id}
                  className="border-t border-[var(--border-hairline)] align-top hover:bg-[var(--surface-secondary)]"
                >
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={`选择候选词 ${formatHashtag(item.hashtag_display ?? item.keyword)}`}
                      className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
                      checked={checked}
                      onChange={() =>
                        setSelectedIds((current) =>
                          toggleValue(current, item.id),
                        )
                      }
                    />
                  </td>
                  <td className="px-3 py-2 font-mono font-medium text-[var(--text-primary)]">
                    {formatHashtag(item.hashtag_display ?? item.keyword)}
                  </td>
                  <td className="px-3 py-2 text-[var(--text-secondary)]">
                    {formatMeaning(item.meaning_zh)}
                  </td>
                  <td className="px-3 py-2 text-[var(--text-secondary)]">
                    <span className="font-medium text-[var(--text-primary)]">
                      {resolveCountry(item)}
                    </span>
                    <span className="mt-0.5 block">
                      {platformDisplay(item.platform)}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge variant="neutral">
                      {resolveTagType(item)}
                    </StatusBadge>
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge
                      variant={priorityBadgeVariant(resolveUsagePriority(item))}
                    >
                      {resolveUsagePriority(item)}
                    </StatusBadge>
                    {item.heat_trend ? (
                      <StatusBadge variant={trendVariant} className="mt-1">
                        {item.heat_trend}
                      </StatusBadge>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-[var(--text-primary)]">
                    {formatPrimaryVolume(item)}
                    <span className="mt-0.5 block text-[11px] text-[var(--text-muted)]">
                      {resolveStatCaliber(item)}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-[var(--text-muted)]">
                    {item.source_type}
                    <StatusBadge
                      variant={dataOriginBadgeVariant(resolveDataOrigin(item))}
                      className="mt-1 w-fit"
                    >
                      {formatDataOrigin(resolveDataOrigin(item))}
                    </StatusBadge>
                  </td>
                  <td className="px-3 py-2 tabular-nums text-[var(--text-muted)]">
                    {formatDataUpdatedAt(item)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
