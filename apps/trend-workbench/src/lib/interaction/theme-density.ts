"use client";

import { useCallback, useEffect, useState } from "react";
import {
  DENSITY_STORAGE_KEY,
  THEME_STORAGE_KEY,
  buildThemeDensityInitScript,
  nextDensity,
  nextTheme,
  normalizeDensity,
  normalizeTheme,
  type DensityMode,
  type ThemeMode,
} from "@/lib/interaction/theme-density-script";

const PREFERENCES_EVENT = "tw:preferences-changed";

export {
  DENSITY_STORAGE_KEY,
  THEME_STORAGE_KEY,
  buildThemeDensityInitScript,
  nextDensity,
  nextTheme,
  normalizeDensity,
  normalizeTheme,
  type DensityMode,
  type ThemeMode,
};

function readPersistedTheme(): ThemeMode {
  if (typeof window === "undefined") return "light";
  try {
    return normalizeTheme(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return normalizeTheme(document.documentElement.getAttribute("data-theme"));
  }
}

function readPersistedDensity(): DensityMode {
  if (typeof window === "undefined") return "comfortable";
  try {
    return normalizeDensity(window.localStorage.getItem(DENSITY_STORAGE_KEY));
  } catch {
    return normalizeDensity(
      document.documentElement.getAttribute("data-density"),
    );
  }
}

function applyAttributes(theme: ThemeMode, density: DensityMode): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", theme);
  document.documentElement.setAttribute("data-density", density);
}

/**
 * 管理工作台主题（light/dark）与信息密度（comfortable/compact），
 * 同步写入 html data-* 属性与 localStorage，并跨组件/标签页保持一致。
 */
export function useThemeDensity() {
  const [theme, setThemeState] = useState<ThemeMode>("light");
  const [density, setDensityState] = useState<DensityMode>("comfortable");

  useEffect(() => {
    const syncFromHost = () => {
      const nextT = readPersistedTheme();
      const nextD = readPersistedDensity();
      applyAttributes(nextT, nextD);
      setThemeState(nextT);
      setDensityState(nextD);
    };

    syncFromHost();

    const handleStorage = (event: StorageEvent) => {
      if (
        event.key === THEME_STORAGE_KEY ||
        event.key === DENSITY_STORAGE_KEY ||
        event.key === null
      ) {
        syncFromHost();
      }
    };

    window.addEventListener("storage", handleStorage);
    window.addEventListener(PREFERENCES_EVENT, syncFromHost);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(PREFERENCES_EVENT, syncFromHost);
    };
  }, []);

  const setTheme = useCallback((mode: ThemeMode) => {
    const normalized = normalizeTheme(mode);
    setThemeState(normalized);
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-theme", normalized);
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, normalized);
    } catch {
      // 忽略隐私模式持久化异常。
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(PREFERENCES_EVENT));
    }
  }, []);

  const setDensity = useCallback((mode: DensityMode) => {
    const normalized = normalizeDensity(mode);
    setDensityState(normalized);
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-density", normalized);
    }
    try {
      window.localStorage.setItem(DENSITY_STORAGE_KEY, normalized);
    } catch {
      // 忽略隐私模式持久化异常。
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(PREFERENCES_EVENT));
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(nextTheme(theme));
  }, [setTheme, theme]);

  const toggleDensity = useCallback(() => {
    setDensity(nextDensity(density));
  }, [density, setDensity]);

  return {
    theme,
    density,
    setTheme,
    setDensity,
    toggleTheme,
    toggleDensity,
  };
}
