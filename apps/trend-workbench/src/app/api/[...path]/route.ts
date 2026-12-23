/**
 * 运行时同源 /api/* 透明反向代理。
 *
 * Next.js 的静态 rewrites 会把目标地址在构建期固化进 routes-manifest.json，
 * 导致容器运行时覆盖 API_INTERNAL_URL 不生效。本动态 Route Handler 在每次请求时
 * 读取 process.env.API_INTERNAL_URL / NEXT_PUBLIC_API_URL，并保留请求方法、路径、
 * 查询串、Cookie、multipart/二进制上传以及多 Set-Cookie / 二进制流下载。
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEFAULT_API_ORIGIN = "http://localhost:8000";

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

type HeadersWithSetCookie = Headers & {
  getSetCookie?: () => string[];
};

function resolveApiOrigin(): string {
  const configured =
    process.env.API_INTERNAL_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    DEFAULT_API_ORIGIN;
  return configured.replace(/\/+$/, "");
}

function buildUpstreamUrl(request: Request): URL {
  const incoming = new URL(request.url);
  return new URL(incoming.pathname + incoming.search, resolveApiOrigin());
}

function buildForwardHeaders(request: Request, target: URL): Headers {
  const requestHeaders = request.headers;
  const headers = new Headers();
  requestHeaders.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === "host" || HOP_BY_HOP_HEADERS.has(lower)) return;
    headers.append(key, value);
  });
  headers.set("host", target.host);

  // 透传并补齐反向代理标准头，确保后端 uvicorn --proxy-headers 能识别真实客户端协议与主机。
  const incomingUrl = new URL(request.url);
  const forwardedProto =
    requestHeaders.get("x-forwarded-proto")?.trim() ||
    incomingUrl.protocol.replace(":", "") ||
    "http";
  const forwardedHost =
    requestHeaders.get("x-forwarded-host")?.trim() ||
    requestHeaders.get("host")?.trim() ||
    incomingUrl.host;
  headers.set("x-forwarded-proto", forwardedProto);
  if (forwardedHost) {
    headers.set("x-forwarded-host", forwardedHost);
  }
  const forwardedFor =
    requestHeaders.get("x-forwarded-for")?.trim() ||
    requestHeaders.get("x-real-ip")?.trim();
  if (forwardedFor) {
    headers.set("x-forwarded-for", forwardedFor);
  }
  return headers;
}

function rewriteLocationHeader(location: string, upstreamOrigin: string): string {
  try {
    const upstreamBase = new URL(upstreamOrigin);
    const resolved = new URL(location, upstreamBase);
    if (resolved.origin === upstreamBase.origin) {
      return `${resolved.pathname}${resolved.search}${resolved.hash}`;
    }
  } catch {
    // 非法或纯相对 Location 保持原样。
  }
  return location;
}

function buildResponseHeaders(
  upstreamHeaders: Headers,
  upstreamOrigin: string,
): Headers {
  const headers = new Headers();
  const contentEncoding = (upstreamHeaders.get("content-encoding") ?? "")
    .trim()
    .toLowerCase();
  // Node fetch 会自动解压 gzip/br/deflate 响应体，但保留原始 content-encoding 与
  // 压缩态 content-length；此时必须移除这两个头，避免下游解码失败或截断。
  const wasAutoDecoded =
    Boolean(contentEncoding) &&
    contentEncoding !== "identity" &&
    /(?:^|,)\s*(?:gzip|x-gzip|deflate|br|zstd)\b/.test(contentEncoding);

  upstreamHeaders.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === "set-cookie" || HOP_BY_HOP_HEADERS.has(lower)) return;
    if (wasAutoDecoded && (lower === "content-encoding" || lower === "content-length")) {
      return;
    }
    if (lower === "location") {
      headers.append(key, rewriteLocationHeader(value, upstreamOrigin));
      return;
    }
    headers.append(key, value);
  });

  const headersWithCookies = upstreamHeaders as HeadersWithSetCookie;
  const setCookies =
    typeof headersWithCookies.getSetCookie === "function"
      ? headersWithCookies.getSetCookie()
      : [];
  if (setCookies.length > 0) {
    for (const cookie of setCookies) {
      headers.append("set-cookie", cookie);
    }
  } else {
    const fallbackCookie = upstreamHeaders.get("set-cookie");
    if (fallbackCookie) {
      headers.append("set-cookie", fallbackCookie);
    }
  }

  return headers;
}

async function proxyRequest(
  request: Request,
  _context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const apiOrigin = resolveApiOrigin();
  const target = buildUpstreamUrl(request);
  const method = request.method.toUpperCase();
  const headers = buildForwardHeaders(request, target);
  const hasBody =
    method !== "GET" && method !== "HEAD" && request.body !== null;

  let upstream: Response;
  try {
    const init: RequestInit & { duplex?: "half" } = {
      method,
      headers,
      redirect: "manual",
    };
    if (hasBody) {
      init.body = request.body;
      init.duplex = "half";
    }
    upstream = await fetch(target, init);
  } catch {
    return new Response(
      JSON.stringify({ detail: "上游 API 网关不可达" }),
      {
        status: 502,
        headers: { "content-type": "application/json; charset=utf-8" },
      },
    );
  }

  const responseHeaders = buildResponseHeaders(upstream.headers, apiOrigin);
  const nullBodyStatus =
    upstream.status === 204 ||
    upstream.status === 205 ||
    upstream.status === 304;
  const responseBody =
    method === "HEAD" || nullBodyStatus ? null : upstream.body;

  return new Response(responseBody, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  return proxyRequest(request, context);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  return proxyRequest(request, context);
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  return proxyRequest(request, context);
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  return proxyRequest(request, context);
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  return proxyRequest(request, context);
}

export async function HEAD(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  return proxyRequest(request, context);
}

export async function OPTIONS(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  return proxyRequest(request, context);
}
