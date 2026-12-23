import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { ApiError, apiFetch } from "../lib/api-client.ts";

function restoreEnv(key: string, previous: string | undefined): void {
  if (previous === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = previous;
  }
}

test("extractDetailMessage renders FastAPI 422 array detail as readable text", async () => {
  const previousApi = process.env.NEXT_PUBLIC_API_URL;
  const server = http.createServer((req, res) => {
    res.writeHead(422, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        detail: [
          {
            loc: ["path", "item_id"],
            msg: "value is not a valid uuid",
            type: "uuid_parsing",
          },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  try {
    // resolveApiUrl 在模块加载时读取 NEXT_PUBLIC_API_URL，这里指向回声服务器。
    process.env.NEXT_PUBLIC_API_URL = `http://127.0.0.1:${address.port}`;
    const { apiFetch: dynamicApiFetch, ApiError: DynamicApiError } =
      (await import(`../lib/api-client.ts?v=${Date.now()}`)) as {
        apiFetch: typeof apiFetch;
        ApiError: typeof ApiError;
      };
    const err = await dynamicApiFetch("/api/topic-radar/items/abc").then(
      () => null,
      (error: unknown) => error,
    );
    assert.ok(err instanceof DynamicApiError);
    assert.equal(err.status, 422);
    assert.equal(err.message, "path.item_id: value is not a valid uuid");
  } finally {
    restoreEnv("NEXT_PUBLIC_API_URL", previousApi);
    server.close();
  }
});
