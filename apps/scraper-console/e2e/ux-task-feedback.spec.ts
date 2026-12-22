import { createHmac } from "node:crypto";
import { expect, test, type Page, type Route } from "@playwright/test";

/**
 * 任务页失败反馈 E2E。
 *
 * 全部 /api 请求都由 Playwright 路由夹具接管：
 * - 503 -> 手动重试或慢轮询后恢复 GET 200。
 * - 已有数据 -> 后台刷新 503，列表保留并提示数据非最新。
 * - 挂起 GET -> 超时或离开页面时取消底层请求。
 * - POST -> 验证任务操作失败、成功与重复点击保护。
 * - 空列表 -> 入口指向真实路由 /tools 与 /workbench。
 *
 * 不访问真实 API，也不调用任何 provider。测试需要与前端 middleware
 * 使用同一个 JWT_SECRET 来签发临时 access_token。
 *
 * 前端已启动时：
 * JWT_SECRET=<与前端一致> PLAYWRIGHT_BASE_URL=http://127.0.0.1:3101 \
 * PLAYWRIGHT_SKIP_WEBSERVER=1 npx playwright test e2e/ux-task-feedback.spec.ts
 */

const JWT_SECRET = process.env.JWT_SECRET ?? process.env.E2E_JWT_SECRET;

type TaskFixture = {
  id: string;
  name: string;
  collector_type: string;
  status: string;
  source_name: string | null;
  schedule_cron: string | null;
  schedule_policy: string;
  freshness_status: string;
  freshness_target_hours: number;
  stale_hours: number | null;
  next_run_at: string | null;
  success_count: number;
  failure_count: number;
  last_run_at: string | null;
  latest_run_status: string | null;
  latest_run_records_count: number | null;
  latest_run_started_at: string | null;
  latest_run_finished_at: string | null;
  created_at: string;
};

type TasksFixture = {
  mode: "ok" | "unavailable";
  tasks: TaskFixture[];
  /** 只统计 GET /api/tasks，不统计 CORS 预检。 */
  getCount: number;
};

type TaskActionsFixture = {
  runMode: "ok" | "unavailable" | "pending";
  scheduleMode: "ok" | "unavailable" | "pending";
  runPostCount: number;
  schedulePostCount: number;
  releaseRun?: () => void;
  releaseSchedule?: () => void;
};

const TASKS: TaskFixture[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "竞品价格日采",
    collector_type: "browser",
    status: "enabled",
    source_name: "示例来源",
    schedule_cron: "0 6 * * *",
    schedule_policy: "cron",
    freshness_status: "fresh",
    freshness_target_hours: 24,
    stale_hours: null,
    next_run_at: "2026-11-10T06:00:00Z",
    success_count: 12,
    failure_count: 1,
    last_run_at: "2026-11-09T06:00:00Z",
    latest_run_status: "completed",
    latest_run_records_count: 420,
    latest_run_started_at: "2026-11-09T06:00:00Z",
    latest_run_finished_at: "2026-11-09T06:03:00Z",
    created_at: "2026-10-01T00:00:00Z",
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "社媒声量周采",
    collector_type: "browser",
    status: "paused",
    source_name: null,
    schedule_cron: null,
    schedule_policy: "manual",
    freshness_status: "stale",
    freshness_target_hours: 168,
    stale_hours: 20,
    next_run_at: null,
    success_count: 3,
    failure_count: 0,
    last_run_at: "2026-11-02T08:00:00Z",
    latest_run_status: "completed",
    latest_run_records_count: 88,
    latest_run_started_at: "2026-11-02T08:00:00Z",
    latest_run_finished_at: "2026-11-02T08:01:00Z",
    created_at: "2026-09-20T00:00:00Z",
  },
];

const UPDATED_TASK: TaskFixture = {
  ...TASKS[0],
  id: "33333333-3333-4333-8333-333333333333",
  name: "竞品价格日采（已更新）",
  success_count: 13,
  latest_run_records_count: 433,
};

