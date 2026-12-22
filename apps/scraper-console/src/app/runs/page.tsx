"use client";

import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { AppShell } from "@/components/layout/app-shell";
import { fetchAllRuns, fetchRunRecords, MAX_RUNS_LIMIT, rawRecordEntries } from "@/lib/api/runs";
import type { TaskRun } from "@/lib/api/runs";
import { RUN_STATUS_TEXT_CLASS, runStatusMeta } from "@/lib/run-status";
import type { RunStatusIconName } from "@/lib/run-status";
import {
  CheckCircle, AlertCircle, Clock, Loader2, Inbox,
  ChevronDown, ChevronRight, FileText, TrendingUp,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

/* ── Status helpers ── */
const RUN_STATUS_ICONS: Record<RunStatusIconName, LucideIcon> = {
  check: CheckCircle,
  alert: AlertCircle,
  loader: Loader2,
  clock: Clock,
  inbox: Inbox,
};

function RunStatusIcon({ status }: { status: string }) {
  const meta = runStatusMeta(status);
  const Icon = RUN_STATUS_ICONS[meta.icon];
  const className = `shrink-0 ${RUN_STATUS_TEXT_CLASS[meta.tone]}${
    meta.icon === "loader" ? " animate-spin" : ""
  }`;
  return <Icon size={16} className={className} />;
}

function RunStatusLabel({ status }: { status: string }) {
  const meta = runStatusMeta(status);
  return (
    <span
      className={`text-sm font-medium ${RUN_STATUS_TEXT_CLASS[meta.tone]}`}
      title={meta.description || undefined}
    >
      {meta.label}
    </span>
  );
}

function dur(a: string | null, b: string | null) {
  if (!a || !b) return "—";
  const ms = new Date(b).getTime() - new Date(a).getTime();
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60_000)}m${Math.floor((ms % 60_000) / 1000)}s`;
}

/* ── Run logs ── */
/* 日志级别配色。只使用语义 token。 */
const LOG_LEVEL_STYLE: Record<string, string> = {
  info: "text-[var(--text-secondary)]",
  warning: "text-[var(--state-warning)]",
  error: "text-[var(--state-danger)]",
};

function formatLogTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("zh-CN", { hour12: false });
}

/**
 * 运行日志列表。
 * 日志可能很大：默认折叠，展开才渲染。
 */
function RunLogList({ logs }: { logs: TaskRun["logs"] }) {
  const [open, setOpen] = useState(false);

  if (logs.length === 0) {
    return (
      <p className="mb-3 text-xs text-[var(--text-tertiary)]">本次运行无日志</p>
    );
  }

  return (
    <div className="mb-3">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 text-xs font-semibold uppercase text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        运行日志（{logs.length} 条）
      </button>
      {open && (
        <ul className="mt-2 grid gap-1.5">
          {logs.map((log, index) => (
            <li
              key={`${log.step}-${index}`}
              className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-1.5"
            >
              <span
                className={`shrink-0 text-xs font-semibold uppercase ${LOG_LEVEL_STYLE[log.level] ?? "text-[var(--text-secondary)]"}`}
              >
                {log.level}
              </span>
              <span className="shrink-0 font-mono text-xs text-[var(--text-tertiary)]">
                {log.step}
              </span>
              <span className="min-w-0 flex-1 break-all text-xs text-[var(--text-secondary)]">
                {log.message}
              </span>
              <span className="shrink-0 tabular-nums text-xs text-[var(--text-tertiary)]">
                {formatLogTimestamp(log.timestamp)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ── Raw record preview ── */
function RecordPreview({ runId, recordsCount }: { runId: string; recordsCount: number }) {
  const { data, isLoading } = useQuery({
    queryKey: ["run-records", runId, "preview"],
    queryFn: ({ signal }) => fetchRunRecords(runId, { limit: 5, offset: 0 }, signal),
  });

  if (isLoading) return (
    <div className="py-4 text-center text-sm text-[var(--text-tertiary)]">
      加载记录中...
    </div>
  );

  if (!data || data.length === 0) return (
    <p className="py-4 text-center text-sm text-[var(--text-tertiary)]">暂无原始记录</p>
  );

  return (
    <div className="mt-2 grid gap-2">
      {data.slice(0, 5).map((rec) => (
        <div
          key={rec.id}
          className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-muted)] px-3 py-2"
        >
          <div className="flex items-center gap-2">
            <FileText size={12} className="text-[var(--text-tertiary)]" />
            <span className="text-xs font-medium text-[var(--text-primary)]">
              {rec.record_type}
            </span>
            <span className="ml-auto text-xs text-[var(--text-tertiary)]">
              {new Date(rec.created_at).toLocaleTimeString("zh-CN")}
            </span>
          </div>
          {/* Show first 3 content keys */}
          <div className="mt-1.5 grid gap-0.5">
            {rawRecordEntries(rec.content).slice(0, 3).map(([k, v]) => (
              <div key={k} className="flex gap-2 text-xs">
                <span className="shrink-0 font-mono text-[var(--text-tertiary)]">{k}:</span>
                <span className="truncate text-[var(--text-secondary)]">
                  {typeof v === "object" ? JSON.stringify(v).slice(0, 60) : String(v ?? "").slice(0, 80)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
      {recordsCount > data.length ? (
        <p className="text-center text-xs text-[var(--text-tertiary)]">
          显示前 {data.length} 条，共 {recordsCount.toLocaleString()} 条
        </p>
      ) : null}
    </div>
  );
}

function toolName(run: TaskRun): string {
  return run.tool_label || run.tool_id || run.endpoint_type || run.task_name || "—";
}

function ToolBadge({ run }: { run: TaskRun }) {
  const name = toolName(run);
  const isTool = Boolean(run.tool_id);
  return (
    <span
      className={`inline-flex max-w-[16rem] items-center gap-1 truncate rounded-[var(--radius-2)] px-2 py-1 text-xs font-medium ${
        isTool
          ? "bg-[var(--accent-1-soft)] text-[var(--action-primary)]"
          : "bg-[var(--surface-muted)] text-[var(--text-tertiary)]"
      }`}
      title={run.tool_id ?? run.endpoint_type ?? undefined}
    >
      {isTool ? <TrendingUp size={12} /> : null}
      <span className="truncate">{name}</span>
      {run.tool_role && run.tool_role !== "primary" ? (
        <span className="text-[10px] uppercase opacity-70">{run.tool_role}</span>
      ) : null}
    </span>
  );
}

/* ── Run row with expandable detail ── */
function RunRow({ run }: { run: TaskRun }) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();

  const startedAt = run.started_at
    ? new Date(run.started_at).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })
    : new Date(run.created_at).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" });

  return (
    <>
      <tr className="border-b border-[var(--border-subtle)] transition-colors hover:bg-[var(--surface-muted)]">
        <td className="px-4 py-3">
          <button
            type="button"
            onClick={() => setExpanded(value => !value)}
            aria-expanded={expanded}
            aria-controls={detailsId}
            className="flex items-center gap-2 rounded-[var(--radius-2)] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-1)]"
          >
            {expanded
              ? <ChevronDown size={14} className="text-[var(--text-tertiary)]" aria-hidden="true" />
              : <ChevronRight size={14} className="text-[var(--text-tertiary)]" aria-hidden="true" />}
            <RunStatusIcon status={run.status} />
            <RunStatusLabel status={run.status} />
            <span className="sr-only">{expanded ? "收起运行详情" : "展开运行详情"}</span>
          </button>
        </td>
        <td className="px-4 py-3">
          <ToolBadge run={run} />
        </td>
        <td className="px-4 py-3 text-sm tabular-nums text-[var(--text-secondary)]">
          {run.records_count}
        </td>
        <td className="px-4 py-3 text-xs text-[var(--text-tertiary)]">{startedAt}</td>
        <td className="px-4 py-3 text-xs tabular-nums text-[var(--text-tertiary)]">
          {dur(run.started_at, run.finished_at)}
        </td>
        <td className="px-4 py-3 text-xs font-mono text-[var(--text-tertiary)]">
          <div className="flex items-center gap-3">
            <span>{run.id.slice(0, 8)}…</span>
            {run.records_count > 0 ? (
              <Link
                href={`/runs/${run.id}`}
                className="font-sans text-[var(--action-primary)] underline"
              >
                查看结果
              </Link>
            ) : null}
          </div>
        </td>
      </tr>

      {expanded && (
        <tr
          id={detailsId}
          aria-label="运行详情"
          className="border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)]"
        >
          <td colSpan={6} className="px-6 pb-4 pt-2">
            {run.error_message && (
              <div className="mb-3 rounded-[var(--radius-2)] border border-[var(--state-danger)] bg-[var(--danger-soft)] px-3 py-2 text-sm text-[var(--state-danger)]">
                {run.error_message}
              </div>
            )}
            {/* 运行日志。运行时防御 logs 缺失，旧数据可能没有该键。 */}
            <RunLogList logs={run.logs ?? []} />
            <p className="mb-2 text-xs font-semibold uppercase text-[var(--text-tertiary)]">
              原始记录预览
            </p>
            <RecordPreview runId={run.id} recordsCount={run.records_count} />
          </td>
        </tr>
      )}
    </>
  );
}

/* ── Page ── */
/** 每次「加载更多」追加的记录数。 */
const RUNS_PAGE_SIZE = 50;

export default function RunsPage() {
  const [visibleCount, setVisibleCount] = useState(RUNS_PAGE_SIZE);
  const { data: allRuns, isLoading, error } = useQuery({
    queryKey: ["all-runs"],
    queryFn: () => fetchAllRuns({ limit: MAX_RUNS_LIMIT }),
    refetchInterval: 15_000,
  });

  const runs = allRuns?.slice(0, visibleCount);
  const loadedCount = runs?.length ?? 0;
  const hasMore = (allRuns?.length ?? 0) > loadedCount;
  const reachedLimit = (allRuns?.length ?? 0) >= MAX_RUNS_LIMIT;
  const showLoadMore = !isLoading && !error && loadedCount > 0 && (hasMore || reachedLimit);

  return (
    <AppShell
      title="运行记录"
      description="所有采集任务的执行历史"
    >
      <div className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
        {isLoading ? (
          <div className="p-8 text-center">
            <Loader2 size={24} className="mx-auto animate-spin text-[var(--text-tertiary)]" />
            <p className="mt-2 text-sm text-[var(--text-tertiary)]">加载运行记录中...</p>
          </div>
        ) : error ? (
          <div className="p-8 text-center">
            <p className="text-sm text-[var(--state-danger)]">
              加载失败：{(error as Error).message}
            </p>
          </div>
        ) : !runs || runs.length === 0 ? (
          <div className="p-8 text-center">
            <Clock size={32} className="mx-auto text-[var(--text-tertiary)]" />
            <p className="mt-3 text-sm text-[var(--text-tertiary)]">暂无运行记录</p>
            <p className="mt-1 text-xs text-[var(--text-tertiary)]">
              在「平台能力中心」执行快速采集后，记录会出现在这里
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--border-subtle)]">
                  {["状态", "工具", "记录数", "开始时间", "耗时", "运行 ID"].map((h) => (
                    <th
                      key={h}
                      className="px-4 py-3 text-xs font-semibold uppercase tracking-wide text-[var(--text-tertiary)]"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <RunRow key={run.id} run={run} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showLoadMore && (
        <div className="flex flex-col items-center gap-1">
          {hasMore ? (
            <button
              type="button"
              onClick={() => setVisibleCount(count => count + RUNS_PAGE_SIZE)}
              className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-4 py-2 text-sm font-medium text-[var(--action-primary)] hover:bg-[var(--surface-muted)]"
            >
              加载更多
            </button>
          ) : (
            <p className="text-xs text-[var(--text-tertiary)]">
              最多显示最近 {MAX_RUNS_LIMIT} 条记录
            </p>
          )}
        </div>
      )}

      <p className="text-xs text-[var(--text-tertiary)]">
        使用状态列的展开按钮查看日志与原始记录预览，已加载 {loadedCount} 条记录，每 15 秒自动刷新
      </p>
    </AppShell>
  );
}
