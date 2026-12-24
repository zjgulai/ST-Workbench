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
  type DraftLockReadiness,
} from "@/lib/trend-workbench";
import { normalizeNfc } from "@/lib/topic-radar";
import { PageHeader } from "@/components/ui/page-header";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { StatusBadge, type StatusBadgeVariant } from "@/components/ui/status-badge";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

type CopyState = "idle" | "copied" | "failed";
type ScriptSegmentKey = "hook_00_03s" | "body_03_20s" | "cta_20_30s";
type ParagraphCopyKey =
  | "koc-hook"
  | "koc-body"
  | "koc-cta"
  | "official-hook"
  | "official-body"
  | "official-cta";

type DraftDetailExtra = Readonly<{
  brief?: BriefItem | null;
  profile?: { name?: string | null } | null;
}>;

type ParagraphSpec = Readonly<{
  field: ScriptSegmentKey;
  label: string;
  copyAriaLabel: string;
  copyKey: ParagraphCopyKey;
  rows: number;
}>;

const DISABLED_BUTTON_CLASS =
  "disabled:cursor-not-allowed disabled:border-[var(--border-hairline)] disabled:bg-[var(--neutral-bg)] disabled:text-[var(--text-muted)]";

const KOC_PARAGRAPHS: readonly ParagraphSpec[] = [
  {
    field: "hook_00_03s",
    label: "0-3 秒开场",
    copyAriaLabel: "复制开场 0-3 秒",
    copyKey: "koc-hook",
    rows: 3,
  },
  {
    field: "body_03_20s",
    label: "3-20 秒痛点与体验",
    copyAriaLabel: "复制痛点与体验 3-20 秒",
    copyKey: "koc-body",
    rows: 6,
  },
  {
    field: "cta_20_30s",
    label: "20-30 秒结尾引导",
    copyAriaLabel: "复制结尾引导 20-30 秒",
    copyKey: "koc-cta",
    rows: 3,
  },
];

