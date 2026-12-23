"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw, Save } from "lucide-react";
import type {
  ItemUpdatePayload,
  TopicRadarItem,
  TopicRadarMeta,
} from "@/lib/api/topic-radar";
import {
  APPLICABLE_CATEGORY_OPTIONS,
  HEAT_TRENDS,
  MARKETING_CHANNELS,
  RELEVANCE_LEVELS,
  STAT_CALIBERS,
  TAG_TYPES,
  TARGET_AUDIENCE_OPTIONS,
  TOPIC_STATUS_LABELS,
  USAGE_PRIORITIES,
  formatAudienceList,
  formatCategoryList,
  formatChannelList,
  formatCount,
  formatDataUpdatedAt,
  formatFreshnessLabel,
  formatHashtag,
  formatMeaning,
  formatOwner,
  formatPrimaryVolume,
  freshnessBadgeVariant,
  heatDeltaText,
  isCoreUsablePriority,
  metaCountryOptions,
  metaOptionList,
  normalizeNfc,
  platformDisplay,
  priorityBadgeVariant,
  resolveCountry,
  dataOriginBadgeVariant,
  formatDataOrigin,
  resolveDataOrigin,
  resolveHeatTrend,
  resolveRelevance,
  resolveStatCaliber,
  resolveTagType,
  resolveUsagePriority,
  toPlatformShortCode,
  trendBadgeVariant,
} from "@/lib/topic-radar";
import { truncateIdentifier } from "@/lib/format";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import { sanitizeSamplePosts } from "@/lib/topic-radar-phase2";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip, SelectField } from "@/components/ui/form-controls";
import { StatusBadge } from "@/components/ui/status-badge";
import { Icon } from "@/components/ui/icon";

const STATUS_OPTIONS = [
  { value: "candidate", label: "候选待筛" },
  { value: "monitored", label: "重点监测" },
  { value: "archived", label: "已忽略归档" },
];

function mergeOptions(
  base: readonly { value: string; label: string }[],
  selected: readonly string[],
): { value: string; label: string }[] {
  const result = [...base];
  for (const value of selected) {
    if (!result.some((option) => option.value === value)) {
      result.push({ value, label: value });
    }
  }
  return result;
}

function toggleValue(
  current: readonly string[],
  value: string,
): string[] {
  return current.includes(value)
    ? current.filter((item) => item !== value)
    : [...current, value];
}

export type HashtagDrawerProps = Readonly<{
  item: TopicRadarItem | null;
  meta?: TopicRadarMeta;
  saving?: boolean;
  refreshing?: boolean;
  feedback?: string | null;
  errorText?: string | null;
  onClose: () => void;
  onSave: (item: TopicRadarItem, payload: ItemUpdatePayload) => void;
  onRefresh: (item: TopicRadarItem) => void;
  onCreateBrief?: (item: TopicRadarItem) => void;
}>;

