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
  Copy,
  Download,
  Lock,
  RefreshCw,
  Save,
} from "lucide-react";
import {
  downloadDraftExport,
  fetchDraft,
  fetchDrafts,
  lockDraft,
  regenerateDraft,
  updateDraft,
  type BriefItem,
  type DraftApprovalChecklistItem,
  type DraftDetailResponse,
  type DraftDisclosureCheck,
  type DraftExportFormat,
  type DraftFactAnchor,
  type DraftIdentityScript,
  type DraftItem,
  type DraftUpdatePayload,
  type ViralMechanismCluster,
  type VocRecord,
} from "@/lib/api/trend-workbench";
import type { TopicRadarProfile } from "@/lib/api/topic-radar";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import {
  buildDraftsMetricTiles,
  formatCount,
  getDraftCheckId,
  isDraftReadyToLock,
  normalizeCountryCode,
  parseDraftQueryPrefill,
  resolveCountryDisclosure,
} from "@/lib/trend-workbench";
import { formatTimestamp, truncateIdentifier } from "@/lib/format";
import { normalizeNfc } from "@/lib/topic-radar";
import { PageHeader } from "@/components/ui/page-header";
import {
  BoundaryStrip,
  type BoundaryStripItem,
} from "@/components/ui/boundary-strip";
import { InlineMetricSummary } from "@/components/ui/inline-metric-summary";
import {
  HorizontalTabs,
  type HorizontalTabItem,
} from "@/components/ui/horizontal-tabs";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { TextareaField } from "@/components/ui/form-controls";
import {
  StatusBadge,
  type StatusBadgeVariant,
} from "@/components/ui/status-badge";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

type ToneVariant = Exclude<StatusBadgeVariant, "numeric">;
type ViewMode = "compare" | "koc" | "official";
type CopyState = "idle" | "copied" | "failed";
type ScriptSegmentKey = "hook_00_03s" | "body_03_20s" | "cta_20_30s";

type DraftDetailExtra = Readonly<{
  brief?: BriefItem | null;
  profile?: TopicRadarProfile | null;
  voc_records?: VocRecord[];
  viral_cluster?: ViralMechanismCluster | null;
}>;

type ProfileLexicon = Readonly<{
  name: string | null;
  audience: string[];
  painPoints: string[];
  scenarios: string[];
  sellingPoints: string[];
  attributes: string[];
}>;

type LinkedHashtagRow = Readonly<{
  key: string;
  hashtag: string;
  priority: string | null;
  heat: number | null;
  country: string | null;
}>;

const DRAFT_VIEW_TABS: readonly HorizontalTabItem[] = [
  { id: "compare", label: "双身份 1:1 并排对比" },
  { id: "koc", label: "素人测评号单栏深编" },
  { id: "official", label: "品牌官方号单栏深编" },
];

function draftStatusMeta(status: string | null | undefined): {
  label: string;
  variant: ToneVariant;
} {
  if (status === "locked") return { label: "已锁稿", variant: "success" };
  if (status === "pending_signoff") {
    return { label: "待签认", variant: "warning" };
  }
  return {
    label: status && status.trim().length > 0 ? status : "未测",
    variant: "neutral",
  };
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

function readStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string" && entry.trim().length > 0) {
      result.push(entry.trim());
    }
  }
  return result;
}

