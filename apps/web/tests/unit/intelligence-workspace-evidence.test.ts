// @vitest-environment jsdom

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IntelligenceWorkspace } from "@/components/intelligence/intelligence-workspace";
import {
  listEvidences,
  listIntelligence,
  submitFeedback,
  updateIntelligenceStatus,
} from "@/lib/api/intelligence";
import { getToolkitOverview } from "@/lib/api/toolkit";
import type { Evidence, IntelligenceItem } from "@/types/intelligence";

const projectSelectionMocks = vi.hoisted(() => ({
  clearProjectFilterApplied: vi.fn(),
  markProjectFilterApplied: vi.fn(),
}));

vi.mock("@/components/layout/project-selection-provider", () => ({
  useProjectSelection: () => ({
    clearProjectFilterApplied: projectSelectionMocks.clearProjectFilterApplied,
    filterApplied: false,
    loading: false,
    markProjectFilterApplied: projectSelectionMocks.markProjectFilterApplied,
    preferenceError: null,
    projectListError: null,
    projects: [],
    selectProject: vi.fn(),
    selectedProject: null,
    selectedProjectId: null,
  }),
}));

vi.mock("@/lib/api/intelligence", () => ({
  listEvidences: vi.fn(),
  listIntelligence: vi.fn(),
  submitFeedback: vi.fn(),
  updateIntelligenceStatus: vi.fn(),
}));

vi.mock("@/lib/api/toolkit", () => ({
  getToolkitOverview: vi.fn(),
}));

const listEvidencesMock = vi.mocked(listEvidences);
const listIntelligenceMock = vi.mocked(listIntelligence);
const submitFeedbackMock = vi.mocked(submitFeedback);
const updateIntelligenceStatusMock = vi.mocked(updateIntelligenceStatus);
const getToolkitOverviewMock = vi.mocked(getToolkitOverview);

vi.stubGlobal("React", React);
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function intelligence(id: string, title: string): IntelligenceItem {
  return {
    id,
    workspaceId: "workspace-a",
    projectId: "project-a",
    title,
    summary: `${title} summary.`,
    intelligenceType: "trend",
    status: "new",
    impactScore: 80,
    confidenceScore: 75,
    noveltyScore: 70,
    urgencyScore: 65,
    finalScore: 74,
    generatedBy: "rules",
    domain: "social",
    evidenceCount: 1,
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-02T00:00:00Z",
  };
}

function evidence(id: string, intelligenceId: string, title: string): Evidence {
  return {
    id,
    intelligenceId,
    signalId: null,
    entityId: null,
    rawRecordId: null,
    evidenceType: "url",
    title,
    url: null,
    excerpt: `${title} excerpt`,
    highlightedText: null,
    referenceMetadata: null,
    screenshotUrl: null,
    signal: null,
    entity: null,
    rawRecord: null,
    taskRun: null,
    source: null,
    createdAt: "2026-11-02T00:00:00Z",
  };
}

function deferred<T>(): {
  promise: Promise<T>;
  reject: (reason?: unknown) => void;
  resolve: (value: T) => void;
} {
  let reject!: (reason?: unknown) => void;
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes(text),
  );
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`button_not_found:${text}`);
  }
  return button;
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

async function renderWorkspace(): Promise<{ container: HTMLDivElement; root: Root }> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(createElement(IntelligenceWorkspace));
    await flush();
  });
  return { container, root };
}

