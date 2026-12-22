"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Database,
  MessagesSquare,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import {
  fetchVocRecords,
  fetchVocSummary,
  type VocEvidenceLedgerItem,
  type VocFrame,
  type VocPlatformBreakdown,
  type VocRecord,
  type VocSummary,
} from "@/lib/api/trend-workbench";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import { buildVocMetricTiles, formatCount } from "@/lib/trend-workbench";
import { PageHeader } from "@/components/ui/page-header";
import { BoundaryStrip } from "@/components/ui/boundary-strip";
import { InlineMetricSummary } from "@/components/ui/inline-metric-summary";
import { HorizontalTabs } from "@/components/ui/horizontal-tabs";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { EvidenceCard } from "@/components/ui/evidence-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { SelectField } from "@/components/ui/form-controls";
import { Icon } from "@/components/ui/icon";

const PAGE_LIMIT = 20;

const VOC_FRAME_KEYS = [
  "natural",
  "diagnostic",
  "qualitative_seed",
  "tiktok_shop_verified",
] as const;

const VOC_FRAME_LABELS: Readonly<Record<string, string>> = {
  natural: "natural 自然讨论",
  diagnostic: "diagnostic 诊断求助",
  qualitative_seed: "qualitative_seed 定性种子",
  tiktok_shop_verified: "tiktok_shop_verified 已购评价",
};

const VOC_FRAME_SHORT_LABELS: Readonly<Record<string, string>> = {
  natural: "自然讨论",
  diagnostic: "诊断求助",
  qualitative_seed: "定性种子",
  tiktok_shop_verified: "TikTok Shop 已购",
};

const PLATFORM_OPTIONS = [
  { value: "all", label: "全部平台" },
  { value: "reddit", label: "Reddit" },
  { value: "tiktok_shop", label: "TikTok Shop" },
] as const;

type LedgerRow = Readonly<{
  key: string;
  label: string;
  count: number | null;
  unit: string;
  blocked: boolean;
  note: string;
}>;

type FrameRow = Readonly<{
  key: string;
  label: string;
  platform: string;
  count: number | null;
  eligible: number | null;
  canUsePrevalence: boolean;
  denominatorRule: string | null;
  purpose: string | null;
}>;

type PlatformRow = Readonly<{
  key: string;
  label: string;
  raw: number | null;
  canonical: number | null;
  note: string | null;
}>;

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function platformDisplay(value: string): string {
  if (value === "tiktok_shop") return "TikTok Shop";
  if (value === "reddit") return "Reddit";
  return value || "未测";
}

function frameTabCount(
  summary: VocSummary | undefined,
  frameKey: string,
): number | undefined {
  if (!summary) return undefined;
  const fromCounts = finiteNumber(summary.counts?.frame_counts?.[frameKey]);
  if (fromCounts !== null) return fromCounts;
  const frames = summary.frames ?? [];
  const matched = frames.find(
    (frame) =>
      (frame.frame_id ?? frame.frame ?? frame.key ?? frame.name ?? "") ===
      frameKey,
  );
  const count = finiteNumber(
    matched?.count ?? matched?.canonical_records ?? matched?.raw_objects,
  );
  return count ?? undefined;
}

