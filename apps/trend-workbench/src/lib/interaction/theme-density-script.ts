export const THEME_STORAGE_KEY = "tw-theme";
export const DENSITY_STORAGE_KEY = "tw-density";

export type ThemeMode = "light" | "dark";
export type DensityMode = "comfortable" | "compact";

export function normalizeTheme(raw: unknown): ThemeMode {
  return raw === "dark" ? "dark" : "light";
}

export function normalizeDensity(raw: unknown): DensityMode {
  return raw === "compact" ? "compact" : "comfortable";
}

export function nextTheme(current: ThemeMode): ThemeMode {
  return current === "dark" ? "light" : "dark";
}

export function nextDensity(current: DensityMode): DensityMode {
  return current === "compact" ? "comfortable" : "compact";
}

/** 供服务端 layout.tsx 同步注入 head 的无闪烁初始化脚本（零客户端指令）。 */
export function buildThemeDensityInitScript(): string {
  return `(function(){try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");var d=localStorage.getItem("${DENSITY_STORAGE_KEY}");var r=document.documentElement;r.setAttribute("data-theme",t==="dark"?"dark":"light");r.setAttribute("data-density",d==="compact"?"compact":"comfortable");}catch(e){}})();`;
}
