import type { VocRecord, VocSummary } from "@/lib/api/trend-workbench";

export type VocAngleKey =
  | "all"
  | "pain_complaint"
  | "usage_scenario"
  | "competitor_comparison"
  | "purchase_concern";

export type VocProductLineKey =
  | "all"
  | "pump"
  | "feeding"
  | "infant"
  | "apparel"
  | "travel";

export type VocAngleOption = Readonly<{
  value: VocAngleKey;
  label: string;
  shortLabel: string;
  dotColorVar: string;
}>;

export type VocProductLineOption = Readonly<{
  value: VocProductLineKey;
  label: string;
}>;

export const VOC_ANGLE_OPTIONS: readonly VocAngleOption[] = [
  {
    value: "all",
    label: "全部角度",
    shortLabel: "全部角度",
    dotColorVar: "var(--dot-neutral)",
  },
  {
    value: "pain_complaint",
    label: "痛点吐槽",
    shortLabel: "痛点吐槽",
    dotColorVar: "var(--dot-danger)",
  },
  {
    value: "usage_scenario",
    label: "使用场景",
    shortLabel: "使用场景",
    dotColorVar: "var(--dot-brand)",
  },
  {
    value: "competitor_comparison",
    label: "竞品对比",
    shortLabel: "竞品对比",
    dotColorVar: "var(--dot-info)",
  },
  {
    value: "purchase_concern",
    label: "下单顾虑",
    shortLabel: "下单顾虑",
    dotColorVar: "var(--dot-healthy)",
  },
] as const;

export const VOC_PRODUCT_LINE_OPTIONS: readonly VocProductLineOption[] = [
  { value: "all", label: "全部品线" },
  { value: "apparel", label: "服纺" },
  { value: "pump", label: "吸奶器" },
  { value: "feeding", label: "喂养" },
  { value: "travel", label: "家纺与出行" },
  { value: "infant", label: "婴幼儿" },
] as const;

const ANGLE_META_MAP: Readonly<
  Record<Exclude<VocAngleKey, "all">, VocAngleOption>
> = {
  pain_complaint: VOC_ANGLE_OPTIONS[1],
  usage_scenario: VOC_ANGLE_OPTIONS[2],
  competitor_comparison: VOC_ANGLE_OPTIONS[3],
  purchase_concern: VOC_ANGLE_OPTIONS[4],
};

const VALID_ANGLE_KEYS = new Set<Exclude<VocAngleKey, "all">>([
  "pain_complaint",
  "usage_scenario",
  "competitor_comparison",
  "purchase_concern",
]);

const VALID_PRODUCT_LINE_KEYS = new Set<Exclude<VocProductLineKey, "all">>([
  "pump",
  "feeding",
  "infant",
  "apparel",
  "travel",
]);

const PRODUCT_LINE_LABEL_MAP: Readonly<
  Record<Exclude<VocProductLineKey, "all">, string>
> = {
  pump: "吸奶器(P0)",
  feeding: "喂养(P0)",
  infant: "婴幼儿(P0)",
  apparel: "服纺(P1)",
  travel: "家纺与出行(P1)",
};

const BELLY_BAND_REGEX =
  /托腹带|托腹|护腰带|belly band|pregnancy belt|maternity belt|support band|support belt|belly support|pelvic belt|si belt|band style that allows for belly|slipping|rolling down|digging into/i;
const NURSING_APPAREL_REGEX =
  /哺乳内衣|孕妇装|月子服|连体衣|睡袋|nursing bra|maternity bra|maternity wear|maternity leggings|maternity pants|onesie|pajama|still-bh|soutien-gorge/i;
const FEEDING_REGEX =
  /奶瓶清洗|消毒机|暖奶器|温奶器|bottle washer|sterilizer|steriliser|bottle warmer|warm bottle|warm milk|formula maker|flaschenw|biberon/i;
const PUMP_REGEX =
  /吸奶器|挤奶器|母乳泵|喇叭罩|breast pump|breastpump|wearable pump|pumping|flange|milk supply|milchpumpe|tire-lait|exclusivelypumping/i;
const TRAVEL_REGEX =
  /孕妇枕|哺乳枕|婴儿推车|婴儿背带|安全座椅|妈咪包|pregnancy pillow|nursing pillow|stroller|carrier|diaper bag|car seat|crib|bassinet|travel|kinderwagen|poussette/i;

function buildRecordSearchHaystack(record: VocRecord): string {
  return [
    record.category_label ?? "",
    record.sub_category ?? "",
    record.pain_mechanism_criterion ?? "",
    record.reusable_hook_3s ?? "",
    record.quote ?? "",
    record.text ?? "",
    record.title ?? "",
    record.subreddit ?? "",
  ]
    .join(" ")
    .toLowerCase();
}

