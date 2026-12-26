"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  COMMAND_PALETTE_ITEMS,
  SHORTCUT_CHEAT_SHEET_GROUPS,
  filterCommandPaletteItems,
  isEditableTarget,
  moveActiveIndex,
  type CommandPaletteGroupId,
  type CommandPaletteItem,
} from "@/lib/interaction/command-palette";
import { useThemeDensity } from "@/lib/interaction/theme-density";
import {
  ArrowDown,
  ArrowUp,
  Command,
  Compass,
  CornerDownLeft,
  Globe,
  Icon,
  Keyboard,
  Search,
  X,
} from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export type CommandPaletteMode = "closed" | "palette" | "shortcuts";

export type CommandPaletteCloseOptions = Readonly<{
  restoreFocus?: boolean;
}>;

export type CommandPaletteProps = Readonly<{
  mode: CommandPaletteMode;
  onOpenPalette: () => void;
  onOpenShortcuts: () => void;
  onClose: (options?: CommandPaletteCloseOptions) => void;
  onRefreshPage: () => Promise<void> | void;
}>;

const GROUP_ORDER: readonly CommandPaletteGroupId[] = [
  "pages",
  "markets",
  "actions",
];

function resolveItemIcon(kind: CommandPaletteItem["icon"]) {
  if (kind === "globe") return Globe;
  if (kind === "action") return Command;
  return Compass;
}

