"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@/components/layout/app-shell";
import { fetchTasks, runTask, pauseTask, resumeTask } from "@/lib/api/tasks";
import type { CollectionTask } from "@/lib/api/tasks";
import { ApiError } from "@/lib/api/client";
import { Play, RefreshCw, CheckCircle, AlertCircle, Clock, Loader2, Pause } from "lucide-react";

/* ── Status badge ── */
const STATUS_CONFIG: Record<string, { label: string; style: string }> = {
  enabled:  { label: "已启用", style: "bg-[var(--success-soft)] text-[var(--state-success)]" },
  running:  { label: "运行中", style: "bg-[var(--accent-2-soft)] text-[var(--state-info)]" },
  paused:   { label: "已暂停", style: "bg-[var(--warning-soft)] text-[var(--state-warning)]" },
  disabled: { label: "已禁用", style: "bg-[var(--surface-muted)] text-[var(--text-tertiary)]" },
  draft:    { label: "草稿",   style: "bg-[var(--surface-muted)] text-[var(--text-tertiary)]" },
};

/* ── freshness 徽章(后端 freshness_status: fresh/stale/unknown)── */
const FRESHNESS_CONFIG: Record<string, { label: string; style: string }> = {
  fresh:   { label: "新鲜", style: "bg-[var(--success-soft)] text-[var(--state-success)]" },
  stale:   { label: "超期", style: "bg-[var(--danger-soft)] text-[var(--state-danger)]" },
  unknown: { label: "未知", style: "bg-[var(--surface-muted)] text-[var(--text-tertiary)]" },
};

function FreshnessBadge({ task }: { task: CollectionTask }) {
  const cfg = FRESHNESS_CONFIG[task.freshness_status] ?? FRESHNESS_CONFIG.unknown;
  const title = task.stale_hours != null
    ? `目标 ${task.freshness_target_hours}h,超期 ${task.stale_hours}h`
    : `目标 ${task.freshness_target_hours}h`;
  return (
    <span title={title} className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${cfg.style}`}>
      {cfg.label}
    </span>
  );
}

/* ── 列表刷新与错误反馈策略（页面局部，不改共享 apiFetch）── */
/** 健康时自动刷新间隔。 */
const AUTO_REFRESH_INTERVAL_MS = 10_000;
/** 刷新失败后的自动重试间隔。放慢轮询，避免与失败重试叠加。 */
const ERROR_REFRESH_INTERVAL_MS = 30_000;
/** 单次请求的硬超时。超时也必须结束加载态，给出可操作反馈。 */
const REQUEST_TIMEOUT_MS = 8_000;

/** 请求超时的内部标记。不向上游透出。 */
class TasksRequestTimeoutError extends Error {
  constructor() {
    super("tasks request timed out");
    this.name = "TasksRequestTimeoutError";
  }
}

/** React Query 取消请求的内部标记。不转成超时或网络错误。 */
class TasksRequestCancelledError extends Error {
  constructor() {
    super("tasks request cancelled");
    this.name = "TasksRequestCancelledError";
  }
}

/**
 * 给任务列表请求加硬超时，并在超时或 React Query 取消时终止底层 fetch。
 * 共享 apiFetch 保持不变。
 */
async function fetchTasksWithTimeout(signal?: AbortSignal): Promise<CollectionTask[]> {
  const controller = new AbortController();
  let timedOut = false;
  const onCancelled = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", onCancelled, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    return await fetchTasks(undefined, { signal: controller.signal });
  } catch (error) {
    if (timedOut) throw new TasksRequestTimeoutError();
    if (signal?.aborted) throw new TasksRequestCancelledError();
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCancelled);
  }
}

/**
 * 把请求错误转成用户可行动的中文提示。
 * 不透出上游 detail、地址或堆栈。
 */
function taskLoadErrorMessage(error: unknown): string {
  if (error instanceof TasksRequestCancelledError) {
    return "任务列表请求已取消。";
  }
  if (error instanceof TasksRequestTimeoutError) {
    return `请求超时：任务服务在 ${REQUEST_TIMEOUT_MS / 1000} 秒内没有响应。请稍后重试。`;
  }
  if (error instanceof ApiError) {
    if (error.status === 401 || error.status === 403) {
      return "登录状态可能已失效。请重新登录后再试。";
    }
    if (error.status === 404) {
      return "任务接口不存在，页面与后端版本可能不一致。请刷新页面；仍失败请联系管理员。";
    }
    if (error.status >= 500) {
      return `任务服务暂时不可用（HTTP ${error.status}）。请稍后重试。`;
    }
    return `任务列表请求未完成（HTTP ${error.status}）。请重试。`;
  }
  if (error instanceof TypeError) {
    return "无法连接任务服务。请检查网络或服务状态后重试。";
  }
  return "任务列表加载失败。请稍后重试。";
}

/** 把任务操作错误转成安全提示，不透出上游 detail。 */
function taskActionErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401 || error.status === 403) {
      return "登录状态可能已失效。请重新登录后再试。";
    }
    if (error.status >= 500) {
      return `任务服务暂时不可用（HTTP ${error.status}）。请稍后重试。`;
    }
    return `任务操作未完成（HTTP ${error.status}）。请重试。`;
  }
  if (error instanceof TypeError) {
    return "无法连接任务服务。请检查网络或服务状态后重试。";
  }
  return "任务操作失败。请稍后重试。";
}

/** 最近一次成功更新时间的短格式。 */
function formatUpdatedAt(timestamp: number): string {
  if (!timestamp) return "";
  return new Date(timestamp).toLocaleTimeString("zh-CN", { hour12: false });
}

const RUN_STATUS_ICON: Record<string, React.ReactNode> = {
  completed: <CheckCircle size={14} className="text-[var(--state-success)]" />,
  success:   <CheckCircle size={14} className="text-[var(--state-success)]" />,
  failed:    <AlertCircle size={14} className="text-[var(--state-danger)]" />,
  running:   <Loader2   size={14} className="animate-spin text-[var(--state-info)]" />,
  pending:   <Clock     size={14} className="text-[var(--text-tertiary)]" />,
};

function StatusPill({ status }: { status: string }) {
  const cfg = STATUS_CONFIG[status] ?? { label: status, style: "bg-[var(--surface-muted)] text-[var(--text-tertiary)]" };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${cfg.style}`}>
      {cfg.label}
    </span>
  );
}

