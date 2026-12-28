"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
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
  X,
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
  type DraftExportFormat,
  type DraftIdentityScript,
  type DraftItem,
  type DraftUpdatePayload,
} from "@/lib/api/trend-workbench";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import {
  isDraftReadyToLock,
  normalizeCountryCode,
  parseDraftQueryPrefill,
  resolveCountryDisclosure,
} from "@/lib/trend-workbench";
import { normalizeNfc } from "@/lib/topic-radar";
import {
  canTransitionDraftSignoff,
  createInitialDraftSignoffState,
  deriveDraftSignoffPrompt,
  reduceDraftSignoffMachine,
} from "@/lib/machines/draftSignoffMachine";
import {
  SpringSegmentedTabs,
  type SegmentedTabItem,
} from "@/components/ui/SpringSegmentedTabs";
import { PageHeader } from "@/components/ui/page-header";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Button } from "@/components/ui/button";
import {
  StatusBadge,
  type StatusBadgeVariant,
} from "@/components/ui/status-badge";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

type CopyState = "idle" | "copied" | "failed";
type DraftViewMode = "split" | "koc" | "official";
type ScriptSegmentKey = "hook_00_03s" | "body_03_20s" | "cta_20_30s";
type ParagraphCopyKey =
  | "koc-hook"
  | "koc-body"
  | "koc-cta"
  | "official-hook"
  | "official-body"
  | "official-cta";
type FullCopyKey = "koc-full" | "official-full";

type DraftDetailExtra = Readonly<{
  brief?: BriefItem | null;
  profile?: { name?: string | null } | null;
}>;

type ParagraphSpec = Readonly<{
  field: ScriptSegmentKey;
  segmentTestKey: "hook" | "body" | "cta";
  timecode: string;
  label: string;
  copyAriaLabel: string;
  copyKey: ParagraphCopyKey;
  rows: number;
}>;

const DISABLED_BUTTON_CLASS =
  "disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)] disabled:border-[var(--border-disabled)] disabled:cursor-not-allowed";

const DRAFT_VIEW_TABS: readonly SegmentedTabItem[] = [
  { id: "split", label: "双栏并排对照" },
  { id: "koc", label: "达人种草稿单栏" },
  { id: "official", label: "品牌官方稿单栏" },
];

const KOC_PARAGRAPHS: readonly ParagraphSpec[] = [
  {
    field: "hook_00_03s",
    segmentTestKey: "hook",
    timecode: "00-03s",
    label: "0-3 秒开场",
    copyAriaLabel: "复制开场 0-3 秒",
    copyKey: "koc-hook",
    rows: 3,
  },
  {
    field: "body_03_20s",
    segmentTestKey: "body",
    timecode: "03-20s",
    label: "3-20 秒痛点与体验",
    copyAriaLabel: "复制痛点与体验 3-20 秒",
    copyKey: "koc-body",
    rows: 6,
  },
  {
    field: "cta_20_30s",
    segmentTestKey: "cta",
    timecode: "20-30s",
    label: "20-30 秒结尾引导",
    copyAriaLabel: "复制结尾引导 20-30 秒",
    copyKey: "koc-cta",
    rows: 3,
  },
];

const OFFICIAL_PARAGRAPHS: readonly ParagraphSpec[] = [
  {
    field: "hook_00_03s",
    segmentTestKey: "hook",
    timecode: "00-03s",
    label: "0-3 秒开场",
    copyAriaLabel: "复制开场 0-3 秒",
    copyKey: "official-hook",
    rows: 3,
  },
  {
    field: "body_03_20s",
    segmentTestKey: "body",
    timecode: "03-20s",
    label: "3-20 秒产品解答",
    copyAriaLabel: "复制产品解答 3-20 秒",
    copyKey: "official-body",
    rows: 6,
  },
  {
    field: "cta_20_30s",
    segmentTestKey: "cta",
    timecode: "20-30s",
    label: "20-30 秒结尾引导",
    copyAriaLabel: "复制结尾引导 20-30 秒",
    copyKey: "official-cta",
    rows: 3,
  },
];

const CHECKLIST_PLAIN_LABELS: Readonly<Record<string, string>> = {
  native_oral_proofread: "母语表达已通读顺口",
  local_disclosure_placed: "当地广告合作标识已放在开头或显眼位置",
  fact_anchor_verified: "产品信息与卖点已核对无误",
  safety_and_g7_guard: "没有夸大功效或医疗承诺",
};

