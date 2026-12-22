/**
 * HS256 JWT 验签（Edge Runtime 兼容，薄复制自 apps/api core/security.py 协议）。
 *
 * 与 API 侧对齐：
 *   payload = {"sub": str(user_id), "exp": <seconds>, "type": "access"}
 *   算法固定 HS256，密钥读取 process.env.JWT_SECRET。
 *   缺密钥、签名错误、过期或算法非 HS256 一律 fail closed 返回 false。
 */

export type AccessTokenPayload = {
  sub: string;
  exp: number;
  type?: string;
};

function base64UrlToBytes(input: string): Uint8Array {
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  const b64 = (input + pad).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJsonSegment(segment: string): Record<string, unknown> | null {
  try {
    const text = new TextDecoder().decode(base64UrlToBytes(segment));
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const BASE64URL_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/**
 * Reject non-canonical base64url signatures (e.g. modified unused padding bits in
 * the 43rd char of a 32-byte HMAC-SHA256 digest).
 */
function isCanonicalHs256Signature(segment: string): boolean {
  if (segment.length !== 43 || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    return false;
  }
  const lastChar = segment[42] ?? "";
  const lastValue = BASE64URL_ALPHABET.indexOf(lastChar);
  return lastValue >= 0 && (lastValue & 0b11) === 0;
}

export async function verifyAccessToken(token: string): Promise<boolean> {
  const secret = process.env.JWT_SECRET;
  if (!secret) return false;

  const parts = token.split(".");
  if (parts.length !== 3) return false;

  const [headerB64, payloadB64, signatureB64] = parts;
  if (!headerB64 || !payloadB64 || !signatureB64) return false;
  if (!isCanonicalHs256Signature(signatureB64)) return false;

  const header = decodeJsonSegment(headerB64);
  if (!header || header.alg !== "HS256") return false;

  const payload = decodeJsonSegment(payloadB64);
  if (!payload) return false;

  const exp = payload.exp;
  if (typeof exp !== "number" || !Number.isFinite(exp)) return false;
  if (exp * 1000 <= Date.now()) return false;

  if (payload.type !== undefined && payload.type !== "access") return false;

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const signature = base64UrlToBytes(signatureB64);
    return await crypto.subtle.verify(
      "HMAC",
      key,
      signature as unknown as ArrayBuffer,
      new TextEncoder().encode(`${headerB64}.${payloadB64}`),
    );
  } catch {
    return false;
  }
}
