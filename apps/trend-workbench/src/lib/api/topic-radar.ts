import {
  ApiError,
  apiFetch,
  classifyApiStatus,
  resolveApiUrl,
} from "../api-client.ts";

export type TopicMetaOption = Readonly<{
  value: string;
  label: string;
  locale?: string;
  is_core_eu?: boolean;
  short_code?: string;
  auto_collect?: boolean;
}>;

export type PlatformMetricSpec = Readonly<{
  primary: { field: string; unit: string; label: string };
  secondary: { field: string; unit: string; label: string };
  raw_fields: string[];
  normalization_reference?: { primary: number; secondary: number };
}>;

export type PlatformCaliberSpec = Readonly<{
  short_code: string;
  display_name: string;
  primary_caliber: string;
  secondary_caliber: string;
  primary_field: string;
  secondary_field: string;
  collection_mode: string;
  boundary_note: string;
}>;

export type ProductLineMetaEntry = Readonly<{
  value: string;
  label: string;
  priority: string;
  sub_categories: string[];
}>;

export type TopicRadarMeta = Readonly<{
  locales: TopicMetaOption[];
  platforms: TopicMetaOption[];
  category_lines: TopicMetaOption[];
  word_types: TopicMetaOption[];
  statuses: TopicMetaOption[];
  metric_specs: Record<string, PlatformMetricSpec>;
  default_top_n: number;
  auto_update_interval_hours: number;
  scheduler_enabled?: boolean;
  country_codes?: TopicMetaOption[];
  country_locale_map?: Record<string, string>;
  platform_short_codes?: Record<string, string>;
  platform_caliber_specs?: Record<string, PlatformCaliberSpec>;
  tag_types?: TopicMetaOption[];
  stat_calibers?: TopicMetaOption[];
  heat_trends?: TopicMetaOption[];
  relevance_levels?: TopicMetaOption[];
  usage_priorities?: TopicMetaOption[];
  marketing_channels?: TopicMetaOption[];
  applicable_categories?: TopicMetaOption[];
  target_audiences?: TopicMetaOption[];
  standard_excel_columns?: string[];
  excel_sheet_name?: string;
  product_lines?: ProductLineMetaEntry[];
  product_line_values?: string[];
  sub_categories?: string[];
  seo_extension_columns?: string[];
  network_mode?: string;
  effective_network_mode?: string;
  active_topic_provider?: string;
  configured_topic_provider?: string;
  exa_expand_enabled?: boolean;
  exa_expand_hint?: string;
  data_origins?: TopicMetaOption[];
}>;

export type TopicRadarSamplePost = Readonly<{
  id?: string | null;
  title?: string | null;
  author?: string | null;
  url?: string | null;
  like_count?: number | null;
  comment_count?: number | null;
  view_count?: number | null;
  published_at?: string | null;
  co_hashtags?: string[] | null;
}>;

export type LiveVerificationState =
  | "live_with_volume"
  | "live_sample_only"
  | "pending_live";

export type WorkspaceTopicCounts = Readonly<{
  active_total: number;
  retained_count: number;
  pending_candidate_count: number;
  monitored_count: number;
  archived_rejected_count: number;
  live_with_volume_count: number;
  live_sample_only_count: number;
  pending_live_count: number;
  gap_cell_count: number;
  workspace_raw_total?: number;
}>;

export type TopicRadarItem = Readonly<{
  id: string;
  workspace_id: string;
  profile_id: string | null;
  platform: string;
  platform_code?: string | null;
  locale: string;
  category_line: string;
  word_type: string;
  keyword: string;
  hashtag_display?: string | null;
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
  meaning_zh?: string | null;
  heat_trend?: string | null;
  country_code?: string | null;
  stat_caliber?: string | null;
  tag_type?: string | null;
  applicable_categories?: string[];
  target_audiences?: string[];
  relevance_level?: string | null;
  usage_priority?: string | null;
  marketing_channels?: string[];
  owner_name?: string | null;
  previous_primary_volume?: number | null;
  freshness_status?: string | null;
  stale_hours?: number | null;
  manual_maintenance?: boolean;
  data_origin?: string | null;
  live_verification_state?: LiveVerificationState | string | null;
  volume_caliber_note?: string | null;
  sample_posts?: TopicRadarSamplePost[];
  product_line?: string | null;
  sub_scenario?: string | null;
  english_ref?: string | null;
  seo_seed_keyword?: string | null;
  scene_tag?: string | null;
  discovery_track?: string | null;
  source_search_keyword?: string | null;
  source_video_count?: number | null;
  reference_market?: string | null;
  needs_market_variant?: boolean | null;
  created_at: string;
  updated_at: string;
}>;

export type TopicRadarItemList = Readonly<{
  items: TopicRadarItem[];
  total: number;
  limit: number;
  offset: number;
  topic_counts?: WorkspaceTopicCounts | null;
}>;

