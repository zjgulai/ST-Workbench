import type { VocRecord } from "@/lib/api/trend-workbench";

export type VocAngleKey = "all" | "night" | "fit" | "clean" | "soothe";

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
    value: "night",
    label: "夜间与静音",
    shortLabel: "夜间静音",
    dotColorVar: "var(--dot-brand)",
  },
  {
    value: "fit",
    label: "贴合与防漏",
    shortLabel: "穿戴防漏",
    dotColorVar: "var(--dot-healthy)",
  },
  {
    value: "clean",
    label: "清洗与省时",
    shortLabel: "清洗效率",
    dotColorVar: "var(--dot-info)",
  },
  {
    value: "soothe",
    label: "安抚与便携",
    shortLabel: "安抚便携",
    dotColorVar: "var(--dot-warning)",
  },
] as const;

export const VOC_PRODUCT_LINE_OPTIONS: readonly VocProductLineOption[] = [
  { value: "all", label: "全部品线" },
  { value: "pump", label: "吸奶器" },
  { value: "feeding", label: "喂养" },
  { value: "infant", label: "婴幼儿" },
  { value: "apparel", label: "服纺" },
  { value: "travel", label: "家纺与出行" },
] as const;

const ANGLE_META_MAP: Readonly<Record<Exclude<VocAngleKey, "all">, VocAngleOption>> =
  {
    night: VOC_ANGLE_OPTIONS[1],
    fit: VOC_ANGLE_OPTIONS[2],
    clean: VOC_ANGLE_OPTIONS[3],
    soothe: VOC_ANGLE_OPTIONS[4],
  };

const PRODUCT_LINE_LABEL_MAP: Readonly<
  Record<Exclude<VocProductLineKey, "all">, string>
> = {
  pump: "吸奶器",
  feeding: "喂养",
  infant: "婴幼儿",
  apparel: "服纺",
  travel: "家纺与出行",
};

function buildRecordSearchHaystack(record: VocRecord): string {
  return [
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
  const haystack = buildRecordSearchHaystack(record);
  if (
    /夜|凌晨|半夜|静音|噪音|吵|声音|睡|night|quiet|silent|noise|loud|sleep|motor|leise|nachts|bruit|silenc/.test(
      haystack,
    )
  ) {
    return "night";
  }
  if (
    /洗|消毒|配件|组装|省时|麻烦|耗时|清洁|刷|clean|wash|part|parts|steril|dishwasher|reinig|nettoy|assemble/.test(
      haystack,
    )
  ) {
    return "clean";
  }
  if (
    /漏|移位|贴合|痛|疼|尺寸|喇叭|罩|吸力|拉扯|穿戴|承托|紧绷|leak|spill|fit|flange|suction|pain|sore|hurt|seal|wearable|auslauf|fuite|passform/.test(
      haystack,
    )
  ) {
    return "fit";
  }
  if (
    /安抚|便携|外出|出门|通勤|包|推车|背带|旅行|重量|续航|电池|soothe|calm|portable|travel|commute|battery|charge|lightweight|carrier|stroller|unterwegs|voyage/.test(
      haystack,
    )
  ) {
    return "soothe";
  }
  return "fit";
}

export function getVocAngleMeta(
  angle: Exclude<VocAngleKey, "all">,
): VocAngleOption {
  return ANGLE_META_MAP[angle];
}

export function inferVocProductLine(
  record: VocRecord,
): Exclude<VocProductLineKey, "all"> {
  const haystack = buildRecordSearchHaystack(record);
  if (
    /吸奶|挤奶|母乳泵|喇叭罩|免手扶|pump|pumping|breastpump|flange|elvie|willow|momcozy|medela|spectra|milchpumpe|tire-lait|exclusivelypumping/.test(
      haystack,
    )
  ) {
    return "pump";
  }
  if (
    /奶瓶|温奶|喂奶|喂养|辅食|吸管杯|餐椅|bottle|warm|feed|formula|nipple|steril|bib|flasche|biberon/.test(
      haystack,
    )
  ) {
    return "feeding";
  }
  if (
    /哺乳内衣|托腹|月子服|连体衣|睡袋|衣物|棉|面料|腰带|穿戴|bra|belly|maternity|nursing wear|onesie|pajama|fabric|cotton|still-bh|soutien-gorge/.test(
      haystack,
    )
  ) {
    return "apparel";
  }
  if (
    /推车|背带|妈咪包|安全座椅|出行|床垫|睡篮|蚊帐|被子|毯|stroller|carrier|diaper bag|car seat|crib|bassinet|blanket|kinderwagen|poussette/.test(
      haystack,
    )
  ) {
    return "travel";
  }
  return "infant";
}

export function getVocProductLineLabel(
  line: Exclude<VocProductLineKey, "all">,
): string {
  return PRODUCT_LINE_LABEL_MAP[line];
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
  counts: Readonly<Record<Exclude<VocAngleKey, "all">, number>>;
}>;

export function summarizeVocAngles(
  records: readonly VocRecord[],
): VocAngleSummary {
  const counts: Record<Exclude<VocAngleKey, "all">, number> = {
    night: 0,
    fit: 0,
    clean: 0,
    soothe: 0,
  };
  for (const record of records) {
    counts[inferVocAngle(record)] += 1;
  }
  const presentAngles = (
    Object.values(counts) as number[]
  ).filter((count) => count > 0).length;
  return {
    activeAngleCount: records.length > 0 ? presentAngles : 4,
    counts,
  };
}