function draftStatusMeta(status: string | null | undefined): {
  label: string;
  variant: StatusBadgeVariant;
  dotColorVar: string;
} {
  if (status === "locked") {
    return {
      label: "已定稿",
      variant: "success",
      dotColorVar: "var(--dot-healthy)",
    };
  }
  return {
    label: "待确认",
    variant: "warning",
    dotColorVar: "var(--dot-warning)",
  };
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

function mergeHashtagLists(
  existing: readonly string[],
  incoming: readonly string[],
): string[] {
  return parseEmbeddedHashtagText([...existing, ...incoming].join(" "));
}

function draftSyncKey(draft: DraftItem): string {
  return `${draft.id}:${draft.version ?? 0}:${draft.updated_at ?? ""}:${
    draft.status ?? ""
  }`;
}

function scriptFieldValue(
  script: DraftIdentityScript,
  field: ScriptSegmentKey,
): string {
  const value = script[field];
  return typeof value === "string" ? value : "";
}

function resolveChecklistPlainLabel(item: DraftApprovalChecklistItem): string {
  const mapped = CHECKLIST_PLAIN_LABELS[item.id];
  if (mapped) return mapped;
  const raw = typeof item.label === "string" ? item.label.trim() : "";
  const cleaned = raw
    .replace(/check_id\s*=\s*\S+/gi, "")
    .replace(/G7(?:\s*BLOCKED)?/gi, "")
    .replace(/[A-Za-z][A-Za-z0-9_]*/g, "")
    .replace(/[()（）]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 0 ? cleaned : "已核对本项内容";
}

function computeChecklistMetrics(
  items: readonly DraftApprovalChecklistItem[],
  disclosureChecks?: DraftItem["disclosure_checks"],
): Readonly<{
  checklistTotal: number;
  checkedCount: number;
  uncheckedCount: number;
  failedDisclosureCount: number;
}> {
  const requiredItems = items.filter((item) => item.required !== false);
  const checkedCount = requiredItems.filter(
    (item) => item.checked === true,
  ).length;
  const readiness = isDraftReadyToLock([...items], disclosureChecks);
  return {
    checklistTotal: requiredItems.length,
    checkedCount,
    uncheckedCount: readiness.uncheckedCount,
    failedDisclosureCount: readiness.failedDisclosureCount,
  };
}

function buildFullScriptCopyText(params: {
  kind: "koc" | "official";
  script: DraftIdentityScript;
  disclosureLabel: string;
  officialChannelMarker?: string;
  hashtags: readonly string[];
}): string {
  const paragraphs =
    params.kind === "koc" ? KOC_PARAGRAPHS : OFFICIAL_PARAGRAPHS;
  const lines: string[] = [];
  lines.push(`当地广告合作标识：${params.disclosureLabel || "未测"}`);
  if (params.kind === "official" && params.officialChannelMarker) {
    lines.push(`官方频道标识：${params.officialChannelMarker}`);
  }
  lines.push("");
  for (const paragraph of paragraphs) {
    const content = scriptFieldValue(params.script, paragraph.field).trim();
    lines.push(`【${paragraph.label}】`);
    lines.push(content || "暂无内容");
    lines.push("");
  }
  if (params.hashtags.length > 0) {
    lines.push(params.hashtags.join(" "));
  }
  return lines.join("\n").trim();
}

async function copyTextToClipboard(text: string): Promise<boolean> {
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

export function DraftsWorkbench() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchKey = searchParams ? searchParams.toString() : "";
  const prefill = useMemo(() => parseDraftQueryPrefill(searchKey), [searchKey]);
  const queryClient = useQueryClient();

  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(() =>
    parseDraftQueryPrefill(searchKey).draftId,
  );
  const [viewMode, setViewMode] = useState<DraftViewMode>("split");
  const [kocScript, setKocScript] = useState<DraftIdentityScript>({});
  const [officialScript, setOfficialScript] = useState<DraftIdentityScript>({});
  const [checklist, setChecklist] = useState<DraftApprovalChecklistItem[]>([]);
  const [embeddedHashtagText, setEmbeddedHashtagText] = useState("");
  const [hashtagInputDraft, setHashtagInputDraft] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] =
    useState<DraftExportFormat | null>(null);
  const [hashtagCopyState, setHashtagCopyState] = useState<CopyState>("idle");
  const [paragraphCopyState, setParagraphCopyState] = useState<
    Partial<Record<ParagraphCopyKey, CopyState>>
  >({});
  const [fullCopyState, setFullCopyState] = useState<
    Partial<Record<FullCopyKey, CopyState>>
  >({});

  const [signoffState, dispatchSignoff] = useReducer(
    reduceDraftSignoffMachine,
    undefined,
    createInitialDraftSignoffState,
  );

  const syncedDraftKeyRef = useRef<string | null>(null);
  const appliedUrlDraftIdRef = useRef<string | null>(null);

  const draftsQuery = useQuery({
    queryKey: ["trend-workbench", "drafts", { limit: 100 }],
    queryFn: () => fetchDrafts({ limit: 100 }),
  });

  const drafts = useMemo(
    () => draftsQuery.data?.items ?? draftsQuery.data?.drafts ?? [],
    [draftsQuery.data],
  );

  const preferredAutoDraftId = useMemo(() => {
    if (selectedDraftId || drafts.length === 0) return null;
    const preferred = prefill.briefId
      ? drafts.find((entry) => entry.brief_id === prefill.briefId)
      : undefined;
    return (preferred ?? drafts[0]).id;
  }, [selectedDraftId, drafts, prefill.briefId]);

  const effectiveDraftId = selectedDraftId ?? preferredAutoDraftId;

  const draftQuery = useQuery({
    queryKey: ["trend-workbench", "draft", effectiveDraftId],
    queryFn: async () => {
      if (!effectiveDraftId) {
        throw new Error("未选择脚本");
      }
      return fetchDraft(effectiveDraftId);
    },
    enabled: Boolean(effectiveDraftId),
  });

  const draft = draftQuery.data?.draft ?? null;
  const detailExtra = draftQuery.data as unknown as
    | DraftDetailExtra
    | undefined;

  const draftSummaryCounts = useMemo(() => {
    let locked = 0;
    let pending = 0;
    for (const entry of drafts) {
      if (entry.status === "locked") locked += 1;
      else pending += 1;
    }
    return { locked, pending };
  }, [drafts]);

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
    const nextChecklist = (nextDraft.approval_checklist ?? []).map((item) => ({
      ...item,
    }));
    setKocScript({ ...(nextDraft.koc_script ?? {}) });
    setOfficialScript({ ...(nextDraft.official_script ?? {}) });
    setChecklist(nextChecklist);
    setEmbeddedHashtagText((nextDraft.embedded_hashtags ?? []).join(" "));
    setHashtagInputDraft("");
    setHashtagCopyState("idle");
    setParagraphCopyState({});
    setFullCopyState({});
    const metrics = computeChecklistMetrics(
      nextChecklist,
      nextDraft.disclosure_checks,
    );
    dispatchSignoff({
      type: "SYNC_DRAFT",
      draftId: nextDraft.id,
      isLocked: nextDraft.status === "locked",
      checklistTotal: metrics.checklistTotal,
      checkedCount: metrics.checkedCount,
      uncheckedCount: metrics.uncheckedCount,
      failedDisclosureCount: metrics.failedDisclosureCount,
    });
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

  const resolvedBrief = detailExtra?.brief ?? draft?.brief ?? null;
  const briefTitle = draft?.brief_title ?? resolvedBrief?.title ?? null;
  const profileName =
    (typeof detailExtra?.profile?.name === "string" &&
      detailExtra.profile.name.trim()) ||
    (typeof draft?.profile_name === "string" && draft.profile_name.trim()) ||
    (typeof resolvedBrief?.profile_name === "string" &&
      resolvedBrief.profile_name.trim()) ||
    "未关联";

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
      const metrics = computeChecklistMetrics(
        res.draft.approval_checklist ?? [],
        res.draft.disclosure_checks,
      );
      dispatchSignoff({
        type: "SAVE_SUCCESS",
        checklistTotal: metrics.checklistTotal,
        checkedCount: metrics.checkedCount,
        uncheckedCount: metrics.uncheckedCount,
        failedDisclosureCount: metrics.failedDisclosureCount,
      });
      applyDraftDetail(res);
      setFeedback(`已保存修改（第 ${res.draft.version ?? 1} 版）`);
      setErrorText(null);
      invalidateDraftQueries(res.draft.id);
    },
    onError: (error) => {
      const message = `保存修改失败：${getErrorMessage(error)}`;
      dispatchSignoff({ type: "SAVE_ERROR", message });
      setErrorText(message);
      setFeedback(null);
    },
  });

  const regenerateMutation = useMutation({
    mutationFn: (id: string) =>
      regenerateDraft(id, { preserve_checklist: false }),
    onSuccess: (res) => {
      const metrics = computeChecklistMetrics(
        res.draft.approval_checklist ?? [],
        res.draft.disclosure_checks,
      );
      dispatchSignoff({
        type: "REGENERATE_SUCCESS",
        checklistTotal: metrics.checklistTotal,
        checkedCount: metrics.checkedCount,
        uncheckedCount: metrics.uncheckedCount,
        failedDisclosureCount: metrics.failedDisclosureCount,
      });
      applyDraftDetail(res);
      setFeedback(
        `已重新生成脚本（第 ${res.draft.version ?? 1} 版），定稿核对项已重置`,
      );
      setErrorText(null);
      invalidateDraftQueries(res.draft.id);
    },
    onError: (error) => {
      const message = `重新生成脚本失败：${getErrorMessage(error)}`;
      dispatchSignoff({ type: "REGENERATE_ERROR", message });
      setErrorText(message);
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
      dispatchSignoff({ type: "LOCK_SUCCESS" });
      applyDraftDetail(res);
      setFeedback(`已定稿锁定（第 ${res.draft.version ?? 1} 版）`);
      setErrorText(null);
      invalidateDraftQueries(res.draft.id);
    },
    onError: (error) => {
      const message = `定稿锁定失败：${getErrorMessage(error)}`;
      dispatchSignoff({ type: "LOCK_ERROR", message });
      setErrorText(message);
      setFeedback(null);
    },
  });

  const isLocked = draft?.status === "locked" || signoffState.status === "locked";
  const actionsBusy =
    saveMutation.isPending ||
    regenerateMutation.isPending ||
    lockMutation.isPending ||
    signoffState.isSaving ||
    signoffState.status === "locking" ||
    signoffState.status === "regenerating";
  const isDraftSynced = draft
    ? syncedDraftKeyRef.current === draftSyncKey(draft)
    : false;

  const rawReadiness = isDraftReadyToLock(checklist, draft?.disclosure_checks);
  const readiness = useMemo(
    () => ({
      ...rawReadiness,
      ready:
        rawReadiness.ready &&
        canTransitionDraftSignoff(signoffState, "START_LOCK"),
    }),
    [rawReadiness, signoffState],
  );

  const fallbackDisclosure = resolveCountryDisclosure(draft?.country_code);
  const activeDisclosureLabel =
    kocScript.commercial_disclosure?.trim() ||
    officialScript.commercial_disclosure?.trim() ||
    fallbackDisclosure.label;

  const signoffPrompt = deriveDraftSignoffPrompt(signoffState);
  const checkedCount = checklist.filter((item) => item.checked === true).length;
  const checklistTotal = checklist.filter(
    (item) => item.required !== false,
  ).length;

  function handleCopyParagraph(key: ParagraphCopyKey, text: string): void {
    if (text.trim().length === 0) return;
    // 同步确认状态（<16ms），剪贴板失败时再回滚为 failed。
    setParagraphCopyState((previous) => ({ ...previous, [key]: "copied" }));
    void copyTextToClipboard(text).then((ok) => {
      if (!ok) {
        setParagraphCopyState((previous) => ({ ...previous, [key]: "failed" }));
      }
    });
  }

  function handleCopyFullColumn(kind: "koc" | "official"): void {
    const key: FullCopyKey = kind === "koc" ? "koc-full" : "official-full";
    const script = kind === "koc" ? kocScript : officialScript;
    const disclosureLabel =
      script.commercial_disclosure?.trim() || fallbackDisclosure.label;
    const officialChannelMarker =
      kind === "official"
        ? officialScript.official_channel_marker?.trim() || "未测"
        : undefined;
    const fullText = buildFullScriptCopyText({
      kind,
      script,
      disclosureLabel,
      officialChannelMarker,
      hashtags: activeHashtags,
    });
    if (!fullText) return;
    setFullCopyState((previous) => ({ ...previous, [key]: "copied" }));
    void copyTextToClipboard(fullText).then((ok) => {
      if (!ok) {
        setFullCopyState((previous) => ({ ...previous, [key]: "failed" }));
      }
    });
  }

  function handleCopyHashtags(): void {
    if (activeHashtags.length === 0) return;
    setHashtagCopyState("copied");
    void copyTextToClipboard(activeHashtags.join(" ")).then((ok) => {
      if (!ok) {
        setHashtagCopyState("failed");
      }
    });
  }

  async function handleExport(format: DraftExportFormat): Promise<void> {
    if (!draft) return;
    setExportError(null);
    setExportFeedback(null);
    setExportingFormat(format);
    try {
      await downloadDraftExport(draft.id, format);
      setExportFeedback(format === "md" ? "已导出 Markdown" : "已导出 JSON");
    } catch (error) {
      setExportError(`导出失败：${getErrorMessage(error)}`);
    } finally {
      setExportingFormat(null);
    }
  }

  function handleSelectDraft(id: string): void {
    if (id === selectedDraftId || actionsBusy) return;
    setSelectedDraftId(id);
    setFeedback(null);
    setErrorText(null);
    setExportFeedback(null);
    setExportError(null);
  }

  function handleSaveDraftChanges(): void {
    if (
      !draft ||
      isLocked ||
      !canTransitionDraftSignoff(signoffState, "START_SAVE")
    ) {
      return;
    }
    const hashtagsToSave =
      hashtagInputDraft.trim().length > 0
        ? mergeHashtagLists(
            activeHashtags,
            parseEmbeddedHashtagText(hashtagInputDraft),
          )
        : activeHashtags;
    if (hashtagInputDraft.trim().length > 0) {
      setEmbeddedHashtagText(hashtagsToSave.join(" "));
      setHashtagInputDraft("");
    }
    setFeedback(null);
    setErrorText(null);
    dispatchSignoff({ type: "START_SAVE" });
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
        embedded_hashtags: hashtagsToSave,
        approval_checklist: checklist.map(({ id, checked }) => ({
          id,
          checked,
        })),
      },
    });
  }

  function handleToggleChecklist(itemId: string, checked: boolean): void {
    if (
      isLocked ||
      !canTransitionDraftSignoff(signoffState, "TOGGLE_CHECKLIST")
    ) {
      return;
    }
    const nextChecklist = checklist.map((item) =>
      item.id === itemId ? { ...item, checked } : item,
    );
    setChecklist(nextChecklist);
    const metrics = computeChecklistMetrics(
      nextChecklist,
      draft?.disclosure_checks,
    );
    dispatchSignoff({
      type: "TOGGLE_CHECKLIST",
      checklistTotal: metrics.checklistTotal,
      checkedCount: metrics.checkedCount,
      uncheckedCount: metrics.uncheckedCount,
      failedDisclosureCount: metrics.failedDisclosureCount,
    });
  }

  function handleLockDraft(): void {
    if (
      !draft ||
      isLocked ||
      !readiness.ready ||
      !canTransitionDraftSignoff(signoffState, "START_LOCK")
    ) {
      return;
    }
    setFeedback(null);
    setErrorText(null);
    dispatchSignoff({ type: "START_LOCK" });
    lockMutation.mutate({
      id: draft.id,
      approvalChecklist: checklist.map(({ id, checked }) => ({
        id,
        checked,
      })),
    });
  }

  function handleRegenerateDraft(draftId: string): void {
    if (
      isLocked ||
      actionsBusy ||
      !canTransitionDraftSignoff(signoffState, "START_REGENERATE")
    ) {
      return;
    }
    setFeedback(null);
    setErrorText(null);
    dispatchSignoff({ type: "START_REGENERATE" });
    regenerateMutation.mutate(draftId);
  }

  function updateScriptSegment(
    kind: "koc" | "official",
    key: ScriptSegmentKey,
    value: string,
  ): void {
    if (isLocked || !canTransitionDraftSignoff(signoffState, "EDIT_TEXT")) {
      return;
    }
    if (kind === "koc") {
      setKocScript((previous) => ({ ...previous, [key]: value }));
    } else {
      setOfficialScript((previous) => ({ ...previous, [key]: value }));
    }
    dispatchSignoff({ type: "EDIT_TEXT" });
  }

  function commitHashtagTokens(rawTokens: string): void {
    if (isLocked || !canTransitionDraftSignoff(signoffState, "EDIT_TEXT")) {
      return;
    }
    const incoming = parseEmbeddedHashtagText(rawTokens);
    setHashtagInputDraft("");
    if (incoming.length === 0) return;
    const merged = mergeHashtagLists(activeHashtags, incoming);
    if (
      merged.length === activeHashtags.length &&
      merged.every((tag, idx) => tag === activeHashtags[idx])
    ) {
      return;
    }
    setEmbeddedHashtagText(merged.join(" "));
    dispatchSignoff({ type: "EDIT_TEXT" });
  }

  function removeHashtagChip(tagToRemove: string): void {
    if (isLocked || !canTransitionDraftSignoff(signoffState, "EDIT_TEXT")) {
      return;
    }
    const target = tagToRemove.toLowerCase();
    const nextTags = activeHashtags.filter(
      (tag) => tag.toLowerCase() !== target,
    );
    setEmbeddedHashtagText(nextTags.join(" "));
    dispatchSignoff({ type: "EDIT_TEXT" });
  }

  function renderDraftRow(entry: DraftItem): ReactNode {
    const selected = entry.id === effectiveDraftId;
    const rowStatus = draftStatusMeta(entry.status);
    const title = entry.brief_title ?? entry.brief?.title ?? "未命名脚本";
    return (
      <li
        key={entry.id}
        className="border-b border-[var(--border-subtle)] last:border-b-0"
      >
        <button
          type="button"
          onClick={() => handleSelectDraft(entry.id)}
          aria-current={selected ? "true" : undefined}
          className={cn(
            "flex w-full items-start gap-2.5 px-3 py-3 text-left transition-colors duration-[120ms]",
            selected
              ? "rounded-[8px] bg-[var(--sidebar-active-bg)]"
              : "bg-transparent hover:bg-[var(--bg-subtle)]",
          )}
        >
          <span
            aria-hidden="true"
            className="status-dot mt-1.5"
            style={{ backgroundColor: rowStatus.dotColorVar }}
          />
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-[13px] leading-[19px] font-semibold text-[var(--text-primary)]">
              {title}
            </span>
            <span className="flex flex-wrap items-center justify-between gap-2 text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
              <span>
                {normalizeCountryCode(entry.country_code)} /{" "}
                {entry.locale || "未测"}
              </span>
              <span className="font-medium text-[var(--text-secondary)]">
                {rowStatus.label}
              </span>
            </span>
          </span>
        </button>
      </li>
    );
  }

  function renderColumnHeader(kind: "koc" | "official"): ReactNode {
    const isKoc = kind === "koc";
    const heading = isKoc
      ? "达人种草稿（第一人称真实体验）"
      : "品牌官方稿（专业解答与安全说明）";
    const copyKey: FullCopyKey = isKoc ? "koc-full" : "official-full";
    const copyState = fullCopyState[copyKey] ?? "idle";
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3
          id={`draft-column-${kind}`}
          className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]"
        >
          {heading}
        </h3>
        <div className="flex items-center gap-2">
          {copyState === "failed" ? (
            <span className="text-[12px] leading-[18px] text-[var(--danger-fg)]">
              复制失败
            </span>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => handleCopyFullColumn(kind)}
            className={DISABLED_BUTTON_CLASS}
          >
            <Icon icon={copyState === "copied" ? Check : Copy} size={13} />
            {copyState === "copied" ? "已复制" : "复制含合规标识全文"}
          </Button>
        </div>
      </div>
    );
  }

  function renderBottomCopyBar(kind: "koc" | "official"): ReactNode {
    const copyKey: FullCopyKey = kind === "koc" ? "koc-full" : "official-full";
    const copyState = fullCopyState[copyKey] ?? "idle";
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
        <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
          {kind === "koc" ? "达人种草稿完整复制" : "品牌官方稿完整复制"}
        </span>
        <div className="flex items-center gap-2">
          {copyState === "failed" ? (
            <span className="text-[12px] leading-[18px] text-[var(--danger-fg)]">
              复制失败
            </span>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => handleCopyFullColumn(kind)}
            className={DISABLED_BUTTON_CLASS}
          >
            <Icon icon={copyState === "copied" ? Check : Copy} size={13} />
            {copyState === "copied" ? "已复制" : "复制含合规标识全文"}
          </Button>
        </div>
      </div>
    );
  }

  function renderDisclosureBar(
    kind: "koc" | "official",
    stretchHeight = false,
  ): ReactNode {
    const isKoc = kind === "koc";
    const script = isKoc ? kocScript : officialScript;
    const disclosureLabel =
      script.commercial_disclosure?.trim() || fallbackDisclosure.label;
    const officialChannelMarker =
      officialScript.official_channel_marker?.trim() || "未测";

    return (
      <div
        className={cn(
          "rounded-[10px] bg-[var(--warning-bg)] px-3.5 py-2.5",
          stretchHeight && "h-full",
        )}
      >
        <p className="text-[13px] leading-[20px] font-semibold text-[var(--text-primary)]">
          当地广告合作标识：{disclosureLabel || "未测"}
        </p>
        {!isKoc ? (
          <p className="mt-0.5 text-[12px] leading-[18px] font-medium text-[var(--warning-fg)]">
            官方频道标识：{officialChannelMarker}
          </p>
        ) : null}
      </div>
    );
  }

  function renderSegmentCell(
    kind: "koc" | "official",
    paragraph: ParagraphSpec,
    withTopDivider = false,
  ): ReactNode {
    const script = kind === "koc" ? kocScript : officialScript;
    const text = scriptFieldValue(script, paragraph.field);
    const copyState = paragraphCopyState[paragraph.copyKey] ?? "idle";
    const textareaId = `draft-${paragraph.copyKey}`;
    const copyDisabled = text.trim().length === 0;

    return (
      <div
        key={paragraph.copyKey}
        data-testid={`draft-segment-${kind}-${paragraph.segmentTestKey}`}
        className={cn(
          "flex min-w-0 flex-col gap-1.5",
          withTopDivider && "border-t border-[var(--border-subtle)] pt-3",
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={textareaId}
            className="inline-flex items-center gap-1.5 text-[13px] leading-[18px] font-medium tabular-nums text-[var(--text-secondary)]"
          >
            <span className="font-mono text-[11px] font-semibold text-[var(--text-muted)]">
              {paragraph.timecode}
            </span>
            <span>{paragraph.label}</span>
          </label>
          <div className="flex items-center gap-2">
            {copyState === "failed" ? (
              <span className="text-[12px] leading-[18px] text-[var(--danger-fg)]">
                复制失败
              </span>
            ) : null}
            <Button
              type="button"
              variant="tertiary"
              size="sm"
              aria-label={paragraph.copyAriaLabel}
              disabled={copyDisabled}
              onClick={() => handleCopyParagraph(paragraph.copyKey, text)}
              className={DISABLED_BUTTON_CLASS}
            >
              <Icon icon={copyState === "copied" ? Check : Copy} size={14} />
              {copyState === "copied" ? "已复制" : "复制"}
            </Button>
          </div>
        </div>
        <textarea
          id={textareaId}
          value={text}
          rows={paragraph.rows}
          readOnly={isLocked}
          disabled={isLocked}
          placeholder="暂无内容"
          onChange={(event) =>
            updateScriptSegment(kind, paragraph.field, event.target.value)
          }
          className="min-h-[76px] w-full resize-y rounded-[8px] border border-transparent bg-[var(--bg-subtle)] px-3 py-2 text-[13px] leading-[22px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--brand-primary)] focus:bg-[var(--bg-elevated)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand-primary)] disabled:cursor-not-allowed disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
        />
      </div>
    );
  }

  function renderScriptCanvas(): ReactNode {
    if (viewMode === "split") {
      return (
        <div
          data-testid="drafts-split-grid"
          className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2"
        >
          <h3
            id="draft-column-koc"
            className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]"
          >
            达人种草稿（第一人称真实体验）
          </h3>
          <h3
            id="draft-column-official"
            className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]"
          >
            品牌官方稿（专业解答与安全说明）
          </h3>

          {renderDisclosureBar("koc", true)}
          {renderDisclosureBar("official", true)}

          {renderSegmentCell("koc", KOC_PARAGRAPHS[0], true)}
          {renderSegmentCell("official", OFFICIAL_PARAGRAPHS[0], true)}

          {renderSegmentCell("koc", KOC_PARAGRAPHS[1], true)}
          {renderSegmentCell("official", OFFICIAL_PARAGRAPHS[1], true)}

          {renderSegmentCell("koc", KOC_PARAGRAPHS[2], true)}
          {renderSegmentCell("official", OFFICIAL_PARAGRAPHS[2], true)}

          {renderBottomCopyBar("koc")}
          {renderBottomCopyBar("official")}
        </div>
      );
    }

    const kind: "koc" | "official" = viewMode;
    const paragraphs = kind === "koc" ? KOC_PARAGRAPHS : OFFICIAL_PARAGRAPHS;
    return (
      <article
        aria-labelledby={`draft-column-${kind}`}
        className="flex min-w-0 flex-col gap-4"
      >
        <div className="flex flex-col gap-2.5">
          {renderColumnHeader(kind)}
          {renderDisclosureBar(kind, false)}
        </div>
        <div className="flex flex-col gap-4">
          {paragraphs.map((paragraph) =>
            renderSegmentCell(kind, paragraph, true),
          )}
        </div>
      </article>
    );
  }

  function renderDraftStudio(currentDraft: DraftItem): ReactNode {
    const studioStatus = draftStatusMeta(currentDraft.status);

    return (
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex min-w-0 flex-col gap-5 rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-5">
          <div className="flex flex-col gap-3 border-b border-[var(--border-subtle)] pb-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[18px] leading-[26px] font-semibold text-[var(--text-primary)]">
                    {briefTitle ?? "未关联选题单"}
                  </h2>
                  <StatusBadge
                    variant={studioStatus.variant}
                    className="border-0 py-0.5"
                  >
                    {studioStatus.label}
                  </StatusBadge>
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
                  <span>
                    {normalizeCountryCode(currentDraft.country_code)} /{" "}
                    {currentDraft.locale || "未测"}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>第 {currentDraft.version ?? 1} 版</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    关联产品档案：
                    <span className="font-medium text-[var(--text-secondary)]">
                      {profileName}
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>共 {activeHashtags.length} 个 Hashtag</span>
                  {signoffState.hasUnsavedTextEdits && !isLocked ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[var(--warning-fg)]">
                        有未保存修改
                      </span>
                    </>
                  ) : null}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!currentDraft.brief_id}
                  onClick={() => {
                    if (!currentDraft.brief_id) return;
                    router.push(
                      `/briefs?brief_id=${encodeURIComponent(
                        currentDraft.brief_id,
                      )}`,
                    );
                  }}
                  className={DISABLED_BUTTON_CLASS}
                >
                  <Icon icon={ClipboardList} size={14} />
                  查看选题单
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handleSaveDraftChanges}
                  disabled={isLocked || actionsBusy}
                  aria-busy={saveMutation.isPending || undefined}
                  className={DISABLED_BUTTON_CLASS}
                >
                  <Icon icon={Save} size={14} />
                  保存修改
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => handleRegenerateDraft(currentDraft.id)}
                  disabled={isLocked || actionsBusy}
                  aria-busy={regenerateMutation.isPending || undefined}
                  className={DISABLED_BUTTON_CLASS}
                >
                  <Icon
                    icon={RefreshCw}
                    size={14}
                    className={
                      regenerateMutation.isPending ? "animate-spin" : undefined
                    }
                  />
                  重新生成脚本
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleExport("json")}
                  disabled={exportingFormat !== null}
                  aria-busy={exportingFormat === "json" || undefined}
                  className={DISABLED_BUTTON_CLASS}
                >
                  <Icon icon={Download} size={14} />
                  导出 JSON
                </Button>
              </div>
            </div>

            {feedback ? (
              <p
                role="status"
                className="rounded-[10px] bg-[var(--success-bg)] px-3.5 py-2 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
              >
                {feedback}
              </p>
            ) : null}
            {errorText ? (
              <p
                role="alert"
                className="rounded-[10px] bg-[var(--danger-bg)] px-3.5 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
              >
                {errorText}
              </p>
            ) : null}
            {exportFeedback ? (
              <p
                role="status"
                className="rounded-[10px] bg-[var(--success-bg)] px-3.5 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
              >
                {exportFeedback}
              </p>
            ) : null}
            {exportError ? (
              <p
                role="alert"
                className="rounded-[10px] bg-[var(--danger-bg)] px-3.5 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
              >
                {exportError}
              </p>
            ) : null}
          </div>

          <div
            data-testid="drafts-hashtag-editor"
            className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--bg-subtle)] px-3 py-2"
          >
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              <label
                htmlFor="draft-embedded-hashtags"
                className="shrink-0 text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]"
              >
                嵌入 Hashtag
              </label>
              {activeHashtags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-[9999px] bg-[var(--bg-elevated)] px-2.5 py-0.5 font-mono text-[12px] leading-[18px] text-[var(--text-primary)]"
                >
                  <span>{tag}</span>
                  {!isLocked ? (
                    <button
                      type="button"
                      aria-label={`移除 ${tag}`}
                      onClick={() => removeHashtagChip(tag)}
                      className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                    >
                      <Icon icon={X} size={12} />
                    </button>
                  ) : null}
                </span>
              ))}
              <input
                id="draft-embedded-hashtags"
                type="text"
                value={hashtagInputDraft}
                readOnly={isLocked}
                disabled={isLocked}
                placeholder={
                  activeHashtags.length === 0
                    ? "输入标签按回车添加，例如 #Milchpumpe"
                    : "添加标签..."
                }
                onChange={(event) => {
                  const nextVal = event.target.value;
                  if (/[\s,，;；]/.test(nextVal)) {
                    commitHashtagTokens(nextVal);
                  } else {
                    setHashtagInputDraft(nextVal);
                  }
                }}
                onKeyDown={(event) => {
                  if (isLocked) return;
                  if (event.key === "Enter" || event.key === ",") {
                    if (hashtagInputDraft.trim().length > 0) {
                      event.preventDefault();
                      commitHashtagTokens(hashtagInputDraft);
                    }
                  } else if (
                    event.key === "Backspace" &&
                    hashtagInputDraft.length === 0 &&
                    activeHashtags.length > 0
                  ) {
                    event.preventDefault();
                    removeHashtagChip(
                      activeHashtags[activeHashtags.length - 1],
                    );
                  }
                }}
                onBlur={() => {
                  if (hashtagInputDraft.trim().length > 0) {
                    commitHashtagTokens(hashtagInputDraft);
                  }
                }}
                className="min-w-[140px] flex-1 rounded-[6px] border border-transparent bg-transparent px-1.5 py-0.5 font-mono text-[12px] leading-[18px] text-[var(--text-primary)] placeholder:font-sans placeholder:text-[var(--text-muted)] focus:border-[var(--brand-primary)] focus:bg-[var(--bg-elevated)] focus:outline-none disabled:cursor-not-allowed disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
              />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span
                aria-live="polite"
                className={cn(
                  "text-[12px] leading-[18px]",
                  hashtagCopyState === "failed"
                    ? "text-[var(--danger-fg)]"
                    : "text-[var(--text-muted)]",
                )}
              >
                {hashtagCopyState === "failed"
                  ? "复制失败，请手动选择文本"
                  : ""}
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleCopyHashtags}
                disabled={activeHashtags.length === 0}
                className={DISABLED_BUTTON_CLASS}
              >
                <Icon
                  icon={hashtagCopyState === "copied" ? Check : Copy}
                  size={13}
                />
                {hashtagCopyState === "copied" ? "已复制" : "复制 Hashtag"}
              </Button>
            </div>
          </div>

          {renderScriptCanvas()}

          <section
            aria-label="定稿核对"
            className="flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[14px] leading-[20px] font-semibold text-[var(--text-primary)]">
                  定稿核对
                </h3>
                {isLocked ? (
                  <StatusBadge
                    variant="success"
                    icon={Lock}
                    className="border-0 py-0.5"
                  >
                    已定稿锁定
                  </StatusBadge>
                ) : (
                  <StatusBadge
                    variant={readiness.ready ? "success" : "warning"}
                    className="border-0 py-0.5 tabular-nums"
                  >
                    未勾选 {signoffState.uncheckedCount} 项
                  </StatusBadge>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handleLockDraft}
                  disabled={!readiness.ready || isLocked || actionsBusy}
                  aria-busy={lockMutation.isPending || undefined}
                  className={DISABLED_BUTTON_CLASS}
                >
                  <Icon icon={Lock} size={14} />
                  定稿锁定
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleExport("md")}
                  disabled={exportingFormat !== null}
                  aria-busy={exportingFormat === "md" || undefined}
                  className={DISABLED_BUTTON_CLASS}
                >
                  <Icon icon={Download} size={14} />
                  导出 Markdown
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              {checklist.length > 0 ? (
                checklist.map((item) => (
                  <label
                    key={item.id}
                    className={cn(
                      "inline-flex items-center gap-2 text-[13px] leading-[18px]",
                      isLocked
                        ? "cursor-not-allowed text-[var(--ink-disabled)]"
                        : "cursor-pointer text-[var(--text-primary)]",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 shrink-0 accent-[var(--brand-primary)] disabled:cursor-not-allowed"
                      checked={item.checked === true}
                      disabled={isLocked}
                      onChange={(event) =>
                        handleToggleChecklist(item.id, event.target.checked)
                      }
                    />
                    <span>{resolveChecklistPlainLabel(item)}</span>
                  </label>
                ))
              ) : (
                <p className="text-[12px] leading-[18px] text-[var(--warning-fg)]">
                  暂无定稿核对项，暂不能定稿锁定。
                </p>
              )}
            </div>

            <p
              aria-live="polite"
              className={cn(
                "text-[12px] leading-[18px] tabular-nums",
                isLocked || readiness.ready
                  ? "text-[var(--success-fg)]"
                  : "text-[var(--text-secondary)]",
              )}
            >
              {signoffPrompt}
            </p>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="脚本草稿"
        subtitle="同一选题的两份脚本，核对后即可定稿导出"
      />

      {draftsQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在加载脚本草稿"
          description="正在读取当前工作区的脚本草稿列表，请稍候。"
        />
      ) : draftsQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(draftsQuery.error)}
          title="草稿列表读取失败"
          description="无法读取脚本草稿列表；这不代表没有数据，请稍后重试。"
          details={getErrorMessage(draftsQuery.error)}
          onRetry={() => void draftsQuery.refetch()}
        />
      ) : !effectiveDraftId && drafts.length === 0 ? (
        <D10StateBoundary
          state="empty"
          title="当前工作区暂无脚本草稿"
          description="请先在选题单中确认通过并生成脚本，生成后会在这里展示。"
          actionLabel="前往选题单"
          onAction={() => router.push("/briefs")}
        />
      ) : (
        <>
          <section
            data-testid="drafts-summary-strip"
            aria-label="脚本草稿统计摘要"
            className="flex min-h-[36px] flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-1 text-[12px] leading-[18px]"
          >
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="status-dot bg-[var(--dot-brand)]"
                />
                <span>
                  脚本草稿总量{" "}
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {drafts.length}
                  </strong>{" "}
                  份（已定稿 {draftSummaryCounts.locked} / 待确认{" "}
                  {draftSummaryCounts.pending}）
                </span>
              </span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">
                ·
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="status-dot bg-[var(--dot-info)]"
                />
                <span>
                  当前人工核对进度{" "}
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {draft
                      ? `${checkedCount} / ${checklistTotal || 4} 项`
                      : "未测"}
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
                  当地广告合规标识{" "}
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {draft
                      ? `${fallbackDisclosure.countryCode} · ${activeDisclosureLabel}`
                      : "未测"}
                  </strong>
                </span>
              </span>
            </div>
            <SpringSegmentedTabs
              items={DRAFT_VIEW_TABS}
              value={viewMode}
              onValueChange={(id) => setViewMode(id as DraftViewMode)}
              size="sm"
              ariaLabel="脚本视图模式"
            />
          </section>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,280px)_minmax(0,1fr)]">
            <aside
              aria-label="草稿列表"
              className="powertools-card flex min-w-0 flex-col gap-3 bg-[var(--bg-elevated)] p-4"
            >
              <div>
                <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                  草稿列表
                </h2>
                <p className="mt-0.5 text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
                  共 {drafts.length} 份脚本
                </p>
              </div>
              {drafts.length > 0 ? (
                <ul className="flex flex-col">{drafts.map(renderDraftRow)}</ul>
              ) : (
                <D10StateBoundary
                  state="empty"
                  className="border-0 bg-[var(--bg-subtle)]"
                  title="草稿列表暂无其他条目"
                  description="可通过链接直接查看当前脚本，或前往选题单重新生成。"
                />
              )}
            </aside>

            <section className="flex min-w-0 flex-col gap-4">
              {!effectiveDraftId ? (
                <D10StateBoundary
                  state="empty"
                  title="尚未选择脚本"
                  description="请从左侧草稿列表选择一份脚本，或前往选题单生成新脚本。"
                  actionLabel="前往选题单"
                  onAction={() => router.push("/briefs")}
                />
              ) : draftQuery.isLoading ? (
                <D10StateBoundary
                  state="loading"
                  title="正在加载脚本内容"
                  description="正在读取两份脚本与定稿核对项，请稍候。"
                />
              ) : draftQuery.isError ? (
                <D10StateBoundary
                  state={mapApiErrorToD10State(draftQuery.error)}
                  title="脚本内容读取失败"
                  description="无法读取该脚本内容；这不代表没有数据，可能是脚本不存在或服务暂不可用。"
                  details={getErrorMessage(draftQuery.error)}
                  onRetry={() => void draftQuery.refetch()}
                />
              ) : !draft ? (
                <D10StateBoundary
                  state="empty"
                  title="未找到对应脚本"
                  description="当前脚本未返回可展示内容，请切换列表中的其他脚本重试。"
                />
              ) : !isDraftSynced ? (
                <D10StateBoundary
                  state="loading"
                  title="正在同步脚本内容"
                  description="正在将最新脚本与定稿核对项同步到编辑区。"
                />
              ) : (
                renderDraftStudio(draft)
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
