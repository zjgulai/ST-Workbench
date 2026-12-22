"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import {
  ClipboardList,
  Database,
  FileText,
  Flame,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import {
  fetchViralMechanismDetail,
  fetchViralsSummary,
  type ViralArchiveReport,
  type ViralEuCountryAdaptation,
  type ViralLinkedComment,
  type ViralMechanismCluster,
  type ViralRepresentativeVideo,
  type ViralSeasonality,
  type ViralThreeActSegment,
} from "@/lib/api/trend-workbench";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import {
  buildViralsMetricTiles,
  filterViralMechanisms,
  formatCount,
  formatMillionPlay,
  getViralClusterId,
  resolveCountryDisclosure,
} from "@/lib/trend-workbench";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/ui/page-header";
import { BoundaryStrip } from "@/components/ui/boundary-strip";
import { InlineMetricSummary } from "@/components/ui/inline-metric-summary";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { EvidenceCard } from "@/components/ui/evidence-card";
import { StatusBadge, type StatusBadgeVariant } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip } from "@/components/ui/form-controls";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { Icon } from "@/components/ui/icon";

const SEGMENT_TIME_FALLBACKS = ["00-03s", "03-18s", "18-30s"] as const;

function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "未测";
  }
  const pct = value <= 1 ? value * 100 : value;
  const rounded = Math.round(pct * 10) / 10;
  return Number.isInteger(rounded)
    ? `${rounded.toFixed(0)}%`
    : `${rounded.toFixed(1)}%`;
}

function saturationVariant(label: string | undefined): StatusBadgeVariant {
  if (!label) return "neutral";
  if (label.includes("高可复刻低饱和")) return "success";
  if (
    label.includes("红海") ||
    label.includes("季节偏态") ||
    label.includes("小样本") ||
    label.includes("待观察")
  ) {
    return "warning";
  }
  if (label.includes("常青")) return "info";
  return "neutral";
}

function tierVariant(tier: string | undefined): StatusBadgeVariant {
  if (tier === "高") return "success";
  if (tier === "中") return "info";
  if (tier === "低") return "warning";
  return "neutral";
}

function segmentTimeLabel(
  segment: ViralThreeActSegment,
  index: number,
): string {
  return (
    segment.time_range ??
    segment.timeframe ??
    segment.window ??
    SEGMENT_TIME_FALLBACKS[index] ??
    "未测"
  );
}

function resolveHalloweenPctText(
  sharePct: number | undefined,
  share: number | undefined,
): string {
  if (typeof sharePct === "number" && Number.isFinite(sharePct)) {
    return `${formatCount(sharePct)}%`;
  }
  if (typeof share === "number" && Number.isFinite(share)) {
    return formatPercent(share);
  }
  return "未测";
}

function clusterStatusLabel(cluster: ViralMechanismCluster): string {
  return cluster.status_label ?? cluster.saturation?.status_label ?? "未测";
}

function clusterSummaryText(cluster: ViralMechanismCluster): string | null {
  return cluster.summary ?? cluster.saturation?.summary ?? null;
}

function clusterSeasonality(cluster: ViralMechanismCluster): ViralSeasonality {
  return cluster.seasonality_skew ?? cluster.seasonality ?? {};
}

function clusterIsSeasonalSkewed(cluster: ViralMechanismCluster): boolean {
  if (typeof cluster.is_seasonal_skewed === "boolean") {
    return cluster.is_seasonal_skewed;
  }
  const season = clusterSeasonality(cluster);
  if (typeof season.is_seasonal_skewed === "boolean") {
    return season.is_seasonal_skewed;
  }
  if (typeof season.halloween_skewed === "boolean") {
    return season.halloween_skewed;
  }
  return (
    (season.halloween_share ?? 0) - (season.non_halloween_share ?? 0) >=
    0.15
  );
}