export type TopicRadarItemFilters = Readonly<{
  locale?: string;
  platform?: string;
  category_line?: string;
  word_type?: string;
  status?: string;
  q?: string;
  profile_id?: string;
  country_code?: string;
  stat_caliber?: string;
  tag_type?: string;
  applicable_category?: string;
  target_audience?: string;
  relevance_level?: string;
  usage_priority?: string;
  marketing_channel?: string;
  heat_trend?: string;
  source_type?: string;
  freshness_status?: string;
  data_origin?: string;
  sort?: string;
  sort_by?: string;
  sort_dir?: "asc" | "desc";
  exclude_rejected?: boolean;
  include_rejected?: boolean;
  limit?: number;
  offset?: number;
  page?: number;
  page_size?: number;
  product_line?: string;
  scene_tag?: string;
  discovery_track?: string;
  needs_market_variant?: boolean;
  reference_market?: string;
  source_search_keyword?: string;
  include_seo_cols?: boolean;
}>;

export type TopicRadarProfile = Readonly<{
  id: string;
  workspace_id: string;
  project_id: string | null;
  name: string;
  target_locale: string;
  country_code?: string | null;
  category_line: string;
  product_line?: string | null;
  sub_category?: string | null;
  product_name: string;
  product_attributes?: string[];
  audience: string[];
  pain_points: string[];
  scenarios: string[];
  selling_points: string[];
  created_at: string;
  updated_at: string;
}>;

export type TopicRadarProfilePayload = Readonly<{
  name: string;
  country_code?: string;
  target_locale?: string;
  category_line: string;
  sub_category?: string;
  product_name: string;
  product_attributes?: string[];
  audience: string[];
  pain_points: string[];
  scenarios: string[];
  selling_points: string[];
  project_id?: string;
}>;

export type ExplorationTheme = Readonly<{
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
}>;

export type ExplorationThemesResponse = Readonly<{
  profile_id: string;
  locale: string;
  category_line: string;
  themes: ExplorationTheme[];
}>;

export type ThemeSelection = Readonly<{
  keyword: string;
  word_type?: string;
  dimension?: string;
  theme_key?: string;
}>;

export type ProfileExplorePayload = Readonly<{
  platforms: string[];
  theme_keys?: string[];
  themes?: ThemeSelection[];
  top_n?: number;
  auto_update_enabled?: boolean;
  max_results?: number;
}>;

export type CollectionRunResponse = Readonly<{
  task_run_id: string;
  task_id: string;
  source_id: string;
  platform: string;
  keyword: string;
  status: string;
  records_count: number;
  error_message: string | null;
  raw_record_ids: string[];
}>;

export type SubmissionResponse = Readonly<{
  runs: CollectionRunResponse[];
  items_created: number;
  items_updated: number;
  items_merged: number;
  items_skipped: number;
  retention_archived: number;
  top_n: number;
  themes_submitted: number | null;
}>;

export type KeywordBatchPayload = Readonly<{
  keywords: string[];
  platforms: string[];
  locale?: string;
  country_code?: string;
  category_line?: string;
  word_type?: string;
  tag_type?: string;
  meaning_zh?: string;
  stat_caliber?: string;
  applicable_categories?: string[];
  target_audiences?: string[];
  relevance_level?: string;
  usage_priority?: string;
  marketing_channels?: string[];
  owner_name?: string;
  status?: string;
  profile_id?: string;
  top_n?: number;
  auto_update_enabled?: boolean;
  max_results?: number;
  product_line?: string;
  sub_scenario?: string;
  english_ref?: string;
  seo_seed_keyword?: string;
}>;

export type McTriageAction = "retain_monitor" | "retain_only" | "exclude";

export type ItemUpdatePayload = Readonly<{
  status?: string;
  auto_update_enabled?: boolean;
  top_n?: number;
  meaning_zh?: string | null;
  heat_trend?: string | null;
  country_code?: string | null;
  stat_caliber?: string | null;
  tag_type?: string | null;
  word_type?: string | null;
  applicable_categories?: string[] | null;
  target_audiences?: string[] | null;
  relevance_level?: string | null;
  usage_priority?: string | null;
  marketing_channels?: string[] | null;
  owner_name?: string | null;
  product_line?: string | null;
  sub_scenario?: string | null;
  english_ref?: string | null;
  seo_seed_keyword?: string | null;
  needs_market_variant?: boolean | null;
  mc_action?: McTriageAction;
}>;

export type BatchClassifyPayload = Readonly<{
  item_ids: string[];
  usage_priority?: string;
  relevance_level?: string;
  marketing_channels?: string[];
  owner_name?: string;
  status?: string;
  tag_type?: string;
  applicable_categories?: string[];
  target_audiences?: string[];
  auto_update_enabled?: boolean;
  promote_to_monitored?: boolean;
  mc_action?: McTriageAction;
}>;

export type BatchClassifyResponse = Readonly<{
  updated_count: number;
  items: TopicRadarItem[];
}>;

export type RefreshItemResponse = Readonly<{
  item: TopicRadarItem;
  run: CollectionRunResponse;
  previous_primary_volume?: number | null;
  volume_delta?: number | null;
  deduped?: boolean;
}>;

export type ExaExpandPayload = Readonly<{
  num_results?: number;
  auto_collect?: boolean;
  selected_keywords?: string[];
  platforms?: string[];
  top_n?: number;
  max_results?: number;
  word_type?: string;
}>;

