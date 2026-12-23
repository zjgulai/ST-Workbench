"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Compass, Play, Plus, RefreshCw } from "lucide-react";
import {
  createTopicRadarProfile,
  expandTopicRadarProfileWithExa,
  fetchTopicRadarMeta,
  fetchTopicRadarProfiles,
  fetchTopicRadarThemes,
  submitTopicRadarExploration,
  submitTopicRadarKeywordBatch,
  type ExaExpandResponse,
  type ProfileExplorePayload,
  type SubmissionResponse,
  type TopicRadarProfile,
  type TopicRadarProfilePayload,
} from "@/lib/api/topic-radar";
import {
  ApiError,
  getErrorMessage,
  mapApiErrorToD10State,
} from "@/lib/api-client";
import {
  COUNTRY_LOCALE_MAP,
  DIMENSION_LABELS,
  MOTHER_BABY_CATEGORIES,
  WORD_TYPE_LABELS,
  buildProfileMetricTiles,
  countryDisplay,
  formatHashtag,
  localeToCountry,
  metaCountryOptions,
  metaOptionList,
  parseTermList,
  platformDisplay,
} from "@/lib/topic-radar";
import {
  formatUsdAmount,
  sanitizeExaCandidates,
  sanitizeExaEvidence,
} from "@/lib/topic-radar-phase2";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import { PageHeader } from "@/components/ui/page-header";
import { BoundaryStrip } from "@/components/ui/boundary-strip";
import { InlineMetricSummary } from "@/components/ui/inline-metric-summary";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip, SelectField, TextareaField } from "@/components/ui/form-controls";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { Icon } from "@/components/ui/icon";

const EMPTY_PROFILES: TopicRadarProfile[] = [];

const EXPLORE_PLATFORM_CHOICES = [
  { value: "instagram", label: "IG · Instagram（自动采集帖子量）" },
  { value: "youtube", label: "YT · YouTube（自动采集浏览量）" },
  { value: "tiktok", label: "TT · TikTok（自动采集浏览量）" },
] as const;

const CATEGORY_LINE_FALLBACK = [
  "mother_baby",
  "beauty",
  "fashion",
  "home",
  "electronics",
  "health",
  "food",
] as const;

function toggleValue(current: readonly string[], value: string): string[] {
  return current.includes(value)
    ? current.filter((item) => item !== value)
    : [...current, value];
}

function profileCountry(profile: TopicRadarProfile): string {
  return (
    profile.country_code?.trim() || localeToCountry(profile.target_locale)
  );
}

function profileTermCount(profile: TopicRadarProfile): number {
  return (
    (profile.audience?.length ?? 0) +
    (profile.pain_points?.length ?? 0) +
    (profile.scenarios?.length ?? 0) +
    (profile.selling_points?.length ?? 0) +
    (profile.product_attributes?.length ?? 0)
  );
}

function countTerms(raw: string): number {
  return parseTermList(raw).length;
}

