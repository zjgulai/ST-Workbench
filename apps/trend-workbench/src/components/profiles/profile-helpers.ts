import type {
  TopicRadarItem,
  TopicRadarProfile,
} from "@/lib/api/topic-radar";
import { localeToCountry, resolveCountry } from "@/lib/topic-radar";

export const PRODUCT_LINE_DOT_VARS: Readonly<Record<string, string>> = {
  "吸奶器(P0)": "var(--cat-1)",
  "喂养(P0)": "var(--cat-2)",
  "婴幼儿(P0)": "var(--cat-3)",
  "服纺(P1)": "var(--cat-4)",
  "家纺与出行(P1)": "var(--cat-5)",
};

export function toggleValue(
  current: readonly string[],
  value: string,
): string[] {
  return current.includes(value)
    ? current.filter((entry) => entry !== value)
    : [...current, value];
}

export function profileCountry(profile: TopicRadarProfile): string {
  return (
    profile.country_code?.trim() || localeToCountry(profile.target_locale)
  );
}

export function mergeUniqueTerms(
  ...groups: (readonly string[] | string | null | undefined)[]
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const group of groups) {
    const items =
      typeof group === "string" ? [group] : Array.isArray(group) ? group : [];
    for (const raw of items) {
      if (typeof raw !== "string") continue;
      const trimmed = raw.trim();
      if (trimmed.length === 0) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

export function getDimensionCounts(profile: TopicRadarProfile): number[] {
  return [
    mergeUniqueTerms(profile.audience).length,
    mergeUniqueTerms(profile.sub_category, profile.product_attributes).length,
    mergeUniqueTerms(profile.pain_points).length,
    mergeUniqueTerms(profile.scenarios).length,
    mergeUniqueTerms(profile.selling_points).length,
  ];
}

export function profileTermCount(profile: TopicRadarProfile): number {
  return (
    (profile.audience?.length ?? 0) +
    (profile.pain_points?.length ?? 0) +
    (profile.scenarios?.length ?? 0) +
    (profile.selling_points?.length ?? 0) +
    (profile.product_attributes?.length ?? 0)
  );
}

export function getDimensionBlockLevels(
  profile: TopicRadarProfile,
): (0 | 1 | 2 | 3 | 4)[] {
  return getDimensionCounts(profile).map((count) => {
    if (count <= 0) return 0;
    if (count === 1) return 1;
    if (count <= 3) return 2;
    if (count <= 5) return 3;
    return 4;
  });
}

export function countFilledDimensions(profile: TopicRadarProfile): number {
  return getDimensionCounts(profile).filter((count) => count > 0).length;
}

export function getProductLineDotVar(lineValue: string | null | undefined): string {
  if (!lineValue) return "var(--cat-6)";
  return PRODUCT_LINE_DOT_VARS[lineValue] ?? "var(--cat-6)";
}

export function resolveRelatedItemsForProfile(
  items: readonly TopicRadarItem[],
  profile: TopicRadarProfile | null,
  subCategory: string,
): { items: TopicRadarItem[]; matchMode: "linked" | "market" | "none" } {
  if (!profile) return { items: [], matchMode: "none" };
  const directLinked = items.filter((item) => item.profile_id === profile.id);
  if (directLinked.length > 0) {
    return { items: directLinked.slice(0, 12), matchMode: "linked" };
  }
  const targetCountry = profileCountry(profile).toUpperCase();
  const normalizedSub = subCategory.trim().toLowerCase();
  const marketMatches = items.filter((item) => {
    const itemCountry = resolveCountry(item).toUpperCase();
    if (targetCountry && itemCountry !== targetCountry) return false;
    if (!normalizedSub) return true;
    const categories = (item.applicable_categories ?? []).map((entry) =>
      entry.trim().toLowerCase(),
    );
    if (categories.some((entry) => entry === normalizedSub)) return true;
    const seed = (item.seed_keyword ?? "").trim().toLowerCase();
    const product = (profile.product_name ?? "").trim().toLowerCase();
    return Boolean(product && seed && seed.includes(product));
  });
  if (marketMatches.length > 0) {
    return { items: marketMatches.slice(0, 12), matchMode: "market" };
  }
  return { items: [], matchMode: "none" };
}
