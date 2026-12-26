"use client";

import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { Play, RotateCcw, Upload, Wand2 } from "lucide-react";
import {
  parseSeoKeywords,
  commitSeoKeywords,
  normalizeSeoKeywordCandidate,
  type SeoCollectMode,
  type SeoKeywordCandidate,
  type SeoKeywordParsePayload,
  type SeoKeywordParseResponse,
  type SeoQuotaEstimate,
} from "@/lib/api/topic-radar";
import { ApiError } from "@/lib/api-client";
import {
  AUTO_COLLECT_PLATFORMS,
  COUNTRY_LABELS,
  formatProductLineLabel,
  platformDisplay,
} from "@/lib/topic-radar";
import {
  canTransitionSeoImport,
  clearSeoImportDraft,
  createInitialSeoImportState,
  loadSeoImportDraft,
  normalizeSeoCollectMode,
  reduceSeoImportMachine,
  saveSeoImportDraft,
  type SeoImportStateName,
} from "@/lib/machines/seoImportMachine";
import { sanitizeDisplayText } from "@/lib/text-sanitize";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import {
  CheckboxChip,
  SelectField,
  TextareaField,
} from "@/components/ui/form-controls";
import { StatusBadge } from "@/components/ui/status-badge";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import {
  SpringSegmentedTabs,
  type SegmentedTabItem,
} from "@/components/ui/SpringSegmentedTabs";
import { Icon } from "@/components/ui/icon";

export type SeoImportModalProps = Readonly<{
  open: boolean;
  onClose: () => void;
  onCommitted: () => void;
  initialCountry?: string;
  initialCountryCode?: string;
  initialProductLine?: string;
}>;

const SAMPLE_TSV = [
  "国家\t品线\t细分品类\t功能/场景细分\t核心SEO词\t英语翻译参考",
  "UK\t吸奶器(P0)\t吸奶器\t便携可穿戴\tportable/wearable breast pump\tPortable Wearable Breast Pump",
  "DE\t吸奶器(P0)\t吸奶器\t免提静音\tMilchpumpe äöüß\tBreast Pump",
  "PL\t服纺(P1)\t哺乳内衣\t外出哺乳\tbiustonosz do karmienia\tNursing Bra",
  "DE\t喂养(P0)\t奶瓶清洗机\t免手洗消毒\tFlaschensterilisator\tBottle Washer",
  "FR\t婴幼儿(P0)\t白噪音机\t夜灯安抚\tveilleuse bruit blanc\tWhite Noise Machine",
].join("\n");

const DEFAULT_COUNTRY_OPTIONS = [
  { value: "", label: "自动识别" },
  ...["UK", "DE", "FR", "IT", "ES", "PL", "Global"].map((code) => ({
    value: code,
    label: COUNTRY_LABELS[code] ?? code,
  })),
];

const DEFAULT_PRODUCT_LINE_OPTIONS = [
  { value: "", label: "自动识别" },
  { value: "吸奶器(P0)", label: "吸奶器(P0)" },
  { value: "喂养(P0)", label: "喂养(P0)" },
  { value: "婴幼儿(P0)", label: "婴幼儿(P0)" },
  { value: "服纺(P1)", label: "服纺(P1)" },
  { value: "家纺与出行(P1)", label: "家纺与出行(P1)" },
];

const PLATFORM_CHOICES: readonly Readonly<{
  value: (typeof AUTO_COLLECT_PLATFORMS)[number];
  shortLabel: string;
}>[] = [
  { value: "instagram", shortLabel: "IG" },
  { value: "tiktok", shortLabel: "TT" },
  { value: "youtube", shortLabel: "YT" },
];

const FSM_STATUS_META: Readonly<
  Record<SeoImportStateName, { label: string; dotColorVar: string }>
