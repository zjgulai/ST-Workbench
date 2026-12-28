import {
  ApiError,
  apiFetch,
  classifyApiStatus,
  resolveApiUrl,
} from "@/lib/api-client";
import type { WorkspaceTopicCounts } from "@/lib/api/topic-radar";
import { sanitizeDisplayValue } from "@/lib/text-sanitize";

export type { WorkspaceTopicCounts };

/* -------------------------------------------------------------------------- */
/* Shared evidence boundary                                                   */
/* -------------------------------------------------------------------------- */

export type EvidenceSourceState =
  | "live"
  | "pending_quota"
  | "limited"
  | "broken"
  | "not_built";

export type EvidenceDataMode = "offline_fixture" | "snapshot_archive" | "live";

export type EvidenceSampleStatus = "sufficient" | "insufficient" | "unmeasured";

export type EvidenceBoundary = Readonly<{
  source_state: EvidenceSourceState | string;
  data_mode: EvidenceDataMode | string;
  provenance_mode?: EvidenceDataMode | string;
  sample_n?: number | null;
  min_n?: number | null;
  window?: string;
  caveats?: string[];
  sample?: Readonly<{
    n?: number | null;
    min_n?: number | null;
    sample_status?: EvidenceSampleStatus | string;
    basis?: string;
  }>;
  freshness?: Readonly<{
    observed_at?: string | null;
    ttl_days?: number;
    is_stale?: boolean;
  }>;
  limitations?: string[];
}>;

/* -------------------------------------------------------------------------- */
/* VOC                                                         */
/* -------------------------------------------------------------------------- */

export type VocQuantitativeMetric = Readonly<{
  key?: string;
  metric_key?: string;
  indicator?: string;
  label?: string;
  name?: string;
  status: "unevaluated" | string;
  display_label?: string;
  blocked_reason?: string;
  value?: number | null;
  unit?: string;
}>;

export type VocCounts = Readonly<{
  raw_objects?: number;
  occurrences?: number;
  occurrences_raw?: number;
  occurrences_deduplicated?: number;
  canonical_records?: number;
  frame_memberships?: number;
  annotations?: number;
  metric_rows?: number;
  raw_by_source?: Record<string, number>;
  canonical_by_source?: Record<string, number>;
  frame_counts?: Record<string, number>;
  annotation_totals?: Record<string, number> | number;
  angle_counts?: Record<string, number>;
  deduction_reasons?: Record<string, number>;
  eligible_by_frame?: Record<string, number>;
}>;

export type VocAngleBreakdownItem = Readonly<{
  key: string;
  label: string;
  count: number;
}>;

export type VocProductLineBreakdownItem = Readonly<{
  key: string;
  label: string;
  count: number;
}>;

export type VocEvidenceLedgerItem = Readonly<{
  key?: string;
  step?: number | string;
  layer?: string;
  stage?: string;
  label?: string;
  value?: number;
  count?: number;
  unit?: string;
  blocked?: boolean;
  note?: string | null;
  [key: string]: unknown;
}>;

export type VocFrame = Readonly<{
  frame?: string;
  frame_id?: string;
  key?: string;
  name?: string;
  label?: string;
  count?: number;
  canonical_records?: number;
  raw_objects?: number;
  eligible?: number;
  eligible_records?: number;
  platform?: string;
  can_use_prevalence?: boolean;
  cross_frame_comparable?: boolean;
  denominator_rule?: string;
  purpose?: string;
  note?: string | null;
}>;

export type VocPlatformBreakdown = Readonly<{
  platform?: string;
  key?: string;
  name?: string;
  label?: string;
  canonical_records?: number;
  canonical?: number;
  canonical_count?: number;
  raw_objects?: number;
  raw?: number;
  raw_count?: number;
  cross_platform_comparable?: boolean;
  note?: string;
  [key: string]: unknown;
}>;

export type VocGate = Readonly<{
  gate_id: string;
  name?: string;
  status?: string;
  owner?: string;
  fail_closed?: string[] | boolean;
  [key: string]: unknown;
}>;

export type VocForbiddenConclusion = Readonly<{
  id: string;
  pattern: string;
  why: string;
  ref_origin?: string;
  detected_by?: Record<string, unknown>;
}>;

export type VocSummary = Readonly<{
  run_id?: string;
  generated_at?: string;
  delivery_state?: Record<string, unknown>;
  d10_state?: string;
  g7_status?: string;
  metric_rows_count?: number;
  zero_metric_row_reason?: string | null;
  quantitative_metrics?: VocQuantitativeMetric[];
  counts?: VocCounts;
  evidence_ledger?: VocEvidenceLedgerItem[];
  frames?: VocFrame[];
  platforms?:
    | VocPlatformBreakdown[]
    | Record<string, VocPlatformBreakdown | number>;
  gates?: VocGate[];
  stage_boundary?: unknown;
  forbidden_conclusions?: VocForbiddenConclusion[];
  claims?: Record<string, unknown> | unknown[];
  recommendations?: Record<string, unknown> | unknown[];
  evidence_grades?: Record<string, unknown> | unknown[];
  frame_denominators?: Record<string, unknown> | unknown[];
  angle_breakdown?: VocAngleBreakdownItem[];
  product_line_breakdown?: VocProductLineBreakdownItem[];
  workspace_brief_ref_count?: number;
  evidence_boundary?: EvidenceBoundary;
}>;

