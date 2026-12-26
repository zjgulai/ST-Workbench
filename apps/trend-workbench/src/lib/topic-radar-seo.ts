import { ApiError, apiFetch } from "./api-client.ts";

export type SeoKeywordCandidate = Readonly<{
  hashtag: string;
  keyword: string;
  seo_seed_keyword: string;
  country_code: string | null;
  locale: string | null;
  product_line: string | null;
  sub_category: string | null;
  sub_scenario: string | null;
  word_type: string | null;
  tag_type: string | null;
  english_ref: string | null;
  meaning_zh: string | null;
  usage_priority: string | null;
  applicable_categories: string[];
  platforms: string[];
  duplicate_hint?: string | null;
}>;

export type SeoKeywordParsePayload =
  | Readonly<{
      raw_text: string;
      filename?: string;
      default_platforms?: string[];
    }>
  | Readonly<{
      file_base64: string;
      filename?: string;
      default_platforms?: string[];
    }>;

export type SeoKeywordParseResponse = Readonly<{
  candidates: SeoKeywordCandidate[];
  total_rows: number;
  parsed_count: number;
  skipped_count: number;
  warnings: string[];
  detected_headers: string[];
  source_format: string;
}>;

export type SeoKeywordCommitRun = Readonly<{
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

export type SeoKeywordCommitResponse = Readonly<{
  items_created: number;
  items_updated: number;
  items_skipped: number;
  runs: SeoKeywordCommitRun[];
  collect_mode: string;
  live_batch_capped: boolean;
  max_live_batch_limit: number;
}>;

export type SeoKeywordCommitCandidate = SeoKeywordCandidate;

export type SeoKeywordCommitPayload = Readonly<{
  candidates: SeoKeywordCommitCandidate[];
  collect_mode: "defer" | "live_now";
  platforms?: string[];
  top_n?: number;
  auto_update_enabled?: boolean;
  max_results?: number;
}>;

export type SeoKeywordCommitRequest = SeoKeywordCommitPayload;

export type SeoKeywordCandidateDefaults = Readonly<{
  country_code?: string;
  product_line?: string;
  english_ref?: string;
  fallback_platforms?: readonly string[];
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function invalidSeoResponse(message: string): ApiError {
  return new ApiError(200, message, "invalid_response");
}

function cleanSeoText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.normalize("NFC").trim();
  return cleaned.length > 0 ? cleaned : null;
}

function cleanSeoStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const cleaned = item.normalize("NFC").trim();
    if (cleaned.length > 0 && !result.includes(cleaned)) {
      result.push(cleaned);
    }
  }
  return result;
}

function pascalCaseSeoToken(token: string): string {
  const chars = Array.from(token);
  if (chars.length === 0) return "";
  const first = chars[0]!;
  const upperFirst = first === "ß" ? "ß" : first.toLocaleUpperCase();
  return upperFirst + chars.slice(1).join("");
}

