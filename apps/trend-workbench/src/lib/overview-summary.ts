import type { MetricTileProps } from "./metric-display";

export type OverviewProviderEndpoint = Readonly<{
  endpoint_type: string;
  availability:
    | "verified"
    | "config-gated"
    | "degraded"
    | "empty"
    | "untested"
    | "disabled";
  evidence_freshness?: "fresh" | "stale" | null;
}>;

export type OverviewMetaInput = Readonly<{
  locales: ReadonlyArray<unknown>;
  platforms: ReadonlyArray<unknown>;
  category_lines: ReadonlyArray<unknown>;
  default_top_n: number;
  auto_update_interval_hours: number;
}>;

export type OverviewItemInput = Readonly<{
  id: string;
  keyword: string;
  platform: string;
  locale: string;
  category_line: string;
  status: string;
  heat_score: number;
  heat_delta: number | null;
  last_collected_at: string | null;
}>;

export type ProviderSummary = Readonly<{
  total: number;
  verifiedFresh: number;
  verifiedStale: number;
  configGated: number;
  degraded: number;
  empty: number;
  untested: number;
  disabled: number;
}>;

export function summarizeProviders(
  endpoints: readonly OverviewProviderEndpoint[],
): ProviderSummary {
  let verifiedFresh = 0;
  let verifiedStale = 0;
  let configGated = 0;
  let degraded = 0;
  let empty = 0;
  let untested = 0;
  let disabled = 0;

  for (const endpoint of endpoints) {
    switch (endpoint.availability) {
      case "verified":
        if (endpoint.evidence_freshness === "stale") verifiedStale += 1;
        else verifiedFresh += 1;
        break;
      case "config-gated":
        configGated += 1;
        break;
      case "degraded":
        degraded += 1;
        break;
      case "empty":
        empty += 1;
        break;
      case "untested":
        untested += 1;
        break;
      case "disabled":
        disabled += 1;
        break;
      default:
        break;
    }
  }

  return {
    total: endpoints.length,
    verifiedFresh,
    verifiedStale,
    configGated,
    degraded,
    empty,
    untested,
    disabled,
  };
}

export function formatHeatDelta(delta: number | null | undefined): string {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) {
    return "未测";
  }
  const rounded = Number.isInteger(delta) ? String(delta) : delta.toFixed(1);
  return delta > 0 ? `+${rounded}` : rounded;
}

export function buildOverviewMetricTiles(input: {
  meta: OverviewMetaInput;
  totalItems: number;
  items: readonly OverviewItemInput[];
  providers: readonly OverviewProviderEndpoint[];
}): MetricTileProps[] {
  const { meta, totalItems, items, providers } = input;
  const returnedCount = items.length;
  const defaultTopN = meta.default_top_n > 0 ? meta.default_top_n : 20;
  const providerSummary = summarizeProviders(providers);
  const monitoredCount = items.filter(
    (item) => item.status === "monitored",
  ).length;

  const finiteHeat = items
    .map((item) => item.heat_score)
    .filter((score) => typeof score === "number" && Number.isFinite(score));
  const highestHeat =
    finiteHeat.length > 0 ? Math.max(...finiteHeat) : null;

  let providerStatus: MetricTileProps["status"] = "limited";
  if (providerSummary.total === 0) {
    providerStatus = "not_built";
  } else if (
    providerSummary.verifiedFresh === 0 &&
    providerSummary.configGated > 0
  ) {
    providerStatus = "pending_quota";
  } else if (providerSummary.degraded > 0) {
    providerStatus = "limited";
  } else if (providerSummary.verifiedFresh === providerSummary.total) {
    providerStatus = "live";
  }

  const listSampleStatus: MetricTileProps["status"] =
    returnedCount === 0
      ? "insufficient_sample"
      : returnedCount < defaultTopN
        ? "insufficient_sample"
        : "limited";

  const highestHeatStatus: MetricTileProps["status"] =
    highestHeat === null
      ? "unevaluated"
      : returnedCount < defaultTopN
        ? "insufficient_sample"
        : "limited";

  return [
    {
      label: "已监测话题条目",
      numerator: totalItems,
      unit: "条",
      window: "当前工作区快照",
      samplingLayer: "offline_fixture",
      sampleN: returnedCount,
      minN: defaultTopN,
      status: listSampleStatus,
      target: `默认 Top N = ${defaultTopN}；自动更新间隔 ${meta.auto_update_interval_hours} 小时；离线夹具不代表全网热度`,
      provenance: "offline_fixture",
      basis: "按 /api/topic-radar/items?limit=20 返回的 total 计数",
      observedAt: "当前读取",
    },
    {
      label: "语种 / 平台覆盖口径",
      numerator: meta.locales.length,
      denominator: meta.platforms.length,
      unit: "语种 / 平台",
      window: "元数据静态口径",
      samplingLayer: "offline_fixture",
      sampleN: meta.locales.length,
      minN: 1,
      status: "limited",
      target: `${meta.locales.length} 语种 × ${meta.category_lines.length} 品类线 × ${meta.platforms.length} 平台；原生语种不做机翻`,
      provenance: "offline_fixture",
      basis: "读取 /api/topic-radar/meta 语种与平台选项数量",
      observedAt: "当前读取",
    },
    {
      label: "数据源实测验证端点",
      numerator: providerSummary.verifiedFresh,
      denominator: providerSummary.total,
      unit: "个端点",
      window: "TTL 14 天实测窗",
      samplingLayer: "derived",
      sampleN: providerSummary.total,
      minN: 1,
      status: providerStatus,
      target: `config-gated ${providerSummary.configGated} 个；degraded ${providerSummary.degraded} 个；untested ${providerSummary.untested} 个；disabled ${providerSummary.disabled} 个`,
      provenance: "live",
      basis: "仅将 availability=verified 且 evidence_freshness=fresh 计入分子",
      observedAt: "当前读取",
    },
    {
      label: "重点监测话题（monitored）",
      numerator: monitoredCount,
      denominator: returnedCount,
      unit: "条 / 当前页",
      window: "当前返回列表",
      samplingLayer: "offline_fixture",
      sampleN: returnedCount,
      minN: defaultTopN,
      status: listSampleStatus,
      target: "状态为 monitored 的条目占比口径（仅统计当前页返回条目）",
      provenance: "offline_fixture",
      basis: "按 status=monitored 过滤当前页条目",
      observedAt: "当前读取",
    },
    {
      label: "最高热度（heat_score）",
      numerator: highestHeat,
      unit: "分",
      window: "最近一次离线采集",
      samplingLayer: "offline_fixture",
      sampleN: returnedCount,
      minN: defaultTopN,
      status: highestHeatStatus,
      target: "三平台对数归一化 0-100；heat_delta 缺失时显示未测",
      provenance: "offline_fixture",
      basis: "当前页 heat_score 最大值，不代表全网真实热度",
      observedAt: "当前读取",
    },
  ];
}
