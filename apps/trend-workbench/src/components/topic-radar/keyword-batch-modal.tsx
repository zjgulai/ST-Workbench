"use client";

import { useMemo, useState } from "react";
import { Play } from "lucide-react";
import type {
  KeywordBatchPayload,
  SubmissionResponse,
  TopicRadarMeta,
} from "@/lib/api/topic-radar";
import {
  APPLICABLE_CATEGORY_OPTIONS,
  COUNTRY_LOCALE_MAP,
  MARKETING_CHANNELS,
  RELEVANCE_LEVELS,
  TAG_TYPES,
  TARGET_AUDIENCE_OPTIONS,
  USAGE_PRIORITIES,
  formatHashtag,
  metaCountryOptions,
  metaOptionList,
  parseHashtagInput,
  platformDisplay,
  toPlatformShortCode,
} from "@/lib/topic-radar";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip, SelectField, TextareaField } from "@/components/ui/form-controls";
import { StatusBadge } from "@/components/ui/status-badge";
import { Icon } from "@/components/ui/icon";

const PLATFORM_CHOICES = [
  { value: "instagram", label: "IG · Instagram（自动采集帖子量）" },
  { value: "youtube", label: "YT · YouTube（自动采集浏览量）" },
  { value: "tiktok", label: "TT · TikTok（自动采集浏览量）" },
  { value: "facebook", label: "FB · Facebook（手工沉淀，不走爬虫）" },
];

const STATUS_CHOICES = [
  { value: "monitored", label: "重点监测" },
  { value: "candidate", label: "候选待筛" },
  { value: "archived", label: "已忽略归档" },
];

function toggleValue(current: readonly string[], value: string): string[] {
  return current.includes(value)
    ? current.filter((item) => item !== value)
    : [...current, value];
}

export type KeywordBatchModalProps = Readonly<{
  open: boolean;
  meta?: TopicRadarMeta;
  submitting?: boolean;
  result?: SubmissionResponse | null;
  feedback?: string | null;
  errorText?: string | null;
  onClose: () => void;
  onSubmit: (payload: KeywordBatchPayload) => void;
}>;

