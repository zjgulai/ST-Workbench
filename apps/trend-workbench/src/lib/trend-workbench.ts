import type {
  BriefItem,
  DraftApprovalChecklistItem,
  DraftDisclosureCheck,
  DraftItem,
  SourcesCapabilityGroup,
  SourcesMetric,
  SourcesRegistryResponse,
  ViralMechanismCluster,
  ViralsSummary,
  VocSummary,
} from "./api/trend-workbench";
import type {
  MetricStatus,
  MetricTileProps,
  StatusBadgeVariant,
} from "./metric-display";

/**
 * 起势工作台纯逻辑辅助模块（零 React、零运行时依赖，可由 node --test 直接导入）。
 * 严守 A2：缺失、未测、样本不足必须显式展示中文语义词，禁止任何破折号占位。
 */

export const DRAFT_IRON_LAW =
  "证据边界铁律：离线夹具与受限样本不等于全网真相 · 机器输出趋势判据与多身份草稿，最终选题与发布须经人工拍板";

export const COUNTRY_DISCLOSURE_MAP: Readonly<Record<string, string>> = {
  DE: "Anzeige / Werbung",
  FR: "Collaboration commerciale",
  UK: "Ad / Gifted partnership",
  ES: "Publicidad",
  IT: "Pubblicità",
  PL: "Współpraca reklamowa",
  Global: "Paid partnership / Sponsored",
  NL: "Advertentie / Betaalde samenwerking",
};

export type CountryDisclosure = Readonly<{
  countryCode: string;
  label: string;
  note: string;
}>;

export function normalizeCountryCode(countryCode?: string | null): string {
  const raw = typeof countryCode === "string" ? countryCode.trim() : "";
  if (raw.length === 0) return "Global";
  const upper = raw.toUpperCase();
  if (upper === "GB" || upper === "UK" || upper.startsWith("EN-GB")) {
    return "UK";
  }
  if (upper === "GLOBAL" || upper === "INTL" || upper === "ALL") {
    return "Global";
  }
  const prefix = upper.split(/[-_]/)[0] ?? upper;
  if (prefix === "GB" || prefix === "UK") return "UK";
  return prefix.length > 0 ? prefix : "Global";
}

export function resolveCountryDisclosure(
  countryCode: string | null | undefined,
): CountryDisclosure {
  const normalized = normalizeCountryCode(countryCode);
  const label =
    COUNTRY_DISCLOSURE_MAP[normalized] ?? COUNTRY_DISCLOSURE_MAP.Global;
  const note = `当地商业披露标签独立隔离展示：需在开头口播、画面角标或文案首行明示「${label}」，禁止隐藏`;
  return {
    countryCode: normalized,
    label,
    note,
  };
}

/* -------------------------------------------------------------------------- */
/* Number / status helpers                                                     */
/* -------------------------------------------------------------------------- */

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "未测";
  }
  const rounded = Number.isInteger(value)
    ? String(value)
    : value.toFixed(1).replace(/\.0$/, "");
  const negative = rounded.startsWith("-");
  const absolute = negative ? rounded.slice(1) : rounded;
  const [intPart, decPart] = absolute.split(".");
  const grouped = (intPart ?? "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const body = decPart ? `${grouped}.${decPart}` : grouped;
  return negative ? `-${body}` : body;
}

export function formatMillionPlay(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) {
    return "未测";
  }
  const abs = Math.abs(n);
  if (abs >= 10000) {
    const wan = n / 10000;
    const rounded = Math.round(wan * 10) / 10;
    const isInteger = Math.abs(rounded - Math.round(rounded)) < 1e-9;
    const text = isInteger
      ? String(Math.round(rounded))
      : rounded.toFixed(1).replace(/\.0$/, "");
    return `${text} 万`;
  }
  return formatCount(n);
}

function resolveMissingStatus(
  sourceState: string | undefined,
  d10State: string | undefined,
  hasSummary: boolean,
): MetricStatus {
  if (!hasSummary) return "unconfigured";
  if (sourceState === "not_built" || d10State === "unconfigured") {
    return "not_built";
  }
  return "unconfigured";
}

function resolveSnapshotStatus(sourceState: string | undefined): MetricStatus {
  switch (sourceState) {
    case "live":
      return "live";
    case "pending_quota":
      return "pending_quota";
    case "broken":
      return "broken";
    case "not_built":
      return "not_built";
    case "limited":
      return "limited";
    default:
      return "limited";
  }
}

/* -------------------------------------------------------------------------- */
/* VOC metrics                                                                 */
/* -------------------------------------------------------------------------- */

function resolveVocFrameCount(
  summary: VocSummary,
  frameKey: string,
): number | null {
  const fromCounts = finiteNumber(summary.counts?.frame_counts?.[frameKey]);
  if (fromCounts !== null) return fromCounts;
  const frames = summary.frames ?? [];
  for (const frame of frames) {
    const key = frame.frame_id ?? frame.frame ?? frame.key ?? frame.name ?? "";
    if (key === frameKey) {
      const count =
        finiteNumber(frame.count) ??
        finiteNumber(frame.canonical_records) ??
        finiteNumber(frame.raw_objects);
      if (count !== null) return count;
    }
  }
  return null;
}

