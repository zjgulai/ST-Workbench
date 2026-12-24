"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import {
  fetchSourcesRegistry,
  probeSourceBalances,
  type Phase2LiveEngine,
  type Phase2LiveEngines,
} from "@/lib/api/trend-workbench";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import { getLiveEngineStateTone } from "@/lib/trend-workbench";
import {
  formatEngineBalanceText,
  formatQuotaUsage,
  formatUsdAmount,
} from "@/lib/topic-radar-phase2";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { AdvancedDiagnostics } from "./advanced-diagnostics";

const ENGINE_LABELS: Readonly<Record<string, string>> = {
  tikhub: "TikHub",
  exa: "Exa",
  monid: "Monid",
};

const ENGINE_SUBTITLES: Readonly<Record<string, string>> = {
  tikhub: "三平台实时数据",
  exa: "欧洲母语社区拓词",
  monid: "Instagram 总量与备用通道",
};

const ENGINE_ORDER = ["tikhub", "exa", "monid"] as const;

function sortLiveEngines(
  engines: readonly Phase2LiveEngine[],
): Phase2LiveEngine[] {
  return [...engines].sort((left, right) => {
    const leftIndex = (ENGINE_ORDER as readonly string[]).indexOf(
      left.provider,
    );
    const rightIndex = (ENGINE_ORDER as readonly string[]).indexOf(
      right.provider,
    );
    if (leftIndex === -1 && rightIndex === -1) return 0;
    if (leftIndex === -1) return 1;
    if (rightIndex === -1) return -1;
    return leftIndex - rightIndex;
  });
}

function resolveEngineTitle(engine: Phase2LiveEngine): string {
  return (
    ENGINE_LABELS[engine.provider] ??
    (engine.label?.trim() || engine.provider)
  );
}

function resolveEngineSubtitle(provider: string): string {
  return ENGINE_SUBTITLES[provider] ?? "外部数据通道";
}

function resolveEngineStateLabel(engine: Phase2LiveEngine): string {
  switch (engine.state) {
    case "ok":
      return "正常";
    case "quota_reached":
      return "已达今日上限";
    case "unconfigured":
      return "未配置密钥";
    case "offline_blocked":
      return "示例数据模式";
    default:
      return engine.state_label?.trim() || "未测";
  }
}

function resolveEngineStateTone(engine: Phase2LiveEngine) {
  if (engine.state === "offline_blocked") return "neutral" as const;
  return getLiveEngineStateTone(engine.state);
}

function resolveEngineBalanceText(engine: Phase2LiveEngine): string {
  if (
    typeof engine.balance_usd === "number" &&
    Number.isFinite(engine.balance_usd)
  ) {
    return formatUsdAmount(engine.balance_usd);
  }
  if (engine.provider === "exa" || engine.probe_state === "not_supported") {
    return "未支持余额查询";
  }
  if (
    engine.key_configured === false ||
    engine.state === "unconfigured" ||
    engine.probe_state === "unconfigured"
  ) {
    return "未配置密钥";
  }
  if (
    engine.state === "quota_reached" ||
    engine.probe_state === "quota_reached"
  ) {
    return "已达今日上限";
  }
  if (
    engine.state === "offline_blocked" ||
    engine.probe_state === "offline_blocked"
  ) {
    return "待查询";
  }
  const fallback = formatEngineBalanceText(engine);
  if (fallback === "未测") return "待查询";
  if (fallback === "未支持余额探针") return "未支持余额查询";
  return fallback;
}

function buildPricingParts(engine: Phase2LiveEngine): string[] {
  const parts: string[] = [`今日消耗 ${formatUsdAmount(engine.cost_usd)}`];
  if (
    typeof engine.max_cost_per_call_usd === "number" &&
    Number.isFinite(engine.max_cost_per_call_usd)
  ) {
    parts.push(`单次限价 ${formatUsdAmount(engine.max_cost_per_call_usd)}`);
  }
  if (
    typeof engine.daily_budget_usd === "number" &&
    Number.isFinite(engine.daily_budget_usd)
  ) {
    parts.push(`每日预算上限 ${formatUsdAmount(engine.daily_budget_usd)}`);
  }
  return parts;
}