export function KeywordBatchModal({
  open,
  meta,
  submitting = false,
  result,
  feedback,
  errorText,
  onClose,
  onSubmit,
}: KeywordBatchModalProps) {
  const [keywordsRaw, setKeywordsRaw] = useState("");
  const [countryCode, setCountryCode] = useState("DE");
  const [platforms, setPlatforms] = useState<string[]>([
    "instagram",
    "youtube",
    "tiktok",
  ]);
  const [categoryLine, setCategoryLine] = useState("mother_baby");
  const [tagType, setTagType] = useState("产品词");
  const [usagePriority, setUsagePriority] = useState("P1重点推荐");
  const [relevanceLevel, setRelevanceLevel] = useState("高");
  const [status, setStatus] = useState("monitored");
  const [meaningZh, setMeaningZh] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [applicableCategories, setApplicableCategories] = useState<string[]>(
    [],
  );
  const [targetAudiences, setTargetAudiences] = useState<string[]>([]);
  const [marketingChannels, setMarketingChannels] = useState<string[]>([]);
  const [topN, setTopN] = useState(20);
  const [autoUpdateEnabled, setAutoUpdateEnabled] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);

  const parsedHashtags = useMemo(
    () => parseHashtagInput(keywordsRaw),
    [keywordsRaw],
  );
  const countryOptions = useMemo(() => metaCountryOptions(meta), [meta]);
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
  const relevanceOptions = useMemo(
    () => metaOptionList(meta, "relevance_levels", RELEVANCE_LEVELS),
    [meta],
  );
  const categoryOptions = useMemo(
    () =>
      metaOptionList(
        meta,
        "applicable_categories",
        APPLICABLE_CATEGORY_OPTIONS,
      ),
    [meta],
  );
  const audienceOptions = useMemo(
    () =>
      metaOptionList(meta, "target_audiences", TARGET_AUDIENCE_OPTIONS),
    [meta],
  );
  const channelOptions = useMemo(
    () => metaOptionList(meta, "marketing_channels", MARKETING_CHANNELS),
    [meta],
  );

  const derivedLocale = COUNTRY_LOCALE_MAP[countryCode] ?? "Global";
  const hasAutoPlatform = platforms.some((platform) => platform !== "facebook");
  const hasFacebook = platforms.includes("facebook");

  function handleSubmit(): void {
    setLocalError(null);
    if (parsedHashtags.length === 0) {
      setLocalError("请至少输入一条原生语言关键词或 Hashtag（如 #StillenMama）");
      return;
    }
    if (platforms.length === 0) {
      setLocalError("请至少选择一个社媒平台");
      return;
    }
    const payload: KeywordBatchPayload = {
      keywords: parsedHashtags,
      platforms,
      country_code: countryCode,
      locale: derivedLocale,
      category_line: categoryLine,
      tag_type: tagType,
      meaning_zh: meaningZh.trim() || undefined,
      applicable_categories: applicableCategories,
      target_audiences: targetAudiences,
      relevance_level: relevanceLevel,
      usage_priority: usagePriority,
      marketing_channels: marketingChannels,
      owner_name: ownerName.trim() || undefined,
      status,
      top_n: Number.isFinite(topN) ? Math.max(1, Math.min(200, topN)) : 20,
      auto_update_enabled: autoUpdateEnabled,
    };
    onSubmit(payload);
  }

  return (
    <OverlayPanel
      open={open}
      onClose={onClose}
      title="批量录入原生语言关键词"
      description="不做中文机翻，直接录入欧洲各市场原生语言关键词或 Hashtag；IG / YT / TT 提交后自动采集，FB 沉淀为手工维护记录。"
      widthClassName="max-w-[900px]"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            关闭
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={handleSubmit}
            disabled={submitting}
          >
            <Icon icon={Play} size={14} />
            {submitting
              ? "正在提交与采集"
              : hasAutoPlatform
                ? "提交并自动采集"
                : "提交沉淀 FB 手工词条"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextareaField
          label="原生关键词 / Hashtag（每行或逗号分隔）"
          value={keywordsRaw}
          onChange={(event) => setKeywordsRaw(event.target.value)}
          placeholder={"#StillenMama\n#Milchpumpe\n#KarmieniePiersią"}
          hint={`已识别 ${parsedHashtags.length} 条去重 Hashtag；保留 ä ö ü ß 与波兰语 ł ą ę ś ć ó ż ź 等原生字符。`}
        />
        {parsedHashtags.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {parsedHashtags.slice(0, 16).map((hashtag) => (
              <StatusBadge key={hashtag} variant="info">
                {formatHashtag(hashtag)}
              </StatusBadge>
            ))}
            {parsedHashtags.length > 16 ? (
              <StatusBadge variant="neutral">
                另有 {parsedHashtags.length - 16} 条
              </StatusBadge>
            ) : null}
          </div>
        ) : null}

        <section className="grid gap-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3 sm:grid-cols-2">
          <SelectField
            label="目标国家"
            value={countryCode}
            onChange={setCountryCode}
            options={countryOptions}
            hint={`自动映射语种 locale：${derivedLocale}`}
          />
          <SelectField
            label="品类线"
            value={categoryLine}
            onChange={setCategoryLine}
            options={categoryLineOptions}
          />
          <div className="sm:col-span-2">
            <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
              社媒平台（可多选）
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {PLATFORM_CHOICES.map((choice) => (
                <CheckboxChip
                  key={choice.value}
                  label={choice.label}
                  checked={platforms.includes(choice.value)}
                  onChange={() =>
                    setPlatforms((current) =>
                      toggleValue(current, choice.value),
                    )
                  }
                />
              ))}
            </div>
            <p className="mt-1.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
              自动口径：IG 帖子量 / YT 与 TT 浏览量；FB 不走自动爬虫，强制关闭自动更新。
            </p>
          </div>
        </section>

        <section className="grid gap-3 sm:grid-cols-2">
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
          />
          <SelectField
            label="品牌/品类相关性（列 11）"
            value={relevanceLevel}
            onChange={setRelevanceLevel}
            options={relevanceOptions}
          />
          <SelectField
            label="初始状态"
            value={status}
            onChange={setStatus}
            options={STATUS_CHOICES}
          />
          <InputField
            label="标签含义（列 2，可选）"
            value={meaningZh}
            placeholder="未标注"
            onChange={(event) => setMeaningZh(event.target.value)}
          />
          <InputField
            label="负责人（列 15，可选）"
            value={ownerName}
            placeholder="未指派"
            onChange={(event) => setOwnerName(event.target.value)}
          />
          <InputField
            label="Top N 保留上限"
            type="number"
            min={1}
            max={200}
            value={topN}
            onChange={(event) => setTopN(Number(event.target.value))}
          />
          <div className="flex flex-col justify-end gap-1.5">
            <CheckboxChip
              label="开启每日自动更新（24h 周期，FB 自动关闭）"
              checked={autoUpdateEnabled}
              onChange={setAutoUpdateEnabled}
              disabled={!hasAutoPlatform}
            />
            {hasFacebook ? (
              <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                FB 记录仅作为手工存量沉淀，不进入自动调度。
              </p>
            ) : null}
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
            适用品类（列 9，多选）
          </p>
          <div className="flex flex-wrap gap-1.5">
            {categoryOptions.map((option) => (
              <CheckboxChip
                key={option.value}
                label={option.label}
                checked={applicableCategories.includes(option.value)}
                onChange={() =>
                  setApplicableCategories((current) =>
                    toggleValue(current, option.value),
                  )
                }
              />
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
            目标人群（列 10，多选）
          </p>
          <div className="flex flex-wrap gap-1.5">
            {audienceOptions.map((option) => (
              <CheckboxChip
                key={option.value}
                label={option.label}
                checked={targetAudiences.includes(option.value)}
                onChange={() =>
                  setTargetAudiences((current) =>
                    toggleValue(current, option.value),
                  )
                }
              />
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
            适用营销渠道（列 13，多选）
          </p>
          <div className="flex flex-wrap gap-1.5">
            {channelOptions.map((option) => (
              <CheckboxChip
                key={option.value}
                label={option.label}
                checked={marketingChannels.includes(option.value)}
                onChange={() =>
                  setMarketingChannels((current) =>
                    toggleValue(current, option.value),
                  )
                }
              />
            ))}
          </div>
        </section>

        {localError ? (
          <p
            role="alert"
            className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
          >
            {localError}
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
        {feedback ? (
          <p
            role="status"
            className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
          >
            {feedback}
          </p>
        ) : null}
        {result ? (
          <section className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3 text-[12px] leading-[18px]">
            <p className="font-medium text-[var(--text-primary)]">
              提交结果：采集运行 {result.runs.length} 次 · 新增 {result.items_created} 条 · 更新 {result.items_updated} 条 · 合并去重 {result.items_merged} 条 · 跳过 {result.items_skipped} 条 · Top N 归档 {result.retention_archived} 条
            </p>
            {result.runs.length > 0 ? (
              <ul className="mt-2 flex flex-col gap-1">
                {result.runs.map((run) => (
                  <li
                    key={`${run.task_run_id}-${run.platform}`}
                    className="flex flex-wrap items-center gap-2 text-[var(--text-secondary)]"
                  >
                    <StatusBadge
                      variant={run.status === "success" ? "success" : "danger"}
                    >
                      {run.status === "success" ? "采集完成" : "采集失败"}
                    </StatusBadge>
                    <span className="font-medium">
                      {platformDisplay(run.platform)}
                    </span>
                    <span>关键词 {run.keyword}</span>
                    <span className="tabular-nums">
                      记录 {run.records_count} 条
                    </span>
                    {run.error_message ? (
                      <span className="text-[var(--danger-fg)]">
                        {run.error_message}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-[var(--text-muted)]">
                本次仅沉淀手工维护记录（Facebook 不走自动采集）。
              </p>
            )}
          </section>
        ) : null}
      </div>
    </OverlayPanel>
  );
}
