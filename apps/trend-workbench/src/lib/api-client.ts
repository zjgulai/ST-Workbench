import type { D10State } from "./d10";

/**
 * 同源 API 客户端。
 * 默认走相对路径 /api/...（由 next.config.ts rewrites 代理至 apps/api），
 * credentials: "include" 保证 access_token 与 active_workspace HttpOnly Cookie 透传。
 */

export type ApiErrorKind =
  | "unauthorized"
  | "forbidden"
  | "quota_reached"
  | "server_error"
  | "client_error"
  | "network_error"
  | "invalid_response";

export class ApiError extends Error {
  readonly status: number;
  readonly kind: ApiErrorKind;
  readonly detail: unknown;

  constructor(
    status: number,
    message: string,
    kind: ApiErrorKind,
    detail?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.kind = kind;
    this.detail = detail;
  }
}

const configuredBaseUrl = (process.env.NEXT_PUBLIC_API_URL ?? "").trim();
export const API_BASE_URL = configuredBaseUrl.replace(/\/+$/, "");

export function resolveApiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

export function classifyApiStatus(status: number): ApiErrorKind {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 429) return "quota_reached";
  if (status >= 500) return "server_error";
  return "client_error";
}

function extractDetailMessage(detail: unknown): string | null {
  if (typeof detail === "string" && detail.trim().length > 0) return detail;
  if (Array.isArray(detail)) {
    // FastAPI/Pydantic 422: detail 为校验错误数组，取首个 loc/msg 组成可读文本。
    const first = detail.find(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object" && !Array.isArray(item),
    );
    if (first) {
      const loc = Array.isArray(first.loc) ? first.loc.filter(Boolean).join(".") : "";
      const msg = typeof first.msg === "string" ? first.msg : "";
      const parts = [loc, msg].filter((part) => part.length > 0);
      if (parts.length > 0) return parts.join(": ");
    }
    return null;
  }
  if (detail && typeof detail === "object") {
    const record = detail as Record<string, unknown>;
    if (typeof record.message === "string" && record.message.trim().length > 0) {
      return record.message;
    }
    if (typeof record.detail === "string" && record.detail.trim().length > 0) {
      return record.detail;
    }
  }
  return null;
}

export async function apiFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const headers = new Headers(init?.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  const hasBody = init?.body !== undefined && init?.body !== null;
  const isFormData =
    typeof FormData !== "undefined" && init?.body instanceof FormData;
  if (hasBody && !isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let res: Response;
  try {
    res = await fetch(resolveApiUrl(path), {
      ...init,
      credentials: "include",
      headers,
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : "网络错误";
    throw new ApiError(
      0,
      `无法连接后端服务：${reason}`,
      "network_error",
    );
  }

  if (!res.ok) {
    let message = `请求失败（HTTP ${res.status}）`;
    let detail: unknown = undefined;
    try {
      const body = (await res.json()) as Record<string, unknown>;
      detail = body?.detail ?? body;
      const extracted = extractDetailMessage(detail);
      if (extracted) message = extracted;
    } catch {
      // 非 JSON 错误响应体（如反向代理 502 页面）保留默认中文错误信息。
    }
    throw new ApiError(res.status, message, classifyApiStatus(res.status), detail);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError(
      res.status,
      "后端返回了无法解析的响应体",
      "invalid_response",
    );
  }
}

/** 提取结构化 API 错误码（如 daily_quota_reached）。 */
export function getApiErrorCode(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  const detail = error.detail;
  if (detail && typeof detail === "object" && !Array.isArray(detail)) {
    const record = detail as Record<string, unknown>;
    if (typeof record.code === "string" && record.code.trim().length > 0) {
      return record.code.trim();
    }
  }
  return null;
}

/** 将 API 错误映射为 D10 状态，供 <D10StateBoundary> 直接消费。 */
export function mapApiErrorToD10State(error: unknown): D10State {
  if (error instanceof ApiError) {
    const code = getApiErrorCode(error) ?? "";
    const detailText =
      typeof error.detail === "string" ? error.detail : code;
    if (error.status === 401) return "unauthorized";
    if (
      error.status === 403 ||
      /forbidden|workspace_membership_required|insufficient_role/i.test(
        detailText,
      )
    ) {
      return "forbidden";
    }
    if (
      error.status === 429 ||
      /daily_cap|daily_quota_reached|quota_reached|rate_limit|too_many_requests/i.test(
        detailText,
      )
    ) {
      return "quota_reached";
    }
    return "error";
  }
  return "error";
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return "未知错误";
}
