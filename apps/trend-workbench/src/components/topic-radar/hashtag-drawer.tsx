"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, HelpCircle, Archive, Plus, RefreshCw, Save } from "lucide-react";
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
  formatItemDataOrigin,
  formatMeaning,
  formatOwner,
  formatPrimaryVolume,
  heatDeltaText,
  isCoreUsablePriority,
  itemDataOriginDotVar,
  metaCountryOptions,
  metaOptionList,
  normalizeNfc,
  platformDisplay,
  priorityBadgeVariant,
  resolveCountry,
  resolveHeatTrend,
  resolveRelevance,
  resolveStatCaliber,
  resolveTagType,
  resolveUsagePriority,
  resolveYouTubeDualMetrics,
  sanitizeVolumeCaliberNote,
  scrubInternalProviderTokens,
  trendBadgeVariant,
} from "@/lib/topic-radar";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import { sanitizeSamplePosts } from "@/lib/topic-radar-phase2";
import {
  resolveV5DrawerDetails,
  sanitizeSamplePostLink,
} from "@/lib/topic-radar-v5";
import { VolumeDeltaPulse } from "@/components/powertools";
import { ResizableDrawer } from "@/components/ui/ResizableDrawer";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip, SelectField } from "@/components/ui/form-controls";
import { StatusBadge } from "@/components/ui/status-badge";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Icon } from "@/components/ui/icon";

const STATUS_OPTIONS = [
  { value: "candidate", label: "候选待筛" },
  { value: "monitored", label: "重点监测" },
  { value: "archived", label: "已忽略归档" },
];

function volumeUnitLabel(caliber: string): string {
  if (caliber === "帖子量") return "帖";
  if (caliber === "视频量") return "条视频";
  if (caliber === "浏览量") return "次播放";
  return "";
}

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

function toggleValue(current: readonly string[], value: string): string[] {
  return current.includes(value)
    ? current.filter((item) => item !== value)
    : [...current, value];
}

export type HashtagDrawerProps = Readonly<{
  item: TopicRadarItem | null;
  meta?: TopicRadarMeta;
  saving?: boolean;
  refreshing?: boolean;
  volumeDelta?: number | null;
  volumePulseKey?: string | number;
  feedback?: string | null;
  errorText?: string | null;
  onClose: () => void;
  onSave: (item: TopicRadarItem, payload: ItemUpdatePayload) => void;
  onRefresh: (item: TopicRadarItem) => void;
  onCreateBrief?: (item: TopicRadarItem) => void;
  onVerifyLocal?: (item: TopicRadarItem) => void;
  onMarkNeedsVariant?: (item: TopicRadarItem) => void;
  verifyingLocal?: boolean;
}>;

