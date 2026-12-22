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

export function fetchProviderStatus(): Promise<ProviderStatusResponse> {
  return apiFetch<ProviderStatusResponse>(
    "/api/platform-packages/providers/status",
  );
}