export function buildVocMetricTiles(
  summary: VocSummary | null | undefined,
): MetricTileProps[] {
  const sourceState = summary?.evidence_boundary?.source_state;
  const d10State = summary?.d10_state;
  const hasSummary = Boolean(summary);
  const canonical = finiteNumber(summary?.counts?.canonical_records);
  const absent =
    !summary ||
    sourceState === "not_built" ||
    d10State === "unconfigured" ||
    (canonical === null && finiteNumber(summary.counts?.raw_objects) === null);

  if (absent) {
    const missingStatus = resolveMissingStatus(sourceState, d10State, hasSummary);
    const missingTarget =
      "流水线冻结产物未接入或尚未建设，不展示伪造原声数值或定量情绪占比";
    const missingWindow = "run-20261029-v2 冻结产物未接入";
    return [
      {
        label: "去重有效原声样本",
        value: null,
        unit: "条",
        window: missingWindow,
        samplingLayer: "unmeasured",
        sampleN: null,
        minN: 30,
        status: missingStatus,
        target: missingTarget,
      },
      {
        label: "框架归属记录",
        value: null,
        unit: "条",
        window: missingWindow,
        samplingLayer: "unmeasured",
        sampleN: null,
        minN: 30,
        status: missingStatus,
        target: missingTarget,
      },
      {
        label: "正式定量负向占比",
        value: null,
        unit: "占比",
        window: missingWindow,
        samplingLayer: "unmeasured",
        sampleN: null,
        minN: 8,
        status: missingStatus,
        target: missingTarget,
      },
      {
        label: "当前工作区已引用原声简报数",
        value: null,
        unit: "份",
        window: "当前工作区",
        samplingLayer: "unmeasured",
        sampleN: null,
        minN: 0,
        status: missingStatus,
        target: missingTarget,
      },
    ];
  }

  const raw = finiteNumber(summary?.counts?.raw_objects);
  const memberships = finiteNumber(summary?.counts?.frame_memberships);
  const metricRows = finiteNumber(
    summary?.counts?.metric_rows ?? summary?.metric_rows_count,
  );
  const briefRefCount = finiteNumber(summary?.workspace_brief_ref_count) ?? 0;
  const windowText = summary?.evidence_boundary?.window ?? "run-20261029-v2 冻结产物";
  const observedAt =
    summary?.generated_at ??
    summary?.evidence_boundary?.freshness?.observed_at ??
    null;
  const baseStatus = resolveSnapshotStatus(sourceState);

  const natural = resolveVocFrameCount(summary as VocSummary, "natural");
  const diagnostic = resolveVocFrameCount(summary as VocSummary, "diagnostic");
  const qualitativeSeed = resolveVocFrameCount(
    summary as VocSummary,
    "qualitative_seed",
  );
  const tiktokShop = resolveVocFrameCount(
    summary as VocSummary,
    "tiktok_shop_verified",
  );
  const frameText = `natural ${formatCount(natural)} / diagnostic ${formatCount(diagnostic)} / qualitative_seed ${formatCount(qualitativeSeed)} / tiktok_shop_verified ${formatCount(tiktokShop)}`;

  const canonicalStatus: MetricStatus =
    canonical === null
      ? "unevaluated"
      : canonical < 30
        ? "insufficient_sample"
        : baseStatus;
  const membershipsStatus: MetricStatus =
    memberships === null
      ? "unevaluated"
      : memberships < 30
        ? "insufficient_sample"
        : baseStatus;

  return [
    {
      label: "去重有效原声样本",
      value: canonical,
      unit: "条",
      window: windowText,
      samplingLayer: "snapshot_archive",
      sampleN: canonical,
      minN: 30,
      status: canonicalStatus,
      target: `raw_objects ${formatCount(raw)} 规范化去重为 canonical_records ${formatCount(canonical)}；四框架归属另计 ${formatCount(memberships)} 条，严禁跨框架累加`,
      provenance: "snapshot_archive",
      basis: "canonical-records.jsonl 去重计数；非概率样本，不等同全网情绪分布",
      observedAt,
    },
    {
      label: "框架归属记录",
      value: memberships,
      unit: "条",
      window: windowText,
      samplingLayer: "snapshot_archive",
      sampleN: memberships,
      minN: 30,
      status: membershipsStatus,
      target: `${frameText}；分平台 reddit / tiktok_shop 严禁跨框架混算`,
      provenance: "snapshot_archive",
      basis: "frame_memberships 四框架独立分母，只可逐框架描述，禁止跨框架百分比比较",
      observedAt,
    },
    {
      label: "正式定量负向占比",
      value: null,
      unit: "占比",
      window: windowText,
      samplingLayer: "snapshot_archive",
      sampleN: 0,
      minN: 8,
      status: "unevaluated",
      target: "G7 双编码员未校准，metric_rows=0；定量情绪占比锁定为未测",
      provenance: "snapshot_archive",
      basis: `g7_status=${summary?.g7_status ?? "BLOCKED"}；metric_rows=${formatCount(metricRows)}；双编码员与逐字段 agreement 未执行`,
      observedAt,
    },
    {
      label: "当前工作区已引用原声简报数",
      value: briefRefCount,
      unit: "份",
      window: "当前工作区",
      samplingLayer: "derived",
      sampleN: briefRefCount,
      minN: 0,
      status: "limited",
      target: "统计当前工作区已绑定 VOC 原声证据的选题简报数",
      provenance: "snapshot_archive",
      basis: "按当前工作区选题简报中 voc_record_ids 非空计数",
      observedAt,
    },
  ];
}

/* -------------------------------------------------------------------------- */
/* Virals metrics                                                              */
/* -------------------------------------------------------------------------- */

export function buildViralsMetricTiles(
  summary: ViralsSummary | null | undefined,
): MetricTileProps[] {
  const sourceState = summary?.evidence_boundary?.source_state;
  const d10State = summary?.d10_state;
  const hasSummary = Boolean(summary);
  const sourceStatus = summary?.sample_overview?.source_status;
  const absent =
    !summary ||
    sourceState === "not_built" ||
    d10State === "unconfigured" ||
    (summary.sample_overview === undefined && (summary.mechanisms?.length ?? 0) === 0);

  if (absent) {
    const missingStatus = resolveMissingStatus(sourceState, d10State, hasSummary);
    const missingTarget =
      "爆款冻结快照未接入或尚未建设，不展示伪造样本量或机制族数";
    const missingWindow = "abi_migtest 2026-10 本地快照未接入";
    return [
      {
        label: "爆款样本量（去重视频）",
        value: null,
        unit: "条",
        window: missingWindow,
        samplingLayer: "unmeasured",
        sampleN: null,
        minN: 30,
        status: missingStatus,
        target: missingTarget,
      },
      {
        label: "评论联动样本",
        value: null,
        unit: "条",
        window: missingWindow,
        samplingLayer: "unmeasured",
        sampleN: null,
        minN: 30,
        status: missingStatus,
        target: missingTarget,
      },
      {
        label: "非万圣节常态样本",
        value: null,
        unit: "条",
        window: missingWindow,
        samplingLayer: "unmeasured",
        sampleN: null,
        minN: 30,
        status: missingStatus,
        target: missingTarget,
      },
      {
        label: "高可复刻低饱和机制族",
        value: null,
        unit: "族",
        window: missingWindow,
        samplingLayer: "unmeasured",
        sampleN: null,
        minN: 30,
        status: missingStatus,
        target: missingTarget,
      },
    ];
  }

  const sample = summary?.sample_overview;
  const season = summary?.seasonality_warning;
  const mechanisms = summary?.mechanisms ?? [];
  const nVideos = finiteNumber(sample?.n_videos);
  const commentsTotal = finiteNumber(sample?.comments_total);
  const commentsParsed = finiteNumber(sample?.comments_parsed);
  const nonHalloween = finiteNumber(season?.non_halloween_videos);
  const halloweenVideos = finiteNumber(season?.halloween_videos);
  const halloweenPctRaw =
    finiteNumber(season?.halloween_share_pct) ??
    (finiteNumber(season?.halloween_share) !== null
      ? Math.round((finiteNumber(season?.halloween_share) ?? 0) * 1000) / 10
      : null);
  const halloweenPctText =
    halloweenPctRaw !== null ? `${formatCount(halloweenPctRaw)}%` : "未测";
  const windowLabel = sample?.window_label
    ? `${sample.window_label} 本地快照`
    : "2026-10 本地快照";
  const observedAt =
    sample?.generated_at ??
    summary?.evidence_boundary?.freshness?.observed_at ??
    null;
  const isStale =
    Boolean(summary?.evidence_boundary?.freshness?.is_stale) ||
    d10State === "stale" ||
    sourceStatus === "snapshot_only";
  const staleStatus: MetricStatus = isStale
    ? "stale"
    : resolveSnapshotStatus(sourceState);
  const highLowCount = mechanisms.filter((mechanism) =>
    Boolean(mechanism.is_high_replicable_low_saturation),
  ).length;
  const totalMechanisms = mechanisms.length;

  const videoStatus: MetricStatus =
    nVideos === null
      ? "unevaluated"
      : nVideos < 30
        ? "insufficient_sample"
        : staleStatus;
  const commentsStatus: MetricStatus =
    commentsTotal === null
      ? "unevaluated"
      : commentsTotal < 30
        ? "insufficient_sample"
        : staleStatus;
  const nonHalloweenStatus: MetricStatus =
    nonHalloween === null
      ? "unevaluated"
      : nonHalloween < 30
        ? "insufficient_sample"
        : staleStatus;
  const mechanismStatus: MetricStatus =
    nVideos === null
      ? "unevaluated"
      : nVideos < 30
        ? "insufficient_sample"
        : staleStatus;

  return [
    {
      label: "爆款样本量（去重视频）",
      value: nVideos,
      unit: "条",
      window: windowLabel,
      samplingLayer: "snapshot_archive",
      sampleN: nVideos,
      minN: 30,
      status: videoStatus,
      target: `${sample?.sampling ?? "392 个 hashtag × 43 天 top20 采样"}；非随机历史快照，source_status=${sourceStatus ?? "snapshot_only"}`,
      provenance: "snapshot_archive",
      basis: "按视频 ID 去重计数；peak_play 为抓取峰值而非生命周期总播放",
      observedAt,
      isStale,
    },
    {
      label: "评论联动样本",
      value: commentsTotal,
      unit: "条",
      window: windowLabel,
      samplingLayer: "snapshot_archive",
      sampleN: commentsTotal,
      minN: 30,
      status: commentsStatus,
      target: `本地快照关联评论总数 ${formatCount(commentsTotal)} 条；已解析 ${formatCount(commentsParsed)} 条；评论用于需求提炼，不做全网情绪估计`,
      provenance: "snapshot_archive",
      basis: "来自本地快照 raw.si_tiktok_comment 行数，非全量实时抓取",
      observedAt,
      isStale,
    },
    {
      label: "非万圣节常态样本",
      value: nonHalloween,
      unit: "条",
      window: windowLabel,
      samplingLayer: "snapshot_archive",
      sampleN: nonHalloween,
      minN: 30,
      status: nonHalloweenStatus,
      target: `万圣节 ${formatCount(halloweenVideos)} 条占 ${halloweenPctText}；隔离季节偏态后保留 ${formatCount(nonHalloween)} 条常态样本`,
      provenance: "snapshot_archive",
      basis: "季节偏态隔离：高可复刻与饱和度判断优先以非万圣节 224 条为基准",
      observedAt,
      isStale,
    },
    {
      label: "高可复刻低饱和机制族",
      numerator: highLowCount,
      denominator: totalMechanisms,
      unit: "族",
      window: windowLabel,
      samplingLayer: "snapshot_archive",
      sampleN: nVideos,
      minN: 30,
      status: mechanismStatus,
      target: `高可复刻且低饱和机制族 ${highLowCount} 族 / 共 ${totalMechanisms} 族；依据可复刻性分档与非万圣节饱和度空白格判定`,
      provenance: "snapshot_archive",
      basis: "机制族来自 10 族骨架，仅描述当前 288 条快照样本",
      observedAt,
      isStale,
    },
  ];
}

