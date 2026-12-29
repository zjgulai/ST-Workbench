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
  parseSocialSeeds,
  commitSocialSeeds,
  normalizeSeoKeywordCandidate,
  type SeoCollectMode,
  type SeoKeywordCandidate,
  type SeoKeywordParsePayload,
  type SeoKeywordParseResponse,
  type SeoQuotaEstimate,
  type SocialSeedCandidate,
  type SocialSeedParseResponse,
} from "@/lib/api/topic-radar";
import { ApiError } from "@/lib/api-client";
import {
  AUTO_COLLECT_PLATFORMS,
  COUNTRY_LABELS,
  formatProductLineLabel,
  platformDisplay,
} from "@/lib/topic-radar";
import {
  WORKING_MOMS_SCENE_TAG,
  scrubV5VisibleCopy,
  summarizeSocialSeedParse,
} from "@/lib/topic-radar-v5";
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

export type SeoImportModalMode = "social" | "seo";

export type SeoImportModalProps = Readonly<{
  open: boolean;
  onClose: () => void;
  onCommitted: () => void;
  initialMode?: SeoImportModalMode;
  initialCountry?: string;
  initialCountryCode?: string;
  initialProductLine?: string;
}>;

const IMPORT_MODE_TABS: readonly SegmentedTabItem[] = [
  { id: "social", label: "上传社媒词表 (.xlsx / .csv)" },
  { id: "seo", label: "飞书表格 / SEO 词表粘贴" },
];