export function ViralsWorkbench() {
  const router = useRouter();
  const [onlyHighLowSat, setOnlyHighLowSat] = useState(false);
  const [onlySeasonalSkewed, setOnlySeasonalSkewed] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [selectedClusterId, setSelectedClusterId] = useState<string | null>(
    null,
  );
  const [reportOpen, setReportOpen] = useState(false);

  const summaryQuery = useQuery({
    queryKey: ["trend-workbench", "virals", "summary"],
    queryFn: fetchViralsSummary,
  });

  const summary = summaryQuery.data;
  const summaryUnconfigured =
    summary?.d10_state === "unconfigured" ||
    summary?.evidence_boundary?.source_state === "not_built";

  const mechanisms = useMemo(() => summary?.mechanisms ?? [], [summary]);
  const filteredMechanisms = useMemo(
    () =>
      filterViralMechanisms(mechanisms, {
        onlyHighLowSat,
        onlySeasonalSkewed,
        q: keyword,
      }),
    [mechanisms, onlyHighLowSat, onlySeasonalSkewed, keyword],
  );

  const defaultClusterId = useMemo(() => {
    if (mechanisms.length === 0) return null;
    const f1 = mechanisms.find(
      (item) => getViralClusterId(item).toUpperCase() === "F1",
    );
    const target = f1 ?? mechanisms[0];
    return getViralClusterId(target) || null;
  }, [mechanisms]);

  const activeClusterId = selectedClusterId ?? defaultClusterId;

  const detailQuery = useQuery({
    queryKey: ["trend-workbench", "virals", "mechanism", activeClusterId],
    queryFn: () => fetchViralMechanismDetail(activeClusterId as string),
    enabled:
      summaryQuery.isSuccess &&
      !summaryUnconfigured &&
      Boolean(activeClusterId),
  });

  const detail = detailQuery.data;
  const selectedSummaryCluster = useMemo(
    () =>
      mechanisms.find(
        (item) => getViralClusterId(item) === activeClusterId,
      ) ?? null,
    [mechanisms, activeClusterId],
  );
  const cluster: ViralMechanismCluster | null =
    detail?.cluster ?? selectedSummaryCluster;
  const clusterId = getViralClusterId(cluster) || activeClusterId || "未测";

  const metricTiles = useMemo(() => buildViralsMetricTiles(summary), [summary]);
  const sample = summary?.sample_overview;
  const season = summary?.seasonality_warning;
  const halloweenPctText = resolveHalloweenPctText(
    season?.halloween_share_pct,
    season?.halloween_share,
  );
  const snapshotN = sample?.n_videos ?? "未测";
  const snapshotNText =
    typeof snapshotN === "number" ? formatCount(snapshotN) : "未测";
  const sourcesStatusText = sample?.source_status ?? "snapshot_only";
  const generationAvailable = sample?.generation_available ?? false;
  const archiveReport: ViralArchiveReport | null =
    detail?.archive_report ?? summary?.archive_report ?? null;

  const isRefreshing = summaryQuery.isFetching || detailQuery.isFetching;
  const hasFilter = onlyHighLowSat || onlySeasonalSkewed || keyword.trim().length > 0;

  function resetFilters(): void {
    setOnlyHighLowSat(false);
    setOnlySeasonalSkewed(false);
    setKeyword("");
  }

  function handleRefresh(): void {
    void summaryQuery.refetch();
    if (
      summaryQuery.isSuccess &&
      !summaryUnconfigured &&
      activeClusterId
    ) {
      void detailQuery.refetch();
    }
  }

  const boundaryItems = summary
    ? [
        {
          label: "来源模式",
          value: "本地快照 abi_migtest 2026-10",
          tone: "info" as const,
        },
        {
          label: "数据状态",
          value: "数据过期（超过 14 天 TTL）",
          tone: "warning" as const,
        },
        {
          label: "样本量",
          value: `n=${formatCount(sample?.n_videos)} / min_n=30`,
          tone: "neutral" as const,
        },
        {
          label: "采样限制",
          value: `非随机采样 · 万圣节占比 ${halloweenPctText}`,
          tone: "warning" as const,
        },
      ]
    : [
        {
          label: "来源模式",
          value: "本地快照 abi_migtest 2026-10",
          tone: "info" as const,
        },
        {
          label: "数据状态",
          value: "数据过期（超过 14 天 TTL）",
          tone: "warning" as const,
        },
        {
          label: "样本量",
          value: "读取中",
          tone: "neutral" as const,
        },
        {
          label: "采样限制",
          value: "读取中",
          tone: "warning" as const,
        },
      ];

  const segments: ViralThreeActSegment[] = detail?.three_act_structure ?? [];
  const representativeVideos: ViralRepresentativeVideo[] =
    detail?.representative_videos ?? [];
  const linkedComments: ViralLinkedComment[] = detail?.linked_comments ?? [];
  const euAdaptations: ViralEuCountryAdaptation[] =
    detail?.eu_six_country_adaptation ?? [];

  return (
    <>
      <PageHeader
        title="爆款拆解"
        subtitle="拆解 TikTok 母婴爆款 10 个机制族、可复刻性分档、红海与空白饱和度对照及真实评论需求；所有结论锚定 abi_migtest 2026-10 非随机历史快照边界，不代表全网实时榜单。"
        meta={
          <>
            <StatusBadge variant="warning">
              本地快照 abi_migtest 2026-10 · 数据过期
            </StatusBadge>
            <StatusBadge variant="warning">
              {summary
                ? `非随机采样 · 万圣节偏态 ${halloweenPctText}`
                : "非随机采样 · 万圣节偏态隔离"}
            </StatusBadge>
            <StatusBadge variant="neutral">
              source_status={sourcesStatusText}
            </StatusBadge>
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
              {isRefreshing ? "读取中" : "刷新爆款拆解"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => router.push("/voc")}
            >
              前往评论洞察
            </Button>
          </>
        }
      />

      <section
        role="note"
        aria-label="非随机历史快照边界提示"
        className="flex items-start gap-3 rounded-[8px] border border-[var(--warning-border)] bg-[var(--warning-bg)] p-4 text-[var(--warning-fg)]"
      >
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-current/20 bg-[var(--canvas)]">
          <Icon icon={TriangleAlert} size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] leading-[22px] font-semibold">
            非随机历史快照边界：万圣节节点偏态隔离与在线重生成未接入
          </h2>
          <p className="mt-1 text-[13px] leading-[20px]">
            {summary
              ? `本地 abi_migtest 2026-10 快照包含 ${formatCount(sample?.n_videos)} 条去重视频与 ${formatCount(sample?.comments_total)} 条评论联动样本；万圣节节点 ${formatCount(season?.halloween_videos)} 条占 ${halloweenPctText}，已隔离保留 ${formatCount(season?.non_halloween_videos)} 条非万圣节常态样本。source_status="${sourcesStatusText}"，generation_available=${String(generationAvailable)}，在线重生成能力尚未接入。`
              : '非随机历史快照仅读取本地归档样本，不代表全网实时榜单；source_status="snapshot_only"，generation_available=false，在线重生成能力尚未接入。'}
          </p>
          <p className="mt-1 text-[12px] leading-[18px] opacity-90">
            peak_play 为抓取峰值而非生命周期总播放；非随机历史快照不可用于因果推断或外推为全品类定论。
          </p>
        </div>
      </section>

      <BoundaryStrip
        items={boundaryItems}
        note="source_status=snapshot_only；generation_available=false；peak_play 为抓取峰值而非生命周期总播放，不可做因果推断。"
      />

      <section aria-label="爆款拆解核心指标" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            核心指标摘要（7 要素 · 4 列）
          </h2>
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            所有数值仅描述当前 288 条非随机历史快照样本，已超 14 天验证时效窗。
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
          title="正在读取爆款机制族快照"
          description="正在读取 10 个机制族、可复刻性分档、饱和度对照与评论联动样本，请稍候。"
        />
      ) : null}

      {summaryQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(summaryQuery.error)}
          title="爆款拆解摘要读取失败"
          description="爆款快照摘要读取失败，这不代表没有数据；请检查后端服务或稍后重试。"
          details={getErrorMessage(summaryQuery.error)}
          onRetry={() => void summaryQuery.refetch()}
        />
      ) : null}

      {summary && summaryUnconfigured ? (
        <D10StateBoundary
          state="unconfigured"
          title="爆款快照产物尚未接入"
          description="未找到 insight_pipeline/tiktok_viral 冻结产物或归档 manifest；本页不展示伪造样本量或机制族数值，这不代表工作区没有数据。"
          reason="evidence_boundary.source_state=not_built"
          actionLabel="查看数据源与能力边界"
          onAction={() => router.push("/sources")}
        />
      ) : null}

      {summary &&
      !summaryUnconfigured &&
      mechanisms.length === 0 ? (
        <D10StateBoundary
          state="empty"
          title="当前工作区暂无爆款机制族"
          description="爆款快照目录已读取但未解析到机制族条目，可稍后刷新重试。"
          actionLabel="重试读取"
          onAction={() => void summaryQuery.refetch()}
        />
      ) : null}

      {summary && !summaryUnconfigured && mechanisms.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,44fr)_minmax(0,56fr)]">
          <section
            aria-label="爆款机制族矩阵"
            className="flex min-w-0 flex-col gap-3"
          >
            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <CheckboxChip
                    label="高可复刻低饱和"
                    checked={onlyHighLowSat}
                    onChange={setOnlyHighLowSat}
                  />
                  <CheckboxChip
                    label="季节偏态隔离"
                    checked={onlySeasonalSkewed}
                    onChange={setOnlySeasonalSkewed}
                  />
                </div>
                <span className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                  显示 {filteredMechanisms.length} / 共 {mechanisms.length} 族
                </span>
              </div>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <InputField
                  containerClassName="min-w-[220px] flex-1"
                  label="机制族关键词过滤"
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder="输入机制族 ID、名称、定义或高频标签"
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={resetFilters}
                  disabled={!hasFilter}
                >
                  清空筛选
                </Button>
              </div>
            </div>

            {filteredMechanisms.length === 0 ? (
              <D10StateBoundary
                state="empty"
                title="当前筛选下暂无匹配机制族"
                description="可取消勾选过滤条件或清空关键词后重新浏览 10 个机制族。"
                actionLabel="清空筛选"
                onAction={resetFilters}
              />
            ) : (
              <ul className="flex flex-col gap-2">
                {filteredMechanisms.map((item) => {
                  const id = getViralClusterId(item);
                  const selected = id === activeClusterId;
                  const statusLabel = clusterStatusLabel(item);
                  const highShareText = formatPercent(
                    item.replicability?.high_share,
                  );
                  const summaryText = clusterSummaryText(item);
                  return (
                    <li key={id || item.name}>
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          setSelectedClusterId(id);
                          setReportOpen(false);
                        }}
                        className={cn(
                          "flex w-full flex-col gap-2 rounded-[8px] border p-3 text-left transition-colors duration-[120ms]",
                          selected
                            ? "border-[var(--brand-primary)] bg-[var(--sidebar-active-bg)]"
                            : "border-[var(--border-hairline)] bg-[var(--canvas)] hover:bg-[var(--surface-secondary)]",
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="font-mono text-[12px] leading-[18px] font-semibold text-[var(--brand-primary)]">
                              {id || "未测"}
                            </span>
                            <span className="text-[14px] leading-[22px] font-semibold text-[var(--text-primary)]">
                              {item.name || "未测"}
                            </span>
                          </div>
                          <StatusBadge variant={saturationVariant(statusLabel)}>
                            {statusLabel}
                          </StatusBadge>
                        </div>
                        <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                          {item.definition || "未测"}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                          <span className="tabular-nums">
                            样本 {formatCount(item.n_videos)} 条
                          </span>
                          <span className="tabular-nums">
                            中位播放 {formatMillionPlay(item.median_play)}
                          </span>
                          <span className="tabular-nums">
                            高可复刻占比 {highShareText}
                          </span>
                          {clusterIsSeasonalSkewed(item) ? (
                            <StatusBadge variant="warning">
                              季节偏态隔离
                            </StatusBadge>
                          ) : null}
                        </div>
                        {summaryText ? (
                          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                            {summaryText}
                          </p>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section
            aria-label="单机制族深度拆解"
            className="flex min-w-0 flex-col gap-3"
          >
            {cluster ? (
              <div className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge variant="info">{clusterId}</StatusBadge>
                      <h2 className="text-[18px] leading-[26px] font-semibold text-[var(--text-primary)]">
                        {cluster.name || "未测"}
                      </h2>
                      <StatusBadge
                        variant={saturationVariant(clusterStatusLabel(cluster))}
                      >
                        {clusterStatusLabel(cluster)}
                      </StatusBadge>
                      {clusterIsSeasonalSkewed(cluster) ? (
                        <StatusBadge variant="warning">
                          季节偏态隔离
                        </StatusBadge>
                      ) : null}
                    </div>
                    <p className="mt-2 text-[13px] leading-[20px] text-[var(--text-secondary)]">
                      {cluster.definition || "未测"}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() =>
                        router.push(
                          `/briefs?viral_cluster=${encodeURIComponent(clusterId)}`,
                        )
                      }
                    >
                      <Icon icon={ClipboardList} size={14} />
                      提取机制至选题简报
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setReportOpen(true)}
                    >
                      <Icon icon={FileText} size={14} />
                      归档报告摘要
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-2.5">
                    <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      快照视频数
                    </p>
                    <p className="tabular-nums text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      {formatCount(cluster.n_videos)} 条
                    </p>
                  </div>
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-2.5">
                    <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      峰值播放中位
                    </p>
                    <p className="tabular-nums text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      {formatMillionPlay(cluster.median_play)}
                    </p>
                  </div>
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-2.5">
                    <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      高可复刻占比
                    </p>
                    <p className="tabular-nums text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      {formatPercent(cluster.replicability?.high_share)}
                    </p>
                    <p className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                      高 {formatCount(cluster.replicability?.high)} 条
                    </p>
                  </div>
                  <div className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-2.5">
                    <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      万圣节占比
                    </p>
                    <p className="tabular-nums text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      {formatPercent(clusterSeasonality(cluster).halloween_share)}
                    </p>
                    <p className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                      非万圣节 {formatPercent(clusterSeasonality(cluster).non_halloween_share)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <p className="text-[12px] leading-[18px] font-medium text-[var(--text-muted)]">
                    高频机制标签
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {cluster.top_tags && cluster.top_tags.length > 0 ? (
                      cluster.top_tags.slice(0, 10).map((tag) => (
                        <StatusBadge key={tag.tag} variant="neutral">
                          {tag.tag} · {tag.count}
                        </StatusBadge>
                      ))
                    ) : (
                      <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                        未测
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <p className="text-[12px] leading-[18px] font-medium text-[var(--text-muted)]">
                    关联母题
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {cluster.related_motifs &&
                    cluster.related_motifs.length > 0 ? (
                      cluster.related_motifs.map((motif, index) => {
                        const motifName =
                          typeof motif === "string"
                            ? motif
                            : motif.name ??
                              motif.motif_name ??
                              motif.motif ??
                              motif.key ??
                              "未测";
                        const motifCount =
                          typeof motif === "string"
                            ? null
                            : motif.n_videos;
                        return (
                          <StatusBadge
                            key={`${motifName}-${index}`}
                            variant="info"
                          >
                            {motifName}
                            {typeof motifCount === "number"
                              ? ` · ${formatCount(motifCount)} 条`
                              : ""}
                          </StatusBadge>
                        );
                      })
                    ) : (
                      <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                        未关联
                      </span>
                    )}
                  </div>
                </div>

                {clusterSummaryText(cluster) ? (
                  <p className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-2.5 text-[12px] leading-[18px] text-[var(--text-secondary)]">
                    {clusterSummaryText(cluster)}
                  </p>
                ) : null}
              </div>
            ) : null}

            {detailQuery.isLoading ? (
              <D10StateBoundary
                state="loading"
                title="正在读取机制族深度拆解"
                description="正在加载三段式秒级结构、代表视频、真实评论与归档报告 manifest，请稍候。"
              />
            ) : null}

            {detailQuery.isError ? (
              <D10StateBoundary
                state={mapApiErrorToD10State(detailQuery.error)}
                title="机制族深度拆解读取失败"
                description="机制族深度拆解读取失败，这不代表没有数据；请重试或切换其他机制族。"
                details={getErrorMessage(detailQuery.error)}
                onRetry={() => void detailQuery.refetch()}
              />
            ) : null}

            {detail && detail.cluster === null ? (
              <D10StateBoundary
                state="unconfigured"
                title="当前机制族深度拆解未接入"
                description="未找到对应机制族的冻结拆解产物，不展示伪造结构或评论原声。"
                reason={`cluster_id=${clusterId}`}
              />
            ) : null}

            {detail && detail.cluster !== null ? (
              <>
                <section className="flex flex-col gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4">
                  <div className="flex items-center gap-2">
                    <Icon
                      icon={Flame}
                      size={16}
                      className="text-[var(--text-secondary)]"
                    />
                    <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      三段式秒级结构（00-03s / 03-18s / 18-30s）
                    </h2>
                  </div>
                  {segments.length === 0 ? (
                    <p className="text-[13px] leading-[20px] text-[var(--text-muted)]">
                      三段式秒级结构未接入（未测）。
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[780px] border-collapse text-left text-[13px] leading-[18px]">
                        <thead className="bg-[var(--surface-secondary)] text-[12px] leading-[18px] text-[var(--text-muted)]">
                          <tr>
                            <th scope="col" className="px-3 py-2 font-medium">
                              时间段
                            </th>
                            <th scope="col" className="px-3 py-2 font-medium">
                              阶段
                            </th>
                            <th scope="col" className="px-3 py-2 font-medium">
                              目标
                            </th>
                            <th scope="col" className="px-3 py-2 font-medium">
                              画面方向
                            </th>
                            <th scope="col" className="px-3 py-2 font-medium">
                              口播/字幕提示
                            </th>
                            <th scope="col" className="px-3 py-2 font-medium">
                              证据锚点
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {segments.map((segment, index) => (
                            <tr
                              key={`${segmentTimeLabel(segment, index)}-${index}`}
                              className="border-t border-[var(--border-hairline)] align-top"
                            >
                              <td className="whitespace-nowrap px-3 py-2.5 font-mono font-medium text-[var(--text-primary)]">
                                {segmentTimeLabel(segment, index)}
                              </td>
                              <td className="px-3 py-2.5 font-medium text-[var(--text-primary)]">
                                {segment.stage || "未测"}
                              </td>
                              <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                                {segment.goal || "未测"}
                              </td>
                              <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                                {segment.visual_direction || "未测"}
                              </td>
                              <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                                {segment.script_cue || "未测"}
                              </td>
                              <td className="px-3 py-2.5 text-[var(--text-muted)]">
                                {segment.evidence_anchor || "未测"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                {euAdaptations.length > 0 ? (
                  <details className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4">
                    <summary className="cursor-pointer text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      欧洲 6 国拍摄改编与当地披露标签（{euAdaptations.length} 国）
                    </summary>
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full min-w-[760px] border-collapse text-left text-[13px] leading-[18px]">
                        <thead className="bg-[var(--surface-secondary)] text-[12px] leading-[18px] text-[var(--text-muted)]">
                          <tr>
                            <th scope="col" className="px-3 py-2 font-medium">
                              国家
                            </th>
                            <th scope="col" className="px-3 py-2 font-medium">
                              语种
                            </th>
                            <th scope="col" className="px-3 py-2 font-medium">
                              适用品类
                            </th>
                            <th scope="col" className="px-3 py-2 font-medium">
                              拍摄改编建议
                            </th>
                            <th scope="col" className="px-3 py-2 font-medium">
                              当地披露标签
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {euAdaptations.map((item) => {
                            const disclosureLabel =
                              item.disclosure_label ??
                              resolveCountryDisclosure(item.country_code).label;
                            return (
                              <tr
                                key={item.country_code}
                                className="border-t border-[var(--border-hairline)] align-top"
                              >
                                <td className="whitespace-nowrap px-3 py-2.5 font-medium text-[var(--text-primary)]">
                                  {item.country_label ??
                                    resolveCountryDisclosure(item.country_code)
                                      .countryCode}
                                </td>
                                <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                                  {item.locale ?? "未测"}
                                </td>
                                <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                                  {item.category_fit &&
                                  item.category_fit.length > 0
                                    ? item.category_fit.join(" / ")
                                    : "未测"}
                                </td>
                                <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                                  {item.shooting_advice ?? "未测"}
                                </td>
                                <td className="px-3 py-2.5">
                                  <StatusBadge variant="warning">
                                    {disclosureLabel}
                                  </StatusBadge>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </details>
                ) : null}

                <section className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4">
                  <div className="flex items-center gap-2">
                    <Icon
                      icon={Database}
                      size={16}
                      className="text-[var(--text-secondary)]"
                    />
                    <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      代表爆款视频（{representativeVideos.length} 条）
                    </h2>
                  </div>
                  {representativeVideos.length === 0 ? (
                    <p className="text-[13px] leading-[20px] text-[var(--text-muted)]">
                      代表爆款视频尚未接入（未测）。
                    </p>
                  ) : (
                    <div className="flex flex-col gap-4">
                      {representativeVideos.map((video) => (
                        <article
                          key={video.video_id}
                          className="flex flex-col gap-2"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="font-mono text-[12px] leading-[18px] text-[var(--text-muted)]"
                              title={video.video_id}
                            >
                              video {video.video_id}
                            </span>
                            <StatusBadge variant={tierVariant(video.tier)}>
                              可复刻分档：{video.tier ?? "未测"}
                            </StatusBadge>
                            {video.hashtag ? (
                              <StatusBadge variant="neutral">
                                {video.hashtag}
                              </StatusBadge>
                            ) : null}
                            <StatusBadge variant="numeric">
                              峰值播放 {formatMillionPlay(video.peak_play)}
                            </StatusBadge>
                            {video.seasonal_halloween ? (
                              <StatusBadge variant="warning">
                                万圣节偏态样本
                              </StatusBadge>
                            ) : (
                              <StatusBadge variant="neutral">
                                非万圣节常态
                              </StatusBadge>
                            )}
                            {video.ip_risk ? (
                              <StatusBadge variant="danger">
                                IP 风险
                                {video.ip_terms && video.ip_terms.length > 0
                                  ? `：${video.ip_terms.join(" / ")}`
                                  : ""}
                              </StatusBadge>
                            ) : null}
                          </div>
                          <EvidenceCard
                            quote={
                              video.hook_quote ||
                              video.caption_excerpt ||
                              "未测"
                            }
                            platform="TikTok"
                            locale="Global"
                            sampleSize={snapshotN}
                            sampleNote={`快照样本 ${snapshotNText} 条 · 规则 ${video.rule ?? "未测"}`}
                            provenance="本地快照 2026-10 · snapshot_only"
                            mechanism={video.reason || "未测"}
                            hook={video.hook_3s_suggestion || "未测"}
                          />
                          {video.theme_tags?.length ||
                          video.motifs?.length ? (
                            <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                              主题与母题：
                              {[
                                ...(video.theme_tags ?? []),
                                ...(video.motifs ?? []),
                              ].join(" / ") || "未测"}
                            </p>
                          ) : null}
                        </article>
                      ))}
                    </div>
                  )}
                </section>

                <section className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4">
                  <div className="flex items-center gap-2">
                    <Icon
                      icon={Database}
                      size={16}
                      className="text-[var(--text-secondary)]"
                    />
                    <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      评论区母婴需求原声（{linkedComments.length} 条真实评论）
                    </h2>
                  </div>
                  {linkedComments.length === 0 ? (
                    <p className="text-[13px] leading-[20px] text-[var(--text-muted)]">
                      评论区原声尚未接入（未测）。
                    </p>
                  ) : (
                    <div className="flex flex-col gap-4">
                      {linkedComments.map((comment, index) => (
                        <article
                          key={
                            comment.comment_id ??
                            `${index}-${comment.text.slice(0, 12)}`
                          }
                          className="flex flex-col gap-2"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[12px] leading-[18px] text-[var(--text-muted)]">
                              comment {comment.comment_id ?? "未测"}
                            </span>
                            <StatusBadge variant="numeric">
                              点赞 {formatCount(comment.likes ?? comment.digg)}
                            </StatusBadge>
                            {comment.hashtag ? (
                              <StatusBadge variant="neutral">
                                {comment.hashtag}
                              </StatusBadge>
                            ) : null}
                            {comment.source_kind ? (
                              <StatusBadge variant="info">
                                {comment.source_kind}
                              </StatusBadge>
                            ) : null}
                          </div>
                          <EvidenceCard
                            quote={comment.text || "未测"}
                            platform="TikTok"
                            locale="Global"
                            sampleSize={comment.likes ?? comment.digg ?? "未测"}
                            sampleNote={
                              comment.video_caption
                                ? `视频字幕：${comment.video_caption.slice(0, 56)}`
                                : "评论真实原声"
                            }
                            provenance="本地快照 2026-10 · 真实评论原声"
                            mechanism={
                              comment.resonance_criterion ||
                              "评论区真实需求原声（未加工共振）"
                            }
                            hook="带入选题简报后生成 3 秒口播钩子，须经人工拍板"
                          />
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              </>
            ) : null}
          </section>
        </div>
      ) : null}

      <OverlayPanel
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        title="爆款归档报告摘要"
        description="只读展示本地 abi_migtest 2026-10 快照 manifest；在线重生成能力尚未接入"
        side
        widthClassName="max-w-[660px]"
      >
        <div className="flex flex-col gap-4">
          <D10StateBoundary
            state="unconfigured"
            title="在线重生成能力尚未接入"
            description='source_status=snapshot_only，generation_available=false；当前仅支持只读查看已归档本地报告与 manifest，不提供在线重新生成入口。'
          />

          {archiveReport ? (
            <>
              <section className="flex flex-col gap-1">
                <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  报告标题与摘要
                </h3>
                <p className="text-[14px] leading-[22px] font-medium text-[var(--text-primary)]">
                  {archiveReport.title ?? "未测"}
                </p>
                <p className="text-[13px] leading-[20px] text-[var(--text-secondary)]">
                  {archiveReport.summary ?? "未测"}
                </p>
                <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                  版本：{archiveReport.version ?? "未测"} · 生成时间：
                  {archiveReport.generated_at ?? "未测"} · report_id：
                  {archiveReport.report_id ?? "未关联"}
                </p>
              </section>

              <section className="flex flex-col gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3">
                <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  source_note
                </h3>
                <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                  {archiveReport.source_note ?? "未测"}
                </p>
                <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                  source_status：{archiveReport.source_status ?? "未测"} ·
                  analysis_type：{archiveReport.analysis_type ?? "未测"}
                </p>
              </section>

              <section className="flex flex-col gap-2">
                <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  data_scope 与来源表行数
                </h3>
                <dl className="grid grid-cols-1 gap-1 text-[12px] leading-[18px] sm:grid-cols-2">
                  <div>
                    <dt className="text-[var(--text-muted)]">窗口</dt>
                    <dd className="text-[var(--text-secondary)]">
                      {archiveReport.data_scope?.window_label ?? "未测"} /{" "}
                      {archiveReport.data_scope?.window_end ?? "未测"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--text-muted)]">样本量</dt>
                    <dd className="tabular-nums text-[var(--text-secondary)]">
                      {formatCount(archiveReport.data_scope?.sample_size)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--text-muted)]">采样方式</dt>
                    <dd className="text-[var(--text-secondary)]">
                      {archiveReport.data_scope?.sampling ?? "未测"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--text-muted)]">环境 / 数据库</dt>
                    <dd className="text-[var(--text-secondary)]">
                      {archiveReport.data_scope?.source?.environment ?? "未测"} /{" "}
                      {archiveReport.data_scope?.source?.database ?? "未测"}
                    </dd>
                  </div>
                </dl>

                {archiveReport.data_scope?.source?.tables &&
                archiveReport.data_scope.source.tables.length > 0 ? (
                  <div className="overflow-x-auto rounded-[6px] border border-[var(--border-hairline)]">
                    <table className="w-full min-w-[420px] border-collapse text-left text-[12px] leading-[18px]">
                      <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
                        <tr>
                          <th scope="col" className="px-3 py-2 font-medium">
                            schema
                          </th>
                          <th scope="col" className="px-3 py-2 font-medium">
                            table
                          </th>
                          <th
                            scope="col"
                            className="px-3 py-2 text-right font-medium"
                          >
                            rows
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {archiveReport.data_scope.source.tables.map((table) => (
                          <tr
                            key={`${table.schema ?? ""}-${table.name}`}
                            className="border-t border-[var(--border-hairline)]"
                          >
                            <td className="px-3 py-2 text-[var(--text-muted)]">
                              {table.schema ?? "未测"}
                            </td>
                            <td className="px-3 py-2 font-mono text-[var(--text-primary)]">
                              {table.name}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-[var(--text-primary)]">
                              {formatCount(table.rows)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                    来源表清单未测。
                  </p>
                )}
              </section>

              <section className="flex flex-col gap-1">
                <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  内容校验（sha256 与字节数）
                </h3>
                <p className="break-all font-mono text-[12px] leading-[18px] text-[var(--text-muted)]">
                  source_sha256：
                  {archiveReport.content?.source_sha256 ?? "未测"}
                </p>
                <p className="break-all font-mono text-[12px] leading-[18px] text-[var(--text-muted)]">
                  content_sha256：
                  {archiveReport.content?.content_sha256 ?? "未测"}
                </p>
                <p className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                  source_bytes：
                  {formatCount(archiveReport.content?.source_bytes)} ·
                  content_bytes：
                  {formatCount(archiveReport.content?.content_bytes)}
                </p>
              </section>
            </>
          ) : (
            <p className="text-[13px] leading-[20px] text-[var(--text-muted)]">
              归档报告 manifest 未接入（未测）。
            </p>
          )}
        </div>
      </OverlayPanel>
    </>
  );
}
