"use client";

import { useEffect, useMemo, useState, useRef, type ChangeEvent } from "react";
import { Play, Upload, Wand2 } from "lucide-react";
import {
  parseSeoKeywords,
  commitSeoKeywords,
  normalizeSeoKeywordCandidate,
  type SeoKeywordCandidate,
  type SeoKeywordParsePayload,
  type SeoKeywordParseResponse,
} from "@/lib/api/topic-radar";
import {
  AUTO_COLLECT_PLATFORMS,
  COUNTRY_LABELS,
  formatProductLineLabel,
  platformDisplay,
} from "@/lib/topic-radar";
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
import { Icon } from "@/components/ui/icon";

export type SeoImportModalProps = Readonly<{
  open: boolean;
  onClose: () => void;
  onCommitted: () => void;
  initialCountry?: string;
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
    ? value.trim()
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
    hashtag: normalized.hashtag,
    keyword: normalized.keyword,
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
  initialProductLine,
}: SeoImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rawText, setRawText] = useState("");
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [defaultCountry, setDefaultCountry] = useState("");
  const [defaultProductLine, setDefaultProductLine] = useState("");
  const [defaultEnglishRef, setDefaultEnglishRef] = useState("");
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [detectedHeaders, setDetectedHeaders] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [parsing, setParsing] = useState(false);
  const [committingMode, setCommittingMode] = useState<
    "defer" | "live_now" | null
  >(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDefaultCountry(initialCountry ?? "");
    setDefaultProductLine(resolveProductLineOption(initialProductLine));
  }, [open, initialCountry, initialProductLine]);

  const hasRows = rows.length > 0;
  const busy = parsing || committingMode !== null;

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

  function resetMessages(): void {
    setErrorText(null);
    setFeedback(null);
  }

  function handleFillSample(): void {
    resetMessages();
    setRawText(SAMPLE_TSV);
    setSelectedFileName(null);
    setRows([]);
    setDetectedHeaders([]);
    setWarnings([]);
  }

  async function runParsePayload(
    payload: SeoKeywordParsePayload,
  ): Promise<void> {
    resetMessages();
    setParsing(true);
    try {
      const response = await parseSeoKeywords(payload);
      applyParseResponse(response);
    } catch (error) {
      setRows([]);
      setErrorText(
        error instanceof Error
          ? error.message
          : "解析失败，请稍后重试。",
      );
    } finally {
      setParsing(false);
    }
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
    setDetectedHeaders(response.detected_headers);
    setWarnings(response.warnings);
    if (nextRows.length === 0) {
      const warningNote =
        response.warnings.length > 0
          ? ` ${response.warnings.join("；")}`
          : "";
      setErrorText(
        `未识别到可用的 SEO 关键词，请检查剪贴板内容或文件格式。${warningNote}`,
      );
    } else {
      const skippedNote =
        response.skipped_count > 0
          ? `，跳过 ${response.skipped_count} 行`
          : "";
      setFeedback(
        `已识别 ${nextRows.length} 条关键词${skippedNote}，请核对后存入词库。`,
      );
    }
  }

  async function runParse(inputText: string): Promise<void> {
    const trimmed = inputText.trim();
    if (trimmed.length === 0) {
      setErrorText("请先粘贴《欧洲SEO关键词》表格内容，或上传 .xlsx / .csv 文件。");
      return;
    }
    await runParsePayload({ raw_text: trimmed });
  }

  async function handleFileChange(
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const file = event.target.files?.[0] ?? null;
    if (!file) return;
    resetMessages();
    setSelectedFileName(file.name);
    setRows([]);
    const lowerName = file.name.toLowerCase();
    if (
      lowerName.endsWith(".csv") ||
      lowerName.endsWith(".tsv") ||
      lowerName.endsWith(".txt")
    ) {
      try {
        const content = await file.text();
        setRawText(content);
        await runParsePayload({ raw_text: content, filename: file.name });
      } catch (error) {
        setErrorText(
          error instanceof Error
            ? error.message
            : "读取文本文件失败，请重试。",
        );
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
      setRawText("");
      await runParsePayload({ file_base64: base64, filename: file.name });
    } catch (error) {
      setErrorText(
        error instanceof Error
          ? error.message
          : "读取 Excel 文件失败，请导出为 CSV 后重试。",
      );
    }
  }

  function toggleRowPlatform(rowIndex: number, platform: string): void {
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

  async function handleCommit(mode: "defer" | "live_now"): Promise<void> {
    if (rows.length === 0) {
      setErrorText("请先解析并确认至少一条 SEO 关键词。");
      return;
    }
    const candidates = rows.map((row) => ({
      ...row.candidate,
      platforms:
        row.platforms.length > 0 ? row.platforms : [...AUTO_COLLECT_PLATFORMS],
    }));
    resetMessages();
    setCommittingMode(mode);
    try {
      const response = await commitSeoKeywords({
        candidates,
        collect_mode: mode,
      });
      if (response.collect_mode !== mode) {
        throw new Error("后端返回的采集模式与请求不一致，请重试。");
      }
      const summary = `新增 ${response.items_created} 条，更新 ${response.items_updated} 条${
        response.items_skipped > 0 ? `，跳过 ${response.items_skipped} 条` : ""
      }。`;
      if (mode === "defer") {
        if (response.runs.length > 0) {
          throw new Error("存入词库返回了意外的实时查询结果，请检查后端日志。");
        }
        setFeedback(`已存入词库（不耗额度）：${summary}`);
        onCommitted();
        return;
      }
      const failedRuns = response.runs.filter((run) => run.status !== "success");
      if (failedRuns.length > 0) {
        const first = failedRuns[0];
        const reason = first?.error_message ?? first?.status ?? "未知错误";
        setErrorText(
          `词条已写入，但实时查询有 ${failedRuns.length} 条未成功：${reason}`,
        );
        onCommitted();
        return;
      }
      const cappedNote = response.live_batch_capped
        ? ` 实时查询超出单批上限 ${response.max_live_batch_limit} 条，剩余词条已留待后续查询。`
        : "";
      setFeedback(`已存入词库并提交实时热度查询：${summary}${cappedNote}`);
      onCommitted();
    } catch (error) {
      setErrorText(
        error instanceof Error
          ? error.message
          : "存入词库失败，请稍后重试。",
      );
    } finally {
      setCommittingMode(null);
    }
  }

  function handleClose(): void {
    resetMessages();
    onClose();
  }

  return (
    <OverlayPanel
      open={open}
      onClose={handleClose}
      title="从 SEO 词表生成社媒标签"
      description="直接在飞书《欧洲SEO关键词》表格中框选多行按 Cmd+C / Ctrl+C 复制，粘贴到下方即可自动识别国家、品线、细分卖点与英语对照并生成社媒标签。"
      widthClassName="max-w-[1080px]"
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            onClick={handleClose}
            disabled={committingMode !== null}
          >
            关闭
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handleCommit("defer")}
            disabled={busy || !hasRows}
          >
            <Icon icon={Play} size={14} />
            {committingMode === "defer"
              ? "正在存入词库"
              : "先存入词库（不耗额度）"}
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => void handleCommit("live_now")}
            disabled={busy || !hasRows}
          >
            <Icon icon={Play} size={14} />
            {committingMode === "live_now"
              ? "正在存入并查询"
              : "存入并立即查实时热度"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-2">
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
              已选择文件：{selectedFileName}
            </p>
          ) : null}
          <TextareaField
            label="多行表格内容（支持直接复制飞书表格多行并按 Tab 分列）"
            value={rawText}
            onChange={(event) => setRawText(event.target.value)}
            placeholder="直接在飞书《欧洲SEO关键词》表格中框选多行按 Cmd+C / Ctrl+C 复制，粘贴到下方即可自动识别国家、品线、细分卖点与英语对照并生成社媒标签"
            className="min-h-[160px] font-mono text-[12px] leading-[20px]"
            hint="会保留德语 äöüß、波兰语、法语等当地语言重音符号，并自动生成紧凑的 #Hashtag。"
          />

          <div className="grid gap-3 sm:grid-cols-3">
            <SelectField
              label="默认国家（可选）"
              value={defaultCountry}
              onChange={setDefaultCountry}
              options={DEFAULT_COUNTRY_OPTIONS}
              hint="仅当表格未标明国家时使用"
            />
            <SelectField
              label="默认品线（可选）"
              value={defaultProductLine}
              onChange={setDefaultProductLine}
              options={DEFAULT_PRODUCT_LINE_OPTIONS}
              hint="仅当表格未标明品线时使用"
            />
            <InputField
              label="默认英语对照（可选）"
              value={defaultEnglishRef}
              placeholder="留空则按表格内容识别"
              onChange={(event) => setDefaultEnglishRef(event.target.value)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              onClick={() => void runParse(rawText)}
              disabled={busy || rawText.trim().length === 0}
            >
              <Icon icon={Wand2} size={14} />
              {parsing ? "正在识别与生成" : "识别并生成预览"}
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

        {feedback ? (
          <p
            role="status"
            className="rounded-[6px] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
          >
            {feedback}
          </p>
        ) : null}

        {errorText ? (
          <D10StateBoundary
            state="error"
            title="解析或存入未完成"
            description={errorText}
            className="p-3"
          />
        ) : null}

        {detectedHeaders.length > 0 ? (
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            识别到的表头：{detectedHeaders.join(" / ")}
          </p>
        ) : null}

        {warnings.length > 0 ? (
          <div className="flex flex-col gap-1 rounded-[6px] bg-[var(--warning-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--warning-fg)]">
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
              className="bg-[var(--surface-secondary)] p-3"
            />
          ) : (
            <div className="overflow-x-auto rounded-[6px] bg-[var(--surface-secondary)]">
              <table className="w-full border-collapse text-left text-[12px] leading-[18px]">
                <thead className="text-[var(--text-muted)]">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      原 SEO 词
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      派生 #Hashtag
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      国家
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      品线与品类
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      英语参考
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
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
                      <td className="px-3 py-2 text-[var(--text-primary)]">
                        {row.keyword || "未标注"}
                      </td>
                      <td className="px-3 py-2 font-mono font-medium text-[var(--brand-primary)]">
                        {row.hashtag}
                      </td>
                      <td className="px-3 py-2 text-[var(--text-secondary)]">
                        {row.country || "Global"}
                      </td>
                      <td className="px-3 py-2 text-[var(--text-secondary)]">
                        <div>{row.productLine || "未标注"}</div>
                        <div className="text-[var(--text-muted)]">
                          {row.subScenario || "未标注"}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[var(--text-secondary)]">
                        {row.englishRef || defaultEnglishRef.trim() || "未标注"}
                      </td>
                      <td className="px-3 py-2">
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
