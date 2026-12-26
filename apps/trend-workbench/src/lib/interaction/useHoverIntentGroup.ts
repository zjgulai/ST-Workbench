"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export const HOVER_ENTER_DELAY_MS = 90;
export const HOVER_LEAVE_GRACE_MS = 140;

export type HoverIntentState = Readonly<{
  activeId: string | null;
  pendingId: string | null;
  isWarm: boolean;
}>;

export type HoverIntentOptions = Readonly<{
  enterDelayMs?: number;
  leaveGraceMs?: number;
}>;

export type HoverIntentAction =
  | Readonly<{ type: "pointer-enter"; id: string }>
  | Readonly<{ type: "enter-timeout"; id: string }>
  | Readonly<{ type: "pointer-leave"; id: string }>
  | Readonly<{ type: "leave-timeout" }>
  | Readonly<{ type: "focus"; id: string }>
  | Readonly<{ type: "blur"; id: string }>
  | Readonly<{ type: "escape" }>;

export type HoverIntentTransition = Readonly<{
  state: HoverIntentState;
  scheduleEnterMs: number | null;
  scheduleLeaveMs: number | null;
  cancelEnter: boolean;
  cancelLeave: boolean;
}>;

export function createInitialHoverIntentState(): HoverIntentState {
  return {
    activeId: null,
    pendingId: null,
    isWarm: false,
  };
}

/**
 * 纯状态机转移函数（无 React/DOM 依赖，可直接用于单元测试）：
 * - 冷启动 enterDelay 90ms 防掠过闪烁
 * - 移出 leaveGrace 140ms 保活
 * - 同组已打开时 Warm-Handoff 0ms 无缝瞬时切换
 * - 键盘 focus 瞬时打开，blur / Escape 立即关闭
 */
export function reduceHoverIntent(
  state: HoverIntentState,
  action: HoverIntentAction,
  options?: HoverIntentOptions,
): HoverIntentTransition {
  const enterDelayMs = options?.enterDelayMs ?? HOVER_ENTER_DELAY_MS;
  const leaveGraceMs = options?.leaveGraceMs ?? HOVER_LEAVE_GRACE_MS;

  switch (action.type) {
    case "pointer-enter": {
      if (state.activeId === action.id) {
        return {
          state: { activeId: action.id, pendingId: null, isWarm: true },
          scheduleEnterMs: null,
          scheduleLeaveMs: null,
          cancelEnter: true,
          cancelLeave: true,
        };
      }
      if (state.isWarm && state.activeId !== null) {
        return {
          state: { activeId: action.id, pendingId: null, isWarm: true },
          scheduleEnterMs: null,
          scheduleLeaveMs: null,
          cancelEnter: true,
          cancelLeave: true,
        };
      }
      return {
        state: {
          activeId: state.activeId,
          pendingId: action.id,
          isWarm: false,
        },
        scheduleEnterMs: enterDelayMs,
        scheduleLeaveMs: null,
        cancelEnter: true,
        cancelLeave: true,
      };
    }

    case "enter-timeout": {
      if (state.pendingId !== action.id) {
        return {
          state,
          scheduleEnterMs: null,
          scheduleLeaveMs: null,
          cancelEnter: false,
          cancelLeave: false,
        };
      }
      return {
        state: { activeId: action.id, pendingId: null, isWarm: true },
        scheduleEnterMs: null,
        scheduleLeaveMs: null,
        cancelEnter: false,
        cancelLeave: true,
      };
    }

    case "pointer-leave": {
      if (state.pendingId === action.id) {
        return {
          state: {
            activeId: state.activeId,
            pendingId: null,
            isWarm: state.activeId !== null,
          },
          scheduleEnterMs: null,
          scheduleLeaveMs: state.activeId !== null ? leaveGraceMs : null,
          cancelEnter: true,
          cancelLeave: false,
        };
      }
      if (state.activeId === action.id) {
        return {
          state,
          scheduleEnterMs: null,
          scheduleLeaveMs: leaveGraceMs,
          cancelEnter: false,
          cancelLeave: true,
        };
      }
      return {
        state,
        scheduleEnterMs: null,
        scheduleLeaveMs: null,
        cancelEnter: false,
        cancelLeave: false,
      };
    }

    case "leave-timeout": {
      return {
        state: createInitialHoverIntentState(),
        scheduleEnterMs: null,
        scheduleLeaveMs: null,
        cancelEnter: true,
        cancelLeave: false,
      };
    }

    case "focus": {
      return {
        state: { activeId: action.id, pendingId: null, isWarm: true },
        scheduleEnterMs: null,
        scheduleLeaveMs: null,
        cancelEnter: true,
        cancelLeave: true,
      };
    }

    case "blur": {
      if (state.activeId !== action.id && state.pendingId !== action.id) {
        return {
          state,
          scheduleEnterMs: null,
          scheduleLeaveMs: null,
          cancelEnter: false,
          cancelLeave: false,
        };
      }
      return {
        state: createInitialHoverIntentState(),
        scheduleEnterMs: null,
        scheduleLeaveMs: null,
        cancelEnter: true,
        cancelLeave: true,
      };
    }

    case "escape": {
      return {
        state: createInitialHoverIntentState(),
        scheduleEnterMs: null,
        scheduleLeaveMs: null,
        cancelEnter: true,
        cancelLeave: true,
      };
    }
  }
}

