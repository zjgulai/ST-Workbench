"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Database,
  Download,
  Eye,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import {
  downloadSourcesRegistryExport,
  fetchSourcesRegistry,
  probeSourceBalances,
  type Phase2LiveEngines,
  type SourcesCapabilityGroup,
  type SourcesCollector,
  type SourcesDecisionContractEntry,
  type SourcesRuntimeGate,
} from "@/lib/api/trend-workbench";
import { getErrorMessage, mapApiErrorToD10State } from "@/lib/api-client";
import {
  buildSourcesMetricTiles,
  filterSourcesCapabilityGroups,
  formatActiveTopicProviderLabel,
  formatCount,
  getLiveEngineStateTone,
  getSourcesExternalStateTone,
  getSourcesPartitionOptions,
  getSourcesStateMeta,
} from "@/lib/trend-workbench";
import {
  formatEngineBalanceText,
  formatQuotaUsage,
  formatUsdAmount,
} from "@/lib/topic-radar-phase2";
import { PageHeader } from "@/components/ui/page-header";
import { BoundaryStrip } from "@/components/ui/boundary-strip";
import { InlineMetricSummary } from "@/components/ui/inline-metric-summary";
import { HorizontalTabs } from "@/components/ui/horizontal-tabs";
import { SelectField } from "@/components/ui/form-controls";
import { InputField } from "@/components/ui/input-field";
import { OverlayPanel } from "@/components/ui/overlay-panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { D10StateBoundary } from "@/components/ui/d10-state-boundary";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function formatByteSize(byteLength: number): string {
  if (!Number.isFinite(byteLength) || byteLength < 0) return "未测";
  if (byteLength < 1024) return `${byteLength} B`;
  if (byteLength < 1024 * 1024) return `${(byteLength / 1024).toFixed(1)} KB`;
  return `${(byteLength / (1024 * 1024)).toFixed(1)} MB`;
}

function formatPercentNumber(value: number): string {
  if (!Number.isFinite(value)) return "未测";
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded)
    ? `${rounded.toFixed(0)}%`
    : `${rounded.toFixed(1)}%`;
}

function snapshotValueText(value: unknown): string {
  if (value === null || value === undefined) return "未测";
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value === "number") return formatCount(value);
  if (typeof value === "string") {
    return value.trim().length > 0 ? value.trim() : "未测";
  }
  if (Array.isArray(value)) {
    const parts = value
      .map((entry) => snapshotValueText(entry))
      .filter((entry) => entry.length > 0);
    return parts.length > 0 ? parts.join("、") : "未测";
  }
  try {
    return JSON.stringify(value) ?? "未测";
  } catch {
    return "未测";
  }
}

function formatSnapshotEntry(key: string, value: unknown): string {
  if (key === "ready" && typeof value === "boolean") {
    return value ? "已就绪" : "未就绪";
  }
  if (key.toLowerCase().includes("pct") && typeof value === "number") {
    return formatPercentNumber(value);
  }
  return snapshotValueText(value);
}

function readSnapshotField(
  pkg: Record<string, unknown>,
  keys: readonly string[],
): unknown {
  for (const key of keys) {
    if (Object.hasOwn(pkg, key)) {
      const value = pkg[key];
      if (value !== null && value !== undefined) return value;
    }
  }
  return undefined;
}

function buildSnapshotSummaryBadges(
  pkg: Record<string, unknown> | undefined,
): string[] {
  if (!pkg || Object.keys(pkg).length === 0) return [];
  const badges: string[] = [];
  const ready = readSnapshotField(pkg, ["ready"]);
  if (typeof ready === "boolean") {
    badges.push(ready ? "快照已就绪" : "快照未就绪");
  }
  const volume = readSnapshotField(pkg, ["volume_id", "id", "title", "name"]);
  if (volume !== undefined) {
    badges.push(`快照卷 ${snapshotValueText(volume)}`);
  }
  const videos = toFiniteNumber(
    readSnapshotField(pkg, [
      "videos_count",
      "n_videos",
      "videos",
      "total_videos",
      "sample_videos",
    ]),
  );
  if (videos !== null) {
    badges.push(`视频 ${formatCount(videos)} 条`);
  }
  const skewPct = toFiniteNumber(
    readSnapshotField(pkg, [
      "seasonality_skew_pct",
      "halloween_share_pct",
      "halloween_skew_pct",
    ]),
  );
  if (skewPct !== null) {
    badges.push(`节点偏态 ${formatPercentNumber(skewPct)}`);
  } else {
    const skewShare = toFiniteNumber(
      readSnapshotField(pkg, ["seasonality_skew", "halloween_share"]),
    );
    if (skewShare !== null) {
      const pct = skewShare <= 1 ? skewShare * 100 : skewShare;
      badges.push(`节点偏态 ${formatPercentNumber(pct)}`);
    }
  }
  const deduplicated = toFiniteNumber(
    readSnapshotField(pkg, [
      "deduplicated_records",
      "canonical_records",
      "records_count",
    ]),
  );
  if (deduplicated !== null) {
    badges.push(`去重记录 ${formatCount(deduplicated)} 条`);
  }
  const metricRows = toFiniteNumber(readSnapshotField(pkg, ["metric_rows"]));
  if (metricRows !== null) {
    badges.push(`metric_rows=${formatCount(metricRows)}`);
  }
  const methodologyGate = readSnapshotField(pkg, [
    "methodology_gate",
    "g7_status",
    "gate_label",
  ]);
  if (methodologyGate !== undefined) {
    badges.push(`门禁 ${snapshotValueText(methodologyGate)}`);
  }
  const sourceState = readSnapshotField(pkg, ["source_state"]);
  if (sourceState !== undefined) {
    badges.push(`快照状态 ${snapshotValueText(sourceState)}`);
  }
  return badges;
}

