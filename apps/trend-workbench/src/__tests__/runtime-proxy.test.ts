import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import test from "node:test";

import {
  DELETE,
  GET,
  PATCH,
  POST,
} from "../app/api/[...path]/route.ts";

type RouteHandler = (
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) => Promise<Response>;

type EchoServer = {
  origin: string;
  close: () => Promise<void>;
};

function restoreEnv(key: string, previous: string | undefined): void {
  if (previous === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = previous;
  }
}

function readRawBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function writeJson(
  res: http.ServerResponse,
  statusCode: number,
  payload: unknown,
): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(body)),
  });
  res.end(body);
}

function getSetCookies(headers: Headers): string[] {
  const maybe = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof maybe.getSetCookie === "function") {
    return maybe.getSetCookie();
  }
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

async function startEchoServer(
  handler: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    rawBody: Buffer,
  ) => void,
): Promise<EchoServer> {
  const server = http.createServer(async (req, res) => {
    try {
      const rawBody = await readRawBody(req);
      handler(req, res, rawBody);
    } catch (err) {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end(String(err));
    }
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function invoke(handler: RouteHandler, request: Request): Promise<Response> {
  const segments = new URL(request.url).pathname
    .split("/")
    .filter(Boolean)
    .slice(1);
  return handler(request, {
    params: Promise.resolve({ path: segments }),
  });
}

test("runtime API_INTERNAL_URL switch resolves server A then server B", async () => {
  const previousApi = process.env.API_INTERNAL_URL;
  const previousPublic = process.env.NEXT_PUBLIC_API_URL;
  const serverA = await startEchoServer((req, res) => {
    writeJson(res, 200, { upstream: "A", url: req.url });
  });
  const serverB = await startEchoServer((req, res) => {
    writeJson(res, 200, { upstream: "B", url: req.url });
  });

  try {
    process.env.API_INTERNAL_URL = serverA.origin;
    const responseA = await invoke(
      GET,
      new Request("http://localhost:3002/api/health"),
    );
    assert.equal(responseA.status, 200);
    assert.deepEqual(await responseA.json(), {
      upstream: "A",
      url: "/api/health",
    });

    // 带尾斜杠也应被规整，且无需重启/重新构建即可切到 B。
    process.env.API_INTERNAL_URL = `${serverB.origin}/`;
    const responseB = await invoke(
      GET,
      new Request("http://localhost:3002/api/health"),
    );
    assert.equal(responseB.status, 200);
    assert.deepEqual(await responseB.json(), {
      upstream: "B",
      url: "/api/health",
    });
  } finally {
    restoreEnv("API_INTERNAL_URL", previousApi);
    restoreEnv("NEXT_PUBLIC_API_URL", previousPublic);
    await serverA.close();
    await serverB.close();
  }
});

test("GET preserves pathname and query string exactly", async () => {
  const previousApi = process.env.API_INTERNAL_URL;
  const previousPublic = process.env.NEXT_PUBLIC_API_URL;
  const seen: { url?: string; host?: string } = {};
  const server = await startEchoServer((req, res) => {
    seen.url = req.url;
    seen.host = req.headers.host;
    writeJson(res, 200, { url: req.url });
  });

  try {
    process.env.API_INTERNAL_URL = server.origin;
    const response = await invoke(
      GET,
      new Request(
        "http://localhost:3002/api/topic-radar/items?locale=de-DE&platform=instagram&sort=heat_desc&q=%23Milchpumpe",
      ),
    );
    assert.equal(response.status, 200);
    assert.equal(
      seen.url,
      "/api/topic-radar/items?locale=de-DE&platform=instagram&sort=heat_desc&q=%23Milchpumpe",
    );
    assert.equal(seen.host, new URL(server.origin).host);
  } finally {
    restoreEnv("API_INTERNAL_URL", previousApi);
    restoreEnv("NEXT_PUBLIC_API_URL", previousPublic);
    await server.close();
  }
});

test("POST, PATCH and DELETE forward JSON payloads and HTTP methods", async () => {
  const previousApi = process.env.API_INTERNAL_URL;
  const previousPublic = process.env.NEXT_PUBLIC_API_URL;
  const server = await startEchoServer((req, res, rawBody) => {
    writeJson(res, req.method === "POST" ? 201 : 200, {
      method: req.method,
      body: rawBody.toString("utf8"),
      contentType: req.headers["content-type"],
    });
  });

  try {
    process.env.API_INTERNAL_URL = server.origin;

    const postRes = await invoke(
      POST,
      new Request("http://localhost:3002/api/topic-radar/keywords/batch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          keywords: ["#StillenMama", "Sérum visage"],
          locale: "de-DE",
        }),
      }),
    );
    assert.equal(postRes.status, 201);
    const postPayload = (await postRes.json()) as {
      method: string;
      body: string;
      contentType: string;
    };
    assert.equal(postPayload.method, "POST");
    assert.equal(postPayload.contentType, "application/json");
    assert.deepEqual(JSON.parse(postPayload.body), {
      keywords: ["#StillenMama", "Sérum visage"],
      locale: "de-DE",
    });

    const patchRes = await invoke(
      PATCH,
      new Request("http://localhost:3002/api/briefs/brief-1", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "德国母婴吸奶器选题" }),
      }),
    );
    assert.equal(patchRes.status, 200);
    const patchPayload = (await patchRes.json()) as {
      method: string;
      body: string;
    };
    assert.equal(patchPayload.method, "PATCH");
    assert.deepEqual(JSON.parse(patchPayload.body), {
      title: "德国母婴吸奶器选题",
    });

    const deleteRes = await invoke(
      DELETE,
      new Request("http://localhost:3002/api/watchlist/items/item-9", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: "archive" }),
      }),
    );
    assert.equal(deleteRes.status, 200);
    const deletePayload = (await deleteRes.json()) as {
      method: string;
      body: string;
    };
    assert.equal(deletePayload.method, "DELETE");
    assert.deepEqual(JSON.parse(deletePayload.body), { reason: "archive" });
  } finally {
    restoreEnv("API_INTERNAL_URL", previousApi);
    restoreEnv("NEXT_PUBLIC_API_URL", previousPublic);
    await server.close();
  }
});

