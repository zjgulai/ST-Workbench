/**
 * 脚本草稿定稿核对显式有限状态机（无 React/JSX 依赖，可供 node --test 直接导入）。
 */

export type DraftSignoffStateName =
  | "editing"
  | "dirty_unsaved"
  | "ready_to_lock"
  | "locking"
  | "locked"
  | "regenerating"
  | "error_recoverable";

export type DraftSignoffMachineState = Readonly<{
  status: DraftSignoffStateName;
  draftId: string | null;
  isLocked: boolean;
  isSaving: boolean;
  hasUnsavedTextEdits: boolean;
  checklistTotal: number;
  checkedCount: number;
  uncheckedCount: number;
  failedDisclosureCount: number;
  errorMessage: string | null;
  lastFailedAction: "save" | "lock" | "regenerate" | null;
}>;

export type DraftSignoffEvent =
  | Readonly<{
      type: "SYNC_DRAFT";
      draftId: string | null;
      isLocked: boolean;
      checklistTotal: number;
      checkedCount: number;
      uncheckedCount: number;
      failedDisclosureCount: number;
    }>
  | Readonly<{ type: "EDIT_TEXT" }>
  | Readonly<{
      type: "TOGGLE_CHECKLIST";
      checklistTotal: number;
      checkedCount: number;
      uncheckedCount: number;
      failedDisclosureCount: number;
    }>
  | Readonly<{ type: "START_SAVE" }>
  | Readonly<{
      type: "SAVE_SUCCESS";
      checklistTotal?: number;
      checkedCount?: number;
      uncheckedCount?: number;
      failedDisclosureCount?: number;
    }>
  | Readonly<{ type: "SAVE_ERROR"; message: string }>
  | Readonly<{ type: "START_LOCK" }>
  | Readonly<{ type: "LOCK_SUCCESS" }>
  | Readonly<{ type: "LOCK_ERROR"; message: string }>
  | Readonly<{ type: "START_REGENERATE" }>
  | Readonly<{
      type: "REGENERATE_SUCCESS";
      checklistTotal: number;
      checkedCount: number;
      uncheckedCount: number;
      failedDisclosureCount: number;
    }>
  | Readonly<{ type: "REGENERATE_ERROR"; message: string }>
  | Readonly<{ type: "DISMISS_ERROR" }>;

export function createInitialDraftSignoffState(): DraftSignoffMachineState {
  return {
    status: "editing",
    draftId: null,
    isLocked: false,
    isSaving: false,
    hasUnsavedTextEdits: false,
    checklistTotal: 0,
    checkedCount: 0,
    uncheckedCount: 0,
    failedDisclosureCount: 0,
    errorMessage: null,
    lastFailedAction: null,
  };
}

export function isDraftSignoffReadyToLock(
  state: Pick<
    DraftSignoffMachineState,
    | "isLocked"
    | "hasUnsavedTextEdits"
    | "checklistTotal"
    | "uncheckedCount"
    | "failedDisclosureCount"
  >,
): boolean {
  return (
    !state.isLocked &&
    !state.hasUnsavedTextEdits &&
    state.checklistTotal > 0 &&
    state.uncheckedCount === 0 &&
    state.failedDisclosureCount === 0
  );
}

function deriveSettledStatus(
  state: Pick<
    DraftSignoffMachineState,
    | "isLocked"
    | "hasUnsavedTextEdits"
    | "checklistTotal"
    | "uncheckedCount"
    | "failedDisclosureCount"
  >,
): DraftSignoffStateName {
  if (state.isLocked) return "locked";
  if (state.hasUnsavedTextEdits) return "dirty_unsaved";
  if (isDraftSignoffReadyToLock(state)) return "ready_to_lock";
  return "editing";
}