export type VocAnnotation = Readonly<{
  axis?: string;
  code: string;
  polarity?: string;
  evidence_span?: string;
  [key: string]: unknown;
}>;

export type VocRecord = Readonly<{
  canonical_id: string;
  source: string;
  platform: string;
  frames: string[];
  subreddit?: string | null;
  author?: string | null;
  title?: string | null;
  text?: string;
  quote: string;
  url?: string | null;
  language?: string;
  product_match?: string;
  experience_scope?: string;
  metric_eligibility?: string;
  codes_hit?: string[];
  annotations?: VocAnnotation[];
  medical_flags?: string[];
  evidence_grade?: string;
  category_label?: string | null;
  product_line_key?: string | null;
  product_line_label?: string | null;
  sub_category?: string | null;
  angle_key?: string | null;
  angle_label?: string | null;
  pain_mechanism_criterion: string;
  reusable_hook_3s: string;
  created_utc?: number | null;
  created_at?: string | null;
  rating?: number | null;
}>;

export type VocRecordsParams = Readonly<{
  frame?: string;
  platform?: string;
  angle?: string;
  product_line?: string;
  q?: string;
  limit?: number;
  offset?: number;
  page?: number;
  page_size?: number;
}>;

export type VocRecordsResponse = Readonly<{
  records: VocRecord[];
  total: number;
  limit: number;
  offset: number;
  available_frames?: string[];
  available_platforms?: string[];
  d10_state?: string;
  evidence_boundary?: EvidenceBoundary;
}>;

/* -------------------------------------------------------------------------- */
/* Virals                                                      */
/* -------------------------------------------------------------------------- */

export type ViralReplicability = Readonly<{
  high: number;
  medium: number;
  low: number;
  unknown: number;
  high_share: number;
  high_non_halloween?: number;
}>;

export type ViralSaturation = Readonly<{
  non_halloween_videos?: number;
  non_halloween_median_play?: number | null;
  sample_status?: string;
  vs_corpus_median?: string;
  potential_gap_count?: number;
  red_ocean_count?: number;
  half_satisfied_count?: number;
  watch_insufficient_sample_count?: number;
  watch_insufficient_count?: number;
  high_payoff_count?: number;
  status_label?: string;
  summary?: string;
  [key: string]: unknown;
}>;

export type ViralSeasonality = Readonly<{
  halloween_share?: number;
  non_halloween_share?: number;
  halloween_skewed?: boolean;
  is_seasonal_skewed?: boolean;
}>;

export type ViralRelatedMotif = Readonly<{
  key?: string;
  name?: string;
  motif?: string;
  motif_name?: string;
  n_videos?: number;
  median_play?: number | null;
  [key: string]: unknown;
}>;

export type ViralMechanismCluster = Readonly<{
  cluster_id?: string;
  id?: string;
  family_id?: string;
  name: string;
  definition: string;
  tag_count?: number;
  assignment_count?: number;
  n_videos: number;
  share_of_288?: number;
  median_play?: number | null;
  median_ci95?: number[];
  mean_play?: number | null;
  p25_play?: number | null;
  p75_play?: number | null;
  max_play?: number | null;
  top_tags?: ReadonlyArray<{ tag: string; count: number }>;
  cooccurrence_top3?: ReadonlyArray<{
    family_id: string;
    family_name: string;
    n_videos: number;
  }>;
  replicability?: ViralReplicability;
  saturation?: ViralSaturation;
  seasonality?: ViralSeasonality;
  seasonality_skew?: ViralSeasonality;
  related_motifs?: ReadonlyArray<ViralRelatedMotif | string> | null;
  is_high_replicable_low_saturation?: boolean;
  is_seasonal_skewed?: boolean;
  difficulty_label?: string;
  recommendation_label?: string;
  status_label?: string;
  summary?: string;
}>;

export type ViralSampleOverview = Readonly<{
  n_videos?: number;
  comments_total?: number;
  comments_parsed?: number;
  window_label?: string;
  window_end?: string;
  source_status?: string;
  generation_available?: boolean;
  generation_reason_code?: string;
  title?: string;
  summary?: string;
  generated_at?: string;
  sampling?: string;
}>;

export type ViralSeasonalityWarning = Readonly<{
  halloween_videos?: number;
  halloween_share?: number;
  halloween_share_pct?: number;
  non_halloween_videos?: number;
  non_halloween_share?: number;
  halloween_median_play?: number | null;
  non_halloween_median_play?: number | null;
  high_tier_total?: number;
  high_tier_non_halloween?: number;
  note?: string;
}>;