/** 生成 middleware 可验签的临时 access_token。 */
function mintAccessToken(secret: string): string {
  const encode = (value: object): string =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "HS256", typ: "JWT" });
  const payload = encode({
    sub: "ux-task-feedback-e2e",
    exp: Math.floor(Date.now() / 1000) + 3600,
    type: "access",
  });
  const signature = createHmac("sha256", secret)
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

/** CORS 响应头。跨端口夹具必须显式允许凭证请求。 */
function corsHeaders(route: Route): Record<string, string> {
  const origin = route.request().headers()["origin"];
  return {
    ...(origin ? { "access-control-allow-origin": origin } : {}),
    "access-control-allow-credentials": "true",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, idempotency-key",
    "content-type": "application/json",
  };
}

/**
 * 兜底路由：任何未预期的 /api 请求都停在本地 404，不会穿透到真实服务。
 * 必须先注册，后注册的任务路由才会优先生效。
 */
async function installApiCatchAll(page: Page): Promise<void> {
  await page.route("**/api/**", async route => {
    await route.fulfill({
      status: 404,
      headers: corsHeaders(route),
      body: JSON.stringify({ detail: "ux fixture: unexpected api request" }),
    });
  });
}

/**
 * 安装 API 夹具。
 *
 * 先注册兜底路由，后注册任务路由。Playwright 里后注册的路由优先，
 * 因此任何未预期的 /api 请求都会停在本地 404，不会穿透到真实服务。
 */
async function installTasksFixture(
  page: Page,
  fixture: TasksFixture,
  options: { installCatchAll?: boolean } = {}
): Promise<void> {
  if (options.installCatchAll !== false) await installApiCatchAll(page);

  await page.route("**/api/tasks*", async route => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      await route.fulfill({
        status: 204,
        headers: corsHeaders(route),
        body: "",
      });
      return;
    }
    if (request.method() !== "GET") {
      await route.fulfill({
        status: 405,
        headers: corsHeaders(route),
        body: JSON.stringify({ detail: "method not allowed" }),
      });
      return;
    }

    fixture.getCount += 1;
    if (fixture.mode === "unavailable") {
      await route.fulfill({
        status: 503,
        headers: corsHeaders(route),
        // 故意带上游地址与内部措辞，用来确认页面不会原样透出。
        body: JSON.stringify({
          detail:
            "upstream unavailable: connection refused at 10.0.0.1:9000 (stack: fetch failed)",
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      headers: corsHeaders(route),
      body: JSON.stringify(fixture.tasks),
    });
  });
}

/** 安装任务操作夹具。所有 POST 都由本地路由响应。 */
async function installTaskActionsFixture(
  page: Page,
  fixture: TaskActionsFixture
): Promise<void> {
  const pendingRun = new Promise<void>(resolve => {
    fixture.releaseRun = resolve;
  });
  const pendingSchedule = new Promise<void>(resolve => {
    fixture.releaseSchedule = resolve;
  });

  await page.route("**/api/tasks/*/run", async route => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: corsHeaders(route), body: "" });
      return;
    }
    fixture.runPostCount += 1;
    if (fixture.runMode === "pending") await pendingRun;
    if (fixture.runMode === "unavailable") {
      await route.fulfill({
        status: 503,
        headers: corsHeaders(route),
        body: JSON.stringify({
          detail: "provider token sessions rejected at 10.0.0.8:9443",
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: corsHeaders(route),
      body: JSON.stringify({
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        task_id: TASKS[0].id,
        status: "pending",
        records_count: 0,
        error_message: null,
        started_at: null,
        finished_at: null,
        created_at: "2026-11-09T12:00:00Z",
        logs: [],
      }),
    });
  });

  await page.route("**/api/tasks/*/{pause,resume}", async route => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: corsHeaders(route), body: "" });
      return;
    }
    fixture.schedulePostCount += 1;
    if (fixture.scheduleMode === "pending") await pendingSchedule;
    if (fixture.scheduleMode === "unavailable") {
      await route.fulfill({
        status: 500,
        headers: corsHeaders(route),
        body: JSON.stringify({ detail: "database host internal-db:5432 failed" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: corsHeaders(route),
      body: JSON.stringify({ ...TASKS[0], status: "paused" }),
    });
  });
}

