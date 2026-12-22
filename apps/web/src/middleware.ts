import { NextResponse, type NextRequest } from "next/server";

import { verifyAccessToken } from "./lib/jwt";

/**
 * 登录门禁：校验 access_token Cookie 的 HS256 签名与有效期。
 *
 * API 仍是权限的最终判定者。middleware 只提前拦截无效会话，避免过期或
 * 伪造 Cookie 在 login → dashboard → API 401 之间循环。
 *
 * JWT_SECRET 缺失时 fail closed，不退回到“Cookie 存在即有效”。
 *
 * mock 模式（NEXT_PUBLIC_MOCK_API=true）下不拦截：本地开发与 CI 的
 * E2E 没有真实会话，拦截会让所有页面跳到登录页。构建期常量，
 * 与 lib/api/client.ts 的 mockApiEnabled 同源。
 */
const mockApiEnabled = process.env.NEXT_PUBLIC_MOCK_API === "true";

export async function middleware(request: NextRequest) {
  if (mockApiEnabled) {
    return NextResponse.next();
  }

  const { pathname, search } = request.nextUrl;
  const token = request.cookies.get("access_token")?.value;
  const valid = token ? await verifyAccessToken(token) : false;
  const isLoginPage = pathname === "/login";

  if (!valid && !isLoginPage) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    const redirect = NextResponse.redirect(url);
    if (token) redirect.cookies.delete("access_token");
    return redirect;
  }

  if (!valid && isLoginPage) {
    const response = NextResponse.next();
    if (token) response.cookies.delete("access_token");
    return response;
  }

  if (valid && isLoginPage) {
    // NextResponse.redirect 不会像 next/link 一样自动补 basePath。
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
    return NextResponse.redirect(new URL(`${basePath}/dashboard`, request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|.*\\..*).*)"],
};
