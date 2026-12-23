import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  evaluateEarlyGuard,
  isHardNotFoundPath,
  resolveAuthRedirect,
} from "../lib/auth-route.ts";

test("#129 gate: unauthenticated /dashboard requests get 404 instead of 307 login redirect", () => {
  // evaluateEarlyGuard 不接收 token / auth 参数：无论是否携带 access_token，
  // /dashboard 与 /dashboard/* 都在鉴权判断之前直接硬返回 404。
  assert.deepEqual(evaluateEarlyGuard("/dashboard"), {
    action: "not_found",
    status: 404,
    body: "Not Found",
  });
  assert.deepEqual(evaluateEarlyGuard("/dashboard/"), {
    action: "not_found",
    status: 404,
    body: "Not Found",
  });
  assert.deepEqual(evaluateEarlyGuard("/dashboard/legacy"), {
    action: "not_found",
    status: 404,
    body: "Not Found",
  });

  // 对比：未登录访问普通业务页仍走 307 -> /login?next=...
  const decision = resolveAuthRedirect("/topic-radar", "", false, false);
  assert.equal(decision.action, "redirect");
  if (decision.action === "redirect") {
    assert.equal(decision.location, "/login?next=%2Ftopic-radar");
  }
});

test("#129 gate: path matching does not over-block adjacent route names", () => {
  assert.equal(isHardNotFoundPath("/dashboard"), true);
  assert.equal(isHardNotFoundPath("/dashboard/sub"), true);
  assert.equal(isHardNotFoundPath("/dashboardx"), false);
  assert.equal(isHardNotFoundPath("/overview"), false);
  assert.equal(isHardNotFoundPath("/login"), false);
  assert.equal(evaluateEarlyGuard("/overview"), null);
});

test("#129 gate: middleware short-circuits /dashboard before verifyAccessToken", () => {
  const middlewarePath = path.join(
    fileURLToPath(new URL("../", import.meta.url)),
    "middleware.ts",
  );
  const source = readFileSync(middlewarePath, "utf8");
  const guardIndex = source.indexOf("evaluateEarlyGuard(pathname)");
  const verifyIndex = source.indexOf("verifyAccessToken(");
  assert.ok(guardIndex > -1, "middleware must call evaluateEarlyGuard");
  assert.ok(verifyIndex > -1, "middleware must still verify tokens for other routes");
  assert.ok(
    guardIndex < verifyIndex,
    "/dashboard guard must run before verifyAccessToken",
  );
  assert.match(
    source,
    /new NextResponse\(earlyGuard\.body,\s*\{\s*status:\s*earlyGuard\.status\s*\}\)/,
  );
});