type RuntimeGateSummary = Readonly<{
  networkMode: string;
  allowedCount: number | null;
  totalCount: number | null;
  snapshotReady: number | null;
  snapshotTotal: number | null;
  policyBlocked: number | null;
  httpGrants: number | null;
}>;

function resolveRuntimeGateSummary(
  gate: SourcesRuntimeGate | undefined,
): RuntimeGateSummary {
  if (!gate) {
    return {
      networkMode: "未测",
      allowedCount: null,
      totalCount: null,
      snapshotReady: null,
      snapshotTotal: null,
      policyBlocked: null,
      httpGrants: null,
    };
  }
  const networkMode = (gate.network_mode ?? "").trim() || "未测";
  const total = toFiniteNumber(gate.total_collectors);
  const offline = toFiniteNumber(gate.offline_collectors_count) ?? 0;
  const providerApi = toFiniteNumber(gate.provider_api_collectors_count) ?? 0;
  const guardedHttp = toFiniteNumber(gate.guarded_http_collectors_count) ?? 0;
  const explicitAllowed = toFiniteNumber(gate.allowed_collectors_count);
  const allowedCount =
    explicitAllowed ??
    (networkMode === "restricted"
      ? offline + providerApi + guardedHttp
      : networkMode === "offline"
        ? offline
        : null);

  const volumeList = Array.isArray(gate.snapshot_volumes)
    ? gate.snapshot_volumes
    : [];
  const snapshotReady =
    toFiniteNumber(gate.snapshot_volumes_ready_count) ??
    (volumeList.length > 0
      ? volumeList.filter((volume) => volume.ready === true).length
      : null);
  const snapshotTotal =
    toFiniteNumber(gate.snapshot_volumes_total_count) ??
    (volumeList.length > 0 ? volumeList.length : null) ??
    2;
  const policyBlocked =
    toFiniteNumber(gate.policy_blocked_collectors_count) ??
    toFiniteNumber(gate.unsupported_collectors_count);
  const httpGrants = toFiniteNumber(gate.http_grants_count);

  return {
    networkMode,
    allowedCount,
    totalCount: total,
    snapshotReady,
    snapshotTotal,
    policyBlocked,
    httpGrants,
  };
}

function resolveCollectorEnvStatuses(
  collector: SourcesCollector,
): Array<{ name: string; configured: boolean }> {
  const hasName = (name: string): boolean => name.trim().length > 0;
  if (collector.env_var_statuses && collector.env_var_statuses.length > 0) {
    const fromStatuses = collector.env_var_statuses
      .filter((item) => typeof item.name === "string" && hasName(item.name))
      .map((item) => ({
        name: item.name,
        configured: Boolean(item.is_configured),
      }));
    if (fromStatuses.length > 0) return fromStatuses;
  }
  const required = (collector.required_env_vars ?? []).filter(
    (name) => typeof name === "string" && hasName(name),
  );
  if (required.length > 0) {
    return required.map((name) => ({
      name,
      configured: Boolean(collector.is_configured),
    }));
  }
  const missing = (collector.missing_env_vars ?? []).filter(
    (name) => typeof name === "string" && hasName(name),
  );
  if (missing.length > 0) {
    return missing.map((name) => ({ name, configured: false }));
  }
  return [];
}

const DECISION_EXTERNAL_STATES = ["实网可用", "受限可用", "未建设或异常"] as const;

type DecisionExternalState = (typeof DECISION_EXTERNAL_STATES)[number];

type DecisionFallback = Readonly<{
  summary: string;
  businessPermission: string;
  allowedDecisions: readonly string[];
  requiredGuardrail: string;
  prohibitedActions: readonly string[];
}>;

const DECISION_FALLBACKS: Readonly<Record<DecisionExternalState, DecisionFallback>> = {
  实网可用: {
    summary: "实网探针实测通过且证据未过期，可进入正式内容拍板流程。",
    businessPermission: "允许将实网证据用于趋势立项、选题简报与发布排期拍板。",
    allowedDecisions: [
      "立项并排期内容制作",
      "引用为高置信趋势证据",
      "交由人工复核后进入草稿环节",
    ],
    requiredGuardrail:
      "必须同时展示观测时间、样本量 min_n 与来源链路，超过 14 天 TTL 必须降级为受限样本。",
    prohibitedActions: [
      "绕过人工拍板直接外发",
      "伪造未采集到的实网数值",
    ],
  },
  受限可用: {
    summary: "仅限离线夹具、历史快照或受限出口样本，只可作为侧证与假设来源。",
    businessPermission:
      "仅允许用于受控假设探索与内部选题参考，不得宣称为实网全量真相。",
    allowedDecisions: [
      "登记待验证假设",
      "作为选题灵感补充",
      "注明样本边界后生成内部草稿",
    ],
    requiredGuardrail:
      "必须显式标注离线夹具或本地快照、样本口径与节点偏态，严禁外推为全网比例。",
    prohibitedActions: [
      "宣称全网绝对趋势真相",
      "将受限样本包装为已验证实网结论",
      "跨框架或跨平台累加比率",
    ],
  },
  未建设或异常: {
    summary: "该能力尚未建设或当前异常，仅作为能力缺口登记，不具备拍板条件。",
    businessPermission:
      "不具备业务拍板资格，仅允许登记缺口、切换可用替代源或申请配额解锁。",
    allowedDecisions: [
      "登记能力缺口与建设排期",
      "切换至已可用数据源",
      "按解锁条件申请密钥或域名授权",
    ],
    requiredGuardrail:
      "必须展示未建设或异常状态与阻断原因，禁止展示伪造指标或点击必败的采集按钮。",
    prohibitedActions: [
      "将未建设或异常能力标记为已验证",
      "绕过策略封锁重复尝试受禁采集器",
    ],
  },
};

