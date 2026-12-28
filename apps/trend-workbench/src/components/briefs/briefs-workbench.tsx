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
  RefreshCw,
  RotateCcw,
  Save,
  Search,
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
  formatCount,
  getViralClusterId,
  normalizeCountryCode,
  parseBriefQueryPrefill,
} from "@/lib/trend-workbench";
import {
  clearBriefLocalDraft,
  createEmptyBriefFormState,
  isBriefFormDifferent,
  loadBriefLocalDraft,
  mergeBriefPrefillAnchors,
  saveBriefLocalDraft,
  type BriefFormState,
} from "@/lib/machines/briefDraftStorage";
import { PageHeader } from "@/components/ui/page-header";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import {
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

const DISABLED_BUTTON_CLASS =
  "disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)] disabled:border-[var(--border-disabled)] disabled:cursor-not-allowed";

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

const STATUS_FILTER_CAPSULES: readonly Readonly<{
  value: string;
  label: string;
}>[] = [
  { value: "", label: "全部" },
  { value: "draft", label: "草稿" },
  { value: "pending_approval", label: "待确认" },
  { value: "approved", label: "已通过" },
  { value: "converted_to_draft", label: "已生成脚本" },
  { value: "rejected", label: "已退回" },
];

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
  dotColorVar: string;
} {
  switch (status) {
    case "draft":
      return {
        label: "草稿",
        variant: "neutral",
        dotColorVar: "var(--dot-neutral)",
      };
    case "pending_approval":
      return {
        label: "待确认",
        variant: "warning",
        dotColorVar: "var(--dot-warning)",
      };
    case "approved":
      return {
        label: "已通过",
        variant: "info",
        dotColorVar: "var(--dot-info)",
      };
    case "rejected":
      return {
        label: "已退回",
        variant: "danger",
        dotColorVar: "var(--dot-danger)",
      };
    case "converted_to_draft":
      return {
        label: "已生成脚本",
        variant: "success",
        dotColorVar: "var(--dot-healthy)",
      };
    default:
      return {
        label: "未测",
        variant: "neutral",
        dotColorVar: "var(--dot-neutral)",
      };
  }
}

function vocPlatformLabel(value: string | null | undefined): string {
  const raw = (value ?? "").trim();
  if (!raw) return "未测";
  const lower = raw.toLowerCase();
  if (lower.includes("reddit")) return "Reddit";
  if (
    lower.includes("tiktok_shop") ||
    lower.includes("tiktok shop") ||
    lower.includes("tiktok shop 已购评价")
  ) {
    return "TikTok Shop 已购评价";
  }
  return raw;
}

function briefToFormState(brief: BriefItem): BriefFormState {
  const country = normalizeCountryCode(brief.country_code);
  const locale =
    (brief.locale ?? "").trim() || COUNTRY_LOCALE_MAP[country] || "Global";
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
    locale: form.locale || COUNTRY_LOCALE_MAP[form.country_code] || "Global",
    applicable_categories: form.applicable_categories
      .map(normalizeNfc)
      .filter(Boolean),
    marketing_channels: form.marketing_channels
      .map(normalizeNfc)
      .filter(Boolean),
    voc_record_ids: Array.from(
      new Set(form.voc_record_ids.map(normalizeNfc).filter(Boolean)),
    ),
    viral_cluster_id: form.viral_cluster_id.trim() || null,
    trend_signal_summary: form.trend_signal_summary.trim() || null,
    hook_three_seconds: form.hook_three_seconds.trim() || null,
    identity_division: form.identity_division.trim() || null,
    compliance_redlines: parseComplianceRedlines(form.compliance_redlines_text),
    recommended_format: form.recommended_format.trim() || null,
    evidence_grade: form.evidence_grade.trim() || null,
    counterevidence_note: form.counterevidence_note.trim() || null,
    status,
  };
}

