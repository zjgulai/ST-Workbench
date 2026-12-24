"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  Info,
  RefreshCw,
} from "lucide-react";
import {
  fetchVocRecords,
  fetchVocSummary,
  type VocRecord,
  type VocSummary,
} from "@/lib/api/trend-workbench";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import { formatCount } from "@/lib/trend-workbench";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/ui/page-header";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { InputField } from "@/components/ui/input-field";
import { SelectField } from "@/components/ui/form-controls";
import { Icon } from "@/components/ui/icon";

const PAGE_LIMIT = 20;
const QUOTE_EXPAND_THRESHOLD = 120;

const DEFAULT_SAMPLE_TOTAL = 423;
const DEFAULT_SAMPLE_REDDIT = 248;
const DEFAULT_SAMPLE_TIKTOK_SHOP = 175;

const PLATFORM_OPTIONS = [
  { value: "all", label: "全部平台" },
  { value: "reddit", label: "Reddit" },
  { value: "tiktok_shop", label: "TikTok Shop 已购评价" },
] as const;

type CopyState = "idle" | "copied" | "failed";

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function firstNonEmptyText(
  ...values: ReadonlyArray<string | null | undefined>
): string {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

function resolvePlatformLabel(record: VocRecord): string {
  const key = `${record.platform ?? ""} ${record.source ?? ""}`.toLowerCase();
  if (key.includes("tiktok")) return "TikTok Shop 已购评价";
  if (key.includes("reddit")) return "Reddit";
  return "未测";
}

type VocRecordCardProps = Readonly<{
  record: VocRecord;
  onUseForBrief: () => void;
}>;

function VocRecordCard({ record, onUseForBrief }: VocRecordCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [copyState, setCopyState] = useState<CopyState>("idle");

  const painText = firstNonEmptyText(record.pain_mechanism_criterion);
  const hookText = firstNonEmptyText(record.reusable_hook_3s);
  const quoteText = firstNonEmptyText(record.quote, record.text, record.title);
  const platformLabel = resolvePlatformLabel(record);
  const canToggleQuote =
    quoteText.length > QUOTE_EXPAND_THRESHOLD ||
    quoteText.split(/\r?\n/).length > 3;

  async function handleCopyHook(): Promise<void> {
    if (hookText.length === 0) return;
    if (typeof navigator === "undefined" || !navigator.clipboard) {
      setCopyState("failed");
      return;
    }
    try {
      await navigator.clipboard.writeText(hookText);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <article className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4 sm:p-5">
      <div className="flex flex-col gap-2.5">
        <div>
          <p className="text-[12px] leading-[18px] font-medium text-[var(--text-muted)]">
            痛点提炼
          </p>
          <p className="mt-1 break-words text-[15px] leading-[24px] font-semibold text-[var(--text-primary)]">
            {painText.length > 0 ? painText : "暂无痛点提炼"}
          </p>
        </div>
        <div className="border-l-2 border-[var(--brand-primary)] pl-3">
          <p className="text-[12px] leading-[18px] font-medium text-[var(--brand-primary)]">
            前 3 秒开场白
          </p>
          <p className="mt-1 break-words text-[15px] leading-[24px] font-semibold text-[var(--text-primary)]">
            {hookText.length > 0 ? hookText : "暂无开场白"}
          </p>
        </div>
      </div>

      <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
        <div className="flex items-start justify-between gap-3">
          <blockquote
            className={cn(
              "min-w-0 flex-1 whitespace-pre-line break-words text-[14px] leading-[22px] text-[var(--text-secondary)]",
              !expanded && "line-clamp-3",
            )}
          >
            {quoteText.length > 0 ? quoteText : "暂无评论原文"}
          </blockquote>
          <StatusBadge variant="neutral" className="shrink-0">
            {platformLabel}
          </StatusBadge>
        </div>
        {canToggleQuote ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((previous) => !previous)}
            className="mt-2 inline-flex items-center rounded-[4px] text-[12px] leading-[18px] font-medium text-[var(--brand-primary)] hover:underline"
          >
            {expanded ? "收起" : "展开全文"}
          </button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void handleCopyHook()}
          disabled={hookText.length === 0}
        >
          <Icon icon={copyState === "copied" ? Check : Copy} size={14} />
          复制开场白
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
            ? "已复制"
            : copyState === "failed"
              ? "复制失败，请手动选择"
              : ""}
        </span>
        <Button
          type="button"
          variant="primary"
          size="sm"
          className="sm:ml-auto"
          onClick={onUseForBrief}
        >
          <Icon icon={ClipboardList} size={14} />
          用此痛点建选题单
        </Button>
      </div>
    </article>
  );
}

