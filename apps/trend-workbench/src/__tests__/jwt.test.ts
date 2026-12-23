import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { verifyAccessToken } from "../lib/jwt.ts";
import {
  resolveAuthRedirect,
  resolveSafeNextPath,
} from "../lib/auth-route.ts";

function base64UrlEncode(input: string): string {
  return Buffer.from(input, "utf8").toString("base64url");
}

function signHs256(
  payload: Record<string, unknown>,
  secret: string,
  header: Record<string, unknown> = { alg: "HS256", typ: "JWT" },
): string {
  const headerSegment = base64UrlEncode(JSON.stringify(header));
  const payloadSegment = base64UrlEncode(JSON.stringify(payload));
  const signature = createHmac("sha256", secret)
    .update(`${headerSegment}.${payloadSegment}`)
    .digest("base64url");
  return `${headerSegment}.${payloadSegment}.${signature}`;
}

const TEST_SECRET = "test-jwt-secret-for-trend-workbench";

test("jwt: valid HS256 access token is accepted", async () => {
  process.env.JWT_SECRET = TEST_SECRET;
  const token = signHs256(
    {
      sub: "11111111-1111-1111-1111-111111111111",
      exp: Math.floor(Date.now() / 1000) + 3600,
      type: "access",
    },
    TEST_SECRET,
  );
  assert.equal(await verifyAccessToken(token), true);
});

test("jwt: expired token is rejected", async () => {
  process.env.JWT_SECRET = TEST_SECRET;
  const token = signHs256(
    {
      sub: "user-1",
      exp: Math.floor(Date.now() / 1000) - 30,
      type: "access",
    },
    TEST_SECRET,
  );
  assert.equal(await verifyAccessToken(token), false);
});

test("jwt: tampered signature is rejected", async () => {
  process.env.JWT_SECRET = TEST_SECRET;
  const token = signHs256(
    {
      sub: "user-1",
      exp: Math.floor(Date.now() / 1000) + 3600,
      type: "access",
    },
    TEST_SECRET,
  );
  const parts = token.split(".");
  const signature = parts[2] ?? "";
  const replacement = signature.endsWith("A") ? "B" : "A";
  const tampered = `${parts[0]}.${parts[1]}.${signature.slice(0, -1)}${replacement}`;
  assert.notEqual(tampered, token);
  assert.equal(await verifyAccessToken(tampered), false);
});

test("jwt: missing JWT_SECRET fails closed even for valid token", async () => {
  const previous = process.env.JWT_SECRET;
  try {
    delete process.env.JWT_SECRET;
    const token = signHs256(
      {
        sub: "user-1",
        exp: Math.floor(Date.now() / 1000) + 3600,
        type: "access",
      },
      TEST_SECRET,
    );
    assert.equal(await verifyAccessToken(token), false);
  } finally {
    if (previous !== undefined) process.env.JWT_SECRET = previous;
  }
});

test("jwt: non-HS256 algorithm and non-access token type are rejected", async () => {
  process.env.JWT_SECRET = TEST_SECRET;
  const algNone = signHs256(
    {
      sub: "user-1",
      exp: Math.floor(Date.now() / 1000) + 3600,
      type: "access",
    },
    TEST_SECRET,
    { alg: "none", typ: "JWT" },
  );
  assert.equal(await verifyAccessToken(algNone), false);

  const refreshToken = signHs256(
    {
      sub: "user-1",
      exp: Math.floor(Date.now() / 1000) + 3600,
      type: "refresh",
    },
    TEST_SECRET,
  );
  assert.equal(await verifyAccessToken(refreshToken), false);

  assert.equal(await verifyAccessToken("not-a-jwt"), false);
});

test("auth routing: unknown or expired tokens fail closed to /login with next", () => {
  const unauthenticated = resolveAuthRedirect("/overview", "", true, false);
  assert.deepEqual(unauthenticated, {
    action: "redirect",
    location: "/login?next=%2Foverview",
    clearAccessToken: true,
  });

  const withQuery = resolveAuthRedirect("/topic-radar", "?tab=hot", false, false);
  assert.deepEqual(withQuery, {
    action: "redirect",
    location: "/login?next=%2Ftopic-radar%3Ftab%3Dhot",
    clearAccessToken: false,
  });

  assert.deepEqual(resolveAuthRedirect("/login", "", false, false), {
    action: "next",
  });
});

test("auth routing: authenticated users on / or /login go to /overview", () => {
  assert.deepEqual(resolveAuthRedirect("/", "", true, true), {
    action: "redirect",
    location: "/overview",
    clearAccessToken: false,
  });
  assert.deepEqual(resolveAuthRedirect("/login", "?next=%2Fvoc", true, true), {
    action: "redirect",
    location: "/overview",
    clearAccessToken: false,
  });
  assert.deepEqual(resolveAuthRedirect("/overview", "", true, true), {
    action: "next",
  });
});

test("resolveSafeNextPath blocks open redirects and /login loops", () => {
  assert.equal(resolveSafeNextPath(null), "/overview");
  assert.equal(resolveSafeNextPath(undefined), "/overview");
  assert.equal(resolveSafeNextPath("https://evil.example/phish"), "/overview");
  assert.equal(resolveSafeNextPath("//evil.example/phish"), "/overview");
  assert.equal(resolveSafeNextPath("/\\evil.example"), "/overview");
  assert.equal(resolveSafeNextPath("\\evil.example"), "/overview");
  assert.equal(resolveSafeNextPath("/login"), "/overview");
  assert.equal(
    resolveSafeNextPath("/topic-radar?tab=hot#top"),
    "/topic-radar?tab=hot#top",
  );
});

test("middleware file exists and excludes /api/* from auth redirects", () => {
  const middlewarePath = path.join(
    fileURLToPath(new URL("../", import.meta.url)),
    "middleware.ts",
  );
  const source = readFileSync(middlewarePath, "utf8");
  assert.match(source, /verifyAccessToken/);
  assert.match(source, /resolveAuthRedirect/);
  assert.match(source, /clearAuthCookies/);
  assert.match(source, /"access_token", "active_workspace"/);
  assert.match(source, /path: "\/"/);
  assert.match(source, /x-forwarded-proto/);
  assert.match(source, /secure/);
  assert.match(source, /api\//);
});
