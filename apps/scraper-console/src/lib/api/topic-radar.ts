import { API_BASE_URL, ApiError, apiFetch } from "@/lib/api/client";
import {
  buildTopicRadarExportPath,
  buildTopicRadarQuery,
  type TopicItemFilters,
} from "@/lib/topic-radar";

export type TopicMetaOption = {
  value: string;
  label: string;
};

export type PlatformMetricSpec = {
  primary: { field: string; unit: string; label: string };
  secondary: { field: string; unit: string; label: string };
  raw_fields: string[];
  normalization_reference: { primary: number; secondary: number };
};

export type TopicRadarMeta = {
  locales: TopicMetaOption[];
  platforms: TopicMetaOption[];
  category_lines: TopicMetaOption[];
  word_types: TopicMetaOption[];
  statuses: TopicMetaOption[];
  metric_specs: Record<string, PlatformMetricSpec>;
  default_top_n: number;
  auto_update_interval_hours: number;
};

export type TopicRadarProfile = {
  id: string;
  workspace_id: string;
  project_id: string | null;
  name: string;
  target_locale: string;
  category_line: string;
  product_name: string;
  audience: string[];
  pain_points: string[];
  scenarios: string[];
  selling_points: string[];
  created_at: string;
  updated_at: string;
};

export type ProfileCreateInput = {
  name: string;
  target_locale: string;
  category_line: string;
  product_name: string;
  audience: string[];
  pain_points: string[];
  scenarios: string[];
  selling_points: string[];
};

export type ExplorationTheme = {
  theme_key: string;
  keyword: string;
  word_type: string;
  dimension: string;
  anchor_type: string;
  anchor: string;
  term: string;
  locale: string;
  category_line: string;
  label: string;
};

export type ExplorationThemesResponse = {
  profile_id: string;
  locale: string;
  category_line: string;
  themes: ExplorationTheme[];
};

export type CollectionRunSummary = {
  task_run_id: string;
  task_id: string;
  source_id: string;
  platform: string;
  keyword: string;
  status: string;
  records_count: number;
  error_message: string | null;
  raw_record_ids: string[];
};

export type SubmissionResponse = {
  runs: CollectionRunSummary[];
  items_created: number;
  items_updated: number;
  items_merged: number;
  items_skipped: number;
  retention_archived: number;
  top_n: number;
  themes_submitted: number | null;
};

export type TopicRadarItem = {
  id: string;
  workspace_id: string;
  profile_id: string | null;
  platform: string;
  locale: string;
  category_line: string;
  word_type: string;
  keyword: string;
  normalized_key: string;
  seed_keyword: string;
  source_type: string;
  status: string;
  auto_update_enabled: boolean;
  top_n: number;
  primary_volume: number;
  primary_unit: string;
  secondary_volume: number;
  secondary_unit: string;
  heat_score: number;
  heat_delta: number | null;
  raw_metrics: Record<string, unknown>;
  last_task_run_id: string | null;
  last_raw_record_id: string | null;
  last_collected_at: string | null;
  next_scheduled_at: string | null;
  last_collection_status: string | null;
  collection_revision: number;
  query_max_results: number;
  created_at: string;
  updated_at: string;
};

export type TopicRadarItemList = {
  items: TopicRadarItem[];
  total: number;
  limit: number;
  offset: number;
};

export type RefreshItemResponse = {
  item: TopicRadarItem;
  run: CollectionRunSummary;
};

export type SchedulerItemResult = {
  item_id: string;
  platform: string;
  locale: string;
  keyword: string;
  status: string;
  heat_delta: number | null;
  task_run_id: string | null;
  error: string | null;
};

export type SchedulerRunResponse = {
  processed: number;
  succeeded: number;
  failed: number;
  results: SchedulerItemResult[];
};

export function fetchTopicRadarMeta(): Promise<TopicRadarMeta> {
  return apiFetch<TopicRadarMeta>("/api/topic-radar/meta");
}

export function fetchTopicRadarProfiles(): Promise<TopicRadarProfile[]> {
  return apiFetch<TopicRadarProfile[]>("/api/topic-radar/profiles");
}

