import { NextResponse, type NextRequest } from "next/server";
import { verifyAccessToken } from "./lib/jwt";
import { resolveAuthRedirect } from "./lib/auth-route";

/**
 * Edge 鉴权门禁：校验 access_token 的 HS256 签名与有效期。
 *
 * Next.js 16 文档将 middleware 文件约定更名为 proxy（src/middleware.ts 仍兼容并输出
 * 废弃提示）；本工程按 Wave 2 契约保留 src/middleware.ts，后续波次可平滑迁移至 src/proxy.ts。
 * 密钥缺失或 Token 无效/过期时一律 fail closed，清Cookie 并跳转 /login?next=...。
 */
export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const token = request.cookies.get("access_token")?.value;
  const valid = token ? await verifyAccessToken(token) : false;

  const decision = resolveAuthRedirect(pathname, search, Boolean(token), valid);

  if (decision.action === "redirect") {
    const response = NextResponse.redirect(
      new URL(decision.location, request.url),
    );
    if (decision.clearAccessToken) {
      response.cookies.delete("access_token");
    }
    return response;
  }

  const response = NextResponse.next();
  if (!valid && token) {
    // 即使当前停留在 /login，也清掉失效或伪造的 access_token。
    response.cookies.delete("access_token");
  }
  return response;
}

export const config = {
  // 排除 /api/* 同源代理与静态资源，避免代理请求被页面门禁重定向到 /login。
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