/* -------------------------------------------------------------------------- */
/* Briefs helpers                                                              */
/* -------------------------------------------------------------------------- */

export type BriefCompletenessInput = Readonly<{
  primary_item_id?: string | null;
  hashtag_ids?: string[] | null;
  profile_id?: string | null;
  voc_record_ids?: string[] | null;
  viral_cluster_id?: string | null;
}>;

export type BriefEvidenceCompletenessResult = Readonly<{
  hasHashtag: boolean;
  hasProfile: boolean;
  hasVoc: boolean;
  hasViral: boolean;
  readyCount: number;
  totalCount: number;
  missingLabels: string[];
}>;

export function assessBriefEvidenceCompleteness(
  brief:
    | Pick<
        BriefItem,
        | "primary_item_id"
        | "hashtag_ids"
        | "profile_id"
        | "voc_record_ids"
        | "viral_cluster_id"
      >
    | BriefCompletenessInput,
): BriefEvidenceCompletenessResult {
  const hasHashtag =
    (Array.isArray(brief.hashtag_ids) && brief.hashtag_ids.length > 0) ||
    Boolean(
      typeof brief.primary_item_id === "string" &&
        brief.primary_item_id.trim().length > 0,
    );
  const hasProfile = Boolean(
    typeof brief.profile_id === "string" && brief.profile_id.trim().length > 0,
  );
  const hasVoc =
    Array.isArray(brief.voc_record_ids) && brief.voc_record_ids.length > 0;
  const hasViral = Boolean(
    typeof brief.viral_cluster_id === "string" &&
      brief.viral_cluster_id.trim().length > 0,
  );

  const missingLabels: string[] = [];
  if (!hasHashtag) missingLabels.push("Hashtag 未关联");
  if (!hasProfile) missingLabels.push("产品档案未关联");
  if (!hasVoc) missingLabels.push("VOC 原声未关联");
  if (!hasViral) missingLabels.push("爆款机制未关联");

  const flags = [hasHashtag, hasProfile, hasVoc, hasViral];
  const readyCount = flags.filter(Boolean).length;

  return {
    hasHashtag,
    hasProfile,
    hasVoc,
    hasViral,
    readyCount,
    totalCount: 4,
    missingLabels,
  };
}

export function buildBriefMetricTiles(
  briefs: BriefItem[] | BriefItem | null | undefined,
): MetricTileProps[] {
  const list = Array.isArray(briefs) ? briefs : briefs ? [briefs] : [];
  const total = list.length;
  const pendingCount = list.filter(
    (brief) => brief.status === "pending_approval" || brief.status === "draft",
  ).length;
  const convertedCount = list.filter(
    (brief) =>
      brief.status === "converted_to_draft" || brief.status === "approved",
  ).length;
  const readyCount = list.filter((brief) => {
    const completeness = brief.evidence_completeness;
    if (completeness) {
      const resolved =
        finiteNumber(completeness.ready_count) ??
        finiteNumber(completeness.readyCount);
      if (resolved !== null) return resolved >= 4;
      const flags = [
        completeness.has_hashtag,
        completeness.has_profile,
        completeness.has_voc,
        completeness.has_viral,
      ];
      if (flags.every((flag) => typeof flag === "boolean")) {
        return flags.filter(Boolean).length >= 4;
      }
    }
    return assessBriefEvidenceCompleteness(brief).readyCount >= 4;
  }).length;

  const hasBriefs = total > 0;
  const baseStatus: MetricStatus = hasBriefs ? "limited" : "empty";

  return [
    {
      label: "简报总数",
      value: total,
      unit: "份",
      window: "当前工作区",
      samplingLayer: "derived",
      sampleN: total,
      minN: 0,
      status: baseStatus,
      target:
        "当前工作区选题简报总数，覆盖 draft / pending_approval / approved / rejected / converted_to_draft",
      basis: "按 GET /api/trend-workbench/briefs 返回总数计数",
    },
    {
      label: "待拍板待审",
      ...(hasBriefs
        ? { numerator: pendingCount, denominator: total }
        : { value: null }),
      unit: "份",
      window: "当前工作区",
      samplingLayer: "derived",
      sampleN: total,
      minN: 0,
      status: baseStatus,
      target: `待人工拍板或待补证简报数（status 为 pending_approval 或 draft，占全部 ${total} 份）`,
      basis: "仅统计当前工作区尚未完成人工拍板的简报",
    },
    {
      label: "已转双身份草稿",
      ...(hasBriefs
        ? { numerator: convertedCount, denominator: total }
        : { value: null }),
      unit: "份",
      window: "当前工作区",
      samplingLayer: "derived",
      sampleN: total,
      minN: 0,
      status: baseStatus,
      target: `已完成拍板并生成双身份草稿的简报数（status 为 converted_to_draft 或 approved，占全部 ${total} 份）`,
      basis: "拍板立项与双身份草稿生成均经人工动作触发",
    },
    {
      label: "三源证据齐备率",
      ...(hasBriefs
        ? { numerator: readyCount, denominator: total }
        : { value: null }),
      unit: "份",
      window: "当前工作区",
      samplingLayer: "derived",
      sampleN: total,
      minN: 0,
      status: baseStatus,
      target:
        "同时关联 Hashtag、产品档案、VOC 原声证据与爆款机制族（ready_count===4）的简报齐备率",
      basis: `四源证据齐备简报 ${readyCount} 份 / 全部 ${total} 份`,
    },
  ];
}