export type ViralReplicabilityTierStats = Readonly<{
  n?: number;
  share?: number;
  median_play?: number | null;
  p25_play?: number | null;
  p75_play?: number | null;
  max_play?: number | null;
  [key: string]: unknown;
}>;

export type ViralReplicabilityStats = Readonly<{
  n_total?: number;
  tiers?: Record<string, ViralReplicabilityTierStats>;
  high_tier_non_halloween?: number;
  non_halloween?: number;
  halloween?: number;
  [key: string]: unknown;
}>;

export type ViralSaturationCell = Readonly<{
  motif?: string;
  motif_name?: string;
  family?: string;
  family_name?: string;
  n_videos?: number;
  median_play?: number | null;
  sample_status?: string;
  [key: string]: unknown;
}>;

export type ViralSaturationCellCollection =
  | ViralSaturationCell[]
  | Readonly<{
      cells?: ViralSaturationCell[];
      criteria?: unknown;
      caveat?: string;
      [key: string]: unknown;
    }>;

export type ViralSaturationOverview = Readonly<{
  potential_gaps?: ViralSaturationCellCollection;
  red_ocean_cells?: ViralSaturationCellCollection;
  half_satisfied_gaps?: ViralSaturationCellCollection;
  watch_insufficient_sample?: ViralSaturationCellCollection;
  high_payoff_cells?: ViralSaturationCellCollection;
  action_hypotheses?: unknown[];
  key_findings?: unknown[];
  competitor_comparison?: Record<string, unknown>;
}>;

export type ViralThemeMotif = Readonly<{
  key?: string;
  name?: string;
  definition?: string;
  video_count?: number;
  peak_median?: number | null;
  video_share?: number;
}>;

export type ViralArchiveTable = Readonly<{
  schema?: string;
  name: string;
  rows: number;
}>;

export type ViralArchiveReport = Readonly<{
  schema_version?: string;
  analysis_type?: string;
  version?: string;
  title?: string;
  summary?: string;
  generated_at?: string;
  source_status?: string;
  source_note?: string;
  report_id?: string | null;
  data_scope?: Readonly<{
    window_label?: string;
    window_end?: string;
    sample_size?: number;
    sampling?: string;
    source?: Readonly<{
      environment?: string;
      database?: string;
      last_write_at?: string;
      tables?: ViralArchiveTable[];
    }>;
  }>;
  content?: Readonly<{
    path?: string;
    format?: string;
    source_bytes?: number;
    source_sha256?: string;
    content_bytes?: number;
    content_sha256?: string;
    normalize?: Array<{ find?: string; replace?: string }>;
  }>;
}>;

export type ViralMechanismSummary = Readonly<{
  total_mechanisms?: number;
  priority_count?: number;
  evergreen_count?: number;
  seasonal_count?: number;
}>;

export type ViralsSummary = Readonly<{
  sample_overview?: ViralSampleOverview;
  seasonality_warning?: ViralSeasonalityWarning;
  replicability_stats?: ViralReplicabilityStats;
  mechanisms?: ViralMechanismCluster[];
  mechanism_summary?: ViralMechanismSummary;
  multi_label_note?: string | null;
  default_mechanism_detail?: ViralMechanismDetail | null;
  saturation_overview?: ViralSaturationOverview;
  theme_motifs?: ViralThemeMotif[];
  comment_opportunities?: unknown[];
  comment_intents?: unknown[] | Record<string, unknown>;
  archive_report?: ViralArchiveReport | null;
  d10_state?: string;
  evidence_boundary?: EvidenceBoundary;
}>;

export type ViralThreeActSegment = Readonly<{
  time_range?: string;
  timeframe?: string;
  window?: string;
  stage: string;
  goal: string;
  visual_direction: string;
  script_cue: string;
  evidence_anchor: string;
}>;

export type ViralRepresentativeVideo = Readonly<{
  video_id: string;
  peak_play?: number | null;
  hashtag?: string;
  tier?: string;
  rule?: string;
  reason?: string;
  theme_tags?: string[];
  motifs?: string[];
  seasonal_halloween?: boolean;
  ip_risk?: boolean;
  ip_terms?: string[];
  caption_excerpt?: string;
  hook_3s_suggestion?: string;
  hook_quote?: string;
}>;

export type ViralLinkedComment = Readonly<{
  comment_id?: string;
  text: string;
  likes?: number;
  digg?: number;
  hashtag?: string;
  video_caption?: string;
  source_kind?: string;
  resonance_criterion?: string;
}>;

export type ViralEuCountryAdaptation = Readonly<{
  country_code: string;
  country_label?: string;
  locale?: string;
  category_fit?: string[];
  shooting_advice?: string;
  disclosure_label?: string;
}>;

export type ViralMechanismDetail = Readonly<{
  cluster: ViralMechanismCluster | null;
  three_act_structure?: ViralThreeActSegment[];
  representative_videos?: ViralRepresentativeVideo[];
  linked_comments?: ViralLinkedComment[];
  eu_six_country_adaptation?: ViralEuCountryAdaptation[];
  saturation_cells?: ViralSaturationCell[] | Record<string, unknown>;
  archive_report?: ViralArchiveReport | null;
  d10_state?: string;
  evidence_boundary?: EvidenceBoundary;
}>;