export type ExaExpandEvidence = Readonly<{
  title: string;
  url: string;
  domain: string;
  snippet: string;
}>;

export type ExaExpandCandidate = Readonly<{
  keyword: string;
  kind: string;
  normalized_key: string;
  occurrences?: number;
  word_type?: string;
  evidence?: ExaExpandEvidence[];
}>;

export type ExaExpandResponse = Readonly<{
  profile_id: string;
  locale: string;
  country_code: string;
  query: string;
  num_results_requested: number;
  results_count: number;
  cost_usd: number;
  candidates: ExaExpandCandidate[];
  sources: ExaExpandEvidence[];
  auto_collect: boolean;
  submitted_keywords: string[];
  submission: SubmissionResponse | null;
}>;

export type SchedulerRunPayload = Readonly<{
  force?: boolean;
  now?: string;
  limit?: number;
  max_items?: number;
}>;

export type SchedulerItemResult = Readonly<{
  item_id: string;
  platform: string;
  locale: string;
  keyword: string;
  status: string;
  heat_delta: number | null;
  heat_trend?: string | null;
  task_run_id: string | null;
  error: string | null;
}>;

export type SchedulerRunResponse = Readonly<{
  processed: number;
  succeeded: number;
  failed: number;
  results: SchedulerItemResult[];
  refreshed_count?: number;
  failed_count?: number;
  remaining_due_count?: number;
  network_mode?: string;
}>;

export type ImportRowError = Readonly<{
  row: number;
  field: string;
  message: string;
}>;

export type ImportResponse = Readonly<{
  total_rows: number;
  imported: number;
  merged: number;
  skipped: number;
  errors: ImportRowError[];
  sheet_name: string | null;
  format: string;
}>;

export type AnalyticsMatrixCell = Readonly<{
  country_code: string;
  applicable_category: string;
  total_count: number;
  p0_p1_count: number;
  auto_monitor_active_count: number;
  status: "covered" | "thin" | "gap" | string;
}>;

export type AnalyticsMatrixRow = Readonly<{
  country_code: string;
  is_core_eu: boolean;
  total_count: number;
  p0_p1_count: number;
  gap_cells: number;
  cells: AnalyticsMatrixCell[];
}>;

export type CountryCategoryMatrix = Readonly<{
  dataset: "country_category_matrix" | string;
  total: number;
  min_n: number;
  network_mode: string;
  countries: string[];
  core_eu_countries: string[];
  categories: string[];
  rows: AnalyticsMatrixRow[];
  total_cells: number;
  covered_cells: number;
  thin_cells: number;
  gap_cells: number;
  core_total_cells: number;
  core_covered_cells: number;
  core_no_gap_cells: number;
}>;

export type PlatformCaliberGroup = Readonly<{
  platform_code: string;
  platform: string;
  stat_caliber: string;
  count: number;
  measured_count: number;
  unevaluated_count: number;
  unavailable_count: number;
  manual_count: number;
  auto_collect_count: number;
  mean: number | null;
  median: number | null;
  p75: number | null;
  max: number | null;
  rising_trend_count: number;
  rising_trend_ratio: number | null;
  p0_p1_count: number;
}>;

export type PlatformCaliberPlatformSummary = Readonly<{
  platform_code: string;
  platform: string;
  display_name: string;
  primary_caliber: string;
  collection_mode: string;
  boundary_note: string;
  count: number;
  measured_count: number;
  median: number | null;
  rising_trend_count: number;
  p0_p1_count: number;
  manual_count: number;
  sample_views_median: number | null;
}>;

export type PlatformCaliberBreakdown = Readonly<{
  dataset: "platform_caliber_breakdown" | string;
  total: number;
  min_n: number;
  network_mode: string;
  groups: PlatformCaliberGroup[];
  platforms?: PlatformCaliberPlatformSummary[] | null;
  caliber_boundary_note: string;
}>;

export type TagTypePriorityRow = Readonly<{
  tag_type: string;
  total: number;
  p0_p1_count: number;
  by_priority: Record<string, number>;
}>;

export type TagTypePriorityMatrix = Readonly<{
  dataset: "tag_type_priority_matrix" | string;
  total: number;
  min_n: number;
  network_mode: string;
  tag_types: string[];
  priorities: string[];
  rows: TagTypePriorityRow[];
  column_totals: Record<string, number>;
}>;

export type ChannelCoverageItem = Readonly<{
  channel: string;
  total_count: number;
  p0_count: number;
  p1_count: number;
  p0_p1_count: number;
  by_tag_type: Record<string, number>;
  dominant_tag_types: { tag_type: string; count: number }[];
  missing_core_tag_types: string[];
  has_tag_type_imbalance: boolean;
  sample_insufficient: boolean;
}>;

export type ChannelCoverage = Readonly<{
  dataset: "channel_coverage" | string;
  total: number;
  min_n: number;
  network_mode: string;
  channels: ChannelCoverageItem[];
  core_tag_types: string[];
}>;

export type ProductLineCountryMatrixLine = Readonly<{
  value: string;
  priority: string;
  sub_categories: string[];
}>;

