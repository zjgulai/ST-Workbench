/**
 * 鉴权跳转与登录回跳安全校验（纯函数，供 middleware 与 login 页与 node --test 共用）。
 */
const DEFAULT_AUTHENTICATED_ROUTE = "/overview";
const LOGIN_ROUTE = "/login";

export type AuthRedirectDecision =
  | { action: "next" }
  | {
      action: "redirect";
      location: string;
      clearAccessToken: boolean;
    };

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
    return {
      action: "redirect",
      location: `${LOGIN_ROUTE}?next=${encodeURIComponent(nextTarget)}`,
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
  if (!nextPath || nextPath.includes("\\")) {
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