> = {
  idle_empty: { label: "待输入词表", dotColorVar: "var(--dot-neutral)" },
  editing_draft: { label: "草稿编辑中", dotColorVar: "var(--dot-info)" },
  parsing: { label: "正在解析", dotColorVar: "var(--dot-brand)" },
  preview_ready: { label: "可确认入库", dotColorVar: "var(--dot-healthy)" },
  committing: { label: "正在写入", dotColorVar: "var(--dot-brand)" },
  succeeded: { label: "已完成入库", dotColorVar: "var(--dot-healthy)" },
  quota_fallback: { label: "额度已满待切换", dotColorVar: "var(--dot-warning)" },
  error_recoverable: { label: "需处理提示", dotColorVar: "var(--dot-danger)" },
};

const DISABLED_CONTROL_CLASS =
  "disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)] disabled:hover:bg-[var(--bg-disabled)]";

type ParsedRow = Readonly<{
  candidate: SeoKeywordCandidate;
  hashtag: string;
  keyword: string;
  country: string;
  productLine: string;
  subScenario: string;
  englishRef: string;
  platforms: string[];
}>;

function displayOr(value: string | null | undefined, fallback = "未标注"): string {
  return typeof value === "string" && value.trim().length > 0
    ? sanitizeDisplayText(value.trim())
    : fallback;
}

function resolveProductLineOption(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return "";
  if (
    DEFAULT_PRODUCT_LINE_OPTIONS.some((option) => option.value === trimmed)
  ) {
    return trimmed;
  }
  const formatted = formatProductLineLabel(trimmed);
  if (
    DEFAULT_PRODUCT_LINE_OPTIONS.some((option) => option.value === formatted)
  ) {
    return formatted;
  }
  return "";
}

function formatNetworkModeLabel(mode: string): string {
  const normalized = mode.trim().toLowerCase();
  if (normalized === "live") return "实时查询";
  if (normalized === "restricted") return "受限保护";
  return "示例模式";
}

function estimateCallsForMode(
  estimate: SeoQuotaEstimate,
  mode: SeoCollectMode,
): number {
  if (mode === "defer") return 0;
  if (mode === "live_p0_only") return estimate.p0_platform_pairs;
  return estimate.total_platform_pairs;
}

function commitButtonLabel(
  mode: SeoCollectMode,
  committing: boolean,
  estimate: SeoQuotaEstimate | null,
): string {
  if (committing) {
    if (mode === "defer") return "正在存入待筛池";
    if (mode === "live_p0_only") return "正在存入并查核心词";
    return "正在存入并全量查询";
  }
  if (mode === "defer") return "确认存入待筛池 (0 额度)";
  if (mode === "live_p0_only") {
    return estimate
      ? `存入并仅查核心词 (${estimate.p0_platform_pairs} 组)`
      : "存入并仅查核心词 (推荐)";
  }
  return estimate
    ? `存入并立即全量查询 (${estimate.total_platform_pairs} 组)`
    : "存入并立即全量查询";
}

function extractCommitErrorInfo(error: unknown): {
  message: string;
  status: number | null;
  code: string | null;
} {
  if (error instanceof ApiError) {
    let code: string | null =
      error.kind === "quota_reached" ? "quota_reached" : null;
    if (
      error.detail &&
      typeof error.detail === "object" &&
      !Array.isArray(error.detail)
    ) {
      const detailRecord = error.detail as Record<string, unknown>;
      const rawCode =
        typeof detailRecord.code === "string"
          ? detailRecord.code
          : typeof detailRecord.error === "string"
            ? detailRecord.error
            : null;
      if (rawCode) code = rawCode;
    }
    if (
      !code &&
      error.message.toLowerCase().includes("daily_quota_reached")
    ) {
      code = "daily_quota_reached";
    }
    return {
      message: sanitizeDisplayText(
        error.message || "存入词库失败，请稍后重试。",
      ),
      status: error.status,
      code,
    };
  }
  const message =
    error instanceof Error ? error.message : "存入词库失败，请稍后重试。";
  const code = message.toLowerCase().includes("daily_quota_reached")
    ? "daily_quota_reached"
    : null;
  return {
    message: sanitizeDisplayText(message),
    status: null,
    code,
  };
}

