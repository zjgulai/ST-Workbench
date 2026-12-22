/**
 * 7 要素指标瓷砖（#129）纯解析逻辑。
 * 严守 A2：缺失或未评估值必须显式输出「未测」或「样本不足」，禁止回退为破折号占位。
 */

export type MetricStatus =
  | "evaluated"
  | "live"
  | "limited"
  | "pending_quota"
  | "broken"
  | "error"
  | "not_built"
  | "unconfigured"
  | "unauthorized"
  | "insufficient_sample"
  | "computing"
  | "stale"
  | "empty"
  | "unevaluated";

export type SamplingLayer =
  | "offline_fixture"
  | "snapshot_archive"
  | "live"
  | "raw_record"
  | "canonical_record"
  | "derived"
  | "unmeasured";

export type StatusBadgeVariant =
  | "danger"
  | "warning"
  | "success"
  | "info"
  | "neutral"
  | "numeric";

export type MetricValueInput = number | string | null | undefined;

export type MetricTileProps = Readonly<{
  /** 要素 1：指标名称 */
  label: string;
  /** 要素 2：分子（可与 denominator 组成比例） */
  numerator?: MetricValueInput;
  /** 要素 2：分母 */
  denominator?: MetricValueInput;
  /** 要素 2：主数值（无分子分母时使用） */
  value?: MetricValueInput;
  /** 要素 2：单位 */
  unit?: string;
  /** 要素 3：观测时间窗 / 新鲜度文案 */
  window?: string;
  /** 要素 4：采样层 / 证据来源模式 */
  samplingLayer?: SamplingLayer | string;
  /** 要素 5：当前样本量 n */
  sampleN?: MetricValueInput;
  /** 要素 5：最低统计门槛 min_n */
  minN?: MetricValueInput;
  /** 要素 6：证据与样本状态 */
  status?: MetricStatus;
  /** 要素 7：目标口径 / 统计基础 */
  target?: string;
  /** 可选兼容字段：来源模式 */
  provenance?: "live" | "offline_fixture" | "snapshot_archive";
  /** 可选兼容字段：口径说明 */
  basis?: string;
  /** 可选兼容字段：最近观测时间 */
  observedAt?: string | null;
  /** 可选兼容字段：是否已超 TTL */
  isStale?: boolean;
  className?: string;
}>;

export type MetricDisplay = Readonly<{
  mainValue: string;
  unit: string | null;
  sampleText: string;
  samplingLayerLabel: string;
  windowText: string;
  targetText: string;
  statusLabel: string;
  statusVariant: StatusBadgeVariant;
  observedAtText: string;
  staleLabel: string | null;
  basisText: string | null;
}>;

export const UNEVALUATED_LABEL = "未测";
export const INSUFFICIENT_SAMPLE_LABEL = "样本不足";

