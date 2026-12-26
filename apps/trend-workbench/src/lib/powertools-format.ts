/**
 * Powertools 纯数值格式化与字号自适应工具（无 React/JSX 依赖，可供 Node 单元测试直接导入）。
 */

export function formatDonutCurrency(value: number): string {
  if (!Number.isFinite(value) || value === 0) return "$0.00";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs >= 1) {
    return `${sign}$${abs.toFixed(2)}`;
  }
  const fixed = abs.toFixed(4);
  if (Number(fixed) === 0) {
    return `${sign}<$0.0001`;
  }
  const trimmed = fixed.replace(/(\.\d{2,}?)0+$/, "$1");
  return `${sign}$${trimmed}`;
}

export function getDonutCenterFontSizeClass(text: string | number): string {
  const len = String(text).trim().length;
  if (len <= 6) return "text-[22px] leading-[26px]";
  if (len <= 9) return "text-[18px] leading-[22px]";
  return "text-[15px] leading-[20px]";
}

export function formatVolumeDelta(delta: number): string {
  if (!Number.isFinite(delta)) return "";
  if (delta === 0) return "0";
  const sign = delta > 0 ? "+" : "-";
  const abs = Math.abs(delta);
  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (abs >= 1_000) {
    return `${sign}${(abs / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  }
  return `${sign}${Math.round(abs)}`;
}