/* -------------------------------------------------------------------------- */
/* Briefs                                                      */
/* -------------------------------------------------------------------------- */

export type DraftIdentityScript = Readonly<{
  identity_label?: string;
  persona?: string;
  hook_00_03s?: string;
  body_03_20s?: string;
  cta_20_30s?: string;
  commercial_disclosure?: string;
  commercial_disclosure_note?: string;
  official_channel_marker?: string;
  safety_boundary_note?: string;
  [key: string]: unknown;
}>;

export type DraftFactAnchor = Readonly<{
  anchor_id: string;
  field?: string;
  label_zh?: string;
  value: string | number | string[];
  source_type?: string;
  source_id?: string;
  verified?: boolean;
}>;

export type DraftDisclosureCheck = Readonly<{
  id?: string;
  key?: string;
  check_id?: string;
  name?: string;
  label?: string;
  label_zh?: string;
  passed: boolean;
  details?: string;
  detail?: string;
  blocker?: boolean;
  blocking?: boolean;
  [key: string]: unknown;
}>;

export type DraftApprovalChecklistItem = Readonly<{
  id: string;
  label: string;
  checked: boolean;
  required?: boolean;
  [key: string]: unknown;
}>;

export type DraftItem = Readonly<{
  id: string;
  workspace_id?: string;
  brief_id: string;
  profile_id?: string | null;
  country_code: string;
  locale: string;
  embedded_hashtags: string[];
  koc_script: DraftIdentityScript;
  official_script: DraftIdentityScript;
  fact_anchors: DraftFactAnchor[];
  disclosure_checks: DraftDisclosureCheck[];
  approval_checklist: DraftApprovalChecklistItem[];
  status: "pending_signoff" | "locked" | string;
  version: number;
  locked_by?: string | null;
  locked_at?: string | null;
  generation_mode?: string;
  generation_meta?: Record<string, unknown>;
  created_at?: string;
  updated_at?: string;
  brief_title?: string | null;
  brief_status?: string | null;
  profile_name?: string | null;
  profile_summary?: Record<string, unknown> | null;
  linked_hashtags?: Array<Record<string, unknown>>;
  voc_record_ids?: string[];
  viral_cluster_id?: string | null;
  checklist_checked_count?: number;
  checklist_total_count?: number;
  disclosure_checks_passed?: boolean;
  brief?: BriefItem | null;
}>;

export type BriefEvidenceCompleteness = Readonly<{
  has_hashtag?: boolean;
  has_profile?: boolean;
  has_voc?: boolean;
  has_viral?: boolean;
  ready_count?: number;
  total_count?: number;
  readyCount?: number;
  totalCount?: number;
  missing_sources?: string[];
}>;

export type BriefStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "rejected"
  | "converted_to_draft"
  | string;

export type BriefItem = Readonly<{
  id: string;
  workspace_id?: string;
  project_id?: string | null;
  profile_id?: string | null;
  primary_item_id?: string | null;
  hashtag_ids: string[];
  country_code: string;
  locale?: string | null;
  applicable_categories?: string[];
  marketing_channels?: string[];
  voc_record_ids?: string[];
  viral_cluster_id?: string | null;
  title: string;
  trend_signal_summary?: string | null;
  hook_three_seconds?: string | null;
  identity_division?: string | null;
  compliance_redlines?: string[];
  recommended_format?: string | null;
  evidence_grade?: string | null;
  counterevidence_note?: string | null;
  status: BriefStatus;
  rejection_reason?: string | null;
  approval_note?: string | null;
  decided_by?: string | null;
  decided_at?: string | null;
  created_at?: string;
  updated_at?: string;
  profile_name?: string | null;
  primary_item_keyword?: string | null;
  hashtag_keywords?: string[];
  evidence_completeness?: BriefEvidenceCompleteness;
  draft_count?: number;
  latest_draft_id?: string | null;
  draft_ids?: string[];
  action_href?: string;
  drafts?: DraftItem[];
}>;

export type BriefPayload = Readonly<{
  title: string;
  profile_id?: string | null;
  primary_item_id?: string | null;
  hashtag_ids?: string[];
  country_code?: string;
  locale?: string | null;
  applicable_categories?: string[];
  marketing_channels?: string[];
  voc_record_ids?: string[];
  viral_cluster_id?: string | null;
  trend_signal_summary?: string | null;
  hook_three_seconds?: string | null;
  identity_division?: string | null;
  compliance_redlines?: string[];
  recommended_format?: string | null;
  evidence_grade?: string | null;
  counterevidence_note?: string | null;
  status?: BriefStatus;
  rejection_reason?: string | null;
  approval_note?: string | null;
  decided_by?: string | null;
}>;

export type BriefApprovePayload = Readonly<{
  decided_by?: string;
  approval_note?: string;
  generate_draft?: boolean;
}>;