function clampCount(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

export function canTransitionDraftSignoff(
  state: DraftSignoffMachineState,
  eventType: DraftSignoffEvent["type"],
): boolean {
  if (state.status === "locked") {
    return eventType === "SYNC_DRAFT";
  }

  if (state.status === "locking") {
    return eventType === "LOCK_SUCCESS" || eventType === "LOCK_ERROR";
  }

  if (state.status === "regenerating") {
    return (
      eventType === "REGENERATE_SUCCESS" || eventType === "REGENERATE_ERROR"
    );
  }

  switch (eventType) {
    case "SYNC_DRAFT":
      return !state.isSaving;
    case "EDIT_TEXT":
      return !state.isSaving;
    case "TOGGLE_CHECKLIST":
      return !state.isSaving;
    case "START_SAVE":
      return !state.isSaving;
    case "SAVE_SUCCESS":
    case "SAVE_ERROR":
      return state.isSaving;
    case "START_LOCK":
      return (
        !state.isSaving &&
        (state.status === "ready_to_lock" ||
          (state.status === "error_recoverable" &&
            isDraftSignoffReadyToLock(state)))
      );
    case "LOCK_SUCCESS":
    case "LOCK_ERROR":
      return false;
    case "START_REGENERATE":
      return !state.isSaving;
    case "REGENERATE_SUCCESS":
    case "REGENERATE_ERROR":
      return false;
    case "DISMISS_ERROR":
      return state.status === "error_recoverable";
  }
}

export function reduceDraftSignoffMachine(
  state: DraftSignoffMachineState,
  event: DraftSignoffEvent,
): DraftSignoffMachineState {
  if (!canTransitionDraftSignoff(state, event.type)) {
    return state;
  }

  switch (event.type) {
    case "SYNC_DRAFT": {
      const checklistTotal = clampCount(event.checklistTotal);
      const checkedCount = clampCount(event.checkedCount);
      const uncheckedCount = clampCount(event.uncheckedCount);
      const failedDisclosureCount = clampCount(event.failedDisclosureCount);
      const nextBase = {
        draftId: event.draftId,
        isLocked: event.isLocked,
        isSaving: false,
        hasUnsavedTextEdits: false,
        checklistTotal,
        checkedCount,
        uncheckedCount,
        failedDisclosureCount,
        errorMessage: null,
        lastFailedAction: null,
      };
      return {
        ...nextBase,
        status: deriveSettledStatus(nextBase),
      };
    }

    case "EDIT_TEXT":
      return {
        ...state,
        status: "dirty_unsaved",
        hasUnsavedTextEdits: true,
        errorMessage: null,
        lastFailedAction: null,
      };

    case "TOGGLE_CHECKLIST": {
      const checklistTotal = clampCount(event.checklistTotal);
      const checkedCount = clampCount(event.checkedCount);
      const uncheckedCount = clampCount(event.uncheckedCount);
      const failedDisclosureCount = clampCount(event.failedDisclosureCount);
      const nextBase = {
        ...state,
        checklistTotal,
        checkedCount,
        uncheckedCount,
        failedDisclosureCount,
        errorMessage: null,
        lastFailedAction: null,
      };
      return {
        ...nextBase,
        status: deriveSettledStatus(nextBase),
      };
    }

    case "START_SAVE":
      return {
        ...state,
        isSaving: true,
        errorMessage: null,
        lastFailedAction: null,
      };

    case "SAVE_SUCCESS": {
      const nextBase = {
        ...state,
        isSaving: false,
        hasUnsavedTextEdits: false,
        checklistTotal:
          event.checklistTotal !== undefined
            ? clampCount(event.checklistTotal)
            : state.checklistTotal,
        checkedCount:
          event.checkedCount !== undefined
            ? clampCount(event.checkedCount)
            : state.checkedCount,
        uncheckedCount:
          event.uncheckedCount !== undefined
            ? clampCount(event.uncheckedCount)
            : state.uncheckedCount,
        failedDisclosureCount:
          event.failedDisclosureCount !== undefined
            ? clampCount(event.failedDisclosureCount)
            : state.failedDisclosureCount,
        errorMessage: null,
        lastFailedAction: null,
      };
      return {
        ...nextBase,
        status: deriveSettledStatus(nextBase),
      };
    }

    case "SAVE_ERROR":
      return {
        ...state,
        isSaving: false,
        status: "error_recoverable",
        errorMessage: event.message,
        lastFailedAction: "save",
      };

    case "START_LOCK":
      return {
        ...state,
        status: "locking",
        errorMessage: null,
        lastFailedAction: null,
      };

    case "LOCK_SUCCESS":
      return {
        ...state,
        status: "locked",
        isLocked: true,
        isSaving: false,
        hasUnsavedTextEdits: false,
        checkedCount: state.checklistTotal,
        uncheckedCount: 0,
        errorMessage: null,
        lastFailedAction: null,
      };

    case "LOCK_ERROR":
      return {
        ...state,
        status: "error_recoverable",
        errorMessage: event.message,
        lastFailedAction: "lock",
      };

    case "START_REGENERATE":
      return {
        ...state,
        status: "regenerating",
        errorMessage: null,
        lastFailedAction: null,
      };

    case "REGENERATE_SUCCESS": {
      const checklistTotal = clampCount(event.checklistTotal);
      const checkedCount = clampCount(event.checkedCount);
      const uncheckedCount = clampCount(event.uncheckedCount);
      const failedDisclosureCount = clampCount(event.failedDisclosureCount);
      const nextBase = {
        ...state,
        isLocked: false,
        isSaving: false,
        hasUnsavedTextEdits: false,
        checklistTotal,
        checkedCount,
        uncheckedCount,
        failedDisclosureCount,
        errorMessage: null,
        lastFailedAction: null,
      };
      return {
        ...nextBase,
        status: deriveSettledStatus(nextBase),
      };
    }

    case "REGENERATE_ERROR":
      return {
        ...state,
        status: "error_recoverable",
        errorMessage: event.message,
        lastFailedAction: "regenerate",
      };

    case "DISMISS_ERROR":
      return {
        ...state,
        status: deriveSettledStatus(state),
        errorMessage: null,
        lastFailedAction: null,
      };
  }
}

export function deriveDraftSignoffPrompt(
  state: DraftSignoffMachineState,
): string {
  if (state.status === "locked" || state.isLocked) {
    return "已定稿锁定，全部编辑控件已设为只读，仅可复制与导出。";
  }
  if (state.status === "locking") {
    return "正在提交定稿锁定，请稍候...";
  }
  if (state.status === "regenerating") {
    return "正在重新生成脚本，请稍候...";
  }
  if (state.uncheckedCount > 0) {
    return `还需勾选 ${state.uncheckedCount} 项核对清单方可定稿`;
  }
  if (state.failedDisclosureCount > 0) {
    return `有 ${state.failedDisclosureCount} 项合规披露检查未通过，暂不可定稿`;
  }
  if (state.hasUnsavedTextEdits) {
    return "脚本正文有未保存修改，请先保存修改后再定稿锁定";
  }
  if (state.checklistTotal === 0) {
    return "暂无定稿核对项，暂不可定稿锁定";
  }
  if (state.status === "ready_to_lock" || isDraftSignoffReadyToLock(state)) {
    const countLabel = state.checklistTotal === 4 ? "4" : String(state.checklistTotal);
    return `${countLabel} 项人工核对清单已全部确认，可立即定稿锁定`;
  }
  return "核对全部完成后即可定稿锁定";
}