const SOCIAL_MARKET_OPTIONS = [
  { value: "FR", label: "法国 (FR)" },
  { value: "UK", label: "英国 (UK)" },
  { value: "DE", label: "德国 (DE)" },
  { value: "IT", label: "意大利 (IT)" },
  { value: "ES", label: "西班牙 (ES)" },
  { value: "PL", label: "波兰 (PL)" },
  { value: "US", label: "美国 (US)" },
];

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
  initialMode = "social",
  initialCountry,
  initialCountryCode,
  initialProductLine,
}: SeoImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const socialFileInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);

  const [importMode, setImportMode] = useState<SeoImportModalMode>(initialMode);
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

  // Social seed upload mode state
  const [socialMarket, setSocialMarket] = useState("FR");
  const [socialFileName, setSocialFileName] = useState<string | null>(null);
  const [socialParsing, setSocialParsing] = useState(false);
  const [socialCommitting, setSocialCommitting] = useState(false);
  const [socialParsed, setSocialParsed] =
    useState<SocialSeedParseResponse | null>(null);
  const [socialCandidates, setSocialCandidates] = useState<
    SocialSeedCandidate[]
  >([]);
  const [socialCollectMode, setSocialCollectMode] =
    useState<SeoCollectMode>("defer");
  const [socialFeedback, setSocialFeedback] = useState<string | null>(null);
  const [socialError, setSocialError] = useState<string | null>(null);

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

    setImportMode(initialMode);
    setFeedback(null);
    setSocialFeedback(null);
    setSocialError(null);
    if (resolvedInitialCountry && SOCIAL_MARKET_OPTIONS.some((o) => o.value === resolvedInitialCountry)) {
      setSocialMarket(resolvedInitialCountry);
    }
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
    initialMode,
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
    if (isCommitting || socialCommitting) return;
    setFeedback(null);
    setSocialFeedback(null);
    onClose();
  }

  const socialSummary = useMemo(
    () => (socialParsed ? summarizeSocialSeedParse(socialParsed) : null),
    [socialParsed],
  );
  const socialBusy = socialParsing || socialCommitting;
  const socialCanCommit = !socialBusy && socialCandidates.length > 0;
  const socialModeTabs: readonly SegmentedTabItem[] = useMemo(
    () => [
      { id: "defer", label: "仅存待筛 (0 额度)", disabled: socialCommitting },
      { id: "live_p0_only", label: "仅查核心词 (推荐)", disabled: socialCommitting },
      { id: "live_now", label: "立即全量查询", disabled: socialCommitting },
    ],
    [socialCommitting],
  );

  async function handleSocialFileChange(
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const file = event.target.files?.[0] ?? null;
    if (!file || socialBusy) return;
    setSocialFileName(file.name);
    setSocialFeedback(null);
    setSocialError(null);
    setSocialParsed(null);
    setSocialCandidates([]);
    setSocialParsing(true);
    try {
      const lower = file.name.toLowerCase();
      let response: SocialSeedParseResponse;
      if (lower.endsWith(".csv") || lower.endsWith(".tsv") || lower.endsWith(".txt")) {
        const rawText = await file.text();
        response = await parseSocialSeeds({
          raw_text: rawText,
          filename: file.name,
          source_market: socialMarket,
          default_platforms: [...AUTO_COLLECT_PLATFORMS],
        });
      } else {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("source_market", socialMarket);
        for (const plat of AUTO_COLLECT_PLATFORMS) {
          formData.append("default_platforms", plat);
        }
        response = await parseSocialSeeds(formData);
      }
      setSocialParsed(response);
      setSocialCandidates(response.candidates ?? []);
      if ((response.candidates ?? []).length === 0) {
        setSocialError("未识别到可用的社媒词条，请检查工作表列名与内容。");
      } else {
        setSocialFeedback(
          `已解析 ${response.candidates.length} 条候选词，请确认品线拆解与同步泛化配额后入库。`,
        );
      }
    } catch (err) {
      const info = extractCommitErrorInfo(err);
      setSocialError(scrubV5VisibleCopy(info.message));
    } finally {
      setSocialParsing(false);
    }
  }

  function toggleSocialPlatform(index: number, platform: string): void {
    if (socialBusy) return;
    setSocialCandidates((curr) =>
      curr.map((cand, i) => {
        if (i !== index) return cand;
        const base =
          cand.platforms && cand.platforms.length > 0
            ? cand.platforms
            : [...AUTO_COLLECT_PLATFORMS];
        const next = base.includes(platform)
          ? base.filter((p) => p !== platform)
          : [...base, platform];
        return { ...cand, platforms: next, target_platforms: next };
      }),
    );
  }

  async function handleSocialCommit(): Promise<void> {
    if (!socialCanCommit) return;
    setSocialError(null);
    setSocialFeedback(null);
    setSocialCommitting(true);
    try {
      const res = await commitSocialSeeds({
        candidates: socialCandidates,
        collect_mode: socialCollectMode,
        platforms: [...AUTO_COLLECT_PLATFORMS],
      });
      const summary = `新增 ${res.items_created} 条，更新 ${res.items_updated} 条${
        res.items_skipped > 0 ? `，跳过 ${res.items_skipped} 条` : ""
      }。`;
      const capNote = res.live_batch_capped
        ? ` 实时查询超出单批上限 ${res.max_live_batch_limit} 条，剩余留待后续处理。`
        : "";
      setSocialFeedback(`导入完成：${summary}${capNote}`);
      setSocialCandidates([]);
      setSocialParsed(null);
      setSocialFileName(null);
      if (socialFileInputRef.current) socialFileInputRef.current.value = "";
      onCommitted();
    } catch (err) {
      const info = extractCommitErrorInfo(err);
      setSocialError(scrubV5VisibleCopy(info.message));
    } finally {
      setSocialCommitting(false);
    }
  }

  const stateMeta = FSM_STATUS_META[machine.status];
  const footerBusy = importMode === "social" ? socialCommitting : isCommitting;

  return (
    <OverlayPanel
      open={open}
      onClose={handleClose}
      title="导入社媒词表"
      description="支持直接上传多 Sheet 社媒词表 (.xlsx / .csv) 或粘贴飞书《欧洲SEO关键词》表格，入库前自动预估三平台同步泛化配额。"
      widthClassName="max-w-[1080px]"
      footer={
        <>
          <div className="mr-auto flex items-center gap-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
            <span
              aria-hidden="true"
              className="status-dot"
              style={{
                backgroundColor:
                  importMode === "social"
                    ? socialBusy
                      ? "var(--dot-brand)"
                      : socialCandidates.length > 0
                        ? "var(--dot-healthy)"
                        : "var(--dot-neutral)"
                    : stateMeta.dotColorVar,
              }}
            />
            <span>
              {importMode === "social"
                ? socialParsing
                  ? "正在解析词表"
                  : socialCommitting
                    ? "正在写入词库"
                    : socialCandidates.length > 0
                      ? `待入库 ${socialCandidates.length} 条`
                      : "等待上传词表"
                : stateMeta.label}
            </span>
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={handleClose}
            disabled={footerBusy}
            className={DISABLED_CONTROL_CLASS}
          >
            关闭
          </Button>
          {importMode === "social" ? (
            <Button
              type="button"
              variant="primary"
              data-testid="social-seed-commit-btn"
              onClick={() => void handleSocialCommit()}
              disabled={!socialCanCommit}
              className={DISABLED_CONTROL_CLASS}
            >
              <Icon icon={Play} size={14} />
              {commitButtonLabel(
                socialCollectMode,
                socialCommitting,
                socialParsed?.quota_estimate ?? null,
              )}
            </Button>
          ) : (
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
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SpringSegmentedTabs
          items={IMPORT_MODE_TABS}
          value={importMode}
          onValueChange={(nextId) => {
            if (busy || socialBusy) return;
            setImportMode(nextId as SeoImportModalMode);
          }}
          size="sm"
          ariaLabel="选择词表导入模式"
        />

        {importMode === "social" ? (
          <div className="flex flex-col gap-4" data-testid="social-seed-import-panel">
            <section className="flex flex-col gap-3 rounded-[12px] bg-[var(--bg-subtle)] p-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex min-w-[220px] flex-col gap-1">
                  <p className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                    上传多 Sheet 社媒词表（.xlsx / .csv）
                  </p>
                  <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                    自动识别品线 / 品类拆解、职场妈妈专题标记与待当地校验词条。
                  </p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <SelectField
                    label="来源市场"
                    value={socialMarket}
                    onChange={setSocialMarket}
                    options={SOCIAL_MARKET_OPTIONS}
                    disabled={socialBusy}
                  />
                  <Button
                    type="button"
                    variant="primary"
                    data-testid="social-seed-upload-btn"
                    onClick={() => socialFileInputRef.current?.click()}
                    disabled={socialBusy}
                    className={DISABLED_CONTROL_CLASS}
                  >
                    <Icon icon={Upload} size={14} />
                    {socialParsing
                      ? "正在解析"
                      : socialFileName
                        ? "重新上传词表"
                        : "选择 .xlsx / .csv"}
                  </Button>
                  <input
                    ref={socialFileInputRef}
                    type="file"
                    accept=".xlsx,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                    className="hidden"
                    onChange={(event) => void handleSocialFileChange(event)}
                  />
                </div>
              </div>
              {socialFileName ? (
                <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                  当前文件：{scrubV5VisibleCopy(socialFileName)}
                </p>
              ) : null}
            </section>

            {socialSummary ? (
              <section className="flex flex-col gap-3 rounded-[12px] bg-[var(--bg-subtle)] p-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="flex flex-col">
                    <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">工作表数</span>
                    <span className="tabular-nums text-[16px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      {socialSummary.sheetCount} 个（有效 {socialSummary.activeSheetCount} / 跳过 {socialSummary.skippedSheetCount}）
                    </span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">职场妈妈专题</span>
                    <span className="tabular-nums text-[16px] leading-[22px] font-semibold text-[var(--brand-primary)]">
                      {socialSummary.workingMomsCount} 条
                    </span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">待当地校验</span>
                    <span className="tabular-nums text-[16px] leading-[22px] font-semibold text-[var(--warning-fg)]">
                      {socialSummary.variantPendingCount} 条
                    </span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">三平台泛化组合</span>
                    <span className="tabular-nums text-[16px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      {socialSummary.totalPlatformPairs} 组（核心 {socialSummary.p0PlatformPairs}）
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2.5 text-[12px] leading-[18px]">
                  <span className="text-[var(--text-muted)]">品线 / 品类拆解：</span>
                  {socialSummary.lineBreakdown.map((item) => (
                    <StatusBadge key={item.label} variant="info">
                      <span className="tabular-nums">{item.label} {item.count}</span>
                    </StatusBadge>
                  ))}
                  {socialSummary.categoryBreakdown.slice(0, 8).map((item) => (
                    <span
                      key={item.label}
                      className="rounded-full bg-[var(--bg-canvas)] px-2 py-0.5 tabular-nums text-[11px] text-[var(--text-secondary)]"
                    >
                      {item.label} {item.count}
                    </span>
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
                  <div className="text-[12px] leading-[18px] tabular-nums text-[var(--text-secondary)]">
                    库内已有 {socialSummary.existingCount} 条 · 今日剩余额度 {socialSummary.remainingDailyCalls} 次
                  </div>
                  <SpringSegmentedTabs
                    items={socialModeTabs}
                    value={socialCollectMode}
                    onValueChange={(id) => {
                      if (!socialCommitting) setSocialCollectMode(normalizeSeoCollectMode(id));
                    }}
                    size="sm"
                    ariaLabel="选择社媒词表执行策略"
                  />
                </div>
              </section>
            ) : null}

            {socialFeedback ? (
              <p role="status" className="rounded-[10px] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]">
                {socialFeedback}
              </p>
            ) : null}
            {socialError ? (
              <D10StateBoundary state="error" title="社媒词表解析或入库提示" description={socialError} className="p-3" />
            ) : null}

            {socialCandidates.length === 0 ? (
              <D10StateBoundary
                state="empty"
                title="暂未上传社媒词表"
                description="选择 .xlsx 或 .csv 文件后，这里会展示 Sheet 数、品线/品类拆解、职场妈妈标识与三平台同步泛化配额。"
                className="bg-[var(--bg-subtle)] p-4"
              />
            ) : (
              <div className="overflow-x-auto rounded-[12px] bg-[var(--bg-subtle)]">
                <table className="w-full border-collapse text-left text-[12px] leading-[18px]">
                  <thead className="text-[var(--text-muted)]">
                    <tr>
                      <th scope="col" className="px-3 py-2.5 font-medium">来源工作表</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">品线 / 品类</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">派生 #Hashtag</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">场景 / 校验</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">国家</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">目标平台</th>
                    </tr>
                  </thead>
                  <tbody>
                    {socialCandidates.slice(0, 80).map((cand, index) => {
                      const activePlatforms =
                        cand.platforms && cand.platforms.length > 0
                          ? cand.platforms
                          : [...AUTO_COLLECT_PLATFORMS];
                      const isWm = (cand.scene_tag ?? "").trim() === WORKING_MOMS_SCENE_TAG;
                      return (
                        <tr key={`${cand.hashtag ?? cand.keyword}-${index}`} className="border-t border-[var(--border-hairline)] align-top">
                          <td className="px-3 py-2 text-[var(--text-secondary)]">{scrubV5VisibleCopy(cand.source_sheet) || "默认表"}</td>
                          <td className="px-3 py-2 text-[var(--text-secondary)]">
                            <div>{scrubV5VisibleCopy(cand.product_line ?? cand.canonical_product_line) || "待归类"}</div>
                            <div className="text-[var(--text-muted)]">{scrubV5VisibleCopy(cand.sub_category ?? cand.sub_scenario) || "未标注"}</div>
                          </td>
                          <td className="px-3 py-2 font-mono font-medium text-[var(--brand-primary)]">{scrubV5VisibleCopy(cand.hashtag || cand.keyword) || "未标注"}</td>
                          <td className="px-3 py-2">
                            <div className="flex flex-wrap gap-1">
                              {isWm ? <StatusBadge variant="info">职场妈妈</StatusBadge> : null}
                              {cand.needs_market_variant ? <StatusBadge variant="warning">待当地校验</StatusBadge> : null}
                              {!isWm && !cand.needs_market_variant ? <span className="text-[var(--text-muted)]">常规</span> : null}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-[var(--text-secondary)]">{cand.country_code || cand.source_market || "FR"}</td>
                          <td className="px-3 py-2">
                            <div className="flex flex-wrap gap-1.5">
                              {PLATFORM_CHOICES.map((choice) => (
                                <CheckboxChip
                                  key={choice.value}
                                  label={choice.shortLabel}
                                  title={platformDisplay(choice.value)}
                                  checked={activePlatforms.includes(choice.value)}
                                  onChange={() => toggleSocialPlatform(index, choice.value)}
                                  disabled={socialBusy}
                                />
                              ))}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {socialCandidates.length > 80 ? (
                  <p className="px-3 py-2 text-[11px] leading-[16px] text-[var(--text-muted)]">
                    预览仅展示前 80 条，共 {socialCandidates.length} 条将在确认后全部入库。
                  </p>
                ) : null}
              </div>
            )}
          </div>
        ) : (
        <>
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
        </>
        )}
      </div>
    </OverlayPanel>
  );
}