export function CommandPalette({
  mode,
  onOpenPalette,
  onOpenShortcuts,
  onClose,
  onRefreshPage,
}: CommandPaletteProps) {
  const router = useRouter();
  const { toggleTheme, toggleDensity } = useThemeDensity();

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const shortcutCloseRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const filteredItems = useMemo(
    () => filterCommandPaletteItems(COMMAND_PALETTE_ITEMS, query),
    [query],
  );

  const groupedSections = useMemo(() => {
    const sections: {
      group: CommandPaletteGroupId;
      label: string;
      entries: { item: CommandPaletteItem; flatIndex: number }[];
    }[] = [];
    const byGroup = new Map<
      CommandPaletteGroupId,
      { label: string; entries: { item: CommandPaletteItem; flatIndex: number }[] }
    >();

    for (let index = 0; index < filteredItems.length; index += 1) {
      const item = filteredItems[index]!;
      let bucket = byGroup.get(item.group);
      if (!bucket) {
        bucket = { label: item.groupLabel, entries: [] };
        byGroup.set(item.group, bucket);
      }
      bucket.entries.push({ item, flatIndex: index });
    }

    const orderedGroups: readonly CommandPaletteGroupId[] =
      query.trim().length > 0
        ? Array.from(byGroup.keys())
        : GROUP_ORDER;

    for (const group of orderedGroups) {
      const bucket = byGroup.get(group);
      if (bucket && bucket.entries.length > 0) {
        sections.push({
          group,
          label: bucket.label,
          entries: bucket.entries,
        });
      }
    }
    return sections;
  }, [filteredItems, query]);

  const orderedItems = useMemo(
    () =>
      groupedSections.flatMap((section) =>
        section.entries.map((entry) => entry.item),
      ),
    [groupedSections],
  );

  const visualIndexById = useMemo(() => {
    const map = new Map<string, number>();
    orderedItems.forEach((item, index) => {
      map.set(item.id, index);
    });
    return map;
  }, [orderedItems]);

  const safeActiveIndex =
    orderedItems.length === 0
      ? -1
      : Math.min(Math.max(activeIndex, 0), orderedItems.length - 1);
  const activeItem =
    safeActiveIndex >= 0 ? (orderedItems[safeActiveIndex] ?? null) : null;

  const executeItem = useCallback(
    (item: CommandPaletteItem) => {
      if (item.action === "open-shortcuts") {
        onOpenShortcuts();
        return;
      }
      if (item.action === "toggle-theme") {
        toggleTheme();
        onClose({ restoreFocus: true });
        return;
      }
      if (item.action === "toggle-density") {
        toggleDensity();
        onClose({ restoreFocus: true });
        return;
      }
      if (item.action === "refresh-page") {
        onClose({ restoreFocus: true });
        void onRefreshPage();
        return;
      }
      if (item.href) {
        onClose({ restoreFocus: false });
        router.push(item.href);
      }
    },
    [onClose, onOpenShortcuts, onRefreshPage, router, toggleDensity, toggleTheme],
  );

  // Global keyboard shortcuts: Cmd/Ctrl+K, ?, Escape
  useEffect(() => {
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        if (mode === "palette") {
          onClose({ restoreFocus: true });
        } else {
          setQuery("");
          setActiveIndex(0);
          onOpenPalette();
        }
        return;
      }

      if (event.key === "Escape" && mode !== "closed") {
        event.preventDefault();
        event.stopPropagation();
        onClose({ restoreFocus: true });
        return;
      }

      if (
        event.key === "?" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        if (isEditableTarget(event.target)) return;
        if (mode === "shortcuts") {
          event.preventDefault();
          onClose({ restoreFocus: true });
          return;
        }
        if (mode === "closed") {
          const existingDialog = document.querySelector('[role="dialog"]');
          if (existingDialog) return;
          event.preventDefault();
          onOpenShortcuts();
        }
      }
    };

    document.addEventListener("keydown", handleGlobalKeyDown);
    return () => document.removeEventListener("keydown", handleGlobalKeyDown);
  }, [mode, onClose, onOpenPalette, onOpenShortcuts]);

  // Reset search state & manage body scroll + focus on mode changes
  useEffect(() => {
    if (mode === "closed") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (mode === "palette") {
      setQuery("");
      setActiveIndex(0);
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    } else if (mode === "shortcuts") {
      window.requestAnimationFrame(() => {
        shortcutCloseRef.current?.focus();
      });
    }
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mode]);

  useEffect(() => {
    if (mode !== "palette" || !activeItem) return;
    const node = optionRefs.current.get(activeItem.id);
    if (node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [activeItem, mode]);

  if (mode === "closed") return null;

  if (mode === "shortcuts") {
    return (
      <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]">
        <button
          type="button"
          aria-label="关闭快捷键速查表遮罩"
          onClick={() => onClose({ restoreFocus: true })}
          className="fixed inset-0 bg-[var(--overlay-scrim)]"
        />
        <div
          role="dialog"
          aria-modal="true"
          aria-label="键盘快捷键速查表"
          data-testid="keyboard-shortcuts-dialog"
          className="relative z-10 w-full max-w-[540px] overflow-hidden rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] shadow-[var(--shadow-overlay)]"
        >
          <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
            <div className="flex items-center gap-2 text-[var(--text-primary)]">
              <Icon icon={Keyboard} size={16} />
              <h2 className="text-[14px] leading-[20px] font-semibold">
                键盘快捷键速查表
              </h2>
            </div>
            <button
              ref={shortcutCloseRef}
              type="button"
              onClick={() => onClose({ restoreFocus: true })}
              aria-label="关闭快捷键速查表"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-colors duration-[120ms] hover:bg-[var(--border-subtle)] hover:text-[var(--text-primary)]"
            >
              <Icon icon={X} size={15} />
            </button>
          </div>

          <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto px-5 py-4">
            {SHORTCUT_CHEAT_SHEET_GROUPS.map((group) => (
              <section key={group.id} className="flex flex-col gap-2">
                <h3 className="text-[11px] leading-[16px] font-semibold tracking-[0.02em] text-[var(--text-muted)]">
                  {group.title}
                </h3>
                <ul className="flex flex-col divide-y divide-[var(--border-subtle)]">
                  {group.items.map((entry) => (
                    <li
                      key={`${group.id}-${entry.label}`}
                      className="flex items-center justify-between gap-4 py-2 text-[13px] leading-[18px]"
                    >
                      <span className="text-[var(--text-primary)]">
                        {entry.label}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {entry.keys.map((keyText) => (
                          <kbd
                            key={keyText}
                            className="rounded-[6px] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] leading-[16px] font-medium text-[var(--text-secondary)]"
                          >
                            {keyText}
                          </kbd>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>

          <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-5 py-2.5 text-[11px] leading-[16px] text-[var(--text-muted)]">
            <span>在任意非输入焦点处按 ? 可快速打开或收起本清单</span>
            <kbd className="rounded-[6px] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
              Esc
            </kbd>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]">
      <button
        type="button"
        aria-label="关闭全局指令面板遮罩"
        onClick={() => onClose({ restoreFocus: true })}
        className="fixed inset-0 bg-[var(--overlay-scrim)]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="全局指令面板"
        data-testid="command-palette-dialog"
        className="relative z-10 w-full max-w-[580px] overflow-hidden rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] shadow-[var(--shadow-overlay)]"
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-hairline)] px-4 py-3">
          <Icon
            icon={Search}
            size={16}
            className="shrink-0 text-[var(--text-muted)]"
          />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls="command-palette-listbox"
            aria-activedescendant={
              activeItem ? `cmd-opt-${activeItem.id}` : undefined
            }
            aria-label="搜索页面、欧洲分站或工作台动作"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveIndex((prev) =>
                  moveActiveIndex(prev, orderedItems.length, 1),
                );
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex((prev) =>
                  moveActiveIndex(prev, orderedItems.length, -1),
                );
              } else if (event.key === "Enter") {
                if (activeItem) {
                  event.preventDefault();
                  executeItem(activeItem);
                }
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onClose({ restoreFocus: true });
              }
            }}
            placeholder="跳转页面、切换 UK/FR/DE/IT/ES/PL 分站，或输入动作..."
            className="h-7 w-full bg-transparent text-[14px] leading-[20px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => onClose({ restoreFocus: true })}
            aria-label="关闭全局指令面板"
            className="shrink-0 rounded-[6px] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] leading-[16px] text-[var(--text-muted)] transition-colors duration-[120ms] hover:bg-[var(--border-subtle)] hover:text-[var(--text-primary)]"
          >
            Esc
          </button>
        </div>

        <div
          id="command-palette-listbox"
          role="listbox"
          aria-label="指令候选项"
          className="max-h-[min(58vh,440px)] overflow-y-auto px-2 py-2"
        >
          {orderedItems.length === 0 ? (
            <div className="px-3 py-8 text-center text-[13px] leading-[20px] text-[var(--text-muted)]">
              未找到与「{query.trim()}」匹配的页面或动作
            </div>
          ) : (
            groupedSections.map((section) => (
              <div key={section.group} className="mb-2 last:mb-0">
                <p className="px-2.5 py-1.5 text-[11px] leading-[16px] font-semibold text-[var(--text-muted)]">
                  {section.label}
                </p>
                <div className="flex flex-col gap-0.5">
                  {section.entries.map(({ item }) => {
                    const visualIdx = visualIndexById.get(item.id) ?? -1;
                    const isSelected = visualIdx === safeActiveIndex;
                    const ItemIcon = resolveItemIcon(item.icon);
                    return (
                      <button
                        key={item.id}
                        ref={(node) => {
                          if (node) optionRefs.current.set(item.id, node);
                          else optionRefs.current.delete(item.id);
                        }}
                        id={`cmd-opt-${item.id}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => {
                          if (visualIdx >= 0) setActiveIndex(visualIdx);
                        }}
                        onClick={() => executeItem(item)}
                        className={cn(
                          "flex w-full items-center justify-between gap-3 rounded-[10px] px-3 py-2 text-left transition-colors duration-[100ms]",
                          isSelected
                            ? "bg-[var(--bg-icon-soft)] text-[var(--brand-primary)]"
                            : "text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]",
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Icon
                            icon={ItemIcon}
                            size={15}
                            className={cn(
                              "shrink-0",
                              isSelected
                                ? "text-[var(--brand-primary)]"
                                : "text-[var(--text-muted)]",
                            )}
                          />
                          <div className="min-w-0">
                            <p className="truncate text-[13px] leading-[18px] font-medium">
                              {item.label}
                            </p>
                            <p className="truncate text-[11px] leading-[16px] text-[var(--text-muted)]">
                              {item.description}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {item.shortcut ? (
                            <kbd className="rounded-[6px] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] leading-[16px] text-[var(--text-muted)]">
                              {item.shortcut}
                            </kbd>
                          ) : null}
                          {isSelected ? (
                            <Icon
                              icon={CornerDownLeft}
                              size={13}
                              className="text-[var(--brand-primary)]"
                            />
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-4 py-2 text-[11px] leading-[16px] text-[var(--text-muted)]">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <Icon icon={ArrowUp} size={12} />
              <Icon icon={ArrowDown} size={12} />
              <span>选择</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <Icon icon={CornerDownLeft} size={12} />
              <span>执行</span>
            </span>
            <span>Esc 关闭</span>
          </div>
          <span className="tabular-nums">
            共 {orderedItems.length} 项 · 按 ? 查看全部快捷键
          </span>
        </div>
      </div>
    </div>
  );
}