function TaskRow({ task }: { task: CollectionTask }) {
  const qc = useQueryClient();
  const [actionFeedback, setActionFeedback] = useState<{
    tone: "error" | "success";
    message: string;
  } | null>(null);
  const run = useMutation({
    mutationFn: () => runTask(task.id, `console-manual-${task.id}-${Date.now()}`),
    onMutate: () => setActionFeedback(null),
    onSuccess: () => {
      setActionFeedback({ tone: "success", message: "运行请求已提交，请查看运行状态。" });
      void qc.invalidateQueries({ queryKey: ["tasks"] });
    },
    onError: (error) => {
      setActionFeedback({
        tone: "error",
        message: `运行请求失败：${taskActionErrorMessage(error)}`,
      });
    },
  });
  const pauseOrResume = useMutation({
    mutationFn: () =>
      task.status === "paused" ? resumeTask(task.id) : pauseTask(task.id),
    onMutate: () => setActionFeedback(null),
    onSuccess: () => {
      setActionFeedback({
        tone: "success",
        message: task.status === "paused" ? "恢复调度请求已完成。" : "暂停调度请求已完成。",
      });
      void qc.invalidateQueries({ queryKey: ["tasks"] });
    },
    onError: (error) => {
      const action = task.status === "paused" ? "恢复调度" : "暂停调度";
      setActionFeedback({
        tone: "error",
        message: `${action}失败：${taskActionErrorMessage(error)}`,
      });
    },
  });
  const actionPending = run.isPending || pauseOrResume.isPending;

  const lastRunAt = task.latest_run_started_at
    ? new Date(task.latest_run_started_at).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })
    : task.last_run_at
      ? new Date(task.last_run_at).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })
      : "—";
  const nextRunAt = task.next_run_at
    ? new Date(task.next_run_at).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })
    : null;

  return (
    <tr className="border-b border-[var(--border-subtle)] transition-colors hover:bg-[var(--surface-muted)]">
      <td className="px-4 py-3">
        <div>
          <p className="text-sm font-medium text-[var(--text-primary)]">{task.name}</p>
          <p className="mt-0.5 text-xs text-[var(--text-tertiary)]">
            {task.collector_type}
            {task.source_name ? ` · ${task.source_name}` : ""}
          </p>
        </div>
      </td>
      <td className="px-4 py-3">
        <StatusPill status={task.status} />
      </td>
      <td className="px-4 py-3">
        <FreshnessBadge task={task} />
      </td>
      <td className="px-4 py-3">
        {task.latest_run_status ? (
          <div className="flex items-center gap-1.5">
            {RUN_STATUS_ICON[task.latest_run_status] ?? null}
            <span className="text-xs text-[var(--text-secondary)]">
              {task.latest_run_status}
            </span>
          </div>
        ) : (
          <span className="text-xs text-[var(--text-tertiary)]">—</span>
        )}
      </td>
      <td className="px-4 py-3 text-sm tabular-nums text-[var(--text-secondary)]">
        {task.latest_run_records_count != null ? task.latest_run_records_count : "—"}
      </td>
      <td
        className="px-4 py-3 text-sm tabular-nums"
        title={`成功 ${task.success_count} 次，失败 ${task.failure_count} 次`}
      >
        <span className="text-[var(--state-success)]">{task.success_count}</span>
        <span className="text-[var(--text-tertiary)]"> / </span>
        <span className="text-[var(--state-danger)]">{task.failure_count}</span>
      </td>
      <td className="px-4 py-3 text-xs">
        {task.schedule_cron ? (
          <span className="font-mono text-[var(--text-secondary)]">{task.schedule_cron}</span>
        ) : (
          <span className="text-[var(--text-tertiary)]">手动</span>
        )}
        {nextRunAt ? (
          <div className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">下次 {nextRunAt}</div>
        ) : null}
      </td>
      <td className="px-4 py-3 text-xs text-[var(--text-tertiary)]">{lastRunAt}</td>
      <td className="px-4 py-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            title="立即运行"
            aria-label="立即运行"
            disabled={actionPending || task.status === "running"}
            onClick={() => {
              if (!actionPending) run.mutate();
            }}
            className="rounded-[var(--radius-1)] border border-[var(--border-subtle)] p-1.5 text-[var(--text-tertiary)] transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--action-primary)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {run.isPending
              ? <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              : <Play size={14} aria-hidden="true" />}
          </button>
          {(task.status === "enabled" || task.status === "paused") && (
            <button
              type="button"
              title={task.status === "paused" ? "恢复调度" : "暂停调度"}
              aria-label={task.status === "paused" ? "恢复调度" : "暂停调度"}
              disabled={actionPending}
              onClick={() => {
                if (!actionPending) pauseOrResume.mutate();
              }}
              className="rounded-[var(--radius-1)] border border-[var(--border-subtle)] p-1.5 text-[var(--text-tertiary)] transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--state-warning)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {pauseOrResume.isPending
                ? <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                : task.status === "paused"
                  ? <Play size={14} aria-hidden="true" />
                  : <Pause size={14} aria-hidden="true" />}
            </button>
          )}
        </div>
        {actionFeedback && (
          <p
            role={actionFeedback.tone === "error" ? "alert" : "status"}
            className={`mt-2 max-w-44 text-[11px] leading-relaxed ${
              actionFeedback.tone === "error"
                ? "text-[var(--state-danger)]"
                : "text-[var(--state-success)]"
            }`}
          >
            {actionFeedback.message}
          </p>
        )}
      </td>
    </tr>
  );
}

