import { createHmac } from "node:crypto";
import { expect, test, type Page, type Route } from "@playwright/test";

// 临时测试 token 必须与正在运行的本地前端使用同一测试密钥。
const JWT_SECRET = process.env.JWT_SECRET ?? process.env.E2E_JWT_SECRET ?? "quick-collect-local-test-only";
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const RUN_ID = "22222222-2222-4222-8222-222222222222";
const ENDPOINT_TYPE = "qc_fixture";
const ENDPOINT_LABEL = "QC fixture endpoint";

const endpoint = {
  endpoint_type: ENDPOINT_TYPE,
  label: ENDPOINT_LABEL,
  platform: "web",
  description: "Quick collect drawer fixture",
  status: "verified",
  live_status: "verified",
  policy_block_reason: null,
  required_params: [],
  optional_params: [],
  param_fields: {},
  cost_hint: null,
  provider: "fixture",
  content_type: "web_pages",
  method: "web_crawl",
};

const tool = {
  tool_id: ENDPOINT_TYPE,
  contract_version: "1",
  label: ENDPOINT_LABEL,
  description: endpoint.description,
  category: "collection",
  platform: endpoint.platform,
  provider: endpoint.provider,
  provider_group: "fixture",
  content_type: endpoint.content_type,
  risk_class: "read",
  output_kind: "records",
  run_mode: "sync",
  cancellable: false,
  parameters: [],
  required_parameters: [],
  optional_parameters: [],
  cost: { summary: null, source: "unknown" },
  availability: {
    availability: "verified",
    catalog_status: "verified",
    last_test_status: "success",
    last_test_at: null,
    last_records_count: 1,
    missing_configuration: [],
  },
  execution_kind: "fixture",
  executable_now: true,
  permanently_blocked: false,
  is_alias_view: false,
  canonical_tool_id: ENDPOINT_TYPE,
  executable: true,
};

const project = {
  id: PROJECT_ID,
  workspace_id: "33333333-3333-4333-8333-333333333333",
  name: "QC fixture project",
  description: null,
  domain: "mixed",
  status: "active",
  owner_id: "44444444-4444-4444-8444-444444444444",
  created_at: "2026-11-09T00:00:00Z",
  updated_at: "2026-11-09T00:00:00Z",
};

type QuickCollectFixture = {
  status: string;
  recordsCount?: number;
  errorMessage?: string | null;
  records?: Record<string, unknown>[];
};

type ProjectFixture = "success" | "empty" | "fail-once";

type DeferredResponse = {
  resolve: (fixture?: QuickCollectFixture) => void;
};

function base64Url(value: string): string {
  return Buffer.from(value).toString("base64url");
}

function accessToken(): string {
  const header = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64Url(JSON.stringify({
    sub: "quick-collect-e2e",
    type: "access",
    exp: Math.floor(Date.now() / 1000) + 3600,
  }));
  const signature = createHmac("sha256", JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

async function authenticate(page: Page): Promise<void> {
  await page.context().addCookies([{
    name: "access_token",
    value: accessToken(),
    url: process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3001",
    httpOnly: true,
    sameSite: "Lax",
  }]);
}

function fixtureHeaders(route: Route): Record<string, string> {
  const origin = route.request().headers().origin;
  return {
    ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  };
}

function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({
    status,
    headers: fixtureHeaders(route),
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

async function installApiFixtures(
  page: Page,
  options: {
    projects?: ProjectFixture;
    quickCollect?: QuickCollectFixture | "deferred";
  } = {},
): Promise<{ quickCollectRequests: () => number; deferred: DeferredResponse | null }> {
  let projectRequests = 0;
  let quickCollectRequests = 0;
  let deferred: DeferredResponse | null = null;

  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;

    if (request.method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers: fixtureHeaders(route) });
    }

    if (path === "/api/collectors/catalog") {
      return json(route, {
        collectors: [{ collector_type: "fixture", label: "Fixture", platform: "web", endpoints: [endpoint] }],
      });
    }

    if (path === "/api/platform-packages/providers/status") {
      return json(route, {
        catalog_digest: "fixture",
        endpoints: [{
          endpoint_type: ENDPOINT_TYPE,
          availability: "verified",
          missing_configuration: [],
          last_test_status: "success",
          last_test_at: null,
          last_records_count: 1,
          last_error_message: null,
          policy_block_reason: null,
        }],
      });
    }

    if (path === `/api/tools/${ENDPOINT_TYPE}`) return json(route, tool);

    if (path === "/api/projects") {
      projectRequests += 1;
      const projectFixture = options.projects ?? "success";
      if (projectFixture === "fail-once" && projectRequests === 1) {
        return json(route, { detail: "project fixture unavailable" }, 503);
      }
      return json(route, projectFixture === "empty" ? [] : [project]);
    }

    if (path === "/api/quick-collect" && request.method() === "POST") {
      quickCollectRequests += 1;
      if (options.quickCollect === "deferred") {
        return new Promise<void>(resolveRoute => {
          deferred = {
            resolve: (fixture = { status: "success", recordsCount: 1 }) => {
              void json(route, quickCollectResponse(fixture)).then(resolveRoute);
            },
          };
        });
      }
      return json(route, quickCollectResponse(options.quickCollect ?? { status: "success", recordsCount: 1 }));
    }

    throw new Error(`Unintercepted API route: ${request.method()} ${path}`);
  });

  return {
    quickCollectRequests: () => quickCollectRequests,
    get deferred() {
      return deferred;
    },
  };
}

