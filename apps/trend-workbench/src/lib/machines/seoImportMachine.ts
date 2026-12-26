/**
 * SEO 词表导入显式有限状态机（无 React/JSX 依赖，可供 Node 单元测试直接导入）。
 */

export const SEO_IMPORT_DRAFT_STORAGE_KEY = "tw-seo-import-draft";

export type SeoImportCollectMode = "defer" | "live_p0_only" | "live_now";

export type SeoImportStateName =
  | "idle_empty"
  | "editing_draft"
  | "parsing"
  | "preview_ready"
  | "committing"
  | "succeeded"
  | "quota_fallback"
  | "error_recoverable";

export type SeoImportDraft = Readonly<{
  rawText: string;
  collectMode: SeoImportCollectMode;
  updatedAt: number;
}>;

export type SeoImportMachineState = Readonly<{
  status: SeoImportStateName;
  rawText: string;
  collectMode: SeoImportCollectMode;
  restoredFromDraft: boolean;
  errorMessage: string | null;
  errorStatus: number | null;
  lastFailedAction: "parse" | "commit" | null;
}>;

export type SeoImportEvent =
  | Readonly<{ type: "EDIT_TEXT"; rawText: string }>
  | Readonly<{ type: "SET_COLLECT_MODE"; collectMode: SeoImportCollectMode }>
  | Readonly<{ type: "RESTORE_DRAFT"; draft: SeoImportDraft }>
  | Readonly<{ type: "CLEAR_DRAFT" }>
  | Readonly<{ type: "START_PARSE" }>
  | Readonly<{ type: "PARSE_SUCCESS" }>
  | Readonly<{ type: "PARSE_ERROR"; message: string; status?: number | null }>
  | Readonly<{ type: "START_COMMIT" }>
  | Readonly<{ type: "COMMIT_SUCCESS" }>
  | Readonly<{
      type: "COMMIT_ERROR";
      message: string;
      status?: number | null;
      code?: string | null;
    }>
  | Readonly<{ type: "SWITCH_TO_DEFER_FALLBACK" }>
  | Readonly<{ type: "RESET" }>;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function normalizeSeoCollectMode(raw: unknown): SeoImportCollectMode {
  if (raw === "defer" || raw === "live_now" || raw === "live_p0_only") {
    return raw;
  }
  return "live_p0_only";
}

export function createInitialSeoImportState(
  defaultMode: SeoImportCollectMode = "live_p0_only",
): SeoImportMachineState {
  return {
    status: "idle_empty",
    rawText: "",
    collectMode: normalizeSeoCollectMode(defaultMode),
    restoredFromDraft: false,
    errorMessage: null,
    errorStatus: null,
    lastFailedAction: null,
  };
}

export function canTransitionSeoImport(
  state: SeoImportMachineState,
  eventType: SeoImportEvent["type"],
): boolean {
  switch (eventType) {
    case "EDIT_TEXT":
      return state.status !== "parsing" && state.status !== "committing";
    case "SET_COLLECT_MODE":
      return state.status !== "committing";
    case "RESTORE_DRAFT":
      return state.status === "idle_empty" || state.status === "editing_draft";
    case "CLEAR_DRAFT":
      return state.status !== "parsing" && state.status !== "committing";
    case "START_PARSE":
      return (
        state.status === "idle_empty" ||
        state.status === "editing_draft" ||
        state.status === "preview_ready" ||
        state.status === "error_recoverable" ||
        state.status === "quota_fallback" ||
        state.status === "succeeded"
      );
    case "PARSE_SUCCESS":
    case "PARSE_ERROR":
      return state.status === "parsing";
    case "START_COMMIT":
      return (
        state.status === "preview_ready" ||
        state.status === "quota_fallback" ||
        (state.status === "error_recoverable" &&
          state.lastFailedAction === "commit")
      );
    case "COMMIT_SUCCESS":
    case "COMMIT_ERROR":
      return state.status === "committing";
    case "SWITCH_TO_DEFER_FALLBACK":
      return state.status === "quota_fallback";
    case "RESET":
      return state.status !== "committing";
  }
}

