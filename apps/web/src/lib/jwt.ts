/**
 * Edge Runtime 兼容的 HS256 access token 验签。
 *
 * 不新增 JWT 依赖。API 使用同一 JWT_SECRET 和 HS256 签发 access token，
 * middleware 用 Web Crypto 校验签名、有效期和载荷。配置缺失或输入异常时
 * 一律返回 false，不退回到“Cookie 存在即有效”。
 */

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function base64UrlToBytes(input: string): Uint8Array {
  const padding = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  const base64 = (input + padding).replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function decodeJsonSegment(segment: string): Record<string, unknown> | null {
  try {
    const text = new TextDecoder().decode(base64UrlToBytes(segment));
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function verifyAccessToken(token: string): Promise<boolean> {
  const secret = process.env.JWT_SECRET;
  if (!secret) return false;

  const parts = token.split(".");
  if (parts.length !== 3) return false;

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeJsonSegment(headerB64);
  if (!header || header.alg !== "HS256") return false;

  const payload = decodeJsonSegment(payloadB64);
  if (!payload) return false;

  const subject = payload.sub;
  const expiresAt = payload.exp;
  if (typeof subject !== "string" || !UUID_PATTERN.test(subject)) return false;
  if (typeof expiresAt !== "number" || expiresAt * 1000 <= Date.now()) return false;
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
