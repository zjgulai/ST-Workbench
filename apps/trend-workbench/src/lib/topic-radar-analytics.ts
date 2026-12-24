import type {
  AnalyticsSummary,
  ChannelCoverage,
  ChannelCoverageItem,
  PlatformCaliberGroup,
  PlatformCaliberSpec,
  TopicRadarMeta,
} from "./api/topic-radar";
import {
  PLATFORM_SHORT_CODES,
  STAT_CALIBERS,
  TAG_TYPES,
  formatCount,
  normalizePlatformValue,
} from "./topic-radar.ts";

export type MatrixCellBadge = Readonly<{
  label: string;
  variant: "success" | "warning" | "danger" | "neutral" | "info";
}>;

export type MatrixCellTone = "success" | "warning" | "danger" | "neutral";

export function getMatrixCellTone(status: string): MatrixCellTone {
  if (status === "covered") return "success";
  if (status === "thin") return "warning";
  if (status === "gap") return "danger";
  return "neutral";
}

export function getMatrixCellBadge(status: string): MatrixCellBadge {
  if (status === "covered") {
    return { label: "已覆盖", variant: "success" };
  }
  if (status === "thin") {
    return { label: "样本不足", variant: "warning" };
  }
  if (status === "gap") {
    return { label: "缺词 · 去补充", variant: "danger" };
  }
  return { label: "未测", variant: "neutral" };
}

export type ChannelMatrixRow = Readonly<{
  tagType: string;
  countsByChannel: Record<string, number>;
  total: number;
}>;

export type ChannelMatrix = Readonly<{
  channels: ChannelCoverageItem[];
  tagTypes: string[];
  rows: ChannelMatrixRow[];
  totalsByChannel: Record<string, number>;
  p0p1ByChannel: Record<string, number>;
}>;

export function buildChannelMatrix(
  coverage: ChannelCoverage | null | undefined,
): ChannelMatrix {
  const channels = coverage?.channels ?? [];
  const tagTypes: string[] = [...TAG_TYPES];
  for (const channel of channels) {
    for (const tag of Object.keys(channel.by_tag_type ?? {})) {
      if (!tagTypes.includes(tag)) tagTypes.push(tag);
    }
  }
  const rows: ChannelMatrixRow[] = tagTypes.map((tagType) => {
    const countsByChannel: Record<string, number> = {};
    let total = 0;
    for (const channel of channels) {
      const count = Number(channel.by_tag_type?.[tagType] ?? 0);
      countsByChannel[channel.channel] = count;
      total += count;
    }
    return { tagType, countsByChannel, total };
  });
  const totalsByChannel: Record<string, number> = {};
  const p0p1ByChannel: Record<string, number> = {};
  for (const channel of channels) {
    totalsByChannel[channel.channel] = channel.total_count;
    p0p1ByChannel[channel.channel] = channel.p0_p1_count;
  }
  return { channels, tagTypes, rows, totalsByChannel, p0p1ByChannel };
}

export type ChannelDiagnosis = Readonly<{
  label: string;
  variant: "success" | "warning" | "neutral";
  detail: string;
}>;

export function diagnoseChannel(channel: ChannelCoverageItem): ChannelDiagnosis {
  if (channel.sample_insufficient) {
    return {
      label: "样本不足",
      variant: "neutral",
      detail: "当前词条较少，仅作结构参考",
    };
  }
  if (channel.has_tag_type_imbalance) {
    const missing = channel.missing_core_tag_types.join("、");
    return {
      label: "存在词型偏科",
      variant: "warning",
      detail:
        missing.length > 0
          ? `缺少常用词型：${missing}`
          : "常用词型储备不均衡",
    };
  }
  return {
    label: "核心词型均衡",
    variant: "success",
    detail: "常用词型均有储备",
  };
}

export function formatCaliberMetric(
  value: number | null | undefined,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "未测";
  }
  return formatCount(value) ?? "未测";
}

export function formatRisingRatio(group: PlatformCaliberGroup): string {
  if (
    group.rising_trend_ratio === null ||
    group.rising_trend_ratio === undefined
  ) {
    return "样本不足";
  }
  return `${(group.rising_trend_ratio * 100).toFixed(1)}%`;
}

export function describeCaliberGroup(group: PlatformCaliberGroup): string {
  if (group.stat_caliber === "不可获取") return "不可获取";
  if (group.platform_code === "FB") {
    return `手工维护 ${group.manual_count} 条`;
  }
  if (group.unevaluated_count > 0 && group.measured_count === 0) {
    return "待首次刷新";
  }
  if (group.unevaluated_count > 0) {
    return `含 ${group.unevaluated_count} 条待首次刷新`;
  }
  return "自动采集";
}