function formatCheckedTime(value: string | null | undefined): string {
  if (typeof value !== "string") return "未测";
  const trimmed = value.trim();
  if (trimmed.length === 0) return "未测";
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return trimmed;
  const date = new Date(parsed);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${year}-${month}-${day} ${hours}:${minutes} UTC`;
}

type HashtagDataMode = "live" | "sample" | "unknown";

const LIVE_TOPIC_PROVIDERS = new Set(["tikhub", "monid", "live_hybrid"]);

function resolveHashtagMode(
  phase2Engines: Phase2LiveEngines | null,
): HashtagDataMode {
  if (!phase2Engines) return "unknown";
  const activeProvider = (phase2Engines.active_topic_provider ?? "")
    .trim()
    .toLowerCase();
  if (activeProvider.length > 0) {
    return LIVE_TOPIC_PROVIDERS.has(activeProvider) ? "live" : "sample";
  }
  const networkMode = (phase2Engines.network_mode ?? "").trim().toLowerCase();
  if (networkMode === "restricted") return "live";
  if (networkMode.length > 0) return "sample";
  return "unknown";
}

type ModuleStatusRow = Readonly<{
  name: string;
  badgeLabel: string;
  badgeVariant: "success" | "neutral";
  note: string;
}>;

function resolveModuleRows(mode: HashtagDataMode): ModuleStatusRow[] {
  const hashtagRow: ModuleStatusRow =
    mode === "live"
      ? {
          name: "Hashtag 词库",
          badgeLabel: "实时采集已开启",
          badgeVariant: "success",
          note: "支持三平台关键词与热度实时更新",
        }
      : mode === "sample"
        ? {
            name: "Hashtag 词库",
            badgeLabel: "示例数据模式",
            badgeVariant: "neutral",
            note: "当前使用系统内置示例数据",
          }
        : {
            name: "Hashtag 词库",
            badgeLabel: "待查询",
            badgeVariant: "neutral",
            note: "正在读取当前数据来源状态",
          };

  return [
    hashtagRow,
    {
      name: "用户痛点参考",
      badgeLabel: "历史样本库",
      badgeVariant: "neutral",
      note: "基于已归档评论样本，仅供选题参考",
    },
    {
      name: "热门视频参考",
      badgeLabel: "历史样本库",
      badgeVariant: "neutral",
      note: "基于已归档热门视频样本，仅供选题参考",
    },
  ];
}

export function SourcesWorkbench() {
  const [probeSnapshot, setProbeSnapshot] =
    useState<Phase2LiveEngines | null>(null);

  const registryQuery = useQuery({
    queryKey: ["trend-workbench", "sources", "registry"],
    queryFn: fetchSourcesRegistry,
  });

  const probeMutation = useMutation({
    mutationFn: probeSourceBalances,
    onSuccess: (data) => {
      setProbeSnapshot(data.phase2_live_engines);
      void registryQuery.refetch();
    },
  });

  const registry = registryQuery.data;
  const phase2Engines = probeSnapshot ?? registry?.phase2_live_engines ?? null;
  const liveEngines = sortLiveEngines(phase2Engines?.engines ?? []);
  const initialLoading = registryQuery.isLoading && !phase2Engines;
  const initialError = registryQuery.isError && !phase2Engines;
  const hashtagMode = resolveHashtagMode(phase2Engines);
  const moduleRows = resolveModuleRows(hashtagMode);
  const probeStatusText =
    probeMutation.isSuccess && probeMutation.data
      ? `余额已刷新 · 检查时间：${formatCheckedTime(probeMutation.data.checked_at)}`
      : null;

  return (
    <>
      <PageHeader
        title="数据连接与今日额度"
        subtitle="查看三个数据通道今日用量与账户余额"
      />

      {initialLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在读取今日额度"
          description="正在读取三个数据通道的今日用量与账户余额，请稍候。"
        />
      ) : null}

      {initialError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(registryQuery.error)}
          title="今日额度读取失败"
          description="无法读取数据通道用量与余额；这不代表没有数据，请稍后重试。"
          details={getErrorMessage(registryQuery.error)}
          onRetry={() => {
            void registryQuery.refetch();
          }}
        />
      ) : null}

      {probeMutation.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(probeMutation.error)}
          title="余额刷新失败"
          description="未能刷新账户余额；这不代表没有数据，请稍后重试。"
          details={getErrorMessage(probeMutation.error)}
          onRetry={() => probeMutation.mutate()}
        />
      ) : null}

      {probeStatusText ? (
        <p
          role="status"
          className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] tabular-nums text-[var(--success-fg)]"
        >
          {probeStatusText}
        </p>
      ) : null}

      {liveEngines.length > 0 ? (
        <section
          aria-label="今日数据通道额度"
          className="grid grid-cols-1 gap-4 md:grid-cols-3"
        >
          {liveEngines.map((engine) => {
            const title = resolveEngineTitle(engine);
            const subtitle = resolveEngineSubtitle(engine.provider);
            const stateLabel = resolveEngineStateLabel(engine);
            const stateTone = resolveEngineStateTone(engine);
            const balanceText = resolveEngineBalanceText(engine);
            const pricingText = buildPricingParts(engine).join(" · ");
            const checkedAt = formatCheckedTime(engine.balance_checked_at);
            const showRefreshHint = balanceText === "待查询";

            return (
              <article
                key={engine.provider}
                data-testid={`live-engine-card-${engine.provider}`}
                className="flex min-w-0 flex-col justify-between gap-4 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4"
              >
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="text-[18px] leading-[26px] font-semibold text-[var(--text-primary)]">
                        {title}
                      </h2>
                      <p className="mt-0.5 text-[13px] leading-[18px] text-[var(--text-secondary)]">
                        {subtitle}
                      </p>
                    </div>
                    <StatusBadge variant={stateTone}>{stateLabel}</StatusBadge>
                  </div>

                  <div className="flex flex-col gap-1">
                    <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      今日已用次数 / 每日上限
                    </p>
                    <p className="kpi-value text-[28px] leading-[32px] font-bold tabular-nums text-[var(--text-primary)]">
                      {formatQuotaUsage(
                        engine.used_calls,
                        engine.daily_call_limit,
                      )}
                    </p>
                  </div>

                  <div className="flex flex-col gap-1">
                    <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                      账户剩余可用余额
                    </p>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-[20px] leading-[26px] font-semibold tabular-nums text-[var(--text-primary)]">
                        {balanceText}
                      </p>
                      {showRefreshHint ? (
                        <span className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                          点击刷新余额查看
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <p className="text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
                    {pricingText}
                  </p>
                  {checkedAt !== "未测" ? (
                    <p className="text-[12px] leading-[18px] tabular-nums text-[var(--text-muted)]">
                      余额查询时间：{checkedAt}
                    </p>
                  ) : null}
                  <div className="flex justify-start">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => probeMutation.mutate()}
                      disabled={probeMutation.isPending}
                    >
                      <Icon
                        icon={RefreshCw}
                        size={14}
                        className={
                          probeMutation.isPending ? "animate-spin" : undefined
                        }
                      />
                      {probeMutation.isPending ? "正在刷新余额" : "刷新余额"}
                    </Button>
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      ) : !initialLoading && !initialError ? (
        <D10StateBoundary
          state="empty"
          title="暂无数据通道额度记录"
          description="当前尚未返回今日通道额度信息，可点击刷新余额重新读取。"
          actionLabel="刷新余额"
          onAction={() => probeMutation.mutate()}
        />
      ) : null}

      <section aria-label="业务模块状态" className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-[18px] leading-[26px] font-semibold text-[var(--text-primary)]">
            业务模块状态
          </h2>
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            查看三个业务模块当前使用的数据来源方式
          </p>
        </div>
        <div className="overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] px-4">
          <table className="w-full border-collapse text-left text-[13px] leading-[20px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[12px] leading-[18px] text-[var(--text-muted)]">
                <th scope="col" className="py-2 pr-3 font-medium">
                  业务模块
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  当前状态
                </th>
                <th scope="col" className="py-2 font-medium">
                  说明
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {moduleRows.map((row) => (
                <tr key={row.name}>
                  <td className="py-3 pr-3 font-medium text-[var(--text-primary)]">
                    {row.name}
                  </td>
                  <td className="py-3 pr-3">
                    <StatusBadge variant={row.badgeVariant}>
                      {row.badgeLabel}
                    </StatusBadge>
                  </td>
                  <td className="py-3 text-[var(--text-secondary)]">
                    {row.note}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <details className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-4 py-3">
        <summary className="cursor-pointer text-[13px] leading-[18px] font-medium text-[var(--text-secondary)]">
          展开高级系统组件诊断（仅供研发运维排查）
        </summary>
        <div className="mt-4">
          <AdvancedDiagnostics
            registry={registry}
            isLoading={registryQuery.isLoading}
            isError={registryQuery.isError}
            error={registryQuery.error}
            isFetching={registryQuery.isFetching}
            onRefresh={() => {
              void registryQuery.refetch();
            }}
          />
        </div>
      </details>
    </>
  );
}
