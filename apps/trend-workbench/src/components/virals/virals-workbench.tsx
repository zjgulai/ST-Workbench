"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import {
  ClipboardList,
  FileText,
  Flame,
  RefreshCw,
} from "lucide-react";
import {
  fetchViralMechanismDetail,
  fetchViralsSummary,
  type ViralLinkedComment,
  type ViralMechanismCluster,
  type ViralRepresentativeVideo,
  type ViralSeasonality,
  type ViralThreeActSegment,
} from "@/lib/api/trend-workbench";
import { mapApiErrorToD10State } from "@/lib/api-client";
import {
  filterViralMechanisms,
  formatCount,
  formatMillionPlay,
  getViralClusterId,
} from "@/lib/trend-workbench";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/ui/page-header";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { StatusBadge, type StatusBadgeVariant } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { CheckboxChip } from "@/components/ui/form-controls";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { Icon } from "@/components/ui/icon";

const ACT_HEADINGS = [
  "0-3 秒怎么抓人",
  "3-15 秒怎么讲痛点",
  "15-30 秒怎么给方案",
] as const;

const ACT_TIME_RANGES = ["0-3 秒", "3-15 秒", "15-30 秒"] as const;

const FALLBACK_SEGMENTS: ViralThreeActSegment[] = ACT_HEADINGS.map(
  (stage, index) => ({
    stage,
    time_range: ACT_TIME_RANGES[index] ?? "",
    goal: "",
    visual_direction: "",
    script_cue: "",
    evidence_anchor: "",
  }),
);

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
  return "22.2%";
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
    (season.halloween_share ?? 0) - (season.non_halloween_share ?? 0) >= 0.15
  );
}

function resolveClusterSummary(cluster: ViralMechanismCluster): string {
  const summary =
    cluster.summary?.trim() ||
    cluster.saturation?.summary?.trim() ||
    cluster.definition?.trim() ||
    "";
  return summary;
}

function resolveDifficultyLabel(cluster: ViralMechanismCluster): string {
  const explicit = cluster.difficulty_label?.trim();
  if (explicit) return explicit;
  const text = `${cluster.name ?? ""} ${cluster.definition ?? ""}`;
  if (/教程|实操|实测|纪实|实验|拆解|测评|演示|ASMR|剧情|演绎|科普|辟谣|对比/.test(text)) {
    return "需要实拍演示";
  }
  return "上手容易";
}

function resolveRecommendationLabel(cluster: ViralMechanismCluster): string {
  const explicit = cluster.recommendation_label?.trim();
  if (explicit) return explicit;
  if (cluster.is_high_replicable_low_saturation) return "优先尝试";
  if (clusterIsSeasonalSkewed(cluster)) return "节日热点";
  const status = cluster.status_label ?? cluster.saturation?.status_label ?? "";
  if (status.includes("红海")) return "竞争较激烈";
  if (status.includes("待观察") || status.includes("小样本")) return "待观察";
  if (status.includes("常青")) return "常青稳健";
  return "值得参考";
}

function recommendationVariant(label: string): StatusBadgeVariant {
  if (label.includes("优先") || label.includes("推荐")) return "success";
  if (label.includes("节日") || label.includes("热点")) return "warning";
  if (label.includes("竞争") || label.includes("待观察")) return "neutral";
  return "info";
}

function formatHashtag(tag: string | undefined): string {
  const trimmed = (tag ?? "").trim();
  if (!trimmed) return "";
  return trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
}

function resolveActHeading(
  segment: ViralThreeActSegment,
  index: number,
): string {
  const stage = segment.stage?.trim() ?? "";
  if ((ACT_HEADINGS as readonly string[]).includes(stage)) {
    return stage;
  }
  return ACT_HEADINGS[index] ?? (stage || "待更新");
}

function resolveActTime(
  segment: ViralThreeActSegment,
  index: number,
): string {
  const range =
    segment.time_range?.trim() ||
    segment.timeframe?.trim() ||
    segment.window?.trim() ||
    "";
  if ((ACT_TIME_RANGES as readonly string[]).includes(range)) {
    return range;
  }
  return ACT_TIME_RANGES[index] ?? (range || "待更新");
}

