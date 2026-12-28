"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Check, ChevronDown } from "lucide-react";
import {
  activateWorkspace,
  fetchAuthSession,
  fetchWorkspaces,
  type AuthSession,
} from "@/lib/api/auth";
import { getErrorMessage } from "@/lib/api-client";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export const WORKSPACE_DISPLAY_FALLBACK = "Momcozy 欧洲母婴";

const DEMO_WORKSPACE_NAMES = new Set([
  "data intelligence demo",
  "demo workspace",
  "default",
]);

/** 将默认演示工作区名映射为业务中文名称，保留自定义工作区原名。 */
export function formatWorkspaceDisplayName(
  rawName: string | null | undefined,
): string {
  const trimmed = (rawName ?? "").trim();
  if (!trimmed || DEMO_WORKSPACE_NAMES.has(trimmed.toLowerCase())) {
    return WORKSPACE_DISPLAY_FALLBACK;
  }
  return trimmed;
}

export function WorkspaceSwitcher() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxId = useId();

  const sessionQuery = useQuery({
    queryKey: ["auth-session"],
    queryFn: fetchAuthSession,
    staleTime: 60_000,
    retry: 0,
  });

  const workspacesQuery = useQuery({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
    staleTime: 60_000,
    retry: 0,
  });

  const switchMutation = useMutation({
    mutationFn: (workspaceId: string) => activateWorkspace(workspaceId),
    onSuccess: async (session: AuthSession) => {
      queryClient.setQueryData(["auth-session"], session);
      await queryClient.invalidateQueries();
    },
  });

  const currentId =
    switchMutation.data?.workspace.id ??
    sessionQuery.data?.workspace.id ??
    "";
  const currentRawName =
    switchMutation.data?.workspace.name ??
    sessionQuery.data?.workspace.name ??
    "";
  const currentDisplayName = formatWorkspaceDisplayName(currentRawName);

  const memberships = workspacesQuery.data ?? [];
  const options =
    memberships.length > 0
      ? memberships
      : currentId
        ? [
            {
              id: currentId,
              name: currentRawName,
              slug: "",
              owner_id: "",
              created_at: "",
              updated_at: "",
              role: "member",
            },
          ]
        : [];

  const loading = sessionQuery.isLoading || workspacesQuery.isLoading;
  const triggerDisabled =
    loading || switchMutation.isPending || options.length === 0;

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  function openMenu(): void {
    if (triggerDisabled) return;
    const selectedIndex = options.findIndex((item) => item.id === currentId);
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  }

  function handleSelect(nextId: string): void {
    setOpen(false);
    triggerRef.current?.focus();
    if (!nextId || nextId === currentId) return;
    switchMutation.mutate(nextId);
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (triggerDisabled) return;
    if (!open) {
      if (
        event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "Enter" ||
        event.key === " "
      ) {
        event.preventDefault();
        openMenu();
      }
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % options.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + options.length) % options.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(options.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const target = options[activeIndex];
      if (target) handleSelect(target.id);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  const activeOption = open ? options[activeIndex] : undefined;
  const activeOptionDomId = activeOption
    ? `${listboxId}-opt-${activeOption.id}`
    : undefined;

  return (
    <div ref={containerRef} className="relative flex items-center">
      <button
        ref={triggerRef}
        type="button"
        aria-label="切换工作区"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeOptionDomId}
        aria-busy={loading ? "true" : undefined}
        disabled={triggerDisabled}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleTriggerKeyDown}
        title={switchMutation.isError ? "工作区切换失败" : "切换当前工作区"}
        className="inline-flex min-h-[32px] items-center gap-1.5 whitespace-nowrap rounded-[9999px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[13px] leading-[18px] font-medium text-[var(--text-primary)] transition-colors duration-[120ms] hover:bg-[var(--border-subtle)] disabled:cursor-not-allowed disabled:border-[var(--border-disabled)] disabled:bg-[var(--bg-disabled)] disabled:text-[var(--ink-disabled)]"
      >
        <Icon
          icon={Building2}
          size={14}
          className="shrink-0 text-[var(--text-secondary)]"
        />
        {loading ? (
          <>
            <span
              aria-hidden="true"
              className="skeleton-metric h-[14px] w-24"
            />
            <span className="sr-only">读取工作区中</span>
          </>
        ) : (
          <span>{currentDisplayName}</span>
        )}
        {!loading && options.length > 0 ? (
          <Icon
            icon={ChevronDown}
            size={14}
            className="shrink-0 text-[var(--text-muted)]"
          />
        ) : null}
      </button>

      {open && options.length > 0 ? (
        <div
          id={listboxId}
          role="listbox"
          aria-label="可用工作区"
          className="absolute top-full left-0 z-40 mt-1.5 min-w-[208px] rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-1 shadow-[var(--shadow-popover)]"
        >
          {options.map((workspace, index) => {
            const isSelected = workspace.id === currentId;
            const isFocused = index === activeIndex;
            const displayLabel = formatWorkspaceDisplayName(workspace.name);
            return (
              <div
                key={workspace.id}
                id={`${listboxId}-opt-${workspace.id}`}
                role="option"
                aria-selected={isSelected}
                tabIndex={-1}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => handleSelect(workspace.id)}
                className={cn(
                  "flex cursor-pointer items-center justify-between gap-2 whitespace-nowrap rounded-[8px] px-3 py-2 text-[13px] leading-[18px] transition-colors duration-[120ms]",
                  isFocused
                    ? "bg-[var(--bg-subtle)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]",
                  isSelected ? "font-semibold text-[var(--text-primary)]" : undefined,
                )}
              >
                <span>{displayLabel}</span>
                {isSelected ? (
                  <Icon
                    icon={Check}
                    size={14}
                    className="shrink-0 text-[var(--brand-primary)]"
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      <span className="sr-only" aria-live="polite">
        {switchMutation.isPending
          ? "正在切换工作区"
          : switchMutation.isSuccess
            ? `已切换到工作区 ${currentDisplayName}`
            : switchMutation.isError
              ? `工作区切换失败：${getErrorMessage(switchMutation.error)}`
              : ""}
      </span>
    </div>
  );
}
