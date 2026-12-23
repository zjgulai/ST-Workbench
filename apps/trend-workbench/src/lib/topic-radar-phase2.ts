import type {
  ExaExpandCandidate,
  ExaExpandEvidence,
  TopicRadarSamplePost,
} from "./api/topic-radar";
import { formatCount } from "./topic-radar.ts";
import { sanitizeDisplayText } from "./text-sanitize.ts";

/**
 * Phase 2 前端纯逻辑工具：实网样本净化、Exa 语料净化与配额/成本文本格式化。
 * 所有外部抓回的标题、作者、共现标签与证据片段在渲染前必须经本模块净化，
 * 严守 DT-8（零 Emoji/禁用符号）与 A2（零 em dash）。
 */

export type SanitizedSamplePost = Readonly<{
  id: string;
  title: string;
  author: string;
  url: string | null;
  likeCount: number | null;
  commentCount: number | null;
  viewCount: number | null;
  publishedAt: string | null;
  coHashtags: string[];
}>;

export type SanitizedExaEvidence = Readonly<{
  title: string;
  url: string | null;
  domain: string;
  snippet: string;
}>;

export type SanitizedExaCandidate = Readonly<{
  keyword: string;
  kind: string;
  normalizedKey: string;
  occurrences: number;
  wordType: string;
  evidence: SanitizedExaEvidence[];
}>;

function toSafeText(value: unknown): string {
  if (typeof value !== "string") return "";
  return sanitizeDisplayText(value.normalize("NFC").trim()).trim();
}

export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (typeof url !== "string" || url.trim().length === 0) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function toNonNegativeInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.floor(value);
}

export function sanitizeSamplePost(
  raw: TopicRadarSamplePost,
): SanitizedSamplePost {
  const title = toSafeText(raw.title);
  const author = toSafeText(raw.author).replace(/^@+/, "").trim();
  const coHashtags = Array.isArray(raw.co_hashtags)
    ? raw.co_hashtags
        .map((tag) => toSafeText(tag))
        .filter((tag) => tag.length > 0 && tag !== "#")
        .slice(0, 12)
    : [];
  const publishedAt =
    typeof raw.published_at === "string" &&
    raw.published_at.trim().length > 0
      ? raw.published_at.trim()
      : null;
  return {
    id: toSafeText(raw.id).slice(0, 120),
    title: title.length > 0 ? title : "未标注标题",
    author,
    url: isSafeHttpUrl(raw.url) ? (raw.url ?? "").trim() : null,
    likeCount: toNonNegativeInt(raw.like_count),
    commentCount: toNonNegativeInt(raw.comment_count),
    viewCount: toNonNegativeInt(raw.view_count),
    publishedAt,
    coHashtags,
  };
}

export function sanitizeSamplePosts(
  posts: readonly TopicRadarSamplePost[] | null | undefined,
  limit = 5,
): SanitizedSamplePost[] {
  if (!Array.isArray(posts)) return [];
  const bound = Math.max(0, Math.floor(limit));
  return posts.slice(0, bound).map((post) => sanitizeSamplePost(post));
}

export function sanitizeExaEvidence(
  evidence: ExaExpandEvidence,
): SanitizedExaEvidence {
  const title = toSafeText(evidence.title);
  const snippet = toSafeText(evidence.snippet);
  const domain = toSafeText(evidence.domain);
  return {
    title: title.length > 0 ? title : "未标注标题",
    url: isSafeHttpUrl(evidence.url) ? evidence.url.trim() : null,
    domain: domain.length > 0 ? domain : "未测",
    snippet,
  };
}

export function sanitizeExaCandidates(
  candidates: readonly ExaExpandCandidate[],
  limit = 24,
): SanitizedExaCandidate[] {
  const bound = Math.max(0, Math.floor(limit));
  const out: SanitizedExaCandidate[] = [];
  for (const candidate of candidates.slice(0, bound)) {
    const keyword = toSafeText(candidate.keyword);
    if (keyword.length === 0) continue;
    const evidence = Array.isArray(candidate.evidence)
      ? candidate.evidence.slice(0, 3).map((item) => sanitizeExaEvidence(item))
      : [];
    out.push({
      keyword,
      kind: candidate.kind === "hashtag" ? "hashtag" : "phrase",
      normalizedKey:
        candidate.normalized_key?.trim().toLowerCase() ??
        keyword.toLowerCase(),
      occurrences:
        typeof candidate.occurrences === "number" &&
        Number.isFinite(candidate.occurrences)
          ? Math.max(1, Math.floor(candidate.occurrences))
          : 1,
      wordType: candidate.word_type?.trim() || "product",
      evidence,
    });
  }
  return out;
}

export function formatUsdAmount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "未测";
  }
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs === 0) return "$0.00";
  if (abs < 1) {
    const fixed = abs.toFixed(6).replace(/0+$/, "");
    const [intPart, decPart = ""] = fixed.split(".");
    const padded = decPart.padEnd(2, "0");
    return `${sign}$${intPart ?? "0"}.${padded}`;
  }
  return `${sign}$${abs.toFixed(2)}`;
}

export function formatQuotaUsage(
  used: number | null | undefined,
  limit: number | null | undefined,
): string {
  const usedText =
    typeof used === "number" && Number.isFinite(used)
      ? formatCount(used)
      : "未测";
  const limitText =
    typeof limit === "number" && Number.isFinite(limit)
      ? formatCount(limit)
      : "未测";
  return `${usedText} / ${limitText}`;
}

export function formatEngineBalanceText(engine: {
  provider?: string;
  key_configured?: boolean;
  balance_usd?: number | null;
  probe_state?: string | null;
  state?: string;
}): string {
  if (
    typeof engine.balance_usd === "number" &&
    Number.isFinite(engine.balance_usd)
  ) {
    return formatUsdAmount(engine.balance_usd);
  }
  if (engine.provider === "exa" || engine.probe_state === "not_supported") {
    return "未支持余额探针";
  }
  if (engine.state === "offline_blocked" || engine.probe_state === "offline_blocked") {
    return "离线门禁阻断";
  }
  if (
    engine.key_configured === false ||
    engine.state === "unconfigured" ||
    engine.probe_state === "unconfigured"
  ) {
    return "未配密钥";
  }
  if (engine.state === "quota_reached" || engine.probe_state === "quota_reached") {
    return "已达今日上限";
  }
  return "未测";
}