export function VocWorkbench() {
  const router = useRouter();
  const [platform, setPlatform] = useState<string>("all");
  const [qInput, setQInput] = useState<string>("");
  const [q, setQ] = useState<string>("");
  const [offset, setOffset] = useState<number>(0);
  const [sampleOpen, setSampleOpen] = useState<boolean>(false);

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

  const summary: VocSummary | undefined = summaryQuery.data;
  const summaryUnconfigured =
    summary?.d10_state === "unconfigured" ||
    summary?.evidence_boundary?.source_state === "not_built";

  const recordsParams = useMemo(
    () => ({
      platform: platform === "all" ? undefined : platform,
      q: q.length > 0 ? q : undefined,
      limit: PAGE_LIMIT,
      offset,
    }),
    [platform, q, offset],
  );

  const recordsQuery = useQuery({
    queryKey: [
      "trend-workbench",
      "voc",
      "records",
      recordsParams.platform ?? "all",
      recordsParams.q ?? "",
      recordsParams.offset,
      recordsParams.limit,
    ],
    queryFn: () => fetchVocRecords(recordsParams),
    enabled: summaryQuery.isSuccess && !summaryUnconfigured,
  });

  const canonicalCount = finiteNumber(summary?.counts?.canonical_records);
  const redditCount = finiteNumber(summary?.counts?.canonical_by_source?.reddit);
  const tiktokShopCount = finiteNumber(
    summary?.counts?.canonical_by_source?.tiktok_shop,
  );
  const sampleTotalDisplay = formatCount(
    canonicalCount ?? DEFAULT_SAMPLE_TOTAL,
  );
  const sampleRedditDisplay = formatCount(
    redditCount ?? DEFAULT_SAMPLE_REDDIT,
  );
  const sampleTiktokShopDisplay = formatCount(
    tiktokShopCount ?? DEFAULT_SAMPLE_TIKTOK_SHOP,
  );

  const records = recordsQuery.data?.records ?? [];
  const total = recordsQuery.data?.total ?? null;
  const currentPage = Math.floor(offset / PAGE_LIMIT) + 1;
  const totalPages =
    total === null ? null : Math.max(1, Math.ceil(total / PAGE_LIMIT));
  const isRefreshing = summaryQuery.isFetching || recordsQuery.isFetching;
  const hasFilters =
    platform !== "all" || qInput.trim().length > 0 || q.length > 0;

  function resetFilters(): void {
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

  return (
    <>
      <PageHeader
        title="用户痛点原声"
        subtitle={`共 ${sampleTotalDisplay} 条母婴真实用户评论，供提炼拍摄痛点与开场白参考`}
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setSampleOpen(true)}
            >
              <Icon icon={Info} size={14} />
              样本说明
            </Button>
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
              {isRefreshing ? "读取中" : "刷新原声"}
            </Button>
          </>
        }
      />

      <OverlayPanel
        open={sampleOpen}
        onClose={() => setSampleOpen(false)}
        title="样本说明"
        description="这批评论从哪里来、数量多少、该怎么使用"
        side
        widthClassName="max-w-[480px]"
        footer={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setSampleOpen(false)}
          >
            知道了
          </Button>
        }
      >
        <div className="flex flex-col gap-4 text-[13px] leading-[22px] text-[var(--text-secondary)]">
          <p>
            当前样本共{" "}
            <span className="font-semibold tabular-nums text-[var(--text-primary)]">
              {sampleTotalDisplay}
            </span>{" "}
            条母婴真实用户评论，来自 Reddit 社区公开讨论{" "}
            <span className="tabular-nums">{sampleRedditDisplay}</span>{" "}
            条，以及 TikTok Shop 已购评价{" "}
            <span className="tabular-nums">{sampleTiktokShopDisplay}</span>{" "}
            条。
          </p>

          <section
            aria-label="评论来源构成"
            className="flex flex-col gap-1.5"
          >
            <h3 className="text-[13px] leading-[20px] font-semibold text-[var(--text-primary)]">
              评论来源
            </h3>
            <ul className="flex list-disc flex-col gap-1 pl-5">
              <li>
                <span className="font-medium text-[var(--text-primary)]">
                  Reddit 社区讨论
                </span>
                ：自然讨论、诊断求助、早期样本三类真实发帖与回复。
              </li>
              <li>
                <span className="font-medium text-[var(--text-primary)]">
                  TikTok Shop 已购评价
                </span>
                ：真实购买后的使用体验与反馈。
              </li>
            </ul>
          </section>

          <section aria-label="阅读方式说明" className="flex flex-col gap-1.5">
            <h3 className="text-[13px] leading-[20px] font-semibold text-[var(--text-primary)]">
              怎么读这份样本
            </h3>
            <p>
              每条卡片先给出根据原评论整理的痛点提炼和前 3 秒开场白，再附上评论原句。可以一键复制开场白，或直接用这条痛点新建选题单继续写脚本。
            </p>
          </section>

          <section aria-label="样本局限说明" className="flex flex-col gap-1.5">
            <h3 className="text-[13px] leading-[20px] font-semibold text-[var(--text-primary)]">
              需要留意
            </h3>
            <p>
              当前样本由单人整理和标注，尚未做双人交叉校对，因此不展示总体情绪百分比；这里只呈现真实评论原句与逐条定性提炼，供选题和拍摄参考，不代表整体用户比例。
            </p>
          </section>
        </div>
      </OverlayPanel>

      {summaryQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在读取用户痛点原声"
          description="正在读取评论样本与痛点提炼，请稍候。"
        />
      ) : null}

      {summaryQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(summaryQuery.error)}
          title="用户痛点原声读取失败"
          description="评论摘要读取失败，这不代表没有数据；请检查服务状态或稍后重试。"
          details={getErrorMessage(summaryQuery.error)}
          onRetry={() => void summaryQuery.refetch()}
        />
      ) : null}

      {summary && summaryUnconfigured ? (
        <D10StateBoundary
          state="unconfigured"
          title="用户痛点原声尚未接入"
          description="当前还没有可展示的评论样本，这不代表工作区没有数据；接入评论数据后即可逐条查看原句与痛点提炼。"
          actionLabel="查看数据连接"
          onAction={() => router.push("/sources")}
        />
      ) : null}

      {summary && !summaryUnconfigured ? (
        <section
          aria-label="用户痛点原声卡片流"
          className="flex min-w-0 flex-col gap-3"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_220px_auto] sm:items-end">
            <InputField
              label="搜索关键词"
              value={qInput}
              onChange={(event) => setQInput(event.target.value)}
              placeholder="搜索原声关键词"
            />
            <SelectField
              label="平台"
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
              className="w-full sm:w-auto"
            >
              清空筛选
            </Button>
          </div>

          {recordsQuery.isLoading ? (
            <D10StateBoundary
              state="loading"
              title="正在读取评论原声"
              description="正在按当前平台与关键词筛选评论，请稍候。"
            />
          ) : null}

          {recordsQuery.isError ? (
            <D10StateBoundary
              state={mapApiErrorToD10State(recordsQuery.error)}
              title="评论原声读取失败"
              description="评论原声读取失败，这不代表没有数据；可能是服务暂不可用或请求超时。"
              details={getErrorMessage(recordsQuery.error)}
              onRetry={() => void recordsQuery.refetch()}
            />
          ) : null}

          {!recordsQuery.isLoading &&
          !recordsQuery.isError &&
          records.length === 0 ? (
            <D10StateBoundary
              state="empty"
              title="当前筛选下暂无评论原声"
              description="当前平台或关键词组合没有命中评论，可以清空筛选后重新查看。"
              actionLabel="清空筛选"
              onAction={resetFilters}
            />
          ) : null}

          {records.length > 0 ? (
            <>
              <div className="flex flex-col gap-3">
                {records.map((record: VocRecord) => (
                  <VocRecordCard
                    key={record.canonical_id}
                    record={record}
                    onUseForBrief={() =>
                      router.push(
                        `/briefs?voc_id=${encodeURIComponent(record.canonical_id)}`,
                      )
                    }
                  />
                ))}
              </div>

              <nav
                aria-label="原声列表分页"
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
                    : `第 ${currentPage} / ${totalPages} 页 · 共 ${formatCount(total)} 条`}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={total === null || offset + PAGE_LIMIT >= total}
                  onClick={() =>
                    setOffset((previous) => previous + PAGE_LIMIT)
                  }
                >
                  下一页
                  <Icon icon={ChevronRight} size={14} />
                </Button>
              </nav>
            </>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