/* -------------------------------------------------------------------------- */
/* Drafts helpers                                                              */
/* -------------------------------------------------------------------------- */

export function getDraftCheckId(check: DraftDisclosureCheck): string {
  return (
    check.id ?? check.key ?? check.check_id ?? check.name ?? check.label ?? ""
  );
}

export function getDraftCheckLabel(check: DraftDisclosureCheck): string {
  return (
    check.label ??
    check.label_zh ??
    check.name ??
    check.id ??
    check.key ??
    check.check_id ??
    "披露隔离检查"
  );
}

export function buildDraftsMetricTiles(
  draft: DraftItem | null | undefined,
): MetricTileProps[] {
  if (!draft) {
    const missingTarget = "当前尚未选择或生成双身份草稿，不展示伪造进度数值";
    return [
      {
        label: "双身份脚本数",
        value: null,
        unit: "份",
        window: "多身份草稿",
        samplingLayer: "unmeasured",
        sampleN: null,
        minN: 1,
        status: "unconfigured",
        target: missingTarget,
      },
      {
        label: "锁定事实锚点数",
        value: null,
        unit: "条",
        window: "多身份草稿",
        samplingLayer: "unmeasured",
        sampleN: null,
        minN: 0,
        status: "unconfigured",
        target: missingTarget,
      },
      {
        label: "披露隔离检查通过数",
        value: null,
        unit: "项",
        window: "多身份草稿",
        samplingLayer: "unmeasured",
        sampleN: null,
        minN: 0,
        status: "unconfigured",
        target: missingTarget,
      },
      {
        label: "人工拍板复选进度",
        value: null,
        unit: "项",
        window: "多身份草稿",
        samplingLayer: "unmeasured",
        sampleN: null,
        minN: 0,
        status: "unconfigured",
        target: missingTarget,
      },
    ];
  }

  const anchors = draft.fact_anchors ?? [];
  const verifiedAnchors = anchors.filter(
    (anchor) => anchor.verified !== false,
  ).length;
  const checks = draft.disclosure_checks ?? [];
  const passedChecks = checks.filter((check) => check.passed === true).length;
  const totalChecks = checks.length;
  const checklist = draft.approval_checklist ?? [];
  const checkedCount = checklist.filter((item) => item.checked === true).length;
  const totalChecklist = checklist.length;
  const windowText = `草稿 v${draft.version ?? 1}`;
  const statusBase: MetricStatus = "limited";

  return [
    {
      label: "双身份脚本数",
      value: 2,
      unit: "份",
      window: windowText,
      samplingLayer: "derived",
      sampleN: 2,
      minN: 1,
      status: statusBase,
      target:
        "素人真实痛点测评号（KOC）与品牌官方专业发声号（Official）两套独立口播脚本；不自动发布",
      basis: "离线确定性模板生成，必须经人工拍板后锁稿",
    },
    {
      label: "锁定事实锚点数",
      value: verifiedAnchors,
      unit: "条",
      window: windowText,
      samplingLayer: "derived",
      sampleN: anchors.length,
      minN: 0,
      status: anchors.length > 0 ? statusBase : "empty",
      target: `来自产品档案五维原生词素的可溯源事实锚点，已核验 ${verifiedAnchors} / 共 ${anchors.length} 条`,
      basis: "仅使用 profile 字段客观词素，不新增虚构成分或疗效声明",
    },
    {
      label: "披露隔离检查通过数",
      ...(totalChecks > 0
        ? { numerator: passedChecks, denominator: totalChecks }
        : { value: null }),
      unit: "项",
      window: windowText,
      samplingLayer: "derived",
      sampleN: totalChecks,
      minN: 0,
      status: totalChecks > 0 ? statusBase : "empty",
      target:
        "商业披露隔离、G7 量化情绪阻断排除、事实锚点锁定、非医疗安全边界、FC 禁止结论与不自动发布检查",
      basis: `通过 ${passedChecks} 项 / 共 ${totalChecks} 项披露隔离检查`,
    },
    {
      label: "人工拍板复选进度",
      numerator: checkedCount,
      denominator: totalChecklist,
      unit: "项",
      window: windowText,
      samplingLayer: "derived",
      sampleN: totalChecklist,
      minN: 0,
      status: draft.status === "locked" ? "limited" : "limited",
      target:
        "锁稿前必须逐项勾选人工拍板复选清单；未全部勾选或披露检查未通过时禁止锁稿",
      basis: `已勾选 ${checkedCount} 项 / 共 ${totalChecklist} 项`,
    },
  ];
}

export type DraftLockReadiness = Readonly<{
  ready: boolean;
  uncheckedCount: number;
  failedDisclosureCount: number;
  message: string;
}>;

export function isDraftReadyToLock(
  checklist: DraftApprovalChecklistItem[] | undefined,
  disclosureChecks?: DraftDisclosureCheck[],
): DraftLockReadiness {
  const requiredItems = (checklist ?? []).filter(
    (item) => item.required !== false,
  );
  const uncheckedCount = requiredItems.filter(
    (item) => item.checked !== true,
  ).length;
  const failedDisclosureCount = (disclosureChecks ?? []).filter(
    (check) => check.passed !== true,
  ).length;

  if (requiredItems.length === 0) {
    const message =
      failedDisclosureCount > 0
        ? `缺少人工拍板复选清单，且有 ${failedDisclosureCount} 项披露隔离检查未通过，禁止锁稿`
        : "缺少人工拍板复选清单，禁止锁稿";
    return {
      ready: false,
      uncheckedCount: 0,
      failedDisclosureCount,
      message,
    };
  }

  if (uncheckedCount > 0 && failedDisclosureCount > 0) {
    return {
      ready: false,
      uncheckedCount,
      failedDisclosureCount,
      message: `尚有 ${uncheckedCount} 项人工拍板复选清单未勾选，且 ${failedDisclosureCount} 项披露隔离检查未通过，禁止锁稿`,
    };
  }
  if (uncheckedCount > 0) {
    return {
      ready: false,
      uncheckedCount,
      failedDisclosureCount,
      message: `尚有 ${uncheckedCount} 项人工拍板复选清单未勾选，禁止锁稿`,
    };
  }
  if (failedDisclosureCount > 0) {
    return {
      ready: false,
      uncheckedCount,
      failedDisclosureCount,
      message: `有 ${failedDisclosureCount} 项披露隔离检查未通过，禁止锁稿`,
    };
  }
  return {
    ready: true,
    uncheckedCount: 0,
    failedDisclosureCount: 0,
    message: "全部人工拍板复选清单已勾选且披露隔离检查通过，可执行人工锁稿",
  };
}

function formatAnchorValue(value: unknown): string {
  if (value === null || value === undefined) return "未测";
  if (Array.isArray(value)) {
    const parts = value
      .map((entry) => String(entry).trim())
      .filter((entry) => entry.length > 0);
    return parts.length > 0 ? parts.join("、") : "未测";
  }
  const text = String(value).trim();
  return text.length > 0 ? text : "未测";
}

function resolveDraftStatusLabel(status: string | null | undefined): string {
  if (status === "locked") return "已锁稿（人工拍板）";
  if (status === "pending_signoff") return "待人工拍板（未锁稿）";
  return status && status.trim().length > 0 ? status : "未测";
}