export type BriefListParams = Readonly<{
  status?: string;
  profile_id?: string;
  q?: string;
  limit?: number;
  offset?: number;
}>;

export type BriefListResponse = Readonly<{
  items: BriefItem[];
  briefs: BriefItem[];
  total: number;
  limit: number;
  offset: number;
  evidence_boundary?: EvidenceBoundary;
  d10_state?: string;
}>;

export type BriefDetailResponse = Readonly<{
  brief: BriefItem;
  drafts: DraftItem[];
  evidence_boundary?: EvidenceBoundary;
  d10_state?: string;
}>;

export type BriefApproveResponse = Readonly<{
  brief: BriefItem;
  draft: DraftItem | null;
  evidence_boundary?: EvidenceBoundary;
  d10_state?: string;
}>;

export type BriefExportFormat = "md" | "json";

export type BriefExportOutcome = Readonly<{
  filename: string;
  byteLength: number;
  format: BriefExportFormat;
}>;

/* -------------------------------------------------------------------------- */
/* Drafts                                                      */
/* -------------------------------------------------------------------------- */

export type DraftPayload = Readonly<{
  brief_id: string;
  country_code?: string;
  locale?: string;
}>;

export type DraftUpdatePayload = Readonly<{
  koc_script?: Partial<DraftIdentityScript>;
  official_script?: Partial<DraftIdentityScript>;
  embedded_hashtags?: string[];
  approval_checklist?: Array<{ id: string; checked: boolean }>;
}>;

export type DraftLockPayload = Readonly<{
  approval_checklist: Array<{ id: string; checked: boolean }>;
  locked_by?: string;
}>;

export type DraftRegeneratePayload = Readonly<{
  preserve_checklist?: boolean;
}>;

export type DraftListParams = Readonly<{
  status?: string;
  brief_id?: string;
  profile_id?: string;
  limit?: number;
  offset?: number;
}>;

export type DraftListResponse = Readonly<{
  items: DraftItem[];
  drafts: DraftItem[];
  total: number;
  limit: number;
  offset: number;
  evidence_boundary?: EvidenceBoundary;
  d10_state?: string;
}>;

export type DraftDetailResponse = Readonly<{
  draft: DraftItem;
  evidence_boundary?: EvidenceBoundary;
  d10_state?: string;
}>;

export type DraftExportFormat = "md" | "json";

export type DraftExportOutcome = Readonly<{
  filename: string;
  byteLength: number;
  format: DraftExportFormat;
}>;

/* -------------------------------------------------------------------------- */
/* Overview                                                    */
/* -------------------------------------------------------------------------- */

export type OverviewHashtagEntry = Readonly<{
  id: string;
  keyword: string;
  hashtag_display?: string | null;
  platform: string;
  locale?: string;
  country_code?: string | null;
  usage_priority?: string | null;
  heat_score?: number | null;
  heat_delta?: number | null;
  heat_trend?: string | null;
  status?: string;
  action_href?: string;
}>;

export type OverviewPendingDraft = Partial<DraftItem> &
  Readonly<{
    id: string;
    draft_id?: string;
    title?: string | null;
    brief_title?: string | null;
    checklist_checked_count?: number;
    checklist_total_count?: number;
    disclosure_checks_passed?: boolean;
    action_href?: string;
    checklist_progress?: string;
  }>;

export type OverviewStaleWatchedItem = Readonly<{
  id: string;
  keyword: string;
  hashtag_display?: string | null;
  platform: string;
  locale?: string | null;
  country_code?: string | null;
  status?: string;
  usage_priority?: string | null;
  heat_score?: number | null;
  last_collected_at?: string | null;
  freshness_status?: string | null;
  stale_hours?: number | null;
  action_href?: string;
}>;

export type OverviewProfileCoverage = Readonly<{
  id?: string;
  profile_id?: string;
  name: string;
  country_code?: string | null;
  target_locale?: string | null;
  locale?: string | null;
  sub_category?: string | null;
  product_name?: string | null;
  hashtag_count: number;
  p0_p1_count: number;
  brief_count: number;
  draft_count: number;
  coverage_status: "covered" | "partial" | "gap" | string;
  action_href?: string;
}>;

export type TrendWorkbenchOverviewMetrics = Readonly<{
  unbriefed_p0_p1_count: number;
  pending_brief_count: number;
  pending_draft_count: number;
  stale_watched_count: number;
  active_profile_count: number;
  brief_total?: number;
  draft_total?: number;
  locked_draft_count?: number;
  voc_g7_blocked?: boolean;
  /** 词库词条总数（用于实时数据覆盖率） */
  topic_radar_total_count?: number;
  /** 已完成实时采集刷新的词条数 */
  topic_radar_live_count?: number;
  /** 当前生效的实时采集供应方标识 */
  active_topic_provider?: string;
  /** 当前网络模式（本地 / 受限实时等） */
  network_mode?: string;
  /** 词库权威计数口径 */
  total_items?: number;
  active_total?: number;
  retained_count?: number;
  pending_candidate_count?: number;
  monitored_count?: number;
  archived_rejected_count?: number;
  live_with_volume_count?: number;
  live_sample_only_count?: number;
  pending_live_count?: number;
  gap_cell_count?: number;
  topic_counts?: WorkspaceTopicCounts | null;
}>;