export type PlatformSpecRow = Readonly<{
  platformCode: string;
  platform: string;
  displayName: string;
  primaryCaliber: string;
  secondaryCaliber: string;
  primaryField: string;
  secondaryField: string;
  collectionMode: string;
  boundaryNote: string;
}>;

const FALLBACK_SPECS: PlatformCaliberSpec[] = [
  {
    short_code: "IG",
    display_name: "Instagram",
    primary_caliber: "帖子量",
    secondary_caliber: "平均互动量",
    primary_field: "post_count",
    secondary_field: "avg_engagement",
    collection_mode: "auto_offline",
    boundary_note: "Instagram 自动采集以关联帖子量为主，平均互动量为辅",
  },
  {
    short_code: "TT",
    display_name: "TikTok",
    primary_caliber: "浏览量",
    secondary_caliber: "视频量",
    primary_field: "view_count",
    secondary_field: "publish_count",
    collection_mode: "auto_offline",
    boundary_note: "TikTok 自动采集以话题累计播放量为主，发布视频量为辅",
  },
  {
    short_code: "YT",
    display_name: "YouTube",
    primary_caliber: "浏览量",
    secondary_caliber: "视频量",
    primary_field: "view_count",
    secondary_field: "video_count",
    collection_mode: "auto_offline",
    boundary_note: "YouTube 自动采集以关联视频播放量为主，发布视频量为辅",
  },
  {
    short_code: "FB",
    display_name: "Facebook",
    primary_caliber: "其他",
    secondary_caliber: "不可获取",
    primary_field: "manual_primary",
    secondary_field: "manual_secondary",
    collection_mode: "manual_only",
    boundary_note: "Facebook 仅支持手工录入或导入维护",
  },
];

const PLATFORM_ORDER: Record<string, number> = {
  IG: 0,
  TT: 1,
  YT: 2,
  FB: 3,
};

export function buildPlatformSpecRows(
  meta: TopicRadarMeta | undefined,
): PlatformSpecRow[] {
  const specs = meta?.platform_caliber_specs;
  let entries: PlatformCaliberSpec[];
  if (specs && Object.keys(specs).length > 0) {
    entries = Object.values(specs);
  } else {
    entries = FALLBACK_SPECS;
  }
  return entries
    .map((spec) => ({
      platformCode:
        spec.short_code ||
        PLATFORM_SHORT_CODES[spec.display_name.toLowerCase()] ||
        "未测",
      platform: spec.display_name.toLowerCase(),
      displayName: spec.display_name,
      primaryCaliber: spec.primary_caliber,
      secondaryCaliber: spec.secondary_caliber,
      primaryField: spec.primary_field,
      secondaryField: spec.secondary_field,
      collectionMode: spec.collection_mode,
      boundaryNote: spec.boundary_note,
    }))
    .sort(
      (left, right) =>
        (PLATFORM_ORDER[left.platformCode] ?? 99) -
        (PLATFORM_ORDER[right.platformCode] ?? 99),
    );
}

export function caliberOrder(caliber: string): number {
  const index = (STAT_CALIBERS as readonly string[]).indexOf(caliber);
  return index >= 0 ? index : 99;
}

export function sortCaliberGroups(
  groups: readonly PlatformCaliberGroup[],
): PlatformCaliberGroup[] {
  return [...groups].sort((left, right) => {
    const platformDiff =
      (PLATFORM_ORDER[left.platform_code] ?? 99) -
      (PLATFORM_ORDER[right.platform_code] ?? 99);
    if (platformDiff !== 0) return platformDiff;
    return caliberOrder(left.stat_caliber) - caliberOrder(right.stat_caliber);
  });
}

export function summarizeAnalyticsBoundary(
  summary: AnalyticsSummary | null | undefined,
): string {
  if (!summary) return "尚待读取分析数据";
  const total = formatCount(summary.total) ?? "未测";
  const matrix = summary.country_category_matrix;
  const covered = formatCount(matrix?.covered_cells) ?? "未测";
  const gaps = formatCount(matrix?.gap_cells) ?? "未测";
  return `全量词条 ${total} 条 · 已覆盖 ${covered} 格 · 缺词 ${gaps} 格`;
}

export function findCountryRow(
  summary: AnalyticsSummary | null | undefined,
  countryCode: string,
) {
  return summary?.country_category_matrix.rows.find(
    (row) => row.country_code === countryCode,
  );
}

export function platformCodeFor(platform: string): string {
  const canonical = normalizePlatformValue(platform);
  return PLATFORM_SHORT_CODES[canonical] ?? platform.toUpperCase();
}