function resolveLedgerRows(summary: VocSummary | undefined): LedgerRow[] {
  const defs: ReadonlyArray<{
    key: string;
    label: string;
    fallback: (s: VocSummary) => number | null;
    defaultNote: string;
  }> = [
    {
      key: "raw_object",
      label: "L1 原始对象 raw_object",
      fallback: (s) => finiteNumber(s.counts?.raw_objects),
      defaultNote: "上游 API 响应成功返回的原始数据条目",
    },
    {
      key: "occurrence",
      label: "L2 语料实例 occurrence",
      fallback: (s) =>
        finiteNumber(s.counts?.occurrences ?? s.counts?.occurrences_raw),
      defaultNote: "经基础清洗与外部 ID 对齐后的有效实例",
    },
    {
      key: "canonical_record",
      label: "L3 规范记录 canonical_record",
      fallback: (s) => finiteNumber(s.counts?.canonical_records),
      defaultNote: "跨来源与帖文去重后的规范实体记录",
    },
    {
      key: "frame_membership",
      label: "L4 框架归属 frame_membership",
      fallback: (s) => finiteNumber(s.counts?.frame_memberships),
      defaultNote: "四个独立研究框架分配计数，允许合法跨框架重叠",
    },
    {
      key: "annotation",
      label: "L5 标注记录 annotation",
      fallback: (s) => finiteNumber(s.counts?.annotations),
      defaultNote: "按六轴本体完成的定性标签命中总数",
    },
    {
      key: "metric_row",
      label: "L6 正式指标行 metric_row",
      fallback: (s) =>
        finiteNumber(s.counts?.metric_rows ?? s.metric_rows_count),
      defaultNote: "G7 BLOCKED：没有第二编码员与逐字段 agreement",
    },
  ];

  if (!summary) {
    return defs.map((def) => ({
      key: def.key,
      label: def.label,
      count: null,
      unit: "未测",
      blocked: def.key === "metric_row",
      note: def.defaultNote,
    }));
  }

  const ledgerItems: VocEvidenceLedgerItem[] = summary.evidence_ledger ?? [];
  return defs.map((def) => {
    const matched = ledgerItems.find((item) => {
      const key = (item.layer ?? item.stage ?? item.key ?? "")
        .toString()
        .toLowerCase();
      return key === def.key;
    });
    const count =
      finiteNumber(matched?.count ?? matched?.value) ?? def.fallback(summary);
    const unit = matched?.unit ?? "条";
    const blocked =
      typeof matched?.blocked === "boolean"
        ? matched.blocked
        : def.key === "metric_row";
    const note = matched?.note ?? def.defaultNote;
    return {
      key: def.key,
      label: def.label,
      count,
      unit,
      blocked,
      note,
    };
  });
}

function resolveFrameRows(summary: VocSummary | undefined): FrameRow[] {
  const defaults = [
    {
      key: "natural",
      label: "自然消费者讨论 (Natural)",
      platform: "reddit",
    },
    {
      key: "diagnostic",
      label: "诊断型求助讨论 (Diagnostic)",
      platform: "reddit",
    },
    {
      key: "qualitative_seed",
      label: "定性种子讨论 (Qualitative Seed)",
      platform: "reddit",
    },
    {
      key: "tiktok_shop_verified",
      label: "TikTok Shop 已购评价 (Verified)",
      platform: "tiktok_shop",
    },
  ] as const;
  const rawFrames: VocFrame[] = summary?.frames ?? [];

  return defaults.map((def) => {
    const matched = rawFrames.find(
      (frame) =>
        (frame.frame_id ?? frame.frame ?? frame.key ?? frame.name ?? "") ===
        def.key,
    );
    const count =
      finiteNumber(matched?.count ?? matched?.canonical_records) ??
      finiteNumber(summary?.counts?.frame_counts?.[def.key]);
    const eligible = finiteNumber(
      matched?.eligible_records ?? matched?.eligible,
    );
    return {
      key: def.key,
      label: matched?.name ?? def.label,
      platform: matched?.platform ?? def.platform,
      count,
      eligible,
      canUsePrevalence: matched?.can_use_prevalence ?? false,
      denominatorRule: matched?.denominator_rule ?? null,
      purpose: matched?.purpose ?? null,
    };
  });
}

