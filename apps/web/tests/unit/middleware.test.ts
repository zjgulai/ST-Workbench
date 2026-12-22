import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// Fixtures use a test-only key and never reuse a deployed JWT or production secret.
const TEST_SECRET = "unit-test-jwt-secret-alpha-not-production";
const OTHER_SECRET = "unit-test-jwt-secret-bravo-not-production";
const SUBJECT = "123e4567-e89b-12d3-a456-426614174000";

type Middleware = typeof import("../../src/middleware").middleware;

function encodeJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

async function signToken(exp: number, secret = TEST_SECRET): Promise<string> {
  const headerB64 = encodeJson({ alg: "HS256", typ: "JWT" });
  const payloadB64 = encodeJson({ sub: SUBJECT, exp, type: "access" });
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${headerB64}.${payloadB64}`),
  );
  return `${headerB64}.${payloadB64}.${Buffer.from(signature).toString("base64url")}`;
}

async function loadMiddleware({
  basePath = "",
  mockApi = "false",
  secret = TEST_SECRET,
}: {
  basePath?: string;
  mockApi?: "true" | "false";
  secret?: string;
} = {}): Promise<Middleware> {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_BASE_PATH", basePath);
  vi.stubEnv("NEXT_PUBLIC_MOCK_API", mockApi);
  vi.stubEnv("JWT_SECRET", secret);
  return (await import("../../src/middleware")).middleware;
}

function request(path: string, token?: string, basePath = ""): NextRequest {
  return new NextRequest(`https://example.test${path}`, {
    headers: token ? { cookie: `access_token=${token}` } : undefined,
    nextConfig: basePath ? { basePath } : undefined,
  });
}

function expectCookieCleared(response: Response): void {
  expect(response.headers.get("set-cookie")).toMatch(
    /access_token=;.*Expires=Thu, 01 Jan 1970 00:00:00 GMT/i,
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("web authentication middleware", () => {
  it("keeps an expired cookie on the login page from redirecting to dashboard and clears it", async () => {
    const middleware = await loadMiddleware();
    const token = await signToken(Math.floor(Date.now() / 1000) - 1);

    const response = await middleware(request("/login", token));

    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expectCookieCleared(response);
  });

  it("redirects a protected basePath route with a forged cookie to one login prefix and preserves the full next route", async () => {
    const middleware = await loadMiddleware({ basePath: "/insight" });
    const token = await signToken(
      Math.floor(Date.now() / 1000) + 3600,
      OTHER_SECRET,
    );

    const response = await middleware(
      request("/insight/reports/report-1?tab=evidence", token, "/insight"),
    );

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/insight/login");
    expect(location.pathname).not.toContain("/insight/insight/");
    expect(location.searchParams.get("next")).toBe("/reports/report-1?tab=evidence");
    expectCookieCleared(response);
  });

  it("fails closed without JWT_SECRET and clears the presented cookie", async () => {
    const middleware = await loadMiddleware({ secret: "" });
    const token = await signToken(Math.floor(Date.now() / 1000) + 3600);

    const response = await middleware(request("/tasks?status=running", token));

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/tasks?status=running");
    expectCookieCleared(response);
  });

  it("redirects a valid cookie from basePath login to basePath dashboard", async () => {
    const middleware = await loadMiddleware({ basePath: "/insight" });
    const token = await signToken(Math.floor(Date.now() / 1000) + 3600);

    const response = await middleware(
      request("/insight/login?next=%2Freports", token, "/insight"),
    );

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/insight/dashboard");
    expect(location.pathname).not.toContain("/insight/insight/");
  });

  it("keeps the existing mock-mode bypass", async () => {
    const middleware = await loadMiddleware({ mockApi: "true", secret: "" });

    const response = await middleware(request("/tasks"));

    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("location")).toBeNull();
  });
});
