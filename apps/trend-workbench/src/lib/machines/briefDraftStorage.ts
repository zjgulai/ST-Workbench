import type { BriefStatus } from "../api/trend-workbench.ts";
import type {
  TopicRadarItem,
  TopicRadarProfile,
} from "../api/topic-radar.ts";
import {
  COUNTRY_LOCALE_MAP,
  formatHashtag,
  resolveCountry,
} from "../topic-radar.ts";
import {
  normalizeCountryCode,
  type BriefQueryPrefill,
} from "../trend-workbench.ts";

/**
 * 选题单本地草稿镜像与跨页锚点合并（零 React/JSX 依赖，可供 node --test 直接导入）。
 */

export const BRIEF_DRAFT_STORAGE_KEY_PREFIX = "tw-brief-draft-v4:";

export const DEFAULT_BRIEF_COMPLIANCE_REDLINES = [
  "不引用未经交叉校对的整体情绪占比",
  "非医疗产品不得宣称疗效",
  "必须清晰展示当地广告合作标识",
] as const;

export const DEFAULT_BRIEF_COMPLIANCE_TEXT =
  DEFAULT_BRIEF_COMPLIANCE_REDLINES.join("\n");

export type BriefFormState = Readonly<{
  title: string;
  profile_id: string;
  primary_item_id: string;
  hashtag_ids: string[];
  country_code: string;
  locale: string;
  applicable_categories: string[];
  marketing_channels: string[];
  voc_record_ids: string[];
  viral_cluster_id: string;
  trend_signal_summary: string;
  hook_three_seconds: string;
  identity_division: string;
  compliance_redlines_text: string;
  recommended_format: string;
  evidence_grade: string;
  counterevidence_note: string;
  status: BriefStatus;
}>;

export type BriefLocalDraft = Readonly<{
  form: BriefFormState;
  updatedAt: number;
}>;

export type BriefStorageLike = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

const VALID_BRIEF_STATUSES: ReadonlySet<BriefStatus> = new Set([
  "draft",
  "pending_approval",
  "approved",
  "rejected",
  "converted_to_draft",
]);

export function createEmptyBriefFormState(): BriefFormState {
  return {
    title: "",
    profile_id: "",
    primary_item_id: "",
    hashtag_ids: [],
    country_code: "Global",
    locale: "Global",
    applicable_categories: [],
    marketing_channels: [],
    voc_record_ids: [],
    viral_cluster_id: "",
    trend_signal_summary: "",
    hook_three_seconds: "",
    identity_division: "",
    compliance_redlines_text: DEFAULT_BRIEF_COMPLIANCE_TEXT,
    recommended_format: "",
    evidence_grade: "",
    counterevidence_note: "",
    status: "draft",
  };
}

export function resolveBriefDraftScope(
  briefId: string | null | undefined,
): string {
  const cleaned = typeof briefId === "string" ? briefId.trim() : "";
  if (!cleaned || cleaned === "new") return "new";
  return cleaned.startsWith("brief:") ? cleaned : `brief:${cleaned}`;
}

export function getBriefDraftStorageKey(
  scopeOrBriefId: string | null | undefined,
): string {
  return `${BRIEF_DRAFT_STORAGE_KEY_PREFIX}${resolveBriefDraftScope(
    scopeOrBriefId,
  )}`;
}

function getDefaultStorage(): BriefStorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function normalizeBriefStatus(value: unknown): BriefStatus {
  if (typeof value === "string" && VALID_BRIEF_STATUSES.has(value as BriefStatus)) {
    return value as BriefStatus;
  }
  return "draft";
}

function dedupeAppend(existing: readonly string[], value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed) return [...existing];
  if (existing.includes(trimmed)) return [...existing];
  return [...existing, trimmed];
}

function stringArraysEqual(
  left: readonly string[],
  right: readonly string[],
): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