test("forwards Cookie header and preserves multiple Set-Cookie headers", async () => {
  const previousApi = process.env.API_INTERNAL_URL;
  const previousPublic = process.env.NEXT_PUBLIC_API_URL;
  let receivedCookie: string | undefined;
  let receivedAuthorization: string | undefined;
  const server = await startEchoServer((req, res) => {
    receivedCookie = req.headers.cookie;
    receivedAuthorization = req.headers.authorization;
    res.statusCode = 200;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("set-cookie", [
      "session_cookie=alpha; Path=/; HttpOnly; SameSite=Lax",
      "active_workspace=ws-demo; Path=/; HttpOnly",
    ]);
    res.end(JSON.stringify({ ok: true }));
  });

  try {
    process.env.API_INTERNAL_URL = server.origin;
    const response = await invoke(
      POST,
      new Request("http://localhost:3002/api/auth/workspaces/activate", {
        method: "POST",
        headers: {
          cookie: "session_cookie=alpha; active_workspace=ws-old",
          authorization: "Bearer demo-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ workspace_id: "ws-demo" }),
      }),
    );

    assert.equal(response.status, 200);
    assert.equal(
      receivedCookie,
      "session_cookie=alpha; active_workspace=ws-old",
    );
    assert.equal(receivedAuthorization, "Bearer demo-token");

    const cookies = getSetCookies(response.headers);
    assert.equal(cookies.length, 2);
    assert.equal(
      cookies[0],
      "session_cookie=alpha; Path=/; HttpOnly; SameSite=Lax",
    );
    assert.equal(cookies[1], "active_workspace=ws-demo; Path=/; HttpOnly");
  } finally {
    restoreEnv("API_INTERNAL_URL", previousApi);
    restoreEnv("NEXT_PUBLIC_API_URL", previousPublic);
    await server.close();
  }
});

test("forwards multipart/form-data .xlsx upload with boundary and binary bytes intact", async () => {
  const previousApi = process.env.API_INTERNAL_URL;
  const previousPublic = process.env.NEXT_PUBLIC_API_URL;
  const boundary = "----TrendWorkbenchXlsxBoundary7e9a";
  const xlsxBytes = Buffer.from([
    0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0xff,
    0xfe, 0x0d, 0x0a, 0x1a, 0x2f, 0x80, 0x00, 0x7f,
  ]);
  const prefix = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="europe-hashtag-map.xlsx"\r\n` +
      `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`,
    "utf8",
  );
  const suffix = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  const multipartBody = Buffer.concat([prefix, xlsxBytes, suffix]);
  const expectedSha256 = crypto
    .createHash("sha256")
    .update(multipartBody)
    .digest("hex");

  const server = await startEchoServer((req, res, rawBody) => {
    writeJson(res, 200, {
      contentType: req.headers["content-type"],
      receivedSha256: crypto
        .createHash("sha256")
        .update(rawBody)
        .digest("hex"),
      receivedBytes: rawBody.length,
    });
  });

  try {
    process.env.API_INTERNAL_URL = server.origin;
    const response = await invoke(
      POST,
      new Request("http://localhost:3002/api/topic-radar/items/import", {
        method: "POST",
        headers: {
          "content-type": `multipart/form-data; boundary=${boundary}`,
          "content-length": String(multipartBody.length),
        },
        body: multipartBody,
      }),
    );

    assert.equal(response.status, 200);
    const payload = (await response.json()) as {
      contentType: string;
      receivedSha256: string;
      receivedBytes: number;
    };
    assert.equal(
      payload.contentType,
      `multipart/form-data; boundary=${boundary}`,
    );
    assert.equal(payload.receivedBytes, multipartBody.length);
    assert.equal(payload.receivedSha256, expectedSha256);
  } finally {
    restoreEnv("API_INTERNAL_URL", previousApi);
    restoreEnv("NEXT_PUBLIC_API_URL", previousPublic);
    await server.close();
  }
});

test("streams binary downloads (.xlsx and .md) with Content-Disposition byte-for-byte", async () => {
  const previousApi = process.env.API_INTERNAL_URL;
  const previousPublic = process.env.NEXT_PUBLIC_API_URL;
  const xlsxPayload = Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0xfe]),
    Buffer.from("sheet-content-äöüß-€", "utf8"),
  ]);
  const mdPayload = Buffer.from(
    "# 选题简报\n\n- 证据：离线夹具\n",
    "utf8",
  );

  const server = await startEchoServer((req, res) => {
    if (req.url?.startsWith("/api/topic-radar/items/export")) {
      res.writeHead(200, {
        "content-type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": 'attachment; filename="europe-hashtag-map.xlsx"',
        "cache-control": "no-store",
        etag: '"xlsx-etag-1"',
        "content-length": String(xlsxPayload.length),
      });
      res.end(xlsxPayload);
      return;
    }
    res.writeHead(200, {
      "content-type": "text/markdown; charset=utf-8",
      "content-disposition": "attachment; filename*=UTF-8''brief-2026-10-31.md",
      "cache-control": "private, no-cache",
      etag: '"md-etag-1"',
      "content-length": String(mdPayload.length),
    });
    res.end(mdPayload);
  });

  try {
    process.env.API_INTERNAL_URL = server.origin;

    const xlsxRes = await invoke(
      GET,
      new Request(
        "http://localhost:3002/api/topic-radar/items/export?format=xlsx",
      ),
    );
    assert.equal(xlsxRes.status, 200);
    assert.equal(
      xlsxRes.headers.get("content-type"),
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    assert.equal(
      xlsxRes.headers.get("content-disposition"),
      'attachment; filename="europe-hashtag-map.xlsx"',
    );
    assert.equal(xlsxRes.headers.get("cache-control"), "no-store");
    assert.equal(xlsxRes.headers.get("etag"), '"xlsx-etag-1"');
    assert.equal(
      xlsxRes.headers.get("content-length"),
      String(xlsxPayload.length),
    );
    const receivedXlsx = Buffer.from(await xlsxRes.arrayBuffer());
    assert.equal(Buffer.compare(receivedXlsx, xlsxPayload), 0);

    const mdRes = await invoke(
      GET,
      new Request(
        "http://localhost:3002/api/trend-workbench/drafts/draft-1/export?format=md",
      ),
    );
    assert.equal(mdRes.status, 200);
    assert.equal(
      mdRes.headers.get("content-type"),
      "text/markdown; charset=utf-8",
    );
    assert.equal(
      mdRes.headers.get("content-disposition"),
      "attachment; filename*=UTF-8''brief-2026-10-31.md",
    );
    assert.equal(mdRes.headers.get("cache-control"), "private, no-cache");
    assert.equal(mdRes.headers.get("etag"), '"md-etag-1"');
    assert.equal(mdRes.headers.get("content-length"), String(mdPayload.length));
    const receivedMd = Buffer.from(await mdRes.arrayBuffer());
    assert.equal(Buffer.compare(receivedMd, mdPayload), 0);
  } finally {
    restoreEnv("API_INTERNAL_URL", previousApi);
    restoreEnv("NEXT_PUBLIC_API_URL", previousPublic);
    await server.close();
  }
});

test("returns 502 JSON when upstream API gateway is unreachable", async () => {
  const previousApi = process.env.API_INTERNAL_URL;
  const previousPublic = process.env.NEXT_PUBLIC_API_URL;
  const deadServer = await startEchoServer((_req, res) => {
    res.end();
  });
  const deadOrigin = deadServer.origin;
  await deadServer.close();

  try {
    process.env.API_INTERNAL_URL = deadOrigin;
    const response = await invoke(
      GET,
      new Request("http://localhost:3002/api/health"),
    );
    assert.equal(response.status, 502);
    assert.match(
      response.headers.get("content-type") ?? "",
      /application\/json/,
    );
    assert.deepEqual(await response.json(), { detail: "上游 API 网关不可达" });
  } finally {
    restoreEnv("API_INTERNAL_URL", previousApi);
    restoreEnv("NEXT_PUBLIC_API_URL", previousPublic);
  }
});