export function reduceSeoImportMachine(
  state: SeoImportMachineState,
  event: SeoImportEvent,
): SeoImportMachineState {
  if (!canTransitionSeoImport(state, event.type)) {
    return state;
  }

  switch (event.type) {
    case "EDIT_TEXT": {
      const hasText = event.rawText.trim().length > 0;
      return {
        ...state,
        rawText: event.rawText,
        status: hasText ? "editing_draft" : "idle_empty",
        restoredFromDraft: false,
        errorMessage: null,
        errorStatus: null,
        lastFailedAction: null,
      };
    }

    case "SET_COLLECT_MODE":
      return {
        ...state,
        collectMode: normalizeSeoCollectMode(event.collectMode),
      };

    case "RESTORE_DRAFT": {
      const hasText = event.draft.rawText.trim().length > 0;
      return {
        ...state,
        rawText: event.draft.rawText,
        collectMode: normalizeSeoCollectMode(event.draft.collectMode),
        status: hasText ? "editing_draft" : "idle_empty",
        restoredFromDraft: hasText,
        errorMessage: null,
        errorStatus: null,
        lastFailedAction: null,
      };
    }

    case "CLEAR_DRAFT":
      return createInitialSeoImportState(state.collectMode);

    case "START_PARSE":
      return {
        ...state,
        status: "parsing",
        errorMessage: null,
        errorStatus: null,
        lastFailedAction: null,
      };

    case "PARSE_SUCCESS":
      return {
        ...state,
        status: "preview_ready",
        errorMessage: null,
        errorStatus: null,
        lastFailedAction: null,
      };

    case "PARSE_ERROR":
      return {
        ...state,
        status: "error_recoverable",
        errorMessage: event.message,
        errorStatus: event.status ?? null,
        lastFailedAction: "parse",
      };

    case "START_COMMIT":
      return {
        ...state,
        status: "committing",
        errorMessage: null,
        errorStatus: null,
        lastFailedAction: null,
      };

    case "COMMIT_SUCCESS":
      return {
        ...state,
        status: "succeeded",
        rawText: "",
        restoredFromDraft: false,
        errorMessage: null,
        errorStatus: null,
        lastFailedAction: null,
      };

    case "COMMIT_ERROR": {
      const isQuota =
        event.status === 429 ||
        event.code === "daily_quota_reached" ||
        event.code === "quota_reached";
      return {
        ...state,
        status: isQuota ? "quota_fallback" : "error_recoverable",
        errorMessage: event.message,
        errorStatus: event.status ?? null,
        lastFailedAction: "commit",
      };
    }

    case "SWITCH_TO_DEFER_FALLBACK":
      return {
        ...state,
        status: "preview_ready",
        collectMode: "defer",
        errorMessage: null,
        errorStatus: null,
        lastFailedAction: null,
      };

    case "RESET":
      return createInitialSeoImportState(state.collectMode);
  }
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function saveSeoImportDraft(
  draft: SeoImportDraft,
  storage?: StorageLike | null,
): void {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return;
  try {
    store.setItem(
      SEO_IMPORT_DRAFT_STORAGE_KEY,
      JSON.stringify({
        rawText: draft.rawText,
        collectMode: normalizeSeoCollectMode(draft.collectMode),
        updatedAt: draft.updatedAt,
      }),
    );
  } catch {
    // 忽略隐私模式写入失败。
  }
}

export function loadSeoImportDraft(
  storage?: StorageLike | null,
): SeoImportDraft | null {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return null;
  try {
    const raw = store.getItem(SEO_IMPORT_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed.rawText !== "string") return null;
    return {
      rawText: parsed.rawText,
      collectMode: normalizeSeoCollectMode(parsed.collectMode),
      updatedAt:
        typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt)
          ? parsed.updatedAt
          : Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearSeoImportDraft(storage?: StorageLike | null): void {
  const store = storage === undefined ? getDefaultStorage() : storage;
  if (!store) return;
  try {
    store.removeItem(SEO_IMPORT_DRAFT_STORAGE_KEY);
  } catch {
    // 忽略隐私模式删除失败。
  }
}