export type ProductLineCountryMatrixCell = Readonly<{
  product_line: string;
  retained_count: number;
  monitored_count: number;
  pending_count: number;
  status: string;
}>;

export type ProductLineCountryMatrixRow = Readonly<{
  country_code: string;
  cells: ProductLineCountryMatrixCell[];
}>;

export type ProductLineCountryMatrix = Readonly<{
  product_lines: ProductLineCountryMatrixLine[];
  countries: string[];
  rows: ProductLineCountryMatrixRow[];
  gap_cells?: number;
}>;

export type McTriageProgressLine = Readonly<{
  product_line: string;
  priority: string;
  total_count: number;
  retained_count: number;
  monitored_count: number;
  pending_count: number;
}>;

export type McTriageProgress = Readonly<{
  lines: McTriageProgressLine[];
  total_count: number;
  retained_count: number;
  monitored_count: number;
  pending_count: number;
}>;

export type DedupedCrossLinePlatformBucket = Readonly<{
  platform: string;
  stat_caliber: string;
  unique_tag_count: number;
  deduped_primary_volume_sum: number;
}>;

export type DedupedCrossLineVolume = Readonly<{
  deduped_total_unique_tuples: number;
  raw_item_count: number;
  excluded_item_count: number;
  duplicate_rows_collapsed: number;
  by_platform?: Record<string, DedupedCrossLinePlatformBucket>;
  no_cross_line_double_count?: boolean;
  note?: string;
}>;

export type OverviewV5HeatmapCell = Readonly<{
  country_code: string;
  sub_category: string;
  active_count: number;
  retained_count: number;
  monitored_count: number;
  avg_heat_score: number | null;
  heat_sample_count: number;
  live_count: number;
}>;

export type OverviewV5Summary = Readonly<{
  markets: string[];
  sub_categories_v5: string[];
  working_moms_active_count: number;
  p0_count: number;
  p1_count: number;
  fresh_24h_count: number;
  manual_count: number;
  fb_manual_count: number;
  sample_post_count: number;
  live_line_coverage: number;
  latest_collected_at: string | null;
  heatmap_cells: OverviewV5HeatmapCell[];
}>;

export type AnalyticsSummary = Readonly<{
  generated_at: string;
  total: number;
  min_n: number;
  network_mode: string;
  product_line?: string | null;
  topic_counts?: WorkspaceTopicCounts | null;
  product_line_aggregation?: Record<string, unknown> | null;
  country_category_matrix: CountryCategoryMatrix;
  product_line_country_matrix?: ProductLineCountryMatrix | null;
  mc_triage_progress?: McTriageProgress | null;
  platform_caliber_breakdown: PlatformCaliberBreakdown;
  tag_type_priority_matrix: TagTypePriorityMatrix;
  channel_coverage: ChannelCoverage;
  by_discovery_track?: Record<string, number> | null;
  by_scene_tag?: Record<string, number> | null;
  by_sub_category_v5?: Record<string, number> | null;
  deduped_cross_line_volume?: DedupedCrossLineVolume | null;
  overview_v5_summary?: OverviewV5Summary | null;
}>;

const FILTER_QUERY_KEYS: readonly (keyof TopicRadarItemFilters)[] = [
  "locale",
  "platform",
  "category_line",
  "word_type",
  "status",
  "q",
  "profile_id",
  "country_code",
  "stat_caliber",
  "tag_type",
  "applicable_category",
  "target_audience",
  "relevance_level",
  "usage_priority",
  "marketing_channel",
  "heat_trend",
  "source_type",
  "freshness_status",
  "data_origin",
  "product_line",
  "scene_tag",
  "discovery_track",
  "reference_market",
  "source_search_keyword",
  "sort",
  "sort_by",
  "sort_dir",
];

export function buildTopicRadarItemQuery(
  filters: TopicRadarItemFilters = {},
): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of FILTER_QUERY_KEYS) {
    const raw = filters[key];
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (trimmed.length > 0) params.set(key, trimmed);
    }
  }
  if (typeof filters.needs_market_variant === "boolean") {
    params.set(
      "needs_market_variant",
      filters.needs_market_variant ? "true" : "false",
    );
  }
  if (typeof filters.exclude_rejected === "boolean") {
    params.set("exclude_rejected", filters.exclude_rejected ? "true" : "false");
  }
  if (typeof filters.include_rejected === "boolean") {
    params.set("include_rejected", filters.include_rejected ? "true" : "false");
  }
  if (filters.limit !== undefined) params.set("limit", String(filters.limit));
  if (filters.offset !== undefined) params.set("offset", String(filters.offset));
  if (filters.page !== undefined) params.set("page", String(filters.page));
  if (filters.page_size !== undefined) {
    params.set("page_size", String(filters.page_size));
  }
  return params;
}

export type TopicRadarExportOptions = Readonly<{
  include_seo_cols?: boolean;
}>;

