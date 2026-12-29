"use client";

import { useMemo, useState } from "react";
import { Calculator, Play, Sparkles } from "lucide-react";
import {
  expandEuVariants,
  expandKeywordCooccurrence,
  expandTk2yTopVideos,
  type EuVariantSeedInput,
} from "@/lib/api/topic-radar";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import { AUTO_COLLECT_PLATFORMS, COUNTRY_LABELS, platformDisplay } from "@/lib/topic-radar";
import { formatUsdAmount } from "@/lib/topic-radar-phase2";
import {
  V5_CORE_PRODUCT_LINES,
  V5_PRODUCT_LINE_SUBCATEGORIES,
  WORKING_MOMS_SCENE_TAG,
  formatTransportModeLabel,
  scrubV5VisibleCopy,
} from "@/lib/topic-radar-v5";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip, SelectField, TextareaField } from "@/components/ui/form-controls";
import { StatusBadge } from "@/components/ui/status-badge";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { SpringSegmentedTabs, type SegmentedTabItem } from "@/components/ui/SpringSegmentedTabs";
import { Icon } from "@/components/ui/icon";

type ExpandMode = "tk2y" | "cooccurrence" | "eu_variants";
type EstimateSnapshot = Readonly<{
  key: string;
  estimatedCalls: number;
  estimatedCostUsd: number;
  remainingCalls: number;
  remainingBudgetUsd: number;
  transportLabel: string;
  extraNote: string;
  warnings: string[];
}>;
type ExecutionOutcome = Readonly<{
  actualCalls: number;
  actualCostUsd: number;
  itemsCreated: number;
  itemsUpdated: number;
  itemsExcluded: number;
  remainingCalls: number;
  remainingBudgetUsd: number;
  detailText: string;
  warnings: string[];
}>;

const MODE_TABS: readonly SegmentedTabItem[] = [
  { id: "tk2y", label: "TK 两年爆款聚合" },
  { id: "cooccurrence", label: "业务词三平台共现泛化" },
  { id: "eu_variants", label: "欧站 6 国本土变体校验" },
];
const EU_COUNTRIES = ["UK", "FR", "DE", "IT", "ES", "PL"] as const;
const REGION_OPTIONS = [
  { value: "US", label: "美国 (US)" },
  ...EU_COUNTRIES.map((code) => ({ value: code, label: COUNTRY_LABELS[code] ?? code })),
];
const COUNTRY_FILTER_OPTIONS = [
  { value: "", label: "不限国家" },
  ...EU_COUNTRIES.map((code) => ({ value: code, label: COUNTRY_LABELS[code] ?? code })),
  { value: "US", label: "美国 (US)" },
];
const PRODUCT_LINE_OPTIONS = [
  { value: "", label: "全部核心品线" },
  ...V5_CORE_PRODUCT_LINES.map((line) => ({ value: line, label: line })),
];
const PRIORITY_OPTIONS = [
  { value: "", label: "全部优先级" },
  { value: "P0", label: "P0 核心词" },
  { value: "P1", label: "P1 重点词" },
  { value: "P2", label: "P2 补充词" },
];
const SCENE_OPTIONS = [
  { value: "", label: "不限场景" },
  { value: WORKING_MOMS_SCENE_TAG, label: "职场妈妈" },
];
const DISABLED_CLASS =
  "disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)] disabled:hover:bg-[var(--bg-disabled)]";

const parseLines = (raw: string): string[] =>
  raw.split(/[\n,，;；]+/).map((entry) => entry.trim()).filter(Boolean);

const toggleValue = (list: readonly string[], target: string): string[] =>
  list.includes(target) ? list.filter((entry) => entry !== target) : [...list, target];

function parseVariantLines(raw: string): EuVariantSeedInput[] {
  const out: EuVariantSeedInput[] = [];
  for (const line of raw.split(/\n+/)) {
    const match = /^([A-Za-z]{2})\s*[:：,\t]\s*(.+)$/.exec(line.trim());
    if (match?.[1] && match[2]?.trim()) {
      out.push({ country_code: match[1].toUpperCase(), native_phrase: match[2].trim() });
    }
  }
  return out;
}

