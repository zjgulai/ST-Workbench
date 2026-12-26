"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  TRIAGE_UNDO_WINDOW_MS,
  createUndoEntry,
  dequeueTriageCommand,
  enqueueTriageCommand,
  getRemainingUndoSeconds,
  isUndoWindowActive,
  moveFocusedIndex,
  resolveTriageKeyAction,
  shouldIgnoreTriageKeyEvent,
  type TriageActionKind,
  type TriageCommand,
  type TriageSnapshot,
  type TriageUndoEntry,
} from "@/lib/interaction/triage-queue";

export {
  TRIAGE_UNDO_WINDOW_MS,
  createUndoEntry,
  dequeueTriageCommand,
  enqueueTriageCommand,
  getRemainingUndoSeconds,
  isUndoWindowActive,
  moveFocusedIndex,
  resolveTriageKeyAction,
  shouldIgnoreTriageKeyEvent,
  type TriageActionKind,
  type TriageCommand,
  type TriageSnapshot,
  type TriageUndoEntry,
};

export type UseTriageCommandQueueOptions = Readonly<{
  itemIds: readonly string[];
  active?: boolean;
  undoWindowMs?: number;
  getSnapshot: (itemId: string) => TriageSnapshot | null;
  getRowElement?: (itemId: string) => HTMLElement | null;
  onOpenItem?: (itemId: string) => void;
  onOptimisticAction?: (itemId: string, action: Exclude<TriageActionKind, "undo">) => void;
  onExecuteAction: (
    itemId: string,
    action: Exclude<TriageActionKind, "undo">,
    snapshot: TriageSnapshot,
  ) => Promise<void>;
  onUndoSnapshot: (snapshot: TriageSnapshot) => Promise<void>;
}>;

/**
 * 待筛池键盘操作与 FIFO 异步命令缓冲 Hook：
 * - J/ArrowDown、K/ArrowUp 移动焦点行并 scrollIntoView({ block: "nearest" })
 * - Enter/Space 打开抽屉，1/2/3 执行保留监测/仅保留/剔除，Z 触发 5s 撤销
 * - 乐观更新先于网络请求执行，避免连续敲击丢键
 */