function resolvePlatformRows(summary: VocSummary | undefined): PlatformRow[] {
  const rawBySource = summary?.counts?.raw_by_source ?? {};
  const canonicalBySource = summary?.counts?.canonical_by_source ?? {};
  const defaults: PlatformRow[] = [
    {
      key: "reddit",
      label: "Reddit",
      raw: finiteNumber(rawBySource.reddit),
      canonical: finiteNumber(canonicalBySource.reddit),
      note: "社区自发讨论，严禁与电商评价合并计算比率",
    },
    {
      key: "tiktok_shop",
      label: "TikTok Shop",
      raw: finiteNumber(rawBySource.tiktok_shop),
      canonical: finiteNumber(canonicalBySource.tiktok_shop),
      note: "电商真实购买评价，独立抽样",
    },
  ];

  const platforms = summary?.platforms;
  if (Array.isArray(platforms) && platforms.length > 0) {
    return platforms.map((item: VocPlatformBreakdown) => {
      const key = item.platform ?? item.key ?? item.name ?? "";
      const raw =
        finiteNumber(item.raw_count ?? item.raw_objects ?? item.raw) ??
        finiteNumber(rawBySource[key]);
      const canonical =
        finiteNumber(
          item.canonical_count ?? item.canonical_records ?? item.canonical,
        ) ?? finiteNumber(canonicalBySource[key]);
      return {
        key,
        label: item.label ?? platformDisplay(key),
        raw,
        canonical,
        note:
          item.note ??
          (item.cross_platform_comparable === false
            ? "跨平台不可直接比较"
            : null),
      };
    });
  }

  if (platforms && !Array.isArray(platforms)) {
    const entries = Object.entries(platforms);
    if (entries.length > 0) {
      return entries.map(([key, value]) => {
        if (typeof value === "number") {
          return {
            key,
            label: platformDisplay(key),
            raw: finiteNumber(rawBySource[key]),
            canonical: value,
            note: null,
          };
        }
        const raw =
          finiteNumber(value.raw_count ?? value.raw_objects ?? value.raw) ??
          finiteNumber(rawBySource[key]);
        const canonical =
          finiteNumber(
            value.canonical_count ??
              value.canonical_records ??
              value.canonical,
          ) ?? finiteNumber(canonicalBySource[key]);
        return {
          key,
          label: value.label ?? platformDisplay(key),
          raw,
          canonical,
          note:
            value.note ??
            (value.cross_platform_comparable === false
              ? "跨平台不可直接比较"
              : null),
        };
      });
    }
  }

  return defaults;
}

