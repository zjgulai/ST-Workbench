import type {
  ViralMechanismCluster,
  ViralThreeActSegment,
  ViralsSummary,
} from "@/lib/api/trend-workbench";

export const ACT_TIMECODES = ["00-03s", "03-15s", "15-30s"] as const;

export function resolveActTimecode(index: number): string {
  return ACT_TIMECODES[index] ?? "00-30s";
}

export function resolveRecommendationDotVar(label: string): string {
  if (label.includes("优先") || label.includes("推荐")) {
    return "var(--dot-healthy)";
  }
  if (label.includes("节日") || label.includes("热点")) {
    return "var(--dot-warning)";
  }
  if (label.includes("竞争") || label.includes("待观察")) {
    return "var(--dot-neutral)";
  }
  return "var(--dot-brand)";
}

export function summarizeViralMechanisms(
  mechanisms: readonly ViralMechanismCluster[],
  summary?: ViralsSummary | null,
): Readonly<{
  priorityCount: number;
  evergreenCount: number;
  seasonalCount: number;
  totalCount: number;
}> {
  const fromSummary = summary?.mechanism_summary;
  if (
    fromSummary &&
    typeof fromSummary.priority_count === "number" &&
    typeof fromSummary.evergreen_count === "number" &&
    typeof fromSummary.seasonal_count === "number"
  ) {
    return {
      priorityCount: fromSummary.priority_count,
      evergreenCount: fromSummary.evergreen_count,
      seasonalCount: fromSummary.seasonal_count,
      totalCount:
        typeof fromSummary.total_mechanisms === "number"
          ? fromSummary.total_mechanisms
          : fromSummary.priority_count +
            fromSummary.evergreen_count +
            fromSummary.seasonal_count,
    };
  }
  let priorityCount = 0;
  let evergreenCount = 0;
  let seasonalCount = 0;
  for (const item of mechanisms) {
    if (item.is_high_replicable_low_saturation) {
      priorityCount += 1;
    } else if (item.is_seasonal_skewed) {
      seasonalCount += 1;
    } else {
      evergreenCount += 1;
    }
  }
  return {
    priorityCount,
    evergreenCount,
    seasonalCount,
    totalCount: priorityCount + evergreenCount + seasonalCount,
  };
}

export function buildViralOutlineText(
  cluster: ViralMechanismCluster,
  segments: readonly ViralThreeActSegment[],
  resolveHeading: (segment: ViralThreeActSegment, index: number) => string,
): string {
  const lines: string[] = [
    `拍法参考：${cluster.name || "未命名拍法"}`,
  ];
  const summary =
    cluster.summary?.trim() ||
    cluster.saturation?.summary?.trim() ||
    cluster.definition?.trim();
  if (summary) {
    lines.push(`核心思路：${summary}`);
  }
  segments.forEach((segment, index) => {
    const timecode = resolveActTimecode(index);
    const heading = resolveHeading(segment, index);
    lines.push("");
    lines.push(`[${timecode}] ${heading}`);
    lines.push(`这步要做什么：${segment.goal?.trim() || "待更新"}`);
    lines.push(`画面怎么拍：${segment.visual_direction?.trim() || "待更新"}`);
    lines.push(`口播/字幕参考：${segment.script_cue?.trim() || "待更新"}`);
    lines.push(`为什么有效：${segment.evidence_anchor?.trim() || "待更新"}`);
  });
  return lines.join("\n");
}
