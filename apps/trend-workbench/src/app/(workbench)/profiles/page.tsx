"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Compass, Play, Plus, RefreshCw, Search } from "lucide-react";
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
import { InlineMetricSummary } from "@/components/ui/inline-metric-summary";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip, SelectField, TextareaField } from "@/components/ui/form-controls";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { Icon } from "@/components/ui/icon";

const EMPTY_PROFILES: TopicRadarProfile[] = [];

type ProductLineOption = Readonly<{
  value: string;
  base: string;
  priority: "P0" | "P1";
  subCategories: readonly string[];
}>;

const PRODUCT_LINE_OPTIONS: readonly ProductLineOption[] = [
  {
    value: "吸奶器(P0)",
    base: "吸奶器",
    priority: "P0",
    subCategories: ["吸奶器", "乳房按摩仪"],
  },
  {
    value: "喂养(P0)",
    base: "喂养",
    priority: "P0",
    subCategories: ["奶瓶清洗机", "奶瓶消毒机", "暖奶器"],
  },
  {
    value: "婴幼儿(P0)",
    base: "婴幼儿",
    priority: "P0",
    subCategories: ["婴儿监视器", "白噪音机", "吸鼻器"],
  },
  {
    value: "服纺(P1)",
    base: "服纺",
    priority: "P1",
    subCategories: ["哺乳内衣", "吸奶器内衣", "托腹带", "瑜伽球"],
  },
  {
    value: "家纺与出行(P1)",
    base: "家纺与出行",
    priority: "P1",
    subCategories: ["婴儿背带", "孕妇枕", "婴儿推车"],
  },
];

const ALL_SUB_CATEGORIES: readonly string[] = PRODUCT_LINE_OPTIONS.flatMap(
  (line) => line.subCategories,
);

const SUB_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  电动吸奶器: "吸奶器",
  乳房按摩: "乳房按摩仪",
  乳房按摩仪: "乳房按摩仪",
  奶瓶清洗机: "奶瓶清洗机",
  清洗机: "奶瓶清洗机",
  餐具清洗机: "奶瓶清洗机",
  消毒清洗机: "奶瓶清洗机",
  消毒机: "奶瓶消毒机",
  温奶器: "暖奶器",
  监视器: "婴儿监视器",
  白噪音: "白噪音机",
  安抚白噪音机: "白噪音机",
  哺乳枕: "孕妇枕",
  背带: "婴儿背带",
  推车: "婴儿推车",
};

function normalizeSubCategoryName(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  if (trimmed.length === 0) return "";
  const direct = SUB_CATEGORY_ALIASES[trimmed] ?? trimmed;
  if (ALL_SUB_CATEGORIES.includes(direct)) return direct;
  if (trimmed.includes("-")) {
    const tail = trimmed.split("-").pop()?.trim() ?? "";
    const resolvedTail = SUB_CATEGORY_ALIASES[tail] ?? tail;
    if (ALL_SUB_CATEGORIES.includes(resolvedTail)) return resolvedTail;
  }
  return "";
}

function resolveProductLineOption(
  value: string | null | undefined,
): ProductLineOption | null {
  const trimmed = (value ?? "").trim();
  if (trimmed.length === 0) return null;
  const stripped = trimmed.replace(/\((?:P0|P1|P2|P3)\)$/, "").trim();
  const direct = PRODUCT_LINE_OPTIONS.find(
    (line) => line.value === trimmed || line.base === stripped,
  );
  if (direct) return direct;
  const canonical = normalizeSubCategoryName(trimmed);
  if (canonical.length === 0) return null;
  return (
    PRODUCT_LINE_OPTIONS.find((line) =>
      line.subCategories.includes(canonical),
    ) ?? null
  );
}

function resolveProfileProductLine(
  profile: TopicRadarProfile,
): ProductLineOption | null {
  const explicit = (profile as TopicRadarProfile & { product_line?: string | null })
    .product_line;
  const fromExplicit = resolveProductLineOption(explicit);
  if (fromExplicit) return fromExplicit;
  return resolveProductLineOption(profile.sub_category);
}

function resolveProfileSubCategory(profile: TopicRadarProfile): string {
  const canonical = normalizeSubCategoryName(profile.sub_category);
  return canonical.length > 0 ? canonical : (profile.sub_category?.trim() ?? "");
}