export function isBriefFormDifferent(
  left: BriefFormState,
  right: BriefFormState,
): boolean {
  return (
    left.title !== right.title ||
    left.profile_id !== right.profile_id ||
    left.primary_item_id !== right.primary_item_id ||
    !stringArraysEqual(left.hashtag_ids, right.hashtag_ids) ||
    left.country_code !== right.country_code ||
    left.locale !== right.locale ||
    !stringArraysEqual(left.applicable_categories, right.applicable_categories) ||
    !stringArraysEqual(left.marketing_channels, right.marketing_channels) ||
    !stringArraysEqual(left.voc_record_ids, right.voc_record_ids) ||
    left.viral_cluster_id !== right.viral_cluster_id ||
    left.trend_signal_summary !== right.trend_signal_summary ||
    left.hook_three_seconds !== right.hook_three_seconds ||
    left.identity_division !== right.identity_division ||
    left.compliance_redlines_text !== right.compliance_redlines_text ||
    left.recommended_format !== right.recommended_format ||
    left.evidence_grade !== right.evidence_grade ||
    left.counterevidence_note !== right.counterevidence_note ||
    left.status !== right.status
  );
}

export function saveBriefLocalDraft(
  scopeOrBriefId: string | null | undefined,
  form: BriefFormState,
  storage?: BriefStorageLike | null,
  now?: number,
): void {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return;
  try {
    const payload: BriefLocalDraft = {
      form,
      updatedAt:
        typeof now === "number" && Number.isFinite(now) ? now : Date.now(),
    };
    store.setItem(
      getBriefDraftStorageKey(scopeOrBriefId),
      JSON.stringify(payload),
    );
  } catch {
    // 忽略浏览器隐私模式或配额限制导致的写入失败。
  }
}