describe("IntelligenceWorkspace evidence ownership", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/intelligence");
    getToolkitOverviewMock.mockResolvedValue({ intelligenceItems: [] } as never);
  });

  afterEach(() => {
    vi.clearAllMocks();
    document.body.replaceChildren();
  });

  it("clears A evidence when B is selected, keeps B failure regional, and retries B without restoring A", async () => {
    const itemA = intelligence("intel-a", "Intelligence A");
    const itemB = intelligence("intel-b", "Intelligence B");
    const evidenceA = evidence("evidence-a", itemA.id, "Evidence A");
    const evidenceB = evidence("evidence-b", itemB.id, "Evidence B");
    let bAttempts = 0;

    listIntelligenceMock.mockResolvedValue([itemA, itemB]);
    listEvidencesMock.mockImplementation(async (intelligenceId) => {
      if (intelligenceId === itemA.id) {
        return [evidenceA];
      }
      bAttempts += 1;
      if (bAttempts === 1) {
        throw new Error("B evidence unavailable");
      }
      return [evidenceB];
    });

    const { container, root } = await renderWorkspace();
    expect(container.textContent).toContain("Evidence A");

    await act(async () => {
      buttonByText(container, "Intelligence B").click();
      await flush();
    });

    expect(container.textContent).not.toContain("Evidence A");
    expect(container.textContent).toContain("证据加载失败，请重试。");
    expect(container.textContent).not.toContain("B evidence unavailable");
    expect(container.textContent).not.toContain("暂无证据");
    expect(container.textContent).toContain("重试证据");

    await act(async () => {
      buttonByText(container, "重试证据").click();
      await flush();
    });

    expect(container.textContent).toContain("Evidence B");
    expect(container.textContent).not.toContain("Evidence A");

    await act(async () => root.unmount());
  });

  it("ignores a delayed A response after B becomes the selected intelligence", async () => {
    const itemA = intelligence("intel-a", "Intelligence A");
    const itemB = intelligence("intel-b", "Intelligence B");
    const evidenceA = evidence("evidence-a", itemA.id, "Evidence A");
    const evidenceB = evidence("evidence-b", itemB.id, "Evidence B");
    const delayedA = deferred<Evidence[]>();

    listIntelligenceMock.mockResolvedValue([itemA, itemB]);
    listEvidencesMock.mockImplementation((intelligenceId) =>
      intelligenceId === itemA.id ? delayedA.promise : Promise.resolve([evidenceB]),
    );

    const { container, root } = await renderWorkspace();

    await act(async () => {
      buttonByText(container, "Intelligence B").click();
      await flush();
    });
    expect(container.textContent).toContain("Evidence B");

    await act(async () => {
      delayedA.resolve([evidenceA]);
      await flush();
    });

    expect(container.textContent).toContain("Evidence B");
    expect(container.textContent).not.toContain("Evidence A");

    await act(async () => root.unmount());
  });

  it("does not write delayed A feedback or status results into later-selected B", async () => {
    const itemA = intelligence("intel-a", "Intelligence A");
    const itemB = intelligence("intel-b", "Intelligence B");
    const delayedFeedback = deferred<Awaited<ReturnType<typeof submitFeedback>>>();
    const delayedStatus = deferred<IntelligenceItem>();

    listIntelligenceMock.mockResolvedValue([itemA, itemB]);
    listEvidencesMock.mockResolvedValue([]);
    submitFeedbackMock.mockReturnValue(delayedFeedback.promise);
    updateIntelligenceStatusMock.mockReturnValue(delayedStatus.promise);

    const { container, root } = await renderWorkspace();
    await act(async () => {
      buttonByText(container, "有用").click();
      buttonByText(container, "reviewed").click();
      buttonByText(container, "Intelligence B").click();
    });

    await act(async () => {
      delayedFeedback.resolve({
        id: "feedback-a",
        intelligenceId: itemA.id,
        userId: "user-a",
        feedbackType: "useful",
        comment: null,
        createdAt: "2026-11-02T00:00:00Z",
      });
      delayedStatus.resolve({ ...itemA, status: "reviewed" });
      await flush();
    });

    expect(container.textContent).toContain("Intelligence B");
    expect(container.textContent).not.toContain("已提交：useful");
    expect(buttonByText(container, "reviewed").getAttribute("class")).not.toContain(
      "border-[#C25B6E] bg-[#FFF7F8]",
    );

    await act(async () => root.unmount());
  });
});
