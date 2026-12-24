import { NextResponse, type NextRequest } from "next/server";
import { verifyAccessToken } from "./lib/jwt";
import {
  evaluateEarlyGuard,
  resolveAuthRedirect,
  resolveLoginSanitizeRedirect,
} from "./lib/auth-route";

/**
 * Edge 鉴权门禁：校验 access_token 的 HS256 签名与有效期。
 *
 * Next.js 16 文档将 middleware 文件约定更名为 proxy（src/middleware.ts 仍兼容并输出
 * 废弃提示）；本工程按 Wave 2 契约保留 src/middleware.ts，后续波次可平滑迁移至 src/proxy.ts。
 * 密钥缺失或 Token 无效/过期时一律 fail closed，清Cookie 并跳转 /login?next=...。
 */
function isSecureRequest(request: NextRequest): boolean {
  const forwardedProto = request.headers.get("x-forwarded-proto");
  if (forwardedProto) {
    return forwardedProto.split(",")[0]?.trim().toLowerCase() === "https";
  }
  return request.nextUrl.protocol === "https:";
}

function clearAuthCookies(response: NextResponse, secure: boolean): void {
  for (const name of ["access_token", "active_workspace"]) {
    response.cookies.set(name, "", {
      path: "/",
      maxAge: 0,
      expires: new Date(0),
      httpOnly: true,
      sameSite: "lax",
      secure,
    });
  }
}

const HARD_NOT_FOUND_HTML = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>404 页面不存在</title></head>
<body><main id="main"><p>404</p><h1>页面不存在</h1><p>该页面不存在或尚未开放，可返回今日待办继续查看当前工作区内容。</p><a href="/overview">返回今日待办</a></main></body>
</html>`;

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // #129 门禁收口：/dashboard 与 /dashboard/* 在鉴权判断之前硬返回 404，
  // 无论是否携带 access_token 一律不进入 verifyAccessToken / 登录跳转。
  const earlyGuard = evaluateEarlyGuard(pathname);
  if (earlyGuard) {
    const fallback = new NextResponse(earlyGuard.body, { status: earlyGuard.status });
    return new NextResponse(HARD_NOT_FOUND_HTML, {
      status: fallback.status,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }

  // 纵深防御：若 /login 意外携带 password/passwd/secret 查询参数，
  // 立即以 303 重定向至干净的 /login?next=...，防止敏感凭据驻留 URL/日志。
  const sanitizeDecision = resolveLoginSanitizeRedirect(
    pathname,
    request.nextUrl.searchParams,
    request.nextUrl.origin,
  );
  if (sanitizeDecision) {
    return NextResponse.redirect(
      new URL(sanitizeDecision.location, request.url),
      sanitizeDecision.status,
    );
  }

  const token = request.cookies.get("access_token")?.value;
  const valid = token ? await verifyAccessToken(token) : false;
  const secure = isSecureRequest(request);

  const decision = resolveAuthRedirect(pathname, search, Boolean(token), valid);

  if (decision.action === "redirect") {
    const response = NextResponse.redirect(
      new URL(decision.location, request.url),
    );
    if (decision.clearAccessToken || !valid) {
      clearAuthCookies(response, secure);
    }
    return response;
  }

  const response = NextResponse.next();
  if (!valid && token) {
    // 即使当前停留在 /login，也清掉失效或伪造的 access_token 与 active_workspace。
    clearAuthCookies(response, secure);
  }
  return response;
}

export const config = {
  // 排除 /api/* 同源代理与静态资源，避免代理请求被页面门禁重定向到 /login。
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