/** 记录所有非本机请求，证明测试没有调用任何外部 provider。 */
function watchExternalRequests(page: Page): string[] {
  const external: string[] = [];
  page.on("request", request => {
    let url: URL;
    try {
      url = new URL(request.url());
    } catch {
      external.push(request.url());
      return;
    }
    if (
      url.hostname !== "127.0.0.1" &&
      url.hostname !== "localhost" &&
      url.hostname !== "[::1]"
    ) {
      external.push(request.url());
    }
  });
  return external;
}

test.describe("任务页失败反馈", () => {
  test.skip(
    !JWT_SECRET,
    "需要 JWT_SECRET 或 E2E_JWT_SECRET，且与前端 middleware 的密钥一致"
  );

  test.beforeEach(async ({ context, baseURL }) => {
    if (!JWT_SECRET) return;
    await context.addCookies([
      {
        name: "access_token",
        value: mintAccessToken(JWT_SECRET),
        url: baseURL ?? "http://127.0.0.1:3101",
      },
    ]);
  });

  test("首次 503 立即给出可操作错误，重试后恢复", async ({ page }) => {
    const fixture: TasksFixture = {
      mode: "unavailable",
      tasks: TASKS,
      getCount: 0,
    };
    const external = watchExternalRequests(page);
    await installTasksFixture(page, fixture);

    await page.goto("/tasks", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: "采集任务" })
    ).toBeVisible();

    // 默认重试 3 次会把错误推迟到约 7 秒后。这里要求 5 秒内出现，
    // 且加载态必须结束。Next 16 自带一个空的路由播报器 role=alert，
    // 因此按文案锁定任务页自己的错误面板。
    const alert = page
      .getByRole("alert")
      .filter({ hasText: "任务列表加载失败" });
    await expect(alert).toBeVisible({ timeout: 5_000 });
    await expect(alert).toContainText("任务服务暂时不可用");
    await expect(page.getByText("加载中...")).toHaveCount(0);
    await expect(page.getByText("正在加载任务列表...")).toHaveCount(0);

    // 首次无数据错误不能把 0 当成真实统计。
    await expect(page.getByText(/共\s*0\s*个任务/)).toHaveCount(0);
    await expect(page.getByText(/任务数量暂不可用/)).toBeVisible();

    // 上游内部措辞与地址不得出现在页面上。
    await expect(page.getByText(/10\.0\.0\.1:9000/)).toHaveCount(0);
    await expect(page.getByText(/stack:\s*fetch failed/i)).toHaveCount(0);

    // 失败后不应继续叠加默认重试。
    const countAtError = fixture.getCount;
    await page.waitForTimeout(2_000);
    expect(fixture.getCount).toBe(countAtError);

    // 错误态给出真实入口。平台目录是采集入口，工作台不承诺新建。
    await expect(
      alert.getByRole("link", { name: "去平台目录采集", exact: true })
    ).toHaveAttribute("href", "/tools");
    await expect(
      alert.getByRole("link", { name: "查看工作台", exact: true })
    ).toHaveAttribute("href", "/workbench");

    fixture.mode = "ok";
    await alert.getByRole("button", { name: "重试", exact: true }).click();
    await expect(page.getByText(TASKS[0].name)).toBeVisible();
    await expect(
      page.getByRole("alert").filter({ hasText: "任务列表加载失败" })
    ).toHaveCount(0);
    await expect(page.getByText(/共\s*2\s*个任务/)).toBeVisible();

    expect(external, "不得请求任何外部 provider").toEqual([]);
  });

  test("已有数据刷新失败后自动恢复，无需手动重试", async ({
    page,
  }) => {
    const fixture: TasksFixture = { mode: "ok", tasks: TASKS, getCount: 0 };
    await installTasksFixture(page, fixture);

    await page.clock.install({ time: new Date("2026-11-09T12:00:00Z") });
    await page.goto("/tasks", { waitUntil: "domcontentloaded" });
    await expect(page.getByText(TASKS[0].name)).toBeVisible();
    await expect(page.getByText(/更新于\s*\d{2}:\d{2}:\d{2}/)).toBeVisible();
    await expect(page.locator('[aria-live="polite"]')).toHaveCount(0);

    fixture.mode = "unavailable";
    await page.clock.runFor(10_000);
    const staleNotice = page
      .getByRole("status")
      .filter({ hasText: "数据可能不是最新" });
    await expect(staleNotice).toBeVisible();
    await expect(page.getByText(TASKS[0].name)).toBeVisible();

    fixture.tasks = [UPDATED_TASK];
    fixture.mode = "ok";
    await page.clock.runFor(30_000);

    await expect(staleNotice).toHaveCount(0);
    await expect(page.getByText(UPDATED_TASK.name)).toBeVisible();
    await expect(page.getByText(/共\s*1\s*个任务/)).toBeVisible();
  });

  test("请求挂起时超时并取消底层 GET", async ({ page }) => {
    let requestFailed = false;
    let release: (() => void) | undefined;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });

    page.on("requestfailed", request => {
      if (request.method() === "GET" && /\/api\/tasks(?:\?|$)/.test(request.url())) {
        requestFailed = true;
      }
    });

    await installApiCatchAll(page);
    await page.route("**/api/tasks*", async route => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route.fulfill({
          status: 204,
          headers: corsHeaders(route),
          body: "",
        });
        return;
      }
      // 挂起 GET。页面超时后必须 abort，而不是只放弃 Promise.race。
      await gate;
      try {
        await route.fulfill({
          status: 200,
          headers: corsHeaders(route),
          body: JSON.stringify(TASKS),
        });
      } catch {
        // 被页面 AbortController 取消后 fulfill 会失败，符合预期。
      }
    });

    await page.goto("/tasks", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("正在加载任务列表...")).toBeVisible();
    await expect(page.getByText(/共\s*0\s*个任务/)).toHaveCount(0);

    const alert = page
      .getByRole("alert")
      .filter({ hasText: "任务列表加载失败" });
    await expect(alert).toBeVisible({ timeout: 12_000 });
    await expect(alert).toContainText("请求超时");
    await expect(page.getByText("正在加载任务列表...")).toHaveCount(0);
    await expect(page.getByText(/共\s*0\s*个任务/)).toHaveCount(0);
    await expect.poll(() => requestFailed).toBe(true);

    release?.();
  });

  test("离开任务页会取消挂起的列表请求，且不显示超时错误", async ({ page }) => {
    let requestFailed = false;
    let requestStarted = false;
    let release: (() => void) | undefined;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });

    page.on("requestfailed", request => {
      if (request.method() === "GET" && /\/api\/tasks(?:\?|$)/.test(request.url())) {
        requestFailed = true;
      }
    });

    await installApiCatchAll(page);
    await page.route("**/api/tasks*", async route => {
      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: corsHeaders(route), body: "" });
        return;
      }
      requestStarted = true;
      await gate;
      try {
        await route.fulfill({
          status: 200,
          headers: corsHeaders(route),
          body: JSON.stringify(TASKS),
        });
      } catch {
        // 路由卸载取消请求后 fulfill 会失败，符合预期。
      }
    });

    await page.goto("/tasks", { waitUntil: "domcontentloaded" });
    await expect.poll(() => requestStarted).toBe(true);
    await page.goto("/tools", { waitUntil: "domcontentloaded" });

    await expect(page).toHaveURL(/\/tools$/);
    await expect.poll(() => requestFailed).toBe(true);
    await expect(page.getByText("请求超时")).toHaveCount(0);
    release?.();
  });

  test("运行失败显示安全行内错误，成功只确认已提交", async ({ page }) => {
    const tasksFixture: TasksFixture = { mode: "ok", tasks: TASKS, getCount: 0 };
    const actionsFixture: TaskActionsFixture = {
      runMode: "unavailable",
      scheduleMode: "ok",
      runPostCount: 0,
      schedulePostCount: 0,
    };
    const external = watchExternalRequests(page);
    await installApiCatchAll(page);
    await installTasksFixture(page, tasksFixture, { installCatchAll: false });
    await installTaskActionsFixture(page, actionsFixture);

    await page.goto("/tasks", { waitUntil: "domcontentloaded" });
    const row = page.getByRole("row").filter({ hasText: TASKS[0].name });
    const runButton = row.getByRole("button", { name: "立即运行" });

    await runButton.click();
    const actionAlert = row
      .getByRole("alert")
      .filter({ hasText: "运行请求失败" });
    await expect(actionAlert).toBeVisible();
    await expect(actionAlert).toContainText("任务服务暂时不可用");
    await expect(actionAlert).not.toContainText("sessions");
    await expect(actionAlert).not.toContainText("10.0.0.8:9443");

    actionsFixture.runMode = "ok";
    await runButton.click();
    await expect(actionAlert).toHaveCount(0);
    await expect(row.getByRole("status")).toContainText("运行请求已提交");
    await expect(row.getByText(/采集.*完成/)).toHaveCount(0);
    expect(actionsFixture.runPostCount).toBe(2);
    expect(external, "不得请求任何外部 provider").toEqual([]);
  });

  test("暂停失败显示安全行内错误，成功确认调度已更新", async ({ page }) => {
    const tasksFixture: TasksFixture = { mode: "ok", tasks: TASKS, getCount: 0 };
    const actionsFixture: TaskActionsFixture = {
      runMode: "ok",
      scheduleMode: "unavailable",
      runPostCount: 0,
      schedulePostCount: 0,
    };
    await installApiCatchAll(page);
    await installTasksFixture(page, tasksFixture, { installCatchAll: false });
    await installTaskActionsFixture(page, actionsFixture);

    await page.goto("/tasks", { waitUntil: "domcontentloaded" });
    const row = page.getByRole("row").filter({ hasText: TASKS[0].name });
    const pauseButton = row.getByRole("button", { name: "暂停调度" });

    await pauseButton.click();
    const actionAlert = row
      .getByRole("alert")
      .filter({ hasText: "暂停调度失败" });
    await expect(actionAlert).toBeVisible();
    await expect(actionAlert).toContainText("任务服务暂时不可用");
    await expect(actionAlert).not.toContainText("internal-db:5432");

    actionsFixture.scheduleMode = "ok";
    await pauseButton.click();
    await expect(actionAlert).toHaveCount(0);
    await expect(row.getByRole("status")).toContainText("暂停调度请求已完成");
    expect(actionsFixture.schedulePostCount).toBe(2);
  });

  test("任务操作挂起时禁用按钮，阻止重复 POST", async ({ page }) => {
    const tasksFixture: TasksFixture = { mode: "ok", tasks: TASKS, getCount: 0 };
    const actionsFixture: TaskActionsFixture = {
      runMode: "pending",
      scheduleMode: "ok",
      runPostCount: 0,
      schedulePostCount: 0,
    };
    await installApiCatchAll(page);
    await installTasksFixture(page, tasksFixture, { installCatchAll: false });
    await installTaskActionsFixture(page, actionsFixture);

    await page.goto("/tasks", { waitUntil: "domcontentloaded" });
    const row = page.getByRole("row").filter({ hasText: TASKS[0].name });
    const runButton = row.getByRole("button", { name: "立即运行" });

    await runButton.click();
    await expect(runButton).toBeDisabled();
    await runButton.click({ force: true });
    await page.waitForTimeout(100);
    expect(actionsFixture.runPostCount).toBe(1);

    actionsFixture.runMode = "ok";
    actionsFixture.releaseRun?.();
    await expect(row.getByRole("status")).toContainText("运行请求已提交");
  });

  test("空列表以平台目录为主入口，工作台只用于查看", async ({ page }) => {
    const fixture: TasksFixture = { mode: "ok", tasks: [], getCount: 0 };
    await installTasksFixture(page, fixture);

    await page.goto("/tasks", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("暂无采集任务")).toBeVisible();

    const toolsLink = page.getByRole("link", {
      name: "去平台目录采集",
      exact: true,
    });
    await expect(toolsLink).toHaveAttribute("href", "/tools");
    await expect(
      page.getByRole("link", { name: "查看工作台", exact: true })
    ).toHaveAttribute("href", "/workbench");

    await toolsLink.click();
    await expect(page).toHaveURL(/\/tools$/);
  });
});