export function compactSeoHashtag(value: string): string {
  const stripped = value
    .normalize("NFC")
    .trim()
    .replace(/^(?:#+\s*)+/, "")
    .trim();
  if (stripped.length === 0) return "";
  const tokens = stripped.split(/[\s\-\u2010-\u2015]+/).filter(Boolean);
  if (tokens.length === 0) return "";
  if (tokens.length === 1) return `#${tokens[0]}`;
  return `#${tokens.map(pascalCaseSeoToken).join("")}`;
}

/** 将后端/用户候选词条规范化为统一前后端字段，不伪造缺失的 SEO 值。 */
export function normalizeSeoKeywordCandidate(
  candidate: SeoKeywordCandidate,
  defaults: SeoKeywordCandidateDefaults = {},
): SeoKeywordCandidate {
  const rawKeyword = cleanSeoText(candidate.keyword);
  const rawHashtag = cleanSeoText(candidate.hashtag);
  const hashtag = compactSeoHashtag(rawHashtag ?? rawKeyword ?? "");
  const keyword = rawKeyword ?? cleanSeoText(rawHashtag?.replace(/^#+/, ""));
  const country =
    cleanSeoText(candidate.country_code) ??
    cleanSeoText(defaults.country_code) ??
    "Global";
  const productLine =
    cleanSeoText(candidate.product_line) ??
    cleanSeoText(defaults.product_line);
  const englishRef =
    cleanSeoText(candidate.english_ref) ??
    cleanSeoText(defaults.english_ref);
  const platforms = cleanSeoStringList(candidate.platforms).map((item) =>
    item.toLowerCase(),
  );
  const fallbackPlatforms = cleanSeoStringList(
    defaults.fallback_platforms ?? [],
  ).map((item) => item.toLowerCase());
  const resolvedPlatforms =
    platforms.length > 0
      ? platforms
      : fallbackPlatforms.length > 0
        ? fallbackPlatforms
        : ["instagram", "youtube", "tiktok"];
  return {
    hashtag,
    keyword: keyword ?? "",
    seo_seed_keyword: cleanSeoText(candidate.seo_seed_keyword) ?? keyword ?? "",
    country_code: country,
    locale: cleanSeoText(candidate.locale),
    product_line: productLine,
    sub_category: cleanSeoText(candidate.sub_category),
    sub_scenario: cleanSeoText(candidate.sub_scenario),
    word_type: cleanSeoText(candidate.word_type),
    tag_type: cleanSeoText(candidate.tag_type),
    english_ref: englishRef,
    meaning_zh: cleanSeoText(candidate.meaning_zh),
    usage_priority: cleanSeoText(candidate.usage_priority),
    applicable_categories: cleanSeoStringList(
      candidate.applicable_categories,
    ),
    platforms: Array.from(new Set(resolvedPlatforms)),
    duplicate_hint: cleanSeoText(candidate.duplicate_hint),
  };
}

export function parseSeoKeywordParseResponse(
  raw: unknown,
): SeoKeywordParseResponse {
  if (!isRecord(raw)) {
    throw invalidSeoResponse("后端返回的解析结果格式不正确");
  }
  if (!Array.isArray(raw.candidates)) {
    throw invalidSeoResponse("后端返回的解析结果缺少 candidates");
  }
  if (
    typeof raw.total_rows !== "number" ||
    typeof raw.parsed_count !== "number" ||
    typeof raw.skipped_count !== "number" ||
    !Array.isArray(raw.warnings) ||
    !Array.isArray(raw.detected_headers) ||
    typeof raw.source_format !== "string"
  ) {
    throw invalidSeoResponse("后端返回的解析结果字段不完整");
  }
  const candidates = raw.candidates.map((item) => {
    if (!isRecord(item)) {
      throw invalidSeoResponse("后端返回的候选词条格式不正确");
    }
    return {
      hashtag: typeof item.hashtag === "string" ? item.hashtag : "",
      keyword: typeof item.keyword === "string" ? item.keyword : "",
      seo_seed_keyword:
        typeof item.seo_seed_keyword === "string" ? item.seo_seed_keyword : "",
      country_code: typeof item.country_code === "string" ? item.country_code : null,
      locale: typeof item.locale === "string" ? item.locale : null,
      product_line:
        typeof item.product_line === "string" ? item.product_line : null,
      sub_category:
        typeof item.sub_category === "string" ? item.sub_category : null,
      sub_scenario:
        typeof item.sub_scenario === "string" ? item.sub_scenario : null,
      word_type: typeof item.word_type === "string" ? item.word_type : null,
      tag_type: typeof item.tag_type === "string" ? item.tag_type : null,
      english_ref:
        typeof item.english_ref === "string" ? item.english_ref : null,
      meaning_zh: typeof item.meaning_zh === "string" ? item.meaning_zh : null,
      usage_priority:
        typeof item.usage_priority === "string" ? item.usage_priority : null,
      applicable_categories: cleanSeoStringList(item.applicable_categories),
      platforms: cleanSeoStringList(item.platforms),
      duplicate_hint:
        typeof item.duplicate_hint === "string" ? item.duplicate_hint : null,
    };
  });
  return {
    candidates,
    total_rows: raw.total_rows,
    parsed_count: raw.parsed_count,
    skipped_count: raw.skipped_count,
    warnings: raw.warnings.filter(
      (item): item is string => typeof item === "string",
    ),
    detected_headers: raw.detected_headers.filter(
      (item): item is string => typeof item === "string",
    ),
    source_format: raw.source_format,
  };
}

function parseSeoCommitRun(raw: unknown): SeoKeywordCommitRun {
  if (!isRecord(raw)) {
    throw invalidSeoResponse("后端返回的实时查询结果格式不正确");
  }
  if (
    typeof raw.task_run_id !== "string" ||
    typeof raw.task_id !== "string" ||
    typeof raw.source_id !== "string" ||
    typeof raw.platform !== "string" ||
    typeof raw.keyword !== "string" ||
    typeof raw.status !== "string" ||
    typeof raw.records_count !== "number" ||
    !Array.isArray(raw.raw_record_ids)
  ) {
    throw invalidSeoResponse("后端返回的实时查询结果字段不完整");
  }
  return {
    task_run_id: raw.task_run_id,
    task_id: raw.task_id,
    source_id: raw.source_id,
    platform: raw.platform,
    keyword: raw.keyword,
    status: raw.status,
    records_count: raw.records_count,
    error_message:
      typeof raw.error_message === "string" ? raw.error_message : null,
    raw_record_ids: raw.raw_record_ids.filter(
      (item): item is string => typeof item === "string",
    ),
  };
}

export function parseSeoKeywordCommitResponse(
  raw: unknown,
): SeoKeywordCommitResponse {
  if (!isRecord(raw)) {
    throw invalidSeoResponse("后端返回的入库结果格式不正确");
  }
  if (
    typeof raw.items_created !== "number" ||
    typeof raw.items_updated !== "number" ||
    typeof raw.items_skipped !== "number" ||
    !Array.isArray(raw.runs) ||
    typeof raw.collect_mode !== "string" ||
    typeof raw.live_batch_capped !== "boolean" ||
    typeof raw.max_live_batch_limit !== "number"
  ) {
    throw invalidSeoResponse("后端返回的入库结果字段不完整");
  }
  return {
    items_created: raw.items_created,
    items_updated: raw.items_updated,
    items_skipped: raw.items_skipped,
    runs: raw.runs.map(parseSeoCommitRun),
    collect_mode: raw.collect_mode,
    live_batch_capped: raw.live_batch_capped,
    max_live_batch_limit: raw.max_live_batch_limit,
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
  return parseSeoKeywordParseResponse(response);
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
  return parseSeoKeywordCommitResponse(response);
}
