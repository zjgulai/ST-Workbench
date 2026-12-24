"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import {
  activateWorkspace,
  fetchAuthSession,
  fetchWorkspaces,
  type AuthSession,
} from "@/lib/api/auth";
import { getErrorMessage } from "@/lib/api-client";
import { Icon } from "@/components/ui/icon";

export function WorkspaceSwitcher() {
  const queryClient = useQueryClient();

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
  const currentName =
    switchMutation.data?.workspace.name ??
    sessionQuery.data?.workspace.name ??
    "未测";

  const memberships = workspacesQuery.data ?? [];
  const options = memberships.length > 0
    ? memberships
    : currentId
      ? [
          {
            id: currentId,
            name: currentName,
            slug: "",
            owner_id: "",
            created_at: "",
            updated_at: "",
            role: "member",
          },
        ]
      : [];

  function handleChange(nextId: string): void {
    if (!nextId || nextId === currentId) return;
    switchMutation.mutate(nextId);
  }

  const loading = sessionQuery.isLoading || workspacesQuery.isLoading;

  return (
    <div className="flex items-center gap-1.5">
      <span className="hidden h-8 w-8 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-secondary)] text-[var(--text-secondary)] md:flex">
        <Icon icon={Building2} size={15} />
      </span>
      <label htmlFor="workspace-switcher" className="sr-only">
        切换工作区
      </label>
      <select
        id="workspace-switcher"
        aria-label="切换工作区"
        value={currentId}
        onChange={(event) => handleChange(event.target.value)}
        disabled={loading || switchMutation.isPending || options.length === 0}
        title={switchMutation.isError ? "工作区切换失败" : "切换当前工作区"}
        className="min-h-[32px] max-w-[170px] rounded-[6px] border border-[var(--border-control)] bg-[var(--canvas)] px-2 py-1 text-[13px] leading-[18px] text-[var(--text-primary)] disabled:cursor-not-allowed disabled:border-[var(--border-hairline)] disabled:bg-[var(--neutral-bg)] disabled:text-[var(--text-muted)]"
      >
        {options.length === 0 ? (
          <option value={currentId || ""}>
            {loading ? "读取工作区中" : currentName}
          </option>
        ) : (
          options.map((workspace) => (
            <option key={workspace.id} value={workspace.id}>
              {workspace.name}
            </option>
          ))
        )}
      </select>
      <span className="sr-only" aria-live="polite">
        {switchMutation.isPending
          ? "正在切换工作区"
          : switchMutation.isSuccess
            ? `已切换到工作区 ${currentName}`
            : switchMutation.isError
              ? `工作区切换失败：${getErrorMessage(switchMutation.error)}`
              : ""}
      </span>
    </div>
  );
}