export function useHoverIntentGroup(options?: HoverIntentOptions) {
  const enterDelayMs = options?.enterDelayMs ?? HOVER_ENTER_DELAY_MS;
  const leaveGraceMs = options?.leaveGraceMs ?? HOVER_LEAVE_GRACE_MS;

  const stateRef = useRef<HoverIntentState>(createInitialHoverIntentState());
  const enterTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const [state, setState] = useState<HoverIntentState>(() =>
    createInitialHoverIntentState(),
  );

  const clearEnterTimer = useCallback(() => {
    if (enterTimerRef.current !== null) {
      window.clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
  }, []);

  const clearLeaveTimer = useCallback(() => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const dispatch = useCallback(
    (action: HoverIntentAction) => {
      const transition = reduceHoverIntent(stateRef.current, action, {
        enterDelayMs,
        leaveGraceMs,
      });

      if (transition.cancelEnter) clearEnterTimer();
      if (transition.cancelLeave) clearLeaveTimer();

      const prev = stateRef.current;
      stateRef.current = transition.state;
      if (
        prev.activeId !== transition.state.activeId ||
        prev.pendingId !== transition.state.pendingId ||
        prev.isWarm !== transition.state.isWarm
      ) {
        setState(transition.state);
      }

      if (
        transition.scheduleEnterMs !== null &&
        transition.state.pendingId !== null
      ) {
        const targetId = transition.state.pendingId;
        enterTimerRef.current = window.setTimeout(() => {
          enterTimerRef.current = null;
          dispatch({ type: "enter-timeout", id: targetId });
        }, transition.scheduleEnterMs);
      }

      if (transition.scheduleLeaveMs !== null) {
        leaveTimerRef.current = window.setTimeout(() => {
          leaveTimerRef.current = null;
          dispatch({ type: "leave-timeout" });
        }, transition.scheduleLeaveMs);
      }
    },
    [clearEnterTimer, clearLeaveTimer, enterDelayMs, leaveGraceMs],
  );

  const closeImmediately = useCallback(() => {
    dispatch({ type: "escape" });
  }, [dispatch]);

  useEffect(() => {
    if (!state.activeId) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        dispatch({ type: "escape" });
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [dispatch, state.activeId]);

  useEffect(() => {
    return () => {
      clearEnterTimer();
      clearLeaveTimer();
    };
  }, [clearEnterTimer, clearLeaveTimer]);

  const getItemProps = useCallback(
    (id: string) => ({
      onPointerEnter: () => dispatch({ type: "pointer-enter", id }),
      onPointerLeave: () => dispatch({ type: "pointer-leave", id }),
      onFocus: () => dispatch({ type: "focus", id }),
      onBlur: () => dispatch({ type: "blur", id }),
    }),
    [dispatch],
  );

  return {
    activeId: state.activeId,
    pendingId: state.pendingId,
    isWarm: state.isWarm,
    getItemProps,
    closeImmediately,
    dispatch,
  };
}