export function buildDraftMarkdown(draft: DraftItem): string {
  const disclosure = resolveCountryDisclosure(draft.country_code);
  const brief = draft.brief ?? null;
  const briefTitle = draft.brief_title ?? brief?.title ?? "未关联简报";
  const briefId = draft.brief_id ?? brief?.id ?? "未关联";
  const profileName =
    draft.profile_name ?? brief?.profile_name ?? "未关联产品档案";
  const koc = draft.koc_script ?? {};
  const official = draft.official_script ?? {};
  const kocDisclosure = koc.commercial_disclosure || disclosure.label;
  const officialDisclosure =
    official.commercial_disclosure || disclosure.label;
  const hashtags = draft.embedded_hashtags ?? [];
  const anchors = draft.fact_anchors ?? [];
  const checks = draft.disclosure_checks ?? [];
  const checklist = draft.approval_checklist ?? [];

  const lines: string[] = [];
  lines.push(`# 双身份口播草稿 · ${briefTitle}`);
  lines.push("");
  lines.push(`- 草稿 ID：${draft.id}`);
  lines.push(`- 关联简报：${briefTitle}（${briefId}）`);
  lines.push(`- 关联产品档案：${profileName}`);
  lines.push(`- 目标国家 / 语种：${disclosure.countryCode} / ${draft.locale || "未测"}`);
  lines.push(
    `- 版本与状态：v${draft.version ?? 1} · ${resolveDraftStatusLabel(draft.status)}`,
  );
  lines.push(
    `- 生成模式：${draft.generation_mode ?? "deterministic_template"}`,
  );
  lines.push("");
  lines.push("## 商业披露隔离块（当地法规标签）");
  lines.push(`披露标签：${disclosure.label}`);
  lines.push(`披露说明：${koc.commercial_disclosure_note ?? disclosure.note}`);
  lines.push("");
  lines.push("## 绑定原生 Hashtag（Unicode NFC 保真）");
  if (hashtags.length > 0) {
    for (const hashtag of hashtags) {
      lines.push(`- ${hashtag}`);
    }
  } else {
    lines.push("- 未关联");
  }
  lines.push("");
  lines.push(
    `## ${koc.identity_label ?? "素人真实痛点测评号（KOC / 亲历者视角）"}`,
  );
  lines.push(`- 人设口吻：${koc.persona ?? "亲历者日常口吻"}`);
  lines.push(`### 00-03s 痛点钩子`);
  lines.push(koc.hook_00_03s ?? "未测");
  lines.push(`### 03-20s 场景体感`);
  lines.push(koc.body_03_20s ?? "未测");
  lines.push(`### 20-30s 互动结尾`);
  lines.push(koc.cta_20_30s ?? "未测");
  lines.push(`- 商业披露（独立隔离）：${kocDisclosure}`);
  lines.push(`- 披露说明：${koc.commercial_disclosure_note ?? disclosure.note}`);
  lines.push(
    `- 安全边界：${koc.safety_boundary_note ?? "非医疗母婴安全边界：仅记录个人日常使用体感，不构成医疗建议、不宣称预防或治疗任何疾病"}`,
  );
  lines.push("");
  lines.push(
    `## ${official.identity_label ?? "品牌官方专业发声号（Official / 专业顾问视角）"}`,
  );
  lines.push(`- 人设口吻：${official.persona ?? "育儿产品顾问官方口吻"}`);
  lines.push(`### 00-03s 直答顾虑钩子`);
  lines.push(official.hook_00_03s ?? "未测");
  lines.push(`### 03-20s 五维档案事实卖点与非医疗安全边界声明`);
  lines.push(official.body_03_20s ?? "未测");
  lines.push(`### 20-30s 官方引导与自有频道标识`);
  lines.push(official.cta_20_30s ?? "未测");
  lines.push(`- 商业披露（独立隔离）：${officialDisclosure}`);
  lines.push(
    `- 披露说明：${official.commercial_disclosure_note ?? disclosure.note}`,
  );
  lines.push(
    `- 官方频道标识：${official.official_channel_marker ?? "品牌自有官方频道 / Official Brand Channel"}`,
  );
  lines.push(
    `- 安全边界：${official.safety_boundary_note ?? "非医疗母婴安全边界声明：本产品为母婴日常护理用品，不替代医生诊断、治疗或临床建议；请按说明书在成人看护下使用"}`,
  );
  lines.push("");
  lines.push("## 锁定事实锚点");
  if (anchors.length > 0) {
    anchors.forEach((anchor, index) => {
      const verifiedLabel = anchor.verified === false ? "待核验" : "已核验";
      const label = anchor.label_zh ?? anchor.field ?? anchor.anchor_id;
      lines.push(
        `${index + 1}. [${verifiedLabel}] ${label}: ${formatAnchorValue(anchor.value)}（来源：${anchor.source_type ?? "未测"}）`,
      );
    });
  } else {
    lines.push("未关联");
  }
  lines.push("");
  lines.push("## 披露隔离检查");
  if (checks.length > 0) {
    checks.forEach((check, index) => {
      const passedLabel = check.passed === true ? "通过" : "未通过";
      const details = check.details ?? check.detail ?? "";
      lines.push(
        `${index + 1}. ${getDraftCheckLabel(check)}（${getDraftCheckId(check) || "未命名"}）: ${passedLabel}${details ? ` · ${details}` : ""}`,
      );
    });
  } else {
    lines.push("未测");
  }
  lines.push("");
  lines.push("## 人工拍板复选清单");
  if (checklist.length > 0) {
    for (const item of checklist) {
      lines.push(
        `- [${item.checked === true ? "x" : " "}] ${item.label}（${item.id}）`,
      );
    }
  } else {
    lines.push("未测");
  }
  lines.push("");
  lines.push("## 锁稿元数据");
  lines.push(`- 状态：${resolveDraftStatusLabel(draft.status)}`);
  lines.push(`- 版本：v${draft.version ?? 1}`);
  lines.push(`- 锁定人：${draft.locked_by ?? "未锁定"}`);
  lines.push(`- 锁定时间：${draft.locked_at ?? "未锁定"}`);
  lines.push("");
  lines.push("---");
  lines.push(DRAFT_IRON_LAW);

  return lines.join("\n");
}

/* -------------------------------------------------------------------------- */
/* Query prefill helpers                                                       */
/* -------------------------------------------------------------------------- */

import { isUUID } from "./utils.ts";

export type BriefQueryPrefill = Readonly<{
  itemId: string | null;
  vocId: string | null;
  viralCluster: string | null;
  briefId: string | null;
}>;

export type DraftQueryPrefill = Readonly<{
  draftId: string | null;
  briefId: string | null;
}>;

/**
 * 校验 URL 预填参数：item_id / brief_id / draft_id 必须是合法 UUID，
 * 非法值直接忽略并回退 null（由页面回退默认列表态），避免向后端发送非法
 * UUID 触发 FastAPI 422 页面报错。voc_id 与 viral_cluster 同样按形状宽松过滤。
 */
function readParam(params: URLSearchParams, key: string): string | null {
  const raw = params.get(key);
  if (raw === null) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readIdParam(params: URLSearchParams, key: string): string | null {
  const raw = readParam(params, key);
  if (raw === null) return null;
  return isUUID(raw) ? raw : null;
}

function readCodeParam(params: URLSearchParams, key: string): string | null {
  const raw = readParam(params, key);
  if (raw === null) return null;
  // 病毒机制族与 VOC canonical_id 均为短标识符；超长输入视为非法直接忽略。
  return raw.length <= 64 ? raw : null;
}

export function parseBriefQueryPrefill(search: string): BriefQueryPrefill {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search ?? "");
  } catch {
    params = new URLSearchParams();
  }
  return {
    itemId: readIdParam(params, "item_id"),
    vocId: readCodeParam(params, "voc_id"),
    viralCluster: readCodeParam(params, "viral_cluster"),
    briefId: readIdParam(params, "brief_id"),
  };
}

