// @vitest-environment jsdom

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TasksWorkspace } from "@/components/tasks/tasks-workspace";
import {
  getSchedulerOverview,
  listTasks,
} from "@/lib/api/tasks";
import type { CollectionTask } from "@/types/source-task";

vi.mock("@/lib/api/tasks", () => ({
  getSchedulerOverview: vi.fn(),
  listTaskRuns: vi.fn(),
  listTasks: vi.fn(),
  pauseTask: vi.fn(),
  resumeTask: vi.fn(),
  runTask: vi.fn(),
}));

vi.mock("@/lib/use-training-overview", () => ({
  useTrainingOverview: () => ({
    error: null,
    loading: false,
    overview: null,
  }),
}));

const getSchedulerOverviewMock = vi.mocked(getSchedulerOverview);
const listTasksMock = vi.mocked(listTasks);
vi.stubGlobal("React", React);

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const failedTask: CollectionTask = {
  collectorType: "generic_web",
  failureCount: 12,
  freshnessStatus: "failed",
  freshnessTargetHours: 24,
  id: "task-failed",
  lastRunAt: "2026-11-08T10:00:00.000Z",
  latestRunCreatedAt: "2026-11-08T10:00:00.000Z",
  latestRunEntitiesCount: 0,
  latestRunErrorMessage: "上游接口返回 503",
  latestRunFinishedAt: "2026-11-08T10:01:00.000Z",
  latestRunRecordsCount: 0,
  latestRunStartedAt: "2026-11-08T10:00:00.000Z",
  latestRunStatus: "failed",
  maxRetryAttempts: 3,
  name: "失败采集任务",
  nextRunAt: null,
  projectDomain: "competitor",
  projectId: "project-a",
  projectName: "竞品项目",
  retryAfterAt: "2026-11-08T10:15:00.000Z",
  retryAttemptsUsed: 1,
  retryBudgetExhausted: false,
  retryDelayMinutes: 15,
  scheduleCron: null,
  schedulePolicy: "auto_freshness",
  sourceId: "source-a",
  sourceName: "竞品官网",
  sourceUrl: "https://example.com",
  staleHours: 2,
  status: "enabled",
  successCount: 8,
};

function buttonByName(container: ParentNode, name: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`button_not_found:${name}`);
  }
  return button;
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderWorkspace(): Promise<{
  container: HTMLDivElement;
  root: Root;
}> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(createElement(TasksWorkspace));
    await Promise.resolve();
  });
  await settle();
  return { container, root };
}

beforeEach(() => {
  listTasksMock.mockResolvedValue([failedTask]);
  getSchedulerOverviewMock.mockResolvedValue({ enabled: true, latestTick: null });
});

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("TasksWorkspace truthful controls", () => {
  it("removes the fake bulk action and exposes the task row as single selection", async () => {
    const { container, root } = await renderWorkspace();

    expect(
      [...container.querySelectorAll("button")].some(
        (button) => button.textContent?.trim() === "批量操作",
      ),
    ).toBe(false);
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    expect(container.textContent).toContain("选择任务查看详情；当前仅支持单选。");

    const row = [...container.querySelectorAll("tbody tr")].find((candidate) =>
      candidate.textContent?.includes("失败采集任务"),
    );
    expect(row?.getAttribute("aria-selected")).toBe("true");
    expect(row?.children).toHaveLength(9);

    act(() => root.unmount());
  });

  it("hides only the incident reminder while keeping the failed health visible", async () => {
    const { container, root } = await renderWorkspace();

    expect(container.textContent).toContain("上游接口返回 503");
    expect(container.textContent).toContain("失败");
    const hideButton = buttonByName(container, "隐藏提醒");

    act(() => hideButton.click());
    await settle();

    expect(container.textContent).not.toContain("上游接口返回 503");
    expect(container.textContent).toContain("提醒已隐藏；任务仍为失败状态，本次运行未被跳过。");
    expect(container.textContent).not.toContain("当前任务未发现阻塞性异常");
    expect(container.textContent).toContain("最近失败");
    expect(container.textContent).toContain("失败");

    act(() => root.unmount());
  });
});