export default function TasksPage() {
  const [statusFilter, setStatusFilter] = useState<string>("");

  const {
    data: allTasks,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
    dataUpdatedAt,
  } = useQuery({
    queryKey: ["tasks", "all"],
    queryFn: ({ signal }) => fetchTasksWithTimeout(signal),
    // 页面局部策略：失败立即报错，不与 10 秒轮询叠加默认重试 3 次。
    retry: 0,
    // 健康时 10 秒刷新；失败后放慢到 30 秒，仍可自动恢复。
    refetchInterval: (query) =>
      query.state.status === "error"
        ? ERROR_REFRESH_INTERVAL_MS
        : AUTO_REFRESH_INTERVAL_MS,
  });

  const tasks = statusFilter
    ? (allTasks ?? []).filter((task) => task.status === statusFilter)
    : allTasks;
  const totalCount = allTasks?.length ?? 0;
  const filteredCount = tasks?.length ?? 0;
  const hasData = allTasks !== undefined;
  const showInitialError = isError && !hasData;
  const showStaleNotice = isError && hasData;
  const errorMessage = taskLoadErrorMessage(error);
  const lastSuccessAt = formatUpdatedAt(dataUpdatedAt);
  const refreshHint = showStaleNotice
    ? "失败后每 30 秒自动重试"
    : "每 10 秒自动刷新";

  return (
    <AppShell
      title="采集任务"
      description="管理所有数据采集任务"
    >
      <div className="flex items-center justify-between">
        <div className="flex gap-2">
          {(["", "enabled", "running", "paused", "disabled"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                statusFilter === s
                  ? "bg-[var(--action-primary)] text-[var(--text-inverse)]"
                  : "border border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
              }`}
            >
              {s === "" ? "全部" : STATUS_CONFIG[s]?.label ?? s}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="flex items-center gap-1.5 rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isFetching
            ? <Loader2 size={12} className="animate-spin" aria-hidden="true" />
            : <RefreshCw size={12} aria-hidden="true" />}
          刷新
        </button>
      </div>

      <div
        aria-busy={isFetching}
        className="rounded-[var(--radius-3)] border border-[var(--border-subtle)] bg-[var(--surface-primary)]"
      >
        {showStaleNotice && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--warning-soft)] px-4 py-3"
          >
            <div className="flex min-w-0 items-start gap-2">
              <AlertCircle
                size={16}
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-[var(--state-warning)]"
              />
              <div className="min-w-0">
                <p className="text-xs font-medium text-[var(--state-warning)]">
                  数据可能不是最新：最近一次刷新失败。
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  已保留上次成功加载的列表。
                  {lastSuccessAt ? ` 上次成功更新：${lastSuccessAt}。` : ""}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void refetch()}
              disabled={isFetching}
              className="flex shrink-0 items-center gap-1.5 rounded-[var(--radius-2)] border border-[var(--state-warning)] px-3 py-1.5 text-xs font-medium text-[var(--state-warning)] hover:bg-[var(--surface-primary)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isFetching
                ? <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                : <RefreshCw size={12} aria-hidden="true" />}
              重试
            </button>
          </div>
        )}

        {isLoading ? (
          <div role="status" className="p-8 text-center">
            <Loader2
              size={24}
              aria-hidden="true"
              className="mx-auto animate-spin text-[var(--text-tertiary)]"
            />
            <p className="mt-2 text-sm text-[var(--text-tertiary)]">正在加载任务列表...</p>
          </div>
        ) : showInitialError ? (
          <div role="alert" className="p-8 text-center">
            <AlertCircle
              size={24}
              aria-hidden="true"
              className="mx-auto text-[var(--state-danger)]"
            />
            <p className="mt-2 text-sm font-medium text-[var(--state-danger)]">
              任务列表加载失败
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
              {errorMessage}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void refetch()}
                disabled={isFetching}
                className="flex items-center gap-1.5 rounded-[var(--radius-2)] border border-[var(--state-danger)] px-3 py-1.5 text-xs font-medium text-[var(--state-danger)] hover:bg-[var(--danger-soft)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isFetching
                  ? <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                  : <RefreshCw size={12} aria-hidden="true" />}
                {isFetching ? "正在重试..." : "重试"}
              </button>
              <Link
                href="/tools"
                className="rounded-[var(--radius-2)] bg-[var(--action-primary)] px-3 py-1.5 text-xs font-medium text-[var(--text-inverse)] hover:opacity-90"
              >
                去平台目录采集
              </Link>
              <Link
                href="/workbench"
                className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
              >
                查看工作台
              </Link>
            </div>
          </div>
        ) : !tasks || tasks.length === 0 ? (
          <div className="p-8 text-center">
            {totalCount === 0 ? (
              <>
                <p className="text-sm text-[var(--text-tertiary)]">暂无采集任务</p>
                <p className="mt-1 text-xs text-[var(--text-tertiary)]">
                  从平台目录选择采集能力，或返回工作台查看现有流程。
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <Link
                    href="/tools"
                    className="rounded-[var(--radius-2)] bg-[var(--action-primary)] px-3 py-1.5 text-xs font-medium text-[var(--text-inverse)] hover:opacity-90"
                  >
                    去平台目录采集
                  </Link>
                  <Link
                    href="/workbench"
                    className="rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                  >
                    查看工作台
                  </Link>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm text-[var(--text-tertiary)]">当前筛选下没有任务</p>
                <p className="mt-1 text-xs text-[var(--text-tertiary)]">
                  全部 {totalCount} 个任务中，没有「{STATUS_CONFIG[statusFilter]?.label ?? statusFilter}」状态的任务
                </p>
                <button
                  type="button"
                  onClick={() => setStatusFilter("")}
                  className="mt-3 rounded-[var(--radius-2)] border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                >
                  查看全部任务
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[840px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--border-subtle)]">
                  {["任务名称", "状态", "新鲜度", "最近运行", "记录数", "成功/失败", "定时", "最近执行", "操作"].map((h) => (
                    <th
                      key={h}
                      className="px-4 py-3 text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wide"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => (
                  <TaskRow key={task.id} task={task} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {hasData || showInitialError ? (
        <p className="text-xs text-[var(--text-tertiary)]">
          {showInitialError ? (
            "任务数量暂不可用，请先重试加载。"
          ) : (
            <>
              {statusFilter
                ? `筛选 ${filteredCount} / 全部 ${totalCount} 个任务`
                : `共 ${totalCount} 个任务`}
              {`，${refreshHint}`}
              {lastSuccessAt ? ` · 更新于 ${lastSuccessAt}` : ""}
            </>
          )}
        </p>
      ) : null}
    </AppShell>
  );
}