export function inferVocAngle(
  record: VocRecord,
): Exclude<VocAngleKey, "all"> {
  const explicit = (record.angle_key ?? "").trim() as Exclude<
    VocAngleKey,
    "all"
  >;
  if (VALID_ANGLE_KEYS.has(explicit)) {
    return explicit;
  }
  const haystack = buildRecordSearchHaystack(record);
  if (
    /\bvs\.?\b|versus|compare|compared|better than|worse than|alternative|switch(?:ed)? to|instead of|竞品|对比|替代|不如|frida|keababies|boppy|elvie|willow|medela|spectra|lansinoh/.test(
      haystack,
    )
  ) {
    return "competitor_comparison";
  }
  if (
    /worth|price|expensive|cheap|cost|budget|refund|return|size|sizing|chart|too small|too big|order|shipping|guarantee|delivery|尺码|码数|偏大|偏小|价格|值不值|退货|下单|顾虑|值得买/.test(
      haystack,
    )
  ) {
    return "purchase_concern";
  }
  if (
    /night|work|office|commute|walk(?:ing)?|stand(?:ing)?|trimester|postpartum|gym|exercise|sleep(?:ing)?|travel|driving|shopping|care package|gift|夜间|上班|通勤|走路|站立|孕期|产后|睡觉|出门|场景|送礼/.test(
      haystack,
    )
  ) {
    return "usage_scenario";
  }
  return "pain_complaint";
}

export function getVocAngleMeta(
  angle: Exclude<VocAngleKey, "all">,
): VocAngleOption {
  return ANGLE_META_MAP[angle];
}

export function inferVocProductLine(
  record: VocRecord,
): Exclude<VocProductLineKey, "all"> {
  const explicit = (record.product_line_key ?? "").trim() as Exclude<
    VocProductLineKey,
    "all"
  >;
  if (VALID_PRODUCT_LINE_KEYS.has(explicit)) {
    return explicit;
  }
  const haystack = buildRecordSearchHaystack(record);
  if (BELLY_BAND_REGEX.test(haystack)) {
    return "apparel";
  }
  if (NURSING_APPAREL_REGEX.test(haystack)) {
    return "apparel";
  }
  if (FEEDING_REGEX.test(haystack)) {
    return "feeding";
  }
  if (PUMP_REGEX.test(haystack)) {
    return "pump";
  }
  if (TRAVEL_REGEX.test(haystack)) {
    return "travel";
  }
  return "infant";
}

export function getVocProductLineLabel(
  line: Exclude<VocProductLineKey, "all">,
): string {
  return PRODUCT_LINE_LABEL_MAP[line];
}

export function getVocRecordCategoryLabel(record: VocRecord): string {
  const explicit = record.category_label?.trim();
  if (explicit) return explicit;
  const line = inferVocProductLine(record);
  const haystack = buildRecordSearchHaystack(record);
  if (line === "apparel") {
    if (BELLY_BAND_REGEX.test(haystack)) return "服纺(P1) · 托腹带";
    if (NURSING_APPAREL_REGEX.test(haystack)) return "服纺(P1) · 哺乳内衣";
    return "服纺(P1) · 托腹带";
  }
  if (line === "feeding") return "喂养(P0) · 奶瓶清洗与温奶";
  if (line === "pump") return "吸奶器(P0) · 穿戴吸奶器";
  if (line === "travel") return "家纺与出行(P1) · 孕产睡眠与出行";
  return "婴幼儿(P0) · 婴幼儿看护";
}

export function filterVocRecordsByTaxonomy(
  records: readonly VocRecord[],
  filters: Readonly<{
    angle: VocAngleKey;
    productLine: VocProductLineKey;
  }>,
): VocRecord[] {
  if (filters.angle === "all" && filters.productLine === "all") {
    return [...records];
  }
  return records.filter((record) => {
    if (filters.angle !== "all" && inferVocAngle(record) !== filters.angle) {
      return false;
    }
    if (
      filters.productLine !== "all" &&
      inferVocProductLine(record) !== filters.productLine
    ) {
      return false;
    }
    return true;
  });
}

export type VocAngleSummary = Readonly<{
  activeAngleCount: number;
  total: number;
  counts: Readonly<Record<Exclude<VocAngleKey, "all">, number>>;
}>;

export function summarizeVocAngles(
  records: readonly VocRecord[],
  summary?: VocSummary | null,
): VocAngleSummary {
  const counts: Record<Exclude<VocAngleKey, "all">, number> = {
    pain_complaint: 0,
    usage_scenario: 0,
    competitor_comparison: 0,
    purchase_concern: 0,
  };

  if (
    Array.isArray(summary?.angle_breakdown) &&
    summary.angle_breakdown.length > 0
  ) {
    for (const entry of summary.angle_breakdown) {
      const key = (entry.key ?? "").trim() as Exclude<VocAngleKey, "all">;
      if (VALID_ANGLE_KEYS.has(key) && Number.isFinite(entry.count)) {
        counts[key] = entry.count;
      }
    }
  } else if (summary?.counts?.angle_counts) {
    for (const [rawKey, rawCount] of Object.entries(
      summary.counts.angle_counts,
    )) {
      const key = rawKey.trim() as Exclude<VocAngleKey, "all">;
      if (VALID_ANGLE_KEYS.has(key) && typeof rawCount === "number" && Number.isFinite(rawCount)) {
        counts[key] = rawCount;
      }
    }
  } else {
    for (const record of records) {
      counts[inferVocAngle(record)] += 1;
    }
  }

  const values = Object.values(counts) as number[];
  const total = values.reduce((sum, count) => sum + count, 0);
  const presentAngles = values.filter((count) => count > 0).length;
  return {
    activeAngleCount: total > 0 ? presentAngles : 4,
    total,
    counts,
  };
}