export function VocWorkbench() {
  const router = useRouter();
  const [frame, setFrame] = useState<string>("all");
  const [platform, setPlatform] = useState<string>("all");
  const [qInput, setQInput] = useState<string>("");
  const [q, setQ] = useState<string>("");
  const [offset, setOffset] = useState<number>(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQ((previous) => {
        const next = qInput.trim();
        if (previous === next) return previous;
        setOffset(0);
        return next;
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [qInput]);

  const summaryQuery = useQuery({
    queryKey: ["trend-workbench", "voc", "summary"],
    queryFn: fetchVocSummary,
  });

  const summary = summaryQuery.data;
  const summaryUnconfigured =
    summary?.d10_state === "unconfigured" ||
    summary?.evidence_boundary?.source_state === "not_built";

  const recordsParams = useMemo(
    () => ({
      frame: frame === "all" ? undefined : frame,
      platform: platform === "all" ? undefined : platform,
      q: q.length > 0 ? q : undefined,
      limit: PAGE_LIMIT,
      offset,
    }),
    [frame, platform, q, offset],
  );

  const recordsQuery = useQuery({
    queryKey: [
      "trend-workbench",
      "voc",
      "records",
      recordsParams.frame ?? "all",
      recordsParams.platform ?? "all",
      recordsParams.q ?? "",
      recordsParams.offset,
      recordsParams.limit,
    ],
    queryFn: () => fetchVocRecords(recordsParams),
    enabled: summaryQuery.isSuccess && !summaryUnconfigured,
  });

  const metricTiles = useMemo(() => buildVocMetricTiles(summary), [summary]);
  const ledgerRows = useMemo(() => resolveLedgerRows(summary), [summary]);
  const frameRows = useMemo(() => resolveFrameRows(summary), [summary]);
  const platformRows = useMemo(() => resolvePlatformRows(summary), [summary]);
  const forbiddenConclusions = summary?.forbidden_conclusions ?? [];

  const frameTabs = useMemo(
    () => [
      {
        id: "all",
        label: "全部框架",
        count: finiteNumber(summary?.counts?.frame_memberships) ?? undefined,
      },
      ...VOC_FRAME_KEYS.map((key) => ({
        id: key,
        label: VOC_FRAME_LABELS[key] ?? key,
        count: frameTabCount(summary, key),
      })),
    ],
    [summary],
  );

  const records = recordsQuery.data?.records ?? [];
  const total = recordsQuery.data?.total ?? null;
  const currentPage = Math.floor(offset / PAGE_LIMIT) + 1;
  const totalPages =
    total === null ? null : Math.max(1, Math.ceil(total / PAGE_LIMIT));
  const rangeStart = total === null ? null : total === 0 ? 0 : offset + 1;
  const rangeEnd =
    total === null ? null : Math.min(offset + records.length, total);
  const isRefreshing = summaryQuery.isFetching || recordsQuery.isFetching;
  const hasFilters = frame !== "all" || platform !== "all" || qInput.trim().length > 0;

  function resetFilters(): void {
    setFrame("all");
    setPlatform("all");
    setQInput("");
    setQ("");
    setOffset(0);
  }

  function handleRefresh(): void {
    void summaryQuery.refetch();
    if (summaryQuery.isSuccess && !summaryUnconfigured) {
      void recordsQuery.refetch();
    }
  }

  const boundaryItems = summary
    ? [
        {
          label: "来源模式",
          value: `本地快照 ${summary.run_id ?? "run-20261029-v2"}`,
          tone: "info" as const,
        },
        {
          label: "正式指标状态",
          value: `未授权（g7_status=${summary.g7_status ?? "BLOCKED"}）`,
          tone: "warning" as const,
        },
        {
          label: "正式指标行",
          value: `metric_rows=${summary.metric_rows_count ?? 0} / min_n=8`,
          tone: "warning" as const,
        },
        {
          label: "计数口径",
          value: "四框架独立分母，严禁跨框架累加",
          tone: "neutral" as const,
        },
      ]
    : [
        {
          label: "来源模式",
          value: "本地快照 run-20261029-v2",
          tone: "info" as const,
        },
        {
          label: "正式指标状态",
          value: "读取中",
          tone: "warning" as const,
        },
        {
          label: "正式指标行",
          value: "读取中",
          tone: "warning" as const,
        },
        {
          label: "计数口径",
          value: "四框架独立分母，严禁跨框架累加",
          tone: "neutral" as const,
        },
      ];

  const frameSummaryText = frameRows
    .map((row) => `${row.key} ${formatCount(row.count)}`)
    .join(" / ");

  return (
    <>
      <PageHeader
        title="评论洞察"
        subtitle="只读读取真实 VOC 冻结产物 run-20261029-v2：逐条检视规范评论原声、六层证据计数链与四框架独立分母；G7 双编码员未校准，正式指标行 metric_rows = 0，定量情绪百分比全部锁定为未测。"
        meta={
          <>
            <StatusBadge variant="info">
              本地快照 · {summary?.run_id ?? "run-20261029-v2"}
            </StatusBadge>
            <StatusBadge variant="warning">
              G7 阻断 · metric_rows = {summary?.metric_rows_count ?? 0}
            </StatusBadge>
            <StatusBadge variant="neutral">只读证据 · 人工拍板</StatusBadge>
          </>
        }
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleRefresh}
              disabled={isRefreshing}
            >
              <Icon
                icon={RefreshCw}
                size={14}
                className={isRefreshing ? "animate-spin" : undefined}
              />
              {isRefreshing ? "读取中" : "刷新评论洞察"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => router.push("/briefs")}
            >
              <Icon icon={ClipboardList} size={14} />
              前往选题简报
            </Button>
          </>
        }
      />

      <section
        role="note"
        aria-label="方法论门禁提示"
        className="flex items-start gap-3 rounded-[8px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-4 text-[var(--warning-fg)]"
      >
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-current/20 bg-[var(--canvas)]">
          <Icon icon={TriangleAlert} size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] leading-[22px] font-semibold">
            方法论门禁：G7 双编码员未校准，定量情绪百分比锁定为未测
          </h2>
          <p className="mt-1 text-[13px] leading-[20px]">
            G7 双编码员未校准，metric_rows = 0，定量情绪百分比已锁定为 未测。本轮仅展示规范评论原声、四框架独立计数、六层计数链与证据评级边界；严禁输出总体情绪率、NPS / ROI 排名或跨框架百分比比较。
          </p>
          {summary?.zero_metric_row_reason ? (
            <p className="mt-1 text-[12px] leading-[18px] opacity-90">
              冻结产物说明：{summary.zero_metric_row_reason}
            </p>
          ) : null}
        </div>
      </section>

      <BoundaryStrip
        items={boundaryItems}
        note="delivery_state.local_only=true；六层证据链与 FC-01..FC-12 禁止结论持续生效；本地快照不代表全网情绪真相。"
      />

      <section aria-label="评论洞察核心指标" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            核心指标摘要（7 要素 · 4 列）
          </h2>
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            正式定量负向占比因 G7 阻断显式展示「未测」，不展示伪造百分比。
          </p>
        </div>
        <InlineMetricSummary
          items={metricTiles}
          className="grid grid-cols-1 gap-px md:grid-cols-2 xl:grid-cols-4"
        />
      </section>

      {summaryQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在读取 VOC 冻结产物与六层证据链"
          description="正在读取 run-20261029-v2 摘要、四框架独立计数与规范原声记录，请稍候。"
        />
      ) : null}

      {summaryQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(summaryQuery.error)}
          title="评论洞察摘要读取失败"
          description="VOC 冻结产物摘要读取失败，这不代表没有数据；请检查后端服务或稍后重试。"
          details={getErrorMessage(summaryQuery.error)}
          onRetry={() => void summaryQuery.refetch()}
        />
      ) : null}

      {summary && summaryUnconfigured ? (
        <D10StateBoundary
          state="unconfigured"
          title="VOC 冻结产物尚未接入"
          description="未找到 run-20261029-v2 冻结产物或必要 JSON 文件；本页不展示伪造原声数值或定量情绪占比，这不代表工作区没有数据。"
          reason={
            summary.zero_metric_row_reason ??
            "evidence_boundary.source_state=not_built"
          }
          actionLabel="查看数据源与能力边界"
          onAction={() => router.push("/sources")}
        />
      ) : null}

      {summary && !summaryUnconfigured ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,68fr)_minmax(0,32fr)]">
          <section
            aria-label="评论原声证据流"
            className="flex min-w-0 flex-col gap-3"
          >
            <HorizontalTabs
              tabs={frameTabs}
              value={frame}
              onChange={(id) => {
                setFrame(id);
                setOffset(0);
              }}
              ariaLabel="VOC 四框架独立筛选"
            />

            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_200px_auto] sm:items-end">
                <InputField
                  label="关键词与编码搜索"
                  value={qInput}
                  onChange={(event) => setQInput(event.target.value)}
                  placeholder="搜索原声文本、canonical_id、subreddit 或 codes_hit"
                  hint="按冻结语料原声与编码过滤，不跨框架混算"
                />
                <SelectField
                  label="平台过滤"
                  value={platform}
                  onChange={(value) => {
                    setPlatform(value);
                    setOffset(0);
                  }}
                  options={PLATFORM_OPTIONS}
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={resetFilters}
                  disabled={!hasFilters}
                >
                  清空筛选
                </Button>
              </div>
              <p className="mt-2 font-mono text-[12px] leading-[18px] text-[var(--text-muted)]">
                当前筛选：框架{" "}
                {frame === "all"
                  ? "全部框架（仅并排浏览，不做百分比合并）"
                  : frame}{" "}
                · 平台 {platform === "all" ? "全部平台" : platformDisplay(platform)}{" "}
                · 关键词 {q.length > 0 ? q : "未设置"} · 命中{" "}
                {recordsQuery.isLoading
                  ? "读取中"
                  : total === null
                    ? "未测"
                    : `${formatCount(total)} 条`}
              </p>
            </div>

            {recordsQuery.isLoading ? (
              <D10StateBoundary
                state="loading"
                title="正在读取规范评论记录"
                description="正在按当前框架、平台与关键词筛选冻结语料，请稍候。"
              />
            ) : null}

            {recordsQuery.isError ? (
              <D10StateBoundary
                state={mapApiErrorToD10State(recordsQuery.error)}
                title="评论记录读取失败"
                description="评论记录读取失败，这不代表没有数据；可能是后端服务暂不可用或请求超时。"
                details={getErrorMessage(recordsQuery.error)}
                onRetry={() => void recordsQuery.refetch()}
              />
            ) : null}

            {!recordsQuery.isLoading &&
            !recordsQuery.isError &&
            records.length === 0 ? (
              <D10StateBoundary
                state="empty"
                title="当前筛选下暂无评论记录"
                description="当前框架、平台或关键词组合未命中规范评论记录，可清空筛选重新检索。"
                reason={`frame=${frame} · platform=${platform} · q=${q || "未设置"}`}
                actionLabel="清空筛选"
                onAction={resetFilters}
              />
            ) : null}

            {records.length > 0 ? (
              <>
                <div className="flex flex-col gap-4">
                  {records.map((record: VocRecord) => {
                    const nfcId = record.canonical_id.normalize("NFC");
                    const frameBadges =
                      record.frames && record.frames.length > 0
                        ? record.frames
                        : ["未测"];
                    const platformLabel = platformDisplay(
                      record.platform || record.source,
                    );
                    const firstFrame = record.frames?.[0] ?? "";
                    const frameShortLabel =
                      VOC_FRAME_SHORT_LABELS[firstFrame] ?? "未测框架";
                    return (
                      <article
                        key={record.canonical_id}
                        className="flex flex-col gap-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="font-mono text-[12px] leading-[18px] text-[var(--text-muted)]"
                              title={record.canonical_id}
                            >
                              NFC {nfcId}
                            </span>
                            {frameBadges.map((frameKey) => (
                              <StatusBadge key={frameKey} variant="info">
                                {frameKey}
                              </StatusBadge>
                            ))}
                            <StatusBadge variant="neutral">
                              {platformLabel}
                            </StatusBadge>
                            {record.evidence_grade ? (
                              <StatusBadge variant="neutral">
                                {record.evidence_grade}
                              </StatusBadge>
                            ) : null}
                            {record.product_match ? (
                              <StatusBadge
                                variant={
                                  record.product_match === "exact_current_family"
                                    ? "success"
                                    : "neutral"
                                }
                              >
                                {record.product_match}
                              </StatusBadge>
                            ) : null}
                          </div>
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            onClick={() =>
                              router.push(
                                `/briefs?voc_id=${encodeURIComponent(record.canonical_id)}`,
                              )
                            }
                          >
                            <Icon icon={ClipboardList} size={14} />
                            带入选题简报
                          </Button>
                        </div>

                        <EvidenceCard
                          quote={record.quote || record.title || "未测"}
                          platform={platformLabel}
                          locale={record.language ?? "未测"}
                          sampleSize={
                            summary.counts?.canonical_records ?? "未测"
                          }
                          sampleNote={`${frameShortLabel} · ${record.subreddit ?? record.source ?? "未测来源"}`}
                          provenance={`本地快照 ${summary.run_id ?? "run-20261029-v2"}`}
                          mechanism={
                            record.pain_mechanism_criterion || "未测"
                          }
                          hook={record.reusable_hook_3s || "未测"}
                        />

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                          <span>语种：{record.language ?? "未测"}</span>
                          <span>
                            体验范围：{record.experience_scope ?? "未测"}
                          </span>
                          <span>
                            指标资格：{record.metric_eligibility ?? "未测"}
                          </span>
                          <span>
                            编码命中：
                            {record.codes_hit && record.codes_hit.length > 0
                              ? record.codes_hit.join(" / ")
                              : "未测"}
                          </span>
                          {record.medical_flags &&
                          record.medical_flags.length > 0 ? (
                            <span>
                              医疗标记：{record.medical_flags.join(" / ")}
                            </span>
                          ) : null}
                          {record.url ? (
                            <a
                              href={record.url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[var(--brand-primary)] underline underline-offset-2"
                            >
                              原始链接
                            </a>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>

                <nav
                  aria-label="评论记录分页"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-3 py-2 text-[12px] leading-[18px] text-[var(--text-secondary)]"
                >
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={offset <= 0}
                    onClick={() =>
                      setOffset((previous) =>
                        Math.max(0, previous - PAGE_LIMIT),
                      )
                    }
                  >
                    <Icon icon={ChevronLeft} size={14} />
                    上一页
                  </Button>
                  <span className="tabular-nums">
                    {totalPages === null
                      ? "分页统计未测"
                      : `第 ${currentPage} / ${totalPages} 页 · 显示 ${
                          rangeStart ?? "未测"
                        } 到 ${rangeEnd ?? "未测"} / 共 ${formatCount(total)} 条`}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={total === null || offset + PAGE_LIMIT >= total}
                    onClick={() => setOffset((previous) => previous + PAGE_LIMIT)}
                  >
                    下一页
                    <Icon icon={ChevronRight} size={14} />
                  </Button>
                </nav>
              </>
            ) : null}
          </section>

          <aside
            aria-label="VOC 证据边界账本"
            className="flex min-w-0 flex-col gap-4"
          >
            <section className="flex flex-col gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4">
              <div className="flex items-center gap-2">
                <Icon icon={Database} size={16} className="text-[var(--text-secondary)]" />
                <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                  六层证据计数链
                </h2>
              </div>
              <ol className="flex flex-col divide-y divide-[var(--border-hairline)]">
                {ledgerRows.map((row) => (
                  <li
                    key={row.key}
                    className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                        {row.label}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="tabular-nums text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                          {formatCount(row.count)}
                        </span>
                        <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                          {row.unit}
                        </span>
                        {row.blocked ? (
                          <StatusBadge variant="warning">
                            G7 阻断
                          </StatusBadge>
                        ) : null}
                      </div>
                    </div>
                    <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      {row.note}
                    </p>
                  </li>
                ))}
              </ol>
              <p className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-2.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                计数链并非逐级递减：单条 canonical_record 可归属多个 frame，并可命中多条
                annotation；metric_row 为 0 是 G7 未校准的 fail-closed 阻断结果。
              </p>
            </section>

            <section className="flex flex-col gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4">
              <div className="flex items-center gap-2">
                <Icon icon={MessagesSquare} size={16} className="text-[var(--text-secondary)]" />
                <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                  四框架独立计数
                </h2>
              </div>
              <ul className="flex flex-col divide-y divide-[var(--border-hairline)]">
                {frameRows.map((row) => (
                  <li
                    key={row.key}
                    className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                          {row.label}
                        </p>
                        <p className="font-mono text-[12px] leading-[18px] text-[var(--text-muted)]">
                          {row.key} · {row.platform}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="tabular-nums text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                          {formatCount(row.count)}
                        </span>
                        <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                          条
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                      <StatusBadge variant="neutral">
                        eligible {formatCount(row.eligible)}
                      </StatusBadge>
                      <StatusBadge variant="neutral">
                        can_use_prevalence=false
                      </StatusBadge>
                    </div>
                    {row.purpose ? (
                      <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                        {row.purpose}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
              <p className="rounded-[6px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-2.5 text-[12px] leading-[18px] text-[var(--warning-fg)]">
                四框架完全隔离：{frameSummaryText}。严禁跨框架累加、跨框架百分比比较，或把任一框架样本当作总体代表。
              </p>
            </section>

            <section className="flex flex-col gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4">
              <div className="flex items-center gap-2">
                <Icon icon={Database} size={16} className="text-[var(--text-secondary)]" />
                <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                  平台拆分（Reddit 与 TikTok Shop）
                </h2>
              </div>
              <ul className="flex flex-col divide-y divide-[var(--border-hairline)]">
                {platformRows.map((row) => (
                  <li
                    key={row.key}
                    className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                        {row.label}
                      </span>
                      <span className="tabular-nums text-[12px] leading-[18px] text-[var(--text-secondary)]">
                        原始 {formatCount(row.raw)} 条 · 规范{" "}
                        {formatCount(row.canonical)} 条
                      </span>
                    </div>
                    {row.note ? (
                      <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                        {row.note}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
              <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                跨平台不可直接比较：Reddit 社区自发讨论与 TikTok Shop 已购评价来源与抽样机制不同，严禁合并计算比率。
              </p>
            </section>

            <section className="flex flex-col gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4">
              <div className="flex items-center gap-2">
                <Icon icon={TriangleAlert} size={16} className="text-[var(--danger-fg)]" />
                <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                  禁止结论红线 FC-01..FC-12
                </h2>
              </div>
              <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                以下禁止结论在桥接层与界面持续生效，任何指标或草稿不得绕过。
              </p>
              {forbiddenConclusions.length === 0 ? (
                <p className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-2.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                  禁止结论清单未接入（未测）。
                </p>
              ) : (
                <details open className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3">
                  <summary className="cursor-pointer text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                    展开或收起 {forbiddenConclusions.length} 条禁止结论
                  </summary>
                  <ol className="mt-2 flex flex-col gap-3">
                    {forbiddenConclusions.map((item) => (
                      <li key={item.id} className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[12px] leading-[18px] font-semibold text-[var(--danger-fg)]">
                            {item.id}
                          </span>
                        </div>
                        <p className="text-[13px] leading-[18px] text-[var(--text-primary)]">
                          {item.pattern}
                        </p>
                        <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                          原因：{item.why}
                        </p>
                        {item.ref_origin ? (
                          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                            出处：{item.ref_origin}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </section>
          </aside>
        </div>
      ) : null}
    </>
  );
}
