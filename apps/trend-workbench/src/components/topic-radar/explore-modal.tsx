"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Compass, Play } from "lucide-react";
import {
  fetchTopicRadarProfiles,
  fetchTopicRadarThemes,
  submitTopicRadarExploration,
  type SubmissionResponse,
  type TopicRadarMeta,
  type TopicRadarProfile,
} from "@/lib/api/topic-radar";
import { getErrorMessage } from "@/lib/api-client";
import {
  DIMENSION_LABELS,
  MOTHER_BABY_CATEGORY_ALIASES,
  WORD_TYPE_LABELS,
  countryDisplay,
  localeToCountry,
  platformDisplay,
} from "@/lib/topic-radar";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip, SelectField } from "@/components/ui/form-controls";
import { StatusBadge } from "@/components/ui/status-badge";
import { Icon } from "@/components/ui/icon";

const EMPTY_PROFILES: TopicRadarProfile[] = [];

function toggleValue(current: readonly string[], value: string): string[] {
  return current.includes(value)
    ? current.filter((item) => item !== value)
    : [...current, value];
}

function matchScore(
  profile: TopicRadarProfile,
  countryCode: string | null,
  category: string | null,
): number {
  let score = 0;
  const profileCountry =
    profile.country_code?.trim() || localeToCountry(profile.target_locale);
  if (
    countryCode &&
    profileCountry.toUpperCase() === countryCode.toUpperCase()
  ) {
    score += 2;
  }
  if (category) {
    const sub = profile.sub_category?.trim() ?? "";
    const canonical = MOTHER_BABY_CATEGORY_ALIASES[category] ?? category;
    const canonicalSub = MOTHER_BABY_CATEGORY_ALIASES[sub] ?? sub;
    if (sub === category || canonicalSub === canonical) score += 2;
    if (`${profile.product_name} ${profile.name}`.includes(category)) score += 1;
  }
  return score;
}

export type ExploreModalProps = Readonly<{
  open: boolean;
  meta?: TopicRadarMeta;
  initialCountry?: string | null;
  initialCategory?: string | null;
  initialProfileId?: string | null;
  onClose: () => void;
  onViewInRadar?: (countryCode?: string, category?: string) => void;
  onSubmitted?: (result: SubmissionResponse) => void;
}>;

