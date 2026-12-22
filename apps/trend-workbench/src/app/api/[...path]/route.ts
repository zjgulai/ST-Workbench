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

function buildForwardHeaders(requestHeaders: Headers, target: URL): Headers {
  const headers = new Headers();
  requestHeaders.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === "host" || HOP_BY_HOP_HEADERS.has(lower)) return;
    headers.append(key, value);
  });
  headers.set("host", target.host);
  return headers;
}

function buildResponseHeaders(upstreamHeaders: Headers): Headers {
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
  const target = buildUpstreamUrl(request);
  const method = request.method.toUpperCase();
  const headers = buildForwardHeaders(request.headers, target);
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

  const responseHeaders = buildResponseHeaders(upstream.headers);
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