export function parseDraftQueryPrefill(search: string): DraftQueryPrefill {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search ?? "");
  } catch {
    params = new URLSearchParams();
  }
  return {
    draftId: readIdParam(params, "draft_id"),
    briefId: readIdParam(params, "brief_id"),
  };
}

/* -------------------------------------------------------------------------- */
/* Virals filter helpers                                                       */
/* -------------------------------------------------------------------------- */

export type ViralMechanismFilters = Readonly<{
  onlyHighLowSat?: boolean;
  onlySeasonalSkewed?: boolean;
  q?: string;
}>;

export function getViralClusterId(
  cluster: Pick<ViralMechanismCluster, "cluster_id" | "id" | "family_id"> | null | undefined,
): string {
  if (!cluster) return "";
  return cluster.cluster_id ?? cluster.id ?? cluster.family_id ?? "";
}

function resolveIsHighLowSat(cluster: ViralMechanismCluster): boolean {
  if (typeof cluster.is_high_replicable_low_saturation === "boolean") {
    return cluster.is_high_replicable_low_saturation;
  }
  const highShare = cluster.replicability?.high_share ?? 0;
  const potential = cluster.saturation?.potential_gap_count ?? 0;
  const half = cluster.saturation?.half_satisfied_count ?? 0;
  const highPayoff = cluster.saturation?.high_payoff_count ?? 0;
  return highShare >= 0.4 && (potential > 0 || half > 0 || highPayoff > 0);
}

function resolveIsSeasonalSkewed(cluster: ViralMechanismCluster): boolean {
  if (typeof cluster.is_seasonal_skewed === "boolean") {
    return cluster.is_seasonal_skewed;
  }
  const season = cluster.seasonality_skew ?? cluster.seasonality;
  if (typeof season?.is_seasonal_skewed === "boolean") {
    return season.is_seasonal_skewed;
  }
  if (typeof season?.halloween_skewed === "boolean") {
    return season.halloween_skewed;
  }
  const halloweenShare = season?.halloween_share ?? 0;
  const nonHalloweenShare = season?.non_halloween_share ?? 0;
  return halloweenShare - nonHalloweenShare >= 0.15;
}