export function HashtagDrawer({
  item,
  meta,
  saving = false,
  refreshing = false,
  volumeDelta = null,
  volumePulseKey,
  feedback,
  errorText,
  onClose,
  onSave,
  onRefresh,
  onCreateBrief,
  onVerifyLocal,
  verifyingLocal = false,
}: HashtagDrawerProps) {
  const [meaningZh, setMeaningZh] = useState("");
  const [productLine, setProductLine] = useState("");
  const [subScenario, setSubScenario] = useState("");
  const [englishRef, setEnglishRef] = useState("");
  const [seoSeedKeyword, setSeoSeedKeyword] = useState("");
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
    setMeaningZh(scrubInternalProviderTokens(item.meaning_zh ?? ""));
    setProductLine(item.product_line ?? "");
    setSubScenario(scrubInternalProviderTokens(item.sub_scenario ?? ""));
    setEnglishRef(item.english_ref ?? "");
    setSeoSeedKeyword(item.seo_seed_keyword ?? "");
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
    () =>
      sanitizeSamplePosts(item?.sample_posts ?? [], 3).map((post) => ({
        ...post,
        url: sanitizeSamplePostLink(post.url),
      })),
    [item],
  );
  const v5Details = useMemo(
    () => (item ? resolveV5DrawerDetails(item) : null),
    [item],
  );

  if (!item) return null;

  const isFacebook = item.platform === "facebook";
  const isYouTube = item.platform === "youtube";
  const youtubeMetrics = isYouTube
    ? resolveYouTubeDualMetrics(item)
    : { videoCount: null, viewCount: null };
  const hashtag = sanitizeDisplayText(
    formatHashtag(item.hashtag_display ?? item.keyword),
  );
  const originLabel = formatItemDataOrigin(item);
  const originDotVar = itemDataOriginDotVar(item);
  const volumeText = formatPrimaryVolume(item);
  const volumeCaliber = resolveStatCaliber(item);
  const volumeUnit =
    volumeText === "不可获取" || volumeText === "未测"
      ? ""
      : volumeUnitLabel(volumeCaliber);
  const caliberNote = item.volume_caliber_note
    ? scrubInternalProviderTokens(
        sanitizeDisplayText(
          sanitizeVolumeCaliberNote(item.volume_caliber_note, item.platform),
        ),
      )
    : "";
  const safeFeedback = feedback
    ? scrubInternalProviderTokens(sanitizeDisplayText(feedback))
    : null;
  const safeErrorText = errorText
    ? scrubInternalProviderTokens(sanitizeDisplayText(errorText))
    : null;

  function buildPayload(nextStatus?: string): ItemUpdatePayload {
    if (!item) return {};
    const cleanedMeaning = normalizeNfc(meaningZh);
    const cleanedOwner = normalizeNfc(ownerName);
    const cleanedProductLine = normalizeNfc(productLine);
    const cleanedSubScenario = normalizeNfc(subScenario);
    const cleanedEnglishRef = normalizeNfc(englishRef);
    const cleanedSeoSeedKeyword = normalizeNfc(seoSeedKeyword);
    return {
      meaning_zh:
        cleanedMeaning.length === 0 || cleanedMeaning === "未标注"
          ? null
          : cleanedMeaning,
      product_line: cleanedProductLine.length === 0 ? null : cleanedProductLine,
      sub_scenario: cleanedSubScenario.length === 0 ? null : cleanedSubScenario,
      english_ref: cleanedEnglishRef.length === 0 ? null : cleanedEnglishRef,
      seo_seed_keyword:
        cleanedSeoSeedKeyword.length === 0 ? null : cleanedSeoSeedKeyword,
      tag_type: tagType,
      usage_priority: usagePriority,
      relevance_level: relevanceLevel,
      status: nextStatus ?? status,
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
  }

  function handleSave(): void {
    if (!item) return;
    onSave(item, buildPayload());
  }

  function handleArchive(): void {
    if (!item) return;
    onSave(item, buildPayload("archived"));
  }

  const drawerFooter = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => onRefresh(item)}
          disabled={refreshing || isFacebook}
          className="px-2 text-[12px] whitespace-nowrap disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
          title={
            isFacebook
              ? "Facebook 仅支持手工维护，不支持自动刷新"
              : "重新采集一次话题数据并更新趋势（耗1次额度）"
          }
        >
          <Icon
            icon={RefreshCw}
            size={14}
            className={refreshing ? "animate-spin" : undefined}
          />
          {refreshing ? "刷新中" : "单条刷新 (耗1次额度)"}
        </Button>
        <span
          aria-hidden="true"
          className="h-4 w-px shrink-0 bg-[var(--border-hairline)]"
        />
        <Button
          type="button"
          variant="tertiary"
          size="sm"
          onClick={handleArchive}
          disabled={saving || item.status === "archived"}
          className="px-2 text-[12px] whitespace-nowrap text-[var(--danger-fg)] hover:bg-[var(--danger-bg)] disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
          title="将词条标记为已忽略归档"
        >
          <Icon icon={Archive} size={14} />
          {item.status === "archived" ? "已归档" : "归档"}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {onCreateBrief ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="px-2 text-[12px] whitespace-nowrap"
            onClick={() => onCreateBrief(item)}
          >
            <Icon icon={Plus} size={14} />
            去写选题
          </Button>
        ) : null}
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={handleSave}
          disabled={saving}
          className="px-2 text-[12px] whitespace-nowrap disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
        >
          <Icon icon={Save} size={14} />
          {saving ? "保存中" : "保存属性"}
        </Button>
      </div>
    </div>
  );

  return (
    <ResizableDrawer
      open={item !== null}
      onClose={onClose}
      title={`词条详情 ${hashtag}`}
      subtitle="拖动左边缘可调整抽屉宽度；优先查看热门原帖参考并在下方维护标准属性。"
      storageKey="st_hashtag_drawer_width"
      defaultWidth={460}
      minWidth={380}
      maxWidth={680}
      footer={drawerFooter}
    >
      <div className="flex flex-col gap-5">
        <section
          aria-label="热门原帖参考（Top 3）"
          className="flex flex-col gap-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
              热门原帖参考（Top 3）
            </h3>
            <span className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
              已采集 {samplePosts.length} 条 · 优先展示前 3 条
            </span>
          </div>
          <p className="text-[11px] leading-[16px] text-[var(--text-muted)]">
            从近期热门原帖样本（Top 5）中优先展示前 3 条，便于快速核对母语语境。
          </p>
          {samplePosts.length === 0 ? (
            <D10StateBoundary
              state="empty"
              title="暂未采集热门原帖，点击立即刷新获取"
              description="刷新后会在这里展示近期点赞较高的原帖标题、作者与互动数据。"
              className="border-0 bg-[var(--bg-subtle)] p-3"
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {samplePosts.map((post, index) => (
                <li
                  key={`${post.id || "sample"}-${index}`}
                  className="flex flex-col gap-1.5 rounded-[10px] bg-[var(--bg-subtle)] p-3 text-[12px] leading-[18px]"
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
                      <span className="whitespace-nowrap text-[12px] leading-[18px] text-[var(--text-muted)]">
                        查看原帖
                      </span>
                    ) : (
                      <span className="whitespace-nowrap text-[12px] leading-[18px] text-[var(--text-muted)]">
                        原帖链接暂无
                      </span>
                    )}
                  </div>
                  <p className="tabular-nums text-[var(--text-muted)]">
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
                        {" · "}发布 {sanitizeDisplayText(post.publishedAt.slice(0, 10))}
                      </>
                    ) : null}
                  </p>
                  {post.coHashtags.length > 0 ? (
                    <p className="break-words text-[11px] leading-[16px] text-[var(--text-muted)]">
                      共现标签：{post.coHashtags.join(" ")}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="flex flex-col gap-2 border-t border-[var(--border-hairline)] pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-mono text-[18px] leading-[26px] font-semibold text-[var(--text-primary)]">
              {hashtag}
            </h3>
            <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              {platformDisplay(item.platform)}
            </span>
            <StatusBadge
              variant={priorityBadgeVariant(resolveUsagePriority(item))}
            >
              {resolveUsagePriority(item)}
            </StatusBadge>
            <StatusBadge variant={trendBadgeVariant(resolveHeatTrend(item))}>
              {resolveHeatTrend(item)}
            </StatusBadge>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="status-dot"
                style={{ backgroundColor: originDotVar }}
              />
              数据来源：{originLabel}
            </span>
            <span className="tabular-nums">
              更新时间：{formatDataUpdatedAt(item)}
            </span>
            <span>{formatFreshnessLabel(item)}</span>
            {isFacebook ? (
              <span className="text-[var(--warning-fg)]">
                Facebook 仅支持手工维护
              </span>
            ) : null}
          </div>
        </section>

        {safeFeedback ? (
          <p
            role="status"
            className="rounded-[8px] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
          >
            {safeFeedback}
          </p>
        ) : null}
        {safeErrorText ? (
          <p
            role="alert"
            className="rounded-[8px] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
          >
            {safeErrorText}
          </p>
        ) : null}

        <section
          aria-label="核心话题量"
          className="flex flex-col gap-1.5 rounded-[12px] bg-[var(--bg-subtle)] p-3.5"
        >
          <p className="text-[12px] leading-[18px] font-medium text-[var(--text-muted)]">
            核心话题量
          </p>
          <div className="metric-unit-baseline flex-wrap">
            <span className="num-hero text-[var(--text-primary)]">
              {volumeText}
            </span>
            {volumeUnit ? (
              <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                {volumeUnit}
              </span>
            ) : null}
            <VolumeDeltaPulse
              itemId={item.id}
              delta={volumeDelta}
              pulseKey={volumePulseKey}
            />
          </div>
          {isYouTube ? (
            <div className="mt-1 grid grid-cols-2 gap-3 rounded-[8px] bg-[var(--bg-canvas)] p-3">
              <div className="flex flex-col gap-1">
                <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                  相关视频数
                </span>
                <div className="metric-unit-baseline">
                  <span className="kpi-value tabular-nums text-[20px] leading-[26px] font-semibold text-[var(--text-primary)]">
                    {formatCount(youtubeMetrics.videoCount) ?? "未测"}
                  </span>
                  <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                    条视频
                  </span>
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                  样本累计播放量
                </span>
                <div className="metric-unit-baseline">
                  <span className="kpi-value tabular-nums text-[20px] leading-[26px] font-semibold text-[var(--text-primary)]">
                    {formatCount(youtubeMetrics.viewCount) ?? "未测"}
                  </span>
                  <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                    次播放
                  </span>
                </div>
              </div>
            </div>
          ) : null}
          <p className="tabular-nums text-[12px] leading-[18px] text-[var(--text-secondary)]">
            趋势 {resolveHeatTrend(item)} · 使用优先级{" "}
            {resolveUsagePriority(item)} · 热度变化{" "}
            {heatDeltaText(item.heat_delta)}
          </p>
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            统计方式：{volumeCaliber}
            {caliberNote ? ` · ${caliberNote}` : ""}
          </p>
        </section>

        {v5Details ? (
          <section
            aria-label="词条溯源与本地校验"
            data-testid="drawer-v5-decision-section"
            className="flex flex-col gap-3 rounded-[12px] bg-[var(--bg-subtle)] p-3.5 text-[12px] leading-[18px]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                词条溯源与本地校验
              </h3>
              <StatusBadge variant="neutral">
                {v5Details.discoveryTrackLabel}
              </StatusBadge>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <div>
                <p className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                  来源业务搜索词
                </p>
                <p className="break-words font-medium text-[var(--text-primary)]">
                  {v5Details.sourceSearchKeyword}
                </p>
              </div>
              <div>
                <p className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                  共现原帖数
                </p>
                <p className="tabular-nums font-medium text-[var(--text-primary)]">
                  {v5Details.cooccurrenceCount > 0
                    ? `${formatCount(v5Details.cooccurrenceCount) ?? v5Details.cooccurrenceCount} 帖`
                    : "暂无"}
                </p>
              </div>
              <div>
                <p className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                  人群与场景
                </p>
                <div className="mt-0.5 flex flex-wrap gap-1">
                  {v5Details.isWorkingMoms ? (
                    <StatusBadge variant="info">职场妈妈</StatusBadge>
                  ) : v5Details.sceneTag ? (
                    <StatusBadge variant="neutral">{v5Details.sceneTag}</StatusBadge>
                  ) : null}
                  {v5Details.inferredScenes.map((scene) => (
                    <span
                      key={scene.label}
                      className="rounded-full bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                    >
                      {scene.evidenceCount > 0
                        ? `${scene.label}（${scene.evidenceCount}帖）`
                        : scene.label}
                    </span>
                  ))}
                  {!v5Details.sceneTag && v5Details.inferredScenes.length === 0 ? (
                    <span className="text-[var(--text-secondary)]">未标注</span>
                  ) : null}
                </div>
              </div>
              <div>
                <p className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                  关联核心品线（跨品线复用，量级不累加）
                </p>
                <p className="text-[var(--text-primary)]">
                  {v5Details.relatedProductLines.length > 0
                    ? v5Details.relatedProductLines.join("、")
                    : "暂无跨品线关联"}
                </p>
              </div>
            </div>

            {v5Details.supplementalKeywords.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <p className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                  帖子补充自然短语
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {v5Details.supplementalKeywords.map((phrase) => (
                    <span
                      key={phrase}
                      className="rounded-full bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                    >
                      {phrase}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {v5Details.usBenchmark.hasSignal ? (
              <div className="flex flex-col gap-1 rounded-[8px] bg-[var(--bg-canvas)] px-3 py-2">
                <p className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                  美国打法参考信号
                </p>
                <p className="tabular-nums text-[var(--text-primary)]">
                  两年回填视频：
                  {v5Details.usBenchmark.backfillVideoCount !== null
                    ? `${formatCount(v5Details.usBenchmark.backfillVideoCount) ?? v5Details.usBenchmark.backfillVideoCount} 条`
                    : "暂无"}
                  {v5Details.usBenchmark.totalViews !== null
                    ? ` · 参考播放 ${formatCount(v5Details.usBenchmark.totalViews) ?? v5Details.usBenchmark.totalViews}`
                    : ""}
                </p>
                <p className="text-[var(--text-secondary)]">
                  广告生态判定：{v5Details.usBenchmark.adEcologyLabel ?? "暂无"}
                </p>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                  本地校验状态：
                </span>
                <StatusBadge variant={v5Details.localValidation.tone}>
                  {v5Details.localValidation.label}
                </StatusBadge>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid="drawer-mark-local-verified-btn"
                  disabled={
                    saving ||
                    verifyingLocal ||
                    !onVerifyLocal ||
                    (v5Details.localValidation.isVerified &&
                      item.status === "monitored")
                  }
                  onClick={() => onVerifyLocal?.(item)}
                  className="px-2 text-[12px] whitespace-nowrap disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
                >
                  <Icon icon={CheckCircle2} size={13} />
                  标记本地已核验
                </Button>
                <Button
                  type="button"
                  variant="tertiary"
                  size="sm"
                  data-testid="drawer-mark-needs-variant-btn"
                  disabled={saving || verifyingLocal || item.needs_market_variant === true}
                  onClick={() => onSave(item, { needs_market_variant: true })}
                  title="标记为需当地业务方确认，写入待当地校验队列"
                  className="px-2 text-[12px] whitespace-nowrap disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
                >
                  <Icon icon={HelpCircle} size={13} />
                  标记需本地确认
                </Button>
              </div>
            </div>
          </section>
        ) : null}

        <section className="grid gap-3 sm:grid-cols-2">
          <InputField
            label="所属品线"
            value={productLine}
            placeholder="如：吸奶器(P0)"
            onChange={(event) => setProductLine(event.target.value)}
          />
          <InputField
            label="功能/场景细分"
            value={subScenario}
            onChange={(event) => setSubScenario(event.target.value)}
          />
          <InputField
            label="英语翻译参考"
            value={englishRef}
            onChange={(event) => setEnglishRef(event.target.value)}
          />
          <SelectField
            label="使用优先级"
            value={usagePriority}
            onChange={setUsagePriority}
            options={priorityOptions}
            hint={
              isCoreUsablePriority(usagePriority)
                ? "P0 / P1 保存后，Facebook 之外的词条会自动开启每日更新"
                : "P2 / P3 / 不建议使用不自动开启每日更新"
            }
          />
          <InputField
            label="品线 MC 负责人"
            value={ownerName}
            placeholder="未指派"
            hint={`留空时列表显示「${formatOwner(null)}」`}
            onChange={(event) => setOwnerName(event.target.value)}
          />
          <InputField
            label="标签含义"
            value={meaningZh}
            placeholder="未标注"
            hint={`留空时列表显示「${formatMeaning(null)}」`}
            onChange={(event) => setMeaningZh(event.target.value)}
          />
          <InputField
            label="来源 SEO 词"
            value={seoSeedKeyword}
            onChange={(event) => setSeoSeedKeyword(event.target.value)}
          />
          <SelectField
            label="标签类型"
            value={tagType}
            onChange={setTagType}
            options={tagTypeOptions}
          />
          <SelectField
            label="品牌/品类相关性"
            value={relevanceLevel}
            onChange={setRelevanceLevel}
            options={relevanceOptions}
          />
          <SelectField
            label="近期热度趋势"
            value={heatTrend}
            onChange={setHeatTrend}
            options={trendOptions}
          />
          <SelectField
            label="适用国家"
            value={countryCode}
            onChange={setCountryCode}
            options={countryOptions}
          />
          <SelectField
            label="话题量统计方式"
            value={statCaliber}
            onChange={setStatCaliber}
            options={caliberOptions}
          />
          <SelectField
            label="词条状态"
            value={status}
            onChange={setStatus}
            options={STATUS_OPTIONS}
            hint={`当前状态：${TOPIC_STATUS_LABELS[status] ?? status}`}
          />
        </section>

        <section className="flex flex-col gap-2">
          <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
            适用品类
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
            当前已选：{formatCategoryList(selectedCategories)}
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
            目标人群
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
            当前已选：{formatAudienceList(selectedAudiences)}
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
            适用营销渠道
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
            当前已选：{formatChannelList(selectedChannels)}
          </p>
        </section>
      </div>
    </ResizableDrawer>
  );
}