export function HashtagDrawer({
  item,
  meta,
  saving = false,
  refreshing = false,
  feedback,
  errorText,
  onClose,
  onSave,
  onRefresh,
  onCreateBrief,
}: HashtagDrawerProps) {
  const [meaningZh, setMeaningZh] = useState("");
  const [tagType, setTagType] = useState("产品词");
  const [usagePriority, setUsagePriority] = useState("P3观察研究");
  const [relevanceLevel, setRelevanceLevel] = useState("中");
  const [status, setStatus] = useState("candidate");
  const [heatTrend, setHeatTrend] = useState("待观察");
  const [countryCode, setCountryCode] = useState("Global");
  const [statCaliber, setStatCaliber] = useState("其他");
  const [ownerName, setOwnerName] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedAudiences, setSelectedAudiences] = useState<string[]>([]);
  const [selectedChannels, setSelectedChannels] = useState<string[]>([]);

  useEffect(() => {
    if (!item) return;
    setMeaningZh(item.meaning_zh ?? "");
    setTagType(resolveTagType(item));
    setUsagePriority(resolveUsagePriority(item));
    setRelevanceLevel(resolveRelevance(item));
    setStatus(item.status || "candidate");
    setHeatTrend(resolveHeatTrend(item));
    setCountryCode(resolveCountry(item));
    setStatCaliber(resolveStatCaliber(item));
    setOwnerName(item.owner_name ?? "");
    setSelectedCategories([...(item.applicable_categories ?? [])]);
    setSelectedAudiences([...(item.target_audiences ?? [])]);
    setSelectedChannels([...(item.marketing_channels ?? [])]);
  }, [item]);

  const tagTypeOptions = useMemo(
    () => metaOptionList(meta, "tag_types", TAG_TYPES),
    [meta],
  );
  const priorityOptions = useMemo(
    () => metaOptionList(meta, "usage_priorities", USAGE_PRIORITIES),
    [meta],
  );
  const relevanceOptions = useMemo(
    () => metaOptionList(meta, "relevance_levels", RELEVANCE_LEVELS),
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
  const countryOptions = useMemo(() => metaCountryOptions(meta), [meta]);
  const categoryOptions = useMemo(
    () =>
      mergeOptions(
        metaOptionList(
          meta,
          "applicable_categories",
          APPLICABLE_CATEGORY_OPTIONS,
        ),
        selectedCategories,
      ),
    [meta, selectedCategories],
  );
  const audienceOptions = useMemo(
    () =>
      mergeOptions(
        metaOptionList(meta, "target_audiences", TARGET_AUDIENCE_OPTIONS),
        selectedAudiences,
      ),
    [meta, selectedAudiences],
  );
  const channelOptions = useMemo(
    () =>
      mergeOptions(
        metaOptionList(meta, "marketing_channels", MARKETING_CHANNELS),
        selectedChannels,
      ),
    [meta, selectedChannels],
  );
  const samplePosts = useMemo(
    () => sanitizeSamplePosts(item?.sample_posts ?? [], 5),
    [item],
  );

  if (!item) return null;
  const isFacebook = item.platform === "facebook";
  const hashtag = formatHashtag(item.hashtag_display ?? item.keyword);
  const dataOrigin = resolveDataOrigin(item);
  const caliberNote = item.volume_caliber_note
    ? sanitizeDisplayText(item.volume_caliber_note)
    : "未标注统计口径说明";

  function handleSave(): void {
    if (!item) return;
    const cleanedMeaning = normalizeNfc(meaningZh);
    const cleanedOwner = normalizeNfc(ownerName);
    const payload: ItemUpdatePayload = {
      meaning_zh:
        cleanedMeaning.length === 0 || cleanedMeaning === "未标注"
          ? null
          : cleanedMeaning,
      tag_type: tagType,
      usage_priority: usagePriority,
      relevance_level: relevanceLevel,
      status,
      heat_trend: heatTrend,
      country_code: countryCode,
      stat_caliber: statCaliber,
      owner_name:
        cleanedOwner.length === 0 || cleanedOwner === "未指派"
          ? null
          : cleanedOwner,
      applicable_categories: selectedCategories,
      target_audiences: selectedAudiences,
      marketing_channels: selectedChannels,
    };
    onSave(item, payload);
  }

  return (
    <OverlayPanel
      open={item !== null}
      side
      onClose={onClose}
      title={`治理词条 ${hashtag}`}
      description="直接编辑 15 列标准底表中的业务治理字段；保存后立即同步底表与分析矩阵。"
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            onClick={() => onRefresh(item)}
            disabled={refreshing || isFacebook}
            title={
              isFacebook
                ? "FB 仅手工维护，不支持自动刷新"
                : "重新执行一次离线采集并推算近期热度趋势"
            }
          >
            <Icon
              icon={RefreshCw}
              size={14}
              className={refreshing ? "animate-spin" : undefined}
            />
            {refreshing ? "刷新中" : "立即增量刷新"}
          </Button>
          {onCreateBrief ? (
            <Button
              type="button"
              variant="primary"
              onClick={() => onCreateBrief(item)}
            >
              <Icon icon={Plus} size={14} />
              立项选题简报
            </Button>
          ) : null}
          <Button
            type="button"
            variant="primary"
            onClick={handleSave}
            disabled={saving}
          >
            <Icon icon={Save} size={14} />
            {saving ? "保存中" : "保存治理属性"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <section className="flex flex-wrap items-center gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3">
          <span className="font-mono text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            {hashtag}
          </span>
          <StatusBadge variant="neutral">
            {platformDisplay(item.platform)}
          </StatusBadge>
          <StatusBadge variant="numeric">
            {toPlatformShortCode(item.platform)}
          </StatusBadge>
          <StatusBadge variant={priorityBadgeVariant(resolveUsagePriority(item))}>
            {resolveUsagePriority(item)}
          </StatusBadge>
          <StatusBadge variant={trendBadgeVariant(resolveHeatTrend(item))}>
            {resolveHeatTrend(item)}
          </StatusBadge>
          <StatusBadge variant={freshnessBadgeVariant(item)}>
            {formatFreshnessLabel(item)}
          </StatusBadge>
          <StatusBadge variant={dataOriginBadgeVariant(dataOrigin)}>
            数据来源：{formatDataOrigin(dataOrigin)}
          </StatusBadge>
          {isFacebook ? (
            <StatusBadge variant="warning">
              FB 仅手工维护，不触发自动爬虫
            </StatusBadge>
          ) : null}
          <span className="w-full font-mono text-[12px] leading-[18px] text-[var(--text-muted)]">
            normalized_key: {item.normalized_key}
          </span>
        </section>

        {feedback ? (
          <p
            role="status"
            className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
          >
            {feedback}
          </p>
        ) : null}
        {errorText ? (
          <p
            role="alert"
            className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
          >
            {errorText}
          </p>
        ) : null}

        <section
          aria-label="采集与声量观测"
          className="grid grid-cols-2 gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3 text-[12px] leading-[18px] sm:grid-cols-3"
        >
          <div>
            <p className="text-[var(--text-muted)]">话题量（主口径）</p>
            <p className="tabular-nums font-semibold text-[var(--text-primary)]">
              {formatPrimaryVolume(item)}
            </p>
          </div>
          <div>
            <p className="text-[var(--text-muted)]">主声量 / 口径</p>
            <p className="tabular-nums text-[var(--text-primary)]">
              {formatCount(item.primary_volume) ?? "未测"} {item.primary_unit || "未测"}
            </p>
          </div>
          <div>
            <p className="text-[var(--text-muted)]">辅声量 / 口径</p>
            <p className="tabular-nums text-[var(--text-primary)]">
              {formatCount(item.secondary_volume) ?? "未测"} {item.secondary_unit || "未测"}
            </p>
          </div>
          <div>
            <p className="text-[var(--text-muted)]">热度分 heat_score</p>
            <p className="tabular-nums text-[var(--text-primary)]">
              {Number.isFinite(item.heat_score)
                ? item.heat_score.toFixed(1)
                : "未测"}
            </p>
          </div>
          <div>
            <p className="text-[var(--text-muted)]">热度变化 heat_delta</p>
            <p className="tabular-nums text-[var(--text-primary)]">
              {heatDeltaText(item.heat_delta)}
            </p>
          </div>
          <div>
            <p className="text-[var(--text-muted)]">数据更新时间</p>
            <p className="tabular-nums text-[var(--text-primary)]">
              {formatDataUpdatedAt(item)}
            </p>
          </div>
          <div>
            <p className="text-[var(--text-muted)]">最近采集状态</p>
            <p className="text-[var(--text-primary)]">
              {item.last_collection_status || "未测"}
            </p>
          </div>
          <div>
            <p className="text-[var(--text-muted)]">最近任务运行</p>
            <p className="font-mono text-[var(--text-primary)]">
              {truncateIdentifier(item.last_task_run_id, 12)}
            </p>
          </div>
          <div>
            <p className="text-[var(--text-muted)]">最近原始记录</p>
            <p className="font-mono text-[var(--text-primary)]">
              {truncateIdentifier(item.last_raw_record_id, 12)}
            </p>
          </div>
        </section>

        <section
          aria-label="统计口径溯源说明"
          className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3 text-[12px] leading-[18px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
              统计口径溯源说明
            </h3>
            <StatusBadge variant={dataOriginBadgeVariant(dataOrigin)}>
              {formatDataOrigin(dataOrigin)}
            </StatusBadge>
          </div>
          <p className="text-[var(--text-secondary)]">
            统计口径备注：{caliberNote}
          </p>
          <p className="text-[var(--text-muted)]">
            实网混合采集会区分全网总量与 Top-N 样本窗口，不把当页样本条数冒充全网总量。
          </p>
        </section>

        <section
          aria-label="实网热门样本与共现标签"
          className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
              实网热门样本与共现标签（Top-5）
            </h3>
            <StatusBadge variant="numeric">
              实网样本 {samplePosts.length} 条
            </StatusBadge>
          </div>
          {samplePosts.length === 0 ? (
            <p className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-3 py-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
              未采集实网样本（点击单条立即刷新获取）
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {samplePosts.map((post, index) => (
                <li
                  key={`${post.id || "sample"}-${index}`}
                  className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-2.5 text-[12px] leading-[18px]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    {post.url ? (
                      <a
                        href={post.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-w-0 flex-1 break-words font-medium text-[var(--brand-primary)] hover:underline"
                      >
                        {post.title}
                      </a>
                    ) : (
                      <span className="min-w-0 flex-1 break-words font-medium text-[var(--text-primary)]">
                        {post.title}
                      </span>
                    )}
                    {post.url ? (
                      <span className="whitespace-nowrap text-[12px] text-[var(--text-muted)]">
                        查看原帖
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[var(--text-muted)]">
                    作者：{post.author.length > 0 ? `@${post.author}` : "未标注作者"}
                    {" · "}点赞 {formatCount(post.likeCount) ?? "未测"}
                    {" · "}评论 {formatCount(post.commentCount) ?? "未测"}
                    {post.viewCount !== null ? (
                      <>
                        {" · "}播放 {formatCount(post.viewCount) ?? "未测"}
                      </>
                    ) : null}
                    {post.publishedAt ? (
                      <>
                        {" · "}发布 {post.publishedAt.slice(0, 10)}
                      </>
                    ) : null}
                  </p>
                  {post.coHashtags.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-[var(--text-muted)]">共现标签：</span>
                      {post.coHashtags.map((tag, tagIndex) => (
                        <span
                          key={`${post.id || index}-tag-${tagIndex}`}
                          className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--canvas)] px-1.5 py-0.5 font-mono text-[11px] leading-[16px] text-[var(--text-secondary)]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="grid gap-3 sm:grid-cols-2">
          <InputField
            label="标签含义（列 2）"
            value={meaningZh}
            placeholder="未标注"
            hint={`留空时底表显式展示「${formatMeaning(null)}」`}
            onChange={(event) => setMeaningZh(event.target.value)}
          />
          <InputField
            label="负责人（列 15）"
            value={ownerName}
            placeholder="未指派"
            hint={`留空时底表显式展示「${formatOwner(null)}」`}
            onChange={(event) => setOwnerName(event.target.value)}
          />
          <SelectField
            label="标签类型（列 8）"
            value={tagType}
            onChange={setTagType}
            options={tagTypeOptions}
          />
          <SelectField
            label="使用优先级（列 12）"
            value={usagePriority}
            onChange={setUsagePriority}
            options={priorityOptions}
            hint={
              isCoreUsablePriority(usagePriority)
                ? "P0 / P1 词条保存后将联动开启非 FB 词条的每日自动更新"
                : "P2 / P3 / 不建议使用不自动开启每日更新"
            }
          />
          <SelectField
            label="品牌/品类相关性（列 11）"
            value={relevanceLevel}
            onChange={setRelevanceLevel}
            options={relevanceOptions}
          />
          <SelectField
            label="近期热度趋势（列 4）"
            value={heatTrend}
            onChange={setHeatTrend}
            options={trendOptions}
          />
          <SelectField
            label="适用国家（列 5）"
            value={countryCode}
            onChange={setCountryCode}
            options={countryOptions}
          />
          <SelectField
            label="话题量统计口径（列 7）"
            value={statCaliber}
            onChange={setStatCaliber}
            options={caliberOptions}
          />
          <SelectField
            label="监测状态"
            value={status}
            onChange={setStatus}
            options={STATUS_OPTIONS}
            hint={`当前状态标签：${TOPIC_STATUS_LABELS[status] ?? status}`}
          />
        </section>

        <section className="flex flex-col gap-2">
          <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
            适用品类（列 9）
          </p>
          <div className="flex flex-wrap gap-1.5">
            {categoryOptions.map((option) => (
              <CheckboxChip
                key={option.value}
                label={option.label}
                checked={selectedCategories.includes(option.value)}
                onChange={() =>
                  setSelectedCategories((current) =>
                    toggleValue(current, option.value),
                  )
                }
              />
            ))}
          </div>
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            当前展示：{formatCategoryList(selectedCategories)}
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
            目标人群（列 10）
          </p>
          <div className="flex flex-wrap gap-1.5">
            {audienceOptions.map((option) => (
              <CheckboxChip
                key={option.value}
                label={option.label}
                checked={selectedAudiences.includes(option.value)}
                onChange={() =>
                  setSelectedAudiences((current) =>
                    toggleValue(current, option.value),
                  )
                }
              />
            ))}
          </div>
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            当前展示：{formatAudienceList(selectedAudiences)}
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
            适用营销渠道（列 13）
          </p>
          <div className="flex flex-wrap gap-1.5">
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
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            当前展示：{formatChannelList(selectedChannels)}
          </p>
        </section>
      </div>
    </OverlayPanel>
  );
}