export function ExploreModal({
  open,
  meta,
  initialCountry = null,
  initialCategory = null,
  initialProfileId = null,
  onClose,
  onViewInRadar,
  onSubmitted,
}: ExploreModalProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [selectedThemeKeys, setSelectedThemeKeys] = useState<string[]>([]);
  const [platforms, setPlatforms] = useState<string[]>([
    "instagram",
    "youtube",
    "tiktok",
  ]);
  const [topN, setTopN] = useState(meta?.default_top_n ?? 20);
  const [autoUpdateEnabled, setAutoUpdateEnabled] = useState(true);
  const [result, setResult] = useState<SubmissionResponse | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const profilesQuery = useQuery({
    queryKey: ["topic-radar", "profiles"],
    queryFn: fetchTopicRadarProfiles,
    enabled: open,
  });
  const profiles = profilesQuery.data ?? EMPTY_PROFILES;

  useEffect(() => {
    if (!open) return;
    setResult(null);
    setSubmitError(null);
  }, [open]);

  useEffect(() => {
    if (meta?.default_top_n && meta.default_top_n > 0) {
      setTopN(meta.default_top_n);
    }
  }, [meta?.default_top_n]);

  useEffect(() => {
    if (!open) return;
    if (profiles.length === 0) return;
    if (
      initialProfileId &&
      profiles.some((profile) => profile.id === initialProfileId)
    ) {
      setSelectedProfileId(initialProfileId);
      return;
    }
    if (
      selectedProfileId &&
      profiles.some((profile) => profile.id === selectedProfileId)
    ) {
      return;
    }
    const sorted = [...profiles].sort(
      (left, right) =>
        matchScore(right, initialCountry, initialCategory) -
        matchScore(left, initialCountry, initialCategory),
    );
    setSelectedProfileId(sorted[0]?.id ?? "");
  }, [
    open,
    initialProfileId,
    initialCountry,
    initialCategory,
    profiles,
    selectedProfileId,
  ]);

  const selectedProfile = useMemo(
    () => profiles.find((profile) => profile.id === selectedProfileId) ?? null,
    [profiles, selectedProfileId],
  );

  const themesQuery = useQuery({
    queryKey: ["topic-radar", "themes", selectedProfileId],
    queryFn: () => fetchTopicRadarThemes(selectedProfileId),
    enabled: open && selectedProfileId.length > 0,
  });

  useEffect(() => {
    if (!themesQuery.data) return;
    setSelectedThemeKeys(
      themesQuery.data.themes.slice(0, 4).map((theme) => theme.theme_key),
    );
  }, [themesQuery.data]);

  const submitMutation = useMutation({
    mutationFn: () =>
      submitTopicRadarExploration(selectedProfileId, {
        platforms,
        theme_keys: selectedThemeKeys,
        top_n: Math.max(1, Math.min(200, topN)),
        auto_update_enabled: autoUpdateEnabled,
        max_results: 8,
      }),
    onSuccess: (data) => {
      setResult(data);
      setSubmitError(null);
      void queryClient.invalidateQueries({ queryKey: ["topic-radar"] });
      void queryClient.invalidateQueries({ queryKey: ["overview-probes"] });
      onSubmitted?.(data);
    },
    onError: (error) => {
      setSubmitError(getErrorMessage(error));
    },
  });

  const themes = themesQuery.data?.themes ?? [];
  const profileCountry = selectedProfile
    ? selectedProfile.country_code?.trim() ||
      localeToCountry(selectedProfile.target_locale)
    : "";
  const estimatedRuns = selectedThemeKeys.length * platforms.length;
  const hasPrefill = Boolean(initialCountry || initialCategory);

  function handleViewInRadar(): void {
    const country = profileCountry || initialCountry || undefined;
    const category =
      selectedProfile?.sub_category ?? initialCategory ?? undefined;
    if (onViewInRadar) {
      onViewInRadar(country, category);
      return;
    }
    onClose();
    const params = new URLSearchParams();
    if (country) params.set("country_code", country);
    params.set("sort", "updated_desc");
    router.push(`/topic-radar?${params.toString()}`);
  }

  return (
    <OverlayPanel
      open={open}
      onClose={onClose}
      title="基于产品档案挖掘原生话题"
      description="以产品档案的五维原生词素组合生成探索主题，并触发 IG / YT / TT 三平台离线自动采集。"
      widthClassName="max-w-[880px]"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            关闭
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={
              submitMutation.isPending ||
              !selectedProfileId ||
              selectedThemeKeys.length === 0 ||
              platforms.length === 0
            }
            onClick={() => {
              submitMutation.mutate();
            }}
          >
            <Icon icon={Play} size={14} />
            {submitMutation.isPending
              ? "正在执行三平台挖掘"
              : "开始 IG / YT / TT 三平台自动挖掘"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {hasPrefill ? (
          <section className="flex flex-wrap items-center gap-2 rounded-[6px] border border-[var(--info-border)] bg-[var(--info-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--info-fg)]">
            <StatusBadge variant="info">
              缺口定位：{countryDisplay(initialCountry)} ·{" "}
              {initialCategory ?? "全部品类"}
            </StatusBadge>
            <span>
              已按国家与母婴品类优先匹配产品档案，可手动切换其他档案。
            </span>
          </section>
        ) : null}

        {profilesQuery.isLoading ? (
          <p className="text-[13px] text-[var(--text-muted)]">
            正在读取产品档案列表
          </p>
        ) : null}

        {profilesQuery.isError ? (
          <div className="flex flex-wrap items-center gap-2 rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]">
            <span>产品档案读取失败：{getErrorMessage(profilesQuery.error)}</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void profilesQuery.refetch()}
            >
              重试读取
            </Button>
          </div>
        ) : null}

        {!profilesQuery.isLoading && !profilesQuery.isError && profiles.length === 0 ? (
          <section className="rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3 text-[12px] leading-[18px] text-[var(--warning-fg)]">
            <p className="font-medium">尚未创建产品档案</p>
            <p className="mt-1">
              请先前往「产品档案」页新建欧洲目标市场档案并填写原生语言词素，再回来执行话题挖掘。
            </p>
            <div className="mt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  onClose();
                  router.push("/profiles");
                }}
              >
                前往产品档案
              </Button>
            </div>
          </section>
        ) : null}

        {profiles.length > 0 ? (
          <>
            <section className="grid gap-3 sm:grid-cols-2">
              <SelectField
                label="选择产品档案"
                value={selectedProfileId}
                onChange={setSelectedProfileId}
                options={profiles.map((profile) => ({
                  value: profile.id,
                  label: `${profile.name} · ${profile.country_code ?? localeToCountry(profile.target_locale)} · ${profile.sub_category ?? profile.category_line}`,
                }))}
              />
              {selectedProfile ? (
                <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-2.5 text-[12px] leading-[18px] text-[var(--text-secondary)]">
                  <p className="font-medium text-[var(--text-primary)]">
                    {selectedProfile.product_name}
                  </p>
                  <p className="mt-1">
                    国家 {countryDisplay(profileCountry)} · 语种{" "}
                    {selectedProfile.target_locale} · 词素{" "}
                    {(selectedProfile.audience?.length ?? 0) +
                      (selectedProfile.pain_points?.length ?? 0) +
                      (selectedProfile.scenarios?.length ?? 0) +
                      (selectedProfile.selling_points?.length ?? 0) +
                      (selectedProfile.product_attributes?.length ?? 0)}{" "}
                    条
                  </p>
                </div>
              ) : null}
            </section>

            <section className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
                  探索主题预览（已选 {selectedThemeKeys.length} / 共 {themes.length} 条）
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="tertiary"
                    size="sm"
                    onClick={() =>
                      setSelectedThemeKeys(
                        themes.map((theme) => theme.theme_key),
                      )
                    }
                    disabled={themes.length === 0}
                  >
                    全选
                  </Button>
                  <Button
                    type="button"
                    variant="tertiary"
                    size="sm"
                    onClick={() =>
                      setSelectedThemeKeys(
                        themes.slice(0, 4).map((theme) => theme.theme_key),
                      )
                    }
                    disabled={themes.length === 0}
                  >
                    仅选前 4 条
                  </Button>
                  <Button
                    type="button"
                    variant="tertiary"
                    size="sm"
                    onClick={() => setSelectedThemeKeys([])}
                    disabled={selectedThemeKeys.length === 0}
                  >
                    清空
                  </Button>
                </div>
              </div>

              {themesQuery.isLoading ? (
                <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                  正在组合原生词素生成探索主题
                </p>
              ) : null}
              {themesQuery.isError ? (
                <div className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]">
                  探索主题生成失败：{getErrorMessage(themesQuery.error)}
                </div>
              ) : null}
              {!themesQuery.isLoading &&
              !themesQuery.isError &&
              themes.length === 0 ? (
                <p className="rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--warning-fg)]">
                  该档案尚未填写原生词素，无法组合探索主题。请先在「产品档案」补充人群、痛点、场景或功能卖点。
                </p>
              ) : null}
              {themes.length > 0 ? (
                <div className="grid max-h-[260px] gap-1.5 overflow-y-auto rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-2 sm:grid-cols-2">
                  {themes.map((theme) => {
                    const checked = selectedThemeKeys.includes(theme.theme_key);
                    return (
                      <label
                        key={theme.theme_key}
                        className="flex cursor-pointer items-start gap-2 rounded-[6px] border border-[var(--border-hairline)] px-2.5 py-1.5 hover:bg-[var(--surface-secondary)]"
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 h-3.5 w-3.5 accent-[var(--brand-primary)]"
                          checked={checked}
                          onChange={() =>
                            setSelectedThemeKeys((current) =>
                              toggleValue(current, theme.theme_key),
                            )
                          }
                        />
                        <span className="min-w-0">
                          <span className="block text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                            {theme.keyword}
                          </span>
                          <span className="mt-0.5 block text-[12px] leading-[18px] text-[var(--text-muted)]">
                            {DIMENSION_LABELS[theme.dimension] ??
                              theme.dimension}{" "}
                            · {WORD_TYPE_LABELS[theme.word_type] ?? theme.word_type}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              ) : null}
            </section>

            <section className="grid gap-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3 sm:grid-cols-2">
              <div>
                <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
                  采集平台（仅自动采集平台）
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {["instagram", "youtube", "tiktok"].map((platform) => (
                    <CheckboxChip
                      key={platform}
                      label={platformDisplay(platform)}
                      checked={platforms.includes(platform)}
                      onChange={() =>
                        setPlatforms((current) =>
                          toggleValue(current, platform),
                        )
                      }
                    />
                  ))}
                </div>
                <p className="mt-1.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                  预计触发 {estimatedRuns} 次采集运行；FB 不走自动爬虫，仅支持手工录入或导入。
                </p>
              </div>
              <div className="flex flex-col gap-3">
                <InputField
                  label="Top N 保留上限"
                  type="number"
                  min={1}
                  max={200}
                  value={topN}
                  onChange={(event) => setTopN(Number(event.target.value))}
                  hint="超出候选池 Top N 的词条自动归档为 archived"
                />
                <CheckboxChip
                  label="开启每日自动更新（24h 周期）"
                  checked={autoUpdateEnabled}
                  onChange={setAutoUpdateEnabled}
                />
              </div>
            </section>
          </>
        ) : null}

        {submitError ? (
          <p
            role="alert"
            className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
          >
            {submitError}
          </p>
        ) : null}

        {result ? (
          <section className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] p-3 text-[12px] leading-[18px] text-[var(--success-fg)]">
            <p className="font-medium">
              挖掘完成：提交 {result.themes_submitted ?? 0} 个主题 · 运行 {result.runs.length} 次采集 · 新增 {result.items_created} 条 · 合并去重 {result.items_merged} 条 · 更新 {result.items_updated} 条 · Top N 归档 {result.retention_archived} 条
            </p>
            <div className="mt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleViewInRadar}
              >
                <Icon icon={Compass} size={14} />
                前往话题雷达查看新增词条
              </Button>
            </div>
          </section>
        ) : null}
      </div>
    </OverlayPanel>
  );
}
