"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ClipboardList,
  Download,
  Plus,
  RefreshCw,
  Save,
  Send,
  Undo2,
} from "lucide-react";
import {
  approveBrief,
  createBrief,
  downloadBriefExport,
  fetchBrief,
  fetchBriefs,
  fetchViralsSummary,
  fetchVocRecords,
  updateBrief,
  type BriefApproveResponse,
  type BriefDetailResponse,
  type BriefExportFormat,
  type BriefItem,
  type BriefPayload,
  type BriefStatus,
} from "@/lib/api/trend-workbench";
import {
  fetchTopicRadarItems,
  fetchTopicRadarProfiles,
  type TopicRadarItem,
  type TopicRadarProfile,
} from "@/lib/api/topic-radar";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import {
  APPLICABLE_CATEGORY_OPTIONS,
  COUNTRY_LOCALE_MAP,
  MARKETING_CHANNELS,
  formatHashtag,
  normalizeNfc,
  rankPriority,
  resolveCountry,
  resolveUsagePriority,
} from "@/lib/topic-radar";
import {
  assessBriefEvidenceCompleteness,
  buildBriefMetricTiles,
  formatCount,
  getViralClusterId,
  normalizeCountryCode,
  parseBriefQueryPrefill,
  type BriefQueryPrefill,
} from "@/lib/trend-workbench";
import { PageHeader } from "@/components/ui/page-header";
import {
  BoundaryStrip,
  type BoundaryStripItem,
} from "@/components/ui/boundary-strip";
import { InlineMetricSummary } from "@/components/ui/inline-metric-summary";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import {
  CheckboxChip,
  SelectField,
  TextareaField,
  type SelectOption,
} from "@/components/ui/form-controls";
import {
  StatusBadge,
  type StatusBadgeVariant,
} from "@/components/ui/status-badge";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

const MAX_VISIBLE_TOPIC_ITEMS = 150;
const NEW_BRIEF_ID = "new";

type ToneVariant = Exclude<StatusBadgeVariant, "numeric">;

const DEFAULT_COMPLIANCE_REDLINES = [
  "禁止引用 G7 阻断的定量情绪占比",
  "非医疗产品不得宣称疗效",
  "必须隔离展示当地商业披露标签",
] as const;

const DEFAULT_COMPLIANCE_TEXT = DEFAULT_COMPLIANCE_REDLINES.join("\n");

const COUNTRY_OPTIONS: readonly SelectOption[] = [
  { value: "UK", label: "英国 (UK)" },
  { value: "FR", label: "法国 (FR)" },
  { value: "DE", label: "德国 (DE)" },
  { value: "IT", label: "意大利 (IT)" },
  { value: "ES", label: "西班牙 (ES)" },
  { value: "PL", label: "波兰 (PL)" },
  { value: "Global", label: "全球 (Global)" },
  { value: "NL", label: "荷兰 (NL)" },
];

const LOCALE_OPTIONS: readonly SelectOption[] = [
  { value: "en-GB", label: "en-GB · 英语（英国）" },
  { value: "fr-FR", label: "fr-FR · 法语（法国）" },
  { value: "de-DE", label: "de-DE · 德语（德国）" },
  { value: "it-IT", label: "it-IT · 意大利语" },
  { value: "es-ES", label: "es-ES · 西班牙语" },
  { value: "pl-PL", label: "pl-PL · 波兰语" },
  { value: "Global", label: "Global · 全球通用" },
  { value: "nl-NL", label: "nl-NL · 荷兰语" },
];

const STATUS_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "全部" },
  { value: "draft", label: "草稿 (draft)" },
  { value: "pending_approval", label: "待拍板 (pending_approval)" },
  { value: "approved", label: "已批准 (approved)" },
  { value: "rejected", label: "已退回 (rejected)" },
  { value: "converted_to_draft", label: "已转草稿 (converted_to_draft)" },
];

type BriefFormState = Readonly<{
  title: string;
  profile_id: string;
  primary_item_id: string;
  hashtag_ids: string[];
  country_code: string;
  locale: string;
  applicable_categories: string[];
  marketing_channels: string[];
  voc_record_ids: string[];
  viral_cluster_id: string;
  trend_signal_summary: string;
  hook_three_seconds: string;
  identity_division: string;
  compliance_redlines_text: string;
  recommended_format: string;
  evidence_grade: string;
  counterevidence_note: string;
  status: BriefStatus;
}>;

type ResolvedCompleteness = Readonly<{
  hasHashtag: boolean;
  hasProfile: boolean;
  hasVoc: boolean;
  hasViral: boolean;
  readyCount: number;
  totalCount: number;
  missingLabels: string[];
}>;

function briefStatusMeta(status: string | null | undefined): {
  label: string;
  variant: ToneVariant;
} {
  switch (status) {
    case "draft":
      return { label: "草稿", variant: "neutral" };
    case "pending_approval":
      return { label: "待拍板", variant: "warning" };
    case "approved":
      return { label: "已批准", variant: "info" };
    case "rejected":
      return { label: "已退回", variant: "danger" };
    case "converted_to_draft":
      return { label: "已转草稿", variant: "success" };
    default:
      return {
        label: status && status.trim().length > 0 ? status : "未测",
        variant: "neutral",
      };
  }
}

function sourceStateMeta(state: string | undefined): {
  label: string;
  tone: ToneVariant;
} {
  switch (state) {
    case "live":
      return { label: "实网可用", tone: "success" };
    case "limited":
      return { label: "受限样本", tone: "warning" };
    case "pending_quota":
      return { label: "配额待补", tone: "warning" };
    case "broken":
      return { label: "上游故障", tone: "danger" };
    case "not_built":
      return { label: "尚未建设", tone: "neutral" };
    default:
      return {
        label: state && state.trim().length > 0 ? state : "未接入",
        tone: "neutral",
      };
  }
}

function dataModeLabel(mode: string | undefined): string {
  switch (mode) {
    case "live":
      return "实网采集";
    case "snapshot_archive":
      return "本地快照";
    case "offline_fixture":
      return "离线夹具";
    default:
      return mode && mode.trim().length > 0 ? mode : "未接入";
  }
}

function createEmptyFormState(): BriefFormState {
  return {
    title: "",
    profile_id: "",
    primary_item_id: "",
    hashtag_ids: [],
    country_code: "Global",
    locale: "Global",
    applicable_categories: [],
    marketing_channels: [],
    voc_record_ids: [],
    viral_cluster_id: "",
    trend_signal_summary: "",
    hook_three_seconds: "",
    identity_division: "",
    compliance_redlines_text: DEFAULT_COMPLIANCE_TEXT,
    recommended_format: "",
    evidence_grade: "",
    counterevidence_note: "",
    status: "draft",
  };
}

function briefToFormState(brief: BriefItem): BriefFormState {
  const country = normalizeCountryCode(brief.country_code);
  const locale =
    (brief.locale ?? "").trim() ||
    COUNTRY_LOCALE_MAP[country] ||
    "Global";
  return {
    title: brief.title ?? "",
    profile_id: brief.profile_id ?? "",
    primary_item_id: brief.primary_item_id ?? "",
    hashtag_ids: [...(brief.hashtag_ids ?? [])],
    country_code: country,
    locale,
    applicable_categories: [...(brief.applicable_categories ?? [])],
    marketing_channels: [...(brief.marketing_channels ?? [])],
    voc_record_ids: [...(brief.voc_record_ids ?? [])],
    viral_cluster_id: brief.viral_cluster_id ?? "",
    trend_signal_summary: brief.trend_signal_summary ?? "",
    hook_three_seconds: brief.hook_three_seconds ?? "",
    identity_division: brief.identity_division ?? "",
    compliance_redlines_text: (brief.compliance_redlines ?? []).join("\n"),
    recommended_format: brief.recommended_format ?? "",
    evidence_grade: brief.evidence_grade ?? "",
    counterevidence_note: brief.counterevidence_note ?? "",
    status: brief.status ?? "draft",
  };
}