export type TrendWorkbenchDecisionQueue = Readonly<{
  high_heat_unbriefed_hashtags: OverviewHashtagEntry[];
  pending_briefs: BriefItem[];
  pending_drafts: OverviewPendingDraft[];
  stale_watched_items: OverviewStaleWatchedItem[];
  total_actionable: number;
}>;

export type TrendWorkbenchOverviewResponse = Readonly<{
  decision_queue: TrendWorkbenchDecisionQueue;
  metrics: TrendWorkbenchOverviewMetrics;
  voc_highlights: VocRecord[];
  viral_low_saturation_mechanisms: ViralMechanismCluster[];
  profile_coverage: OverviewProfileCoverage[];
  d10_state?: string;
  evidence_boundary?: EvidenceBoundary;
}>;

/* -------------------------------------------------------------------------- */
/* Query helpers                                                               */
/* -------------------------------------------------------------------------- */

type QueryParamValue = string | number | undefined | null;

function appendQueryParams(
  params: URLSearchParams,
  values: Record<string, QueryParamValue>,
): URLSearchParams {
  for (const [key, raw] of Object.entries(values)) {
    if (raw === undefined || raw === null) continue;
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (trimmed.length > 0) params.set(key, trimmed);
    } else if (typeof raw === "number" && Number.isFinite(raw)) {
      params.set(key, String(raw));
    }
  }
  return params;
}

export function buildVocRecordsQuery(
  params: VocRecordsParams = {},
): URLSearchParams {
  return appendQueryParams(new URLSearchParams(), {
    frame: params.frame,
    platform: params.platform,
    angle: params.angle,
    product_line: params.product_line,
    q: params.q,
    limit: params.limit,
    offset: params.offset,
    page: params.page,
    page_size: params.page_size,
  });
}

export function buildBriefListQuery(
  params: BriefListParams = {},
): URLSearchParams {
  return appendQueryParams(new URLSearchParams(), {
    status: params.status,
    profile_id: params.profile_id,
    q: params.q,
    limit: params.limit,
    offset: params.offset,
  });
}

export function buildDraftListQuery(
  params: DraftListParams = {},
): URLSearchParams {
  return appendQueryParams(new URLSearchParams(), {
    status: params.status,
    brief_id: params.brief_id,
    profile_id: params.profile_id,
    limit: params.limit,
    offset: params.offset,
  });
}

/* -------------------------------------------------------------------------- */
/* VOC endpoints                                                               */
/* -------------------------------------------------------------------------- */

export async function fetchVocSummary(): Promise<VocSummary> {
  const raw = await apiFetch<VocSummary>("/api/trend-workbench/voc/summary");
  return sanitizeDisplayValue(raw);
}

export async function fetchVocRecords(
  params: VocRecordsParams = {},
): Promise<VocRecordsResponse> {
  const query = buildVocRecordsQuery(params).toString();
  const suffix = query.length > 0 ? `?${query}` : "";
  const raw = await apiFetch<VocRecordsResponse>(
    `/api/trend-workbench/voc/records${suffix}`,
  );
  return sanitizeDisplayValue(raw);
}

/* -------------------------------------------------------------------------- */
/* Virals endpoints                                                            */
/* -------------------------------------------------------------------------- */

export async function fetchViralsSummary(): Promise<ViralsSummary> {
  const raw = await apiFetch<ViralsSummary>("/api/trend-workbench/virals/summary");
  return sanitizeDisplayValue(raw);
}

export async function fetchViralMechanismDetail(
  clusterId: string,
): Promise<ViralMechanismDetail> {
  const raw = await apiFetch<ViralMechanismDetail>(
    `/api/trend-workbench/virals/mechanisms/${encodeURIComponent(clusterId)}`,
  );
  return sanitizeDisplayValue(raw);
}

/* -------------------------------------------------------------------------- */
/* Briefs endpoints                                                            */
/* -------------------------------------------------------------------------- */

type BriefListWire = Partial<BriefListResponse> & {
  items?: BriefItem[];
  briefs?: BriefItem[];
};

export async function fetchBriefs(
  params: BriefListParams = {},
): Promise<BriefListResponse> {
  const limit = params.limit ?? 20;
  const offset = params.offset ?? 0;
  const query = buildBriefListQuery({ ...params, limit, offset }).toString();
  const suffix = query.length > 0 ? `?${query}` : "";
  const raw = await apiFetch<BriefListWire>(
    `/api/trend-workbench/briefs${suffix}`,
  );
  const items = raw.items ?? raw.briefs ?? [];
  return {
    ...raw,
    items,
    briefs: raw.briefs ?? items,
    total: raw.total ?? items.length,
    limit: raw.limit ?? limit,
    offset: raw.offset ?? offset,
  };
}

