import { afterEach, describe, expect, it, vi } from "vitest";

import { verifyAccessToken } from "@/lib/jwt";

// Fixtures use a test-only key and never reuse a deployed JWT or production secret.
const TEST_SECRET = "unit-test-jwt-secret-alpha-not-production";
const OTHER_SECRET = "unit-test-jwt-secret-bravo-not-production";
const SUBJECT = "123e4567-e89b-12d3-a456-426614174000";

function encodeJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

async function signToken(
  payload: unknown,
  secret = TEST_SECRET,
  header: Record<string, unknown> = { alg: "HS256", typ: "JWT" },
): Promise<string> {
  const headerB64 = encodeJson(header);
  const payloadB64 = encodeJson(payload);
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
  const signatureB64 = Buffer.from(signature).toString("base64url");
  return `${headerB64}.${payloadB64}.${signatureB64}`;
}

function accessPayload(exp: number) {
  return { sub: SUBJECT, exp, type: "access" };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("verifyAccessToken", () => {
  it("accepts a locally signed, unexpired HS256 access token", async () => {
    vi.stubEnv("JWT_SECRET", TEST_SECRET);
    const token = await signToken(accessPayload(Math.floor(Date.now() / 1000) + 3600));

    await expect(verifyAccessToken(token)).resolves.toBe(true);
  });

  it("rejects an expired token", async () => {
    vi.stubEnv("JWT_SECRET", TEST_SECRET);
    const token = await signToken(accessPayload(Math.floor(Date.now() / 1000) - 1));

    await expect(verifyAccessToken(token)).resolves.toBe(false);
  });

  it("rejects a token signed with another key", async () => {
    vi.stubEnv("JWT_SECRET", TEST_SECRET);
    const token = await signToken(
      accessPayload(Math.floor(Date.now() / 1000) + 3600),
      OTHER_SECRET,
    );

    await expect(verifyAccessToken(token)).resolves.toBe(false);
  });

  it("fails closed when JWT_SECRET is missing", async () => {
    vi.stubEnv("JWT_SECRET", "");
    const token = await signToken(accessPayload(Math.floor(Date.now() / 1000) + 3600));

    await expect(verifyAccessToken(token)).resolves.toBe(false);
  });

  it("rejects a non-HS256 header even when the segments use a valid HMAC", async () => {
    vi.stubEnv("JWT_SECRET", TEST_SECRET);
    const token = await signToken(
      accessPayload(Math.floor(Date.now() / 1000) + 3600),
      TEST_SECRET,
      { alg: "RS256", typ: "JWT" },
    );

    await expect(verifyAccessToken(token)).resolves.toBe(false);
  });

  it("rejects an invalid access-token payload", async () => {
    vi.stubEnv("JWT_SECRET", TEST_SECRET);
    const token = await signToken({ sub: SUBJECT, exp: "later", type: "access" });

    await expect(verifyAccessToken(token)).resolves.toBe(false);
  });
});