export function loadBriefLocalDraft(
  scopeOrBriefId: string | null | undefined,
  storage?: BriefStorageLike | null,
): BriefLocalDraft | null {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return null;
  try {
    const raw = store.getItem(getBriefDraftStorageKey(scopeOrBriefId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const rawForm = parsed.form as Record<string, unknown> | undefined;
    if (!rawForm || typeof rawForm !== "object") return null;

    const form: BriefFormState = {
      title: asString(rawForm.title),
      profile_id: asString(rawForm.profile_id),
      primary_item_id: asString(rawForm.primary_item_id),
      hashtag_ids: asStringArray(rawForm.hashtag_ids),
      country_code: asString(rawForm.country_code, "Global") || "Global",
      locale: asString(rawForm.locale, "Global") || "Global",
      applicable_categories: asStringArray(rawForm.applicable_categories),
      marketing_channels: asStringArray(rawForm.marketing_channels),
      voc_record_ids: asStringArray(rawForm.voc_record_ids),
      viral_cluster_id: asString(rawForm.viral_cluster_id),
      trend_signal_summary: asString(rawForm.trend_signal_summary),
      hook_three_seconds: asString(rawForm.hook_three_seconds),
      identity_division: asString(rawForm.identity_division),
      compliance_redlines_text: asString(
        rawForm.compliance_redlines_text,
        DEFAULT_BRIEF_COMPLIANCE_TEXT,
      ),
      recommended_format: asString(rawForm.recommended_format),
      evidence_grade: asString(rawForm.evidence_grade),
      counterevidence_note: asString(rawForm.counterevidence_note),
      status: normalizeBriefStatus(rawForm.status),
    };

    const updatedAt =
      typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt)
        ? parsed.updatedAt
        : Date.now();

    return { form, updatedAt };
  } catch {
    return null;
  }
}

export function clearBriefLocalDraft(
  scopeOrBriefId: string | null | undefined,
  storage?: BriefStorageLike | null,
): void {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return;
  try {
    store.removeItem(getBriefDraftStorageKey(scopeOrBriefId));
  } catch {
    // 忽略删除异常。
  }
}

export function findMatchingProfileForItem(
  item: TopicRadarItem | undefined,
  profiles: readonly TopicRadarProfile[],
): TopicRadarProfile | undefined {
  if (profiles.length === 0) return undefined;
  const country = item ? resolveCountry(item) : "Global";
  const sameCountry = profiles.filter(
    (profile) =>
      normalizeCountryCode(profile.country_code ?? profile.target_locale) ===
      country,
  );
  const pool = sameCountry.length > 0 ? sameCountry : profiles;
  if (!item) return pool[0];
  const categories = item.applicable_categories ?? [];
  const meaning = (item.meaning_zh ?? "").trim();
  const matched = pool.find((profile) => {
    const subCategory = (profile.sub_category ?? "").trim();
    if (!subCategory) return false;
    return (
      categories.includes(subCategory) ||
      (meaning.length > 0 &&
        (meaning.includes(subCategory) || subCategory.includes(meaning)))
    );
  });
  if (matched) return matched;
  const categoryLineMatch = pool.find(
    (profile) => profile.category_line === item.category_line,
  );
  return categoryLineMatch ?? pool[0];
}

/**
 * 合并跨页带入的 URL 锚点（item_id / voc_id / viral_cluster）到本地未保存草稿中：
 * 1. 始终完整保留用户已输入的文本字段与既有选择；
 * 2. 仅在字段为空或默认值（如 country_code/locale 为 "Global"）时从 matchedItem 自动回填。
 */
export function mergeBriefPrefillAnchors(
  existingDraftForm: BriefFormState,
  prefill: BriefQueryPrefill,
  matchedItem: TopicRadarItem | undefined,
  profiles: readonly TopicRadarProfile[],
): BriefFormState {
  let nextTitle = existingDraftForm.title;
  let nextProfileId = existingDraftForm.profile_id;
  let nextPrimaryItemId = existingDraftForm.primary_item_id;
  let nextHashtagIds = [...existingDraftForm.hashtag_ids];
  let nextCountryCode = existingDraftForm.country_code || "Global";
  let nextLocale = existingDraftForm.locale || "Global";
  let nextCategories = [...existingDraftForm.applicable_categories];
  let nextChannels = [...existingDraftForm.marketing_channels];
  let nextVocRecordIds = [...existingDraftForm.voc_record_ids];
  let nextViralClusterId = existingDraftForm.viral_cluster_id;

  if (prefill.itemId) {
    const resolvedItemId = matchedItem?.id ?? prefill.itemId;
    nextPrimaryItemId = resolvedItemId;
    nextHashtagIds = dedupeAppend(nextHashtagIds, resolvedItemId);

    if (matchedItem) {
      const matchedProfile = findMatchingProfileForItem(matchedItem, profiles);
      const itemCountry = normalizeCountryCode(resolveCountry(matchedItem));
      const itemLocale =
        matchedItem.locale ||
        matchedProfile?.target_locale ||
        COUNTRY_LOCALE_MAP[itemCountry] ||
        "Global";
      const itemCategories =
        matchedItem.applicable_categories &&
        matchedItem.applicable_categories.length > 0
          ? [...matchedItem.applicable_categories]
          : matchedProfile?.sub_category
            ? [matchedProfile.sub_category]
            : [];
      const itemChannels = [...(matchedItem.marketing_channels ?? [])];

      if (nextTitle.trim().length === 0) {
        const hashtag = formatHashtag(
          matchedItem.hashtag_display ?? matchedItem.keyword,
        );
        const meaningSuffix = matchedItem.meaning_zh?.trim()
          ? ` ${matchedItem.meaning_zh.trim()}`
          : "";
        nextTitle = `${hashtag}${meaningSuffix} 选题单`;
      }
      if (nextProfileId.trim().length === 0) {
        nextProfileId = matchedProfile?.id ?? matchedItem.profile_id ?? "";
      }
      if (!nextCountryCode.trim() || nextCountryCode === "Global") {
        nextCountryCode = itemCountry;
      }
      if (!nextLocale.trim() || nextLocale === "Global") {
        nextLocale = itemLocale;
      }
      if (nextCategories.length === 0 && itemCategories.length > 0) {
        nextCategories = itemCategories;
      }
      if (nextChannels.length === 0 && itemChannels.length > 0) {
        nextChannels = itemChannels;
      }
    }
  }

  if (prefill.vocId) {
    nextVocRecordIds = dedupeAppend(nextVocRecordIds, prefill.vocId);
  }

  if (prefill.viralCluster) {
    nextViralClusterId = prefill.viralCluster.toUpperCase();
  }

  return {
    ...existingDraftForm,
    title: nextTitle,
    profile_id: nextProfileId,
    primary_item_id: nextPrimaryItemId,
    hashtag_ids: nextHashtagIds,
    country_code: nextCountryCode,
    locale: nextLocale,
    applicable_categories: nextCategories,
    marketing_channels: nextChannels,
    voc_record_ids: nextVocRecordIds,
    viral_cluster_id: nextViralClusterId,
  };
}