export function useTriageCommandQueue({
  itemIds,
  active = true,
  undoWindowMs = TRIAGE_UNDO_WINDOW_MS,
  getSnapshot,
  getRowElement,
  onOpenItem,
  onOptimisticAction,
  onExecuteAction,
  onUndoSnapshot,
}: UseTriageCommandQueueOptions) {
  const [focusedItemId, setFocusedItemId] = useState<string | null>(
    itemIds[0] ?? null,
  );
  const [pendingCount, setPendingCount] = useState(0);
  const [undoEntry, setUndoEntry] = useState<TriageUndoEntry | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const queueRef = useRef<TriageCommand[]>([]);
  const processingRef = useRef(false);
  const seqRef = useRef(0);
  const undoRef = useRef<TriageUndoEntry | null>(null);
  const itemIdsRef = useRef<readonly string[]>(itemIds);
  const focusedRef = useRef<string | null>(focusedItemId);

  const callbacksRef = useRef({
    getSnapshot,
    getRowElement,
    onOpenItem,
    onOptimisticAction,
    onExecuteAction,
    onUndoSnapshot,
  });

  useEffect(() => {
    itemIdsRef.current = itemIds;
    if (itemIds.length === 0) {
      setFocusedItemId(null);
      focusedRef.current = null;
      return;
    }
    if (!focusedRef.current || !itemIds.includes(focusedRef.current)) {
      const first = itemIds[0] ?? null;
      setFocusedItemId(first);
      focusedRef.current = first;
    }
  }, [itemIds]);

  useEffect(() => {
    focusedRef.current = focusedItemId;
  }, [focusedItemId]);

  useEffect(() => {
    callbacksRef.current = {
      getSnapshot,
      getRowElement,
      onOpenItem,
      onOptimisticAction,
      onExecuteAction,
      onUndoSnapshot,
    };
  }, [
    getRowElement,
    getSnapshot,
    onExecuteAction,
    onOpenItem,
    onOptimisticAction,
    onUndoSnapshot,
  ]);

  const setActiveUndo = useCallback((entry: TriageUndoEntry | null) => {
    undoRef.current = entry;
    setUndoEntry(entry);
    setRemainingSeconds(getRemainingUndoSeconds(entry));
  }, []);

  const dismissUndo = useCallback(() => {
    setActiveUndo(null);
  }, [setActiveUndo]);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  useEffect(() => {
    if (!undoEntry) return;
    const timer = window.setInterval(() => {
      const current = undoRef.current;
      if (!isUndoWindowActive(current)) {
        setActiveUndo(null);
        return;
      }
      setRemainingSeconds(getRemainingUndoSeconds(current));
    }, 250);
    return () => window.clearInterval(timer);
  }, [setActiveUndo, undoEntry]);

  const drainQueue = useCallback(async () => {
    if (processingRef.current) return;
    processingRef.current = true;
    try {
      while (queueRef.current.length > 0) {
        const { next, rest } = dequeueTriageCommand(queueRef.current);
        queueRef.current = rest;
        setPendingCount(rest.length + (next ? 1 : 0));
        if (!next) break;

        if (next.action === "undo") {
          const entry = undoRef.current;
          if (entry && entry.snapshot.itemId === next.itemId) {
            setActiveUndo(null);
            try {
              await callbacksRef.current.onUndoSnapshot(entry.snapshot);
            } catch (error) {
              setErrorMessage(
                error instanceof Error ? error.message : "撤销操作失败",
              );
            }
          }
          continue;
        }

        const snapshot = callbacksRef.current.getSnapshot(next.itemId);
        if (!snapshot) continue;
        try {
          await callbacksRef.current.onExecuteAction(
            next.itemId,
            next.action,
            snapshot,
          );
        } catch (error) {
          setErrorMessage(
            error instanceof Error ? error.message : "处理操作失败",
          );
        }
      }
    } finally {
      processingRef.current = false;
      setPendingCount(queueRef.current.length);
    }
  }, [setActiveUndo]);

  const enqueueAction = useCallback(
    (itemId: string, action: Exclude<TriageActionKind, "undo">) => {
      const snapshot = callbacksRef.current.getSnapshot(itemId);
      if (!snapshot) return;
      setErrorMessage(null);
      callbacksRef.current.onOptimisticAction?.(itemId, action);
      setActiveUndo(createUndoEntry(snapshot, action, Date.now(), undoWindowMs));

      seqRef.current += 1;
      const command: TriageCommand = {
        id: `triage-${seqRef.current}`,
        itemId,
        action,
        createdAt: Date.now(),
      };
      queueRef.current = enqueueTriageCommand(queueRef.current, command);
      setPendingCount(queueRef.current.length);
      void drainQueue();
    },
    [drainQueue, setActiveUndo, undoWindowMs],
  );

  const undoLast = useCallback(() => {
    const entry = undoRef.current;
    if (!isUndoWindowActive(entry) || !entry) return;
    setErrorMessage(null);
    seqRef.current += 1;
    const command: TriageCommand = {
      id: `triage-undo-${seqRef.current}`,
      itemId: entry.snapshot.itemId,
      action: "undo",
      createdAt: Date.now(),
    };
    queueRef.current = enqueueTriageCommand(queueRef.current, command);
    setPendingCount(queueRef.current.length);
    void drainQueue();
  }, [drainQueue]);

  useEffect(() => {
    if (!active) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (shouldIgnoreTriageKeyEvent(event.target as EventTarget & { tagName?: string; isContentEditable?: boolean })) {
        return;
      }
      const intent = resolveTriageKeyAction(event.key);
      if (!intent) return;

      const list = itemIdsRef.current;
      const currentId = focusedRef.current;
      const currentIdx = currentId ? list.indexOf(currentId) : -1;

      if (intent === "next" || intent === "prev") {
        if (list.length === 0) return;
        event.preventDefault();
        const nextIdx = moveFocusedIndex(currentIdx, list.length, intent);
        const nextId = list[nextIdx];
        if (!nextId) return;
        setFocusedItemId(nextId);
        focusedRef.current = nextId;
        callbacksRef.current
          .getRowElement?.(nextId)
          ?.scrollIntoView({ block: "nearest" });
        return;
      }

      if (intent === "undo") {
        if (isUndoWindowActive(undoRef.current)) {
          event.preventDefault();
          undoLast();
        }
        return;
      }

      if (!currentId) return;

      if (intent === "open") {
        event.preventDefault();
        callbacksRef.current.onOpenItem?.(currentId);
        return;
      }

      event.preventDefault();
      enqueueAction(currentId, intent);
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [active, enqueueAction, undoLast]);

  const focusedIndex = focusedItemId ? itemIds.indexOf(focusedItemId) : -1;

  return {
    focusedItemId,
    focusedIndex,
    setFocusedItemId,
    enqueueAction,
    undoLast,
    dismissUndo,
    pendingCount,
    undoEntry,
    remainingSeconds,
    errorMessage,
    clearError,
  };
}