type ResolvedDecisionContract = Readonly<{
  externalState: DecisionExternalState;
  summary: string;
  businessPermission: string;
  allowedDecisions: readonly string[];
  requiredGuardrail: string;
  prohibitedActions: readonly string[];
}>;

function resolveDecisionContract(
  contract: readonly SourcesDecisionContractEntry[] | undefined,
): ResolvedDecisionContract[] {
  return DECISION_EXTERNAL_STATES.map((externalState) => {
    const fallback = DECISION_FALLBACKS[externalState];
    const matched = (contract ?? []).find(
      (entry) => (entry.external_state ?? "").trim() === externalState,
    );
    const allowed = (matched?.allowed_decisions ?? []).filter(
      (item) => typeof item === "string" && item.trim().length > 0,
    );
    const prohibited = (matched?.prohibited_actions ?? []).filter(
      (item) => typeof item === "string" && item.trim().length > 0,
    );
    return {
      externalState,
      summary: matched?.summary?.trim() || fallback.summary,
      businessPermission:
        matched?.business_permission?.trim() || fallback.businessPermission,
      allowedDecisions:
        allowed.length > 0 ? allowed : fallback.allowedDecisions,
      requiredGuardrail:
        matched?.required_guardrail?.trim() || fallback.requiredGuardrail,
      prohibitedActions:
        prohibited.length > 0 ? prohibited : fallback.prohibitedActions,
    };
  });
}