function briefSyncKey(
  brief: Pick<BriefItem, "id" | "updated_at" | "status">,
): string {
  return `${brief.id}:${brief.updated_at ?? ""}:${brief.status ?? ""}`;
}

function parseComplianceRedlines(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[\n,，;；]+/)) {
    const cleaned = normalizeNfc(part);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

function buildBriefPayload(
  form: BriefFormState,
  status: BriefStatus,
): BriefPayload {
  return {
    title: normalizeNfc(form.title),
    profile_id: form.profile_id.trim() || null,
    primary_item_id: form.primary_item_id.trim() || null,
    hashtag_ids: form.hashtag_ids.map(normalizeNfc).filter(Boolean),
    country_code: form.country_code || "Global",
    locale:
      form.locale ||
      COUNTRY_LOCALE_MAP[form.country_code] ||
      "Global",
    applicable_categories: form.applicable_categories
      .map(normalizeNfc)
      .filter(Boolean),
    marketing_channels: form.marketing_channels
      .map(normalizeNfc)
      .filter(Boolean),
    voc_record_ids: Array.from(
      new Set(
        form.voc_record_ids.map(normalizeNfc).filter(Boolean),
      ),
    ),
    viral_cluster_id: form.viral_cluster_id.trim() || null,
    trend_signal_summary: form.trend_signal_summary.trim() || null,
    hook_three_seconds: form.hook_three_seconds.trim() || null,
    identity_division: form.identity_division.trim() || null,
    compliance_redlines: parseComplianceRedlines(
      form.compliance_redlines_text,
    ),
    recommended_format: form.recommended_format.trim() || null,
    evidence_grade: form.evidence_grade.trim() || null,
    counterevidence_note: form.counterevidence_note.trim() || null,
    status,
  };
}

function findMatchingProfile(
  item: TopicRadarItem | undefined,
  profiles: readonly TopicRadarProfile[],
): TopicRadarProfile | undefined {
  if (profiles.length === 0) return undefined;
  const country = item ? resolveCountry(item) : "Global";
  const sameCountry = profiles.filter(
    (profile) =>
      normalizeCountryCode(
        profile.country_code ?? profile.target_locale,
      ) === country,
  );
  const pool = sameCountry.length > 0 ? sameCountry : profiles;
  if (!item) return pool[0];
  const categories = item.applicable_categories ?? [];
  const meaning = (item.meaning_zh ?? "").trim();
  const matched = pool.find((profile) => {
    const subCategory = (profile.sub_category ?? "").trim();
    if (!subCategory) return false;
    return (
      categories.includes(subCategory) ||
      (meaning.length > 0 &&
        (meaning.includes(subCategory) || subCategory.includes(meaning)))
    );
  });
  if (matched) return matched;
  const categoryLineMatch = pool.find(
    (profile) => profile.category_line === item.category_line,
  );
  return categoryLineMatch ?? pool[0];
}

function buildPrefillFormState(
  prefill: BriefQueryPrefill,
  item: TopicRadarItem | undefined,
  profiles: readonly TopicRadarProfile[],
): BriefFormState {
  const base = createEmptyFormState();
  const viralClusterId = prefill.viralCluster
    ? prefill.viralCluster.toUpperCase()
    : "";
  if (!item) {
    return {
      ...base,
      primary_item_id: prefill.itemId ?? "",
      hashtag_ids: prefill.itemId ? [prefill.itemId] : [],
      voc_record_ids: prefill.vocId ? [prefill.vocId] : [],
      viral_cluster_id: viralClusterId,
      status: "draft",
    };
  }
  const matchedProfile = findMatchingProfile(item, profiles);
  const country = normalizeCountryCode(resolveCountry(item));
  const locale =
    item.locale ||
    matchedProfile?.target_locale ||
    COUNTRY_LOCALE_MAP[country] ||
    "Global";
  const categories =
    item.applicable_categories && item.applicable_categories.length > 0
      ? [...item.applicable_categories]
      : matchedProfile?.sub_category
        ? [matchedProfile.sub_category]
        : [];
  const channels = [...(item.marketing_channels ?? [])];
  const hashtag = formatHashtag(item.hashtag_display ?? item.keyword);
  const meaningSuffix = item.meaning_zh?.trim()
    ? ` ${item.meaning_zh.trim()}`
    : "";
  return {
    ...base,
    title: `${hashtag}${meaningSuffix} 选题简报`,
    profile_id: matchedProfile?.id ?? item.profile_id ?? "",
    primary_item_id: item.id,
    hashtag_ids: [item.id],
    country_code: country,
    locale,
    applicable_categories: categories,
    marketing_channels: channels,
    voc_record_ids: prefill.vocId ? [prefill.vocId] : [],
    viral_cluster_id: viralClusterId,
    status: "draft",
  };
}

function resolveBriefCompleteness(
  brief: BriefItem,
): ResolvedCompleteness {
  const assessed = assessBriefEvidenceCompleteness(brief);
  const raw = brief.evidence_completeness;
  if (!raw) return assessed;
  const hasHashtag = raw.has_hashtag ?? assessed.hasHashtag;
  const hasProfile = raw.has_profile ?? assessed.hasProfile;
  const hasVoc = raw.has_voc ?? assessed.hasVoc;
  const hasViral = raw.has_viral ?? assessed.hasViral;
  const flags = [hasHashtag, hasProfile, hasVoc, hasViral];
  const missingLabels: string[] = [];
  if (!hasHashtag) missingLabels.push("Hashtag 未关联");
  if (!hasProfile) missingLabels.push("产品档案未关联");
  if (!hasVoc) missingLabels.push("VOC 原声未关联");
  if (!hasViral) missingLabels.push("爆款机制未关联");
  return {
    hasHashtag,
    hasProfile,
    hasVoc,
    hasViral,
    readyCount:
      raw.ready_count ?? raw.readyCount ?? flags.filter(Boolean).length,
    totalCount: raw.total_count ?? raw.totalCount ?? 4,
    missingLabels,
  };
}

function hashtagDisplayLabel(value: string | null | undefined): string {
  const raw = (value ?? "").trim();
  if (!raw) return "未关联";
  return formatHashtag(raw);
}

function truncateQuote(value: string | null | undefined, max = 78): string {
  const raw = (value ?? "").trim();
  if (!raw) return "未测";
  return raw.length <= max ? raw : `${raw.slice(0, max)}...`;
}

function formatByteSize(byteLength: number): string {
  if (!Number.isFinite(byteLength) || byteLength < 0) return "未测";
  if (byteLength < 1024) return `${byteLength} 字节`;
  return `${(byteLength / 1024).toFixed(1)} KB（${byteLength} 字节）`;
}

function toggleStringValue(
  current: readonly string[],
  value: string,
): string[] {
  return current.includes(value)
    ? current.filter((item) => item !== value)
    : [...current, value];
}

function CompletenessBadge({
  label,
  ready,
}: Readonly<{ label: string; ready: boolean }>): ReactNode {
  return (
    <StatusBadge variant={ready ? "success" : "warning"}>
      {label} {ready ? "已关联" : "未关联"}
    </StatusBadge>
  );
}

export function BriefsWorkbench() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchKey = searchParams ? searchParams.toString() : "";
  const queryClient = useQueryClient();

  const [selectedBriefId, setSelectedBriefId] = useState<string | null>(
    () => {
      const initial = parseBriefQueryPrefill(searchKey);
      if (initial.briefId) return initial.briefId;
      if (initial.itemId || initial.vocId || initial.viralCluster) {
        return NEW_BRIEF_ID;
      }
      return null;
    },
  );
  const [statusFilter, setStatusFilter] = useState("");
  const [formState, setFormState] =
    useState<BriefFormState>(createEmptyFormState);
  const [hashtagFilter, setHashtagFilter] = useState("");
  const [vocFilter, setVocFilter] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] =
    useState<BriefExportFormat | null>(null);
  const [showRejectPanel, setShowRejectPanel] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");

  const appliedPrefillKeyRef = useRef<string | null>(null);
  const loadedBriefKeyRef = useRef<string | null>(null);

  const briefsQuery = useQuery({
    queryKey: ["trend-workbench", "briefs", { limit: 100 }],
    queryFn: () => fetchBriefs({ limit: 100 }),
  });

  const topicItemsQuery = useQuery({
    queryKey: ["topic-radar", "items", "briefs-workbench"],
    queryFn: () =>
      fetchTopicRadarItems({ limit: 500, sort: "priority_desc" }),
  });

  const profilesQuery = useQuery({
    queryKey: ["topic-radar", "profiles"],
    queryFn: fetchTopicRadarProfiles,
  });

  const vocQuery = useQuery({
    queryKey: ["trend-workbench", "voc", "records", { limit: 100 }],
    queryFn: () => fetchVocRecords({ limit: 100 }),
  });

  const viralsQuery = useQuery({
    queryKey: ["trend-workbench", "virals", "summary"],
    queryFn: fetchViralsSummary,
  });

  const selectedExistingId =
    selectedBriefId && selectedBriefId !== NEW_BRIEF_ID
      ? selectedBriefId
      : null;

  const briefDetailQuery = useQuery({
    queryKey: ["trend-workbench", "brief", selectedExistingId],
    queryFn: () => {
      if (!selectedExistingId) {
        throw new Error("missing_brief_id");
      }
      return fetchBrief(selectedExistingId);
    },
    enabled: Boolean(selectedExistingId),
  });

  const briefs = useMemo(
    () => briefsQuery.data?.items ?? briefsQuery.data?.briefs ?? [],
    [briefsQuery.data],
  );
  const topicItems = useMemo(
    () => topicItemsQuery.data?.items ?? [],
    [topicItemsQuery.data],
  );
  const profiles = useMemo(
    () => profilesQuery.data ?? [],
    [profilesQuery.data],
  );
  const vocRecords = useMemo(
    () => vocQuery.data?.records ?? [],
    [vocQuery.data],
  );
  const mechanisms = useMemo(
    () => viralsQuery.data?.mechanisms ?? [],
    [viralsQuery.data],
  );

  const selectedBrief = useMemo(() => {
    if (!selectedExistingId) return null;
    const detailBrief = briefDetailQuery.data?.brief;
    if (detailBrief && detailBrief.id === selectedExistingId) {
      return detailBrief;
    }
    return briefs.find((brief) => brief.id === selectedExistingId) ?? null;
  }, [selectedExistingId, briefDetailQuery.data, briefs]);

  const metricTiles = useMemo(
    () => buildBriefMetricTiles(briefs),
    [briefs],
  );

  const filteredBriefs = useMemo(() => {
    if (!statusFilter) return briefs;
    return briefs.filter((brief) => brief.status === statusFilter);
  }, [briefs, statusFilter]);

  const sortedTopicItems = useMemo(() => {
    return [...topicItems].sort((left, right) => {
      const priorityDiff =
        rankPriority(resolveUsagePriority(left)) -
        rankPriority(resolveUsagePriority(right));
      if (priorityDiff !== 0) return priorityDiff;
      const heatDiff =
        Number(right.heat_score ?? 0) - Number(left.heat_score ?? 0);
      if (heatDiff !== 0) return heatDiff;
      return left.keyword.localeCompare(right.keyword);
    });
  }, [topicItems]);

  const filteredTopicItems = useMemo(() => {
    const q = hashtagFilter.trim().toLowerCase();
    if (!q) return sortedTopicItems;
    return sortedTopicItems.filter((item) => {
      const haystack = [
        item.keyword,
        item.hashtag_display ?? "",
        item.meaning_zh ?? "",
        resolveCountry(item),
        resolveUsagePriority(item),
        item.platform,
        ...(item.applicable_categories ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [sortedTopicItems, hashtagFilter]);

  const visibleTopicItems = filteredTopicItems.slice(
    0,
    MAX_VISIBLE_TOPIC_ITEMS,
  );

  const filteredVocRecords = useMemo(() => {
    const q = vocFilter.trim().toLowerCase();
    if (!q) return vocRecords;
    return vocRecords.filter((record) => {
      const haystack = [
        record.canonical_id,
        record.quote,
        record.text ?? "",
        record.platform,
        record.language ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [vocRecords, vocFilter]);

  const formCompleteness = useMemo(
    () => assessBriefEvidenceCompleteness(formState),
    [formState],
  );

  const profileOptions = useMemo<SelectOption[]>(() => {
    const options: SelectOption[] = profiles.map((profile) => ({
      value: profile.id,
      label: `${profile.name} · ${profile.product_name}（${normalizeCountryCode(
        profile.country_code ?? profile.target_locale,
      )}）`,
    }));
    if (
      formState.profile_id &&
      !options.some((option) => option.value === formState.profile_id)
    ) {
      options.push({
        value: formState.profile_id,
        label: `${
          selectedBrief?.profile_name ?? "已关联产品档案"
        }（${formState.profile_id}）`,
      });
    }
    return options;
  }, [profiles, formState.profile_id, selectedBrief?.profile_name]);

  const primaryHashtagOptions = useMemo<SelectOption[]>(() => {
    const options: SelectOption[] = sortedTopicItems.map((item) => {
      const hashtag = formatHashtag(item.hashtag_display ?? item.keyword);
      const country = resolveCountry(item);
      const priority = resolveUsagePriority(item);
      return {
        value: item.id,
        label: `${hashtag} · ${country} · ${priority} · 热度 ${formatCount(
          item.heat_score,
        )}`,
      };
    });
    if (
      formState.primary_item_id &&
      !options.some((option) => option.value === formState.primary_item_id)
    ) {
      options.unshift({
        value: formState.primary_item_id,
        label: `${
          selectedBrief?.primary_item_keyword ?? formState.primary_item_id
        }（当前词表未命中，保留已绑定项）`,
      });
    }
    return options;
  }, [
    sortedTopicItems,
    formState.primary_item_id,
    selectedBrief?.primary_item_keyword,
  ]);

  const viralClusterOptions = useMemo<SelectOption[]>(() => {
    const options: SelectOption[] = mechanisms
      .map((mechanism) => {
        const id = getViralClusterId(mechanism);
        return { value: id, label: `${id} · ${mechanism.name}` };
      })
      .filter((option) => option.value.length > 0);
    if (
      formState.viral_cluster_id &&
      !options.some((option) => option.value === formState.viral_cluster_id)
    ) {
      options.push({
        value: formState.viral_cluster_id,
        label: `${formState.viral_cluster_id}（当前已引用）`,
      });
    }
    return options;
  }, [mechanisms, formState.viral_cluster_id]);

  const countryOptions = useMemo<SelectOption[]>(() => {
    if (
      formState.country_code &&
      !COUNTRY_OPTIONS.some((option) => option.value === formState.country_code)
    ) {
      return [
        ...COUNTRY_OPTIONS,
        { value: formState.country_code, label: formState.country_code },
      ];
    }
    return [...COUNTRY_OPTIONS];
  }, [formState.country_code]);

  const localeOptions = useMemo<SelectOption[]>(() => {
    if (
      formState.locale &&
      !LOCALE_OPTIONS.some((option) => option.value === formState.locale)
    ) {
      return [
        ...LOCALE_OPTIONS,
        { value: formState.locale, label: formState.locale },
      ];
    }
    return [...LOCALE_OPTIONS];
  }, [formState.locale]);

  const selectedItem = useMemo(
    () =>
      sortedTopicItems.find((item) => item.id === formState.primary_item_id),
    [sortedTopicItems, formState.primary_item_id],
  );

  const selectedProfile = useMemo(
    () => profiles.find((profile) => profile.id === formState.profile_id),
    [profiles, formState.profile_id],
  );

  const categoryOptions = useMemo<string[]>(() => {
    const seen = new Set<string>();
    const values: string[] = [];
    const push = (value: string): void => {
      const cleaned = normalizeNfc(value);
      if (!cleaned) return;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      values.push(cleaned);
    };
    for (const value of APPLICABLE_CATEGORY_OPTIONS) push(value);
    for (const value of selectedItem?.applicable_categories ?? []) push(value);
    if (selectedProfile?.sub_category) push(selectedProfile.sub_category);
    for (const value of formState.applicable_categories) push(value);
    return values;
  }, [selectedItem, selectedProfile, formState.applicable_categories]);

  const channelOptions = useMemo<string[]>(() => {
    const seen = new Set<string>();
    const values: string[] = [];
    for (const value of [...MARKETING_CHANNELS, ...formState.marketing_channels]) {
      const cleaned = normalizeNfc(value);
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      values.push(cleaned);
    }
    return values;
  }, [formState.marketing_channels]);

  const missingSelectedHashtagIds = useMemo(
    () =>
      formState.hashtag_ids.filter(
        (id) => !sortedTopicItems.some((item) => item.id === id),
      ),
    [formState.hashtag_ids, sortedTopicItems],
  );

  const missingSelectedVocIds = useMemo(
    () =>
      formState.voc_record_ids.filter(
        (id) => !vocRecords.some((record) => record.canonical_id === id),
      ),
    [formState.voc_record_ids, vocRecords],
  );

  const invalidateBriefQueries = useCallback(
    (briefId?: string | null) => {
      void queryClient.invalidateQueries({
        queryKey: ["trend-workbench", "briefs"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["trend-workbench-overview"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["trend-workbench", "overview"],
      });
      if (briefId) {
        void queryClient.invalidateQueries({
          queryKey: ["trend-workbench", "brief", briefId],
        });
      }
    },
    [queryClient],
  );

  useEffect(() => {
    if (!searchParams) return;
    const key = searchKey;
    if (appliedPrefillKeyRef.current === key) return;
    const prefill = parseBriefQueryPrefill(key);
    if (
      !prefill.briefId &&
      !prefill.itemId &&
      !prefill.vocId &&
      !prefill.viralCluster
    ) {
      return;
    }
    if (prefill.briefId) {
      appliedPrefillKeyRef.current = key;
      loadedBriefKeyRef.current = null;
      setSelectedBriefId(prefill.briefId);
      setFeedback(null);
      setErrorText(null);
      setShowRejectPanel(false);
      setRejectionReason("");
      return;
    }
    if (
      prefill.itemId &&
      (topicItemsQuery.isLoading || profilesQuery.isLoading)
    ) {
      return;
    }
    appliedPrefillKeyRef.current = key;
    const matchedItem = prefill.itemId
      ? (topicItemsQuery.data?.items ?? []).find(
          (item) => item.id === prefill.itemId,
        )
      : undefined;
    const nextForm = buildPrefillFormState(
      prefill,
      matchedItem,
      profilesQuery.data ?? [],
    );
    loadedBriefKeyRef.current = null;
    setSelectedBriefId(NEW_BRIEF_ID);
    setFormState(nextForm);
    setFeedback(null);
    setErrorText(null);
    setShowRejectPanel(false);
    setRejectionReason("");
  }, [
    searchParams,
    searchKey,
    topicItemsQuery.isLoading,
    topicItemsQuery.data,
    profilesQuery.isLoading,
    profilesQuery.data,
  ]);

  useEffect(() => {
    if (!selectedExistingId) return;
    const detailBrief = briefDetailQuery.data?.brief;
    if (!detailBrief || detailBrief.id !== selectedExistingId) return;
    const key = briefSyncKey(detailBrief);
    if (loadedBriefKeyRef.current === key) return;
    loadedBriefKeyRef.current = key;
    setFormState(briefToFormState(detailBrief));
    setFeedback(null);
    setErrorText(null);
  }, [selectedExistingId, briefDetailQuery.data]);

  const saveMutation = useMutation({
    mutationFn: (input: { id: string | null; payload: BriefPayload }) =>
      input.id
        ? updateBrief(input.id, input.payload)
        : createBrief(input.payload),
    onSuccess: (res, input) => {
      loadedBriefKeyRef.current = briefSyncKey(res.brief);
      setSelectedBriefId(res.brief.id);
      setFormState(briefToFormState(res.brief));
      queryClient.setQueryData<BriefDetailResponse>(
        ["trend-workbench", "brief", res.brief.id],
        res,
      );
      setFeedback(
        input.payload.status === "pending_approval"
          ? "已保存并提交人工拍板，等待拍板立项"
          : "已保存选题简报草稿",
      );
      setErrorText(null);
      setShowRejectPanel(false);
      setRejectionReason("");
      invalidateBriefQueries(res.brief.id);
    },
    onError: (error) => {
      setErrorText(`保存失败：${getErrorMessage(error)}`);
      setFeedback(null);
    },
  });

  const approveMutation = useMutation({
    mutationFn: (briefId: string): Promise<BriefApproveResponse> =>
      approveBrief(briefId, { generate_draft: true }),
  });

  const rejectMutation = useMutation({
    mutationFn: (input: { id: string; reason: string }) =>
      updateBrief(input.id, {
        status: "rejected",
        rejection_reason: input.reason.trim() || "退回补充证据",
      }),
    onSuccess: (res) => {
      loadedBriefKeyRef.current = briefSyncKey(res.brief);
      queryClient.setQueryData<BriefDetailResponse>(
        ["trend-workbench", "brief", res.brief.id],
        res,
      );
      setFormState((previous) => ({
        ...previous,
        status: res.brief.status,
      }));
      setShowRejectPanel(false);
      setRejectionReason("");
      setFeedback("已退回补充证据，补充后可重新保存草稿或提交待拍板");
      setErrorText(null);
      invalidateBriefQueries(res.brief.id);
    },
    onError: (error) => {
      setErrorText(`退回失败：${getErrorMessage(error)}`);
      setFeedback(null);
    },
  });

  const isConverted = selectedBrief?.status === "converted_to_draft";
  const busy =
    saveMutation.isPending ||
    approveMutation.isPending ||
    rejectMutation.isPending;

  async function handleExportBrief(format: BriefExportFormat): Promise<void> {
    if (!selectedExistingId) return;
    setExportError(null);
    setExportFeedback(null);
    setExportingFormat(format);
    try {
      const outcome = await downloadBriefExport(selectedExistingId, format);
      setExportFeedback(
        `已导出 ${outcome.filename}（${formatByteSize(outcome.byteLength)}）`,
      );
    } catch (error) {
      setExportError(`导出失败：${getErrorMessage(error)}`);
    } finally {
      setExportingFormat(null);
    }
  }

  function handleNewBrief(): void {
    loadedBriefKeyRef.current = null;
    setSelectedBriefId(NEW_BRIEF_ID);
    setFormState(createEmptyFormState());
    setHashtagFilter("");
    setVocFilter("");
    setFeedback(null);
    setErrorText(null);
    setExportFeedback(null);
    setExportError(null);
    setShowRejectPanel(false);
    setRejectionReason("");
  }

  function handleSelectBrief(brief: BriefItem): void {
    loadedBriefKeyRef.current = briefSyncKey(brief);
    setSelectedBriefId(brief.id);
    setFormState(briefToFormState(brief));
    setFeedback(null);
    setErrorText(null);
    setExportFeedback(null);
    setExportError(null);
    setShowRejectPanel(false);
    setRejectionReason("");
  }

  function handleCountryChange(nextCountry: string): void {
    setFormState((previous) => {
      const previousDefault =
        COUNTRY_LOCALE_MAP[previous.country_code] ?? "Global";
      const nextLocale =
        !previous.locale || previous.locale === previousDefault
          ? COUNTRY_LOCALE_MAP[nextCountry] ?? previous.locale ?? "Global"
          : previous.locale;
      return {
        ...previous,
        country_code: nextCountry,
        locale: nextLocale,
      };
    });
  }

  function handleProfileChange(profileId: string): void {
    setFormState((previous) => {
      const profile = profiles.find((entry) => entry.id === profileId);
      if (!profile) {
        return { ...previous, profile_id: profileId };
      }
      const nextCountry =
        !previous.country_code || previous.country_code === "Global"
          ? normalizeCountryCode(
              profile.country_code ?? profile.target_locale,
            )
          : previous.country_code;
      const nextLocale =
        !previous.locale || previous.locale === "Global"
          ? profile.target_locale ||
            COUNTRY_LOCALE_MAP[nextCountry] ||
            "Global"
          : previous.locale;
      const nextCategories =
        previous.applicable_categories.length > 0
          ? previous.applicable_categories
          : profile.sub_category
            ? [profile.sub_category]
            : [];
      return {
        ...previous,
        profile_id: profileId,
        country_code: nextCountry,
        locale: nextLocale,
        applicable_categories: nextCategories,
      };
    });
  }

  function handlePrimaryItemChange(itemId: string): void {
    setFormState((previous) => {
      const item = sortedTopicItems.find((entry) => entry.id === itemId);
      if (!item) {
        return { ...previous, primary_item_id: itemId };
      }
      const nextHashtags = previous.hashtag_ids.includes(itemId)
        ? previous.hashtag_ids
        : [itemId, ...previous.hashtag_ids];
      const nextCountry =
        !previous.country_code || previous.country_code === "Global"
          ? normalizeCountryCode(resolveCountry(item))
          : previous.country_code;
      const nextLocale =
        !previous.locale || previous.locale === "Global"
          ? item.locale ||
            COUNTRY_LOCALE_MAP[nextCountry] ||
            "Global"
          : previous.locale;
      const nextCategories =
        previous.applicable_categories.length > 0
          ? previous.applicable_categories
          : [...(item.applicable_categories ?? [])];
      const nextChannels =
        previous.marketing_channels.length > 0
          ? previous.marketing_channels
          : [...(item.marketing_channels ?? [])];
      return {
        ...previous,
        primary_item_id: itemId,
        hashtag_ids: nextHashtags,
        country_code: nextCountry,
        locale: nextLocale,
        applicable_categories: nextCategories,
        marketing_channels: nextChannels,
      };
    });
  }

  function handleToggleHashtag(itemId: string): void {
    setFormState((previous) => {
      const nextHashtags = toggleStringValue(
        previous.hashtag_ids,
        itemId,
      );
      const nextPrimary =
        previous.primary_item_id === itemId &&
        !nextHashtags.includes(itemId)
          ? ""
          : previous.primary_item_id;
      return {
        ...previous,
        hashtag_ids: nextHashtags,
        primary_item_id: nextPrimary,
      };
    });
  }

  function handleToggleVoc(vocId: string): void {
    setFormState((previous) => ({
      ...previous,
      voc_record_ids: toggleStringValue(
        previous.voc_record_ids,
        vocId,
      ),
    }));
  }

  function handleToggleCategory(category: string): void {
    setFormState((previous) => ({
      ...previous,
      applicable_categories: toggleStringValue(
        previous.applicable_categories,
        category,
      ),
    }));
  }

  function handleToggleChannel(channel: string): void {
    setFormState((previous) => ({
      ...previous,
      marketing_channels: toggleStringValue(
        previous.marketing_channels,
        channel,
      ),
    }));
  }

  function handleSaveDraft(): void {
    setFeedback(null);
    setErrorText(null);
    if (!normalizeNfc(formState.title)) {
      setErrorText("请填写立项标题后再保存");
      return;
    }
    if (isConverted) {
      setErrorText(
        "该选题简报已转为双身份草稿，不可再按草稿保存；请前往多身份草稿查看",
      );
      return;
    }
    saveMutation.mutate({
      id: selectedExistingId,
      payload: buildBriefPayload(formState, "draft"),
    });
  }

  function handleSubmitPending(): void {
    setFeedback(null);
    setErrorText(null);
    if (!normalizeNfc(formState.title)) {
      setErrorText("请填写立项标题后再提交待拍板");
      return;
    }
    if (isConverted) {
      setErrorText(
        "该选题简报已转为双身份草稿，不可重复提交待拍板；请前往多身份草稿查看",
      );
      return;
    }
    saveMutation.mutate({
      id: selectedExistingId,
      payload: buildBriefPayload(formState, "pending_approval"),
    });
  }

  function handleConfirmReject(): void {
    if (!selectedExistingId) return;
    rejectMutation.mutate({
      id: selectedExistingId,
      reason: rejectionReason,
    });
  }

  async function handleApproveAndGenerate(): Promise<void> {
    setFeedback(null);
    setErrorText(null);
    if (!normalizeNfc(formState.title)) {
      setErrorText("请先填写立项标题，再执行拍板立项");
      return;
    }
    if (isConverted) {
      setErrorText("该选题简报已转为双身份草稿，不能重复拍板立项");
      return;
    }
    try {
      let briefId = selectedExistingId;
      const payload = buildBriefPayload(formState, "pending_approval");
      if (briefId) {
        await saveMutation.mutateAsync({ id: briefId, payload });
      } else {
        const created: BriefDetailResponse = await saveMutation.mutateAsync({
          id: null,
          payload,
        });
        briefId = created.brief.id;
      }
      if (!briefId) {
        setErrorText("未能获取简报编号，无法执行拍板立项");
        return;
      }
      const outcome = await approveMutation.mutateAsync(briefId);
      invalidateBriefQueries(briefId);
      void queryClient.invalidateQueries({
        queryKey: ["trend-workbench", "drafts"],
      });
      if (outcome.draft?.id) {
        router.push(
          `/drafts?draft_id=${encodeURIComponent(outcome.draft.id)}`,
        );
      } else {
        setFeedback(
          "已完成拍板立项，但未返回草稿编号，请前往多身份草稿页查看",
        );
      }
    } catch (error) {
      setErrorText(`拍板立项失败：${getErrorMessage(error)}`);
      setFeedback(null);
    }
  }

  const boundary = briefsQuery.data?.evidence_boundary;
  const boundarySource = sourceStateMeta(boundary?.source_state);
  const boundaryItems: BoundaryStripItem[] = [
    { label: "来源状态", value: boundarySource.label, tone: boundarySource.tone },
    { label: "数据模式", value: dataModeLabel(boundary?.data_mode), tone: "neutral" },
    { label: "观测窗口", value: boundary?.window?.trim() || "未测", tone: "neutral" },
    { label: "拍板门禁", value: "人工拍板立项 · 机器不自动发布", tone: "info" },
  ];

  const canShowReject =
    Boolean(selectedExistingId) &&
    (selectedBrief?.status === "pending_approval" ||
      selectedBrief?.status === "draft");

  function renderQueueItem(brief: BriefItem): ReactNode {
    const isSelected = selectedBriefId === brief.id;
    const statusMeta = briefStatusMeta(brief.status);
    const completeness = resolveBriefCompleteness(brief);
    const primaryKeyword =
      brief.primary_item_keyword ??
      brief.hashtag_keywords?.[0] ??
      topicItems.find((item) => item.id === brief.primary_item_id)?.keyword ??
      null;
    const draftCount =
      brief.draft_count ??
      brief.draft_ids?.length ??
      brief.drafts?.length ??
      0;
    return (
      <li key={brief.id}>
        <button
          type="button"
          onClick={() => handleSelectBrief(brief)}
          aria-current={isSelected ? "true" : undefined}
          className={cn(
            "flex w-full flex-col gap-1.5 rounded-[6px] border px-3 py-2.5 text-left transition-colors duration-[120ms]",
            isSelected
              ? "border-[var(--brand-primary)] bg-[var(--sidebar-active-bg)]"
              : "border-[var(--border-hairline)] bg-[var(--canvas)] hover:bg-[var(--surface-secondary)]",
          )}
        >
          <span className="flex items-start justify-between gap-2">
            <span className="min-w-0 text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
              {brief.title || "未命名选题简报"}
            </span>
            <StatusBadge variant={statusMeta.variant}>
              {statusMeta.label}
            </StatusBadge>
          </span>
          <span className="flex flex-wrap items-center gap-1.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
            <span>
              {brief.country_code || "Global"} / {brief.locale || "未测"}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-[var(--text-secondary)]">
              {hashtagDisplayLabel(primaryKeyword)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">草稿 {draftCount} 份</span>
          </span>
          <span className="flex flex-wrap items-center gap-1">
            <CompletenessBadge label="Hashtag" ready={completeness.hasHashtag} />
            <CompletenessBadge label="档案" ready={completeness.hasProfile} />
            <CompletenessBadge label="VOC" ready={completeness.hasVoc} />
            <CompletenessBadge label="爆款" ready={completeness.hasViral} />
          </span>
        </button>
      </li>
    );
  }

  function renderTopicItemsSection(): ReactNode {
    if (topicItemsQuery.isLoading) {
      return (
        <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
          正在读取话题雷达 Hashtag 词表...
        </p>
      );
    }
    if (topicItemsQuery.isError) {
      return (
        <D10StateBoundary
          state={mapApiErrorToD10State(topicItemsQuery.error)}
          title="话题雷达 Hashtag 词表读取失败"
          description="无法读取话题雷达词表；这不代表没有数据，仍可在主 Hashtag 字段保留已绑定引用。"
          details={getErrorMessage(topicItemsQuery.error)}
          onRetry={() => void topicItemsQuery.refetch()}
        />
      );
    }
    if (sortedTopicItems.length === 0) {
      return (
        <D10StateBoundary
          state="empty"
          title="话题雷达词表暂无可用 Hashtag"
          description="请先在话题雷达录入原生词条，或保留已绑定的主 Hashtag 引用。"
        />
      );
    }
    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            已选 {formState.hashtag_ids.length} 个关联 Hashtag；列表优先展示 P0必须使用 与 P1重点推荐。
          </p>
          {filteredTopicItems.length > visibleTopicItems.length ? (
            <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              匹配 {filteredTopicItems.length} 条，当前展示前 {visibleTopicItems.length} 条，可输入关键词缩小范围
            </p>
          ) : null}
        </div>
        <div className="flex max-h-56 flex-wrap gap-1.5 overflow-y-auto rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-2">
          {missingSelectedHashtagIds.map((id) => (
            <CheckboxChip
              key={`fallback-hashtag-${id}`}
              label={`${id}（当前词表未命中）`}
              checked
              onChange={() => handleToggleHashtag(id)}
              title="该 Hashtag 条目不在当前词表前 500 条中，仍保留已绑定引用"
            />
          ))}
          {visibleTopicItems.map((item) => {
            const label = `${formatHashtag(
              item.hashtag_display ?? item.keyword,
            )} · ${resolveCountry(item)} · ${resolveUsagePriority(item)}`;
            return (
              <CheckboxChip
                key={item.id}
                label={label}
                title={item.meaning_zh ?? item.keyword}
                checked={formState.hashtag_ids.includes(item.id)}
                onChange={() => handleToggleHashtag(item.id)}
              />
            );
          })}
          {visibleTopicItems.length === 0 ? (
            <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              当前搜索条件下没有匹配 Hashtag，请调整关键词或清空筛选
            </p>
          ) : null}
        </div>
      </>
    );
  }

  function renderVocSection(): ReactNode {
    if (vocQuery.isLoading) {
      return (
        <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
          正在读取 VOC 原声证据...
        </p>
      );
    }
    if (vocQuery.isError) {
      return (
        <D10StateBoundary
          state={mapApiErrorToD10State(vocQuery.error)}
          title="VOC 原声证据读取失败"
          description="无法读取 VOC 原声记录；这不代表没有数据，可稍后重试读取。"
          details={getErrorMessage(vocQuery.error)}
          onRetry={() => void vocQuery.refetch()}
        />
      );
    }
    if (vocRecords.length === 0) {
      const state =
        vocQuery.data?.d10_state === "unconfigured" ? "unconfigured" : "empty";
      return (
        <D10StateBoundary
          state={state}
          title="暂无可用 VOC 原声证据"
          description="VOC 原声证据尚未接入或当前工作区暂无可用原声；仍可保留已引用的 canonical ID。"
        />
      );
    }
    return (
      <>
        <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
          已引用 {formState.voc_record_ids.length} 条 VOC 原声证据；正式定量情绪占比因 G7 阻断保持未测，仅引用定性原句。
        </p>
        <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-2">
          {missingSelectedVocIds.map((id) => (
            <CheckboxChip
              key={`fallback-voc-${id}`}
              label={`${id} · 预填引用（当前前 100 条原声未命中）`}
              checked
              onChange={() => handleToggleVoc(id)}
            />
          ))}
          {filteredVocRecords.map((record) => (
            <CheckboxChip
              key={record.canonical_id}
              checked={formState.voc_record_ids.includes(record.canonical_id)}
              onChange={() => handleToggleVoc(record.canonical_id)}
              title={record.quote}
              label={
                <span className="flex max-w-[420px] flex-col items-start gap-0.5 text-left">
                  <span className="font-mono text-[11px] leading-[16px] font-semibold text-[var(--text-primary)]">
                    {record.canonical_id} · {record.platform || "未测"} ·{" "}
                    {record.language || "未测"}
                  </span>
                  <span className="text-[12px] leading-[18px] font-normal text-[var(--text-muted)]">
                    {truncateQuote(record.quote ?? record.text)}
                  </span>
                </span>
              }
            />
          ))}
          {filteredVocRecords.length === 0 ? (
            <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              当前搜索条件下没有匹配 VOC 原声，请调整关键词或清空筛选
            </p>
          ) : null}
        </div>
      </>
    );
  }

  function renderEditor(): ReactNode {
    const editorStatusMeta = briefStatusMeta(
      selectedBrief?.status ?? formState.status,
    );
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[16px] leading-[24px] font-semibold text-[var(--text-primary)]">
                {selectedBrief
                  ? selectedBrief.title || "未命名选题简报"
                  : "新建选题简报"}
              </h2>
              <StatusBadge variant={editorStatusMeta.variant}>
                {editorStatusMeta.label}
              </StatusBadge>
              {selectedExistingId ? (
                <StatusBadge variant="neutral">
                  简报编号：{selectedExistingId.slice(0, 8)}
                </StatusBadge>
              ) : (
                <StatusBadge variant="info">未保存新简报</StatusBadge>
              )}
            </div>
            <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
              三源证据与人工拍板依据在同一表单内维护；保存草稿或提交待拍板后，拍板立项将生成素人号与品牌官号双身份草稿。
            </p>
          </div>
          {selectedBrief?.latest_draft_id ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() =>
                router.push(
                  `/drafts?draft_id=${encodeURIComponent(
                    selectedBrief.latest_draft_id as string,
                  )}`,
                )
              }
            >
              <Icon icon={ClipboardList} size={14} />
              查看已生成草稿
            </Button>
          ) : null}
        </div>

        {isConverted ? (
          <p className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]">
            该选题简报已拍板立项并转为双身份草稿，不能重复拍板或再次更改简报状态；请前往多身份草稿继续人工审校与锁稿。
          </p>
        ) : null}

        {selectedBrief?.status === "rejected" && selectedBrief.rejection_reason ? (
          <p className="rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--warning-fg)]">
            退回原因：{selectedBrief.rejection_reason}。补充三源证据后可重新保存草稿或提交待拍板。
          </p>
        ) : null}

        <section
          aria-label="三源证据齐备度"
          className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                三源证据齐备度
              </h3>
              <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                按当前表单实时核算 Hashtag、产品档案、VOC 原声与爆款机制四源绑定状态。
              </p>
            </div>
            <StatusBadge
              variant={
                formCompleteness.readyCount >= formCompleteness.totalCount
                  ? "success"
                  : "warning"
              }
            >
              已齐备 {formCompleteness.readyCount} / {formCompleteness.totalCount}
            </StatusBadge>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <CompletenessBadge
              label="Hashtag"
              ready={formCompleteness.hasHashtag}
            />
            <CompletenessBadge
              label="产品档案"
              ready={formCompleteness.hasProfile}
            />
            <CompletenessBadge
              label="VOC 原声"
              ready={formCompleteness.hasVoc}
            />
            <CompletenessBadge
              label="爆款机制"
              ready={formCompleteness.hasViral}
            />
          </div>
          <p className="mt-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
            {formCompleteness.missingLabels.length > 0
              ? `待补充证据：${formCompleteness.missingLabels.join("、")}`
              : "四源证据已齐备，仍需人工核对事实锚点与合规红线后方可拍板立项"}
          </p>
        </section>

        <section aria-label="基础绑定信息" className="grid gap-3 md:grid-cols-2">
          <InputField
            label="立项标题"
            value={formState.title}
            placeholder="例如：#Milchpumpe 德国吸奶器夜间使用痛点选题"
            onChange={(event) =>
              setFormState((previous) => ({
                ...previous,
                title: event.target.value,
              }))
            }
            containerClassName="md:col-span-2"
          />
          <SelectField
            label="关联产品档案"
            value={formState.profile_id}
            onChange={handleProfileChange}
            options={profileOptions}
            placeholder="未关联产品档案"
            hint="选择产品档案后，若国家、语种或适用品类为空将自动带入档案字段"
          />
          <SelectField
            label="主 Hashtag"
            value={formState.primary_item_id}
            onChange={handlePrimaryItemChange}
            options={primaryHashtagOptions}
            placeholder="未关联主 Hashtag"
            hint="优先展示 P0必须使用 与 P1重点推荐，选择后自动加入关联 Hashtags"
          />
        </section>

        <section
          aria-label="目标市场与渠道"
          className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3"
        >
          <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
            目标市场、适用品类与营销渠道
          </h3>
          <div className="grid gap-3 md:grid-cols-2">
            <SelectField
              label="目标国家"
              value={formState.country_code}
              onChange={handleCountryChange}
              options={countryOptions}
            />
            <SelectField
              label="语种"
              value={formState.locale}
              onChange={(value) =>
                setFormState((previous) => ({
                  ...previous,
                  locale: value,
                }))
              }
              options={localeOptions}
            />
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
              适用品类（多选）
            </p>
            <div className="flex flex-wrap gap-1.5">
              {categoryOptions.map((category) => (
                <CheckboxChip
                  key={category}
                  label={category}
                  checked={formState.applicable_categories.includes(category)}
                  onChange={() => handleToggleCategory(category)}
                />
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
              营销渠道（多选）
            </p>
            <div className="flex flex-wrap gap-1.5">
              {channelOptions.map((channel) => (
                <CheckboxChip
                  key={channel}
                  label={channel}
                  checked={formState.marketing_channels.includes(channel)}
                  onChange={() => handleToggleChannel(channel)}
                />
              ))}
            </div>
          </div>
        </section>

        <section
          aria-label="关联 Hashtags"
          className="flex flex-col gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3"
        >
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
              关联 Hashtags（多选）
            </h3>
            {formState.hashtag_ids.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {formState.hashtag_ids.map((id) => {
                  const matched = topicItems.find((item) => item.id === id);
                  return (
                    <StatusBadge key={`selected-${id}`} variant="info">
                      {matched
                        ? formatHashtag(
                            matched.hashtag_display ?? matched.keyword,
                          )
                        : id.slice(0, 8)}
                    </StatusBadge>
                  );
                })}
              </div>
            ) : (
              <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                未关联
              </span>
            )}
          </div>
          <InputField
            label="筛选 Hashtag 词表"
            value={hashtagFilter}
            placeholder="输入关键词、国家、品类或优先级筛选，例如 DE 或 P0"
            onChange={(event) => setHashtagFilter(event.target.value)}
          />
          {renderTopicItemsSection()}
        </section>

        <section
          aria-label="引用 VOC 原声证据"
          className="flex flex-col gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3"
        >
          <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
            引用 VOC 原声证据（多选）
          </h3>
          <InputField
            label="筛选 VOC 原声"
            value={vocFilter}
            placeholder="输入 canonical_id、平台或原句关键词筛选"
            onChange={(event) => setVocFilter(event.target.value)}
          />
          {renderVocSection()}
        </section>

        <section
          aria-label="爆款机制与内容策略"
          className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3"
        >
          <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
            爆款机制与内容策略判据
          </h3>
          <SelectField
            label="引用爆款机制簇"
            value={formState.viral_cluster_id}
            onChange={(value) =>
              setFormState((previous) => ({
                ...previous,
                viral_cluster_id: value,
              }))
            }
            options={viralClusterOptions}
            placeholder="未关联爆款机制簇"
            hint={
              mechanisms.length > 0
                ? `共 ${mechanisms.length} 个机制族可引用，机制判据仅描述当前快照样本`
                : "爆款机制摘要未接入或暂无可用机制族"
            }
          />
          {viralsQuery.isError ? (
            <div className="flex flex-wrap items-center gap-2 text-[12px] leading-[18px] text-[var(--danger-fg)]">
              <span>
                爆款机制摘要读取失败（这不代表没有数据）：
                {getErrorMessage(viralsQuery.error)}
              </span>
              <Button
                type="button"
                variant="tertiary"
                size="sm"
                onClick={() => void viralsQuery.refetch()}
              >
                重试读取
              </Button>
            </div>
          ) : null}
          <TextareaField
            label="起势信号摘要"
            value={formState.trend_signal_summary}
            placeholder="归纳话题雷达热度趋势、跨平台信号与当前快照样本边界"
            onChange={(event) =>
              setFormState((previous) => ({
                ...previous,
                trend_signal_summary: event.target.value,
              }))
            }
            rows={3}
          />
          <TextareaField
            label="前 3 秒切入判据"
            value={formState.hook_three_seconds}
            placeholder="说明前 3 秒如何切入真实痛点，不引用 G7 阻断的定量情绪占比"
            onChange={(event) =>
              setFormState((previous) => ({
                ...previous,
                hook_three_seconds: event.target.value,
              }))
            }
            rows={3}
          />
          <TextareaField
            label="双身份分工"
            value={formState.identity_division}
            placeholder="说明素人真实痛点测评号（KOC）与品牌官方专业发声号（Official）各自承担的口播分工"
            onChange={(event) =>
              setFormState((previous) => ({
                ...previous,
                identity_division: event.target.value,
              }))
            }
            rows={3}
          />
        </section>

        <section
          aria-label="合规红线与证据边界"
          className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3"
        >
          <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
            合规红线、建议格式与证据边界
          </h3>
          <TextareaField
            label="合规红线"
            value={formState.compliance_redlines_text}
            placeholder="每行或逗号分隔一条红线，保存时转为数组"
            hint="默认包含 G7 定量情绪阻断排除、非医疗宣称限制与当地商业披露隔离要求"
            onChange={(event) =>
              setFormState((previous) => ({
                ...previous,
                compliance_redlines_text: event.target.value,
              }))
            }
            rows={4}
          />
          <div className="grid gap-3 md:grid-cols-2">
            <InputField
              label="建议格式 / 时长"
              value={formState.recommended_format}
              placeholder="例如：30 秒竖屏口播 + 字幕"
              onChange={(event) =>
                setFormState((previous) => ({
                  ...previous,
                  recommended_format: event.target.value,
                }))
              }
            />
            <InputField
              label="证据级别"
              value={formState.evidence_grade}
              placeholder="例如：B 级 · 受限样本与定性原声"
              onChange={(event) =>
                setFormState((previous) => ({
                  ...previous,
                  evidence_grade: event.target.value,
                }))
              }
            />
          </div>
          <TextareaField
            label="反证与限制"
            value={formState.counterevidence_note}
            placeholder="写明反证、样本不足、季节偏态、未测指标与不可外推的限制"
            onChange={(event) =>
              setFormState((previous) => ({
                ...previous,
                counterevidence_note: event.target.value,
              }))
            }
            rows={3}
          />
        </section>

        <div className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3">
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
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleSaveDraft}
              disabled={busy || isConverted}
            >
              <Icon icon={Save} size={14} />
              {saveMutation.isPending ? "正在保存" : "保存草稿"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleSubmitPending}
              disabled={busy || isConverted}
            >
              <Icon icon={Send} size={14} />
              提交待拍板
            </Button>
            {canShowReject ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setShowRejectPanel((previous) => !previous)}
                disabled={busy || isConverted}
              >
                <Icon icon={Undo2} size={14} />
                退回补充证据
              </Button>
            ) : null}
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => void handleApproveAndGenerate()}
              disabled={busy || isConverted || !formState.title.trim()}
            >
              <Icon
                icon={approveMutation.isPending ? RefreshCw : Check}
                size={14}
                className={
                  approveMutation.isPending ? "animate-spin" : undefined
                }
              />
              {approveMutation.isPending
                ? "正在拍板立项并生成草稿"
                : "拍板立项并生成双身份草稿"}
            </Button>
          </div>
          {!formState.title.trim() ? (
            <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              填写立项标题后即可保存草稿、提交待拍板或拍板立项并生成双身份草稿。
            </p>
          ) : null}
          {showRejectPanel && canShowReject ? (
            <div className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3">
              <TextareaField
                label="退回补充证据原因"
                value={rejectionReason}
                placeholder="请写明需要补充的证据，例如：补充 VOC 原声证据或绑定目标国家产品档案"
                onChange={(event) => setRejectionReason(event.target.value)}
                disabled={rejectMutation.isPending}
                rows={3}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handleConfirmReject}
                  disabled={rejectMutation.isPending}
                >
                  {rejectMutation.isPending
                    ? "正在退回"
                    : "确认退回补充证据"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setShowRejectPanel(false);
                    setRejectionReason("");
                  }}
                  disabled={rejectMutation.isPending}
                >
                  取消
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title="选题简报"
        subtitle="汇聚话题雷达 Hashtag、产品档案五维原生词素、VOC 原声证据与爆款机制族，形成可人工拍板的结构化选题简报；拍板立项后生成素人号与品牌官号双身份草稿。"
        meta={
          <>
            <StatusBadge variant="neutral">人工拍板门禁</StatusBadge>
            <StatusBadge
              variant={
                boundarySource.tone === "success"
                  ? "success"
                  : boundarySource.tone === "danger"
                    ? "danger"
                    : "warning"
              }
            >
              证据边界：{boundarySource.label}
            </StatusBadge>
            <StatusBadge variant="info">
              G7 定量情绪占比锁定为未测
            </StatusBadge>
          </>
        }
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleExportBrief("md")}
              disabled={!selectedExistingId || exportingFormat !== null}
              title={
                !selectedExistingId
                  ? "请先从左侧简报队列选择一份已保存的简报"
                  : undefined
              }
            >
              <Icon icon={Download} size={14} />
              {exportingFormat === "md"
                ? "正在导出 Markdown"
                : "导出 Markdown (.md)"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleExportBrief("json")}
              disabled={!selectedExistingId || exportingFormat !== null}
              title={
                !selectedExistingId
                  ? "请先从左侧简报队列选择一份已保存的简报"
                  : undefined
              }
            >
              <Icon icon={Download} size={14} />
              {exportingFormat === "json"
                ? "正在导出 JSON"
                : "导出 JSON (.json)"}
            </Button>
          </>
        }
      />

      <BoundaryStrip
        items={boundaryItems}
        note="离线夹具与受限样本不等于全网真相；简报不引用 G7 阻断的定量情绪占比，最终立项与草稿生成须经人工拍板。"
      />

      {exportFeedback ? (
        <p
          role="status"
          className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
        >
          {exportFeedback}
        </p>
      ) : null}
      {exportError ? (
        <p
          role="alert"
          className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
        >
          {exportError}
        </p>
      ) : null}

      <section aria-label="选题简报核心指标" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            核心指标摘要（7 要素 · 4 列）
          </h2>
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            统计当前工作区选题简报队列与四源证据齐备情况；未关联或未测项不伪造数值。
          </p>
        </div>
        <InlineMetricSummary
          items={metricTiles}
          className="grid grid-cols-1 gap-px md:grid-cols-2 xl:grid-cols-4"
        />
      </section>

      {briefsQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在加载选题简报队列"
          description="正在读取当前工作区简报列表、三源证据齐备度与人工拍板状态。"
        />
      ) : briefsQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(briefsQuery.error)}
          title="选题简报队列读取失败"
          description="无法读取选题简报队列；这不代表没有数据，可能是后端服务暂不可用或请求超时。"
          details={getErrorMessage(briefsQuery.error)}
          onRetry={() => void briefsQuery.refetch()}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,40fr)_minmax(0,60fr)]">
          <aside className="flex min-w-0 flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                  简报队列
                </h2>
                <p className="mt-0.5 tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                  共 {briefs.length} 份 · 当前筛选命中 {filteredBriefs.length} 份
                </p>
              </div>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleNewBrief}
              >
                <Icon icon={Plus} size={14} />
                新建简报
              </Button>
            </div>

            <SelectField
              label="状态筛选"
              value={statusFilter}
              onChange={setStatusFilter}
              options={STATUS_FILTER_OPTIONS}
            />

            {filteredBriefs.length === 0 ? (
              <D10StateBoundary
                state="empty"
                title={
                  briefs.length === 0
                    ? "当前工作区尚无选题简报"
                    : "当前状态筛选下暂无选题简报"
                }
                description={
                  briefs.length === 0
                    ? "可从话题雷达、评论洞察或爆款拆解发起新简报，并在这里完成三源证据核对与人工拍板。"
                    : "可切换状态筛选，或新建一份选题简报开始立项。"
                }
                actionLabel="新建简报"
                onAction={handleNewBrief}
              />
            ) : (
              <ul className="flex max-h-[70vh] flex-col gap-2 overflow-y-auto pr-0.5">
                {filteredBriefs.map(renderQueueItem)}
              </ul>
            )}
          </aside>

          <section className="flex min-w-0 flex-col gap-4 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4">
            {selectedExistingId && briefDetailQuery.isLoading && !selectedBrief ? (
              <D10StateBoundary
                state="loading"
                title="正在读取选题简报详情"
                description="正在加载该简报的字段、三源证据关联与草稿记录。"
              />
            ) : selectedExistingId && briefDetailQuery.isError ? (
              <D10StateBoundary
                state={mapApiErrorToD10State(briefDetailQuery.error)}
                title="选题简报详情读取失败"
                description="无法读取该选题简报详情；这不代表没有数据，可能是简报不存在或后端暂不可用。"
                details={getErrorMessage(briefDetailQuery.error)}
                onRetry={() => void briefDetailQuery.refetch()}
              />
            ) : !selectedBriefId ? (
              <div className="flex flex-col items-start gap-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-4">
                <div className="flex items-center gap-2">
                  <Icon icon={ClipboardList} size={18} />
                  <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                    选题简报结构化编辑器
                  </h2>
                </div>
                <p className="text-[13px] leading-[20px] text-[var(--text-secondary)]">
                  请从左侧简报队列选择一份选题简报，或点击「新建简报」开始填写三源证据与拍板依据。
                </p>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handleNewBrief}
                >
                  <Icon icon={Plus} size={14} />
                  新建简报
                </Button>
              </div>
            ) : (
              renderEditor()
            )}
          </section>
        </div>
      )}
    </>
  );
}
