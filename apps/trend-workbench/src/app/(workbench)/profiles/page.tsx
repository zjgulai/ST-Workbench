"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import {
  Compass,
  Database,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Search,
  Tag,
} from "lucide-react";
import {
  createTopicRadarProfile,
  expandTopicRadarProfileWithExa,
  fetchTopicRadarItems,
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
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import {
  COUNTRY_LOCALE_MAP,
  countryDisplay,
  localeToCountry,
  metaCountryOptions,
  metaOptionList,
  parseTermList,
} from "@/lib/topic-radar";
import {
  sanitizeExaCandidates,
  sanitizeExaEvidence,
} from "@/lib/topic-radar-phase2";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import { HeroKpiCard } from "@/components/powertools";
import { PageHeader } from "@/components/ui/page-header";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { SelectField, TextareaField } from "@/components/ui/form-controls";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { Icon } from "@/components/ui/icon";
import { ProfileExaPanel } from "@/components/profiles/profile-exa-panel";
import { ProfileExplorePanel } from "@/components/profiles/profile-explore-panel";
import { ProfileRelatedTagsTable } from "@/components/profiles/profile-related-tags-table";
import {
  countFilledDimensions,
  getDimensionBlockLevels,
  getProductLineDotVar,
  mergeUniqueTerms,
  profileCountry,
  profileTermCount,
  resolveRelatedItemsForProfile,
} from "@/components/profiles/profile-helpers";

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

const CATEGORY_LINE_FALLBACK = [
  "mother_baby",
  "beauty",
  "fashion",
  "home",
  "electronics",
  "health",
  "food",
] as const;

const COUNTRY_LANGUAGE_LABELS: Readonly<Record<string, string>> = {
  UK: "英语",
  FR: "法语",
  DE: "德语",
  IT: "意大利语",
  ES: "西班牙语",
  PL: "波兰语",
  Global: "英语",
};

const COUNTRY_DOT_CODE_LABELS: Readonly<Record<string, string>> = {
  UK: "英国 · UK",
  FR: "法国 · FR",
  DE: "德国 · DE",
  IT: "意大利 · IT",
  ES: "西班牙 · ES",
  PL: "波兰 · PL",
  Global: "全球 · Global",
};

function formatCountryWithDotCode(code: string | null | undefined): string {
  const trimmed = (code ?? "").trim();
  if (!trimmed) return COUNTRY_DOT_CODE_LABELS.Global;
  const upper = trimmed.toUpperCase();
  if (upper === "GLOBAL") return COUNTRY_DOT_CODE_LABELS.Global;
  const mapped = COUNTRY_DOT_CODE_LABELS[upper];
  if (mapped) return mapped;
  const display = countryDisplay(trimmed);
  const match = display.match(/^([^(（]+?)\s*[(（]([^)）]+)[)）]$/);
  return match ? `${match[1].trim()} · ${match[2].trim()}` : display;
}

const BLOCK_COLOR_VARS: Readonly<Record<0 | 1 | 2 | 3 | 4, string>> = {
  0: "var(--heat-0)",
  1: "var(--heat-1)",
  2: "var(--heat-2)",
  3: "var(--heat-3)",
  4: "var(--heat-4)",
};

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
  const [createProductLine, setCreateProductLine] = useState<string>(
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
  const [exaSubmittedKeywords, setExaSubmittedKeywords] = useState<string[]>(
    [],
  );
  const [feedback, setFeedback] = useState<string | null>(null);

  const metaQuery = useQuery({
    queryKey: ["topic-radar", "meta"],
    queryFn: fetchTopicRadarMeta,
  });

  const profilesQuery = useQuery({
    queryKey: ["topic-radar", "profiles"],
    queryFn: fetchTopicRadarProfiles,
  });

  const relatedPoolQuery = useQuery({
    queryKey: ["topic-radar", "profiles-related-items"],
    queryFn: () => fetchTopicRadarItems({ limit: 500, sort: "updated_desc" }),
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
        if (!line || line.value !== productLineFilter) return false;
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
      { label: "人群", terms: mergeUniqueTerms(activeProfile.audience) },
      {
        label: "产品品类",
        terms: mergeUniqueTerms(
          activeProfile.sub_category,
          activeProfile.product_attributes,
        ),
      },
      { label: "用户痛点", terms: mergeUniqueTerms(activeProfile.pain_points) },
      { label: "使用场景", terms: mergeUniqueTerms(activeProfile.scenarios) },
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
    setSelectedThemeKeys(
      themesQuery.data.themes.map((theme) => theme.theme_key).slice(0, 8),
    );
  }, [themesQuery.data]);

  useEffect(() => {
    setExaResult(null);
    setSelectedExaKeywords([]);
    setExaError(null);
    setExaSubmission(null);
    setExaSubmittedKeywords([]);
  }, [selectedProfileId]);

  const activeProfileLine = activeProfile
    ? resolveProfileProductLine(activeProfile)
    : null;
  const activeProfileSubCategory = activeProfile
    ? resolveProfileSubCategory(activeProfile)
    : "";

  const relatedPool = useMemo(
    () => relatedPoolQuery.data?.items ?? [],
    [relatedPoolQuery.data],
  );

  const relatedTags = useMemo(
    () =>
      resolveRelatedItemsForProfile(
        relatedPool,
        activeProfile,
        activeProfileSubCategory,
      ),
    [relatedPool, activeProfile, activeProfileSubCategory],
  );

  const totalLinkedTagsCount = useMemo(
    () => relatedPool.filter((item) => Boolean(item.profile_id)).length,
    [relatedPool],
  );

  const kpiSummary = useMemo(() => {
    let p0Count = 0;
    let p1Count = 0;
    let totalTerms = 0;
    let fullFiveCount = 0;
    for (const profile of profiles) {
      const line = resolveProfileProductLine(profile);
      if (line?.priority === "P0") p0Count += 1;
      else if (line?.priority === "P1") p1Count += 1;
      totalTerms += profileTermCount(profile);
      if (countFilledDimensions(profile) === 5) fullFiveCount += 1;
    }
    return {
      p0Count,
      p1Count,
      totalTerms,
      fullFiveCount,
      incompleteCount: Math.max(0, profiles.length - fullFiveCount),
    };
  }, [profiles]);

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
        `已保存产品档案「${sanitizeDisplayText(created.name)}」（${countryDisplay(profileCountry(created))} · ${createdLine ? createdLine.value : "品线未归类"}${createdSubCategory ? ` · ${createdSubCategory}` : ""}）`,
      );
      resetCreateForm();
      void queryClient.invalidateQueries({ queryKey: ["topic-radar"] });
      void queryClient.invalidateQueries({ queryKey: ["overview-probes"] });
    },
    onError: (error) => setCreateError(getErrorMessage(error)),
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
      setSelectedExaKeywords(
        hashtags.length > 0
          ? hashtags
          : sanitized.slice(0, 5).map((item) => item.keyword),
      );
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
    void relatedPoolQuery.refetch();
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

  const primaryRootGroups = rootGroups.slice(0, 4);
  const sellingPointsGroup = rootGroups[4] ?? null;

  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      <PageHeader
        title="品线词根档案"
        subtitle="按 5 大品线与 15 细分品类维护母语词根，支持检索三平台热门标签与 Exa 母语社区拓词"
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleRefreshAll}
              disabled={profilesQuery.isFetching}
              className="disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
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

      {feedback ? (
        <p
          role="status"
          className="rounded-[10px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
        >
          {feedback}
        </p>
      ) : null}

      <section
        aria-label="品线词根核心指标"
        className="grid grid-cols-1 gap-[var(--density-gap)] md:grid-cols-3"
      >
        <HeroKpiCard
          label="品线档案总数"
          value={profiles.length}
          unit="份"
          subtitle="覆盖 5 大品线与 15 细分品类"
          icon={Layers}
          infoText="当前工作区已建立的产品档案总数，按 P0 核心品线与 P1 扩展品线拆分统计。"
          breakdown={[
            {
              label: "P0 品线",
              value: kpiSummary.p0Count,
              dotColorVar: "var(--dot-brand)",
            },
            {
              label: "P1 品线",
              value: kpiSummary.p1Count,
              dotColorVar: "var(--dot-info)",
            },
            {
              label: "当前筛出",
              value: filteredProfiles.length,
              dotColorVar: "var(--dot-neutral)",
            },
          ]}
        />

        <HeroKpiCard
          label="母语词根覆盖"
          value={kpiSummary.totalTerms}
          unit="词"
          subtitle="人群、品类、痛点、场景与卖点累计词根"
          icon={Database}
          infoText="累计所有产品档案已填写的五维母语词根数量；完整填写 5 个维度的档案视为全覆盖。"
          breakdown={[
            {
              label: "五维齐备",
              value: kpiSummary.fullFiveCount,
              dotColorVar: "var(--dot-healthy)",
            },
            {
              label: "待补全",
              value: kpiSummary.incompleteCount,
              dotColorVar: "var(--dot-warning)",
            },
          ]}
        />

        <HeroKpiCard
          label="关联精选标签"
          value={relatedTags.items.length}
          unit="条"
          subtitle={
            activeProfile
              ? `当前档案可用检索主题 ${themes.length} 条`
              : "请选择左侧产品档案查看关联"
          }
          icon={Tag}
          infoText="显示与当前选中档案直接关联或同市场同品类匹配的标签数量；同步展示全工作区已挂档案的标签数。"
          breakdown={[
            {
              label: "当前主题",
              value: themes.length,
              dotColorVar: "var(--dot-brand)",
            },
            {
              label: "全区已挂档案",
              value: totalLinkedTagsCount,
              dotColorVar: "var(--dot-healthy)",
            },
          ]}
        />
      </section>

      <section
        aria-label="按品线筛选"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
            按品线筛选
          </span>
          <button
            type="button"
            aria-pressed={productLineFilter === ""}
            onClick={() => setProductLineFilter("")}
            className={
              productLineFilter === ""
                ? "inline-flex min-h-[32px] items-center gap-1.5 rounded-[9999px] bg-[var(--bg-icon-soft)] px-3 py-1 text-[12px] leading-[18px] font-medium text-[var(--brand-primary)]"
                : "inline-flex min-h-[32px] items-center gap-1.5 rounded-[9999px] bg-[var(--bg-subtle)] px-3 py-1 text-[12px] leading-[18px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-icon-soft)]"
            }
          >
            <span>全部品线</span>
            <span className="tabular-nums text-[var(--text-muted)]">
              {profiles.length}
            </span>
          </button>
          {productLineFilterCounts.map((line) => {
            const active = productLineFilter === line.value;
            return (
              <button
                key={line.value}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  setProductLineFilter(active ? "" : line.value)
                }
                className={
                  active
                    ? "inline-flex min-h-[32px] items-center gap-1.5 rounded-[9999px] bg-[var(--bg-icon-soft)] px-3 py-1 text-[12px] leading-[18px] font-medium text-[var(--brand-primary)]"
                    : "inline-flex min-h-[32px] items-center gap-1.5 rounded-[9999px] bg-[var(--bg-subtle)] px-3 py-1 text-[12px] leading-[18px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-icon-soft)]"
                }
              >
                <span
                  aria-hidden="true"
                  className="status-dot"
                  style={{ backgroundColor: getProductLineDotVar(line.value) }}
                />
                <span>{line.value}</span>
                <span className="tabular-nums text-[var(--text-muted)]">
                  {line.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex min-w-[250px] items-center rounded-[9999px] bg-[var(--bg-search-pill)] px-3 sm:w-[280px]">
            <Icon
              icon={Search}
              size={14}
              className="shrink-0 text-[var(--text-muted)]"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="搜索档案名称或母语词根..."
              aria-label="搜索产品档案"
              className="h-[34px] w-full bg-transparent px-2 text-[13px] leading-[20px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
          </div>
          <select
            aria-label="按国家筛选档案"
            value={countryFilter}
            onChange={(event) => setCountryFilter(event.target.value)}
            className="h-[34px] rounded-[9999px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-[12px] leading-[18px] text-[var(--text-primary)]"
          >
            <option value="">全部国家</option>
            {countryOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <select
            aria-label="按业务类目筛选"
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value)}
            className="h-[34px] rounded-[9999px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-[12px] leading-[18px] text-[var(--text-primary)]"
          >
            <option value="">全部类目</option>
            {categoryLineOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </section>

      {profilesQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在读取产品档案"
          description="正在汇总 5 大品线的母语词根档案与检索配置，请稍候。"
        />
      ) : null}

      {profilesQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(profilesQuery.error)}
          title="产品档案读取失败"
          description="无法读取品线词根档案；这不代表没有数据，请稍后重试。"
          details={getErrorMessage(profilesQuery.error)}
          onRetry={() => void profilesQuery.refetch()}
        />
      ) : null}

      {!profilesQuery.isLoading && !profilesQuery.isError ? (
        <div className="grid grid-cols-1 items-start gap-[var(--density-gap)] lg:grid-cols-[minmax(0,34%)_minmax(0,1fr)]">
          <aside
            aria-label="产品档案列表"
            className="flex min-w-0 flex-col gap-1.5 rounded-[16px] bg-[var(--bg-subtle)] p-2.5"
          >
            {filteredProfiles.length === 0 ? (
              <div className="rounded-[12px] bg-[var(--bg-canvas)] px-4 py-8 text-center">
                <p className="text-[13px] leading-[20px] text-[var(--text-muted)]">
                  当前筛选下暂无匹配的产品档案
                </p>
                <div className="mt-3 flex justify-center gap-2">
                  {productLineFilter ||
                  countryFilter ||
                  categoryFilter ||
                  searchInput ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setProductLineFilter("");
                        setCountryFilter("");
                        setCategoryFilter("");
                        setSearchInput("");
                      }}
                    >
                      清空筛选
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={handleOpenCreate}
                  >
                    新建产品档案
                  </Button>
                </div>
              </div>
            ) : (
              filteredProfiles.map((profile) => {
                const isSelected = profile.id === selectedProfileId;
                const line = resolveProfileProductLine(profile);
                const sub = resolveProfileSubCategory(profile);
                const country = profileCountry(profile);
                const termsCount = profileTermCount(profile);
                const blockLevels = getDimensionBlockLevels(profile);

                return (
                  <button
                    key={profile.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedProfileId(profile.id)}
                    className={
                      isSelected
                        ? "flex w-full min-w-0 flex-col gap-2 rounded-[12px] bg-[var(--bg-canvas)] p-3 text-left shadow-[var(--shadow-pill-active)] transition-colors duration-[120ms]"
                        : "flex w-full min-w-0 flex-col gap-2 rounded-[12px] bg-transparent p-3 text-left transition-colors duration-[120ms] hover:bg-[var(--bg-card)]"
                    }
                  >
                    <div className="flex min-w-0 items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="status-dot"
                          style={{
                            backgroundColor: getProductLineDotVar(line?.value),
                          }}
                        />
                        <span className="truncate text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                          {sanitizeDisplayText(profile.name)}
                        </span>
                      </div>
                      <span className="shrink-0 tabular-nums text-[11px] leading-[16px] font-medium text-[var(--text-muted)]">
                        {termsCount} 词
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] leading-[16px] text-[var(--text-muted)]">
                      <span className="truncate">
                        {formatCountryWithDotCode(country)} ·{" "}
                        {line ? line.base : "未归类"}
                        {sub ? ` / ${sub}` : ""}
                      </span>
                      <span
                        aria-hidden="true"
                        className="inline-flex shrink-0 items-center gap-[2px]"
                      >
                        {blockLevels.map((level, idx) => (
                          <span
                            key={idx}
                            className="inline-block h-[8px] w-[7px] rounded-[2px]"
                            style={{ backgroundColor: BLOCK_COLOR_VARS[level] }}
                          />
                        ))}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </aside>

          <section
            aria-label="产品档案详情"
            className="powertools-card flex min-w-0 flex-col gap-5 p-[var(--density-card-pad)]"
          >
            {!activeProfile ? (
              <div className="py-12 text-center text-[13px] text-[var(--text-muted)]">
                请从左侧选择一份产品档案，或新建档案开始维护母语词根。
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="status-dot"
                        style={{
                          backgroundColor: getProductLineDotVar(
                            activeProfileLine?.value,
                          ),
                        }}
                      />
                      <h2 className="truncate text-[18px] leading-[26px] font-semibold text-[var(--text-primary)]">
                        {sanitizeDisplayText(activeProfile.name)}
                      </h2>
                    </div>
                    <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                      {formatCountryWithDotCode(profileCountry(activeProfile))}{" "}
                      ·{" "}
                      {activeProfileLine ? activeProfileLine.value : "品线未归类"}
                      {activeProfileSubCategory
                        ? ` · ${activeProfileSubCategory}`
                        : ""}{" "}
                      · 产品词：
                      <span className="font-mono text-[var(--text-secondary)]">
                        {sanitizeDisplayText(activeProfile.product_name)}
                      </span>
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
                    className="disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
                  >
                    <Icon
                      icon={exaPreviewMutation.isPending ? RefreshCw : Compass}
                      size={14}
                      className={
                        exaPreviewMutation.isPending
                          ? "animate-spin"
                          : undefined
                      }
                    />
                    {exaPreviewMutation.isPending
                      ? "正在拓词"
                      : "快速母语拓词"}
                  </Button>
                </div>

                <div className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      五维母语词根
                    </h2>
                    <span className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                      共 {profileTermCount(activeProfile)} 条词根 · 覆盖{" "}
                      {countFilledDimensions(activeProfile)} / 5 个维度
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {primaryRootGroups.map((group) => (
                      <div
                        key={group.label}
                        className="flex min-w-0 flex-col gap-2 rounded-[10px] bg-[var(--bg-subtle)] p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] leading-[18px] font-semibold text-[var(--text-primary)]">
                            {group.label}
                          </span>
                          <span className="tabular-nums text-[11px] leading-[16px] text-[var(--text-muted)]">
                            {group.terms.length}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {group.terms.length > 0 ? (
                            group.terms.map((term) => (
                              <span
                                key={term}
                                className="inline-flex max-w-full items-center break-words rounded-[9999px] bg-[var(--bg-canvas)] px-2.5 py-0.5 text-[12px] leading-[18px] text-[var(--text-secondary)]"
                              >
                                {sanitizeDisplayText(term)}
                              </span>
                            ))
                          ) : (
                            <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                              待补充
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {sellingPointsGroup ? (
                    <div className="flex min-w-0 flex-col gap-2 rounded-[10px] bg-[var(--bg-subtle)] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-baseline gap-2">
                          <span className="text-[12px] leading-[18px] font-semibold text-[var(--text-primary)]">
                            功能卖点词根
                          </span>
                          <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                            核心卖点与差异化优势
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="tabular-nums text-[11px] leading-[16px] text-[var(--text-muted)]">
                            {sellingPointsGroup.terms.length}
                          </span>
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
                            className="min-h-[28px] px-2.5 py-0.5 text-[12px] disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
                          >
                            <Icon
                              icon={
                                exaPreviewMutation.isPending
                                  ? RefreshCw
                                  : Compass
                              }
                              size={13}
                              className={
                                exaPreviewMutation.isPending
                                  ? "animate-spin"
                                  : undefined
                              }
                            />
                            {exaPreviewMutation.isPending
                              ? "正在拓词"
                              : "Exa 社区拓词"}
                          </Button>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {sellingPointsGroup.terms.length > 0 ? (
                          sellingPointsGroup.terms.map((term) => (
                            <span
                              key={term}
                              className="inline-flex max-w-full items-center break-words rounded-[9999px] bg-[var(--bg-canvas)] px-2.5 py-0.5 text-[12px] leading-[18px] text-[var(--text-secondary)]"
                            >
                              {sanitizeDisplayText(term)}
                            </span>
                          ))
                        ) : (
                          <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                            待补充
                          </span>
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>

                <ProfileExaPanel
                  exaEnabled={exaEnabled}
                  exaDisabledHint={exaDisabledHint}
                  selectedProfileId={selectedProfileId}
                  exaResult={exaResult}
                  exaCandidates={exaCandidates}
                  exaSources={exaSources}
                  selectedExaKeywords={selectedExaKeywords}
                  onChangeSelectedKeywords={setSelectedExaKeywords}
                  exaError={exaError}
                  exaSubmission={exaSubmission}
                  exaSubmittedKeywords={exaSubmittedKeywords}
                  explorePlatformsCount={explorePlatforms.length}
                  isPreviewPending={exaPreviewMutation.isPending}
                  isCollectPending={exaCollectMutation.isPending}
                  onRunPreview={() => exaPreviewMutation.mutate()}
                  onCollectSelected={() => exaCollectMutation.mutate()}
                />

                <ProfileExplorePanel
                  themes={themes}
                  isThemesLoading={themesQuery.isLoading}
                  isThemesError={themesQuery.isError}
                  onRetryThemes={() => void themesQuery.refetch()}
                  selectedThemeKeys={selectedThemeKeys}
                  onChangeSelectedThemeKeys={setSelectedThemeKeys}
                  explorePlatforms={explorePlatforms}
                  onChangeExplorePlatforms={setExplorePlatforms}
                  topN={topN}
                  onChangeTopN={setTopN}
                  autoUpdateEnabled={autoUpdateEnabled}
                  onChangeAutoUpdateEnabled={setAutoUpdateEnabled}
                  estimatedRuns={estimatedRuns}
                  isExplorePending={exploreMutation.isPending}
                  exploreError={exploreError}
                  exploreResult={exploreResult}
                  onSubmitExplore={handleExploreSubmit}
                  onJumpToRadar={handleJumpToRadar}
                />

                <ProfileRelatedTagsTable
                  items={relatedTags.items}
                  matchMode={relatedTags.matchMode}
                  isLoading={relatedPoolQuery.isLoading}
                  countryCode={profileCountry(activeProfile)}
                />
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
              className="disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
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
              onChange={setCreateCountry}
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
              className="rounded-[10px] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
            >
              {createError}
            </p>
          ) : null}
        </div>
      </OverlayPanel>
    </div>
  );
}
