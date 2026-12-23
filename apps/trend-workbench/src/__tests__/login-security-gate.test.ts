import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  evaluateEarlyGuard,
  resolveLoginSanitizeRedirect,
} from "../lib/auth-route.ts";

const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));

test("login page source declares POST form, autocomplete, and hydration gate", () => {
  const pageSource = readFileSync(
    path.join(SRC_DIR, "app/login/page.tsx"),
    "utf8",
  );
  const formSource = readFileSync(
    path.join(SRC_DIR, "components/login/login-form.tsx"),
    "utf8",
  );

  assert.match(pageSource, /<LoginForm\b/);
  assert.match(formSource, /method="post"/);
  assert.match(formSource, /action="\/login"/);
  assert.match(formSource, /autoComplete="on"/);
  assert.match(formSource, /data-hydrated=\{hydrated \? "true" : "false"\}/);
  assert.match(formSource, /useEffect\(\(\) => \{\s*setHydrated\(true\);\s*\}, \[\]\);/);
  assert.match(formSource, /disabled=\{submitting \|\| !hydrated\}/);
  assert.match(formSource, /界面就绪中\.\.\./);
});

test("middleware strips sensitive /login query params and redirects cleanly with 303", () => {
  const decision = resolveLoginSanitizeRedirect(
    "/login",
    new URLSearchParams("email=a&password=dummy-password"),
    "https://geo.luteos.com",
  );
  assert.deepEqual(decision, {
    action: "redirect",
    status: 303,
    location: "/login?next=%2Foverview",
  });

  // passwd / secret 同样触发剥离，且只保留合法安全 next。
  assert.deepEqual(
    resolveLoginSanitizeRedirect(
      "/login",
      new URLSearchParams("next=%2Ftopic-radar&passwd=x"),
      "https://geo.luteos.com",
    ),
    {
      action: "redirect",
      status: 303,
      location: "/login?next=%2Ftopic-radar",
    },
  );
  assert.deepEqual(
    resolveLoginSanitizeRedirect(
      "/login",
      new URLSearchParams("secret=dummy-secret"),
      "https://geo.luteos.com",
    ),
    {
      action: "redirect",
      status: 303,
      location: "/login?next=%2Foverview",
    },
  );

  // 非法 next 回退到 /overview，干净 /login 不触发重定向。
  assert.deepEqual(
    resolveLoginSanitizeRedirect(
      "/login",
      new URLSearchParams("next=https%3A%2F%2Fevil.example&password=x"),
      "https://geo.luteos.com",
    ),
    {
      action: "redirect",
      status: 303,
      location: "/login?next=%2Foverview",
    },
  );
  assert.equal(
    resolveLoginSanitizeRedirect(
      "/login",
      new URLSearchParams("next=%2Foverview"),
      "https://geo.luteos.com",
    ),
    null,
  );
  assert.equal(
    resolveLoginSanitizeRedirect(
      "/topic-radar",
      new URLSearchParams("password=x"),
      "https://geo.luteos.com",
    ),
    null,
  );
});

test("middleware wires login sanitization before token verification and retains 404 dashboard gate", () => {
  const middlewareSource = readFileSync(
    path.join(SRC_DIR, "middleware.ts"),
    "utf8",
  );
  const guardIndex = middlewareSource.indexOf("evaluateEarlyGuard(pathname)");
  const sanitizeIndex = middlewareSource.indexOf("resolveLoginSanitizeRedirect(");
  const verifyIndex = middlewareSource.indexOf("verifyAccessToken(");

  assert.ok(guardIndex > -1, "middleware must call evaluateEarlyGuard");
  assert.ok(sanitizeIndex > -1, "middleware must call resolveLoginSanitizeRedirect");
  assert.ok(verifyIndex > -1, "middleware must call verifyAccessToken");
  assert.ok(
    guardIndex < verifyIndex && sanitizeIndex < verifyIndex,
    "early guard and login sanitization must run before verifyAccessToken",
  );
  assert.match(
    middlewareSource,
    /NextResponse\.redirect\(\s*new URL\(sanitizeDecision\.location,\s*request\.url\),\s*sanitizeDecision\.status,?\s*\)/,
  );

  // 未登录 /dashboard 仍硬返回 404。
  assert.deepEqual(evaluateEarlyGuard("/dashboard"), {
    action: "not_found",
    status: 404,
    body: "Not Found",
  });
});
