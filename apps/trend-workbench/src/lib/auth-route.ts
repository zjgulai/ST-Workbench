/**
 * 鉴权跳转与登录回跳安全校验（纯函数，供 middleware 与 login 页与 node --test 共用）。
 */
const DEFAULT_AUTHENTICATED_ROUTE = "/overview";
const LOGIN_ROUTE = "/login";
const SENSITIVE_LOGIN_QUERY_KEYS = new Set(["password", "passwd", "secret"]);

export type LoginSanitizeDecision = {
  action: "redirect";
  status: 303;
  location: string;
};

export type AuthRedirectDecision =
  | { action: "next" }
  | {
      action: "redirect";
      location: string;
      clearAccessToken: boolean;
    };

export type HardNotFoundDecision = {
  action: "not_found";
  status: 404;
  body: "Not Found";
};

/**
 * #129 门禁：/dashboard 与 /dashboard/* 属于已废弃运维台路径，
 * 在任何鉴权判断之前硬返回 404，不暴露登录跳转线索。
 */
export function isHardNotFoundPath(pathname: string): boolean {
  return pathname === "/dashboard" || pathname.startsWith("/dashboard/");
}

export function evaluateEarlyGuard(pathname: string): HardNotFoundDecision | null {
  if (!isHardNotFoundPath(pathname)) {
    return null;
  }
  return { action: "not_found", status: 404, body: "Not Found" };
}

export function hasSensitiveLoginQuery(searchParams: URLSearchParams): boolean {
  for (const key of searchParams.keys()) {
    if (SENSITIVE_LOGIN_QUERY_KEYS.has(key.trim().toLowerCase())) {
      return true;
    }
  }
  return false;
}

function decodePercentLenient(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    if (
      value[i] !== "%" ||
      i + 2 >= value.length ||
      !/^[0-9a-fA-F]{2}$/.test(value.slice(i + 1, i + 3))
    ) {
      out += value[i];
      continue;
    }
    let end = i;
    while (
      end + 2 < value.length &&
      value[end] === "%" &&
      /^[0-9a-fA-F]{2}$/.test(value.slice(end + 1, end + 3))
    ) {
      end += 3;
    }
    const run = value.slice(i, end);
    try {
      out += decodeURIComponent(run);
    } catch {
      out += run;
    }
    i = end - 1;
  }
  return out;
}

function normalizeReturnPath(value: string): string {
  return value.replace(/[\t\n\r]/g, "").replace(/\+/g, " ");
}

// Reject sensitive query keys in nested and encoded return paths.
function hasSensitiveReturnPath(value: string): boolean {
  const sensitiveKey = /(?:^|[?&#;])\s*(?:password|passwd|secret)\s*(?:=|[&#;]|$)/i;
  let decoded = normalizeReturnPath(value);
  for (let depth = 0; depth < 8; depth += 1) {
    if (sensitiveKey.test(decoded)) return true;
    if (!decoded.includes("%")) return false;
    const next = normalizeReturnPath(decodePercentLenient(decoded));
    if (next === decoded) return false;
    decoded = next;
  }
  return true;
}

/**
 * 纵深防御：/login 若意外携带 password / passwd / secret 查询参数，
 * 立即剥离所有非白名单参数，仅保留经安全校验的 next（缺省回退 /overview），
 * 由 middleware 以 303 重定向至干净登录 URL，防止脏 URL 驻留或经 Referer/日志泄漏。
 */
export function resolveLoginSanitizeRedirect(
  pathname: string,
  searchParams: URLSearchParams,
  origin = "http://localhost:3002",
): LoginSanitizeDecision | null {
  const isLoginPage = pathname === LOGIN_ROUTE || pathname === `${LOGIN_ROUTE}/`;
  const nextValues = searchParams.getAll("next");
  const sensitiveNext = nextValues.some(hasSensitiveReturnPath);
  if (!isLoginPage || (!hasSensitiveLoginQuery(searchParams) && !sensitiveNext)) {
    return null;
  }
  const safeNext =
    sensitiveNext || nextValues.length > 1
      ? DEFAULT_AUTHENTICATED_ROUTE
      : resolveSafeNextPath(nextValues[0], origin);
  return {
    action: "redirect",
    status: 303,
    location: `${LOGIN_ROUTE}?next=${encodeURIComponent(safeNext)}`,
  };
}

export function resolveAuthRedirect(
  pathname: string,
  search: string,
  hasToken: boolean,
  tokenValid: boolean,
): AuthRedirectDecision {
  const isLoginPage = pathname === "/login" || pathname === "/login/";
  const isRootPage = pathname === "/";

  if (tokenValid && (isLoginPage || isRootPage)) {
    return {
      action: "redirect",
      location: DEFAULT_AUTHENTICATED_ROUTE,
      clearAccessToken: false,
    };
  }

  if (!tokenValid && !isLoginPage) {
    const nextTarget = pathname + (search || "");
    const safeTarget = hasSensitiveReturnPath(nextTarget)
      ? DEFAULT_AUTHENTICATED_ROUTE
      : nextTarget;
    return {
      action: "redirect",
      location: `${LOGIN_ROUTE}?next=${encodeURIComponent(safeTarget)}`,
      clearAccessToken: hasToken,
    };
  }

  return { action: "next" };
}

/**
 * 只允许当前站点内的绝对路径，拒绝协议相对路径、反斜杠与登录页自循环。
 */
export function resolveSafeNextPath(
  nextPath: string | null | undefined,
  origin = "http://localhost:3002",
): string {
  if (!nextPath || nextPath.includes("\\") || hasSensitiveReturnPath(nextPath)) {
    return DEFAULT_AUTHENTICATED_ROUTE;
  }
  try {
    const url = new URL(nextPath, origin);
    if (url.origin !== origin || !nextPath.startsWith("/")) {
      return DEFAULT_AUTHENTICATED_ROUTE;
    }
    if (url.pathname === LOGIN_ROUTE || url.pathname === "/login/") {
      return DEFAULT_AUTHENTICATED_ROUTE;
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return DEFAULT_AUTHENTICATED_ROUTE;
  }
}
