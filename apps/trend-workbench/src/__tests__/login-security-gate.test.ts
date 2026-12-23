import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  evaluateEarlyGuard,
  resolveAuthRedirect,
  resolveLoginSanitizeRedirect,
  resolveSafeNextPath,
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


test("login redirect rejects nested sensitive parameters without retaining them", () => {
  const origin = "https://geo.luteos.com";
  for (const [nested, outerSensitive] of [
    ["/overview?password=example", true],
    ["/overview?password=example", false],
    ["/topic-radar?view=analytics&SeCrEt=example", false],
    ["/overview?next=%2Ftopic-radar%3Fpasswd%3Dexample", false],
    ["/overview#password=example", false],
  ] as const) {
    const params = new URLSearchParams({ next: nested });
    if (outerSensitive) params.set("password", "example");
    assert.deepEqual(resolveLoginSanitizeRedirect("/login", params, origin), {
      action: "redirect",
      status: 303,
      location: "/login?next=%2Foverview",
    });
  }
});

test("login redirect preserves a legitimate safe next including query", () => {
  const origin = "https://geo.luteos.com";
  const params = new URLSearchParams({
    next: "/topic-radar?view=analytics",
    password: "example",
  });
  assert.deepEqual(resolveLoginSanitizeRedirect("/login", params, origin), {
    action: "redirect",
    status: 303,
    location: "/login?next=%2Ftopic-radar%3Fview%3Danalytics",
  });
  params.delete("password");
  assert.equal(resolveLoginSanitizeRedirect("/login", params, origin), null);
});


test("protected routes and client return paths never forward credential query keys", () => {
  for (const value of [
    "/topic-radar?password=example",
    "/overview?next=%2Ftopic-radar%3Fpasswd%3Dexample",
    "/overview#secret=example",
  ]) {
    assert.equal(resolveSafeNextPath(value, "https://geo.luteos.com"), "/overview");
  }
  for (const search of ["?password=example", "?next=%2Foverview%3Fpasswd%3Dexample"]) {
    assert.deepEqual(resolveAuthRedirect("/topic-radar", search, false, false), {
      action: "redirect",
      location: "/login?next=%2Foverview",
      clearAccessToken: false,
    });
  }
  assert.equal(
    resolveSafeNextPath("/topic-radar?view=analytics", "https://geo.luteos.com"),
    "/topic-radar?view=analytics",
  );
});


test("duplicate next parameters cannot hide a sensitive return path", () => {
  const params = new URLSearchParams();
  params.append("next", "/topic-radar");
  params.append("next", "/overview?password=example");
  assert.deepEqual(resolveLoginSanitizeRedirect("/login", params, "https://geo.luteos.com"), {
    action: "redirect",
    status: 303,
    location: "/login?next=%2Foverview",
  });
});


test("return path checks normalize URL whitespace and plus without false positives", () => {
  for (const nested of [
    "/topic-radar?+password=example",
    "/topic-radar?password+=example",
    "/topic-radar?pass\tword=example",
    "/topic-radar?percent=%ZZ%26password%3Dexample",
  ]) {
    const decision = resolveLoginSanitizeRedirect(
      "/login",
      new URLSearchParams({ next: nested }),
      "https://geo.luteos.com",
    );
    assert.deepEqual(decision, {
      action: "redirect",
      status: 303,
      location: "/login?next=%2Foverview",
    });
  }
  assert.equal(
    resolveSafeNextPath("/topic-radar?q=100%25", "https://geo.luteos.com"),
    "/topic-radar?q=100%25",
  );
  assert.equal(
    resolveLoginSanitizeRedirect(
      "/login",
      new URLSearchParams({ next: "/topic-radar?q=100%25" }),
      "https://geo.luteos.com",
    ),
    null,
  );
});


test("invalid UTF-8 percent runs and double-encoded outer keys stay fail-closed", () => {
  for (const nested of [
    "/topic-radar?x=%FF%26password%3Dexample",
    "/topic-radar?x=%E2%82%26password%3Dexample",
  ]) {
    assert.deepEqual(
      resolveLoginSanitizeRedirect(
        "/login",
        new URLSearchParams({ next: nested }),
        "https://geo.luteos.com",
      ),
      {
        action: "redirect",
        status: 303,
        location: "/login?next=%2Foverview",
      },
    );
  }
  const outer = new URLSearchParams("?%2570" + "assword=example");
  assert.deepEqual(
    resolveLoginSanitizeRedirect("/login", outer, "https://geo.luteos.com"),
    {
      action: "redirect",
      status: 303,
      location: "/login?next=%2Foverview",
    },
  );
});
