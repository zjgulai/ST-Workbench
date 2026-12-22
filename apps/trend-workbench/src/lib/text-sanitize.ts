/**
 * 外部冻结语料与只读快照文本展示清洗（DT-8 / A2）。
 *
 * 冻结快照原文可能包含 Emoji、装饰性 Unicode 符号或 em dash；本模块仅在展示层清洗，
 * 不改写任何原始数据或冻结产物。所有缺失值仍必须由调用方显式展示「未测」或「样本不足」，
 * 不得使用本模块折叠缺失值。
 */

const EMOJI_OR_FORBIDDEN_SYMBOL_REGEX =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u2713\u2714\u2717\u2718\u26A0\u25CF\u25B2\u25D0\u25A0\u25CB\u2192\u2190\u2191\u2193\u2605\u2606\u25BC]/gu;
const EM_DASH_REGEX = /\u2014/g;
const FORBIDDEN_WORD_REGEX = /\u5927\u76D8/g;

export function sanitizeDisplayText(value: string): string {
  return value
    .replace(EM_DASH_REGEX, " - ")
    .replace(EMOJI_OR_FORBIDDEN_SYMBOL_REGEX, "")
    .replace(FORBIDDEN_WORD_REGEX, "全量样本")
    .replace(/[ \t]{2,}/g, " ");
}

export function sanitizeDisplayValue<T>(value: T): T {
  if (typeof value === "string") {
    return sanitizeDisplayText(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeDisplayValue(item)) as T;
  }
  if (value !== null && typeof value === "object") {
    const sanitized: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(
      value as Record<string, unknown>,
    )) {
      sanitized[key] = sanitizeDisplayValue(nested);
    }
    return sanitized as T;
  }
  return value;
}