export function buildTopicRadarExportPath(
  filters: TopicRadarItemFilters,
  format: "xlsx" | "csv" | "json",
  options: TopicRadarExportOptions = {},
): string {
  const params = buildTopicRadarItemQuery({
    ...filters,
    limit: undefined,
    offset: undefined,
  });
  const includeSeoCols = options.include_seo_cols ?? filters.include_seo_cols;
  if (includeSeoCols !== undefined) {
    params.set("include_seo_cols", includeSeoCols ? "true" : "false");
  }
  params.set("format", format);
  return `/api/topic-radar/items/export?${params.toString()}`;
}

export function fetchTopicRadarMeta(): Promise<TopicRadarMeta> {
  return apiFetch<TopicRadarMeta>("/api/topic-radar/meta");
}

export function fetchTopicRadarItems(
  options: TopicRadarItemFilters = {},
): Promise<TopicRadarItemList> {
  const params = buildTopicRadarItemQuery({
    limit: 20,
    ...options,
  });
  return apiFetch<TopicRadarItemList>(
    `/api/topic-radar/items?${params.toString()}`,
  );
}

export function fetchTopicRadarProfiles(): Promise<TopicRadarProfile[]> {
  return apiFetch<TopicRadarProfile[]>("/api/topic-radar/profiles");
}

export function fetchTopicRadarProfile(
  profileId: string,
): Promise<TopicRadarProfile> {
  return apiFetch<TopicRadarProfile>(`/api/topic-radar/profiles/${profileId}`);
}