const OFFICIAL_PARAGRAPHS: readonly ParagraphSpec[] = [
  {
    field: "hook_00_03s",
    label: "0-3 秒开场",
    copyAriaLabel: "复制开场 0-3 秒",
    copyKey: "official-hook",
    rows: 3,
  },
  {
    field: "body_03_20s",
    label: "3-20 秒产品解答",
    copyAriaLabel: "复制产品解答 3-20 秒",
    copyKey: "official-body",
    rows: 6,
  },
  {
    field: "cta_20_30s",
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
} {
  if (status === "locked") return { label: "已定稿", variant: "success" };
  return { label: "待确认", variant: "warning" };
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

function resolveReadinessPlainMessage(
  readiness: DraftLockReadiness,
  checklistCount: number,
  isLocked: boolean,
): string {
  if (isLocked) return "已定稿锁定，仅可复制与导出。";
  if (checklistCount === 0) return "暂无定稿核对项，暂不能定稿锁定。";
  if (readiness.uncheckedCount > 0 && readiness.failedDisclosureCount > 0) {
    return `还有 ${readiness.uncheckedCount} 项未勾选，另有 ${readiness.failedDisclosureCount} 项自动核对未通过，暂不能定稿锁定。`;
  }
  if (readiness.uncheckedCount > 0) {
    return `还有 ${readiness.uncheckedCount} 项未勾选，全部勾选后即可定稿锁定。`;
  }
  if (readiness.failedDisclosureCount > 0) {
    return `有 ${readiness.failedDisclosureCount} 项自动核对未通过，暂不能定稿锁定。`;
  }
  return readiness.ready
    ? "核对全部完成，可以定稿锁定。"
    : "暂不能定稿锁定。";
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
  const [paragraphCopyState, setParagraphCopyState] = useState<
    Partial<Record<ParagraphCopyKey, CopyState>>
  >({});

  const syncedDraftKeyRef = useRef<string | null>(null);
  const appliedUrlDraftIdRef = useRef<string | null>(null);

  const draftsQuery = useQuery({
    queryKey: ["trend-workbench", "drafts", { limit: 100 }],
    queryFn: () => fetchDrafts({ limit: 100 }),
  });

  const draftQuery = useQuery({
    queryKey: ["trend-workbench", "draft", selectedDraftId],
    queryFn: async () => {
      if (!selectedDraftId) {
        throw new Error("未选择脚本");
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
    setHashtagCopyState("idle");
    setParagraphCopyState({});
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
      applyDraftDetail(res);
      setFeedback(`已保存修改（第 ${res.draft.version ?? 1} 版）`);
      setErrorText(null);
      invalidateDraftQueries(res.draft.id);
    },
    onError: (error) => {
      setErrorText(`保存修改失败：${getErrorMessage(error)}`);
      setFeedback(null);
    },
  });

  const regenerateMutation = useMutation({
    mutationFn: (id: string) =>
      regenerateDraft(id, { preserve_checklist: false }),
    onSuccess: (res) => {
      applyDraftDetail(res);
      setFeedback(
        `已重新生成脚本（第 ${
          res.draft.version ?? 1
        } 版），定稿核对项已重置`,
      );
      setErrorText(null);
      invalidateDraftQueries(res.draft.id);
    },
    onError: (error) => {
      setErrorText(`重新生成脚本失败：${getErrorMessage(error)}`);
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
      setFeedback(`已定稿锁定（第 ${res.draft.version ?? 1} 版）`);
      setErrorText(null);
      invalidateDraftQueries(res.draft.id);
    },
    onError: (error) => {
      setErrorText(`定稿锁定失败：${getErrorMessage(error)}`);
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
  const readiness = isDraftReadyToLock(checklist, draft?.disclosure_checks);
  const fallbackDisclosure = resolveCountryDisclosure(draft?.country_code);

  async function handleCopyParagraph(
    key: ParagraphCopyKey,
    text: string,
  ): Promise<void> {
    if (text.trim().length === 0) return;
    const ok = await copyTextToClipboard(text);
    setParagraphCopyState((previous) => ({
      ...previous,
      [key]: ok ? "copied" : "failed",
    }));
  }

  async function handleCopyHashtags(): Promise<void> {
    if (activeHashtags.length === 0) return;
    const ok = await copyTextToClipboard(activeHashtags.join(" "));
    setHashtagCopyState(ok ? "copied" : "failed");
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
    if (id === selectedDraftId) return;
    setSelectedDraftId(id);
    setFeedback(null);
    setErrorText(null);
    setExportFeedback(null);
    setExportError(null);
  }

  function handleSaveDraftChanges(): void {
    if (!draft || isLocked) return;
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
    if (!draft || isLocked || !readiness.ready) return;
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

  function renderDraftRow(entry: DraftItem): ReactNode {
    const selected = entry.id === selectedDraftId;
    const rowStatus = draftStatusMeta(entry.status);
    const title = entry.brief_title ?? entry.brief?.title ?? "未命名脚本";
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
          <span className="flex flex-wrap items-center gap-1.5 text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
            <span>
              {normalizeCountryCode(entry.country_code)} /{" "}
              {entry.locale || "未测"}
            </span>
            <StatusBadge variant={rowStatus.variant}>
              {rowStatus.label}
            </StatusBadge>
          </span>
        </button>
      </li>
    );
  }

  function renderIdentityColumn(kind: "koc" | "official"): ReactNode {
    const isKoc = kind === "koc";
    const script = isKoc ? kocScript : officialScript;
    const heading = isKoc
      ? "达人种草稿（第一人称真实体验）"
      : "品牌官方稿（专业解答与安全说明）";
    const paragraphs = isKoc ? KOC_PARAGRAPHS : OFFICIAL_PARAGRAPHS;
    const disclosureLabel =
      script.commercial_disclosure?.trim() || fallbackDisclosure.label;
    const officialChannelMarker =
      officialScript.official_channel_marker?.trim() || "未测";

    return (
      <article
        aria-labelledby={`draft-column-${kind}`}
        className="flex min-w-0 flex-col gap-4 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4"
      >
        <div className="flex flex-col gap-2">
          <h3
            id={`draft-column-${kind}`}
            className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]"
          >
            {heading}
          </h3>
          <div className="rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-2">
            <p className="text-[13px] leading-[20px] font-semibold text-[var(--text-primary)]">
              当地广告合作标识：{disclosureLabel || "未测"}
            </p>
            {!isKoc ? (
              <p className="mt-0.5 text-[12px] leading-[18px] font-medium text-[var(--warning-fg)]">
                官方频道标识：{officialChannelMarker}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col gap-3">
          {paragraphs.map((paragraph) => {
            const text = scriptFieldValue(script, paragraph.field);
            const copyState = paragraphCopyState[paragraph.copyKey] ?? "idle";
            const textareaId = `draft-${paragraph.copyKey}`;
            const copyDisabled = text.trim().length === 0;
            return (
              <div
                key={paragraph.copyKey}
                className="flex flex-col gap-1.5 border-b border-[var(--border-hairline)] pb-3 last:border-b-0 last:pb-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={textareaId}
                    className="text-[13px] leading-[18px] font-medium tabular-nums text-[var(--text-secondary)]"
                  >
                    {paragraph.label}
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
                      onClick={() =>
                        void handleCopyParagraph(paragraph.copyKey, text)
                      }
                      className={DISABLED_BUTTON_CLASS}
                    >
                      <Icon
                        icon={copyState === "copied" ? Check : Copy}
                        size={14}
                      />
                      {copyState === "copied" ? "已复制" : "复制"}
                    </Button>
                  </div>
                </div>
                <textarea
                  id={textareaId}
                  value={text}
                  rows={paragraph.rows}
                  disabled={isLocked}
                  placeholder="暂无内容"
                  onChange={(event) =>
                    updateScriptSegment(
                      kind,
                      paragraph.field,
                      event.target.value,
                    )
                  }
                  className="min-h-[76px] w-full resize-y rounded-[4px] border-0 bg-transparent px-0 py-1 text-[13px] leading-[22px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:bg-[var(--surface-secondary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand-primary)] disabled:cursor-not-allowed disabled:bg-[var(--neutral-bg)] disabled:px-2 disabled:py-1.5 disabled:text-[var(--text-muted)]"
                />
              </div>
            );
          })}
        </div>
      </article>
    );
  }

  function renderDraftStudio(currentDraft: DraftItem): ReactNode {
    const studioStatus = draftStatusMeta(currentDraft.status);
    const readinessMessage = resolveReadinessPlainMessage(
      readiness,
      checklist.length,
      isLocked,
    );

    return (
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[18px] leading-[26px] font-semibold text-[var(--text-primary)]">
                  {briefTitle ?? "未关联选题单"}
                </h2>
                <StatusBadge variant={studioStatus.variant}>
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
                onClick={() => {
                  if (isLocked || actionsBusy) return;
                  regenerateMutation.mutate(currentDraft.id);
                }}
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
              className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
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
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] leading-[18px] tabular-nums text-[var(--text-secondary)]">
              关联产品档案：
              <span className="font-medium text-[var(--text-primary)]">
                {profileName}
              </span>
              <span className="mx-1.5 text-[var(--text-muted)]" aria-hidden="true">
                ·
              </span>
              共 {activeHashtags.length} 个 Hashtag
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleCopyHashtags()}
                disabled={activeHashtags.length === 0}
                className={DISABLED_BUTTON_CLASS}
              >
                <Icon
                  icon={hashtagCopyState === "copied" ? Check : Copy}
                  size={14}
                />
                {hashtagCopyState === "copied" ? "已复制" : "复制 Hashtag"}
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
                  ? "已复制 Hashtag"
                  : hashtagCopyState === "failed"
                    ? "复制失败，请手动选择文本"
                    : ""}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {activeHashtags.length > 0 ? (
              activeHashtags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center rounded-[4px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-2 py-1 font-mono text-[12px] leading-[18px] text-[var(--text-primary)]"
                >
                  {tag}
                </span>
              ))
            ) : (
              <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                暂无关联的 Hashtag
              </span>
            )}
          </div>
          <InputField
            label="嵌入 Hashtag"
            value={embeddedHashtagText}
            disabled={isLocked}
            placeholder="#Milchpumpe #StillenMama"
            onChange={(event) => setEmbeddedHashtagText(event.target.value)}
            containerClassName="max-w-md"
          />
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {renderIdentityColumn("koc")}
          {renderIdentityColumn("official")}
        </div>

        <section
          aria-label="定稿核对"
          className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                定稿核对
              </h3>
              {isLocked ? (
                <StatusBadge variant="success" icon={Lock}>
                  已定稿锁定
                </StatusBadge>
              ) : (
                <StatusBadge
                  variant={readiness.ready ? "success" : "warning"}
                  className="tabular-nums"
                >
                  未勾选 {readiness.uncheckedCount} 项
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

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {checklist.length > 0 ? (
              checklist.map((item) => (
                <label
                  key={item.id}
                  className={cn(
                    "inline-flex items-center gap-2 text-[13px] leading-[18px]",
                    isLocked
                      ? "cursor-not-allowed text-[var(--text-muted)]"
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

          <p className="text-[12px] leading-[18px] tabular-nums text-[var(--text-secondary)]">
            {readinessMessage}
          </p>
        </section>
      </div>
    );
  }

  return (
    <>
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
      ) : !selectedDraftId && drafts.length === 0 ? (
        <D10StateBoundary
          state="empty"
          title="当前工作区暂无脚本草稿"
          description="请先在选题单中确认通过并生成脚本，生成后会在这里展示。"
          actionLabel="前往选题单"
          onAction={() => router.push("/briefs")}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,280px)_minmax(0,1fr)]">
          <aside
            aria-label="草稿列表"
            className="flex min-w-0 flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3"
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
              <ul className="flex max-h-[70vh] flex-col gap-2 overflow-y-auto pr-0.5">
                {drafts.map(renderDraftRow)}
              </ul>
            ) : (
              <D10StateBoundary
                state="empty"
                title="草稿列表暂无其他条目"
                description="可通过链接直接查看当前脚本，或前往选题单重新生成。"
              />
            )}
          </aside>

          <section className="flex min-w-0 flex-col gap-4">
            {!selectedDraftId ? (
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
      )}
    </>
  );
}