export default function ProfilesPage() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const [selectedProfileId, setSelectedProfileId] = useState<string>("");
  const [countryFilter, setCountryFilter] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [searchInput, setSearchInput] = useState<string>("");

  const [showCreate, setShowCreate] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createName, setCreateName] = useState("");
  const [createProductName, setCreateProductName] = useState("");
  const [createCountry, setCreateCountry] = useState("DE");
  const [createCategoryLine, setCreateCategoryLine] = useState("mother_baby");
  const [createSubCategory, setCreateSubCategory] = useState("吸奶器");
  const [createAudience, setCreateAudience] = useState("");
  const [createPainPoints, setCreatePainPoints] = useState("");
  const [createScenarios, setCreateScenarios] = useState("");
  const [createSellingPoints, setCreateSellingPoints] = useState("");
  const [createAttributes, setCreateAttributes] = useState("");

  const [selectedThemeKeys, setSelectedThemeKeys] = useState<string[]>([]);
  const [explorePlatforms, setExplorePlatforms] = useState<string[]>([
    "instagram",
    "youtube",
    "tiktok",
  ]);
  const [topN, setTopN] = useState(20);
  const [autoUpdateEnabled, setAutoUpdateEnabled] = useState(true);
  const [exploreResult, setExploreResult] =
    useState<SubmissionResponse | null>(null);
  const [exploreError, setExploreError] = useState<string | null>(null);
  const [exaResult, setExaResult] = useState<ExaExpandResponse | null>(null);
  const [selectedExaKeywords, setSelectedExaKeywords] = useState<string[]>([]);
  const [exaError, setExaError] = useState<unknown>(null);
  const [exaSubmission, setExaSubmission] =
    useState<SubmissionResponse | null>(null);
  const [exaSubmittedKeywords, setExaSubmittedKeywords] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);

  const metaQuery = useQuery({
    queryKey: ["topic-radar", "meta"],
    queryFn: fetchTopicRadarMeta,
  });

  const profilesQuery = useQuery({
    queryKey: ["topic-radar", "profiles"],
    queryFn: fetchTopicRadarProfiles,
  });

  const meta = metaQuery.data;
  const profiles = profilesQuery.data ?? EMPTY_PROFILES;

  useEffect(() => {
    if (meta?.default_top_n && meta.default_top_n > 0) {
      setTopN(meta.default_top_n);
    }
  }, [meta?.default_top_n]);

  const countryOptions = useMemo(() => metaCountryOptions(meta), [meta]);
  const categoryLineOptions = useMemo(
    () => metaOptionList(meta, "category_lines", CATEGORY_LINE_FALLBACK),
    [meta],
  );

  const filteredProfiles = useMemo(() => {
    const keyword = searchInput.trim().toLowerCase();
    return profiles.filter((profile) => {
      const country = profileCountry(profile).toUpperCase();
      if (countryFilter && country !== countryFilter.toUpperCase()) {
        return false;
      }
      if (categoryFilter && profile.category_line !== categoryFilter) {
        return false;
      }
      if (keyword.length > 0) {
        const haystack = [
          profile.name,
          profile.product_name,
          profile.sub_category ?? "",
          profile.target_locale,
          ...(profile.audience ?? []),
          ...(profile.pain_points ?? []),
          ...(profile.scenarios ?? []),
          ...(profile.selling_points ?? []),
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(keyword)) return false;
      }
      return true;
    });
  }, [profiles, countryFilter, categoryFilter, searchInput]);

  useEffect(() => {
    if (profiles.length === 0) {
      setSelectedProfileId("");
      return;
    }
    if (
      selectedProfileId &&
      profiles.some((profile) => profile.id === selectedProfileId)
    ) {
      return;
    }
    setSelectedProfileId(filteredProfiles[0]?.id ?? "");
  }, [profiles, filteredProfiles, selectedProfileId]);

  const activeProfile = useMemo(
    () =>
      filteredProfiles.find((profile) => profile.id === selectedProfileId) ??
      null,
    [filteredProfiles, selectedProfileId],
  );

  const themesQuery = useQuery({
    queryKey: ["topic-radar", "themes", selectedProfileId],
    queryFn: () => fetchTopicRadarThemes(selectedProfileId),
    enabled: selectedProfileId.length > 0,
  });

  const themes = themesQuery.data?.themes ?? [];

  useEffect(() => {
    if (!themesQuery.data) {
      setSelectedThemeKeys([]);
      return;
    }
    const keys = themesQuery.data.themes.map((theme) => theme.theme_key);
    setSelectedThemeKeys(keys.slice(0, 8));
  }, [themesQuery.data]);

  useEffect(() => {
    setExaResult(null);
    setSelectedExaKeywords([]);
    setExaError(null);
    setExaSubmission(null);
    setExaSubmittedKeywords([]);
  }, [selectedProfileId]);

  const exaEnabled =
    meta?.exa_expand_enabled === true &&
    meta?.effective_network_mode !== "offline";
  const exaDisabledHint = meta
    ? meta.exa_expand_hint?.trim() || "当前离线模式未启用实网语义拓词"
    : "正在读取实网拓词能力";
  const exaCandidates = useMemo(
    () => sanitizeExaCandidates(exaResult?.candidates ?? [], 24),
    [exaResult],
  );
  const exaSources = useMemo(
    () =>
      (exaResult?.sources ?? [])
        .slice(0, 3)
        .map((source) => sanitizeExaEvidence(source)),
    [exaResult],
  );

  const metricTiles = useMemo(
    () =>
      buildProfileMetricTiles({
        profiles,
        themesCount: selectedProfileId ? themes.length : null,
      }),
    [profiles, selectedProfileId, themes.length],
  );

  const createMutation = useMutation({
    mutationFn: (payload: TopicRadarProfilePayload) =>
      createTopicRadarProfile(payload),
    onSuccess: (created) => {
      setCreateError(null);
      setShowCreate(false);
      setCountryFilter("");
      setCategoryFilter("");
      setSearchInput("");
      setSelectedProfileId(created.id);
      queryClient.setQueryData<TopicRadarProfile[]>(
        ["topic-radar", "profiles"],
        (current) => {
          const list = current ?? [];
          return list.some((profile) => profile.id === created.id)
            ? list
            : [created, ...list];
        },
      );
      setFeedback(
        `已创建产品档案「${created.name}」（${countryDisplay(profileCountry(created))} · ${created.target_locale}）`,
      );
      setCreateName("");
      setCreateProductName("");
      setCreateAudience("");
      setCreatePainPoints("");
      setCreateScenarios("");
      setCreateSellingPoints("");
      setCreateAttributes("");
      void queryClient.invalidateQueries({ queryKey: ["topic-radar"] });
      void queryClient.invalidateQueries({ queryKey: ["overview-probes"] });
    },
    onError: (error) => {
      setCreateError(getErrorMessage(error));
    },
  });

  const exploreMutation = useMutation({
    mutationFn: (payload: ProfileExplorePayload) =>
      submitTopicRadarExploration(selectedProfileId, payload),
    onSuccess: (outcome) => {
      setExploreResult(outcome);
      setExploreError(null);
      setFeedback(
        `已对 ${outcome.themes_submitted ?? selectedThemeKeys.length} 条探索主题执行三平台挖掘：运行 ${outcome.runs.length} 次，新增 ${outcome.items_created} 条，更新 ${outcome.items_updated} 条，合并去重 ${outcome.items_merged} 条`,
      );
      void queryClient.invalidateQueries({ queryKey: ["topic-radar"] });
      void queryClient.invalidateQueries({ queryKey: ["overview-probes"] });
    },
    onError: (error) => {
      setExploreResult(null);
      setExploreError(getErrorMessage(error));
    },
  });

  const exaPreviewMutation = useMutation({
    mutationFn: () =>
      expandTopicRadarProfileWithExa(selectedProfileId, {
        num_results: 5,
        auto_collect: false,
      }),
    onSuccess: (data) => {
      setExaResult(data);
      setExaError(null);
      setExaSubmission(null);
      setExaSubmittedKeywords([]);
      const sanitized = sanitizeExaCandidates(data.candidates, 24);
      const hashtags = sanitized
        .filter((item) => item.kind === "hashtag")
        .slice(0, 5)
        .map((item) => item.keyword);
      const defaults =
        hashtags.length > 0
          ? hashtags
          : sanitized.slice(0, 5).map((item) => item.keyword);
      setSelectedExaKeywords(defaults);
    },
    onError: (error) => {
      setExaResult(null);
      setSelectedExaKeywords([]);
      setExaError(error);
    },
  });

  const exaCollectMutation = useMutation({
    mutationFn: () => {
      if (!activeProfile) {
        return Promise.reject(new Error("请先选择产品档案"));
      }
      const selectedWordType =
        exaCandidates.find(
          (candidate) => candidate.keyword === selectedExaKeywords[0],
        )?.wordType ?? "product";
      return submitTopicRadarKeywordBatch({
        keywords: selectedExaKeywords,
        platforms: explorePlatforms,
        locale: activeProfile.target_locale,
        country_code:
          activeProfile.country_code ??
          localeToCountry(activeProfile.target_locale),
        category_line: activeProfile.category_line,
        word_type: selectedWordType,
        profile_id: activeProfile.id,
        top_n: Number.isFinite(topN) ? Math.max(1, Math.min(200, topN)) : 20,
        max_results: 8,
      });
    },
    onSuccess: (outcome) => {
      setExaError(null);
      setExaSubmission(outcome);
      setExaSubmittedKeywords([...selectedExaKeywords]);
      setFeedback(
        `已将 ${selectedExaKeywords.length} 条 Exa 母语候选词送入三平台采集：运行 ${outcome.runs.length} 次，新增 ${outcome.items_created} 条，更新 ${outcome.items_updated} 条，合并去重 ${outcome.items_merged} 条`,
      );
      void queryClient.invalidateQueries({ queryKey: ["topic-radar"] });
      void queryClient.invalidateQueries({ queryKey: ["overview-probes"] });
    },
    onError: (error) => {
      setExaSubmission(null);
      setExaError(error);
    },
  });

  function resetCreateForm(): void {
    setCreateError(null);
    setCreateName("");
    setCreateProductName("");
    setCreateCountry("DE");
    setCreateCategoryLine("mother_baby");
    setCreateSubCategory("吸奶器");
    setCreateAudience("");
    setCreatePainPoints("");
    setCreateScenarios("");
    setCreateSellingPoints("");
    setCreateAttributes("");
  }

  function handleOpenCreate(): void {
    resetCreateForm();
    setShowCreate(true);
  }

  function handleCreateSubmit(): void {
    setCreateError(null);
    const trimmedName = createName.trim();
    const trimmedProduct = createProductName.trim();
    if (trimmedName.length === 0) {
      setCreateError("请填写产品档案名称（例如：德国母婴吸奶器词根档案）");
      return;
    }
    if (trimmedProduct.length === 0) {
      setCreateError("请填写原生语种产品锚点词（例如：Milchpumpe）");
      return;
    }
    const derivedLocale = COUNTRY_LOCALE_MAP[createCountry] ?? "Global";
    const payload: TopicRadarProfilePayload = {
      name: trimmedName,
      country_code: createCountry,
      target_locale: derivedLocale,
      category_line: createCategoryLine,
      sub_category: createSubCategory.trim() || undefined,
      product_name: trimmedProduct,
      audience: parseTermList(createAudience),
      pain_points: parseTermList(createPainPoints),
      scenarios: parseTermList(createScenarios),
      selling_points: parseTermList(createSellingPoints),
      product_attributes: parseTermList(createAttributes),
    };
    createMutation.mutate(payload);
  }

  function handleExploreSubmit(): void {
    setExploreError(null);
    if (!selectedProfileId) return;
    if (selectedThemeKeys.length === 0) {
      setExploreError("请至少勾选 1 条探索主题后再发起挖掘");
      return;
    }
    if (explorePlatforms.length === 0) {
      setExploreError("请至少选择 1 个自动采集平台（IG / YT / TT）");
      return;
    }
    exploreMutation.mutate({
      platforms: explorePlatforms,
      theme_keys: selectedThemeKeys,
      top_n: Number.isFinite(topN) ? Math.max(1, Math.min(200, topN)) : 20,
      auto_update_enabled: autoUpdateEnabled,
      max_results: 8,
    });
  }

  function handleJumpToRadar(): void {
    const params = new URLSearchParams();
    const country = activeProfile ? profileCountry(activeProfile) : "";
    if (country) params.set("country_code", country);
    params.set("sort", "updated_desc");
    router.push(`/topic-radar?${params.toString()}`);
  }

  const derivedCreateLocale = COUNTRY_LOCALE_MAP[createCountry] ?? "Global";
  const estimatedRuns = selectedThemeKeys.length * explorePlatforms.length;

  return (
    <>
      <PageHeader
        title="产品档案"
        subtitle="管理欧洲 6 国 + Global 母婴核心品类产品档案与五维原生语言词根（目标人群、用户痛点、使用场景、功能卖点、产品属性），组合生成探索主题与 Exa 母语语境语义拓词，并触发 IG / YT / TT 三平台自动话题挖掘。"
        meta={
          <>
            <StatusBadge
              variant={meta?.network_mode === "live" ? "success" : "warning"}
            >
              {meta?.network_mode === "live"
                ? "实网采集"
                : "离线夹具 · 受限样本"}
            </StatusBadge>
            <StatusBadge variant="info">欧洲 6 国 + Global 原生语种</StatusBadge>
            <StatusBadge variant={exaEnabled ? "success" : "neutral"}>
              Exa 语义拓词：{exaEnabled ? "实网就绪" : "未启用"}
            </StatusBadge>
            <StatusBadge variant="neutral">不做中文机翻</StatusBadge>
          </>
        }
        actions={
          <>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleOpenCreate}
            >
              <Icon icon={Plus} size={14} />
              新建产品档案
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                void profilesQuery.refetch();
                void metaQuery.refetch();
                if (selectedProfileId) void themesQuery.refetch();
              }}
              disabled={profilesQuery.isFetching}
            >
              <Icon
                icon={RefreshCw}
                size={14}
                className={profilesQuery.isFetching ? "animate-spin" : undefined}
              />
              {profilesQuery.isFetching ? "读取中" : "刷新列表"}
            </Button>
          </>
        }
      />

      <BoundaryStrip
        items={[
          {
            label: "接口复用",
            value: "/api/topic-radar/profiles*",
            tone: "info",
          },
          {
            label: "支持语种",
            value: "UK-en / FR-fr / DE-de / IT-it / ES-es / PL-pl / Global / NL-nl",
            tone: "neutral",
          },
          {
            label: "词素原则",
            value: "原生语种原样存储，不做机翻",
            tone: "warning",
          },
          {
            label: "挖掘平台",
            value: "IG / YT / TT（FB 不走自动爬虫）",
            tone: "neutral",
          },
        ]}
        note="产品档案五维原生词根直接决定探索主题组合质量；每次挖掘结果按 Unicode NFC 归一去重写入话题雷达主底表。"
      />

      {feedback ? (
        <p
          role="status"
          className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
        >
          {feedback}
        </p>
      ) : null}

      <section aria-label="产品档案核心指标" className="flex flex-col gap-2">
        <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
          核心指标摘要（7 要素）
        </h2>
        <InlineMetricSummary items={metricTiles} />
      </section>

      {profilesQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在读取工作区产品档案"
          description="请求 /api/topic-radar/profiles，读取欧洲各目标市场产品档案与五维原生语种词素。"
        />
      ) : null}

      {profilesQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(profilesQuery.error)}
          title="产品档案读取失败"
          description="无法读取产品档案列表；这不代表当前工作区没有产品档案。"
          details={getErrorMessage(profilesQuery.error)}
          onRetry={() => void profilesQuery.refetch()}
        />
      ) : null}

      {!profilesQuery.isLoading && !profilesQuery.isError ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(280px,360px)_1fr]">
          <section
            aria-label="产品档案筛选与列表"
            className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                工作区产品档案（{filteredProfiles.length} / {profiles.length}）
              </h2>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
              <InputField
                label="搜索档案 / 原生词根"
                value={searchInput}
                placeholder="输入国家、品类或原生词（如 StillenMama）"
                onChange={(event) => setSearchInput(event.target.value)}
              />
              <div className="grid grid-cols-2 gap-2">
                <SelectField
                  label="目标国家"
                  value={countryFilter}
                  onChange={setCountryFilter}
                  options={countryOptions}
                  placeholder="全部国家"
                />
                <SelectField
                  label="品类线"
                  value={categoryFilter}
                  onChange={setCategoryFilter}
                  options={categoryLineOptions}
                  placeholder="全部品类线"
                />
              </div>
            </div>

            {profiles.length === 0 ? (
              <D10StateBoundary
                state="empty"
                title="当前工作区尚无产品档案"
                description="点击「新建产品档案」录入欧洲目标市场五维原生词根，或先运行 ./scripts/seed-topic-radar.sh 初始化种子档案。"
                actionLabel="新建产品档案"
                onAction={handleOpenCreate}
              />
            ) : filteredProfiles.length === 0 ? (
              <D10StateBoundary
                state="empty"
                title="筛选条件下没有匹配的产品档案"
                description="可调整目标国家、品类线或搜索词，重置筛选查看全部已建档词根。"
                actionLabel="重置筛选"
                onAction={() => {
                  setCountryFilter("");
                  setCategoryFilter("");
                  setSearchInput("");
                }}
              />
            ) : (
              <ul className="flex max-h-[560px] flex-col gap-2 overflow-y-auto pr-1">
                {filteredProfiles.map((profile) => {
                  const selected = profile.id === selectedProfileId;
                  const country = profileCountry(profile);
                  const terms = profileTermCount(profile);
                  return (
                    <li key={profile.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedProfileId(profile.id);
                          setExploreResult(null);
                          setExploreError(null);
                        }}
                        aria-pressed={selected}
                        className={
                          selected
                            ? "w-full rounded-[6px] border border-[var(--brand-primary)] bg-[var(--sidebar-active-bg)] p-3 text-left transition-colors duration-[120ms]"
                            : "w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3 text-left transition-colors duration-[120ms] hover:bg-[var(--surface-secondary)]"
                        }
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                            {profile.name}
                          </span>
                          <StatusBadge
                            variant={selected ? "info" : "neutral"}
                          >
                            {countryDisplay(country)}
                          </StatusBadge>
                        </div>
                        <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-secondary)]">
                          锚点词：{profile.product_name}
                          {profile.sub_category
                            ? ` · ${profile.sub_category}`
                            : ""}
                        </p>
                        <p className="mt-1 text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
                          语种 {profile.target_locale} · 品类线{" "}
                          {profile.category_line} · 词素 {terms} 条
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section
            aria-label="产品档案详情与话题挖掘"
            className="flex flex-col gap-4"
          >
            {!activeProfile ? (
              <D10StateBoundary
                state="unconfigured"
                title="请选择或新建一个产品档案"
                description="选中左侧档案后可查看五维原生语种词根、预览组合探索主题并触发三平台自动挖掘。"
                actionLabel="新建产品档案"
                onAction={handleOpenCreate}
              />
            ) : (
              <>
                <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="text-[16px] leading-[24px] font-semibold text-[var(--text-primary)]">
                        {activeProfile.name}
                      </h2>
                      <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">
                        产品锚点：{activeProfile.product_name}
                        {activeProfile.sub_category
                          ? ` · ${activeProfile.sub_category}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge variant="info">
                        {countryDisplay(profileCountry(activeProfile))}
                      </StatusBadge>
                      <StatusBadge variant="neutral">
                        {activeProfile.target_locale}
                      </StatusBadge>
                      <StatusBadge variant="neutral">
                        {activeProfile.category_line}
                      </StatusBadge>
                    </div>
                  </div>

                  <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {[
                      {
                        label: "目标人群（audience）",
                        terms: activeProfile.audience,
                      },
                      {
                        label: "用户痛点与需求（pain_points）",
                        terms: activeProfile.pain_points,
                      },
                      {
                        label: "使用场景（scenarios）",
                        terms: activeProfile.scenarios,
                      },
                      {
                        label: "功能卖点（selling_points）",
                        terms: activeProfile.selling_points,
                      },
                      {
                        label: "产品属性（product_attributes）",
                        terms: activeProfile.product_attributes ?? [],
                      },
                    ].map((group) => (
                      <div
                        key={group.label}
                        className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-2.5"
                      >
                        <p className="text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
                          {group.label}（{group.terms.length}）
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {group.terms.length > 0 ? (
                            group.terms.map((term) => (
                              <StatusBadge key={term} variant="neutral">
                                {term}
                              </StatusBadge>
                            ))
                          ) : (
                            <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                              未标注
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                        探索主题组合预览（已选 {selectedThemeKeys.length} / 共{" "}
                        {themes.length} 条）
                      </h2>
                      <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                        按产品/品类锚点与原生人群、痛点、场景、卖点组合生成，不做任何中文翻译转换。
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="tertiary"
                        size="sm"
                        disabled={themes.length === 0}
                        onClick={() =>
                          setSelectedThemeKeys(
                            themes.map((theme) => theme.theme_key),
                          )
                        }
                      >
                        全选
                      </Button>
                      <Button
                        type="button"
                        variant="tertiary"
                        size="sm"
                        disabled={selectedThemeKeys.length === 0}
                        onClick={() => setSelectedThemeKeys([])}
                      >
                        清空
                      </Button>
                    </div>
                  </div>

                  {themesQuery.isLoading ? (
                    <p className="mt-3 text-[13px] leading-[18px] text-[var(--text-muted)]">
                      正在组合生成探索主题
                    </p>
                  ) : null}

                  {themesQuery.isError ? (
                    <div className="mt-3">
                      <D10StateBoundary
                        state={mapApiErrorToD10State(themesQuery.error)}
                        title="探索主题读取失败"
                        description="无法获取当前档案的探索主题列表；这不代表该档案没有词素。"
                        details={getErrorMessage(themesQuery.error)}
                        onRetry={() => void themesQuery.refetch()}
                      />
                    </div>
                  ) : null}

                  {!themesQuery.isLoading &&
                  !themesQuery.isError &&
                  themes.length === 0 ? (
                    <div className="mt-3 rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3 text-[12px] leading-[18px] text-[var(--warning-fg)]">
                      当前档案尚未填写人群、痛点或使用场景原生词素，暂无法组合探索主题。请新建包含原生词素的产品档案。
                    </div>
                  ) : null}

                  {themes.length > 0 ? (
                    <ul className="mt-3 grid max-h-[300px] gap-2 overflow-y-auto pr-1 md:grid-cols-2">
                      {themes.map((theme) => {
                        const checked = selectedThemeKeys.includes(
                          theme.theme_key,
                        );
                        return (
                          <li key={theme.theme_key}>
                            <label
                              className={
                                checked
                                  ? "flex cursor-pointer items-start gap-2 rounded-[6px] border border-[var(--brand-primary)] bg-[var(--sidebar-active-bg)] p-2.5"
                                  : "flex cursor-pointer items-start gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-2.5 hover:bg-[var(--canvas)]"
                              }
                            >
                              <input
                                type="checkbox"
                                className="mt-1 h-3.5 w-3.5 accent-[var(--brand-primary)]"
                                checked={checked}
                                onChange={() =>
                                  setSelectedThemeKeys((current) =>
                                    toggleValue(current, theme.theme_key),
                                  )
                                }
                              />
                              <div className="min-w-0">
                                <p className="text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                                  {theme.keyword}
                                </p>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                  <StatusBadge variant="neutral">
                                    {DIMENSION_LABELS[theme.dimension] ??
                                      theme.dimension}
                                  </StatusBadge>
                                  <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                                    {WORD_TYPE_LABELS[theme.word_type] ??
                                      theme.word_type}
                                  </span>
                                </div>
                              </div>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>

                <section
                  aria-label="Exa 母语语境语义拓词"
                  className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                        Exa 母语语境语义拓词
                      </h2>
                      <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                        基于当前档案母语词根检索当地育儿论坛与评测语料，提取原生 #Hashtag 与高频短语；每条候选附带来源标题、域名与高亮证据，并计入每日 Exa 配额账本。
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge variant={exaEnabled ? "success" : "neutral"}>
                        Exa 语义拓词：{exaEnabled ? "实网就绪" : "未启用"}
                      </StatusBadge>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={
                          !exaEnabled ||
                          !selectedProfileId ||
                          exaPreviewMutation.isPending
                        }
                        onClick={() => exaPreviewMutation.mutate()}
                      >
                        <Icon
                          icon={
                            exaPreviewMutation.isPending ? RefreshCw : Compass
                          }
                          size={14}
                          className={
                            exaPreviewMutation.isPending
                              ? "animate-spin"
                              : undefined
                          }
                        />
                        {exaPreviewMutation.isPending
                          ? "正在检索母语语料"
                          : "Exa 拓词预览"}
                      </Button>
                    </div>
                  </div>

                  {!exaEnabled ? (
                    <p className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-3 py-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
                      {exaDisabledHint}
                    </p>
                  ) : null}

                  {exaError ? (
                    <D10StateBoundary
                      state={
                        exaError instanceof ApiError && exaError.status === 503
                          ? "unconfigured"
                          : mapApiErrorToD10State(exaError)
                      }
                      title="Exa 母语语境语义拓词未完成"
                      description="若当日 Exa 调用次数已达上限，请等待次日自动恢复或申请额度调整。"
                      details={getErrorMessage(exaError)}
                      onRetry={() => exaPreviewMutation.mutate()}
                    />
                  ) : null}

                  {exaResult ? (
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                        <StatusBadge variant="info">
                          语种 {exaResult.locale}
                        </StatusBadge>
                        <StatusBadge variant="numeric">
                          返回 {exaResult.results_count} 条语料
                        </StatusBadge>
                        <StatusBadge variant="numeric">
                          本次成本 {formatUsdAmount(exaResult.cost_usd)}
                        </StatusBadge>
                        <span>
                          检索词：{sanitizeDisplayText(exaResult.query)}
                        </span>
                      </div>

                      {exaCandidates.length === 0 ? (
                        <p className="rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--warning-fg)]">
                          本次语料未提取到带母语词根共现的候选词，可稍后重试或调整档案词根。
                        </p>
                      ) : (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                              候选原生词（已选 {selectedExaKeywords.length} / 共{" "}
                              {exaCandidates.length} 条）
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                type="button"
                                variant="tertiary"
                                size="sm"
                                onClick={() =>
                                  setSelectedExaKeywords(
                                    exaCandidates.map(
                                      (candidate) => candidate.keyword,
                                    ),
                                  )
                                }
                              >
                                全选
                              </Button>
                              <Button
                                type="button"
                                variant="tertiary"
                                size="sm"
                                disabled={selectedExaKeywords.length === 0}
                                onClick={() => setSelectedExaKeywords([])}
                              >
                                清空
                              </Button>
                            </div>
                          </div>

                          <div className="grid max-h-[260px] gap-1.5 overflow-y-auto rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-2 md:grid-cols-2">
                            {exaCandidates.map((candidate, index) => {
                              const checked = selectedExaKeywords.includes(
                                candidate.keyword,
                              );
                              const topEvidence =
                                candidate.evidence[0] ?? null;
                              const checkboxId = `profile-exa-candidate-${index}`;
                              return (
                                <div
                                  key={`${candidate.normalizedKey}-${index}`}
                                  className="flex items-start gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] px-2.5 py-1.5"
                                >
                                  <input
                                    id={checkboxId}
                                    type="checkbox"
                                    className="mt-0.5 h-3.5 w-3.5 accent-[var(--brand-primary)]"
                                    checked={checked}
                                    onChange={() =>
                                      setSelectedExaKeywords((current) =>
                                        toggleValue(current, candidate.keyword),
                                      )
                                    }
                                  />
                                  <div className="min-w-0 flex-1">
                                    <label
                                      htmlFor={checkboxId}
                                      className="flex cursor-pointer flex-wrap items-center gap-1.5"
                                    >
                                      <span className="font-mono text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                                        {candidate.keyword}
                                      </span>
                                      <StatusBadge variant="neutral">
                                        {candidate.kind === "hashtag"
                                          ? "Hashtag"
                                          : "母语短语"}
                                      </StatusBadge>
                                      <StatusBadge variant="numeric">
                                        出现 {candidate.occurrences} 次
                                      </StatusBadge>
                                      <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                                        {WORD_TYPE_LABELS[candidate.wordType] ??
                                          candidate.wordType}
                                      </span>
                                    </label>
                                    {topEvidence ? (
                                      <div className="mt-1 text-[11px] leading-[16px] text-[var(--text-muted)]">
                                        <span>
                                          出处 {topEvidence.domain}{" · "}
                                          {topEvidence.url ? (
                                            <a
                                              href={topEvidence.url}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="text-[var(--brand-primary)] hover:underline"
                                            >
                                              {topEvidence.title}
                                            </a>
                                          ) : (
                                            <span>{topEvidence.title}</span>
                                          )}
                                        </span>
                                        {topEvidence.snippet ? (
                                          <p className="mt-0.5 text-[var(--text-secondary)]">
                                            {topEvidence.snippet}
                                          </p>
                                        ) : null}
                                      </div>
                                    ) : null}
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          {exaSources.length > 0 ? (
                            <div className="flex flex-col gap-1">
                              <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                                母语语料来源证据（最多 3 条）
                              </p>
                              <ul className="flex flex-col gap-1">
                                {exaSources.map((source, index) => (
                                  <li
                                    key={`${source.domain}-${index}`}
                                    className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-2 py-1.5 text-[11px] leading-[16px]"
                                  >
                                    <span className="font-mono text-[var(--text-secondary)]">
                                      {source.domain}
                                    </span>
                                    {" · "}
                                    {source.url ? (
                                      <a
                                        href={source.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-[var(--brand-primary)] hover:underline"
                                      >
                                        {source.title}
                                      </a>
                                    ) : (
                                      <span>{source.title}</span>
                                    )}
                                    {source.snippet ? (
                                      <span className="mt-0.5 block text-[var(--text-muted)]">
                                        {source.snippet}
                                      </span>
                                    ) : null}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}

                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              disabled={
                                exaCollectMutation.isPending ||
                                selectedExaKeywords.length === 0 ||
                                explorePlatforms.length === 0
                              }
                              onClick={() => exaCollectMutation.mutate()}
                            >
                              {exaCollectMutation.isPending
                                ? "正在送入三平台采集"
                                : `一键送入话题雷达采集（已选 ${selectedExaKeywords.length} 词 × ${explorePlatforms.length} 平台）`}
                            </Button>
                            <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                              沿用下方采集平台与 Top N 配置，批量入库后写入话题雷达候选池。
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  ) : null}

                  {exaSubmission ? (
                    <section className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] p-2.5 text-[12px] leading-[18px] text-[var(--success-fg)]">
                      已送入 {exaSubmittedKeywords.length} 条母语候选词：运行{" "}
                      {exaSubmission.runs.length} 次 · 新增{" "}
                      {exaSubmission.items_created} 条 · 更新{" "}
                      {exaSubmission.items_updated} 条 · 合并去重{" "}
                      {exaSubmission.items_merged} 条
                    </section>
                  ) : null}
                </section>

                <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-4">
                  <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                    三平台自动话题挖掘
                  </h2>
                  <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                    提交后按所选探索主题 × 平台发起自动采集，预计触发{" "}
                    {estimatedRuns} 次采集运行；结果按 Unicode NFC 保真去重写入话题雷达 15 列主底表。
                  </p>

                  <div className="mt-3 flex flex-col gap-3">
                    <div>
                      <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
                        自动采集平台（FB 不走自动爬虫，仅支持底表手工维护）
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {EXPLORE_PLATFORM_CHOICES.map((choice) => (
                          <CheckboxChip
                            key={choice.value}
                            label={choice.label}
                            checked={explorePlatforms.includes(choice.value)}
                            onChange={() =>
                              setExplorePlatforms((current) =>
                                toggleValue(current, choice.value),
                              )
                            }
                          />
                        ))}
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      <InputField
                        label="Top N 保留上限"
                        type="number"
                        min={1}
                        max={200}
                        value={topN}
                        onChange={(event) => setTopN(Number(event.target.value))}
                        hint="每个主题 × 平台最多保留的 High Relevance 条目数"
                      />
                      <div className="flex flex-col justify-end gap-1.5">
                        <CheckboxChip
                          label="开启每日自动更新（24h 周期）"
                          checked={autoUpdateEnabled}
                          onChange={setAutoUpdateEnabled}
                        />
                        <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                          开启后进入重点监测与调度清单。
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="primary"
                        onClick={handleExploreSubmit}
                        disabled={
                          exploreMutation.isPending ||
                          selectedThemeKeys.length === 0 ||
                          explorePlatforms.length === 0
                        }
                      >
                        <Icon
                          icon={
                            exploreMutation.isPending ? RefreshCw : Compass
                          }
                          size={14}
                          className={
                            exploreMutation.isPending ? "animate-spin" : undefined
                          }
                        />
                        {exploreMutation.isPending
                          ? "正在执行三平台自动挖掘"
                          : "开始 IG / YT / TT 三平台自动挖掘"}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={handleJumpToRadar}
                      >
                        前往话题雷达查看底表
                      </Button>
                    </div>
                  </div>

                  {exploreError ? (
                    <p
                      role="alert"
                      className="mt-3 rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
                    >
                      {exploreError}
                    </p>
                  ) : null}

                  {exploreResult ? (
                    <section className="mt-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3 text-[12px] leading-[18px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-medium text-[var(--text-primary)]">
                          挖掘结果：采集运行 {exploreResult.runs.length} 次 · 新增{" "}
                          {exploreResult.items_created} 条 · 更新{" "}
                          {exploreResult.items_updated} 条 · 合并去重{" "}
                          {exploreResult.items_merged} 条 · Top N 归档{" "}
                          {exploreResult.retention_archived} 条
                        </p>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={handleJumpToRadar}
                        >
                          在话题雷达查看
                        </Button>
                      </div>
                      {exploreResult.runs.length > 0 ? (
                        <ul className="mt-2 flex max-h-[220px] flex-col gap-1.5 overflow-y-auto">
                          {exploreResult.runs.map((run) => (
                            <li
                              key={`${run.task_run_id}-${run.platform}-${run.keyword}`}
                              className="flex flex-wrap items-center gap-2 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-2 py-1.5"
                            >
                              <StatusBadge
                                variant={
                                  run.status === "success" ? "success" : "danger"
                                }
                              >
                                {run.status === "success"
                                  ? "采集完成"
                                  : "采集失败"}
                              </StatusBadge>
                              <span className="font-medium text-[var(--text-primary)]">
                                {platformDisplay(run.platform)}
                              </span>
                              <span className="font-mono text-[var(--text-secondary)]">
                                {formatHashtag(run.keyword)}
                              </span>
                              <span className="tabular-nums text-[var(--text-muted)]">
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
                      ) : null}
                    </section>
                  ) : null}
                </div>
              </>
            )}
          </section>
        </div>
      ) : null}

      <OverlayPanel
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title="新建欧洲市场产品档案"
        description="录入目标国家与品类，并填写原生语言五维词素；系统将基于锚点词与原生词素组合生成搜索主题并写入话题雷达。"
        widthClassName="max-w-[920px]"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowCreate(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={handleCreateSubmit}
              disabled={createMutation.isPending}
            >
              <Icon
                icon={createMutation.isPending ? RefreshCw : Play}
                size={14}
                className={
                  createMutation.isPending ? "animate-spin" : undefined
                }
              />
              {createMutation.isPending ? "正在保存档案" : "保存产品档案"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <section className="grid gap-3 sm:grid-cols-2">
            <InputField
              label="产品档案名称"
              value={createName}
              placeholder="如：德国电动吸奶器核心词根档案"
              onChange={(event) => setCreateName(event.target.value)}
            />
            <InputField
              label="产品锚点词（原生语种，不做机翻）"
              value={createProductName}
              placeholder="如：Milchpumpe / Tire-lait / Laktator"
              onChange={(event) => setCreateProductName(event.target.value)}
            />
            <SelectField
              label="目标国家"
              value={createCountry}
              onChange={(value) => {
                setCreateCountry(value);
              }}
              options={countryOptions}
              hint={`将自动映射语种 locale：${derivedCreateLocale}`}
            />
            <SelectField
              label="品类线"
              value={createCategoryLine}
              onChange={setCreateCategoryLine}
              options={categoryLineOptions}
            />
            <SelectField
              label="细分品类（母婴核心品类）"
              value={createSubCategory}
              onChange={setCreateSubCategory}
              options={MOTHER_BABY_CATEGORIES.map((category) => ({
                value: category,
                label: category,
              }))}
              placeholder="全部母婴品类"
              containerClassName="sm:col-span-2"
            />
          </section>

          <section className="grid gap-3 sm:grid-cols-2">
            <TextareaField
              label={`目标人群 native 词素（已识别 ${countTerms(createAudience)} 条）`}
              value={createAudience}
              placeholder={"每行或逗号分隔，如：\nStillende Mütter\nBerufstätige Mamas"}
              hint="对应探索维度：产品/品类 × 人群"
              onChange={(event) => setCreateAudience(event.target.value)}
            />
            <TextareaField
              label={`用户痛点与需求 native 词素（已识别 ${countTerms(createPainPoints)} 条）`}
              value={createPainPoints}
              placeholder={"每行或逗号分隔，如：\nRückenschmerzen beim Abpumpen\nZeitmangel nachts"}
              hint="对应探索维度：产品/品类 × 痛点需求"
              onChange={(event) => setCreatePainPoints(event.target.value)}
            />
            <TextareaField
              label={`使用场景 native 词素（已识别 ${countTerms(createScenarios)} 条）`}
              value={createScenarios}
              placeholder={"每行或逗号分隔，如：\nBüro\nReise\nNachts"}
              hint="对应探索维度：产品/品类 × 场景 与 卖点 × 场景"
              onChange={(event) => setCreateScenarios(event.target.value)}
            />
            <TextareaField
              label={`功能卖点 native 词素（已识别 ${countTerms(createSellingPoints)} 条）`}
              value={createSellingPoints}
              placeholder={"每行或逗号分隔，如：\nLeise\nTragbar\nDoppelpumpe"}
              hint="对应探索维度：功能卖点 × 使用场景"
              onChange={(event) => setCreateSellingPoints(event.target.value)}
            />
            <TextareaField
              label={`产品属性补充词素（已识别 ${countTerms(createAttributes)} 条）`}
              value={createAttributes}
              placeholder={"每行或逗号分隔，如：\nKabellos\nPPSU\nSilikon"}
              hint="保留产品材质、形态、认证等原生属性词"
              containerClassName="sm:col-span-2"
              onChange={(event) => setCreateAttributes(event.target.value)}
            />
          </section>

          {createError ? (
            <p
              role="alert"
              className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
            >
              {createError}
            </p>
          ) : null}
        </div>
      </OverlayPanel>
    </>
  );
}