export function createTopicRadarProfile(
  payload: ProfileCreateInput,
): Promise<TopicRadarProfile> {
  return apiFetch<TopicRadarProfile>("/api/topic-radar/profiles", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchExplorationThemes(
  profileId: string,
): Promise<ExplorationThemesResponse> {
  return apiFetch<ExplorationThemesResponse>(
    `/api/topic-radar/profiles/${encodeURIComponent(profileId)}/themes`,
  );
}

export function submitProfileExploration(
  profileId: string,
  payload: {
    platforms: string[];
    theme_keys?: string[];
    themes?: Array<{ keyword: string; word_type: string; dimension?: string }>;
    top_n?: number;
    auto_update_enabled?: boolean;
    max_results?: number;
  },
): Promise<SubmissionResponse> {
  return apiFetch<SubmissionResponse>(
    `/api/topic-radar/profiles/${encodeURIComponent(profileId)}/explore`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export function submitKeywordBatch(payload: {
  keywords: string[];
  platforms: string[];
  locale: string;
  category_line: string;
  word_type?: string;
  profile_id?: string | null;
  top_n?: number;
  auto_update_enabled?: boolean;
  max_results?: number;
}): Promise<SubmissionResponse> {
  return apiFetch<SubmissionResponse>("/api/topic-radar/keywords/batch", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function buildTopicRadarItemsPath(filters: TopicItemFilters): string {
  const query = buildTopicRadarQuery(filters);
  return query ? `/api/topic-radar/items?${query}` : "/api/topic-radar/items";
}

export function fetchTopicRadarItems(
  filters: TopicItemFilters,
): Promise<TopicRadarItemList> {
  return apiFetch<TopicRadarItemList>(buildTopicRadarItemsPath(filters));
}

export function updateTopicRadarItem(
  itemId: string,
  payload: { status?: string; auto_update_enabled?: boolean },
): Promise<TopicRadarItem> {
  return apiFetch<TopicRadarItem>(
    `/api/topic-radar/items/${encodeURIComponent(itemId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export function batchUpdateTopicRadarStatus(
  itemIds: string[],
  status: string,
): Promise<TopicRadarItem[]> {
  return apiFetch<TopicRadarItem[]>("/api/topic-radar/items/status", {
    method: "POST",
    body: JSON.stringify({ item_ids: itemIds, status }),
  });
}

export function batchUpdateTopicRadarAutoUpdate(
  itemIds: string[],
  autoUpdateEnabled: boolean,
): Promise<TopicRadarItem[]> {
  return apiFetch<TopicRadarItem[]>("/api/topic-radar/items/auto-update", {
    method: "POST",
    body: JSON.stringify({
      item_ids: itemIds,
      auto_update_enabled: autoUpdateEnabled,
    }),
  });
}

export function refreshTopicRadarItem(
  itemId: string,
): Promise<RefreshItemResponse> {
  return apiFetch<RefreshItemResponse>(
    `/api/topic-radar/items/${encodeURIComponent(itemId)}/refresh`,
    { method: "POST" },
  );
}

export function runTopicRadarScheduler(
  payload: { force?: boolean; limit?: number } = {},
): Promise<SchedulerRunResponse> {
  return apiFetch<SchedulerRunResponse>("/api/topic-radar/scheduler/run", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export type TopicRadarExportResult = {
  blob: Blob;
  filename: string;
};

export async function downloadTopicRadarExport(
  filters: TopicItemFilters,
  format: "csv" | "json",
): Promise<TopicRadarExportResult> {
  const path = buildTopicRadarExportPath(filters, format);
  const res = await fetch(`${API_BASE_URL}${path}`, {
    credentials: "include",
  });
  if (!res.ok) {
    let message = `API error ${res.status}`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) message = body.detail;
    } catch {
      // 保持默认错误信息
    }
    throw new ApiError(res.status, message);
  }
  const disposition = res.headers.get("Content-Disposition");
  const match = disposition?.match(/filename="?([^";]+)"?/);
  const filename =
    match?.[1] ?? `topic-radar-monitored.${format === "csv" ? "csv" : "json"}`;
  const blob = await res.blob();
  return { blob, filename };
}