function normalizeCandidate(
  candidate: SeoKeywordCandidate,
  defaultCountry: string,
  defaultProductLine: string,
  defaultEnglishRef: string,
): ParsedRow {
  const normalized = normalizeSeoKeywordCandidate(candidate, {
    country_code: defaultCountry || undefined,
    product_line: defaultProductLine || undefined,
    english_ref: defaultEnglishRef || undefined,
    fallback_platforms: AUTO_COLLECT_PLATFORMS,
  });
  return {
    candidate: normalized,
    hashtag: sanitizeDisplayText(normalized.hashtag),
    keyword: sanitizeDisplayText(normalized.keyword),
    country: normalized.country_code ?? "Global",
    productLine: displayOr(normalized.product_line),
    subScenario: displayOr(
      normalized.sub_scenario ?? normalized.sub_category,
    ),
    englishRef: displayOr(normalized.english_ref),
    platforms: normalized.platforms,
  };
}

export function SeoImportModal({
  open,
  onClose,
  onCommitted,
  initialCountry,
  initialCountryCode,
  initialProductLine,
}: SeoImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);

  const [machine, dispatch] = useReducer(
    reduceSeoImportMachine,
    undefined,
    () => createInitialSeoImportState("live_p0_only"),
  );
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [defaultCountry, setDefaultCountry] = useState("");
  const [defaultProductLine, setDefaultProductLine] = useState("");
  const [defaultEnglishRef, setDefaultEnglishRef] = useState("");
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [quotaEstimate, setQuotaEstimate] = useState<SeoQuotaEstimate | null>(
    null,
  );
  const [detectedHeaders, setDetectedHeaders] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);

  const resolvedInitialCountry = (
    initialCountryCode ??
    initialCountry ??
    ""
  ).trim();
  const resolvedInitialProductLine =
    resolveProductLineOption(initialProductLine);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;

    setDefaultCountry(resolvedInitialCountry);
    setDefaultProductLine(resolvedInitialProductLine);

    if (!justOpened) return;

    setFeedback(null);
    if (machine.status === "succeeded") {
      dispatch({ type: "RESET" });
    }
    if (machine.status === "idle_empty" || machine.status === "succeeded") {
      const savedDraft = loadSeoImportDraft();
      if (savedDraft && savedDraft.rawText.trim().length > 0) {
        dispatch({ type: "RESTORE_DRAFT", draft: savedDraft });
      }
    }
  }, [
    open,
    resolvedInitialCountry,
    resolvedInitialProductLine,
    machine.status,
  ]);

  const hasRows = rows.length > 0;
  const isParsing = machine.status === "parsing";
  const isCommitting = machine.status === "committing";
  const busy = isParsing || isCommitting;
  const canParse =
    !busy &&
    machine.rawText.trim().length > 0 &&
    canTransitionSeoImport(machine, "START_PARSE");
  const canCommit =
    !busy &&
    hasRows &&
    machine.status !== "quota_fallback" &&
    canTransitionSeoImport(machine, "START_COMMIT");

  const collectModeTabs: readonly SegmentedTabItem[] = useMemo(
    () => [
      { id: "defer", label: "仅存待筛 (0 额度)", disabled: isCommitting },
      { id: "live_p0_only", label: "仅查核心词 (推荐)", disabled: isCommitting },
      { id: "live_now", label: "立即全量查询", disabled: isCommitting },
    ],
    [isCommitting],
  );

  const selectedPlatformSummary = useMemo(() => {
    if (rows.length === 0) return "";
    const counts: Record<string, number> = {};
    for (const row of rows) {
      for (const platform of row.platforms) {
        counts[platform] = (counts[platform] ?? 0) + 1;
      }
    }
    return PLATFORM_CHOICES.map(
      (choice) => `${choice.shortLabel} ${counts[choice.value] ?? 0} 条`,
    ).join(" · ");
  }, [rows]);

  const prefillLabel = useMemo(() => {
    const parts: string[] = [];
    if (resolvedInitialCountry) {
      parts.push(
        COUNTRY_LABELS[resolvedInitialCountry] ?? resolvedInitialCountry,
      );
    }
    if (resolvedInitialProductLine) {
      parts.push(resolvedInitialProductLine);
    }
    return parts.join(" · ");
  }, [resolvedInitialCountry, resolvedInitialProductLine]);

  const estimatedCalls = quotaEstimate
    ? estimateCallsForMode(quotaEstimate, machine.collectMode)
    : null;
  const exceedsRemaining =
    quotaEstimate !== null &&
    estimatedCalls !== null &&
    estimatedCalls > quotaEstimate.remaining_daily_calls;

  function clearPreview(): void {
    setRows([]);
    setQuotaEstimate(null);
    setDetectedHeaders([]);
    setWarnings([]);
  }

  function handleRawTextChange(nextText: string): void {
    if (busy) return;
    setFeedback(null);
    dispatch({ type: "EDIT_TEXT", rawText: nextText });
    if (nextText.trim().length > 0) {
      saveSeoImportDraft({
        rawText: nextText,
        collectMode: machine.collectMode,
        updatedAt: Date.now(),
      });
    } else {
      clearSeoImportDraft();
    }
  }

  function handleCollectModeChange(nextId: string): void {
    if (isCommitting) return;
    const nextMode = normalizeSeoCollectMode(nextId);
    dispatch({ type: "SET_COLLECT_MODE", collectMode: nextMode });
    if (machine.rawText.trim().length > 0) {
      saveSeoImportDraft({
        rawText: machine.rawText,
        collectMode: nextMode,
        updatedAt: Date.now(),
      });
    }
  }

  function handleClearDraft(): void {
    if (busy) return;
    dispatch({ type: "CLEAR_DRAFT" });
    clearSeoImportDraft();
    clearPreview();
    setSelectedFileName(null);
    setFeedback(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handleFillSample(): void {
    if (busy) return;
    setFeedback(null);
    setSelectedFileName(null);
    clearPreview();
    dispatch({ type: "EDIT_TEXT", rawText: SAMPLE_TSV });
    saveSeoImportDraft({
      rawText: SAMPLE_TSV,
      collectMode: machine.collectMode,
      updatedAt: Date.now(),
    });
  }

  function applyParseResponse(response: SeoKeywordParseResponse): void {
    const nextRows = response.candidates.map((candidate) =>
      normalizeCandidate(
        candidate,
        defaultCountry,
        defaultProductLine,
        defaultEnglishRef,
      ),
    );
    setRows(nextRows);
    setQuotaEstimate(response.quota_estimate ?? null);
    setDetectedHeaders(response.detected_headers.map(sanitizeDisplayText));
    setWarnings(response.warnings.map(sanitizeDisplayText));
    if (nextRows.length === 0) {
      const warningNote =
        response.warnings.length > 0
          ? ` ${response.warnings.map(sanitizeDisplayText).join("；")}`
          : "";
      dispatch({
        type: "PARSE_ERROR",
        message: `未识别到可用的 SEO 关键词，请检查粘贴内容或文件格式。${warningNote}`,
      });
      return;
    }
    dispatch({ type: "PARSE_SUCCESS" });
    const skippedNote =
      response.skipped_count > 0 ? `，跳过 ${response.skipped_count} 行` : "";
    setFeedback(
      `已识别 ${nextRows.length} 条关键词${skippedNote}，请核对预估额度与策略后入库。`,
    );
  }

  async function runParsePayload(
    payload: SeoKeywordParsePayload,
  ): Promise<void> {
    if (busy) return;
    setFeedback(null);
    dispatch({ type: "START_PARSE" });
    try {
      const response = await parseSeoKeywords(payload);
      applyParseResponse(response);
    } catch (error) {
      clearPreview();
      const message =
        error instanceof Error
          ? sanitizeDisplayText(error.message)
          : "解析失败，请稍后重试。";
      const status = error instanceof ApiError ? error.status : null;
      dispatch({ type: "PARSE_ERROR", message, status });
    }
  }

  async function runParse(inputText: string): Promise<void> {
    if (busy) return;
    const trimmed = inputText.trim();
    if (trimmed.length === 0) {
      setFeedback(null);
      dispatch({ type: "START_PARSE" });
      dispatch({
        type: "PARSE_ERROR",
        message: "请先粘贴《欧洲SEO关键词》表格内容，或上传 .xlsx / .csv 文件。",
      });
      return;
    }
    await runParsePayload({ raw_text: trimmed });
  }

  async function handleFileChange(
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const file = event.target.files?.[0] ?? null;
    if (!file || busy) return;
    setFeedback(null);
    setSelectedFileName(file.name);
    clearPreview();
    const lowerName = file.name.toLowerCase();
    if (
      lowerName.endsWith(".csv") ||
      lowerName.endsWith(".tsv") ||
      lowerName.endsWith(".txt")
    ) {
      try {
        const content = await file.text();
        dispatch({ type: "EDIT_TEXT", rawText: content });
        if (content.trim().length > 0) {
          saveSeoImportDraft({
            rawText: content,
            collectMode: machine.collectMode,
            updatedAt: Date.now(),
          });
        }
        await runParsePayload({ raw_text: content, filename: file.name });
      } catch (error) {
        dispatch({ type: "START_PARSE" });
        dispatch({
          type: "PARSE_ERROR",
          message:
            error instanceof Error
              ? sanitizeDisplayText(error.message)
              : "读取文本文件失败，请重试。",
        });
      }
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = "";
      for (let index = 0; index < bytes.length; index += 1) {
        binary += String.fromCharCode(bytes[index] ?? 0);
      }
      const base64 = btoa(binary);
      await runParsePayload({ file_base64: base64, filename: file.name });
    } catch (error) {
      dispatch({ type: "START_PARSE" });
      dispatch({
        type: "PARSE_ERROR",
        message:
          error instanceof Error
            ? sanitizeDisplayText(error.message)
            : "读取 Excel 文件失败，请导出为 CSV 后重试。",
      });
    }
  }

  function toggleRowPlatform(rowIndex: number, platform: string): void {
    if (busy) return;
    setRows((current) =>
      current.map((row, index) => {
        if (index !== rowIndex) return row;
        const nextPlatforms = row.platforms.includes(platform)
          ? row.platforms.filter((item) => item !== platform)
          : [...row.platforms, platform];
        return {
          ...row,
          platforms: nextPlatforms,
          candidate: { ...row.candidate, platforms: nextPlatforms },
        };
      }),
    );
  }

  function handleSwitchToDeferFallback(): void {
    dispatch({ type: "SWITCH_TO_DEFER_FALLBACK" });
    if (machine.rawText.trim().length > 0) {
      saveSeoImportDraft({
        rawText: machine.rawText,
        collectMode: "defer",
        updatedAt: Date.now(),
      });
    }
    setFeedback("已切换为「仅存待筛 (0 额度)」，点击下方按钮即可无损保存全部已解析词条。");
  }

  async function handleCommit(): Promise<void> {
    if (!canCommit) return;
    const mode = machine.collectMode;
    const candidates = rows.map((row) => ({
      ...row.candidate,
      platforms:
        row.platforms.length > 0 ? row.platforms : [...AUTO_COLLECT_PLATFORMS],
    }));
    setFeedback(null);
    dispatch({ type: "START_COMMIT" });
    try {
      const response = await commitSeoKeywords({
        candidates,
        collect_mode: mode,
      });
      if (response.collect_mode !== mode) {
        throw new Error("后端返回的查询策略与请求不一致，请重试。");
      }
      const summary = `新增 ${response.items_created} 条，更新 ${response.items_updated} 条${
        response.items_skipped > 0 ? `，跳过 ${response.items_skipped} 条` : ""
      }。`;
      if (mode === "defer") {
        if (response.runs.length > 0) {
          throw new Error("存入待筛池返回了意外的实时查询结果，请检查日志。");
        }
        clearSeoImportDraft();
        clearPreview();
        setSelectedFileName(null);
        dispatch({ type: "COMMIT_SUCCESS" });
        setFeedback(`已存入待筛池（0 额度）：${summary}`);
        onCommitted();
        return;
      }
      const failedRuns = response.runs.filter((run) => run.status !== "success");
      if (failedRuns.length > 0) {
        const first = failedRuns[0];
        const reason = sanitizeDisplayText(
          first?.error_message ?? first?.status ?? "未知错误",
        );
        dispatch({
          type: "COMMIT_ERROR",
          message: `词条已写入，但实时查询有 ${failedRuns.length} 条未成功：${reason}`,
        });
        onCommitted();
        return;
      }
      const cappedNote = response.live_batch_capped
        ? ` 实时查询超出单批上限 ${response.max_live_batch_limit} 条，剩余词条已留待后续查询。`
        : "";
      clearSeoImportDraft();
      clearPreview();
      setSelectedFileName(null);
      dispatch({ type: "COMMIT_SUCCESS" });
      const strategyLabel =
        mode === "live_p0_only"
          ? "已存入词库并仅查询核心词（其余留待筛选）"
          : "已存入词库并提交全量实时热度查询";
      setFeedback(`${strategyLabel}：${summary}${cappedNote}`);
      onCommitted();
    } catch (error) {
      const info = extractCommitErrorInfo(error);
      dispatch({
        type: "COMMIT_ERROR",
        message: info.message,
        status: info.status,
        code: info.code,
      });
    }
  }

  function handleClose(): void {
    if (isCommitting) return;
    setFeedback(null);
    onClose();
  }

  const stateMeta = FSM_STATUS_META[machine.status];

  return (
    <OverlayPanel
      open={open}
      onClose={handleClose}
      title="从 SEO 词表生成社媒标签"
      description="在飞书《欧洲SEO关键词》表格中框选多行复制并粘贴到下方，自动识别国家、品线、细分卖点与英语对照并预估额度。"
      widthClassName="max-w-[1080px]"
      footer={
        <>
          <div className="mr-auto flex items-center gap-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
            <span
              aria-hidden="true"
              className="status-dot"
              style={{ backgroundColor: stateMeta.dotColorVar }}
            />
            <span>{stateMeta.label}</span>
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={handleClose}
            disabled={isCommitting}
            className={DISABLED_CONTROL_CLASS}
          >
            关闭
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => void handleCommit()}
            disabled={!canCommit}
            className={DISABLED_CONTROL_CLASS}
          >
            <Icon icon={Play} size={14} />
            {commitButtonLabel(
              machine.collectMode,
              isCommitting,
              quotaEstimate,
            )}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {machine.restoredFromDraft ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--info-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--info-fg)]"
          >
            <span>已恢复上次未提交草稿</span>
            <button
              type="button"
              onClick={handleClearDraft}
              disabled={busy}
              className="inline-flex items-center gap-1 rounded-[9999px] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[12px] leading-[18px] font-medium text-[var(--text-primary)] transition-colors duration-[120ms] hover:bg-[var(--bg-subtle)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
            >
              <Icon icon={RotateCcw} size={12} />
              清空
            </button>
          </div>
        ) : null}

        {prefillLabel ? (
          <div className="flex flex-wrap items-center gap-2 rounded-[10px] bg-[var(--bg-subtle)] px-3 py-2 text-[12px] leading-[18px] text-[var(--text-secondary)]">
            <span
              aria-hidden="true"
              className="status-dot"
              style={{ backgroundColor: "var(--dot-brand)" }}
            />
            <span>已带入默认目标范围：</span>
            <span className="font-medium text-[var(--text-primary)]">
              {prefillLabel}
            </span>
          </div>
        ) : null}

        <section className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
              粘贴《欧洲SEO关键词》多行内容
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleFillSample}
                disabled={busy}
                className={DISABLED_CONTROL_CLASS}
              >
                <Icon icon={Wand2} size={14} />
                填入示例行体验
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy}
                className={DISABLED_CONTROL_CLASS}
              >
                <Icon icon={Upload} size={14} />
                {selectedFileName ? "重新选择文件" : "上传 .xlsx / .csv"}
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                className="hidden"
                onChange={(event) => void handleFileChange(event)}
              />
            </div>
          </div>

          {selectedFileName ? (
            <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              已选择文件：{sanitizeDisplayText(selectedFileName)}
            </p>
          ) : null}

          <TextareaField
            label="多行表格内容（支持直接复制飞书表格多行并按 Tab 分列）"
            value={machine.rawText}
            onChange={(event) => handleRawTextChange(event.target.value)}
            disabled={busy}
            placeholder="直接在飞书《欧洲SEO关键词》表格中框选多行按 Cmd+C / Ctrl+C 复制，粘贴到下方即可自动识别国家、品线、细分卖点与英语对照并生成社媒标签"
            className={`min-h-[148px] font-mono text-[12px] leading-[20px] ${DISABLED_CONTROL_CLASS}`}
            hint="会保留德语 äöüß、波兰语、法语等当地语言重音符号，并自动生成紧凑的 #Hashtag；未提交草稿自动保存在本机浏览器。"
          />

          <div className="grid gap-3 sm:grid-cols-3">
            <SelectField
              label="默认国家（可选）"
              value={defaultCountry}
              onChange={setDefaultCountry}
              options={DEFAULT_COUNTRY_OPTIONS}
              disabled={busy}
              hint="仅当表格未标明国家时使用"
            />
            <SelectField
              label="默认品线（可选）"
              value={defaultProductLine}
              onChange={setDefaultProductLine}
              options={DEFAULT_PRODUCT_LINE_OPTIONS}
              disabled={busy}
              hint="仅当表格未标明品线时使用"
            />
            <InputField
              label="默认英语对照（可选）"
              value={defaultEnglishRef}
              disabled={busy}
              placeholder="留空则按表格内容识别"
              onChange={(event) => setDefaultEnglishRef(event.target.value)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="button"
              variant="primary"
              onClick={() => void runParse(machine.rawText)}
              disabled={!canParse}
              className={DISABLED_CONTROL_CLASS}
            >
              <Icon icon={Wand2} size={14} />
              {isParsing ? "正在识别与预估" : "识别并生成预览"}
            </Button>
            {hasRows ? (
              <StatusBadge variant="info">
                <span className="tabular-nums">已解析 {rows.length} 条</span>
              </StatusBadge>
            ) : null}
            {hasRows && selectedPlatformSummary ? (
              <span className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                平台覆盖：{selectedPlatformSummary}
              </span>
            ) : null}
          </div>
        </section>

        <section className="flex flex-col gap-2.5 rounded-[12px] bg-[var(--bg-subtle)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                入库查询策略
              </p>
              <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                按预算自主选择是否即时查询热度，推荐优先查询核心词。
              </p>
            </div>
            <SpringSegmentedTabs
              items={collectModeTabs}
              value={machine.collectMode}
              onValueChange={handleCollectModeChange}
              size="sm"
              ariaLabel="选择入库查询策略"
            />
          </div>

          {quotaEstimate ? (
            <div className="flex flex-col gap-2.5 border-t border-[var(--border-subtle)] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] leading-[18px] font-medium text-[var(--text-secondary)]">
                  入库前额度预估
                </span>
                <StatusBadge
                  variant={
                    quotaEstimate.network_mode.toLowerCase() === "live"
                      ? "success"
                      : "neutral"
                  }
                >
                  {formatNetworkModeLabel(quotaEstimate.network_mode)}
                </StatusBadge>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="flex flex-col">
                  <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                    总平台组合
                  </span>
                  <span className="tabular-nums text-[16px] leading-[22px] font-semibold text-[var(--text-primary)]">
                    {quotaEstimate.total_platform_pairs} 组
                  </span>
                </div>
                <div className="flex flex-col">
                  <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                    P0 核心词组合
                  </span>
                  <span className="tabular-nums text-[16px] leading-[22px] font-semibold text-[var(--brand-primary)]">
                    {quotaEstimate.p0_platform_pairs} 组
                  </span>
                </div>
                <div className="flex flex-col">
                  <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                    当前词库已存在
                  </span>
                  <span className="tabular-nums text-[16px] leading-[22px] font-semibold text-[var(--text-primary)]">
                    {quotaEstimate.existing_in_workspace_count} 条
                  </span>
                </div>
                <div className="flex flex-col">
                  <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">
                    今日剩余额度
                  </span>
                  <span className="tabular-nums text-[16px] leading-[22px] font-semibold text-[var(--text-primary)]">
                    {quotaEstimate.remaining_daily_calls} 次
                  </span>
                </div>
              </div>
              <p className="tabular-nums text-[12px] leading-[18px] text-[var(--text-secondary)]">
                {machine.collectMode === "defer"
                  ? "预计消耗 0 次额度，全部已解析词条直接存入待筛选池。"
                  : machine.collectMode === "live_p0_only"
                    ? `预计仅查询核心词 ${quotaEstimate.p0_platform_pairs} 组，其余词条 0 额度存入待筛选池。`
                    : `预计全量查询 ${quotaEstimate.total_platform_pairs} 组平台词对。`}
                {exceedsRemaining ? (
                  <span className="ml-1.5 font-medium text-[var(--warning-fg)]">
                    已超出今日剩余额度，建议改用「仅查核心词 (推荐)」或「仅存待筛 (0 额度)」。
                  </span>
                ) : null}
              </p>
            </div>
          ) : null}
        </section>

        {machine.status === "quota_fallback" ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] bg-[var(--warning-bg)] px-4 py-3 text-[13px] leading-[20px] text-[var(--warning-fg)]"
          >
            <div className="min-w-0 flex-1">
              <p className="font-semibold">今日查询额度已达上限，已解析词条完整保留</p>
              <p className="mt-0.5 text-[12px] leading-[18px]">
                {machine.errorMessage ?? "你可以一键切换为仅存入待筛池（0 额度），不会丢失任何已解析词条。"}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleSwitchToDeferFallback}
              className="shrink-0 rounded-[9999px] border-[var(--warning-border)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              仅存入待筛池（0 额度）
            </Button>
          </div>
        ) : null}

        {feedback ? (
          <p
            role="status"
            className="rounded-[10px] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
          >
            {feedback}
          </p>
        ) : null}

        {machine.status === "error_recoverable" && machine.errorMessage ? (
          <D10StateBoundary
            state="error"
            title="解析或存入未完成"
            description={machine.errorMessage}
            className="p-3"
          />
        ) : null}

        {detectedHeaders.length > 0 ? (
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            识别到的表头：{detectedHeaders.join(" / ")}
          </p>
        ) : null}

        {warnings.length > 0 ? (
          <div className="flex flex-col gap-1 rounded-[10px] bg-[var(--warning-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--warning-fg)]">
            {warnings.map((warning, index) => (
              <p key={`${warning}-${index}`}>{warning}</p>
            ))}
          </div>
        ) : null}

        <section className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
              解析预览与目标平台
            </p>
            <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              默认勾选 IG / TT / YT，可逐行调整
            </span>
          </div>

          {rows.length === 0 ? (
            <D10StateBoundary
              state="empty"
              title="暂无解析结果"
              description="粘贴《欧洲SEO关键词》多行内容或上传 .xlsx / .csv 文件后，点击「识别并生成预览」。"
              className="bg-[var(--bg-subtle)] p-4"
            />
          ) : (
            <div className="overflow-x-auto rounded-[12px] bg-[var(--bg-subtle)]">
              <table className="w-full border-collapse text-left text-[12px] leading-[18px]">
                <thead className="text-[var(--text-muted)]">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      原 SEO 词
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      派生 #Hashtag
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      国家
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      品线与品类
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      英语参考
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      目标平台
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <tr
                      key={`${row.hashtag}-${row.keyword}-${index}`}
                      className="border-t border-[var(--border-hairline)] align-top"
                    >
                      <td className="px-3 py-2.5 text-[var(--text-primary)]">
                        {row.keyword || "未标注"}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-medium text-[var(--brand-primary)]">
                        {row.hashtag}
                      </td>
                      <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                        {row.country || "Global"}
                      </td>
                      <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                        <div>{row.productLine || "未标注"}</div>
                        <div className="text-[var(--text-muted)]">
                          {row.subScenario || "未标注"}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                        {row.englishRef || defaultEnglishRef.trim() || "未标注"}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          {PLATFORM_CHOICES.map((choice) => (
                            <CheckboxChip
                              key={choice.value}
                              label={choice.shortLabel}
                              title={platformDisplay(choice.value)}
                              checked={row.platforms.includes(choice.value)}
                              onChange={() =>
                                toggleRowPlatform(index, choice.value)
                              }
                              disabled={busy}
                            />
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </OverlayPanel>
  );
}