export function filterViralMechanisms(
  mechanisms: ViralMechanismCluster[],
  filters: ViralMechanismFilters = {},
): ViralMechanismCluster[] {
  const list = mechanisms ?? [];
  const query = (filters.q ?? "").trim().toLowerCase();

  return list.filter((cluster) => {
    if (filters.onlyHighLowSat && !resolveIsHighLowSat(cluster)) {
      return false;
    }
    if (filters.onlySeasonalSkewed && !resolveIsSeasonalSkewed(cluster)) {
      return false;
    }
    if (query.length > 0) {
      const haystack = [
        getViralClusterId(cluster),
        cluster.name ?? "",
        cluster.definition ?? "",
        cluster.status_label ?? "",
        cluster.summary ?? "",
        ...(cluster.top_tags ?? []).map((tag) => tag.tag ?? ""),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

/* -------------------------------------------------------------------------- */
/* Sources registry helpers                                                   */
/* -------------------------------------------------------------------------- */

export type SourcesCapabilityTabId =
  | "all"
  | "available_fixture"
  | "restricted_snapshot"
  | "disabled_unbuilt";

export type SourcesCapabilityFilters = Readonly<{
  tab?: string;
  policyPartition?: string;
  query?: string;
}>;

export type SourcesStateMeta = Readonly<{
  label: string;
  tone: StatusBadgeVariant;
}>;

export type SourcesPartitionOption = Readonly<{
  value: string;
  label: string;
}>;

export const SOURCES_METRIC_TILE_LABELS = {
  offline: "离线确定性可用采集器",
  restricted: "受限可解锁第三方采集器",
  blocked: "默认封锁与未建设采集器",
  official: "实网官方直连流式配额",
} as const;

const SOURCES_PARTITION_LABELS: Readonly<Record<string, string>> = {
  OFFLINE_COLLECTORS: "离线确定性采集器",
  SNAPSHOT_ARCHIVE: "历史快照归档",
  PROVIDER_API: "第三方 API 采集（受限可解锁）",
  THIRD_PARTY_API: "第三方 API 采集（受限可解锁）",
  GUARDED_HTTP: "受控 HTTP 采集（受限可解锁）",
  HTTP_GUARDED: "受控 HTTP 采集（受限可解锁）",
  UNSUPPORTED: "未建设或未支持采集器",
  POLICY_BLOCKED: "策略默认封锁",
  OFFICIAL_DIRECT_API: "官方直连 API",
  OFFICIAL_API: "官方直连 API",
  LOCAL_ARCHIVE: "本地归档快照",
  LOCALLY_ARCHIVED: "本地归档快照",
};

const SOURCES_INTERNAL_STATE_META: Readonly<Record<string, SourcesStateMeta>> = {
  live: { label: "实网可用（live）", tone: "success" },
  pending_quota: { label: "配额凭据待补（pending_quota）", tone: "warning" },
  limited: { label: "受限样本（limited）", tone: "warning" },
  broken: { label: "上游故障或策略拦截（broken）", tone: "danger" },
  not_built: { label: "尚未建设（not_built）", tone: "neutral" },
};

const SOURCES_METRIC_STATUSES: readonly MetricStatus[] = [
  "evaluated",
  "live",
  "limited",
  "pending_quota",
  "broken",
  "error",
  "not_built",
  "unconfigured",
  "unauthorized",
  "insufficient_sample",
  "computing",
  "stale",
  "empty",
  "unevaluated",
];

export function getSourcesStateMeta(
  internalState: string | null | undefined,
): SourcesStateMeta {
  const normalized = (internalState ?? "").trim().toLowerCase();
  if (normalized.length > 0 && SOURCES_INTERNAL_STATE_META[normalized]) {
    return SOURCES_INTERNAL_STATE_META[normalized] as SourcesStateMeta;
  }
  const raw = (internalState ?? "").trim();
  return {
    label: raw.length > 0 ? `未测状态（${raw}）` : "未测（unevaluated）",
    tone: "neutral",
  };
}

export function getSourcesExternalStateTone(
  externalState: string | null | undefined,
): StatusBadgeVariant {
  const normalized = (externalState ?? "").trim();
  if (normalized === "实网可用") return "success";
  if (normalized === "受限可用") return "warning";
  if (normalized === "未建设或异常") return "neutral";
  if (normalized.includes("实网")) return "success";
  if (normalized.includes("受限")) return "warning";
  if (normalized.includes("未建设") || normalized.includes("异常")) {
    return "neutral";
  }
  return "neutral";
}

function safeStringifyRecord(record: Record<string, unknown>): string {
  try {
    return JSON.stringify(record) ?? "";
  } catch {
    return "";
  }
}

function normalizeSourcesMetricStatus(metric: SourcesMetric): MetricStatus {
  const normalized = (metric.status ?? "").trim().toLowerCase();
  const hasRatio =
    metric.numerator !== null &&
    metric.numerator !== undefined &&
    metric.denominator !== null &&
    metric.denominator !== undefined;
  const hasValue =
    metric.value !== null &&
    metric.value !== undefined &&
    String(metric.value).trim().length > 0;
  if (normalized === "ok" || normalized === "ready" || normalized === "available") {
    return hasRatio || hasValue ? "evaluated" : "unevaluated";
  }
  if ((SOURCES_METRIC_STATUSES as readonly string[]).includes(normalized)) {
    return normalized as MetricStatus;
  }
  if (normalized.length === 0) {
    return hasRatio || hasValue ? "evaluated" : "unevaluated";
  }
  return "unevaluated";
}

function normalizeSourcesProvenance(
  provenance: string | undefined,
): "live" | "offline_fixture" | "snapshot_archive" | undefined {
  const normalized = (provenance ?? "").trim();
  if (
    normalized === "live" ||
    normalized === "offline_fixture" ||
    normalized === "snapshot_archive"
  ) {
    return normalized;
  }
  return undefined;
}

type SourcesMetricSpec = Readonly<{
  keys: readonly string[];
  labelKeywords: readonly string[];
}>;

const SOURCES_METRIC_SPECS: Readonly<
  Record<"offline" | "restricted" | "blocked" | "official", SourcesMetricSpec>
> = {
  offline: {
    keys: [
      "offline_deterministic_collectors",
      "offline_deterministic_available_collectors",
      "offline_collectors",
      "offline_available_collectors",
      "offline_ready_collectors",
      "offline_fixture_collectors",
    ],
    labelKeywords: ["离线确定性", "离线可用采集器", "离线夹具采集"],
  },
  restricted: {
    keys: [
      "restricted_unlockable_collectors",
      "restricted_unlockable_third_party_collectors",
      "restricted_collectors",
      "provider_api_collectors",
      "third_party_collectors",
      "unlockable_collectors",
      "restricted_provider_collectors",
    ],
    labelKeywords: ["受限可解锁", "第三方采集器", "解锁第三方"],
  },
  blocked: {
    keys: [
      "default_blocked_collectors",
      "default_blocked_and_unbuilt_collectors",
      "blocked_and_unbuilt_collectors",
      "blocked_collectors",
      "policy_blocked_collectors",
      "unsupported_collectors",
      "disallowed_collectors",
    ],
    labelKeywords: ["默认封锁", "未建设采集器", "封锁与未建设"],
  },
  official: {
    keys: [
      "official_direct_live_quota",
      "official_direct_streaming_quota",
      "official_live_quota",
      "official_direct_quota",
      "official_api_quota",
      "official_direct_api",
      "official_quota",
    ],
    labelKeywords: ["官方直连", "流式配额", "实网官方"],
  },
};

function findSourcesMetric(
  metrics: readonly SourcesMetric[] | null | undefined,
  spec: SourcesMetricSpec,
): SourcesMetric | null {
  const list = metrics ?? [];
  const normalizedKeys = spec.keys.map((key) => key.toLowerCase());
  for (const candidate of normalizedKeys) {
    const exact = list.find(
      (metric) => (metric.key ?? "").trim().toLowerCase() === candidate,
    );
    if (exact) return exact;
  }
  for (const metric of list) {
    const key = (metric.key ?? "").trim().toLowerCase();
    if (
      key.length > 0 &&
      normalizedKeys.some(
        (candidate) =>
          key.includes(candidate) ||
          (key.length >= 6 && candidate.includes(key)),
      )
    ) {
      return metric;
    }
  }
  for (const metric of list) {
    const label = (metric.label ?? "").trim().toLowerCase();
    if (
      label.length > 0 &&
      spec.labelKeywords.some((keyword) =>
        label.includes(keyword.toLowerCase()),
      )
    ) {
      return metric;
    }
  }
  return null;
}

function mapSourcesMetricToTile(
  metric: SourcesMetric,
  label: string,
): MetricTileProps {
  const provenance = normalizeSourcesProvenance(metric.provenance);
  return {
    label,
    numerator: metric.numerator ?? null,
    denominator: metric.denominator ?? null,
    value: metric.value ?? null,
    unit: metric.unit,
    window: metric.window,
    samplingLayer: metric.sampling_layer ?? provenance ?? "unmeasured",
    sampleN: metric.sample_n ?? null,
    minN: metric.min_n ?? null,
    status: normalizeSourcesMetricStatus(metric),
    target: metric.target,
    provenance,
    basis: metric.basis,
    observedAt: metric.observed_at ?? null,
    isStale: metric.is_stale,
  };
}

function createUnevaluatedSourcesMetricTile(params: {
  label: string;
  unit: string;
  window: string;
  target: string;
  basis: string;
}): MetricTileProps {
  return {
    label: params.label,
    value: null,
    unit: params.unit,
    window: params.window,
    samplingLayer: "unmeasured",
    sampleN: null,
    minN: 1,
    status: "unevaluated",
    target: params.target,
    basis: params.basis,
  };
}

function buildSourcesGateFallbackTile(
  key: "offline" | "restricted" | "blocked",
  label: string,
  registry: SourcesRegistryResponse,
): MetricTileProps | null {
  const gate = registry.runtime_gate;
  if (!gate) return null;
  const total = finiteNumber(gate.total_collectors);
  if (total === null || total <= 0) return null;
  const offline = finiteNumber(gate.offline_collectors_count);
  const providerApi = finiteNumber(gate.provider_api_collectors_count);
  const guardedHttp = finiteNumber(gate.guarded_http_collectors_count);
  const unsupported = finiteNumber(gate.unsupported_collectors_count);
  const policyBlocked = finiteNumber(gate.policy_blocked_collectors_count);
  const allowed = finiteNumber(gate.allowed_collectors_count);

  let numerator: number | null = null;
  let target = "";
  if (key === "offline") {
    numerator = offline;
    target = `离线确定性采集器 ${formatCount(offline)} / 全量采集器 ${formatCount(total)}`;
  } else if (key === "restricted") {
    if (providerApi !== null || guardedHttp !== null) {
      numerator = (providerApi ?? 0) + (guardedHttp ?? 0);
    }
    target = `provider_api ${formatCount(providerApi)} + guarded_http ${formatCount(guardedHttp)} / 全量采集器 ${formatCount(total)}`;
  } else {
    if (offline !== null && providerApi !== null && guardedHttp !== null) {
      numerator = Math.max(0, total - offline - providerApi - guardedHttp);
    } else if (policyBlocked !== null) {
      numerator = policyBlocked;
    } else {
      numerator = unsupported;
    }
    target = `unsupported ${formatCount(unsupported)} · policy_blocked ${formatCount(policyBlocked)} · allowed ${formatCount(allowed)}`;
  }

  if (numerator === null) return null;
  return {
    label,
    numerator,
    denominator: total,
    unit: "个",
    window: `运行态探针 · network_mode=${gate.network_mode ?? "未测"}`,
    samplingLayer: "derived",
    sampleN: total,
    minN: 1,
    status: "evaluated",
    target,
    basis: "由运行态探针 runtime_gate 计数推导，代表注册表口径而非实网采集结果",
    observedAt: registry.generated_at ?? null,
    isStale: false,
  };
}

export function buildSourcesMetricTiles(
  registry: SourcesRegistryResponse | null | undefined,
): MetricTileProps[] {
  const offlineLabel = SOURCES_METRIC_TILE_LABELS.offline;
  const restrictedLabel = SOURCES_METRIC_TILE_LABELS.restricted;
  const blockedLabel = SOURCES_METRIC_TILE_LABELS.blocked;
  const officialLabel = SOURCES_METRIC_TILE_LABELS.official;

  if (!registry) {
    return [
      createUnevaluatedSourcesMetricTile({
        label: offlineLabel,
        unit: "个",
        window: "运行态探针未读取",
        target: "离线夹具与确定性采集器数量 / 全量采集器注册表总数",
        basis: "尚未读取数据源注册表，不伪造可用采集器数量",
      }),
      createUnevaluatedSourcesMetricTile({
        label: restrictedLabel,
        unit: "个",
        window: "运行态探针未读取",
        target: "受限网络模式下可解锁第三方采集器数量 / 全量采集器注册表总数",
        basis: "尚未读取数据源注册表，不伪造可解锁第三方采集器数量",
      }),
      createUnevaluatedSourcesMetricTile({
        label: blockedLabel,
        unit: "个",
        window: "运行态探针未读取",
        target: "默认策略封锁与未建设采集器数量 / 全量采集器注册表总数",
        basis: "尚未读取数据源注册表，不伪造封锁与未建设采集器数量",
      }),
      createUnevaluatedSourcesMetricTile({
        label: officialLabel,
        unit: "流式配额",
        window: "运行态探针未读取",
        target: "YouTube / Reddit 官方直连实网流式配额",
        basis: "官方直连结构性禁用，配额状态未测",
      }),
    ];
  }

  const metrics = registry.metrics ?? [];
  const gate = registry.runtime_gate;
  const gateWindow = `运行态探针 · network_mode=${gate?.network_mode ?? "未测"}`;

  const resolveGateTile = (
    key: "offline" | "restricted" | "blocked",
    label: string,
    unevaluatedBasis: string,
  ): MetricTileProps => {
    const matched = findSourcesMetric(metrics, SOURCES_METRIC_SPECS[key]);
    if (matched) return mapSourcesMetricToTile(matched, label);
    const fallback = buildSourcesGateFallbackTile(key, label, registry);
    if (fallback) return fallback;
    return createUnevaluatedSourcesMetricTile({
      label,
      unit: "个",
      window: gateWindow,
      target: "运行态探针未返回该项采集器计数 / 全量采集器注册表总数",
      basis: unevaluatedBasis,
    });
  };

  const officialMatched = findSourcesMetric(
    metrics,
    SOURCES_METRIC_SPECS.official,
  );
  const officialTile = officialMatched
    ? mapSourcesMetricToTile(officialMatched, officialLabel)
    : createUnevaluatedSourcesMetricTile({
        label: officialLabel,
        unit: "流式配额",
        window: gateWindow,
        target: "YouTube / Reddit 官方直连实网流式配额",
        basis: gate?.official_api?.structurally_disabled
          ? "官方直连 API 结构性禁用，配额状态未测"
          : "官方直连实网流式配额尚未评估，状态未测",
      });

  return [
    resolveGateTile(
      "offline",
      offlineLabel,
      "运行态探针未返回离线采集器计数，不伪造 4 / 90",
    ),
    resolveGateTile(
      "restricted",
      restrictedLabel,
      "运行态探针未返回受限可解锁第三方采集器计数，不伪造 33 / 90",
    ),
    resolveGateTile(
      "blocked",
      blockedLabel,
      "运行态探针未返回封锁与未建设采集器计数，不伪造 53 / 90",
    ),
    officialTile,
  ];
}

function matchesSourcesTab(group: SourcesCapabilityGroup, tab: string): boolean {
  if (tab === "available_fixture") {
    return (
      group.external_state === "实网可用" ||
      group.policy_partition === "OFFLINE_COLLECTORS" ||
      (group.internal_state === "limited" &&
        group.policy_partition !== "SNAPSHOT_ARCHIVE")
    );
  }
  if (tab === "restricted_snapshot") {
    return (
      group.internal_state === "pending_quota" ||
      group.policy_partition === "SNAPSHOT_ARCHIVE" ||
      (group.internal_state === "limited" &&
        group.policy_partition !== "OFFLINE_COLLECTORS")
    );
  }
  if (tab === "disabled_unbuilt") {
    return (
      group.external_state === "未建设或异常" ||
      group.internal_state === "broken" ||
      group.internal_state === "not_built"
    );
  }
  return true;
}

function buildSourcesGroupHaystack(group: SourcesCapabilityGroup): string {
  const parts: string[] = [
    group.group_id,
    group.title,
    group.policy_partition,
    group.policy_partition_label ?? "",
    group.internal_state,
    group.external_state,
    group.sample_freshness_label,
    group.what_we_see,
    group.what_we_cannot_see,
    group.unlock_requirement,
  ];
  if (group.snapshot_package) {
    parts.push(safeStringifyRecord(group.snapshot_package));
  }
  if (group.state_breakdown) {
    parts.push(safeStringifyRecord(group.state_breakdown));
  }
  for (const collector of group.collectors ?? []) {
    parts.push(
      collector.collector_id,
      collector.partition,
      collector.policy_partition ?? "",
      collector.blocked_reason ?? "",
      collector.source ?? "",
      collector.kind ?? "",
      ...(collector.required_env_vars ?? []),
      ...(collector.missing_env_vars ?? []),
      ...(collector.env_var_statuses ?? []).map((status) => status.name),
    );
  }
  for (const api of group.official_direct_apis ?? []) {
    parts.push(
      api.id,
      api.name ?? "",
      api.block_reason ?? "",
      ...(api.required_env_vars ?? []),
    );
  }
  return parts
    .filter((part) => typeof part === "string" && part.trim().length > 0)
    .join(" ")
    .toLowerCase();
}

export function filterSourcesCapabilityGroups(
  groups: readonly SourcesCapabilityGroup[] | null | undefined,
  filters: SourcesCapabilityFilters = {},
): SourcesCapabilityGroup[] {
  const list = groups ?? [];
  const tab = (filters.tab ?? "all").trim() || "all";
  const partition = (filters.policyPartition ?? "all").trim() || "all";
  const query = (filters.query ?? "").trim().toLowerCase();

  return list.filter((group) => {
    if (!matchesSourcesTab(group, tab)) return false;
    if (partition !== "all" && group.policy_partition !== partition) {
      return false;
    }
    if (query.length > 0) {
      const haystack = buildSourcesGroupHaystack(group);
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

export function getSourcesPartitionOptions(
  groups: readonly SourcesCapabilityGroup[] | null | undefined,
): SourcesPartitionOption[] {
  const options: SourcesPartitionOption[] = [];
  const seen = new Set<string>();
  for (const group of groups ?? []) {
    const value = (group.policy_partition ?? "").trim();
    if (value.length === 0 || seen.has(value)) continue;
    seen.add(value);
    const backendLabel = (group.policy_partition_label ?? "").trim();
    const label =
      backendLabel.length > 0
        ? backendLabel
        : SOURCES_PARTITION_LABELS[value.toUpperCase()] ??
          `策略分区 ${value}`;
    options.push({ value, label });
  }
  return options;
}

export function getLiveEngineStateTone(
  state: string | null | undefined,
): StatusBadgeVariant {
  if (state === "ok") return "success";
  if (state === "quota_reached") return "warning";
  if (state === "offline_blocked") return "info";
  return "neutral";
}

export function formatActiveTopicProviderLabel(
  provider: string | null | undefined,
): string {
  if (provider === "live_hybrid") return "实网 · 混合采集（TikHub + Monid）";
  if (provider === "tikhub") return "实网 · TikHub";
  if (provider === "monid") return "实网 · Monid";
  return "离线夹具（provider=offline）";
}