export function ViralsWorkbench() {
  const router = useRouter();
  const [onlyHighLowSat, setOnlyHighLowSat] = useState(false);
  const [onlySeasonalSkewed, setOnlySeasonalSkewed] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [selectedClusterId, setSelectedClusterId] = useState<string | null>(
    null,
  );
  const [sampleNoteOpen, setSampleNoteOpen] = useState(false);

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
  const clusterId = getViralClusterId(cluster) || activeClusterId || "";

  const sample = summary?.sample_overview;
  const season = summary?.seasonality_warning;
  const nVideosText = formatCount(sample?.n_videos ?? 288);
  const halloweenVideosText = formatCount(season?.halloween_videos ?? 64);
  const nonHalloweenVideosText = formatCount(
    season?.non_halloween_videos ?? 224,
  );
  const halloweenPctText = resolveHalloweenPctText(
    season?.halloween_share_pct,
    season?.halloween_share,
  );

  const isRefreshing = summaryQuery.isFetching || detailQuery.isFetching;
  const hasFilter =
    onlyHighLowSat || onlySeasonalSkewed || keyword.trim().length > 0;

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

  const segments: ViralThreeActSegment[] = detail?.three_act_structure ?? [];
  const displaySegments =
    segments.length > 0 ? segments : FALLBACK_SEGMENTS;
  const representativeVideos: ViralRepresentativeVideo[] =
    detail?.representative_videos ?? [];
  const linkedComments: ViralLinkedComment[] = detail?.linked_comments ?? [];

  return (
    <>
      <PageHeader
        title="热门视频拍法参考"
        subtitle={`基于 ${nVideosText} 条高互动母婴视频归纳可复用的前 3 秒开场套路（已单独标记节日热点视频）`}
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
              刷新
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setSampleNoteOpen(true)}
            >
              <Icon icon={FileText} size={14} />
              样本说明
            </Button>
          </>
        }
      />

      {summaryQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在加载热门拍法"
          description="正在读取 10 种拍法类型与参考案例，请稍候。"
        />
      ) : null}

      {summaryQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(summaryQuery.error)}
          title="热门拍法读取失败"
          description="热门拍法数据读取失败，这不代表没有数据；请稍后重试。"
          onRetry={() => void summaryQuery.refetch()}
        />
      ) : null}

      {summary && summaryUnconfigured ? (
        <D10StateBoundary
          state="unconfigured"
          title="热门拍法数据暂未接入"
          description="当前工作区暂未接入热门拍法数据，这不代表没有数据；可稍后刷新重试。"
          actionLabel="查看数据源"
          onAction={() => router.push("/sources")}
        />
      ) : null}

      {summary &&
      !summaryUnconfigured &&
      mechanisms.length === 0 ? (
        <D10StateBoundary
          state="empty"
          title="当前工作区暂无热门拍法"
          description="暂未解析到拍法类型条目，可稍后刷新重试。"
          actionLabel="重试读取"
          onAction={() => void summaryQuery.refetch()}
        />
      ) : null}

      {summary && !summaryUnconfigured && mechanisms.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,42fr)_minmax(0,58fr)]">
          <section
            aria-label="拍法类型列表"
            className="flex min-w-0 flex-col gap-3"
          >
            <div className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <CheckboxChip
                    label="优先尝试"
                    checked={onlyHighLowSat}
                    onChange={setOnlyHighLowSat}
                  />
                  <CheckboxChip
                    label="节日热点"
                    checked={onlySeasonalSkewed}
                    onChange={setOnlySeasonalSkewed}
                  />
                </div>
                <span className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                  显示 {filteredMechanisms.length} / 共 {mechanisms.length} 种拍法
                </span>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <InputField
                  containerClassName="min-w-[200px] flex-1"
                  aria-label="搜索拍法关键词"
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder="搜索拍法关键词"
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
                title="当前筛选下暂无匹配拍法"
                description="可取消筛选条件或清空关键词后重新浏览。"
                actionLabel="清空筛选"
                onAction={resetFilters}
              />
            ) : (
              <ul className="flex flex-col gap-2">
                {filteredMechanisms.map((item) => {
                  const id = getViralClusterId(item);
                  const selected = id === activeClusterId;
                  const summaryText = resolveClusterSummary(item);
                  const difficultyLabel = resolveDifficultyLabel(item);
                  const recommendationLabel =
                    resolveRecommendationLabel(item);
                  return (
                    <li key={id || item.name}>
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setSelectedClusterId(id)}
                        className={cn(
                          "flex w-full flex-col gap-2 rounded-[8px] border p-3 text-left transition-colors duration-[120ms]",
                          selected
                            ? "border-[var(--brand-primary)] bg-[var(--sidebar-active-bg)]"
                            : "border-[var(--border-hairline)] bg-[var(--canvas)] hover:bg-[var(--surface-secondary)]",
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="min-w-0 flex-1 text-[14px] leading-[22px] font-semibold text-[var(--text-primary)]">
                            {item.name || "待更新"}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                              推荐度
                            </span>
                            <StatusBadge
                              variant={recommendationVariant(
                                recommendationLabel,
                              )}
                            >
                              {recommendationLabel}
                            </StatusBadge>
                          </span>
                        </div>
                        <p className="line-clamp-2 text-[12px] leading-[18px] text-[var(--text-secondary)]">
                          {summaryText || "暂无说明"}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                          <span className="tabular-nums">
                            参考视频 {formatCount(item.n_videos)} 条
                          </span>
                          <span>拍摄难度：{difficultyLabel}</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section
            aria-label="拍法拆解详情"
            className="flex min-w-0 flex-col gap-4 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4"
          >
            {cluster ? (
              <header className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[18px] leading-[26px] font-semibold text-[var(--text-primary)]">
                      {cluster.name || "待更新"}
                    </h2>
                    <StatusBadge
                      variant={recommendationVariant(
                        resolveRecommendationLabel(cluster),
                      )}
                    >
                      {resolveRecommendationLabel(cluster)}
                    </StatusBadge>
                  </div>
                  <p className="text-[13px] leading-[20px] text-[var(--text-secondary)]">
                    {resolveClusterSummary(cluster) || "暂无说明"}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                    <span className="tabular-nums">
                      参考视频 {formatCount(cluster.n_videos)} 条
                    </span>
                    <span>拍摄难度：{resolveDifficultyLabel(cluster)}</span>
                    <span>推荐度：{resolveRecommendationLabel(cluster)}</span>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      if (!clusterId) return;
                      router.push(
                        `/briefs?viral_cluster=${encodeURIComponent(clusterId)}`,
                      );
                    }}
                  >
                    <Icon icon={ClipboardList} size={14} />
                    带入选题单
                  </Button>
                </div>
              </header>
            ) : null}

            {detailQuery.isLoading ? (
              <D10StateBoundary
                state="loading"
                title="正在加载拍法拆解"
                description="正在读取三段式拍法、评论互动案例与参考视频样本，请稍候。"
              />
            ) : null}

            {detailQuery.isError ? (
              <D10StateBoundary
                state={mapApiErrorToD10State(detailQuery.error)}
                title="拍法拆解读取失败"
                description="拍法拆解读取失败，这不代表没有数据；请重试或切换其他拍法类型。"
                onRetry={() => void detailQuery.refetch()}
              />
            ) : null}

            {detail && detail.cluster === null ? (
              <D10StateBoundary
                state="unconfigured"
                title="当前拍法拆解暂未接入"
                description="暂未找到该拍法的详细步骤与案例，可切换其他拍法类型查看。"
              />
            ) : null}

            {detail && detail.cluster !== null ? (
              <>
                <section
                  aria-label="拍法三步拆解"
                  className="flex flex-col gap-3 border-t border-[var(--border-hairline)] pt-4"
                >
                  <div className="flex items-center gap-2">
                    <Icon
                      icon={Flame}
                      size={16}
                      className="text-[var(--brand-primary)]"
                    />
                    <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      拍法三步拆解
                    </h2>
                  </div>
                  <ol className="flex flex-col gap-4 border-l border-[var(--border-hairline)] pl-4">
                    {displaySegments.map((segment, index) => {
                      const timeLabel = resolveActTime(segment, index);
                      const heading = resolveActHeading(segment, index);
                      return (
                        <li
                          key={`${timeLabel}-${index}`}
                          className="relative flex flex-col gap-2"
                        >
                          <span
                            aria-hidden="true"
                            className="absolute -left-[21px] top-[4px] h-2.5 w-2.5 rounded-full border-2 border-[var(--canvas)] bg-[var(--brand-primary)]"
                          />
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                            <span className="tabular-nums text-[12px] leading-[18px] font-semibold text-[var(--brand-primary)]">
                              {timeLabel}
                            </span>
                            <h3 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                              {heading}
                            </h3>
                          </div>
                          <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-[13px] leading-[20px] sm:grid-cols-[92px_minmax(0,1fr)]">
                            <dt className="text-[var(--text-muted)]">
                              这步要做什么
                            </dt>
                            <dd className="text-[var(--text-primary)]">
                              {segment.goal?.trim() || "待更新"}
                            </dd>
                            <dt className="text-[var(--text-muted)]">
                              画面怎么拍
                            </dt>
                            <dd className="text-[var(--text-secondary)]">
                              {segment.visual_direction?.trim() || "待更新"}
                            </dd>
                            <dt className="text-[var(--text-muted)]">
                              口播/字幕参考
                            </dt>
                            <dd className="text-[var(--text-secondary)]">
                              {segment.script_cue?.trim() || "待更新"}
                            </dd>
                            <dt className="text-[var(--text-muted)]">
                              为什么有效
                            </dt>
                            <dd className="text-[var(--text-muted)]">
                              {segment.evidence_anchor?.trim() || "待更新"}
                            </dd>
                          </dl>
                        </li>
                      );
                    })}
                  </ol>
                </section>

                <section
                  aria-label="评论互动案例"
                  className="flex flex-col gap-3 border-t border-[var(--border-hairline)] pt-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      评论互动案例
                    </h2>
                    {linkedComments.length > 0 ? (
                      <span className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                        共 {linkedComments.length} 条
                      </span>
                    ) : null}
                  </div>
                  {linkedComments.length === 0 ? (
                    <p className="text-[13px] leading-[20px] text-[var(--text-muted)]">
                      暂无评论互动案例
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-3">
                      {linkedComments.map((comment, index) => {
                        const hashtag = formatHashtag(comment.hashtag);
                        return (
                          <li
                            key={
                              comment.comment_id ??
                              `${index}-${comment.text.slice(0, 12)}`
                            }
                            className="flex flex-col gap-1.5 border-l-2 border-[var(--quote-bar)] pl-3"
                          >
                            <p className="text-[13px] leading-[20px] text-[var(--text-primary)]">
                              {comment.text?.trim() || "暂无评论内容"}
                            </p>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                              <span className="tabular-nums">
                                点赞{" "}
                                {formatCount(comment.likes ?? comment.digg)}
                              </span>
                              {hashtag ? <span>{hashtag}</span> : null}
                              {comment.video_caption ? (
                                <span className="line-clamp-1">
                                  视频文案：{comment.video_caption}
                                </span>
                              ) : null}
                            </div>
                            {comment.resonance_criterion ? (
                              <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                                {comment.resonance_criterion}
                              </p>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                <section
                  aria-label="参考视频样本"
                  className="flex flex-col gap-3 border-t border-[var(--border-hairline)] pt-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                      参考视频样本
                    </h2>
                    {representativeVideos.length > 0 ? (
                      <span className="tabular-nums text-[12px] leading-[18px] text-[var(--text-muted)]">
                        共 {representativeVideos.length} 条
                      </span>
                    ) : null}
                  </div>
                  {representativeVideos.length === 0 ? (
                    <p className="text-[13px] leading-[20px] text-[var(--text-muted)]">
                      暂无参考视频样本
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-4">
                      {representativeVideos.map((video, index) => {
                        const caption =
                          video.caption_excerpt?.trim() ||
                          video.hook_quote?.trim() ||
                          "暂无视频文案";
                        const hashtag = formatHashtag(video.hashtag);
                        return (
                          <li
                            key={
                              video.video_id ||
                              `${index}-${video.hashtag ?? "video"}`
                            }
                            className="flex flex-col gap-1.5 border-b border-[var(--border-hairline)] pb-3 last:border-b-0 last:pb-0"
                          >
                            <p className="text-[13px] leading-[20px] text-[var(--text-primary)]">
                              {caption}
                            </p>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] leading-[18px] text-[var(--text-muted)]">
                              <StatusBadge
                                variant={
                                  video.seasonal_halloween
                                    ? "warning"
                                    : "info"
                                }
                              >
                                {video.seasonal_halloween
                                  ? "节日热点视频"
                                  : "常青视频"}
                              </StatusBadge>
                              <span className="tabular-nums">
                                峰值播放 {formatMillionPlay(video.peak_play)}
                              </span>
                              {hashtag ? <span>{hashtag}</span> : null}
                              {video.ip_risk ? (
                                <span className="font-medium text-[var(--danger-fg)]">
                                  含版权角色风险
                                </span>
                              ) : null}
                            </div>
                            <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                              <span className="text-[var(--text-muted)]">
                                前 3 秒开场参考：
                              </span>
                              {video.hook_3s_suggestion?.trim() || "暂无"}
                            </p>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </>
            ) : null}
          </section>
        </div>
      ) : null}

      <OverlayPanel
        open={sampleNoteOpen}
        onClose={() => setSampleNoteOpen(false)}
        title="样本说明"
        description="关于本页参考视频样本与节日热点的说明"
        side
        widthClassName="max-w-[460px]"
      >
        <div className="flex flex-col gap-3">
          <p className="text-[13px] leading-[22px] text-[var(--text-primary)]">
            本页基于{" "}
            <span className="tabular-nums font-medium">{nVideosText}</span>{" "}
            条高互动母婴视频归纳可复用的前 3 秒开场套路。样本中包含{" "}
            <span className="tabular-nums font-medium">
              {halloweenVideosText}
            </span>{" "}
            条节日热点（万圣节）视频，占{" "}
            <span className="tabular-nums font-medium">
              {halloweenPctText}
            </span>
            ，已单独标记，不混入常青规律统计；其余{" "}
            <span className="tabular-nums font-medium">
              {nonHalloweenVideosText}
            </span>{" "}
            条常青视频用于提炼稳定的拍法规律。
          </p>
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            参考视频按观察期峰值播放量筛选，仅用于创作灵感与开场节奏参考；发布前请结合具体产品与当地广告规范复核。
          </p>
        </div>
      </OverlayPanel>
    </>
  );
}
