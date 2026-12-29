import { apiFetch } from "@/lib/api-client";

export type EndpointAvailabilityValue =
  | "verified"
  | "config-gated"
  | "degraded"
  | "empty"
  | "untested"
  | "disabled";

export type EndpointAvailability = Readonly<{
  endpoint_type: string;
  availability: EndpointAvailabilityValue;
  missing_configuration: string[];
  last_test_status: string | null;
  last_test_at: string | null;
  last_records_count: number | null;
  last_error_message: string | null;
  policy_block_reason?: string | null;
  evidence_freshness?: "fresh" | "stale" | null;
}>;

export type ProviderStatusResponse = Readonly<{
  catalog_digest: string;
  endpoints: EndpointAvailability[];
}>;

export type TelemetryHeroKpis = Readonly<{
  today_total_calls: number;
  succeeded_count: number;
  failed_count: number;
  cached_or_skipped_count: number;
  quota_usage_pct: number;
  daily_call_cap: number;
  today_cost_usd: number;
  daily_cost_cap_usd: number;
  avg_cost_usd: number;
  hourly_sparkline: number[];
}>;

export type TelemetryHeatmapCell = Readonly<{
  row_index: number;
  col_index: number;
  row_label: string;
  col_label: string;
  calls: number;
  cost_usd: number;
  level: 0 | 1 | 2 | 3 | 4;
}>;

export type ChannelHealthSlot = Readonly<{
  slot_index: number;
  slot_label: string;
  status: "idle" | "healthy" | "warning" | "error";
  calls: number;
  succeeded: number;
  failed: number;
  avg_latency_ms: number | null;
}>;

export type ChannelHealthRow = Readonly<{
  channel_key: string;
  label: string;
  provider: string;
  platform: string;
  success_rate_pct: number | null;
  total_calls: number;
  slots: ChannelHealthSlot[];
}>;

export type ProviderDistributionRow = Readonly<{
  provider: string;
  label: string;
  calls: number;
  calls_pct: number;
  cost_usd: number;
  cost_pct: number;
  color_token: string;
}>;

export type TelemetryEventRow = Readonly<{
  id: string;
  created_at: string;
  provider: string;
  platform: string | null;
  operation: string;
  operation_label?: string | null;
  succeeded: boolean;
  http_status: number | null;
  status_detail?: string | null;
  latency_ms: number | null;
  cost_usd: number;
  error_code: string | null;
}>;

export type TikHubDirectTelemetry = Readonly<{
  total_calls: number;
  succeeded_calls: number;
  failed_calls: number;
  success_rate_pct: number | null;
  avg_latency_ms: number | null;
  total_cost_usd: number;
}>;

export type MonidTikHubProxyTelemetry = Readonly<{
  total_calls: number;
  succeeded_calls: number;
  failed_calls: number;
  direct_402_fallback_count: number;
  avg_latency_ms: number | null;
  total_cost_usd: number;
  max_cost_per_call_usd: number;
}>;

export type SourcesTelemetryResponse = Readonly<{
  workspace_id: string;
  window_days: number;
  generated_at: string;
  tikhub_transport_mode?: string;
  tikhub_transport_label?: string;
  tikhub_direct?: TikHubDirectTelemetry;
  monid_tikhub_proxy?: MonidTikHubProxyTelemetry;
  hero_kpis: TelemetryHeroKpis;
  usage_heatmap: TelemetryHeatmapCell[];
  channel_health_timeline: ChannelHealthRow[];
  provider_distribution: ProviderDistributionRow[];
  recent_events: TelemetryEventRow[];
}>;

export function fetchProviderStatus(): Promise<ProviderStatusResponse> {
  return apiFetch<ProviderStatusResponse>(
    "/api/platform-packages/providers/status",
  );
}

export function fetchSourcesTelemetry(
  windowDays = 7,
  eventsLimit = 30,
): Promise<SourcesTelemetryResponse> {
  const safeWindow = Math.max(1, Math.min(30, Math.round(windowDays)));
  const safeLimit = Math.max(1, Math.min(100, Math.round(eventsLimit)));
  const params = new URLSearchParams({
    window_days: String(safeWindow),
    events_limit: String(safeLimit),
  });
  return apiFetch<SourcesTelemetryResponse>(
    `/api/trend-workbench/sources/telemetry?${params.toString()}`,
  );
}