const EXPLORE_PLATFORM_CHOICES = [
  { value: "instagram", label: "IG · Instagram（帖子量）" },
  { value: "youtube", label: "YT · YouTube（浏览量）" },
  { value: "tiktok", label: "TT · TikTok（浏览量）" },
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

const CATEGORY_LINE_FALLBACK_LABELS: Readonly<Record<string, string>> = {
  mother_baby: "母婴用品",
  beauty: "美妆个护",
  fashion: "服饰鞋包",
  home: "家居生活",
  electronics: "3C 电子",
  health: "健康保健",
  food: "食品饮料",
};

const COUNTRY_LANGUAGE_LABELS: Readonly<Record<string, string>> = {
  UK: "英语",
  FR: "法语",
  DE: "德语",
  IT: "意大利语",
  ES: "西班牙语",
  PL: "波兰语",
  Global: "英语",
  NL: "荷兰语",
};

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

function mergeUniqueTerms(
  ...groups: readonly (readonly string[] | string | null | undefined)[]
): string[] {
  const merged: string[] = [];
  for (const group of groups) {
    const items = Array.isArray(group) ? group : group ? [group] : [];
    for (const raw of items) {
      const trimmed = raw.trim();
      if (trimmed.length > 0 && !merged.includes(trimmed)) {
        merged.push(trimmed);
      }
    }
  }
  return merged;
}

export default function ProfilesPage() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const [selectedProfileId, setSelectedProfileId] = useState<string>("");
  const [productLineFilter, setProductLineFilter] = useState<string>("");
  const [countryFilter, setCountryFilter] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [searchInput, setSearchInput] = useState<string>("");

  const [showCreate, setShowCreate] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createName, setCreateName] = useState("");
  const [createProductName, setCreateProductName] = useState("");
  const [createCountry, setCreateCountry] = useState("DE");
  const [createProductLine, setCreateProductLine] = useState(
    PRODUCT_LINE_OPTIONS[0].value,
  );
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

  const categoryLabelOf = useMemo(() => {
    return (value: string | null | undefined): string => {
      const trimmed = value?.trim() ?? "";
      if (!trimmed) return "暂无品类";
      const matched = categoryLineOptions.find(
        (option) => option.value === trimmed,
      );
      return matched?.label ?? CATEGORY_LINE_FALLBACK_LABELS[trimmed] ?? trimmed;
    };
  }, [categoryLineOptions]);

  const productLineFilterCounts = useMemo(
    () =>
      PRODUCT_LINE_OPTIONS.map((line) => ({
        ...line,
        count: profiles.filter(
          (profile) => resolveProfileProductLine(profile)?.value === line.value,
        ).length,
      })),
    [profiles],
  );

  const createSubCategoryOptions = useMemo(() => {
    const line =
      PRODUCT_LINE_OPTIONS.find((entry) => entry.value === createProductLine) ??
      PRODUCT_LINE_OPTIONS[0];
    return line.subCategories;
  }, [createProductLine]);

  const filteredProfiles = useMemo(() => {
    const keyword = searchInput.trim().toLowerCase();
    return profiles.filter((profile) => {
      if (productLineFilter) {
        const line = resolveProfileProductLine(profile);
        if (!line || line.value !== productLineFilter) {
          return false;
        }
      }
      const country = profileCountry(profile).toUpperCase();
      if (countryFilter && country !== countryFilter.toUpperCase()) {
        return false;
      }
      if (categoryFilter && profile.category_line !== categoryFilter) {
        return false;
      }
      if (keyword.length > 0) {
        const line = resolveProfileProductLine(profile);
        const haystack = [
          profile.name,
          profile.product_name,
          profile.sub_category ?? "",
          (profile as TopicRadarProfile & { product_line?: string | null })
            .product_line ?? "",
          line?.value ?? "",
          line?.base ?? "",
          profile.target_locale,
          ...(profile.audience ?? []),
          ...(profile.pain_points ?? []),
          ...(profile.scenarios ?? []),
          ...(profile.selling_points ?? []),
          ...(profile.product_attributes ?? []),
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(keyword)) return false;
      }
      return true;
    });
  }, [
    profiles,
    productLineFilter,
    countryFilter,
    categoryFilter,
    searchInput,
  ]);

  useEffect(() => {
    if (filteredProfiles.length === 0) {
      setSelectedProfileId("");
      return;
    }
    if (
      selectedProfileId &&
      filteredProfiles.some((profile) => profile.id === selectedProfileId)
    ) {
      return;
    }
    setSelectedProfileId(filteredProfiles[0]?.id ?? "");
  }, [filteredProfiles, selectedProfileId]);

  const activeProfile = useMemo(
    () =>
      filteredProfiles.find((profile) => profile.id === selectedProfileId) ??
      null,
    [filteredProfiles, selectedProfileId],
  );

  const rootGroups = useMemo(() => {
    if (!activeProfile) return [];
    return [
      {
        label: "人群",
        terms: mergeUniqueTerms(activeProfile.audience),
      },
      {
        label: "产品品类",
        terms: mergeUniqueTerms(
          activeProfile.sub_category,
          activeProfile.product_attributes,
        ),
      },
      {
        label: "用户痛点",
        terms: mergeUniqueTerms(activeProfile.pain_points),
      },
      {
        label: "使用场景",
        terms: mergeUniqueTerms(activeProfile.scenarios),
      },
      {
        label: "核心卖点",
        terms: mergeUniqueTerms(activeProfile.selling_points),
      },
    ];
  }, [activeProfile]);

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
  const exaDisabledHint = !meta
    ? "正在检测母语社区拓词功能"
    : meta.effective_network_mode === "offline"
      ? "当前为示例数据模式，暂未开启母语社区拓词，可先使用「检索三平台热门标签」"
      : "当前暂未开启母语社区拓词，可先使用「检索三平台热门标签」";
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
      setProductLineFilter("");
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
      const createdLine = resolveProfileProductLine(created);
      const createdSubCategory = resolveProfileSubCategory(created);
      setFeedback(
        `已保存品线档案「${created.name}」（${countryDisplay(profileCountry(created))} · ${createdLine ? createdLine.value : "品线未归类"}${createdSubCategory ? ` · ${createdSubCategory}` : ""}）`,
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
        `已按 ${outcome.themes_submitted ?? selectedThemeKeys.length} 个搜索主题完成三平台检索：新增 ${outcome.items_created} 条，更新 ${outcome.items_updated} 条，合并 ${outcome.items_merged} 条`,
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
        `已将 ${selectedExaKeywords.length} 条母语社区候选词送入三平台采集：新增 ${outcome.items_created} 条，更新 ${outcome.items_updated} 条，合并 ${outcome.items_merged} 条`,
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
    setCreateProductLine(PRODUCT_LINE_OPTIONS[0].value);
    setCreateSubCategory(PRODUCT_LINE_OPTIONS[0].subCategories[0]);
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

  function handleRefreshAll(): void {
    void profilesQuery.refetch();
    void metaQuery.refetch();
    if (selectedProfileId) void themesQuery.refetch();
  }

  function handleCreateSubmit(): void {
    setCreateError(null);
    const trimmedName = createName.trim();
    const trimmedProduct = createProductName.trim();
    if (trimmedName.length === 0) {
      setCreateError("请填写产品档案名称（例如：德国母婴吸奶器产品档案）");
      return;
    }
    if (trimmedProduct.length === 0) {
      setCreateError("请填写产品名称（当地语言，例如：Milchpumpe）");
      return;
    }
    const derivedLocale = COUNTRY_LOCALE_MAP[createCountry] ?? "Global";
    const payload: TopicRadarProfilePayload = {
      name: trimmedName,
      country_code: createCountry,
      target_locale: derivedLocale,
      category_line: "mother_baby",
      sub_category: createSubCategory,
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
      setExploreError("请至少勾选 1 个搜索主题后再发起检索");
      return;
    }
    if (explorePlatforms.length === 0) {
      setExploreError("请至少选择 1 个自动采集平台");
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

  const estimatedRuns = selectedThemeKeys.length * explorePlatforms.length;
  const totalCreateTerms =
    parseTermList(createAudience).length +
    parseTermList(createPainPoints).length +
    parseTermList(createScenarios).length +
    parseTermList(createSellingPoints).length +
    parseTermList(createAttributes).length;
  const activeProfileLine = activeProfile
    ? resolveProfileProductLine(activeProfile)
    : null;
  const activeProfileSubCategory = activeProfile
    ? resolveProfileSubCategory(activeProfile)
    : "";

  return (
    <>
      <PageHeader
        title="品线词根档案"
        subtitle="按 5 大品线与 15 细分品类维护各目标市场的母语词根与当地表达习惯"
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleRefreshAll}
              disabled={profilesQuery.isFetching}
            >
              <Icon
                icon={RefreshCw}
                size={14}
                className={profilesQuery.isFetching ? "animate-spin" : undefined}
              />
              {profilesQuery.isFetching ? "读取中" : "刷新列表"}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleOpenCreate}
            >
              <Icon icon={Plus} size={14} />
              新建产品档案
            </Button>
          </>
        }
      />

      <section aria-label="按品线筛选" className="flex flex-wrap items-center gap-1.5">
        <span className="text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
          按品线筛选
        </span>
        <button
          type="button"
          aria-pressed={productLineFilter === ""}
          onClick={() => setProductLineFilter("")}
          className={
            productLineFilter === ""
              ? "inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--brand-primary)] bg-[var(--sidebar-active-bg)] px-3 py-1 text-[12px] leading-[18px] font-medium text-[var(--brand-primary)]"
              : "inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--border-hairline)] bg-[var(--canvas)] px-3 py-1 text-[12px] leading-[18px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
          }
        >
          <span>全部品线</span>
          <span className="tabular-nums">{profiles.length}</span>
        </button>
        {productLineFilterCounts.map((line) => {
          const active = productLineFilter === line.value;
          return (
            <button
              key={line.value}
              type="button"
              aria-pressed={active}
              onClick={() => setProductLineFilter(line.value)}
              className={
                active
                  ? "inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--brand-primary)] bg-[var(--sidebar-active-bg)] px-3 py-1 text-[12px] leading-[18px] font-medium text-[var(--brand-primary)]"
                  : "inline-flex items-center gap-1.5 rounded-[9999px] border border-[var(--border-hairline)] bg-[var(--canvas)] px-3 py-1 text-[12px] leading-[18px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
              }
            >
              <span>{line.value}</span>
              <span className="tabular-nums">{line.count}</span>
            </button>
          );
        })}
      </section>

      {feedback ? (
        <p
          role="status"
          className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
        >
          {feedback}
        </p>
      ) : null}

      <InlineMetricSummary items={metricTiles} aria-label="产品档案核心指标" />

      {profilesQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在加载产品档案"
          description="正在读取当前工作区的产品档案与当地常用词。"
        />
      ) : null}

      {profilesQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(profilesQuery.error)}
          title="产品档案读取失败"
          description="无法读取产品档案列表，这不代表当前工作区没有产品档案。"
          details={getErrorMessage(profilesQuery.error)}
          onRetry={() => void profilesQuery.refetch()}
        />
      ) : null}

      {!profilesQuery.isLoading && !profilesQuery.isError ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(280px,340px)_1fr]">
          <section aria-label="产品档案筛选与列表" className="flex flex-col gap-3">
            <h2 className="text-[15px] leading-[22px] font-semibold tabular-nums text-[var(--text-primary)]">
              产品档案（{filteredProfiles.length} / {profiles.length}）
            </h2>

            <div className="flex flex-col gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3">
              <InputField
                label="搜索档案或当地常用词"
                value={searchInput}
                placeholder="输入档案名、国家、品类或当地词"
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
                description="点击「新建产品档案」填写目标国家的产品信息与当地常用词。"
                actionLabel="新建产品档案"
                onAction={handleOpenCreate}
              />
            ) : filteredProfiles.length === 0 ? (
              <D10StateBoundary
                state="empty"
                title="没有符合条件的产品档案"
                description="可调整国家、品类或搜索词，或重置筛选查看全部档案。"
                actionLabel="重置筛选"
                onAction={() => {
                  setProductLineFilter("");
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
                  const line = resolveProfileProductLine(profile);
                  const subCategory = resolveProfileSubCategory(profile);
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
                            ? "w-full rounded-[8px] border border-[var(--brand-primary)] bg-[var(--sidebar-active-bg)] p-3 text-left transition-colors duration-[120ms]"
                            : "w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3 text-left transition-colors duration-[120ms] hover:bg-[var(--surface-secondary)]"
                        }
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 truncate text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                            {profile.name}
                          </span>
                          <StatusBadge
                            variant={selected ? "info" : "neutral"}
                          >
                            {countryDisplay(country)}
                          </StatusBadge>
                        </div>
                        <p className="mt-1 truncate text-[12px] leading-[18px] text-[var(--text-secondary)]">
                          产品：{profile.product_name}
                          {subCategory ? ` · ${subCategory}` : ""}
                        </p>
                        <p className="mt-1 truncate text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
                          {line ? line.value : "品线未归类"} · 常用词{" "}
                          {terms} 条
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section
            aria-label="产品档案详情与快捷操作"
            className="flex min-w-0 flex-col gap-4"
          >
            {!activeProfile ? (
              <D10StateBoundary
                state="unconfigured"
                title="请选择或新建一个产品档案"
                description="选中左侧档案后可查看五类常用词，并发起热门标签检索或母语社区拓词。"
                actionLabel="新建产品档案"
                onAction={handleOpenCreate}
              />
            ) : (
              <>
                <section
                  aria-label="产品档案概览"
                  className="flex flex-col gap-4 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-[16px] leading-[24px] font-semibold text-[var(--text-primary)]">
                        {activeProfile.name}
                      </h2>
                      <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">
                        产品：{activeProfile.product_name}
                        {activeProfileSubCategory
                          ? ` · ${activeProfileSubCategory}`
                          : ""}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <StatusBadge variant="info">
                          {countryDisplay(profileCountry(activeProfile))}
                        </StatusBadge>
                        <StatusBadge variant="neutral">
                          {activeProfileLine
                            ? activeProfileLine.value
                            : "品线未归类"}
                        </StatusBadge>
                        {activeProfileSubCategory ? (
                          <StatusBadge variant="neutral">
                            {activeProfileSubCategory}
                          </StatusBadge>
                        ) : null}
                        <StatusBadge variant="neutral">
                          {categoryLabelOf(activeProfile.category_line)}
                        </StatusBadge>
                        <span className="text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
                          已记录当地常用词 {profileTermCount(activeProfile)} 条
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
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
                          ? "正在检索热门标签"
                          : "检索三平台热门标签"}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => exaPreviewMutation.mutate()}
                        disabled={
                          !exaEnabled ||
                          !selectedProfileId ||
                          exaPreviewMutation.isPending
                        }
                        title={
                          !exaEnabled
                            ? exaDisabledHint
                            : "根据当前档案检索当地社区候选词"
                        }
                      >
                        <Icon
                          icon={
                            exaPreviewMutation.isPending ? RefreshCw : Search
                          }
                          size={14}
                          className={
                            exaPreviewMutation.isPending
                              ? "animate-spin"
                              : undefined
                          }
                        />
                        {exaPreviewMutation.isPending
                          ? "正在拓词"
                          : "Exa 母语社区拓词"}
                      </Button>
                    </div>
                  </div>

                  {!exaEnabled ? (
                    <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      {exaDisabledHint}
                    </p>
                  ) : null}

                  <div className="flex flex-col gap-3 border-t border-[var(--border-hairline)] pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                        五维母语词根
                      </h2>
                      <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                        {activeProfileLine
                          ? activeProfileLine.value
                          : "品线未归类"}
                        {activeProfileSubCategory
                          ? ` · ${activeProfileSubCategory}`
                          : ""}
                      </span>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {rootGroups.map((group) => (
                        <div
                          key={group.label}
                          className="flex min-w-0 flex-col gap-1.5"
                        >
                          <p className="text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
                            {group.label}（
                            <span className="tabular-nums">
                              {group.terms.length}
                            </span>
                            ）
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {group.terms.length > 0 ? (
                              group.terms.map((term) => (
                                <span
                                  key={term}
                                  className="inline-flex max-w-full items-center break-words rounded-[9999px] border border-[var(--neutral-border)] bg-[var(--neutral-bg)] px-2.5 py-1 text-[12px] leading-[18px] text-[var(--neutral-fg)]"
                                >
                                  {term}
                                </span>
                              ))
                            ) : (
                              <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                                暂无
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </section>

                <section className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                        检索三平台热门标签
                      </h2>
                      <p className="mt-1 text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
                        按所选搜索主题与平台检索 IG / YT / TT 热门标签，预计发起{" "}
                        {estimatedRuns} 项检索。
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

                  <p className="text-[13px] leading-[18px] font-medium tabular-nums text-[var(--text-secondary)]">
                    搜索主题（已选 {selectedThemeKeys.length} / 共 {themes.length}{" "}
                    条）
                  </p>

                  {themesQuery.isLoading ? (
                    <p className="text-[13px] leading-[18px] text-[var(--text-muted)]">
                      正在生成搜索主题
                    </p>
                  ) : null}

                  {themesQuery.isError ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]">
                      <span>
                        搜索主题读取失败，这不代表当前档案没有可用词。
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void themesQuery.refetch()}
                      >
                        重试读取
                      </Button>
                    </div>
                  ) : null}

                  {!themesQuery.isLoading &&
                  !themesQuery.isError &&
                  themes.length === 0 ? (
                    <p className="rounded-[6px] bg-[var(--warning-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--warning-fg)]">
                      当前档案尚未填写人群、痛点或使用场景的当地常用词，暂无法生成搜索主题。
                    </p>
                  ) : null}

                  {themes.length > 0 ? (
                    <ul className="grid max-h-[280px] gap-2 overflow-y-auto pr-1 md:grid-cols-2">
                      {themes.map((theme) => {
                        const checked = selectedThemeKeys.includes(
                          theme.theme_key,
                        );
                        return (
                          <li key={theme.theme_key}>
                            <label
                              className={
                                checked
                                  ? "flex cursor-pointer items-start gap-2 rounded-[6px] bg-[var(--sidebar-active-bg)] p-2.5"
                                  : "flex cursor-pointer items-start gap-2 rounded-[6px] bg-[var(--surface-secondary)] p-2.5 hover:bg-[var(--canvas)]"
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
                                <p className="truncate text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                                  {theme.keyword}
                                </p>
                                <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                                  {DIMENSION_LABELS[theme.dimension] ??
                                    theme.dimension}{" "}
                                  ·{" "}
                                  {WORD_TYPE_LABELS[theme.word_type] ??
                                    theme.word_type}
                                </p>
                              </div>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}

                  <div className="flex flex-col gap-3">
                    <div>
                      <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
                        检索平台（Facebook 暂不支持自动抓取，可手工维护）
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
                        label="每个主题保留条数"
                        type="number"
                        min={1}
                        max={200}
                        value={topN}
                        onChange={(event) => setTopN(Number(event.target.value))}
                        hint="每个主题在每个平台最多保留的高相关标签数"
                      />
                      <div className="flex flex-col justify-end gap-1.5">
                        <CheckboxChip
                          label="开启每日自动更新"
                          checked={autoUpdateEnabled}
                          onChange={setAutoUpdateEnabled}
                        />
                        <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                          开启后可在「定时更新」中持续跟踪。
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
                          ? "正在发起三平台检索"
                          : "发起三平台检索"}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={handleJumpToRadar}
                      >
                        前往词库查看
                      </Button>
                    </div>
                  </div>

                  {exploreError ? (
                    <p
                      role="alert"
                      className="rounded-[6px] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
                    >
                      {exploreError}
                    </p>
                  ) : null}

                  {exploreResult ? (
                    <div className="flex flex-col gap-2 rounded-[6px] bg-[var(--surface-secondary)] p-3 text-[12px] leading-[18px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-medium tabular-nums text-[var(--text-primary)]">
                          检索结果：完成 {exploreResult.runs.length} 项 · 新增{" "}
                          {exploreResult.items_created} 条 · 更新{" "}
                          {exploreResult.items_updated} 条 · 合并{" "}
                          {exploreResult.items_merged} 条 · 归档{" "}
                          {exploreResult.retention_archived} 条
                        </p>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={handleJumpToRadar}
                        >
                          在词库查看
                        </Button>
                      </div>
                      {exploreResult.runs.length > 0 ? (
                        <ul className="flex max-h-[220px] flex-col gap-1.5 overflow-y-auto">
                          {exploreResult.runs.map((run) => (
                            <li
                              key={`${run.task_run_id}-${run.platform}-${run.keyword}`}
                              className="flex flex-wrap items-center gap-2 py-1"
                            >
                              <StatusBadge
                                variant={
                                  run.status === "success" ? "success" : "danger"
                                }
                              >
                                {run.status === "success"
                                  ? "已采集"
                                  : "采集失败"}
                              </StatusBadge>
                              <span className="font-medium text-[var(--text-primary)]">
                                {platformDisplay(run.platform)}
                              </span>
                              <span className="font-mono text-[var(--text-secondary)]">
                                {formatHashtag(run.keyword)}
                              </span>
                              <span className="tabular-nums text-[var(--text-muted)]">
                                获取 {run.records_count} 条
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
                    </div>
                  ) : null}
                </section>

                <section
                  aria-label="Exa 母语社区拓词"
                  className="flex flex-col gap-3"
                >
                  {exaError ? (
                    <D10StateBoundary
                      state={
                        exaError instanceof ApiError && exaError.status === 503
                          ? "unconfigured"
                          : mapApiErrorToD10State(exaError)
                      }
                      title="母语社区拓词未完成"
                      description="若今日拓词次数已达上限，请等待次日自动恢复，或先在「数据连接与额度」查看配额。"
                      details={getErrorMessage(exaError)}
                      onRetry={() => exaPreviewMutation.mutate()}
                    />
                  ) : null}

                  <div className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                            Exa 母语社区拓词
                          </h2>
                          <StatusBadge
                            variant={exaEnabled ? "success" : "neutral"}
                          >
                            {exaEnabled ? "可用" : "暂未开启"}
                          </StatusBadge>
                        </div>
                        <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                          根据当前档案的当地常用词，检索当地育儿社区与评测内容，提取常用标签和词组，并附上参考来源。
                        </p>
                      </div>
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
                          ? "正在拓词"
                          : "Exa 母语社区拓词"}
                      </Button>
                    </div>

                    {!exaEnabled ? (
                      <p className="rounded-[6px] bg-[var(--surface-secondary)] px-3 py-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
                        {exaDisabledHint}
                      </p>
                    ) : null}

                    {exaResult ? (
                      <div className="flex flex-col gap-3">
                        <div className="flex flex-wrap items-center gap-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
                          <StatusBadge variant="info">
                            {countryDisplay(
                              localeToCountry(exaResult.locale),
                            )}
                          </StatusBadge>
                          <StatusBadge variant="numeric">
                            返回 {exaResult.results_count} 条内容
                          </StatusBadge>
                          <span className="tabular-nums">
                            本次费用 {formatUsdAmount(exaResult.cost_usd)}
                          </span>
                          <span className="truncate">
                            检索词：
                            {sanitizeDisplayText(exaResult.query)}
                          </span>
                        </div>

                        {exaCandidates.length === 0 ? (
                          <p className="rounded-[6px] bg-[var(--warning-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--warning-fg)]">
                            本次未提取到合适的母语候选词，可稍后重试或调整档案常用词。
                          </p>
                        ) : (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-[12px] leading-[18px] tabular-nums text-[var(--text-secondary)]">
                                候选词（已选 {selectedExaKeywords.length} / 共{" "}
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

                            <div className="flex max-h-[300px] flex-col gap-1.5 overflow-y-auto">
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
                                    className="flex items-start gap-2 rounded-[6px] bg-[var(--surface-secondary)] px-2.5 py-1.5"
                                  >
                                    <input
                                      id={checkboxId}
                                      type="checkbox"
                                      className="mt-0.5 h-3.5 w-3.5 accent-[var(--brand-primary)]"
                                      checked={checked}
                                      onChange={() =>
                                        setSelectedExaKeywords((current) =>
                                          toggleValue(
                                            current,
                                            candidate.keyword,
                                          ),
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
                                        <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                                          {candidate.kind === "hashtag"
                                            ? "Hashtag"
                                            : "母语短语"}{" "}
                                          ·{" "}
                                          <span className="tabular-nums">
                                            出现 {candidate.occurrences} 次
                                          </span>{" "}
                                          ·{" "}
                                          {WORD_TYPE_LABELS[candidate.wordType] ??
                                            candidate.wordType}
                                        </span>
                                      </label>
                                      {topEvidence ? (
                                        <div className="mt-1 text-[11px] leading-[16px] text-[var(--text-muted)]">
                                          <span>
                                            来源 {topEvidence.domain}
                                            {" · "}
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
                                              <span>
                                                {topEvidence.title}
                                              </span>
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
                                  参考来源（最多 3 条）
                                </p>
                                <ul className="flex flex-col gap-1">
                                  {exaSources.map((source, index) => (
                                    <li
                                      key={`${source.domain}-${index}`}
                                      className="rounded-[6px] bg-[var(--surface-secondary)] px-2.5 py-1.5 text-[11px] leading-[16px]"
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
                                  : `一键送入词库采集（已选 ${selectedExaKeywords.length} 词 × ${explorePlatforms.length} 平台）`}
                              </Button>
                              <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                                沿用上方所选平台与每个主题保留条数，写入词库候选池。
                              </span>
                            </div>
                          </>
                        )}
                      </div>
                    ) : null}

                    {exaSubmission ? (
                      <p className="rounded-[6px] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]">
                        已送入 {exaSubmittedKeywords.length} 条候选词：完成{" "}
                        {exaSubmission.runs.length} 项 · 新增{" "}
                        {exaSubmission.items_created} 条 · 更新{" "}
                        {exaSubmission.items_updated} 条 · 合并{" "}
                        {exaSubmission.items_merged} 条
                      </p>
                    ) : null}
                  </div>
                </section>
              </>
            )}
          </section>
        </div>
      ) : null}

      <OverlayPanel
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title="新建欧洲市场产品档案"
        description="填写目标国家、产品信息与五类当地常用词，保存后可用于检索热门标签与社区拓词。"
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
                className={createMutation.isPending ? "animate-spin" : undefined}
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
              placeholder="如：德国电动吸奶器核心词档案"
              onChange={(event) => setCreateName(event.target.value)}
            />
            <InputField
              label="产品名称（当地语言）"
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
              hint={`将自动匹配当地语言：${COUNTRY_LANGUAGE_LABELS[createCountry] ?? "当地语言"}`}
            />
            <SelectField
              label="所属品线（P0/P1）"
              value={createProductLine}
              onChange={(value) => {
                setCreateProductLine(value);
                const nextLine = PRODUCT_LINE_OPTIONS.find(
                  (line) => line.value === value,
                );
                if (
                  nextLine &&
                  !(nextLine.subCategories as readonly string[]).includes(
                    createSubCategory,
                  )
                ) {
                  setCreateSubCategory(nextLine.subCategories[0] ?? "");
                }
              }}
              options={PRODUCT_LINE_OPTIONS.map((line) => ({
                value: line.value,
                label: line.value,
              }))}
              hint="选择品线后自动过滤对应细分品类"
            />
            <SelectField
              label="细分品类"
              value={createSubCategory}
              onChange={setCreateSubCategory}
              options={createSubCategoryOptions.map((category) => ({
                value: category,
                label: category,
              }))}
              placeholder="请选择细分品类"
              containerClassName="sm:col-span-2"
            />
          </section>

          <section className="grid gap-3 sm:grid-cols-2">
            <TextareaField
              label="人群（当地语言）"
              value={createAudience}
              placeholder={"每行或用逗号分隔，如：\nStillende Mütter\nBerufstätige Mamas"}
              hint="描述目标妈妈或家庭群体"
              onChange={(event) => setCreateAudience(event.target.value)}
            />
            <TextareaField
              label="用户痛点（当地语言）"
              value={createPainPoints}
              placeholder={"每行或用逗号分隔，如：\nRückenschmerzen beim Abpumpen\nZeitmangel nachts"}
              hint="描述日常使用中遇到的困扰与需求"
              onChange={(event) => setCreatePainPoints(event.target.value)}
            />
            <TextareaField
              label="使用场景（当地语言）"
              value={createScenarios}
              placeholder={"每行或用逗号分隔，如：\nBüro\nReise\nNachts"}
              hint="描述常见使用时间、地点或情境"
              onChange={(event) => setCreateScenarios(event.target.value)}
            />
            <TextareaField
              label="核心卖点（当地语言）"
              value={createSellingPoints}
              placeholder={"每行或用逗号分隔，如：\nLeise\nTragbar\nDoppelpumpe"}
              hint="描述最希望用户记住的产品优势"
              onChange={(event) => setCreateSellingPoints(event.target.value)}
            />
            <TextareaField
              label="产品品类与属性词（当地语言）"
              value={createAttributes}
              placeholder={"每行或用逗号分隔，如：\nKabellos\nPPSU\nSilikon"}
              hint="可填写细分品类、材质、形态等当地说法"
              containerClassName="sm:col-span-2"
              onChange={(event) => setCreateAttributes(event.target.value)}
            />
          </section>

          <p className="text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
            当前已填写当地常用词共 {totalCreateTerms} 条（产品档案将记录到{" "}
            {countryDisplay(createCountry)}）。
          </p>

          {createError ? (
            <p
              role="alert"
              className="rounded-[6px] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
            >
              {createError}
            </p>
          ) : null}
        </div>
      </OverlayPanel>
    </>
  );
}