export function formatMetricNumber(input: MetricValueInput): string | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "string") {
    const trimmed = input.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (!Number.isFinite(input)) return null;
  const rounded = Number.isInteger(input)
    ? String(input)
    : input.toFixed(1).replace(/\.0$/, "");
  const negative = rounded.startsWith("-");
  const absolute = negative ? rounded.slice(1) : rounded;
  const [intPart, decPart] = absolute.split(".");
  const grouped = (intPart ?? "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const body = decPart ? `${grouped}.${decPart}` : grouped;
  return negative ? `-${body}` : body;
}

export function mapSamplingLayerLabel(layer?: SamplingLayer | string): string {
  if (!layer) return UNEVALUATED_LABEL;
  switch (layer) {
    case "offline_fixture":
      return "离线夹具";
    case "snapshot_archive":
      return "本地快照";
    case "live":
      return "实网采集";
    case "raw_record":
      return "原始记录";
    case "canonical_record":
      return "规范记录";
    case "derived":
      return "派生指标";
    case "unmeasured":
      return UNEVALUATED_LABEL;
    default:
      return layer.trim().length > 0 ? layer : UNEVALUATED_LABEL;
  }
}

export function mapMetricStatusMeta(
  status: MetricStatus | undefined,
  provenance?: string,
): { label: string; variant: StatusBadgeVariant } {
  switch (status) {
    case "live":
      return { label: "实网可用", variant: "success" };
    case "pending_quota":
      return { label: "配额待补", variant: "warning" };
    case "limited":
      return { label: "受限样本", variant: "warning" };
    case "broken":
    case "error":
      return { label: "上游故障", variant: "danger" };
    case "not_built":
      return { label: "尚未建设", variant: "neutral" };
    case "unconfigured":
      return { label: "未接入", variant: "neutral" };
    case "unauthorized":
      return { label: "未授权", variant: "warning" };
    case "insufficient_sample":
      return { label: INSUFFICIENT_SAMPLE_LABEL, variant: "warning" };
    case "computing":
      return { label: "计算中", variant: "info" };
    case "stale":
      return { label: "数据过期", variant: "warning" };
    case "empty":
      return { label: "暂无数据", variant: "neutral" };
    case "evaluated":
      if (provenance === "live") {
        return { label: "实网可用", variant: "success" };
      }
      if (
        provenance === "offline_fixture" ||
        provenance === "snapshot_archive"
      ) {
        return { label: "受限样本", variant: "warning" };
      }
      return { label: "已评估", variant: "info" };
    case "unevaluated":
    default:
      return { label: UNEVALUATED_LABEL, variant: "neutral" };
  }
}

export function resolveMetricTileDisplay(props: MetricTileProps): MetricDisplay {
  const status = props.status ?? "unevaluated";
  const sampleNFormatted = formatMetricNumber(props.sampleN);
  const minNFormatted = formatMetricNumber(props.minN);
  const sampleText = `n=${sampleNFormatted ?? UNEVALUATED_LABEL} / min_n=${minNFormatted ?? UNEVALUATED_LABEL}`;

  const numericSampleN =
    typeof props.sampleN === "number" && Number.isFinite(props.sampleN)
      ? props.sampleN
      : null;
  const numericMinN =
    typeof props.minN === "number" && Number.isFinite(props.minN)
      ? props.minN
      : null;

  const belowMinSample =
    numericSampleN !== null &&
    numericMinN !== null &&
    numericSampleN < numericMinN;

  let mainValue: string;
  let showUnit = true;

  if (status === "unevaluated") {
    mainValue = UNEVALUATED_LABEL;
    showUnit = false;
  } else if (status === "insufficient_sample" || belowMinSample) {
    mainValue = INSUFFICIENT_SAMPLE_LABEL;
    showUnit = false;
  } else {
    const numeratorText = formatMetricNumber(props.numerator);
    const denominatorText = formatMetricNumber(props.denominator);
    const valueText = formatMetricNumber(props.value);
    if (numeratorText !== null && denominatorText !== null) {
      mainValue = `${numeratorText} / ${denominatorText}`;
    } else if (valueText !== null) {
      mainValue = valueText;
    } else if (numeratorText !== null) {
      mainValue = numeratorText;
    } else {
      mainValue = UNEVALUATED_LABEL;
      showUnit = false;
    }
  }

  const unit =
    showUnit && props.unit && props.unit.trim().length > 0
      ? props.unit.trim()
      : null;

  const samplingLayerLabel = mapSamplingLayerLabel(
    props.samplingLayer ?? props.provenance,
  );
  const statusMeta = mapMetricStatusMeta(status, props.provenance);
  const windowText =
    props.window && props.window.trim().length > 0
      ? props.window.trim()
      : `观测窗口：${UNEVALUATED_LABEL}`;
  const targetText =
    props.target && props.target.trim().length > 0
      ? props.target.trim()
      : `目标口径：${UNEVALUATED_LABEL}`;
  const observedAtText =
    props.observedAt && props.observedAt.trim().length > 0
      ? props.observedAt.trim()
      : `观测时间：${UNEVALUATED_LABEL}`;
  const staleLabel =
    props.isStale || status === "stale" ? "数据过期" : null;
  const basisText =
    props.basis && props.basis.trim().length > 0 ? props.basis.trim() : null;

  return {
    mainValue,
    unit,
    sampleText,
    samplingLayerLabel,
    windowText,
    targetText,
    statusLabel: statusMeta.label,
    statusVariant: statusMeta.variant,
    observedAtText,
    staleLabel,
    basisText,
  };
}