function resolveBriefCompleteness(brief: BriefItem): ResolvedCompleteness {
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
  if (!hasVoc) missingLabels.push("用户原声未关联");
  if (!hasViral) missingLabels.push("拍法参考未关联");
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

function resolveFormCompleteness(form: BriefFormState): ResolvedCompleteness {
  const assessed = assessBriefEvidenceCompleteness(form);
  const missingLabels: string[] = [];
  if (!assessed.hasHashtag) missingLabels.push("Hashtag");
  if (!assessed.hasProfile) missingLabels.push("产品档案");
  if (!assessed.hasVoc) missingLabels.push("用户原声");
  if (!assessed.hasViral) missingLabels.push("拍法参考");
  return {
    ...assessed,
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
  if (!raw) return "暂无原句";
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

function SoftCheckboxChip({
  label,
  checked,
  onChange,
  disabled,
  title,
  surface = "subtle",
}: Readonly<{
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  title?: string;
  surface?: "subtle" | "elevated";
}>) {
  return (
    <label
      title={title}
      className={cn(
        "inline-flex min-h-[30px] cursor-pointer select-none items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12px] leading-[18px] font-medium transition-colors duration-[120ms]",
        checked
          ? "bg-[var(--brand-soft)] text-[var(--brand-soft-fg)]"
          : surface === "elevated"
            ? "bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
        disabled
          ? "cursor-not-allowed bg-[var(--bg-disabled)] text-[var(--ink-disabled)] hover:text-[var(--ink-disabled)]"
          : undefined,
      )}
    >
      <input
        type="checkbox"
        className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

export function BriefsWorkbench() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchKey = searchParams ? searchParams.toString() : "";
  const queryClient = useQueryClient();

  const [selectedBriefId, setSelectedBriefId] = useState<string | null>(() => {
    const initial = parseBriefQueryPrefill(searchKey);
    if (initial.briefId) return initial.briefId;
    if (initial.itemId || initial.vocId || initial.viralCluster) {
      return NEW_BRIEF_ID;
    }
    return null;
  });
  const [statusFilter, setStatusFilter] = useState("");
  const [queueSearch, setQueueSearch] = useState("");
  const [formState, setFormState] = useState<BriefFormState>(
    createEmptyBriefFormState,
  );
  const [hasLocalDraft, setHasLocalDraft] = useState(false);
  const [restoredFromLocalDraft, setRestoredFromLocalDraft] = useState(false);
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
  const checkedBareRestoreRef = useRef(false);
  const autoSelectedInitialBriefRef = useRef(false);

  const briefsQuery = useQuery({
    queryKey: ["trend-workbench", "briefs", { limit: 100 }],
    queryFn: () => fetchBriefs({ limit: 100 }),
  });

  const topicItemsQuery = useQuery({
    queryKey: ["topic-radar", "items", "briefs-workbench"],
    queryFn: () => fetchTopicRadarItems({ limit: 500, sort: "priority_desc" }),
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

  const statusCounts = useMemo(() => {
    let draft = 0;
    let pending = 0;
    let approved = 0;
    let converted = 0;
    let rejected = 0;
    for (const brief of briefs) {
      switch (brief.status) {
        case "draft":
          draft += 1;
          break;
        case "pending_approval":
          pending += 1;
          break;
        case "approved":
          approved += 1;
          break;
        case "converted_to_draft":
          converted += 1;
          break;
        case "rejected":
          rejected += 1;
          break;
        default:
          break;
      }
    }
    return {
      draft,
      pending,
      approved,
      converted,
      rejected,
      pendingAndDraft: draft + pending,
      passedTotal: approved + converted,
    };
  }, [briefs]);

  const filteredBriefs = useMemo(() => {
    const query = queueSearch.trim().toLowerCase();
    return briefs.filter((brief) => {
      if (statusFilter && brief.status !== statusFilter) return false;
      if (!query) return true;
      const haystack = [
        brief.title,
        brief.country_code ?? "",
        brief.locale ?? "",
        brief.primary_item_keyword ?? "",
        brief.profile_name ?? "",
        ...(brief.hashtag_keywords ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [briefs, statusFilter, queueSearch]);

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
        record.quote,
        record.text ?? "",
        record.platform,
        record.source,
        record.language ?? "",
        vocPlatformLabel(record.platform || record.source),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [vocRecords, vocFilter]);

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
        label: `${selectedBrief?.profile_name ?? "已关联产品档案"}`,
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
          selectedBrief?.primary_item_keyword ?? "已绑定主 Hashtag"
        }（当前列表未命中）`,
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
        const name = (mechanism.name ?? "").trim() || "拍法参考";
        return { value: id, label: name };
      })
      .filter((option) => option.value.length > 0);
    if (
      formState.viral_cluster_id &&
      !options.some((option) => option.value === formState.viral_cluster_id)
    ) {
      options.push({
        value: formState.viral_cluster_id,
        label: "已选拍法参考（当前列表未命中）",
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
    for (const value of [
      ...MARKETING_CHANNELS,
      ...formState.marketing_channels,
    ]) {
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

  const serverBaselineForm = useMemo<BriefFormState | null>(() => {
    if (selectedBriefId === NEW_BRIEF_ID) {
      return createEmptyBriefFormState();
    }
    if (selectedBrief) {
      return briefToFormState(selectedBrief);
    }
    return null;
  }, [selectedBriefId, selectedBrief]);

  const activeCompleteness = useMemo<ResolvedCompleteness>(() => {
    if (selectedBriefId === NEW_BRIEF_ID) {
      return resolveFormCompleteness(formState);
    }
    if (selectedExistingId) {
      if (
        selectedBrief &&
        loadedBriefKeyRef.current === briefSyncKey(selectedBrief)
      ) {
        return resolveFormCompleteness(formState);
      }
      if (selectedBrief) {
        return resolveBriefCompleteness(selectedBrief);
      }
    }
    return resolveFormCompleteness(createEmptyBriefFormState());
  }, [selectedBriefId, selectedExistingId, selectedBrief, formState]);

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

  // 裸进入 /briefs 时，若本地存在未保存的新建草稿则静默恢复。
  useEffect(() => {
    if (checkedBareRestoreRef.current) return;
    checkedBareRestoreRef.current = true;
    const prefill = parseBriefQueryPrefill(searchKey);
    if (
      prefill.briefId ||
      prefill.itemId ||
      prefill.vocId ||
      prefill.viralCluster
    ) {
      autoSelectedInitialBriefRef.current = true;
      return;
    }
    const storedNew = loadBriefLocalDraft(NEW_BRIEF_ID);
    const empty = createEmptyBriefFormState();
    if (storedNew && isBriefFormDifferent(storedNew.form, empty)) {
      autoSelectedInitialBriefRef.current = true;
      setSelectedBriefId(NEW_BRIEF_ID);
      setFormState(storedNew.form);
      setHasLocalDraft(true);
      setRestoredFromLocalDraft(true);
    }
  }, [searchKey]);

  // 跨页带参进入 /briefs?item_id=...&voc_id=...&viral_cluster=... 时，
  // 保留既有本地草稿文案并智能合并新锚点。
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
    const matchedItem: TopicRadarItem | undefined = prefill.itemId
      ? (topicItemsQuery.data?.items ?? []).find(
          (item) => item.id === prefill.itemId,
        )
      : undefined;
    const existingLocal = loadBriefLocalDraft(NEW_BRIEF_ID);
    const emptyForm = createEmptyBriefFormState();
    const baseForm = existingLocal ? existingLocal.form : emptyForm;
    const nextForm = mergeBriefPrefillAnchors(
      baseForm,
      prefill,
      matchedItem,
      profilesQuery.data ?? [],
    );
    loadedBriefKeyRef.current = null;
    setSelectedBriefId(NEW_BRIEF_ID);
    setFormState(nextForm);
    const differs = isBriefFormDifferent(nextForm, emptyForm);
    if (differs) {
      saveBriefLocalDraft(NEW_BRIEF_ID, nextForm);
    }
    setHasLocalDraft(differs);
    setRestoredFromLocalDraft(Boolean(existingLocal));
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
    const serverForm = briefToFormState(detailBrief);
    const stored = loadBriefLocalDraft(detailBrief.id);
    if (
      stored &&
      detailBrief.status !== "converted_to_draft" &&
      isBriefFormDifferent(stored.form, serverForm)
    ) {
      setFormState(stored.form);
      setHasLocalDraft(true);
      setRestoredFromLocalDraft(true);
    } else {
      setFormState(serverForm);
      setHasLocalDraft(false);
      setRestoredFromLocalDraft(false);
    }
    setFeedback(null);
    setErrorText(null);
  }, [selectedExistingId, briefDetailQuery.data]);

  const isConverted = selectedBrief?.status === "converted_to_draft";

  // 实时镜像本地草稿到 localStorage，防止跨页查阅时误丢文案。
  useEffect(() => {
    if (!selectedBriefId || !serverBaselineForm || isConverted) return;
    const differs = isBriefFormDifferent(formState, serverBaselineForm);
    if (differs) {
      saveBriefLocalDraft(selectedBriefId, formState);
      setHasLocalDraft(true);
    } else {
      clearBriefLocalDraft(selectedBriefId);
      setHasLocalDraft(false);
      setRestoredFromLocalDraft(false);
    }
  }, [selectedBriefId, serverBaselineForm, formState, isConverted]);

  const saveMutation = useMutation({
    mutationFn: (input: { id: string | null; payload: BriefPayload }) =>
      input.id ? updateBrief(input.id, input.payload) : createBrief(input.payload),
    onSuccess: (res, input) => {
      if (!input.id) {
        clearBriefLocalDraft(NEW_BRIEF_ID);
      }
      clearBriefLocalDraft(res.brief.id);
      loadedBriefKeyRef.current = briefSyncKey(res.brief);
      setSelectedBriefId(res.brief.id);
      setFormState(briefToFormState(res.brief));
      setHasLocalDraft(false);
      setRestoredFromLocalDraft(false);
      queryClient.setQueryData<BriefDetailResponse>(
        ["trend-workbench", "brief", res.brief.id],
        res,
      );
      setFeedback(
        input.payload.status === "pending_approval"
          ? "已保存并提交确认，等待确认通过"
          : "已保存选题单草稿",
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
        rejection_reason: input.reason.trim() || "退回补充内容",
      }),
    onSuccess: (res) => {
      clearBriefLocalDraft(res.brief.id);
      loadedBriefKeyRef.current = briefSyncKey(res.brief);
      queryClient.setQueryData<BriefDetailResponse>(
        ["trend-workbench", "brief", res.brief.id],
        res,
      );
      setFormState((previous) => ({
        ...previous,
        status: res.brief.status,
      }));
      setHasLocalDraft(false);
      setRestoredFromLocalDraft(false);
      setShowRejectPanel(false);
      setRejectionReason("");
      setFeedback("已退回修改，补充后可重新保存草稿或提交确认");
      setErrorText(null);
      invalidateBriefQueries(res.brief.id);
    },
    onError: (error) => {
      setErrorText(`退回失败：${getErrorMessage(error)}`);
      setFeedback(null);
    },
  });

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
        `已导出选题单（${formatByteSize(outcome.byteLength)}）`,
      );
    } catch (error) {
      setExportError(`导出失败：${getErrorMessage(error)}`);
    } finally {
      setExportingFormat(null);
    }
  }

  function handleNewBrief(): void {
    clearBriefLocalDraft(NEW_BRIEF_ID);
    loadedBriefKeyRef.current = null;
    setSelectedBriefId(NEW_BRIEF_ID);
    setFormState(createEmptyBriefFormState());
    setHasLocalDraft(false);
    setRestoredFromLocalDraft(false);
    setHashtagFilter("");
    setVocFilter("");
    setFeedback(null);
    setErrorText(null);
    setExportFeedback(null);
    setExportError(null);
    setShowRejectPanel(false);
    setRejectionReason("");
  }

  const handleSelectBrief = useCallback((brief: BriefItem): void => {
    loadedBriefKeyRef.current = briefSyncKey(brief);
    setSelectedBriefId(brief.id);
    const serverForm = briefToFormState(brief);
    const stored = loadBriefLocalDraft(brief.id);
    if (
      stored &&
      brief.status !== "converted_to_draft" &&
      isBriefFormDifferent(stored.form, serverForm)
    ) {
      setFormState(stored.form);
      setHasLocalDraft(true);
      setRestoredFromLocalDraft(true);
    } else {
      setFormState(serverForm);
      setHasLocalDraft(false);
      setRestoredFromLocalDraft(false);
    }
    setFeedback(null);
    setErrorText(null);
    setExportFeedback(null);
    setExportError(null);
    setShowRejectPanel(false);
    setRejectionReason("");
  }, []);

  // 裸进入 /briefs 且无本地未保存新草稿时，自动选中列表首份真实选题单，避免右侧空洞。
  useEffect(() => {
    if (!checkedBareRestoreRef.current) return;
    if (autoSelectedInitialBriefRef.current) return;
    if (selectedBriefId !== null) {
      autoSelectedInitialBriefRef.current = true;
      return;
    }
    const prefill = parseBriefQueryPrefill(searchKey);
    if (
      prefill.briefId ||
      prefill.itemId ||
      prefill.vocId ||
      prefill.viralCluster
    ) {
      autoSelectedInitialBriefRef.current = true;
      return;
    }
    const storedNew = loadBriefLocalDraft(NEW_BRIEF_ID);
    if (
      storedNew &&
      isBriefFormDifferent(storedNew.form, createEmptyBriefFormState())
    ) {
      autoSelectedInitialBriefRef.current = true;
      return;
    }
    if (briefs.length === 0) return;
    const firstBrief = filteredBriefs[0] ?? briefs[0];
    if (!firstBrief) return;
    autoSelectedInitialBriefRef.current = true;
    handleSelectBrief(firstBrief);
  }, [selectedBriefId, searchKey, briefs, filteredBriefs, handleSelectBrief]);

  function handleResetLocalDraft(): void {
    if (!selectedBriefId) return;
    clearBriefLocalDraft(selectedBriefId);
    if (selectedBriefId === NEW_BRIEF_ID) {
      setFormState(createEmptyBriefFormState());
    } else if (selectedBrief) {
      setFormState(briefToFormState(selectedBrief));
    }
    setHasLocalDraft(false);
    setRestoredFromLocalDraft(false);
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
          ? normalizeCountryCode(profile.country_code ?? profile.target_locale)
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
          ? item.locale || COUNTRY_LOCALE_MAP[nextCountry] || "Global"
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
      const nextHashtags = toggleStringValue(previous.hashtag_ids, itemId);
      const nextPrimary =
        previous.primary_item_id === itemId && !nextHashtags.includes(itemId)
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
      voc_record_ids: toggleStringValue(previous.voc_record_ids, vocId),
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
      setErrorText("请填写选题标题后再保存");
      return;
    }
    if (isConverted) {
      setErrorText(
        "该选题单已通过并生成脚本，不能再按草稿保存；请前往脚本草稿查看",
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
      setErrorText("请填写选题标题后再提交确认");
      return;
    }
    if (isConverted) {
      setErrorText(
        "该选题单已通过并生成脚本，不能重复提交确认；请前往脚本草稿查看",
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
      setErrorText("请先填写选题标题，再确认通过");
      return;
    }
    if (isConverted) {
      setErrorText("该选题单已通过并生成脚本，不能重复确认");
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
        setErrorText("未能获取选题单编号，无法确认通过");
        return;
      }
      const outcome = await approveMutation.mutateAsync(briefId);
      clearBriefLocalDraft(NEW_BRIEF_ID);
      clearBriefLocalDraft(briefId);
      setHasLocalDraft(false);
      setRestoredFromLocalDraft(false);
      invalidateBriefQueries(briefId);
      void queryClient.invalidateQueries({
        queryKey: ["trend-workbench", "drafts"],
      });
      if (outcome.draft?.id) {
        router.push(`/drafts?draft_id=${encodeURIComponent(outcome.draft.id)}`);
      } else {
        setFeedback("已确认通过，但未返回脚本编号，请前往脚本草稿页查看");
      }
    } catch (error) {
      setErrorText(`确认通过失败：${getErrorMessage(error)}`);
      setFeedback(null);
    }
  }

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
      brief.draft_count ?? brief.draft_ids?.length ?? brief.drafts?.length ?? 0;

    return (
      <li
        key={brief.id}
        className="border-b border-[var(--border-subtle)] last:border-b-0"
      >
        <button
          type="button"
          onClick={() => handleSelectBrief(brief)}
          aria-current={isSelected ? "true" : undefined}
          className={cn(
            "flex w-full items-start gap-2.5 px-3 py-3 text-left transition-colors duration-[120ms]",
            isSelected
              ? "rounded-[8px] bg-[var(--sidebar-active-bg)]"
              : "bg-transparent hover:bg-[var(--bg-subtle)]",
          )}
        >
          <span
            aria-hidden="true"
            className="status-dot mt-1.5"
            style={{ backgroundColor: statusMeta.dotColorVar }}
          />
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex items-start justify-between gap-2">
              <span className="min-w-0 text-[13px] leading-[19px] font-semibold text-[var(--text-primary)]">
                {brief.title || "未命名选题单"}
              </span>
              <span className="shrink-0 text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
                {statusMeta.label}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-1.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
              <span>{brief.country_code || "Global"}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-[var(--text-secondary)]">
                {hashtagDisplayLabel(primaryKeyword)}
              </span>
            </span>
            <span className="flex flex-wrap items-center justify-between gap-2 text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
              <span>已生成 {draftCount} 份脚本</span>
              <span
                className={cn(
                  "font-medium",
                  completeness.readyCount >= completeness.totalCount
                    ? "text-[var(--success-fg)]"
                    : "text-[var(--warning-fg)]",
                )}
              >
                资料齐备 {completeness.readyCount}/{completeness.totalCount}
              </span>
            </span>
          </span>
        </button>
      </li>
    );
  }

  function renderTopicItemsSection(): ReactNode {
    if (topicItemsQuery.isLoading) {
      return (
        <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
          正在读取标签词表...
        </p>
      );
    }
    if (topicItemsQuery.isError) {
      return (
        <D10StateBoundary
          state={mapApiErrorToD10State(topicItemsQuery.error)}
          title="标签词表读取失败"
          description="无法读取标签词表；这不代表没有数据，仍可选择已关联的 Hashtag。"
          details={getErrorMessage(topicItemsQuery.error)}
          onRetry={() => void topicItemsQuery.refetch()}
        />
      );
    }
    if (sortedTopicItems.length === 0) {
      return (
        <D10StateBoundary
          state="empty"
          title="标签词表暂无可用 Hashtag"
          description="请先在 Hashtag 词库添加词条，或保留已绑定的主 Hashtag。"
        />
      );
    }
    return (
      <>
        {filteredTopicItems.length > visibleTopicItems.length ? (
          <p className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
            匹配 {filteredTopicItems.length} 条，当前展示前{" "}
            {visibleTopicItems.length} 条，可输入关键词缩小范围
          </p>
        ) : null}
        <div className="flex max-h-56 flex-wrap gap-1.5 overflow-y-auto rounded-[10px] bg-[var(--bg-subtle)] p-2.5">
          {missingSelectedHashtagIds.map((id) => (
            <SoftCheckboxChip
              key={`fallback-hashtag-${id}`}
              label="已绑定 Hashtag（当前词表未命中）"
              checked
              surface="elevated"
              onChange={() => handleToggleHashtag(id)}
              title="该 Hashtag 不在当前词表中，仍保留已绑定引用"
            />
          ))}
          {visibleTopicItems.map((item) => {
            const label = `${formatHashtag(
              item.hashtag_display ?? item.keyword,
            )} · ${resolveCountry(item)} · ${resolveUsagePriority(item)}`;
            return (
              <SoftCheckboxChip
                key={item.id}
                label={label}
                surface="elevated"
                title={item.meaning_zh ?? item.keyword}
                checked={formState.hashtag_ids.includes(item.id)}
                onChange={() => handleToggleHashtag(item.id)}
              />
            );
          })}
          {visibleTopicItems.length === 0 ? (
            <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              当前筛选下没有匹配 Hashtag，请调整关键词或清空筛选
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
          正在读取用户原声...
        </p>
      );
    }
    if (vocQuery.isError) {
      return (
        <D10StateBoundary
          state={mapApiErrorToD10State(vocQuery.error)}
          title="用户原声读取失败"
          description="无法读取用户原声记录；这不代表没有数据，可稍后重试读取。"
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
          title="暂无可用用户原声"
          description="用户原声尚未接入或当前工作区暂无可用记录；仍可保留已引用的原声。"
        />
      );
    }
    return (
      <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto rounded-[10px] bg-[var(--bg-subtle)] p-2.5">
        {missingSelectedVocIds.map((id) => (
          <SoftCheckboxChip
            key={`fallback-voc-${id}`}
            label="已引用的原声（当前列表未命中）"
            checked
            surface="elevated"
            onChange={() => handleToggleVoc(id)}
          />
        ))}
        {filteredVocRecords.map((record) => (
          <SoftCheckboxChip
            key={record.canonical_id}
            checked={formState.voc_record_ids.includes(record.canonical_id)}
            surface="elevated"
            onChange={() => handleToggleVoc(record.canonical_id)}
            title={record.quote}
            label={
              <span className="flex max-w-[420px] flex-col items-start gap-0.5 text-left">
                <span className="text-[11px] leading-[16px] font-semibold text-[var(--text-secondary)]">
                  {vocPlatformLabel(record.platform || record.source)}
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
            当前筛选下没有匹配原声，请调整关键词或清空筛选
          </p>
        ) : null}
      </div>
    );
  }

  function renderEditor(): ReactNode {
    const editorStatusMeta = briefStatusMeta(
      selectedBrief?.status ?? formState.status,
    );
    return (
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="min-w-0 text-[17px] leading-[24px] font-semibold text-[var(--text-primary)]">
              {selectedBrief
                ? selectedBrief.title || "未命名选题单"
                : "新建选题单"}
            </h2>
            <StatusBadge
              variant={editorStatusMeta.variant}
              className="border-0 py-0.5"
            >
              {editorStatusMeta.label}
            </StatusBadge>
          </div>
          <span className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
            素材齐备 {activeCompleteness.readyCount}/
            {activeCompleteness.totalCount} 项
          </span>
        </div>

        {hasLocalDraft && !isConverted ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--bg-subtle)] px-3.5 py-2 text-[12px] leading-[18px] text-[var(--text-secondary)]"
          >
            <span className="inline-flex items-center gap-2">
              <span
                aria-hidden="true"
                className="status-dot"
                style={{ backgroundColor: "var(--dot-info)" }}
              />
              <span>
                本地草稿已自动保存
                {restoredFromLocalDraft ? "（已保留未保存内容）" : ""}
              </span>
            </span>
            <Button
              type="button"
              variant="tertiary"
              size="sm"
              onClick={handleResetLocalDraft}
              disabled={busy}
              className={DISABLED_BUTTON_CLASS}
            >
              <Icon icon={RotateCcw} size={13} />
              {selectedBrief ? "恢复默认" : "清空"}
            </Button>
          </div>
        ) : null}

        {isConverted ? (
          <p className="rounded-[10px] bg-[var(--success-bg)] px-3.5 py-2.5 text-[12px] leading-[18px] text-[var(--success-fg)]">
            该选题单已确认通过并生成脚本，不能重复确认或再次修改；请前往脚本草稿继续审校与定稿。
          </p>
        ) : null}

        {selectedBrief?.status === "rejected" &&
        selectedBrief.rejection_reason ? (
          <p className="rounded-[10px] bg-[var(--warning-bg)] px-3.5 py-2.5 text-[12px] leading-[18px] text-[var(--warning-fg)]">
            退回原因：{selectedBrief.rejection_reason}
            。补充后可重新保存草稿或提交确认。
          </p>
        ) : null}

        <section
          aria-label="关联标签与目标市场"
          className="flex flex-col gap-3.5"
        >
          <h3 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            关联标签与目标市场
          </h3>
          <InputField
            label="选题标题"
            value={formState.title}
            placeholder="例如：#Milchpumpe 德国吸奶器夜间使用痛点选题"
            onChange={(event) =>
              setFormState((previous) => ({
                ...previous,
                title: event.target.value,
              }))
            }
          />
          <div className="grid gap-3 md:grid-cols-2">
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
              hint="优先展示重点词条，选择后自动加入关联 Hashtags"
            />
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
                关联 Hashtags（多选）
              </p>
              <span className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                已选 {formState.hashtag_ids.length} 个
              </span>
            </div>
            <InputField
              label="筛选 Hashtags"
              value={hashtagFilter}
              placeholder="输入关键词、国家、品类或优先级筛选"
              onChange={(event) => setHashtagFilter(event.target.value)}
            />
            {renderTopicItemsSection()}
          </div>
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
                <SoftCheckboxChip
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
                <SoftCheckboxChip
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
          aria-label="核心痛点与前 3 秒拍法"
          className="flex flex-col gap-3.5 border-t border-[var(--border-subtle)] pt-5"
        >
          <h3 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            核心痛点与前 3 秒拍法
          </h3>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
                引用用户原声（多选）
              </p>
              <span className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                已选 {formState.voc_record_ids.length} 条
              </span>
            </div>
            <InputField
              label="筛选用户原声"
              value={vocFilter}
              placeholder="输入原声关键词或平台筛选"
              onChange={(event) => setVocFilter(event.target.value)}
            />
            {renderVocSection()}
          </div>
          <SelectField
            label="爆款拍法参考"
            value={formState.viral_cluster_id}
            onChange={(value) =>
              setFormState((previous) => ({
                ...previous,
                viral_cluster_id: value,
              }))
            }
            options={viralClusterOptions}
            placeholder="未选择拍法参考"
            hint={
              mechanisms.length > 0
                ? `共 ${mechanisms.length} 个拍法参考，可选择最贴近的一条用于前 3 秒设计`
                : "暂无可选拍法参考"
            }
          />
          {viralsQuery.isError ? (
            <div className="flex flex-wrap items-center gap-2 text-[12px] leading-[18px] text-[var(--danger-fg)]">
              <span>
                拍法参考读取失败（这不代表没有数据）：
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
            label="核心痛点与热度信号"
            value={formState.trend_signal_summary}
            placeholder="写下用户最集中的痛点，以及近期热度上升的信号"
            onChange={(event) =>
              setFormState((previous) => ({
                ...previous,
                trend_signal_summary: event.target.value,
              }))
            }
            rows={3}
          />
          <TextareaField
            label="前 3 秒怎么拍"
            value={formState.hook_three_seconds}
            placeholder="说明前 3 秒如何用真实场景抓住注意力，不引用未经交叉校对的整体情绪占比"
            onChange={(event) =>
              setFormState((previous) => ({
                ...previous,
                hook_three_seconds: event.target.value,
              }))
            }
            rows={3}
          />
          <details className="pt-1">
            <summary className="cursor-pointer text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
              更多说明（可选）
            </summary>
            <div className="mt-3 flex flex-col gap-3">
              <InputField
                label="建议时长"
                value={formState.recommended_format}
                placeholder="例如：30 秒竖屏口播 + 字幕"
                onChange={(event) =>
                  setFormState((previous) => ({
                    ...previous,
                    recommended_format: event.target.value,
                  }))
                }
              />
              <TextareaField
                label="合规提醒"
                value={formState.compliance_redlines_text}
                placeholder="每行或逗号分隔一条提醒"
                hint="默认提醒包含不引用未经交叉校对的整体情绪占比、非医疗产品不得宣称疗效、清晰展示当地广告合作标识"
                onChange={(event) =>
                  setFormState((previous) => ({
                    ...previous,
                    compliance_redlines_text: event.target.value,
                  }))
                }
                rows={4}
              />
              <TextareaField
                label="反证与限制"
                value={formState.counterevidence_note}
                placeholder="写明反证、样本不足或不可外推的限制"
                onChange={(event) =>
                  setFormState((previous) => ({
                    ...previous,
                    counterevidence_note: event.target.value,
                  }))
                }
                rows={3}
              />
            </div>
          </details>
        </section>

        <section
          aria-label="达人稿与官方稿分工"
          className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-5"
        >
          <h3 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            达人稿与官方稿分工
          </h3>
          <TextareaField
            label="达人稿与官方稿分工"
            value={formState.identity_division}
            placeholder="说明达人稿（第一人称真实体验）与品牌官方稿（专业解答与安全说明）各自说什么"
            onChange={(event) =>
              setFormState((previous) => ({
                ...previous,
                identity_division: event.target.value,
              }))
            }
            rows={4}
          />
        </section>

        <div className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-4">
          {feedback ? (
            <p
              role="status"
              className="tabular-nums rounded-[10px] bg-[var(--success-bg)] px-3.5 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
            >
              {feedback}
            </p>
          ) : null}
          {errorText ? (
            <p
              role="alert"
              className="tabular-nums rounded-[10px] bg-[var(--danger-bg)] px-3.5 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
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
              className={DISABLED_BUTTON_CLASS}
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
              className={DISABLED_BUTTON_CLASS}
            >
              <Icon icon={Send} size={14} />
              提交确认
            </Button>
            {canShowReject ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setShowRejectPanel((previous) => !previous)}
                disabled={busy || isConverted}
                className={DISABLED_BUTTON_CLASS}
              >
                <Icon icon={Undo2} size={14} />
                退回修改
              </Button>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleExportBrief("md")}
              disabled={!selectedExistingId || exportingFormat !== null}
              title={
                !selectedExistingId
                  ? "请先从左侧选题列表选择一份已保存的选题单"
                  : undefined
              }
              className={DISABLED_BUTTON_CLASS}
            >
              <Icon icon={Download} size={14} />
              {exportingFormat === "md" ? "正在导出" : "导出选题单"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleExportBrief("json")}
              disabled={!selectedExistingId || exportingFormat !== null}
              title={
                !selectedExistingId
                  ? "请先从左侧选题列表选择一份已保存的选题单"
                  : undefined
              }
              className={DISABLED_BUTTON_CLASS}
            >
              <Icon icon={Download} size={14} />
              {exportingFormat === "json" ? "正在导出 JSON" : "导出 JSON"}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              className={cn("ml-auto", DISABLED_BUTTON_CLASS)}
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
                ? "正在确认通过"
                : "确认通过并生成脚本"}
            </Button>
          </div>
          {!formState.title.trim() ? (
            <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              填写选题标题后即可保存草稿或确认通过并生成脚本。
            </p>
          ) : null}
          {showRejectPanel && canShowReject ? (
            <div className="flex flex-col gap-2 rounded-[10px] bg-[var(--bg-subtle)] p-3">
              <TextareaField
                label="退回原因"
                value={rejectionReason}
                placeholder="请写明需要补充的内容，例如：补充用户原声或关联目标国家产品档案"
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
                  className={DISABLED_BUTTON_CLASS}
                >
                  {rejectMutation.isPending ? "正在退回" : "确认退回"}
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
                  className={DISABLED_BUTTON_CLASS}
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

  const completenessHint =
    activeCompleteness.missingLabels.length === 0
      ? ""
      : `缺 ${activeCompleteness.missingLabels.slice(0, 2).join("、")}${
          activeCompleteness.missingLabels.length > 2 ? "等" : ""
        }`;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="选题单"
        subtitle="把选词、痛点和拍法整理成一页可确认的拍摄方案"
        actions={
          <div className="flex flex-wrap items-center gap-2">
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
                查看脚本草稿
              </Button>
            ) : null}
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleNewBrief}
            >
              + 新建选题单
            </Button>
          </div>
        }
      />

      {exportFeedback ? (
        <p
          role="status"
          className="tabular-nums rounded-[10px] bg-[var(--success-bg)] px-3.5 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
        >
          {exportFeedback}
        </p>
      ) : null}
      {exportError ? (
        <p
          role="alert"
          className="tabular-nums rounded-[10px] bg-[var(--danger-bg)] px-3.5 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
        >
          {exportError}
        </p>
      ) : null}

      {briefsQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在加载选题单"
          description="正在读取当前工作区的选题单列表。"
        />
      ) : briefsQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(briefsQuery.error)}
          title="选题单列表读取失败"
          description="无法读取选题单列表；这不代表没有数据，可能是后端服务暂不可用或请求超时。"
          details={getErrorMessage(briefsQuery.error)}
          onRetry={() => void briefsQuery.refetch()}
        />
      ) : (
        <>
          <section
            data-testid="briefs-summary-strip"
            aria-label="选题单统计摘要"
            className="flex min-h-[36px] flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-1 text-[12px] leading-[18px]"
          >
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="status-dot bg-[var(--dot-brand)]"
                />
                <span>
                  选题单总数{" "}
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {briefs.length}
                  </strong>{" "}
                  份
                </span>
              </span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">
                ·
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="status-dot bg-[var(--dot-healthy)]"
                />
                <span>
                  已通过/已生成{" "}
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {statusCounts.passedTotal}
                  </strong>
                </span>
              </span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">
                ·
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="status-dot bg-[var(--dot-warning)]"
                />
                <span>
                  待确认与草稿队列{" "}
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {statusCounts.pendingAndDraft}
                  </strong>
                  （待确认 {statusCounts.pending} / 草稿 {statusCounts.draft}）
                </span>
              </span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">
                ·
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="status-dot bg-[var(--dot-danger)]"
                />
                <span>
                  已退回{" "}
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {statusCounts.rejected}
                  </strong>
                </span>
              </span>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 tabular-nums text-[var(--text-secondary)]">
              <span>当前选题素材齐备度：</span>
              {selectedBriefId !== null ? (
                <span className="font-semibold text-[var(--text-primary)]">
                  {activeCompleteness.readyCount} /{" "}
                  {activeCompleteness.totalCount} 项
                  {completenessHint ? (
                    <span className="ml-1 font-normal text-[var(--warning-fg)]">
                      （{completenessHint}）
                    </span>
                  ) : null}
                </span>
              ) : (
                <span className="text-[var(--text-muted)]">
                  未选择（0 / 4 项）
                </span>
              )}
            </span>
          </section>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,36fr)_minmax(0,64fr)]">
            <aside
              aria-label="选题单列表"
              className="flex min-w-0 flex-col gap-3.5 rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-4"
            >
              <div>
                <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                  选题列表
                </h2>
                <p className="mt-0.5 tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                  共 {briefs.length} 份 · 当前显示 {filteredBriefs.length} 份
                </p>
              </div>

              <div className="relative">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[var(--text-muted)]"
                >
                  <Icon icon={Search} size={14} />
                </span>
                <input
                  type="search"
                  value={queueSearch}
                  aria-label="搜索选题标题或市场"
                  placeholder="搜索选题标题或市场"
                  onChange={(event) => setQueueSearch(event.target.value)}
                  className="min-h-[36px] w-full rounded-[9999px] border-0 bg-[var(--bg-search-pill)] py-1.5 pr-3.5 pl-9 text-[13px] leading-[20px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
              </div>

              <div
                role="group"
                aria-label="状态筛选"
                className="flex flex-wrap items-center gap-1.5"
              >
                {STATUS_FILTER_CAPSULES.map((option) => {
                  const active = statusFilter === option.value;
                  return (
                    <button
                      key={option.value || "all"}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setStatusFilter(option.value)}
                      className={cn(
                        "inline-flex items-center rounded-[9999px] px-3 py-1 text-[12px] leading-[18px] font-medium transition-colors duration-[120ms]",
                        active
                          ? "bg-[var(--brand-soft)] text-[var(--brand-soft-fg)]"
                          : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                      )}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>

              {filteredBriefs.length === 0 ? (
                <D10StateBoundary
                  state="empty"
                  className="border-0 bg-[var(--bg-subtle)]"
                  title={
                    briefs.length === 0
                      ? "当前工作区还没有选题单"
                      : "当前筛选下暂无选题单"
                  }
                  description={
                    briefs.length === 0
                      ? "可以从用户痛点原声或热门视频拍法参考发起新选题单，在这里整理后确认通过。"
                      : "可切换状态筛选或清空搜索词，或点击右上角按钮新建一份选题单。"
                  }
                  actionLabel={
                    statusFilter || queueSearch.trim() ? "清空筛选" : undefined
                  }
                  onAction={
                    statusFilter || queueSearch.trim()
                      ? () => {
                          setStatusFilter("");
                          setQueueSearch("");
                        }
                      : undefined
                  }
                />
              ) : (
                <ul className="flex max-h-[68vh] flex-col overflow-y-auto pr-0.5">
                  {filteredBriefs.map(renderQueueItem)}
                </ul>
              )}
            </aside>

            <section className="flex min-w-0 flex-col gap-4 rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-5">
              {selectedExistingId &&
              briefDetailQuery.isLoading &&
              !selectedBrief ? (
                <D10StateBoundary
                  state="loading"
                  title="正在加载选题单"
                  description="正在读取这份选题单的内容与关联信息。"
                />
              ) : selectedExistingId && briefDetailQuery.isError ? (
                <D10StateBoundary
                  state={mapApiErrorToD10State(briefDetailQuery.error)}
                  title="选题单详情读取失败"
                  description="无法读取这份选题单；这不代表没有数据，可能是选题单不存在或后端暂不可用。"
                  details={getErrorMessage(briefDetailQuery.error)}
                  onRetry={() => void briefDetailQuery.refetch()}
                />
              ) : !selectedBriefId ? (
                <div className="flex flex-col items-start gap-3 rounded-[12px] bg-[var(--bg-subtle)] p-5">
                  <div className="flex items-center gap-2">
                    <Icon icon={ClipboardList} size={18} />
                    <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      选题单编辑器
                    </h2>
                  </div>
                  <p className="text-[13px] leading-[20px] text-[var(--text-secondary)]">
                    请从左侧选题列表选择一份选题单，或点击右上角「+ 新建选题单」开始填写。
                  </p>
                </div>
              ) : (
                renderEditor()
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