function readRecordString(
  record: Record<string, unknown> | null | undefined,
  key: string,
): string | null {
  if (!record) return null;
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function parseEmbeddedHashtagText(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of raw.split(/[\s,，;；]+/)) {
    const cleaned = normalizeNfc(token).replace(/^#+\s*/, "").trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(`#${cleaned}`);
  }
  return result;
}

function draftSyncKey(draft: DraftItem): string {
  return `${draft.id}:${draft.version ?? 0}:${draft.updated_at ?? ""}:${
    draft.status ?? ""
  }`;
}

function resolveCheckLabel(check: DraftDisclosureCheck): string {
  if (typeof check.label === "string" && check.label.trim().length > 0) {
    return check.label.trim();
  }
  if (typeof check.name === "string" && check.name.trim().length > 0) {
    return check.name.trim();
  }
  const labelZh = check.label_zh;
  if (typeof labelZh === "string" && labelZh.trim().length > 0) {
    return labelZh.trim();
  }
  return getDraftCheckId(check) || "披露隔离检查";
}

function resolveAnchorLabel(anchor: DraftFactAnchor): string {
  if (
    typeof anchor.label_zh === "string" &&
    anchor.label_zh.trim().length > 0
  ) {
    return anchor.label_zh.trim();
  }
  if (typeof anchor.field === "string" && anchor.field.trim().length > 0) {
    return anchor.field.trim();
  }
  return anchor.anchor_id || "事实锚点";
}

function resolveSourceTypeLabel(sourceType: string | undefined): string {
  switch (sourceType) {
    case "product_profile_native_lexicon":
      return "产品档案原生词素";
    case "brief_hashtag_reference":
      return "简报 Hashtag 引用";
    case "brief_reference":
      return "简报引用";
    default:
      return sourceType && sourceType.trim().length > 0
        ? sourceType
        : "未测";
  }
}

function formatAnchorValue(value: DraftFactAnchor["value"]): string {
  if (value === null || value === undefined) return "未测";
  if (Array.isArray(value)) {
    const parts = value
      .map((entry) => String(entry).trim())
      .filter((entry) => entry.length > 0);
    return parts.length > 0 ? parts.join("、") : "未测";
  }
  const text = String(value).trim();
  return text.length > 0 ? text : "未测";
}

function formatByteSize(byteLength: number): string {
  if (!Number.isFinite(byteLength) || byteLength < 0) return "未测";
  if (byteLength < 1024) return `${byteLength} 字节`;
  return `${(byteLength / 1024).toFixed(1)} KB（${byteLength} 字节）`;
}

function buildScriptClipboardText(
  script: DraftIdentityScript,
  hashtags: readonly string[],
): string {
  const hook = script.hook_00_03s?.trim() || "未测";
  const body = script.body_03_20s?.trim() || "未测";
  const cta = script.cta_20_30s?.trim() || "未测";
  const hashtagLine = hashtags.length > 0 ? hashtags.join(" ") : "未关联";
  return [
    `00-03s：${hook}`,
    `03-20s：${body}`,
    `20-30s：${cta}`,
    `嵌入 Hashtag：${hashtagLine}`,
  ].join("\n\n");
}

function resolveProfileLexicon(
  extra: DraftDetailExtra | undefined,
  draft: DraftItem,
  brief: BriefItem | null,
): ProfileLexicon {
  const source = (extra?.profile ?? draft.profile_summary ?? null) as
    | Record<string, unknown>
    | null;
  const name =
    (typeof source?.name === "string" && source.name.trim().length > 0
      ? source.name.trim()
      : null) ??
    draft.profile_name ??
    brief?.profile_name ??
    null;
  if (!source) {
    return {
      name,
      audience: [],
      painPoints: [],
      scenarios: [],
      sellingPoints: [],
      attributes: [],
    };
  }
  return {
    name,
    audience: readStringList(source.audience),
    painPoints: readStringList(source.pain_points ?? source.painPoints),
    scenarios: readStringList(source.scenarios),
    sellingPoints: readStringList(
      source.selling_points ?? source.sellingPoints,
    ),
    attributes: readStringList(
      source.product_attributes ?? source.attributes,
    ),
  };
}

function resolveLinkedHashtags(draft: DraftItem): LinkedHashtagRow[] {
  const rich = Array.isArray(draft.linked_hashtags)
    ? draft.linked_hashtags
    : [];
  const seen = new Set<string>();
  const rows: LinkedHashtagRow[] = [];
  const pushRow = (row: LinkedHashtagRow): void => {
    const normalizedKey = normalizeNfc(row.hashtag).toLowerCase();
    if (!normalizedKey || seen.has(normalizedKey)) return;
    seen.add(normalizedKey);
    rows.push({ ...row, key: normalizedKey });
  };
  for (const entry of rich) {
    const record = entry as Record<string, unknown>;
    const rawKeyword =
      (typeof record.hashtag_display === "string" &&
        record.hashtag_display.trim()) ||
      (typeof record.keyword === "string" && record.keyword.trim()) ||
      "";
    if (!rawKeyword) continue;
    const normalized = normalizeNfc(rawKeyword);
    const hashtag = normalized.startsWith("#") ? normalized : `#${normalized}`;
    const heatRaw = record.heat_score;
    const numericHeat =
      typeof heatRaw === "number"
        ? heatRaw
        : typeof heatRaw === "string"
          ? Number(heatRaw)
          : Number.NaN;
    pushRow({
      key: "",
      hashtag,
      priority:
        typeof record.usage_priority === "string" &&
        record.usage_priority.trim().length > 0
          ? record.usage_priority.trim()
          : null,
      heat: Number.isFinite(numericHeat) ? numericHeat : null,
      country:
        typeof record.country_code === "string" &&
        record.country_code.trim().length > 0
          ? record.country_code.trim()
          : null,
    });
  }
  for (const raw of draft.embedded_hashtags ?? []) {
    const normalized = normalizeNfc(raw);
    if (!normalized) continue;
    const hashtag = normalized.startsWith("#") ? normalized : `#${normalized}`;
    pushRow({
      key: "",
      hashtag,
      priority: null,
      heat: null,
      country: null,
    });
  }
  return rows;
}

export function DraftsWorkbench() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchKey = searchParams ? searchParams.toString() : "";
  const prefill = useMemo(() => parseDraftQueryPrefill(searchKey), [searchKey]);
  const queryClient = useQueryClient();

  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(() =>
    parseDraftQueryPrefill(searchKey).draftId,
  );
  const [viewMode, setViewMode] = useState<ViewMode>("compare");
  const [kocScript, setKocScript] = useState<DraftIdentityScript>({});
  const [officialScript, setOfficialScript] =
    useState<DraftIdentityScript>({});
  const [checklist, setChecklist] = useState<DraftApprovalChecklistItem[]>([]);
  const [embeddedHashtagText, setEmbeddedHashtagText] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] =
    useState<DraftExportFormat | null>(null);
  const [hashtagCopyState, setHashtagCopyState] =
    useState<CopyState>("idle");
  const [kocCopyState, setKocCopyState] = useState<CopyState>("idle");
  const [officialCopyState, setOfficialCopyState] =
    useState<CopyState>("idle");

  const syncedDraftKeyRef = useRef<string | null>(null);
  const appliedUrlDraftIdRef = useRef<string | null>(null);

  const draftsQuery = useQuery({
    queryKey: ["trend-workbench", "drafts", { limit: 100 }],
    queryFn: () => fetchDrafts({ limit: 100 }),
  });

  const draftQuery = useQuery({
    queryKey: ["trend-workbench", "draft", selectedDraftId],
    queryFn: () => {
      if (!selectedDraftId) {
        throw new Error("missing_draft_id");
      }
      return fetchDraft(selectedDraftId);
    },
    enabled: Boolean(selectedDraftId),
  });

  const drafts = useMemo(
    () => draftsQuery.data?.items ?? draftsQuery.data?.drafts ?? [],
    [draftsQuery.data],
  );
  const draft = draftQuery.data?.draft ?? null;
  const detailExtra = draftQuery.data as unknown as
    | DraftDetailExtra
    | undefined;

  useEffect(() => {
    if (!prefill.draftId) return;
    if (appliedUrlDraftIdRef.current === prefill.draftId) return;
    appliedUrlDraftIdRef.current = prefill.draftId;
    setSelectedDraftId(prefill.draftId);
  }, [prefill.draftId]);

  useEffect(() => {
    if (selectedDraftId) return;
    if (drafts.length === 0) return;
    const preferred = prefill.briefId
      ? drafts.find((entry) => entry.brief_id === prefill.briefId)
      : undefined;
    setSelectedDraftId((preferred ?? drafts[0]).id);
  }, [selectedDraftId, prefill.briefId, drafts]);

  const syncLocalFromDraft = useCallback((nextDraft: DraftItem): void => {
    syncedDraftKeyRef.current = draftSyncKey(nextDraft);
    setKocScript({ ...(nextDraft.koc_script ?? {}) });
    setOfficialScript({ ...(nextDraft.official_script ?? {}) });
    setChecklist(
      (nextDraft.approval_checklist ?? []).map((item) => ({ ...item })),
    );
    setEmbeddedHashtagText((nextDraft.embedded_hashtags ?? []).join(" "));
    setKocCopyState("idle");
    setOfficialCopyState("idle");
    setHashtagCopyState("idle");
  }, []);

  useEffect(() => {
    const current = draftQuery.data?.draft;
    if (!current) return;
    const key = draftSyncKey(current);
    if (syncedDraftKeyRef.current === key) return;
    syncLocalFromDraft(current);
  }, [draftQuery.data, syncLocalFromDraft]);

  const activeHashtags = useMemo(
    () => parseEmbeddedHashtagText(embeddedHashtagText),
    [embeddedHashtagText],
  );

  const briefSummary = useMemo(() => {
    if (!draft) return null;
    const raw = (draft as unknown as Record<string, unknown>).brief_summary;
    return raw && typeof raw === "object"
      ? (raw as Record<string, unknown>)
      : null;
  }, [draft]);

  const resolvedBrief = detailExtra?.brief ?? draft?.brief ?? null;

  const lexicon = useMemo(
    () =>
      draft
        ? resolveProfileLexicon(detailExtra, draft, resolvedBrief)
        : null,
    [draft, detailExtra, resolvedBrief],
  );

  const linkedHashtags = useMemo(
    () => (draft ? resolveLinkedHashtags(draft) : []),
    [draft],
  );

  const vocIds = useMemo(() => {
    const ids = new Set<string>();
    for (const id of draft?.voc_record_ids ?? []) {
      if (id.trim()) ids.add(id.trim());
    }
    for (const id of resolvedBrief?.voc_record_ids ?? []) {
      if (id.trim()) ids.add(id.trim());
    }
    for (const id of readStringList(briefSummary?.voc_record_ids)) {
      ids.add(id);
    }
    for (const record of detailExtra?.voc_records ?? []) {
      if (record.canonical_id?.trim()) ids.add(record.canonical_id.trim());
    }
    return Array.from(ids);
  }, [draft, resolvedBrief, briefSummary, detailExtra]);

  const viralClusterId =
    draft?.viral_cluster_id ??
    resolvedBrief?.viral_cluster_id ??
    readRecordString(briefSummary, "viral_cluster_id") ??
    detailExtra?.viral_cluster?.cluster_id ??
    null;

  const briefTitle =
    draft?.brief_title ??
    resolvedBrief?.title ??
    readRecordString(briefSummary, "title") ??
    null;

  const invalidateDraftQueries = useCallback(
    (draftId?: string | null) => {
      void queryClient.invalidateQueries({
        queryKey: ["trend-workbench", "drafts"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["trend-workbench-overview"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["trend-workbench", "overview"],
      });
      if (draftId) {
        void queryClient.invalidateQueries({
          queryKey: ["trend-workbench", "draft", draftId],
        });
      }
    },
    [queryClient],
  );

  const applyDraftDetail = useCallback(
    (next: DraftDetailResponse): void => {
      queryClient.setQueryData<DraftDetailResponse>(
        ["trend-workbench", "draft", next.draft.id],
        (previous) => (previous ? { ...previous, ...next } : next),
      );
      syncLocalFromDraft(next.draft);
    },
    [queryClient, syncLocalFromDraft],
  );

  const saveMutation = useMutation({
    mutationFn: (input: { id: string; payload: DraftUpdatePayload }) =>
      updateDraft(input.id, input.payload),
    onSuccess: (res) => {
      applyDraftDetail(res);
      setFeedback(`已保存双身份草稿修改（版本 v${res.draft.version ?? 1}）`);
      setErrorText(null);
      invalidateDraftQueries(res.draft.id);
    },
    onError: (error) => {
      setErrorText(`保存草稿修改失败：${getErrorMessage(error)}`);
      setFeedback(null);
    },
  });

  const regenerateMutation = useMutation({
    mutationFn: (id: string) =>
      regenerateDraft(id, { preserve_checklist: false }),
    onSuccess: (res) => {
      applyDraftDetail(res);
      setFeedback(
        `已重新生成双身份草稿并升级到版本 v${
          res.draft.version ?? 1
        }，人工拍板复选清单已重置`,
      );
      setErrorText(null);
      invalidateDraftQueries(res.draft.id);
    },
    onError: (error) => {
      setErrorText(`重新生成双身份草稿失败：${getErrorMessage(error)}`);
      setFeedback(null);
    },
  });

  const lockMutation = useMutation({
    mutationFn: (input: {
      id: string;
      approvalChecklist: Array<{ id: string; checked: boolean }>;
    }) =>
      lockDraft(input.id, {
        approval_checklist: input.approvalChecklist,
      }),
    onSuccess: (res) => {
      applyDraftDetail(res);
      setFeedback(
        `已完成人工拍板并锁稿（版本 v${
          res.draft.version ?? 1
        }），锁定人：${res.draft.locked_by ?? "未测"}`,
      );
      setErrorText(null);
      invalidateDraftQueries(res.draft.id);
    },
    onError: (error) => {
      setErrorText(`人工拍板锁稿失败：${getErrorMessage(error)}`);
      setFeedback(null);
    },
  });

  const isLocked = draft?.status === "locked";
  const actionsBusy =
    saveMutation.isPending ||
    regenerateMutation.isPending ||
    lockMutation.isPending;
  const isDraftSynced = draft
    ? syncedDraftKeyRef.current === draftSyncKey(draft)
    : false;
  const readiness = draft
    ? isDraftReadyToLock(checklist, draft.disclosure_checks)
    : {
        ready: false,
        uncheckedCount: 0,
        failedDisclosureCount: 0,
        message: "尚未选择双身份草稿",
      };
  const fallbackDisclosure = resolveCountryDisclosure(draft?.country_code);
  const statusMeta = draftStatusMeta(draft?.status);

  async function copyToClipboard(text: string): Promise<boolean> {
    try {
      if (
        typeof navigator === "undefined" ||
        !navigator.clipboard ||
        typeof navigator.clipboard.writeText !== "function"
      ) {
        return false;
      }
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  async function handleCopyScript(kind: "koc" | "official"): Promise<void> {
    const script = kind === "koc" ? kocScript : officialScript;
    const ok = await copyToClipboard(
      buildScriptClipboardText(script, activeHashtags),
    );
    if (kind === "koc") {
      setKocCopyState(ok ? "copied" : "failed");
    } else {
      setOfficialCopyState(ok ? "copied" : "failed");
    }
  }

  async function handleCopyHashtags(): Promise<void> {
    if (activeHashtags.length === 0) {
      setHashtagCopyState("failed");
      return;
    }
    const ok = await copyToClipboard(activeHashtags.join(" "));
    setHashtagCopyState(ok ? "copied" : "failed");
  }

  async function handleExport(format: DraftExportFormat): Promise<void> {
    if (!draft) return;
    setExportError(null);
    setExportFeedback(null);
    setExportingFormat(format);
    try {
      const outcome =
        format === "md"
          ? await downloadDraftExport(draft.id, "md")
          : await downloadDraftExport(draft.id, "json");
      setExportFeedback(
        `已导出 ${outcome.filename}（${formatByteSize(outcome.byteLength)}）`,
      );
    } catch (error) {
      setExportError(`导出失败：${getErrorMessage(error)}`);
    } finally {
      setExportingFormat(null);
    }
  }

  function handleSelectDraft(id: string): void {
    if (id === selectedDraftId) return;
    setSelectedDraftId(id);
    setFeedback(null);
    setErrorText(null);
    setExportFeedback(null);
    setExportError(null);
  }

  function handleSaveDraftChanges(): void {
    if (!draft) return;
    setFeedback(null);
    setErrorText(null);
    saveMutation.mutate({
      id: draft.id,
      payload: {
        koc_script: {
          hook_00_03s: kocScript.hook_00_03s ?? "",
          body_03_20s: kocScript.body_03_20s ?? "",
          cta_20_30s: kocScript.cta_20_30s ?? "",
        },
        official_script: {
          hook_00_03s: officialScript.hook_00_03s ?? "",
          body_03_20s: officialScript.body_03_20s ?? "",
          cta_20_30s: officialScript.cta_20_30s ?? "",
        },
        embedded_hashtags: activeHashtags,
        approval_checklist: checklist.map(({ id, checked }) => ({
          id,
          checked,
        })),
      },
    });
  }

  function handleToggleChecklist(itemId: string, checked: boolean): void {
    setChecklist((previous) =>
      previous.map((item) =>
        item.id === itemId ? { ...item, checked } : item,
      ),
    );
  }

  function handleLockDraft(): void {
    if (!draft || isLocked) return;
    setFeedback(null);
    setErrorText(null);
    lockMutation.mutate({
      id: draft.id,
      approvalChecklist: checklist.map(({ id, checked }) => ({
        id,
        checked,
      })),
    });
  }

  function updateScriptSegment(
    kind: "koc" | "official",
    key: ScriptSegmentKey,
    value: string,
  ): void {
    if (kind === "koc") {
      setKocScript((previous) => ({ ...previous, [key]: value }));
    } else {
      setOfficialScript((previous) => ({ ...previous, [key]: value }));
    }
  }

  const boundary =
    draftQuery.data?.evidence_boundary ?? draftsQuery.data?.evidence_boundary;
  const boundarySource = sourceStateMeta(boundary?.source_state);
  const boundaryItems: BoundaryStripItem[] = [
    { label: "来源状态", value: boundarySource.label, tone: boundarySource.tone },
    { label: "数据模式", value: dataModeLabel(boundary?.data_mode), tone: "neutral" },
    {
      label: "生成引擎",
      value:
        draft?.generation_mode === "deterministic_template"
          ? "离线确定性模板"
          : draft?.generation_mode || "未测",
      tone: "neutral",
    },
    { label: "发布门禁", value: "人工拍板锁稿 · 不自动发布", tone: "info" },
  ];

  function renderDraftRow(entry: DraftItem): ReactNode {
    const selected = entry.id === selectedDraftId;
    const rowStatus = draftStatusMeta(entry.status);
    const title =
      entry.brief_title ?? entry.brief?.title ?? "未关联简报";
    return (
      <li key={entry.id}>
        <button
          type="button"
          onClick={() => handleSelectDraft(entry.id)}
          aria-current={selected ? "true" : undefined}
          className={cn(
            "flex w-full flex-col gap-1 rounded-[6px] border px-3 py-2.5 text-left transition-colors duration-[120ms]",
            selected
              ? "border-[var(--brand-primary)] bg-[var(--sidebar-active-bg)]"
              : "border-[var(--border-hairline)] bg-[var(--canvas)] hover:bg-[var(--surface-secondary)]",
          )}
        >
          <span className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
            {title}
          </span>
          <span className="flex flex-wrap items-center gap-1.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
            <span>
              {entry.country_code || "Global"} / {entry.locale || "未测"}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">v{entry.version ?? 1}</span>
          </span>
          <span className="flex flex-wrap items-center gap-1">
            <StatusBadge variant={rowStatus.variant}>
              {rowStatus.label}
            </StatusBadge>
          </span>
        </button>
      </li>
    );
  }

  function renderIdentityPanel(kind: "koc" | "official"): ReactNode {
    const isKoc = kind === "koc";
    const script = isKoc ? kocScript : officialScript;
    const copyState = isKoc ? kocCopyState : officialCopyState;
    const identityLabel =
      script.identity_label?.trim() ||
      (isKoc
        ? "素人真实痛点测评号（KOC / 亲历者视角）"
        : "品牌官方专业发声号（Official / 专业顾问视角）");
    const personaLabel =
      script.persona?.trim() ||
      (isKoc ? "亲历者日常口吻" : "育儿产品顾问官方口吻");
    const disclosureLabel =
      script.commercial_disclosure?.trim() || fallbackDisclosure.label;
    const disclosureNote =
      script.commercial_disclosure_note?.trim() || fallbackDisclosure.note;
    const safetyNote = script.safety_boundary_note?.trim() || "未测";
    const officialChannelMarker =
      officialScript.official_channel_marker?.trim() || "未测";

    return (
      <article
        aria-label={identityLabel}
        className="flex min-w-0 flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[14px] leading-[22px] font-semibold text-[var(--text-primary)]">
              {identityLabel}
            </h3>
            <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
              人设口吻：{personaLabel}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleCopyScript(kind)}
            >
              <Icon
                icon={copyState === "copied" ? Check : Copy}
                size={14}
              />
              {copyState === "copied" ? "已复制" : "一键复制口播稿"}
            </Button>
            <span
              aria-live="polite"
              className={cn(
                "text-[12px] leading-[18px]",
                copyState === "failed"
                  ? "text-[var(--danger-fg)]"
                  : "text-[var(--text-muted)]",
              )}
            >
              {copyState === "copied"
                ? "已复制口播稿到剪贴板"
                : copyState === "failed"
                  ? "复制失败，请手动选择文本"
                  : ""}
            </span>
          </div>
        </div>

        <TextareaField
          label={isKoc ? "00-03s 痛点钩子" : "00-03s 直答顾虑钩子"}
          value={script.hook_00_03s ?? ""}
          disabled={isLocked}
          onChange={(event) =>
            updateScriptSegment(kind, "hook_00_03s", event.target.value)
          }
          rows={4}
        />
        <TextareaField
          label={
            isKoc
              ? "03-20s 场景体感"
              : "03-20s 五维档案事实卖点与非医疗安全边界声明"
          }
          value={script.body_03_20s ?? ""}
          disabled={isLocked}
          onChange={(event) =>
            updateScriptSegment(kind, "body_03_20s", event.target.value)
          }
          rows={7}
        />
        <TextareaField
          label={
            isKoc ? "20-30s 互动结尾" : "20-30s 官方引导与自有频道标识"
          }
          value={script.cta_20_30s ?? ""}
          disabled={isLocked}
          onChange={(event) =>
            updateScriptSegment(kind, "cta_20_30s", event.target.value)
          }
          rows={4}
        />

        <div className="rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-3">
          <p className="text-[12px] leading-[18px] font-medium text-[var(--warning-fg)]">
            当地商业披露标签（独立隔离展示，禁止隐藏）
          </p>
          <p className="mt-1 text-[14px] leading-[20px] font-bold text-[var(--text-primary)]">
            {disclosureLabel}
          </p>
          {!isKoc ? (
            <p className="mt-1 text-[12px] leading-[18px] text-[var(--warning-fg)]">
              官方频道标识：
              <span className="font-semibold">{officialChannelMarker}</span>
            </p>
          ) : null}
          <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-secondary)]">
            {disclosureNote}
          </p>
        </div>

        <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3">
          <p className="text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
            安全边界（独立隔离说明）
          </p>
          <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-primary)]">
            {safetyNote}
          </p>
        </div>
      </article>
    );
  }

  function renderDraftStudio(currentDraft: DraftItem): ReactNode {
    const anchors = currentDraft.fact_anchors ?? [];
    const disclosureChecks = currentDraft.disclosure_checks ?? [];
    const resolvedHighlights = [
      {
        label: "目标人群 audience",
        values: lexicon?.audience ?? [],
      },
      {
        label: "用户痛点 pain_points",
        values: lexicon?.painPoints ?? [],
      },
      {
        label: "使用场景 scenarios",
        values: lexicon?.scenarios ?? [],
      },
      {
        label: "核心卖点 selling_points",
        values: lexicon?.sellingPoints ?? [],
      },
      {
        label: "产品属性 product_attributes",
        values: lexicon?.attributes ?? [],
      },
    ];

    return (
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[16px] leading-[24px] font-semibold text-[var(--text-primary)]">
                  {briefTitle ?? "未关联简报"}
                </h2>
                <StatusBadge variant={statusMeta.variant}>
                  {statusMeta.label}
                </StatusBadge>
                <StatusBadge variant="numeric">
                  v{currentDraft.version ?? 1}
                </StatusBadge>
                <StatusBadge variant="neutral">
                  {normalizeCountryCode(currentDraft.country_code)} /{" "}
                  {currentDraft.locale || "未测"}
                </StatusBadge>
              </div>
              <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                草稿编号：{truncateIdentifier(currentDraft.id, 12)} ·
                生成模式：
                {currentDraft.generation_mode === "deterministic_template"
                  ? "离线确定性模板"
                  : currentDraft.generation_mode || "未测"}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!currentDraft.brief_id}
              onClick={() =>
                router.push(
                  `/briefs?brief_id=${encodeURIComponent(
                    currentDraft.brief_id,
                  )}`,
                )
              }
            >
              <Icon icon={ClipboardList} size={14} />
              查看关联选题简报
            </Button>
          </div>

          {isLocked ? (
            <div className="flex flex-wrap items-center gap-2 rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]">
              <StatusBadge variant="success" icon={Lock}>
                已锁稿
              </StatusBadge>
              <span>版本 v{currentDraft.version ?? 1}</span>
              <span aria-hidden="true">·</span>
              <span>锁定人：{currentDraft.locked_by ?? "未测"}</span>
              <span aria-hidden="true">·</span>
              <span>
                锁定时间：
                {currentDraft.locked_at
                  ? formatTimestamp(currentDraft.locked_at)
                  : "未测"}
              </span>
              <span className="text-[var(--text-secondary)]">
                已锁稿草稿禁止编辑、重新生成与再次锁稿，仅支持复制与导出。
              </span>
            </div>
          ) : null}

          <section
            aria-label="草稿溯源与来源绑定"
            className="flex flex-col gap-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                草稿溯源与来源绑定
              </h3>
              <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                产品档案五维词素、原生 Hashtag、VOC 原声与爆款机制四路溯源
              </span>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <p className="text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
                  关联产品档案
                </p>
                <p className="mt-1 text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  {lexicon?.name ?? "未关联"}
                </p>
                <dl className="mt-1.5 grid gap-1 text-[12px] leading-[18px]">
                  {resolvedHighlights.map((row) => (
                    <div key={row.label} className="flex flex-wrap gap-x-1.5">
                      <dt className="text-[var(--text-muted)]">{row.label}</dt>
                      <dd className="text-[var(--text-secondary)]">
                        {row.values.length > 0
                          ? row.values.join("、")
                          : "未关联"}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="flex flex-col gap-2.5">
                <div>
                  <p className="text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
                    绑定原生 Hashtag（Unicode NFC 保真）
                  </p>
                  {linkedHashtags.length > 0 ? (
                    <ul className="mt-1.5 flex flex-col gap-1.5">
                      {linkedHashtags.map((row) => (
                        <li
                          key={row.key}
                          className="flex flex-wrap items-center gap-1.5 text-[12px] leading-[18px]"
                        >
                          <span className="font-mono font-semibold text-[var(--text-primary)]">
                            {row.hashtag}
                          </span>
                          <StatusBadge variant="neutral">
                            优先级：{row.priority ?? "未测"}
                          </StatusBadge>
                          <StatusBadge variant="numeric">
                            热度：{formatCount(row.heat)}
                          </StatusBadge>
                          {row.country ? (
                            <StatusBadge variant="neutral">
                              {row.country}
                            </StatusBadge>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                      未关联
                    </p>
                  )}
                </div>

                <div>
                  <p className="text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
                    引用 VOC 原声 canonical ID
                  </p>
                  {vocIds.length > 0 ? (
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {vocIds.map((id) => (
                        <StatusBadge key={id} variant="neutral">
                          <span className="font-mono">{id}</span>
                        </StatusBadge>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                      未关联
                    </p>
                  )}
                </div>

                <div>
                  <p className="text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
                    引用爆款机制簇
                  </p>
                  <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-secondary)]">
                    {viralClusterId
                      ? `${viralClusterId}${
                          detailExtra?.viral_cluster?.name
                            ? ` · ${detailExtra.viral_cluster.name}`
                            : ""
                        }`
                      : "未关联"}
                  </p>
                </div>
              </div>
            </div>
          </section>

          <div className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleSaveDraftChanges}
                disabled={isLocked || actionsBusy}
              >
                <Icon icon={Save} size={14} />
                {saveMutation.isPending ? "正在保存修改" : "保存修改"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => regenerateMutation.mutate(currentDraft.id)}
                disabled={isLocked || actionsBusy}
              >
                <Icon
                  icon={RefreshCw}
                  size={14}
                  className={
                    regenerateMutation.isPending ? "animate-spin" : undefined
                  }
                />
                {regenerateMutation.isPending
                  ? "正在重新生成"
                  : "重新生成双身份草稿"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleExport("md")}
                disabled={exportingFormat !== null}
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
                onClick={() => void handleExport("json")}
                disabled={exportingFormat !== null}
              >
                <Icon icon={Download} size={14} />
                {exportingFormat === "json"
                  ? "正在导出 JSON"
                  : "导出 JSON (.json)"}
              </Button>
            </div>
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
            {isLocked ? (
              <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                当前草稿已锁稿，保存修改与重新生成已停用；仍可复制脚本与导出 Markdown / JSON。
              </p>
            ) : null}
          </div>

          <section
            aria-label="嵌入原生 Hashtag"
            className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  嵌入原生 Hashtag（Unicode NFC 保真）
                </h3>
                <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                  按空格或逗号分隔；保存修改后写入草稿 embedded_hashtags。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleCopyHashtags()}
                  disabled={activeHashtags.length === 0}
                >
                  <Icon
                    icon={hashtagCopyState === "copied" ? Check : Copy}
                    size={14}
                  />
                  {hashtagCopyState === "copied"
                    ? "已复制"
                    : "一键复制 Hashtags"}
                </Button>
                <span
                  aria-live="polite"
                  className={cn(
                    "text-[12px] leading-[18px]",
                    hashtagCopyState === "failed"
                      ? "text-[var(--danger-fg)]"
                      : "text-[var(--text-muted)]",
                  )}
                >
                  {hashtagCopyState === "copied"
                    ? "已复制到剪贴板"
                    : hashtagCopyState === "failed"
                      ? "复制失败，请手动选择文本"
                      : activeHashtags.length === 0
                        ? "未关联 Hashtag"
                        : `共 ${activeHashtags.length} 个`}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {activeHashtags.length > 0 ? (
                activeHashtags.map((tag) => (
                  <StatusBadge key={tag} variant="neutral">
                    <span className="font-mono">{tag}</span>
                  </StatusBadge>
                ))
              ) : (
                <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                  未关联
                </span>
              )}
            </div>
            <InputField
              label="编辑嵌入 Hashtag（空格或逗号分隔）"
              value={embeddedHashtagText}
              disabled={isLocked}
              placeholder="#Milchpumpe #StillenMama"
              onChange={(event) =>
                setEmbeddedHashtagText(event.target.value)
              }
            />
          </section>

          <HorizontalTabs
            tabs={DRAFT_VIEW_TABS}
            value={viewMode}
            onChange={(id) => setViewMode(id as ViewMode)}
            ariaLabel="双身份草稿视图切换"
          />

          <section
            role="tabpanel"
            id={`tabpanel-${viewMode}`}
            aria-labelledby={`tab-${viewMode}`}
            className="flex flex-col gap-4"
          >
            {viewMode === "compare" ? (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {renderIdentityPanel("koc")}
                {renderIdentityPanel("official")}
              </div>
            ) : viewMode === "koc" ? (
              renderIdentityPanel("koc")
            ) : (
              renderIdentityPanel("official")
            )}
          </section>

          <section
            aria-label="事实锚点 · 披露隔离 · 人工拍板门禁面板"
            className="flex flex-col gap-4 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
              <div>
                <h3 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                  事实锚点 · 披露隔离 · 人工拍板门禁面板
                </h3>
                <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                  机器仅输出结构化草稿与隔离校验结果；锁稿必须由人工逐项勾选并触发，系统不自动发布。
                </p>
              </div>
              <StatusBadge
                variant={
                  isLocked ? "success" : readiness.ready ? "success" : "warning"
                }
              >
                {isLocked
                  ? "已锁稿"
                  : readiness.ready
                    ? "已满足锁稿条件"
                    : "尚未满足锁稿条件"}
              </StatusBadge>
            </div>

            <div className="grid gap-4 xl:grid-cols-2">
              <section aria-label="锁定事实锚点" className="flex flex-col gap-2">
                <h4 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  锁定事实锚点
                </h4>
                {anchors.length > 0 ? (
                  <ul className="flex flex-col gap-2">
                    {anchors.map((anchor) => (
                      <li
                        key={anchor.anchor_id}
                        className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-3 py-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[12px] leading-[18px] font-medium text-[var(--text-primary)]">
                            {resolveAnchorLabel(anchor)}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge variant="neutral">
                              {resolveSourceTypeLabel(anchor.source_type)}
                            </StatusBadge>
                            <StatusBadge
                              variant={
                                anchor.verified === false ? "warning" : "success"
                              }
                            >
                              {anchor.verified === false ? "待核验" : "已核验"}
                            </StatusBadge>
                          </div>
                        </div>
                        <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">
                          {formatAnchorValue(anchor.value)}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--warning-fg)]">
                    未关联锁定事实锚点；未关联产品档案时禁止锁稿，请补充产品档案后重新生成草稿。
                  </p>
                )}
              </section>

              <section
                aria-label="事实与披露隔离检查"
                className="flex flex-col gap-2"
              >
                <h4 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  事实与披露隔离检查
                </h4>
                {disclosureChecks.length > 0 ? (
                  <ul className="flex flex-col gap-2">
                    {disclosureChecks.map((check, index) => {
                      const checkId =
                        getDraftCheckId(check) || `check-${index + 1}`;
                      const checkLabel = resolveCheckLabel(check);
                      const isG7 =
                        checkId === "g7_blocked_sentiment_excluded" ||
                        /g7/i.test(checkId) ||
                        /g7/i.test(checkLabel);
                      const passed = check.passed === true;
                      const detail = check.details ?? check.detail ?? "未测";
                      return (
                        <li
                          key={`${checkId}-${index}`}
                          className={cn(
                            "rounded-[6px] border px-3 py-2",
                            isG7
                              ? "border-[var(--warning-border)] bg-[var(--warning-bg)]"
                              : "border-[var(--border-hairline)] bg-[var(--surface-secondary)]",
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[12px] leading-[18px] font-medium text-[var(--text-primary)]">
                              {checkLabel}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {isG7 ? (
                                <StatusBadge variant="warning">
                                  G7 定量情绪阻断排除
                                </StatusBadge>
                              ) : null}
                              <StatusBadge
                                variant={passed ? "success" : "danger"}
                              >
                                {passed ? "已通过" : "未通过"}
                              </StatusBadge>
                            </div>
                          </div>
                          <p className="mt-1 font-mono text-[11px] leading-[16px] text-[var(--text-muted)]">
                            check_id={checkId}
                          </p>
                          <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-secondary)]">
                            {detail}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--warning-fg)]">
                    未测：当前草稿缺少披露隔离检查记录，禁止锁稿。
                  </p>
                )}
              </section>
            </div>

            <section
              aria-label="人工拍板复选清单"
              className="flex flex-col gap-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  人工拍板复选清单
                </h4>
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge
                    variant={readiness.ready ? "success" : "warning"}
                  >
                    未勾选 {readiness.uncheckedCount} 项
                  </StatusBadge>
                  {readiness.failedDisclosureCount > 0 ? (
                    <StatusBadge variant="danger">
                      未通过披露检查 {readiness.failedDisclosureCount} 项
                    </StatusBadge>
                  ) : null}
                </div>
              </div>

              {checklist.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {checklist.map((item) => (
                    <li key={item.id}>
                      <label
                        className={cn(
                          "flex items-start gap-2 rounded-[6px] border px-3 py-2 transition-colors duration-[120ms]",
                          item.checked
                            ? "border-[var(--success-border)] bg-[var(--success-bg)]"
                            : "border-[var(--border-hairline)] bg-[var(--canvas)]",
                          isLocked
                            ? "cursor-not-allowed opacity-80"
                            : "cursor-pointer hover:bg-[var(--surface-secondary)]",
                        )}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand-primary)]"
                          checked={item.checked === true}
                          disabled={isLocked}
                          onChange={(event) =>
                            handleToggleChecklist(
                              item.id,
                              event.target.checked,
                            )
                          }
                        />
                        <span className="min-w-0">
                          <span className="block text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                            {item.label}
                          </span>
                          <span className="mt-0.5 block text-[12px] leading-[18px] text-[var(--text-muted)]">
                            项 ID：{item.id} ·{" "}
                            {item.required === false ? "非必选" : "必选"}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--warning-fg)]">
                  未测：当前草稿缺少人工拍板复选清单，禁止锁稿。
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-3">
                <p className="min-w-0 flex-1 text-[12px] leading-[18px] text-[var(--text-secondary)]">
                  {readiness.message}
                </p>
                <Button
                  type="button"
                  variant="primary"
                  onClick={handleLockDraft}
                  disabled={
                    !readiness.ready || isLocked || actionsBusy
                  }
                >
                  <Icon icon={Lock} size={14} />
                  {lockMutation.isPending
                    ? "正在完成人工拍板并锁稿"
                    : "完成人工拍板并锁稿"}
                </Button>
              </div>
            </section>
          </section>
        </div>
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title="多身份草稿"
        subtitle="同一选题拆分为素人真实痛点测评号（KOC / 亲历者视角）与品牌官方专业发声号（Official / 专业顾问视角）双身份口播草稿；事实锚点、当地商业披露隔离与 G7 定量情绪阻断逐项校验，最终锁稿须经人工拍板。"
        meta={
          <>
            <StatusBadge variant={statusMeta.variant}>
              {draft ? statusMeta.label : "未选择草稿"}
            </StatusBadge>
            <StatusBadge variant="info">商业披露独立隔离</StatusBadge>
            <StatusBadge variant="warning">
              G7 定量情绪占比锁定为未测
            </StatusBadge>
          </>
        }
      />

      <BoundaryStrip
        items={boundaryItems}
        note="双身份脚本仅用于人工审校；G7 定量情绪占比锁定为未测；当地商业披露标签必须独立隔离展示，禁止隐藏。"
      />

      <section aria-label="多身份草稿核心指标" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            核心指标摘要（7 要素 · 4 列）
          </h2>
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            按当前选中草稿统计双身份脚本、锁定事实锚点、披露隔离检查与人工拍板复选进度；未选择草稿时保持未接入状态。
          </p>
        </div>
        <InlineMetricSummary
          items={buildDraftsMetricTiles(draft)}
          className="grid grid-cols-1 gap-px md:grid-cols-2 xl:grid-cols-4"
        />
      </section>

      {draftsQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在加载双身份草稿列表"
          description="正在读取当前工作区双身份草稿列表、锁稿状态与版本记录。"
        />
      ) : draftsQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(draftsQuery.error)}
          title="双身份草稿列表读取失败"
          description="无法读取双身份草稿列表；这不代表没有数据，可能是后端服务暂不可用或请求超时。"
          details={getErrorMessage(draftsQuery.error)}
          onRetry={() => void draftsQuery.refetch()}
        />
      ) : !selectedDraftId && drafts.length === 0 ? (
        <D10StateBoundary
          state="empty"
          title="当前工作区尚无双身份草稿"
          description="请先在选题简报页完成人工拍板并生成双身份草稿；生成后将在此展示素人号与品牌官号 1:1 并排对比。"
          actionLabel="前往选题简报"
          onAction={() => router.push("/briefs")}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,280px)_minmax(0,1fr)]">
          <aside
            aria-label="双身份草稿列表"
            className="flex min-w-0 flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3"
          >
            <div>
              <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                草稿列表
              </h2>
              <p className="mt-0.5 tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                共 {drafts.length} 份 · 点击切换 1:1 对照草稿
              </p>
            </div>
            {drafts.length > 0 ? (
              <ul className="flex max-h-[70vh] flex-col gap-2 overflow-y-auto pr-0.5">
                {drafts.map(renderDraftRow)}
              </ul>
            ) : (
              <D10StateBoundary
                state="empty"
                title="草稿列表暂无其他条目"
                description="当前可通过草稿编号直接读取草稿详情，或返回选题简报页重新生成。"
              />
            )}
          </aside>

          <section className="flex min-w-0 flex-col gap-4">
            {!selectedDraftId ? (
              <D10StateBoundary
                state="empty"
                title="尚未选择双身份草稿"
                description="请从左侧草稿列表选择一份草稿，或先在选题简报页完成人工拍板并生成草稿。"
                actionLabel="前往选题简报"
                onAction={() => router.push("/briefs")}
              />
            ) : draftQuery.isLoading ? (
              <D10StateBoundary
                state="loading"
                title="正在读取双身份草稿详情"
                description="正在读取双身份脚本、锁定事实锚点、披露隔离检查与人工拍板复选清单。"
              />
            ) : draftQuery.isError ? (
              <D10StateBoundary
                state={mapApiErrorToD10State(draftQuery.error)}
                title="双身份草稿详情读取失败"
                description="无法读取该双身份草稿详情；这不代表没有数据，可能是草稿不存在或后端暂不可用。"
                details={getErrorMessage(draftQuery.error)}
                onRetry={() => void draftQuery.refetch()}
              />
            ) : !draft ? (
              <D10StateBoundary
                state="empty"
                title="未找到对应的双身份草稿"
                description="当前草稿编号未返回可展示的草稿内容，请切换草稿或返回多身份草稿列表重试。"
              />
            ) : !isDraftSynced ? (
              <D10StateBoundary
                state="loading"
                title="正在同步双身份草稿脚本与拍板清单"
                description="正在将服务端草稿内容同步到本地可编辑状态。"
              />
            ) : (
              renderDraftStudio(draft)
            )}
          </section>
        </div>
      )}
    </>
  );
}