function MetricStat({ label, value, brand = false }: { label: string; value: string; brand?: boolean }) {
  return (
    <div className="flex flex-col">
      <span className="text-[11px] leading-[16px] text-[var(--text-muted)]">{label}</span>
      <span
        className={`tabular-nums text-[16px] leading-[22px] font-semibold ${
          brand ? "text-[var(--brand-primary)]" : "text-[var(--text-primary)]"
        }`}
      >
        {value}
      </span>
    </div>
  );
}

export type SocialExpandModalProps = Readonly<{
  open: boolean;
  onClose: () => void;
  onExpanded: () => void;
}>;

export function SocialExpandModal({ open, onClose, onExpanded }: SocialExpandModalProps) {
  const [mode, setMode] = useState<ExpandMode>("tk2y");
  const [tkKeywords, setTkKeywords] = useState("wearable breast pump");
  const [tkRegion, setTkRegion] = useState("US");
  const [tkTargetCountry, setTkTargetCountry] = useState("");
  const [tkProductLine, setTkProductLine] = useState("吸奶器(P0)");
  const [tkSubCategory, setTkSubCategory] = useState("");
  const [tkSceneTag, setTkSceneTag] = useState("");
  const [tkWindowMonths, setTkWindowMonths] = useState("24");
  const [tkMaxPages, setTkMaxPages] = useState("1");
  const [tkInclude90d, setTkInclude90d] = useState(false);

  const [coProductLine, setCoProductLine] = useState("");
  const [coCountry, setCoCountry] = useState("FR");
  const [coPriority, setCoPriority] = useState("P0");
  const [coSceneTag, setCoSceneTag] = useState("");
  const [coPlatforms, setCoPlatforms] = useState<string[]>([...AUTO_COLLECT_PLATFORMS]);
  const [coMaxBatch, setCoMaxBatch] = useState("10");
  const [coEnrichYt, setCoEnrichYt] = useState(false);
  const [coCustomSeeds, setCoCustomSeeds] = useState("");

  const [euCountries, setEuCountries] = useState<string[]>([...EU_COUNTRIES]);
  const [euLines, setEuLines] = useState<string[]>([...V5_CORE_PRODUCT_LINES]);
  const [euIncludeWm, setEuIncludeWm] = useState(true);
  const [euMaxCalls, setEuMaxCalls] = useState("40");
  const [euCustomVariants, setEuCustomVariants] = useState("");

  const [estimating, setEstimating] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [estimate, setEstimate] = useState<EstimateSnapshot | null>(null);
  const [outcome, setOutcome] = useState<ExecutionOutcome | null>(null);
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const subCategoryOptions = useMemo(() => {
    const base =
      tkProductLine && tkProductLine in V5_PRODUCT_LINE_SUBCATEGORIES
        ? V5_PRODUCT_LINE_SUBCATEGORIES[tkProductLine as keyof typeof V5_PRODUCT_LINE_SUBCATEGORIES]
        : [];
    return [{ value: "", label: "自动匹配品类" }, ...base.map((sub) => ({ value: sub, label: sub }))];
  }, [tkProductLine]);

  const currentKey = JSON.stringify({
    mode, tkKeywords, tkRegion, tkTargetCountry, tkProductLine, tkSubCategory, tkSceneTag,
    tkWindowMonths, tkMaxPages, tkInclude90d, coProductLine, coCountry, coPriority, coSceneTag,
    coPlatforms, coMaxBatch, coEnrichYt, coCustomSeeds, euCountries, euLines, euIncludeWm,
    euMaxCalls, euCustomVariants,
  });

  const busy = estimating || executing;
  const estimateFresh = estimate !== null && estimate.key === currentKey;
  const canConfirm = !busy && estimateFresh;

  const buildTkPayload = (dryRun: boolean) => ({
    keywords: parseLines(tkKeywords),
    region: tkRegion,
    target_country: tkTargetCountry || undefined,
    product_line: tkProductLine || undefined,
    sub_category: tkSubCategory || undefined,
    scene_tag: tkSceneTag || undefined,
    window_months: Math.max(1, Math.min(60, Number(tkWindowMonths) || 24)),
    max_pages: Math.max(1, Math.min(5, Number(tkMaxPages) || 1)),
    include_90d_trends: tkInclude90d,
    dry_run: dryRun,
  });

  const buildCoPayload = (dryRun: boolean) => {
    const platforms = coPlatforms.length > 0 ? coPlatforms : [...AUTO_COLLECT_PLATFORMS];
    const items = parseLines(coCustomSeeds).map((kw) => ({
      search_keyword: kw,
      target_market: coCountry || "FR",
      target_platforms: platforms,
      product_line: coProductLine || undefined,
      scene_tag: coSceneTag || undefined,
      priority_hint: coPriority || "P1",
    }));
    return {
      items: items.length > 0 ? items : undefined,
      product_line: coProductLine || undefined,
      country_code: coCountry || undefined,
      priority: coPriority || undefined,
      scene_tag: coSceneTag || undefined,
      target_platforms: platforms,
      enrich_yt_details: coEnrichYt,
      max_batch_size: Math.max(1, Math.min(50, Number(coMaxBatch) || 10)),
      dry_run: dryRun,
    };
  };

  const buildEuPayload = (dryRun: boolean) => {
    const custom = parseVariantLines(euCustomVariants);
    return {
      variants: custom.length > 0 ? custom : undefined,
      countries: euCountries.length > 0 ? euCountries : undefined,
      product_lines: euLines.length > 0 ? euLines : undefined,
      include_working_moms: euIncludeWm,
      max_calls: Math.max(0, Math.min(100, Number(euMaxCalls) || 40)),
      dry_run: dryRun,
    };
  };

  async function runEstimate(): Promise<void> {
    if (busy) return;
    setErrorObj(null);
    setOutcome(null);
    if (mode === "tk2y" && parseLines(tkKeywords).length === 0) {
      setErrorObj(new Error("请至少输入 1 个检索关键词。"));
      return;
    }
    setEstimating(true);
    try {
      if (mode === "tk2y") {
        const res = await expandTk2yTopVideos(buildTkPayload(true));
        setEstimate({
          key: currentKey,
          estimatedCalls: res.estimated_calls,
          estimatedCostUsd: res.estimated_cost_usd,
          remainingCalls: res.remaining_daily_calls,
          remainingBudgetUsd: res.remaining_daily_budget_usd,
          transportLabel: formatTransportModeLabel(res.transport_mode),
          extraNote: `时间窗 ${Math.max(1, Math.min(60, Number(tkWindowMonths) || 24))} 个月，每词最多 ${Math.max(1, Math.min(5, Number(tkMaxPages) || 1))} 页。`,
          warnings: (res.warnings ?? []).map(scrubV5VisibleCopy).filter(Boolean),
        });
      } else if (mode === "cooccurrence") {
        const res = await expandKeywordCooccurrence(buildCoPayload(true));
        setEstimate({
          key: currentKey,
          estimatedCalls: res.estimated_calls,
          estimatedCostUsd: res.estimated_cost_usd,
          remainingCalls: res.remaining_daily_calls,
          remainingBudgetUsd: res.remaining_daily_budget_usd,
          transportLabel: formatTransportModeLabel(res.transport_mode),
          extraNote: `预估处理种子词 ${res.seeds_processed} 个。`,
          warnings: (res.warnings ?? []).map(scrubV5VisibleCopy).filter(Boolean),
        });
      } else {
        const res = await expandEuVariants(buildEuPayload(true));
        setEstimate({
          key: currentKey,
          estimatedCalls: res.estimated_calls,
          estimatedCostUsd: res.estimated_cost_usd,
          remainingCalls: res.remaining_daily_calls,
          remainingBudgetUsd: res.remaining_daily_budget_usd,
          transportLabel: formatTransportModeLabel(res.transport_mode),
          extraNote: `计划校验本土变体 ${res.variants_planned} 组。`,
          warnings: (res.warnings ?? []).map(scrubV5VisibleCopy).filter(Boolean),
        });
      }
    } catch (err) {
      setEstimate(null);
      setErrorObj(err);
    } finally {
      setEstimating(false);
    }
  }

  async function runExecute(): Promise<void> {
    if (!canConfirm) return;
    setErrorObj(null);
    setExecuting(true);
    try {
      if (mode === "tk2y") {
        const res = await expandTk2yTopVideos(buildTkPayload(false));
        setOutcome({
          actualCalls: res.actual_calls, actualCostUsd: res.actual_cost_usd,
          itemsCreated: res.items_created, itemsUpdated: res.items_updated, itemsExcluded: 0,
          remainingCalls: res.remaining_daily_calls, remainingBudgetUsd: res.remaining_daily_budget_usd,
          detailText: `抓取视频 ${res.total_videos_fetched} 条，时间窗内 ${res.in_window_video_count} 条。`,
          warnings: (res.warnings ?? []).map(scrubV5VisibleCopy).filter(Boolean),
        });
      } else if (mode === "cooccurrence") {
        const res = await expandKeywordCooccurrence(buildCoPayload(false));
        setOutcome({
          actualCalls: res.actual_calls, actualCostUsd: res.actual_cost_usd,
          itemsCreated: res.items_created, itemsUpdated: res.items_updated, itemsExcluded: 0,
          remainingCalls: res.remaining_daily_calls, remainingBudgetUsd: res.remaining_daily_budget_usd,
          detailText: `已处理种子词 ${res.seeds_processed} 个，待本土校验候选 ${res.isolated_variant_candidates.length} 条。`,
          warnings: (res.warnings ?? []).map(scrubV5VisibleCopy).filter(Boolean),
        });
      } else {
        const res = await expandEuVariants(buildEuPayload(false));
        setOutcome({
          actualCalls: res.actual_calls, actualCostUsd: res.actual_cost_usd,
          itemsCreated: res.items_created, itemsUpdated: res.items_updated, itemsExcluded: res.items_excluded,
          remainingCalls: res.remaining_daily_calls, remainingBudgetUsd: res.remaining_daily_budget_usd,
          detailText: `已校验 ${res.variants_processed} 组，通过 ${res.verified_items.length} 条，无有效内容排除 ${res.excluded_items.length} 条。`,
          warnings: (res.warnings ?? []).map(scrubV5VisibleCopy).filter(Boolean),
        });
      }
      onExpanded();
    } catch (err) {
      setErrorObj(err);
    } finally {
      setExecuting(false);
    }
  }

  return (
    <OverlayPanel
      open={open}
      onClose={() => { if (!executing) onClose(); }}
      title="实时扩词"
      description="先预估调用次数与预计费用，核对剩余额度后再发起实时扩词。"
      widthClassName="max-w-[820px]"
      footer={
        <>
          <div className="mr-auto text-[12px] leading-[18px] text-[var(--text-muted)]">
            {estimateFresh ? "已完成费用预估，可发起扩词" : "请先点击「预估调用与费用」解锁执行"}
          </div>
          <Button type="button" variant="secondary" disabled={executing} onClick={onClose} className={DISABLED_CLASS}>关闭</Button>
          <Button type="button" variant="secondary" data-testid="social-expand-estimate-btn" disabled={busy} onClick={() => void runEstimate()} className={DISABLED_CLASS}>
            <Icon icon={Calculator} size={14} />
            {estimating ? "正在预估" : "预估调用与费用"}
          </Button>
          <Button type="button" variant="primary" data-testid="social-expand-confirm-btn" disabled={!canConfirm} onClick={() => void runExecute()} className={DISABLED_CLASS}>
            <Icon icon={Play} size={14} />
            {executing ? "正在扩词" : "确认发起实时扩词"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SpringSegmentedTabs
          items={MODE_TABS}
          value={mode}
          onValueChange={(nextId) => {
            if (busy) return;
            setMode(nextId as ExpandMode);
            setErrorObj(null);
            setOutcome(null);
          }}
          size="sm"
          ariaLabel="选择实时扩词模式"
        />

        {mode === "tk2y" ? (
          <section className="flex flex-col gap-3 rounded-[12px] bg-[var(--bg-subtle)] p-4">
            <TextareaField label="种子关键词（逗号或换行分隔）" value={tkKeywords} disabled={busy} onChange={(e) => setTkKeywords(e.target.value)} placeholder="例如：wearable breast pump" className={`min-h-[84px] ${DISABLED_CLASS}`} />
            <div className="grid gap-3 sm:grid-cols-3">
              <SelectField label="采集市场" value={tkRegion} disabled={busy} onChange={setTkRegion} options={REGION_OPTIONS} />
              <SelectField label="目标落地市场" value={tkTargetCountry} disabled={busy} onChange={setTkTargetCountry} options={COUNTRY_FILTER_OPTIONS} />
              <SelectField label="核心品线" value={tkProductLine} disabled={busy} onChange={(v) => { setTkProductLine(v); setTkSubCategory(""); }} options={PRODUCT_LINE_OPTIONS} />
              <SelectField label="细分品类" value={tkSubCategory} disabled={busy} onChange={setTkSubCategory} options={subCategoryOptions} />
              <SelectField label="场景标签" value={tkSceneTag} disabled={busy} onChange={setTkSceneTag} options={SCENE_OPTIONS} />
              <div className="grid grid-cols-2 gap-2">
                <InputField label="回溯月数" type="number" min={1} max={60} value={tkWindowMonths} disabled={busy} onChange={(e) => setTkWindowMonths(e.target.value)} />
                <InputField label="每词页数" type="number" min={1} max={5} value={tkMaxPages} disabled={busy} onChange={(e) => setTkMaxPages(e.target.value)} />
              </div>
            </div>
            <CheckboxChip label="同步补充近 90 天趋势" checked={tkInclude90d} disabled={busy} onChange={setTkInclude90d} />
          </section>
        ) : null}

        {mode === "cooccurrence" ? (
          <section className="flex flex-col gap-3 rounded-[12px] bg-[var(--bg-subtle)] p-4">
            <div className="grid gap-3 sm:grid-cols-4">
              <SelectField label="核心品线" value={coProductLine} disabled={busy} onChange={setCoProductLine} options={PRODUCT_LINE_OPTIONS} />
              <SelectField label="国家 / 市场" value={coCountry} disabled={busy} onChange={setCoCountry} options={COUNTRY_FILTER_OPTIONS} />
              <SelectField label="优先级" value={coPriority} disabled={busy} onChange={setCoPriority} options={PRIORITY_OPTIONS} />
              <SelectField label="场景标签" value={coSceneTag} disabled={busy} onChange={setCoSceneTag} options={SCENE_OPTIONS} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] leading-[18px] text-[var(--text-secondary)]">目标平台：</span>
              {AUTO_COLLECT_PLATFORMS.map((plat) => (
                <CheckboxChip key={plat} label={platformDisplay(plat)} checked={coPlatforms.includes(plat)} disabled={busy} onChange={() => setCoPlatforms((curr) => toggleValue(curr, plat))} />
              ))}
              <div className="ml-auto">
                <InputField label="单批上限" type="number" min={1} max={50} value={coMaxBatch} disabled={busy} onChange={(e) => setCoMaxBatch(e.target.value)} />
              </div>
            </div>
            <TextareaField label="指定业务词（可选，留空按上方条件自动选取词库种子）" value={coCustomSeeds} disabled={busy} onChange={(e) => setCoCustomSeeds(e.target.value)} placeholder="每行一个搜索词，例如：tire-lait mains libres" className={`min-h-[76px] ${DISABLED_CLASS}`} />
            <CheckboxChip label="补充 YouTube P0 视频详情（消耗额外调用）" checked={coEnrichYt} disabled={busy} onChange={setCoEnrichYt} />
          </section>
        ) : null}

        {mode === "eu_variants" ? (
          <section className="flex flex-col gap-3 rounded-[12px] bg-[var(--bg-subtle)] p-4">
            <div className="flex flex-col gap-2">
              <span className="text-[12px] leading-[18px] text-[var(--text-secondary)]">目标国家（欧站 6 国）</span>
              <div className="flex flex-wrap gap-1.5">
                {EU_COUNTRIES.map((code) => (
                  <CheckboxChip key={code} label={COUNTRY_LABELS[code] ?? code} checked={euCountries.includes(code)} disabled={busy} onChange={() => setEuCountries((curr) => toggleValue(curr, code))} />
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-[12px] leading-[18px] text-[var(--text-secondary)]">覆盖核心品线</span>
              <div className="flex flex-wrap gap-1.5">
                {V5_CORE_PRODUCT_LINES.map((line) => (
                  <CheckboxChip key={line} label={line} checked={euLines.includes(line)} disabled={busy} onChange={() => setEuLines((curr) => toggleValue(curr, line))} />
                ))}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <InputField label="最大调用次数上限" type="number" min={0} max={100} value={euMaxCalls} disabled={busy} onChange={(e) => setEuMaxCalls(e.target.value)} />
              <div className="flex items-end pb-1">
                <CheckboxChip label="包含职场妈妈专题变体" checked={euIncludeWm} disabled={busy} onChange={setEuIncludeWm} />
              </div>
            </div>
            <TextareaField label="自定义本土短语（可选，格式：国家代码:当地短语）" value={euCustomVariants} disabled={busy} onChange={(e) => setEuCustomVariants(e.target.value)} placeholder={"DE:Milchpumpe freihändig\nFR:tire-lait portable"} className={`min-h-[76px] ${DISABLED_CLASS}`} />
          </section>
        ) : null}

        {estimate ? (
          <section data-testid="social-expand-estimate-card" className="flex flex-col gap-2.5 rounded-[12px] bg-[var(--info-bg)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[13px] leading-[18px] font-semibold text-[var(--info-fg)]">
                <Icon icon={Sparkles} size={14} />
                <span>{estimateFresh ? "实时扩词预估结果" : "参数已调整，请重新预估"}</span>
              </div>
              <StatusBadge variant="info">{estimate.transportLabel}</StatusBadge>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <MetricStat label="预估调用次数" value={`${estimate.estimatedCalls} 次`} />
              <MetricStat label="预计费用" value={formatUsdAmount(estimate.estimatedCostUsd)} brand />
              <MetricStat label="今日剩余次数" value={`${estimate.remainingCalls} 次`} />
              <MetricStat label="今日剩余预算" value={formatUsdAmount(estimate.remainingBudgetUsd)} />
            </div>
            <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">{estimate.extraNote}</p>
            {estimate.warnings.map((w, idx) => (
              <p key={idx} className="text-[12px] leading-[18px] text-[var(--warning-fg)]">{w}</p>
            ))}
          </section>
        ) : null}

        {outcome ? (
          <section role="status" data-testid="social-expand-result-card" className="flex flex-col gap-2 rounded-[12px] bg-[var(--success-bg)] p-4 text-[12px] leading-[18px] text-[var(--success-fg)]">
            <p className="text-[13px] font-semibold">实时扩词已完成</p>
            <p className="tabular-nums">
              实际调用 {outcome.actualCalls} 次 · 实际费用 {formatUsdAmount(outcome.actualCostUsd)} · 新增 {outcome.itemsCreated} 条 · 更新 {outcome.itemsUpdated} 条
              {outcome.itemsExcluded > 0 ? ` · 排除 ${outcome.itemsExcluded} 条` : ""}
            </p>
            <p className="tabular-nums">{outcome.detailText} 剩余额度 {outcome.remainingCalls} 次 / {formatUsdAmount(outcome.remainingBudgetUsd)}。</p>
            {outcome.warnings.map((w, idx) => (
              <p key={idx} className="text-[var(--warning-fg)]">{w}</p>
            ))}
          </section>
        ) : null}

        {errorObj ? (
          <D10StateBoundary
            state={mapApiErrorToD10State(errorObj)}
            title="实时扩词预估或执行未完成"
            description={scrubV5VisibleCopy(getErrorMessage(errorObj))}
            className="p-3"
          />
        ) : null}
      </div>
    </OverlayPanel>
  );
}