export function fetchBrief(id: string): Promise<BriefDetailResponse> {
  return apiFetch<BriefDetailResponse>(
    `/api/trend-workbench/briefs/${encodeURIComponent(id)}`,
  );
}

export function createBrief(payload: BriefPayload): Promise<BriefDetailResponse> {
  return apiFetch<BriefDetailResponse>("/api/trend-workbench/briefs", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateBrief(
  id: string,
  payload: Partial<BriefPayload>,
): Promise<BriefDetailResponse> {
  return apiFetch<BriefDetailResponse>(
    `/api/trend-workbench/briefs/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export function approveBrief(
  id: string,
  payload: BriefApprovePayload = {},
): Promise<BriefApproveResponse> {
  return apiFetch<BriefApproveResponse>(
    `/api/trend-workbench/briefs/${encodeURIComponent(id)}/approve`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

/* -------------------------------------------------------------------------- */
/* Drafts endpoints                                                            */
/* -------------------------------------------------------------------------- */

type DraftListWire = Partial<DraftListResponse> & {
  items?: DraftItem[];
  drafts?: DraftItem[];
};

export async function fetchDrafts(
  params: DraftListParams = {},
): Promise<DraftListResponse> {
  const limit = params.limit ?? 20;
  const offset = params.offset ?? 0;
  const query = buildDraftListQuery({ ...params, limit, offset }).toString();
  const suffix = query.length > 0 ? `?${query}` : "";
  const raw = await apiFetch<DraftListWire>(
    `/api/trend-workbench/drafts${suffix}`,
  );
  const items = raw.items ?? raw.drafts ?? [];
  return {
    ...raw,
    items,
    drafts: raw.drafts ?? items,
    total: raw.total ?? items.length,
    limit: raw.limit ?? limit,
    offset: raw.offset ?? offset,
  };
}

export function fetchDraft(id: string): Promise<DraftDetailResponse> {
  return apiFetch<DraftDetailResponse>(
    `/api/trend-workbench/drafts/${encodeURIComponent(id)}`,
  );
}

export function createDraft(payload: DraftPayload): Promise<DraftDetailResponse> {
  return apiFetch<DraftDetailResponse>("/api/trend-workbench/drafts", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateDraft(
  id: string,
  payload: DraftUpdatePayload,
): Promise<DraftDetailResponse> {
  return apiFetch<DraftDetailResponse>(
    `/api/trend-workbench/drafts/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export function regenerateDraft(
  id: string,
  payload: DraftRegeneratePayload = {},
): Promise<DraftDetailResponse> {
  return apiFetch<DraftDetailResponse>(
    `/api/trend-workbench/drafts/${encodeURIComponent(id)}/regenerate`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export function lockDraft(
  id: string,
  payload: DraftLockPayload,
): Promise<DraftDetailResponse> {
  return apiFetch<DraftDetailResponse>(
    `/api/trend-workbench/drafts/${encodeURIComponent(id)}/lock`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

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

async function downloadExportFile<F extends "md" | "json">(
  path: string,
  fallbackFilename: string,
  format: F,
): Promise<{ filename: string; byteLength: number; format: F }> {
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
    fallbackFilename,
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

export async function downloadDraftExport(
  id: string,
  format: DraftExportFormat = "md",
): Promise<DraftExportOutcome> {
  const params = new URLSearchParams();
  params.set("format", format);
  return downloadExportFile(
    `/api/trend-workbench/drafts/${encodeURIComponent(id)}/export?${params.toString()}`,
    `draft-${id}.${format}`,
    format,
  );
}

export async function downloadBriefExport(
  id: string,
  format: BriefExportFormat = "md",
): Promise<BriefExportOutcome> {
  const params = new URLSearchParams();
  params.set("format", format);
  return downloadExportFile(
    `/api/trend-workbench/briefs/${encodeURIComponent(id)}/export?${params.toString()}`,
    `brief-${id}.${format}`,
    format,
  );
}

/* -------------------------------------------------------------------------- */
/* Overview endpoint                                                           */
/* -------------------------------------------------------------------------- */

export async function fetchTrendWorkbenchOverview(): Promise<TrendWorkbenchOverviewResponse> {
  const raw = await apiFetch<TrendWorkbenchOverviewResponse>(
    "/api/trend-workbench/overview",
  );
  return sanitizeDisplayValue(raw);
}

/* -------------------------------------------------------------------------- */
/* Sources registry                                                          */
/* -------------------------------------------------------------------------- */

export type SourcesNetworkMode = "offline" | "restricted" | string;

export type SourcesSnapshotVolume = Readonly<{
  volume_id: string;
  title: string;
  path: string;
  ready: boolean;
  methodology_gate: string;
  source_state: string;
  deduplicated_records?: number | null;
  metric_rows?: number | null;
  videos_count?: number | null;
  seasonality_skew_pct?: number | null;
}>;

export type SourcesOfficialApiGate = Readonly<{
  youtube_live_enabled: boolean;
  reddit_live_enabled: boolean;
  structurally_disabled: boolean;
  youtube_block_reason?: string;
  reddit_block_reason?: string;
}>;

export type SourcesRuntimeGate = Readonly<{
  network_mode: SourcesNetworkMode;
  http_grants_count: number;
  total_collectors: number;
  partition_counts?: Record<string, number>;
  offline_collectors_count: number;
  provider_api_collectors_count: number;
  guarded_http_collectors_count: number;
  unsupported_collectors_count: number;
  allowed_collectors_count?: number;
  policy_blocked_collectors_count?: number;
  snapshot_volumes_ready_count: number;
  snapshot_volumes_total_count?: number;
  snapshot_volumes?: SourcesSnapshotVolume[];
  official_api?: SourcesOfficialApiGate;
}>;

export type SourcesMetric = Readonly<{
  key: string;
  label: string;
  numerator?: number | null;
  denominator?: number | null;
  value?: number | string | null;
  unit?: string;
  window?: string;
  sampling_layer?: string;
  sample_n?: number | null;
  min_n?: number | null;
  status?: string;
  target?: string;
  provenance?: string;
  basis?: string;
  observed_at?: string | null;
  is_stale?: boolean;
}>;

export type SourcesCollectorEnvVarStatus = Readonly<{
  name: string;
  is_configured: boolean;
}>;

export type SourcesCollector = Readonly<{
  collector_id: string;
  partition: string;
  policy_partition?: string;
  required_env_vars: string[];
  is_configured: boolean;
  env_var_statuses?: SourcesCollectorEnvVarStatus[];
  missing_env_vars?: string[];
  blocked_reason?: string | null;
  execution_allowed?: boolean;
  source?: string;
  kind?: string;
}>;

export type SourcesOfficialDirectApi = Readonly<{
  id: string;
  name?: string;
  transport_enabled: boolean;
  block_reason?: string;
  required_env_vars?: string[];
  is_configured?: boolean;
}>;

export type SourcesCapabilityGroup = Readonly<{
  group_id: string;
  title: string;
  policy_partition: string;
  policy_partition_label?: string;
  internal_state: string;
  external_state: string;
  sample_freshness_label: string;
  what_we_see: string;
  what_we_cannot_see: string;
  unlock_requirement: string;
  collector_count?: number;
  collectors: SourcesCollector[];
  endpoint_mapping_count?: number;
  key_configured?: boolean;
  official_direct_apis?: SourcesOfficialDirectApi[];
  snapshot_package?: Record<string, unknown>;
  state_breakdown?: Record<string, number>;
}>;

export type SourcesDecisionContractEntry = Readonly<{
  external_state: string;
  internal_states?: string[];
  tone?: string;
  summary?: string;
  business_permission?: string;
  allowed_decisions?: string[];
  required_guardrail?: string;
  prohibited_actions?: string[];
}>;

export type Phase2LiveEngine = Readonly<{
  provider: string;
  label: string;
  key_configured: boolean;
  used_calls: number;
  daily_call_limit: number;
  cost_usd: number;
  daily_budget_usd: number | null;
  max_cost_per_call_usd: number | null;
  state: string;
  state_label: string;
  balance_available?: boolean;
  balance_usd?: number | null;
  balance_held_usd?: number | null;
  balance_checked_at?: string | null;
  probe_state?: string | null;
}>;

export type Phase2LiveEngines = Readonly<{
  active_topic_provider: string;
  configured_topic_provider?: string;
  network_mode?: string;
  usage_date?: string;
  engines: Phase2LiveEngine[];
}>;

export type ProbeSourceBalancesResponse = Readonly<{
  network_mode: string;
  checked_at: string;
  cache_ttl_seconds: number;
  balances: Record<string, Record<string, unknown>>;
  phase2_live_engines: Phase2LiveEngines;
}>;

export type SourcesRegistryResponse = Readonly<{
  generated_at: string;
  runtime_gate: SourcesRuntimeGate;
  metrics: SourcesMetric[];
  evidence_boundary?: EvidenceBoundary;
  capability_groups: SourcesCapabilityGroup[];
  decision_contract: SourcesDecisionContractEntry[];
  phase2_live_engines?: Phase2LiveEngines;
}>;

export type SourcesRegistryExportOutcome = Readonly<{
  filename: string;
  byteLength: number;
}>;

export function fetchSourcesRegistry(): Promise<SourcesRegistryResponse> {
  return apiFetch<SourcesRegistryResponse>(
    "/api/trend-workbench/sources/registry",
  );
}

export function probeSourceBalances(): Promise<ProbeSourceBalancesResponse> {
  return apiFetch<ProbeSourceBalancesResponse>(
    "/api/trend-workbench/sources/probe-balances",
    { method: "POST" },
  );
}

export async function downloadSourcesRegistryExport(): Promise<SourcesRegistryExportOutcome> {
  const path = "/api/trend-workbench/sources/export";

  let response: Response;
  try {
    response = await fetch(resolveApiUrl(path), {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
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
    "sources-registry.json",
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

  return { filename, byteLength: blob.size };
}
