/**
 * 待筛队列键盘导航、FIFO 异步命令缓冲与 5 秒撤销窗口纯状态工具（无 React/JSX 依赖）。
 */

export const TRIAGE_UNDO_WINDOW_MS = 5000;

export type TriageActionKind =
  | "retain_monitor"
  | "retain_only"
  | "exclude"
  | "undo";

export type TriageKeyIntent =
  | "next"
  | "prev"
  | "open"
  | "retain_monitor"
  | "retain_only"
  | "exclude"
  | "undo";

export type TriageSnapshot = Readonly<{
  itemId: string;
  keyword?: string;
  status: string;
  usage_priority: string | null;
  auto_update_enabled: boolean;
  owner_name: string | null;
}>;

export type TriageUndoEntry = Readonly<{
  snapshot: TriageSnapshot;
  action: TriageActionKind;
  expiresAt: number;
}>;

export type TriageCommand = Readonly<{
  id: string;
  itemId: string;
  action: TriageActionKind;
  createdAt: number;
}>;

export type KeyEventTargetLike = Readonly<{
  tagName?: string;
  isContentEditable?: boolean;
}>;

const IGNORED_TAG_NAMES = new Set(["INPUT", "TEXTAREA", "SELECT", "OPTION"]);

export function shouldIgnoreTriageKeyEvent(
  target: KeyEventTargetLike | null | undefined,
): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? "").toUpperCase();
  return IGNORED_TAG_NAMES.has(tag);
}

export function resolveTriageKeyAction(key: string): TriageKeyIntent | null {
  switch (key) {
    case "j":
    case "J":
    case "ArrowDown":
      return "next";
    case "k":
    case "K":
    case "ArrowUp":
      return "prev";
    case "Enter":
    case " ":
      return "open";
    case "1":
      return "retain_monitor";
    case "2":
      return "retain_only";
    case "3":
      return "exclude";
    case "z":
    case "Z":
      return "undo";
    default:
      return null;
  }
}

export function moveFocusedIndex(
  currentIndex: number,
  length: number,
  direction: "next" | "prev",
): number {
  if (length <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= length) {
    return direction === "next" ? 0 : length - 1;
  }
  if (direction === "next") {
    return Math.min(length - 1, currentIndex + 1);
  }
  return Math.max(0, currentIndex - 1);
}

export function enqueueTriageCommand(
  queue: readonly TriageCommand[],
  command: TriageCommand,
): TriageCommand[] {
  return [...queue, command];
}

export function dequeueTriageCommand(queue: readonly TriageCommand[]): {
  next: TriageCommand | null;
  rest: TriageCommand[];
} {
  if (queue.length === 0) return { next: null, rest: [] };
  const [next, ...rest] = queue;
  return { next: next ?? null, rest };
}

export function createUndoEntry(
  snapshot: TriageSnapshot,
  action: TriageActionKind,
  nowMs = Date.now(),
  windowMs = TRIAGE_UNDO_WINDOW_MS,
): TriageUndoEntry {
  return {
    snapshot,
    action,
    expiresAt: nowMs + windowMs,
  };
}

export function isUndoWindowActive(
  entry: TriageUndoEntry | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!entry) return false;
  return nowMs < entry.expiresAt;
}

export function getRemainingUndoSeconds(
  entry: TriageUndoEntry | null | undefined,
  nowMs = Date.now(),
): number {
  if (!entry || nowMs >= entry.expiresAt) return 0;
  return Math.max(1, Math.ceil((entry.expiresAt - nowMs) / 1000));
}