export function createTopicRadarProfile(
  payload: TopicRadarProfilePayload,
): Promise<TopicRadarProfile> {
  return apiFetch<TopicRadarProfile>("/api/topic-radar/profiles", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchTopicRadarThemes(
  profileId: string,
): Promise<ExplorationThemesResponse> {
  return apiFetch<ExplorationThemesResponse>(
    `/api/topic-radar/profiles/${profileId}/themes`,
  );
}

export function submitTopicRadarExploration(
  profileId: string,
  payload: ProfileExplorePayload,
): Promise<SubmissionResponse> {
  return apiFetch<SubmissionResponse>(
    `/api/topic-radar/profiles/${profileId}/explore`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export function submitTopicRadarKeywordBatch(
  payload: KeywordBatchPayload,
): Promise<SubmissionResponse> {
  return apiFetch<SubmissionResponse>("/api/topic-radar/keywords/batch", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function expandTopicRadarProfileWithExa(
  profileId: string,
  payload: ExaExpandPayload,
): Promise<ExaExpandResponse> {
  return apiFetch<ExaExpandResponse>(
    `/api/topic-radar/profiles/${profileId}/exa-expand`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export function updateTopicRadarItem(
  itemId: string,
  payload: ItemUpdatePayload,
): Promise<TopicRadarItem> {
  return apiFetch<TopicRadarItem>(`/api/topic-radar/items/${itemId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function parseBatchClassifyResponse(
  payload: unknown,
): BatchClassifyResponse {
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    typeof (payload as Record<string, unknown>).updated_count !== "number" ||
    !Number.isFinite(
      (payload as Record<string, unknown>).updated_count as number,
    ) ||
    ((payload as Record<string, unknown>).updated_count as number) < 0 ||
    !Array.isArray((payload as Record<string, unknown>).items)
  ) {
    throw new ApiError(
      200,
      "批量操作结果字段不完整，未能确认处理结果",
      "invalid_response",
    );
  }
  return payload as unknown as BatchClassifyResponse;
}

export async function batchClassifyTopicRadarItems(
  payload: BatchClassifyPayload,
): Promise<BatchClassifyResponse> {
  const raw = await apiFetch<unknown>(
    "/api/topic-radar/items/batch-classify",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  return parseBatchClassifyResponse(raw);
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

export type RefreshTopicRadarItemOptions = Readonly<{
  idempotencyKey?: string;
}>;

export function refreshTopicRadarItem(
  itemId: string,
  options?: RefreshTopicRadarItemOptions,
): Promise<RefreshItemResponse> {
  const headers: Record<string, string> = {};
  if (options?.idempotencyKey && options.idempotencyKey.trim().length > 0) {
    headers["X-Idempotency-Key"] = options.idempotencyKey.trim();
  }
  return apiFetch<RefreshItemResponse>(
    `/api/topic-radar/items/${itemId}/refresh`,
    {
      method: "POST",
      headers: Object.keys(headers).length > 0 ? headers : undefined,
    },
  );
}

export function runTopicRadarScheduler(
  payload: SchedulerRunPayload = {},
): Promise<SchedulerRunResponse> {
  return apiFetch<SchedulerRunResponse>("/api/topic-radar/scheduler/run", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function runTopicRadarImport(
  file: File,
  cleanExamplePrefix = true,
): Promise<ImportResponse> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("clean_example_prefix", String(cleanExamplePrefix));
  return apiFetch<ImportResponse>("/api/topic-radar/items/import", {
    method: "POST",
    body: formData,
  });
}

import {
  parseSeoKeywordCommitResponse as parseBaseSeoCommitResponse,
  parseSeoKeywordParseResponse as parseBaseSeoParseResponse,
  type SeoKeywordCommitPayload as BaseSeoKeywordCommitPayload,
  type SeoKeywordParsePayload,
  type SeoKeywordParseResponse as BaseSeoKeywordParseResponse,
  type SeoKeywordCommitResponse,
} from "../topic-radar-seo.ts";

export type SeoCollectMode = "defer" | "live_p0_only" | "live_now";

export type SeoQuotaEstimate = Readonly<{
  total_platform_pairs: number;
  p0_platform_pairs: number;
  existing_in_workspace_count: number;
  remaining_daily_calls: number;
  network_mode: string;
}>;

export type SeoKeywordParseResponse = BaseSeoKeywordParseResponse &
  Readonly<{
    quota_estimate?: SeoQuotaEstimate | null;
  }>;

export type SeoKeywordCommitPayload = Omit<
  BaseSeoKeywordCommitPayload,
  "collect_mode"
> &
  Readonly<{
    collect_mode?: SeoCollectMode;
  }>;

export type SeoKeywordCommitRequest = SeoKeywordCommitPayload;

export function parseSeoQuotaEstimate(raw: unknown): SeoQuotaEstimate | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.total_platform_pairs !== "number" ||
    typeof record.p0_platform_pairs !== "number" ||
    typeof record.existing_in_workspace_count !== "number" ||
    typeof record.remaining_daily_calls !== "number" ||
    typeof record.network_mode !== "string"
  ) {
    return null;
  }
  return {
    total_platform_pairs: record.total_platform_pairs,
    p0_platform_pairs: record.p0_platform_pairs,
    existing_in_workspace_count: record.existing_in_workspace_count,
    remaining_daily_calls: record.remaining_daily_calls,
    network_mode: record.network_mode,
  };
}

export async function parseSeoKeywords(
  payload: SeoKeywordParsePayload,
): Promise<SeoKeywordParseResponse> {
  const response = await apiFetch<unknown>(
    "/api/topic-radar/seo-keywords/parse",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  const parsed = parseBaseSeoParseResponse(response);
  const quotaRaw =
    response && typeof response === "object" && !Array.isArray(response)
      ? (response as Record<string, unknown>).quota_estimate
      : null;
  const quota_estimate = parseSeoQuotaEstimate(quotaRaw);
  return quota_estimate ? { ...parsed, quota_estimate } : parsed;
}

export async function commitSeoKeywords(
  payload: SeoKeywordCommitPayload,
): Promise<SeoKeywordCommitResponse> {
  const response = await apiFetch<unknown>(
    "/api/topic-radar/seo-keywords/commit",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  return parseBaseSeoCommitResponse(response);
}

export type {
  SeoKeywordCandidate,
  SeoKeywordCandidateDefaults,
  SeoKeywordCommitCandidate,
  SeoKeywordCommitResponse,
  SeoKeywordCommitRun,
  SeoKeywordParsePayload,
} from "../topic-radar-seo.ts";
export {
  normalizeSeoKeywordCandidate,
  parseSeoKeywordCommitResponse,
  parseSeoKeywordParseResponse,
} from "../topic-radar-seo.ts";

export type DownloadOutcome = Readonly<{
  filename: string;
  byteLength: number;
  format: "xlsx" | "csv" | "json";
}>;

function parseFilenameFromDisposition(
  header: string | null,
  fallback: string,
): string {
  if (!header) return fallback;
  const quoted = /filename="([^"]+)"/i.exec(header);
  if (quoted?.[1]) return quoted[1];
  const plain = /filename=([^;]+)/i.exec(header);
  if (plain?.[1]) return plain[1].trim();
  return fallback;
}

export async function downloadTopicRadarExport(
  filters: TopicRadarItemFilters,
  format: "xlsx" | "csv" | "json",
  options: TopicRadarExportOptions = {},
): Promise<DownloadOutcome> {
  const path = buildTopicRadarExportPath(filters, format, options);
  let response: Response;
  try {
    response = await fetch(resolveApiUrl(path), {
      method: "GET",
      credentials: "include",
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : "网络错误";
    throw new ApiError(0, `无法连接后端服务：${reason}`, "network_error");
  }
  if (!response.ok) {
    let message = `导出失败（HTTP ${response.status}）`;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === "string" && body.detail.trim().length > 0) {
        message = body.detail;
      }
    } catch {
      // keep fallback message
    }
    throw new ApiError(
      response.status,
      message,
      classifyApiStatus(response.status),
    );
  }
  const blob = await response.blob();
  const filename = parseFilenameFromDisposition(
    response.headers.get("content-disposition"),
    `europe-hashtag-map.${format}`,
  );
  if (typeof window !== "undefined") {
    const objectUrl = window.URL.createObjectURL(blob);
    const anchor = window.document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    window.document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.URL.revokeObjectURL(objectUrl);
  }
  return { filename, byteLength: blob.size, format };
}

export function fetchTopicRadarAnalytics(
  minN = 3,
): Promise<AnalyticsSummary> {
  const params = new URLSearchParams();
  params.set("min_n", String(minN));
  return apiFetch<AnalyticsSummary>(
    `/api/topic-radar/analytics/summary?${params.toString()}`,
  );
}

// ---------------------------------------------------------------------------
// Wave 4 (v5): Social Seeds dual-mode import, expansion & wide table export
// ---------------------------------------------------------------------------

export type SocialSeedSheetSummary = Readonly<{
  sheet_name: string;
  detected_header_row?: number | null;
  detected_headers?: string[];
  total_rows: number;
  parsed_count: number;
  skipped_count: number;
  skipped?: boolean;
  skip_reason?: string | null;
}>;

export type SocialSeedCandidate = Readonly<{
  source_dataset?: string;
  source_sheet?: string;
  source_market?: string;
  target_markets?: string[];
  target_platforms?: string[];
  platforms?: string[];
  raw_product_line?: string;
  product_line?: string | null;
  canonical_product_line?: string | null;
  sub_category?: string | null;
  sub_scenario?: string | null;
  scene_tag?: string | null;
  word_category?: string | null;
  tag_type?: string | null;
  word_type?: string | null;
  search_keyword?: string;
  source_search_keyword?: string | null;
  keyword?: string;
  hashtag?: string;
  native_language?: string;
  needs_market_variant?: boolean;
  reference_market?: string | null;
  discovery_track?: string;
  collection_strategy?: string;
  priority_hint?: string;
  usage_priority?: string | null;
  source_video_count?: number;
  country_code?: string | null;
  locale?: string | null;
  meaning_zh?: string | null;
  english_ref?: string | null;
  applicable_categories?: string[];
  primary_volume?: number | null;
  secondary_volume?: number | null;
  volume_caliber_note?: string | null;
  raw_metrics?: Record<string, unknown> | null;
}>;

export type SocialSeedQuotaEstimate = SeoQuotaEstimate;

export type SocialSeedParsePayload = Readonly<{
  raw_text?: string;
  file_base64?: string;
  filename?: string;
  source_market?: string;
  target_markets?: string[];
  default_platforms?: string[];
}>;

export type SocialSeedParseResponse = Readonly<{
  candidates: SocialSeedCandidate[];
  sheet_summaries: SocialSeedSheetSummary[];
  total_rows: number;
  parsed_count: number;
  skipped_count: number;
  warnings: string[];
  detected_headers: string[];
  source_format: string;
  default_platforms?: string[];
  quota_estimate?: SocialSeedQuotaEstimate | null;
}>;

export type SocialSeedCommitPayload = Readonly<{
  candidates: SocialSeedCandidate[];
  platforms?: string[];
  collect_mode?: SeoCollectMode;
  top_n?: number;
  auto_update_enabled?: boolean;
  max_results?: number;
}>;

export type SocialSeedCommitResponse = Readonly<{
  items_created: number;
  items_updated: number;
  items_skipped: number;
  runs: CollectionRunResponse[];
  collect_mode: string;
  live_batch_capped: boolean;
  max_live_batch_limit: number;
}>;

export function parseSocialSeeds(
  payload: SocialSeedParsePayload | FormData,
): Promise<SocialSeedParseResponse> {
  if (payload instanceof FormData) {
    return apiFetch<SocialSeedParseResponse>(
      "/api/topic-radar/social-seeds/parse",
      { method: "POST", body: payload },
    );
  }
  return apiFetch<SocialSeedParseResponse>(
    "/api/topic-radar/social-seeds/parse",
    { method: "POST", body: JSON.stringify(payload) },
  );
}

export function commitSocialSeeds(
  payload: SocialSeedCommitPayload,
): Promise<SocialSeedCommitResponse> {
  return apiFetch<SocialSeedCommitResponse>(
    "/api/topic-radar/social-seeds/commit",
    { method: "POST", body: JSON.stringify(payload) },
  );
}

export async function downloadV5CandidatePoolXlsx(): Promise<DownloadOutcome> {
  const path = "/api/topic-radar/export/v5-candidate-pool.xlsx";
  let response: Response;
  try {
    response = await fetch(resolveApiUrl(path), {
      method: "GET",
      credentials: "include",
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : "网络错误";
    throw new ApiError(0, `无法连接后端服务：${reason}`, "network_error");
  }
  if (!response.ok) {
    let message = `导出失败（HTTP ${response.status}）`;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === "string" && body.detail.trim().length > 0) {
        message = body.detail;
      }
    } catch {
      // keep fallback message
    }
    throw new ApiError(
      response.status,
      message,
      classifyApiStatus(response.status),
    );
  }
  const blob = await response.blob();
  const filename = parseFilenameFromDisposition(
    response.headers.get("content-disposition"),
    "v5-candidate-pool.xlsx",
  );
  if (typeof window !== "undefined") {
    const objectUrl = window.URL.createObjectURL(blob);
    const anchor = window.document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    window.document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.URL.revokeObjectURL(objectUrl);
  }
  return { filename, byteLength: blob.size, format: "xlsx" };
}

export type Tk2yTopVideosExpandPayload = Readonly<{
  keywords: string[];
  region?: string;
  target_country?: string;
  product_line?: string;
  sub_category?: string;
  scene_tag?: string;
  window_months?: number;
  max_pages?: number;
  include_90d_trends?: boolean;
  dry_run?: boolean;
}>;

export type Tk2yTopVideosExpandResponse = Readonly<{
  dry_run: boolean;
  estimated_calls: number;
  estimated_cost_usd: number;
  actual_calls: number;
  actual_cost_usd: number;
  remaining_daily_calls: number;
  remaining_daily_budget_usd: number;
  transport_mode: string;
  total_videos_fetched: number;
  in_window_video_count: number;
  median_play_count: number | null;
  items_created: number;
  items_updated: number;
  candidates: Record<string, unknown>[];
  warnings: string[];
}>;

export type KeywordCooccurrenceSeedInput = Readonly<{
  search_keyword: string;
  target_market?: string;
  target_platforms?: string[];
  product_line?: string;
  sub_category?: string;
  scene_tag?: string;
  priority_hint?: string;
  usage_priority?: string;
}>;

export type KeywordCooccurrenceExpandPayload = Readonly<{
  items?: KeywordCooccurrenceSeedInput[];
  product_line?: string;
  country?: string;
  country_code?: string;
  priority?: string;
  scene_tag?: string;
  target_platforms?: string[];
  enrich_yt_details?: boolean;
  enrich_yt_p0_top_n?: number;
  max_batch_size?: number;
  dry_run?: boolean;
}>;

export type KeywordCooccurrenceExpandResponse = Readonly<{
  dry_run: boolean;
  estimated_calls: number;
  estimated_cost_usd: number;
  actual_calls: number;
  actual_cost_usd: number;
  remaining_daily_calls: number;
  remaining_daily_budget_usd: number;
  transport_mode: string;
  seeds_processed: number;
  items_created: number;
  items_updated: number;
  candidates: Record<string, unknown>[];
  isolated_variant_candidates: Record<string, unknown>[];
  per_platform_stats: Record<string, unknown>;
  warnings: string[];
}>;

export type EuVariantSeedInput = Readonly<{
  country_code: string;
  native_phrase: string;
  product_line?: string;
  sub_category?: string;
  scene_tag?: string;
}>;

export type EuVariantsExpandPayload = Readonly<{
  variants?: EuVariantSeedInput[];
  countries?: string[];
  product_lines?: string[];
  include_working_moms?: boolean;
  max_calls?: number;
  dry_run?: boolean;
}>;

export type EuVariantsExpandResponse = Readonly<{
  dry_run: boolean;
  variants_planned: number;
  variants_processed: number;
  estimated_calls: number;
  estimated_cost_usd: number;
  actual_calls: number;
  actual_cost_usd: number;
  remaining_daily_calls: number;
  remaining_daily_budget_usd: number;
  transport_mode: string;
  items_created: number;
  items_updated: number;
  items_excluded: number;
  verified_items: Record<string, unknown>[];
  excluded_items: Record<string, unknown>[];
  failed_items: Record<string, unknown>[];
  warnings: string[];
}>;

export function expandTk2yTopVideos(
  payload: Tk2yTopVideosExpandPayload,
): Promise<Tk2yTopVideosExpandResponse> {
  return apiFetch<Tk2yTopVideosExpandResponse>(
    "/api/topic-radar/expand/tk-2y-top-videos",
    { method: "POST", body: JSON.stringify(payload) },
  );
}

export function expandKeywordCooccurrence(
  payload: KeywordCooccurrenceExpandPayload,
): Promise<KeywordCooccurrenceExpandResponse> {
  return apiFetch<KeywordCooccurrenceExpandResponse>(
    "/api/topic-radar/expand/keyword-cooccurrence",
    { method: "POST", body: JSON.stringify(payload) },
  );
}

export function expandEuVariants(
  payload: EuVariantsExpandPayload,
): Promise<EuVariantsExpandResponse> {
  return apiFetch<EuVariantsExpandResponse>(
    "/api/topic-radar/expand/eu-variants",
    { method: "POST", body: JSON.stringify(payload) },
  );
}

export type BotMutationInstruction = Readonly<{
  action: "approve_local_variant" | "update_priority" | "exclude" | "assign_scene_tag" | "add";
  hashtag: string;
  country_code?: string;
  locale?: string;
  platform?: string;
  platforms?: string[];
  product_line?: string;
  sub_category?: string;
  scene_tag?: string;
  usage_priority?: string;
  reason?: string;
}>;

export type BotMutationReceipt = Readonly<{
  index: number;
  ok: boolean;
  action: string;
  hashtag: string;
  error_code?: string | null;
  message?: string | null;
  item_ids?: string[];
  applied_at?: string | null;
}>;

export type BotMutationBatchPayload = Readonly<{
  mutations: BotMutationInstruction[];
  idempotency_key?: string;
  requested_by?: string;
  source_channel?: string;
}>;

export type BotMutationBatchResponse = Readonly<{
  idempotency_key?: string | null;
  requested_by: string;
  source_channel: string;
  deduped: boolean;
  total: number;
  succeeded: number;
  failed: number;
  receipts: BotMutationReceipt[];
}>;

export function applyTopicRadarBotMutations(
  payload: BotMutationBatchPayload,
): Promise<BotMutationBatchResponse> {
  return apiFetch<BotMutationBatchResponse>(
    "/api/topic-radar/bot/mutations",
    { method: "POST", body: JSON.stringify(payload) },
  );
}