export function SourcesWorkbench() {
  const [activeTab, setActiveTab] = useState<string>("all");
  const [policyPartition, setPolicyPartition] = useState<string>("all");
  const [queryInput, setQueryInput] = useState<string>("");
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [exporting, setExporting] = useState<boolean>(false);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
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
  const liveEngines = phase2Engines?.engines ?? [];
  const allGroups = useMemo<SourcesCapabilityGroup[]>(
    () => registry?.capability_groups ?? [],
    [registry],
  );
  const metricTiles = useMemo(
    () => buildSourcesMetricTiles(registry),
    [registry],
  );
  const partitionOptions = useMemo(
    () => [
      { value: "all", label: "全部分区" },
      ...getSourcesPartitionOptions(allGroups),
    ],
    [allGroups],
  );
  const baseFilteredGroups = useMemo(
    () =>
      filterSourcesCapabilityGroups(allGroups, {
        tab: "all",
        policyPartition,
        query: queryInput,
      }),
    [allGroups, policyPartition, queryInput],
  );
  const tabItems = useMemo(
    () => [
      {
        id: "all",
        label: "全部能力分组",
        count: baseFilteredGroups.length,
      },
      {
        id: "available_fixture",
        label: "当前可用与夹具",
        count: filterSourcesCapabilityGroups(baseFilteredGroups, {
          tab: "available_fixture",
        }).length,
      },
      {
        id: "restricted_snapshot",
        label: "受限与历史快照",
        count: filterSourcesCapabilityGroups(baseFilteredGroups, {
          tab: "restricted_snapshot",
        }).length,
      },
      {
        id: "disabled_unbuilt",
        label: "结构性禁用与未建设",
        count: filterSourcesCapabilityGroups(baseFilteredGroups, {
          tab: "disabled_unbuilt",
        }).length,
      },
    ],
    [baseFilteredGroups],
  );
  const visibleGroups = useMemo(
    () =>
      filterSourcesCapabilityGroups(allGroups, {
        tab: activeTab,
        policyPartition,
        query: queryInput,
      }),
    [allGroups, activeTab, policyPartition, queryInput],
  );
  const selectedGroup = useMemo(
    () => allGroups.find((group) => group.group_id === selectedGroupId) ?? null,
    [allGroups, selectedGroupId],
  );
  const decisionEntries = useMemo(
    () => resolveDecisionContract(registry?.decision_contract),
    [registry],
  );
  const gateSummary = useMemo(
    () => resolveRuntimeGateSummary(registry?.runtime_gate),
    [registry],
  );

  const boundaryItems = useMemo(
    () => [
      {
        label: "COLLECTION_NETWORK_MODE",
        value: gateSummary.networkMode,
        tone:
          gateSummary.networkMode === "restricted"
            ? ("info" as const)
            : ("neutral" as const),
      },
      {
        label: "允许采集器",
        value:
          gateSummary.allowedCount !== null
            ? gateSummary.totalCount !== null
              ? `${formatCount(gateSummary.allowedCount)} / ${formatCount(gateSummary.totalCount)}`
              : formatCount(gateSummary.allowedCount)
            : "未测",
        tone:
          gateSummary.allowedCount !== null && gateSummary.allowedCount > 0
            ? ("info" as const)
            : ("neutral" as const),
      },
      {
        label: "只读快照卷",
        value: `${formatCount(gateSummary.snapshotReady)} / ${formatCount(gateSummary.snapshotTotal)}`,
        tone:
          gateSummary.snapshotReady !== null && gateSummary.snapshotReady > 0
            ? ("info" as const)
            : ("neutral" as const),
      },
      {
        label: "策略封锁采集器",
        value:
          gateSummary.policyBlocked !== null
            ? formatCount(gateSummary.policyBlocked)
            : "未测",
        tone:
          gateSummary.policyBlocked !== null && gateSummary.policyBlocked > 0
            ? ("warning" as const)
            : ("neutral" as const),
      },
      {
        label: "HTTP 域名授权数",
        value:
          gateSummary.httpGrants !== null
            ? formatCount(gateSummary.httpGrants)
            : "未测",
        tone:
          gateSummary.httpGrants !== null && gateSummary.httpGrants > 0
            ? ("info" as const)
            : ("neutral" as const),
      },
    ],
    [gateSummary],
  );

  const officialApiGate = registry?.runtime_gate?.official_api;
  const officialDirectDisabled =
    officialApiGate?.structurally_disabled === true ||
    (officialApiGate !== undefined &&
      !officialApiGate.youtube_live_enabled &&
      !officialApiGate.reddit_live_enabled);

  const isRefreshing = registryQuery.isFetching;
  const hasFilters =
    activeTab !== "all" ||
    policyPartition !== "all" ||
    queryInput.trim().length > 0;
  const activeTabLabel =
    tabItems.find((tab) => tab.id === activeTab)?.label ?? "全部能力分组";
  const activePartitionLabel =
    partitionOptions.find((option) => option.value === policyPartition)?.label ??
    "全部分区";

  function resetFilters(): void {
    setActiveTab("all");
    setPolicyPartition("all");
    setQueryInput("");
  }

  function handleRefresh(): void {
    void registryQuery.refetch();
  }

  async function handleExportRegistry(): Promise<void> {
    setExportError(null);
    setExportFeedback(null);
    setExporting(true);
    try {
      const outcome = await downloadSourcesRegistryExport();
      setExportFeedback(
        `已导出 ${outcome.filename}（${formatByteSize(outcome.byteLength)}）`,
      );
    } catch (error) {
      setExportError(`导出失败：${getErrorMessage(error)}`);
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader
        title="数据源注册表与能力边界台"
        subtitle="集中呈现当前采集网络模式、运行态采集器配额边界、五态能力矩阵、只读快照新鲜度与三态业务拍板契约；默认只读展示，不暴露任何密钥明文，绝不把离线夹具或受限快照包装为实网真相。"
        meta={
          <>
            <StatusBadge
              variant={
                gateSummary.networkMode === "restricted" ? "info" : "neutral"
              }
            >
              COLLECTION_NETWORK_MODE：{gateSummary.networkMode}
            </StatusBadge>
            <StatusBadge variant="neutral">只读注册表 · 零密钥明文</StatusBadge>
            <StatusBadge
              variant={officialDirectDisabled ? "danger" : "neutral"}
            >
              官方直连：{officialDirectDisabled ? "结构性禁用" : "未接入"}
            </StatusBadge>
            <StatusBadge variant="neutral">
              探针生成时间：{registry?.generated_at ?? "未测"}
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
              刷新运行态探针
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleExportRegistry()}
              disabled={exporting}
            >
              <Icon icon={Download} size={14} />
              导出能力清单 (JSON)
            </Button>
          </>
        }
      />

      {exportFeedback ? (
        <p
          role="status"
          className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
        >
          {exportFeedback}
        </p>
      ) : null}

      {exportError ? (
        <p
          role="alert"
          className="rounded-[6px] border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--danger-fg)]"
        >
          {exportError}
        </p>
      ) : null}

      <BoundaryStrip
        items={boundaryItems}
        note="provider_call=false；只读注册表仅展示环境变量名称与布尔配置状态，绝不返回任何密钥明文；离线夹具与受限快照绝不包装为实网真相。"
      />

      <section
        aria-label="实网三引擎配额账本与余额监控"
        className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4"
      >
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="flex items-center gap-2">
            <Icon
              icon={Database}
              size={16}
              className="text-[var(--text-secondary)]"
            />
            <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
              实网三引擎配额账本与余额监控
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              当前生效话题 Provider：
              {formatActiveTopicProviderLabel(
                phase2Engines?.active_topic_provider,
              )}{" "}
              · 账本日期 {phase2Engines?.usage_date ?? "未测"}
            </p>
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
                className={probeMutation.isPending ? "animate-spin" : undefined}
              />
              {probeMutation.isPending ? "正在探针余额" : "刷新上游余额探针"}
            </Button>
          </div>
        </div>
        <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
          每日调用次数与美元消耗来自持久化账本 trend_provider_usage_ledger；余额探针带 5 分钟服务端缓存，不暴露任何密钥与账号隐私。
        </p>

        {probeMutation.isError ? (
          <D10StateBoundary
            state={mapApiErrorToD10State(probeMutation.error)}
            title="上游余额探针读取失败"
            description="若当日调用次数或美元预算已达上限，请等待次日自动恢复或申请额度调整。"
            details={getErrorMessage(probeMutation.error)}
            onRetry={() => probeMutation.mutate()}
          />
        ) : null}

        {probeMutation.isSuccess && probeMutation.data ? (
          <p
            role="status"
            className="rounded-[6px] border border-[var(--success-border)] bg-[var(--success-bg)] px-3 py-2 text-[12px] leading-[18px] text-[var(--success-fg)]"
          >
            已刷新上游余额探针：服务端缓存有效期{" "}
            {probeMutation.data.cache_ttl_seconds} 秒，检查时间{" "}
            {probeMutation.data.checked_at}
          </p>
        ) : null}

        {liveEngines.length === 0 ? (
          <p className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] px-3 py-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
            尚未读取到 Phase 2 实网引擎账本，请点击「刷新运行态探针」重试。
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-3">
            {liveEngines.map((engine) => {
              const stateTone = getLiveEngineStateTone(engine.state);
              const stateLabel = engine.state_label?.trim() || "未测";
              return (
                <article
                  key={engine.provider}
                  data-testid={`live-engine-card-${engine.provider}`}
                  className="flex flex-col gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[14px] leading-[20px] font-semibold text-[var(--text-primary)]">
                      {engine.label || engine.provider}
                    </h3>
                    <StatusBadge variant={stateTone}>{stateLabel}</StatusBadge>
                  </div>
                  <dl className="grid grid-cols-1 gap-1.5 text-[12px] leading-[18px]">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[var(--text-muted)]">今日调用</dt>
                      <dd className="font-mono tabular-nums text-[var(--text-primary)]">
                        今日调用: {formatQuotaUsage(engine.used_calls, engine.daily_call_limit)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[var(--text-muted)]">今日累计美元消耗</dt>
                      <dd className="font-mono tabular-nums text-[var(--text-primary)]">
                        {formatUsdAmount(engine.cost_usd)}
                      </dd>
                    </div>
                    {engine.provider === "monid" ? (
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[var(--text-muted)]">单次限价 / 日预算上限</dt>
                        <dd className="font-mono tabular-nums text-[var(--text-primary)]">
                          {formatUsdAmount(engine.max_cost_per_call_usd)} /{" "}
                          {formatUsdAmount(engine.daily_budget_usd)}
                        </dd>
                      </div>
                    ) : null}
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[var(--text-muted)]">账户可用余额</dt>
                      <dd className="font-mono tabular-nums text-[var(--text-primary)]">
                        {formatEngineBalanceText(engine)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[var(--text-muted)]">密钥状态</dt>
                      <dd className="text-[var(--text-secondary)]">
                        {engine.key_configured ? "已配置" : "未配置"}
                      </dd>
                    </div>
                    {engine.balance_checked_at ? (
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[var(--text-muted)]">余额检查时间</dt>
                        <dd className="font-mono tabular-nums text-[var(--text-secondary)]">
                          {engine.balance_checked_at}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section
        aria-label="数据源注册表核心指标：离线确定性可用采集器、受限可解锁第三方采集器、默认封锁与未建设采集器、实网官方直连流式配额"
        className="flex flex-col gap-2"
      >
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
            核心指标摘要（7 要素 · 4 列）
          </h2>
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            采集器可用边界按运行态探针口径呈现；实网官方直连流式配额未评估时显式展示「未测」。
          </p>
        </div>
        <InlineMetricSummary
          items={metricTiles}
          className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-px"
        />
      </section>

      {registryQuery.isLoading ? (
        <D10StateBoundary
          state="loading"
          title="正在读取数据源注册表与运行态探针"
          description="正在汇总采集器策略分区、只读快照新鲜度与官方直连边界，请稍候。"
        />
      ) : null}

      {registryQuery.isError ? (
        <D10StateBoundary
          state={mapApiErrorToD10State(registryQuery.error)}
          title="数据源注册表读取失败"
          description="数据源注册表与运行态探针读取失败，这不代表没有数据；请检查后端服务或稍后重试。"
          details={getErrorMessage(registryQuery.error)}
          onRetry={() => void registryQuery.refetch()}
        />
      ) : null}

      {registry && !registryQuery.isError && allGroups.length === 0 ? (
        <D10StateBoundary
          state="empty"
          title="当前注册表暂无能力分组"
          description="数据源注册表已返回但未包含任何能力分组，可刷新运行态探针后重试。"
          actionLabel="刷新运行态探针"
          onAction={handleRefresh}
        />
      ) : null}

      {registry && !registryQuery.isError && allGroups.length > 0 ? (
        <section
          aria-label="五态能力边界矩阵"
          className="flex min-w-0 flex-col gap-3"
        >
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="flex items-center gap-2">
              <Icon
                icon={Database}
                size={16}
                className="text-[var(--text-secondary)]"
              />
              <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
                五态能力边界矩阵
              </h2>
            </div>
            <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
              行可点击或按回车打开底层采集器审计抽屉；所有状态与快照口径均来自只读运行态探针。
            </p>
          </div>

          <HorizontalTabs
            tabs={tabItems}
            value={activeTab}
            onChange={setActiveTab}
            ariaLabel="五态能力边界分组筛选"
          />

          <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_240px_auto] sm:items-end">
              <InputField
                label="关键词搜索能力分组与底层采集器"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="搜索能力分组、采集器 ID（如 tikhub_social、instagram_topic_search）或官方 API"
                hint="大小写不敏感，同时匹配分组标题、策略说明、底层采集器与官方直连 API ID"
              />
              <SelectField
                label="策略分区过滤"
                value={policyPartition}
                onChange={setPolicyPartition}
                options={partitionOptions}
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
              当前筛选：分组 {activeTabLabel} · 策略分区 {activePartitionLabel}{" "}
              · 关键词{" "}
              {queryInput.trim().length > 0 ? queryInput.trim() : "未设置"} ·
              命中 {formatCount(visibleGroups.length)} 个能力分组
            </p>
          </div>

          {visibleGroups.length === 0 ? (
            <D10StateBoundary
              state="empty"
              title="当前筛选下暂无匹配的能力分组"
              description="当前标签页、策略分区或关键词组合未命中能力分组，可清空筛选重新查看全部边界。"
              reason={`tab=${activeTab} · policy_partition=${policyPartition} · query=${queryInput.trim() || "未设置"}`}
              actionLabel="清空筛选"
              onAction={resetFilters}
            />
          ) : (
            <div className="overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]">
              <table className="w-full min-w-[1180px] border-collapse text-left text-[12px] leading-[18px]">
                <thead className="bg-[var(--surface-secondary)] text-[var(--text-muted)]">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      能力分组
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      策略分区
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      五态（内部）
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      对外三态
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      样本与新鲜度口径
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      能看到什么
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      看不到什么
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      解锁条件
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      操作
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visibleGroups.map((group) => {
                    const stateMeta = getSourcesStateMeta(group.internal_state);
                    const externalTone = getSourcesExternalStateTone(
                      group.external_state,
                    );
                    const snapshotBadges = buildSnapshotSummaryBadges(
                      group.snapshot_package,
                    );
                    const collectorCount =
                      typeof group.collector_count === "number"
                        ? group.collector_count
                        : (group.collectors?.length ?? 0);
                    const partitionLabel =
                      group.policy_partition_label?.trim() ||
                      partitionOptions.find(
                        (option) => option.value === group.policy_partition,
                      )?.label ||
                      "未测";
                    const officialApis = group.official_direct_apis ?? [];
                    const allOfficialDisabled =
                      officialApis.length > 0 &&
                      officialApis.every((api) => !api.transport_enabled);
                    const anyOfficialEnabled = officialApis.some(
                      (api) => api.transport_enabled,
                    );
                    const breakdownEntries = group.state_breakdown
                      ? Object.entries(group.state_breakdown)
                      : [];

                    return (
                      <tr
                        key={group.group_id}
                        data-testid={`sources-group-row-${group.group_id}`}
                        tabIndex={0}
                        onClick={() => setSelectedGroupId(group.group_id)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setSelectedGroupId(group.group_id);
                          }
                        }}
                        className="cursor-pointer border-t border-[var(--border-hairline)] align-top transition-colors duration-[120ms] hover:bg-[var(--surface-secondary)] focus-visible:bg-[var(--surface-secondary)]"
                      >
                        <td className="px-3 py-3 align-top">
                          <p className="text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                            {group.title || "未测"}
                          </p>
                          <p className="mt-1 font-mono text-[12px] leading-[18px] text-[var(--text-muted)]">
                            {group.group_id || "未测"} ·{" "}
                            {formatCount(collectorCount)} 个采集器
                          </p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            {group.endpoint_mapping_count !== undefined ? (
                              <StatusBadge variant="numeric">
                                接口映射{" "}
                                {formatCount(group.endpoint_mapping_count)} 个
                              </StatusBadge>
                            ) : null}
                            {group.key_configured !== undefined ? (
                              <StatusBadge
                                variant={
                                  group.key_configured ? "success" : "neutral"
                                }
                              >
                                密钥
                                {group.key_configured ? "已配置" : "未配置"}
                              </StatusBadge>
                            ) : null}
                            {allOfficialDisabled ? (
                              <StatusBadge variant="danger">
                                官方直连已禁用
                              </StatusBadge>
                            ) : anyOfficialEnabled ? (
                              <StatusBadge variant="success">
                                官方直连已启用
                              </StatusBadge>
                            ) : null}
                          </div>
                          {officialApis.length > 0 ? (
                            <p className="mt-1 font-mono text-[12px] leading-[18px] text-[var(--text-muted)]">
                              官方 API：
                              {officialApis.map((api) => api.id).join(" / ")}
                            </p>
                          ) : null}
                          {breakdownEntries.length > 0 ? (
                            <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                              状态拆分：
                              {breakdownEntries
                                .map(
                                  ([stateKey, count]) =>
                                    `${stateKey} ${formatCount(count)}`,
                                )
                                .join(" / ")}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-3 py-3 align-top">
                          <p className="font-mono text-[12px] leading-[18px] text-[var(--text-primary)]">
                            {group.policy_partition || "未测"}
                          </p>
                          <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
                            {partitionLabel}
                          </p>
                        </td>
                        <td className="px-3 py-3 align-top">
                          <StatusBadge variant={stateMeta.tone}>
                            {stateMeta.label}
                          </StatusBadge>
                        </td>
                        <td className="px-3 py-3 align-top">
                          <StatusBadge variant={externalTone}>
                            {group.external_state || "未测"}
                          </StatusBadge>
                        </td>
                        <td className="px-3 py-3 align-top">
                          <p className="text-[var(--text-primary)]">
                            {group.sample_freshness_label || "未测"}
                          </p>
                          {snapshotBadges.length > 0 ? (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1">
                              {snapshotBadges.map((badge) => (
                                <StatusBadge key={badge} variant="neutral">
                                  {badge}
                                </StatusBadge>
                              ))}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-3 py-3 align-top text-[var(--text-secondary)]">
                          {group.what_we_see || "未测"}
                        </td>
                        <td className="px-3 py-3 align-top text-[var(--text-secondary)]">
                          {group.what_we_cannot_see || "未测"}
                        </td>
                        <td className="px-3 py-3 align-top text-[var(--text-secondary)]">
                          {group.unlock_requirement || "未测"}
                        </td>
                        <td className="px-3 py-3 align-top">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedGroupId(group.group_id);
                            }}
                          >
                            <Icon icon={Eye} size={14} />
                            查看底层采集器
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      <section
        aria-label="三态业务拍板权限契约"
        className="flex flex-col gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-4"
      >
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="flex items-center gap-2">
            <Icon
              icon={ShieldCheck}
              size={16}
              className="text-[var(--text-secondary)]"
            />
            <h2 className="text-[15px] leading-[22px] font-semibold text-[var(--text-primary)]">
              三态业务拍板权限契约
            </h2>
          </div>
          <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
            按对外三态约束可拍板范围、硬性护栏与禁止动作，机器仅提供证据，最终拍板归人工。
          </p>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {decisionEntries.map((entry) => (
            <article
              key={entry.externalState}
              className="flex flex-col gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  variant={getSourcesExternalStateTone(entry.externalState)}
                >
                  {entry.externalState}
                </StatusBadge>
              </div>
              <p className="text-[13px] leading-[20px] text-[var(--text-primary)]">
                {entry.summary}
              </p>
              <div className="flex flex-col gap-1">
                <h3 className="text-[12px] leading-[18px] font-semibold text-[var(--text-secondary)]">
                  业务拍板权限
                </h3>
                <p className="text-[12px] leading-[18px] text-[var(--text-primary)]">
                  {entry.businessPermission}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <h3 className="text-[12px] leading-[18px] font-semibold text-[var(--text-secondary)]">
                  允许拍板动作
                </h3>
                <ul className="list-disc pl-4 text-[12px] leading-[18px] text-[var(--text-secondary)]">
                  {entry.allowedDecisions.map((item, index) => (
                    <li key={`${entry.externalState}-allowed-${index}`}>
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex flex-col gap-1">
                <h3 className="text-[12px] leading-[18px] font-semibold text-[var(--text-secondary)]">
                  硬性护栏
                </h3>
                <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                  {entry.requiredGuardrail}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <h3 className="text-[12px] leading-[18px] font-semibold text-[var(--text-secondary)]">
                  禁止动作
                </h3>
                <ul className="list-disc pl-4 text-[12px] leading-[18px] text-[var(--danger-fg)]">
                  {entry.prohibitedActions.map((item, index) => (
                    <li key={`${entry.externalState}-prohibited-${index}`}>
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          ))}
        </div>
      </section>

      <OverlayPanel
        open={selectedGroup !== null}
        onClose={() => setSelectedGroupId(null)}
        title={
          selectedGroup
            ? `底层采集器审计：${selectedGroup.title}`
            : "底层采集器审计"
        }
        description={
          selectedGroup
            ? `分组标识 ${selectedGroup.group_id} · 策略分区 ${selectedGroup.policy_partition}${
                selectedGroup.policy_partition_label
                  ? `（${selectedGroup.policy_partition_label}）`
                  : ""
              }`
            : undefined
        }
        side
        widthClassName="max-w-[680px]"
      >
        {selectedGroup ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge
                variant={getSourcesStateMeta(selectedGroup.internal_state).tone}
              >
                {getSourcesStateMeta(selectedGroup.internal_state).label}
              </StatusBadge>
              <StatusBadge
                variant={getSourcesExternalStateTone(
                  selectedGroup.external_state,
                )}
              >
                {selectedGroup.external_state || "未测"}
              </StatusBadge>
              <StatusBadge variant="numeric">
                {formatCount(
                  typeof selectedGroup.collector_count === "number"
                    ? selectedGroup.collector_count
                    : (selectedGroup.collectors?.length ?? 0),
                )}{" "}
                个采集器
              </StatusBadge>
              {selectedGroup.endpoint_mapping_count !== undefined ? (
                <StatusBadge variant="numeric">
                  接口映射{" "}
                  {formatCount(selectedGroup.endpoint_mapping_count)} 个
                </StatusBadge>
              ) : null}
              {selectedGroup.key_configured !== undefined ? (
                <StatusBadge
                  variant={selectedGroup.key_configured ? "success" : "neutral"}
                >
                  密钥
                  {selectedGroup.key_configured ? "已配置" : "未配置"}
                </StatusBadge>
              ) : null}
            </div>

            <section className="flex flex-col gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3">
              <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                样本与新鲜度口径
              </h3>
              <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                {selectedGroup.sample_freshness_label || "未测"}
              </p>
            </section>

            <section className="flex flex-col gap-2">
              <div className="flex flex-col gap-1">
                <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  能看到什么
                </h3>
                <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                  {selectedGroup.what_we_see || "未测"}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  看不到什么
                </h3>
                <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                  {selectedGroup.what_we_cannot_see || "未测"}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  解锁条件
                </h3>
                <p className="text-[12px] leading-[18px] text-[var(--text-secondary)]">
                  {selectedGroup.unlock_requirement || "未测"}
                </p>
              </div>
            </section>

            {selectedGroup.snapshot_package &&
            Object.keys(selectedGroup.snapshot_package).length > 0 ? (
              <section className="flex flex-col gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3">
                <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  只读快照卷详情 snapshot_package
                </h3>
                <dl className="grid grid-cols-1 gap-2 text-[12px] leading-[18px] sm:grid-cols-2">
                  {Object.entries(selectedGroup.snapshot_package).map(
                    ([key, value]) => (
                      <div key={key} className="min-w-0">
                        <dt className="break-all font-mono text-[var(--text-muted)]">
                          {key}
                        </dt>
                        <dd className="break-words text-[var(--text-secondary)]">
                          {formatSnapshotEntry(key, value)}
                        </dd>
                      </div>
                    ),
                  )}
                </dl>
              </section>
            ) : null}

            {selectedGroup.official_direct_apis &&
            selectedGroup.official_direct_apis.length > 0 ? (
              <section className="flex flex-col gap-2">
                <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                  官方直连 API 边界 official_direct_apis
                </h3>
                <ul className="flex flex-col gap-2">
                  {selectedGroup.official_direct_apis.map((api) => (
                    <li
                      key={api.id}
                      className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--canvas)] p-3 text-[12px] leading-[18px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[13px] font-medium text-[var(--text-primary)]">
                          {api.id}
                        </span>
                        <StatusBadge
                          variant={
                            api.transport_enabled ? "success" : "danger"
                          }
                        >
                          {api.transport_enabled
                            ? "传输已启用"
                            : "官方直连已禁用"}
                        </StatusBadge>
                      </div>
                      {api.name ? (
                        <p className="text-[var(--text-secondary)]">
                          {api.name}
                        </p>
                      ) : null}
                      {api.block_reason ? (
                        <p className="text-[var(--danger-fg)]">
                          阻断原因：{api.block_reason}
                        </p>
                      ) : null}
                      {api.required_env_vars &&
                      api.required_env_vars.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {api.required_env_vars.map((name) => (
                            <StatusBadge
                              key={name}
                              variant={api.is_configured ? "success" : "neutral"}
                            >
                              {name} {api.is_configured ? "已配置" : "未配置"}
                            </StatusBadge>
                          ))}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section className="flex flex-col gap-2">
              <h3 className="text-[13px] leading-[18px] font-semibold text-[var(--text-primary)]">
                底层采集器清单（{selectedGroup.collectors?.length ?? 0} 个）
              </h3>
              {selectedGroup.collectors && selectedGroup.collectors.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {selectedGroup.collectors.map((collector) => {
                    const envStatuses =
                      resolveCollectorEnvStatuses(collector);
                    return (
                      <li
                        key={collector.collector_id}
                        className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-[13px] leading-[18px] font-medium text-[var(--text-primary)]">
                            {collector.collector_id}
                          </span>
                          <StatusBadge
                            variant={
                              collector.execution_allowed === false
                                ? "danger"
                                : collector.is_configured
                                  ? "success"
                                  : "neutral"
                            }
                          >
                            {collector.execution_allowed === false
                              ? "策略禁止执行"
                              : collector.is_configured
                                ? "已配置"
                                : "未配置"}
                          </StatusBadge>
                        </div>
                        <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                          分区：{collector.partition || "未测"}
                          {collector.policy_partition
                            ? ` · 策略分区：${collector.policy_partition}`
                            : ""}
                          {collector.source
                            ? ` · 来源：${collector.source}`
                            : ""}
                          {collector.kind ? ` · 类型：${collector.kind}` : ""}
                        </p>
                        {collector.blocked_reason ? (
                          <p className="flex items-start gap-1.5 text-[12px] leading-[18px] text-[var(--danger-fg)]">
                            <Icon
                              icon={TriangleAlert}
                              size={14}
                              className="mt-0.5 shrink-0"
                            />
                            <span>阻断原因：{collector.blocked_reason}</span>
                          </p>
                        ) : null}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {envStatuses.length > 0 ? (
                            envStatuses.map((env) => (
                              <StatusBadge
                                key={env.name}
                                variant={env.configured ? "success" : "neutral"}
                              >
                                {env.name}{" "}
                                {env.configured ? "已配置" : "未配置"}
                              </StatusBadge>
                            ))
                          ) : (
                            <StatusBadge
                              variant={
                                collector.is_configured ? "success" : "neutral"
                              }
                            >
                              {collector.is_configured ? "已配置" : "未配置"}
                            </StatusBadge>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                  该能力分组没有登记底层采集器。
                </p>
              )}
            </section>
          </div>
        ) : null}
      </OverlayPanel>
    </>
  );
}
