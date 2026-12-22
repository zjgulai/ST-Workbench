import { apiFetch } from "@/lib/api-client";

export type AuthUser = Readonly<{
  id: string;
  email: string;
  name: string;
  status: string;
  created_at: string;
  updated_at: string;
}>;

export type AuthWorkspace = Readonly<{
  id: string;
  name: string;
  slug: string;
  owner_id: string;
  created_at: string;
  updated_at: string;
}>;

export type AuthSession = Readonly<{
  user: AuthUser;
  workspace: AuthWorkspace;
}>;

export type WorkspaceMembership = AuthWorkspace &
  Readonly<{
    role: string;
  }>;

export function fetchAuthSession(): Promise<AuthSession> {
  return apiFetch<AuthSession>("/api/auth/me");
}

export function login(payload: {
  email: string;
  password: string;
}): Promise<AuthSession> {
  return apiFetch<AuthSession>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function logout(): Promise<void> {
  return apiFetch<void>("/api/auth/logout", { method: "POST" });
}

export function fetchWorkspaces(): Promise<WorkspaceMembership[]> {
  return apiFetch<WorkspaceMembership[]>("/api/workspaces");
}

export function activateWorkspace(workspaceId: string): Promise<AuthSession> {
  return apiFetch<AuthSession>(
    `/api/workspaces/${encodeURIComponent(workspaceId)}/activate`,
    { method: "POST" },
  );
}