function quickCollectResponse(fixture: QuickCollectFixture) {
  const recordsCount = fixture.recordsCount ?? 0;
  return {
    task_run_id: RUN_ID,
    task_id: "55555555-5555-4555-8555-555555555555",
    source_id: "66666666-6666-4666-8666-666666666666",
    status: fixture.status,
    records_count: recordsCount,
    error_message: fixture.errorMessage ?? null,
    records: fixture.records ?? [],
    output: {
      records_count: recordsCount,
      entities_count: recordsCount,
      records_returned: fixture.records?.length ?? 0,
      records_truncated: false,
      limit: 20,
    },
    usage: {},
    timing: {},
  };
}

async function openDrawer(page: Page): Promise<void> {
  await authenticate(page);
  await page.goto(`/tools?ep=${ENDPOINT_TYPE}&label=${encodeURIComponent(ENDPOINT_LABEL)}`);
  await expect(page.getByRole("dialog", { name: `快速采集：${ENDPOINT_LABEL}` })).toBeVisible();
}

async function startCollection(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "▶ 开始采集" })).toBeEnabled();
  await page.getByRole("button", { name: "▶ 开始采集" }).click();
}

test.describe("quick collect drawer P1 regressions", () => {
  test("project 503 shows a failure state and recovers through manual retry", async ({ page }) => {
    await installApiFixtures(page, { projects: "fail-once" });
    await openDrawer(page);

    await expect(page.getByText("项目加载失败", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "重试加载项目" })).toBeVisible();
    await expect(page.getByText("加载中...")) .toHaveCount(0);
    await expect(page.getByRole("button", { name: "▶ 开始采集" })).toBeDisabled();

    await page.getByRole("button", { name: "重试加载项目" }).click();

    await expect(page.getByLabel("所属项目")).toHaveValue(PROJECT_ID);
    await expect(page.getByRole("button", { name: "▶ 开始采集" })).toBeEnabled();
  });

  test("empty projects offers the real project creation route", async ({ page }) => {
    await installApiFixtures(page, { projects: "empty" });
    await openDrawer(page);

    await expect(page.getByText("还没有可用项目")) .toBeVisible();
    const createLink = page.getByRole("link", { name: "去创建项目" });
    await expect(createLink).toHaveAttribute("href", "/projects");
    await expect(page.getByText("加载中...")) .toHaveCount(0);
    await expect(page.getByRole("button", { name: "▶ 开始采集" })).toBeDisabled();
  });

  test("pending collection blocks Escape, backdrop, and close button until completion", async ({ page }) => {
    const fixtures = await installApiFixtures(page, { quickCollect: "deferred" });
    await openDrawer(page);
    await startCollection(page);

    await expect(page.getByText("采集运行中，完成前不可关闭。")) .toBeVisible();
    const closeButton = page.getByRole("button", { name: "关闭" });
    const cancelButton = page.getByRole("button", { name: "取消" });
    await expect(closeButton).toBeDisabled();
    await expect(cancelButton).toBeDisabled();

    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: `快速采集：${ENDPOINT_LABEL}` })).toBeVisible();

    await page.getByTestId("quick-collect-backdrop").click({ position: { x: 8, y: 8 } });
    await expect(page.getByRole("dialog", { name: `快速采集：${ENDPOINT_LABEL}` })).toBeVisible();
    expect(fixtures.quickCollectRequests()).toBe(1);

    expect(fixtures.deferred).not.toBeNull();
    fixtures.deferred!.resolve();
    await expect(page.getByText("采集完成")) .toBeVisible();
    await expect(closeButton).toBeEnabled();

    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: `快速采集：${ENDPOINT_LABEL}` })).toHaveCount(0);
  });

  test("partial_success presents records and the known error as a partial result", async ({ page }) => {
    await installApiFixtures(page, {
      quickCollect: {
        status: "partial_success",
        recordsCount: 2,
        errorMessage: "1 item timed out",
        records: [{ title: "one" }, { title: "two" }],
      },
    });
    await openDrawer(page);
    await startCollection(page);

    await expect(page.getByText("部分成功", { exact: true })).toBeVisible();
    await expect(page.getByText(/写入\s*2\s*条原始记录/)).toBeVisible();
    await expect(page.getByText("1 item timed out")) .toBeVisible();
    await expect(page.getByText("采集失败", { exact: true })).toHaveCount(0);
  });

  test("empty presents a completed zero-record result", async ({ page }) => {
    await installApiFixtures(page, {
      quickCollect: {
        status: "empty",
        recordsCount: 0,
      },
    });
    await openDrawer(page);
    await startCollection(page);

    await expect(page.getByText("完成但无数据", { exact: true })).toBeVisible();
    await expect(page.getByText("本次采集已完成，但没有返回记录。", { exact: true })).toBeVisible();
    await expect(page.getByText("采集失败", { exact: true })).toHaveCount(0);
    await expect(page.getByText("未知错误", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "查看本次运行" })).toBeVisible();
  });

  test("skipped presents an independent terminal explanation", async ({ page }) => {
    await installApiFixtures(page, {
      quickCollect: {
        status: "skipped",
        recordsCount: 0,
        errorMessage: "上游条件不满足，未执行采集",
      },
    });
    await openDrawer(page);
    await startCollection(page);

    await expect(page.getByText("已跳过", { exact: true })).toBeVisible();
    await expect(page.getByText("上游条件不满足，未执行采集")) .toBeVisible();
    await expect(page.getByText("采集失败", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "查看本次运行" })).toBeVisible();
  });

  test("failed keeps its error and exposes the run details", async ({ page }) => {
    await installApiFixtures(page, {
      quickCollect: {
        status: "failed",
        recordsCount: 0,
        errorMessage: "provider rejected the request",
      },
    });
    await openDrawer(page);
    await startCollection(page);

    await expect(page.getByText("采集失败", { exact: true })).toBeVisible();
    await expect(page.getByText("provider rejected the request", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "查看本次运行" })).toBeVisible();
  });
});
