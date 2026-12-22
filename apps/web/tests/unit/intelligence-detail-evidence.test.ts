// @vitest-environment jsdom

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IntelligenceDetailWorkspace } from "@/components/intelligence/intelligence-detail-workspace";
import { getIntelligence, listEvidences } from "@/lib/api/intelligence";
import { getSignalSnapshotCompare } from "@/lib/api/signals";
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
  getIntelligence: vi.fn(),
  listEvidences: vi.fn(),
  submitFeedback: vi.fn(),
  updateIntelligenceStatus: vi.fn(),
}));

vi.mock("@/lib/api/signals", () => ({
  getSignalSnapshotCompare: vi.fn(),
}));

const getIntelligenceMock = vi.mocked(getIntelligence);
const listEvidencesMock = vi.mocked(listEvidences);
const getSignalSnapshotCompareMock = vi.mocked(getSignalSnapshotCompare);

vi.stubGlobal("React", React);
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function intelligence(id: string, title: string): IntelligenceItem {
  return {
    id,
    workspaceId: "workspace-a",
    projectId: "project-a",
    title,
    summary: "First independent claim. Second independent claim.",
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

async function renderDetail(intelligenceId: string): Promise<{ container: HTMLDivElement; root: Root }> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(createElement(IntelligenceDetailWorkspace, { intelligenceId }));
    await flush();
  });
  return { container, root };
}

describe("IntelligenceDetailWorkspace evidence integrity", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/intelligence/intel-a");
    getSignalSnapshotCompareMock.mockRejectedValue(new Error("not used"));
  });

  afterEach(() => {
    vi.clearAllMocks();
    document.body.replaceChildren();
  });

  it("keeps the item visible when evidence loading fails and retries only with truthful regional UI", async () => {
    const item = intelligence("intel-a", "Intelligence A");
    const itemEvidence = evidence("evidence-a", item.id, "Evidence A");
    let evidenceAttempts = 0;

    getIntelligenceMock.mockResolvedValue(item);
    listEvidencesMock.mockImplementation(async () => {
      evidenceAttempts += 1;
      if (evidenceAttempts === 1) {
        throw new Error("Evidence timeline unavailable");
      }
      return [itemEvidence];
    });

    const { container, root } = await renderDetail(item.id);

    expect(container.textContent).toContain("Intelligence A");
    expect(container.textContent).toContain("证据加载失败，请重试。");
    expect(container.textContent).not.toContain("Evidence timeline unavailable");
    expect(container.textContent).toContain("重试证据");

    await act(async () => {
      buttonByText(container, "重试证据").click();
      await flush();
    });

    expect(container.textContent).toContain("Evidence A");
    expect(container.textContent).not.toContain("证据加载失败，请重试。");

    await act(async () => root.unmount());
  });

  it("does not invent claim-to-evidence links when the API has no binding contract", async () => {
    const item = intelligence("intel-a", "Intelligence A");
    getIntelligenceMock.mockResolvedValue(item);
    listEvidencesMock.mockResolvedValue([
      evidence("evidence-a", item.id, "Evidence A"),
      evidence("evidence-b", item.id, "Evidence B"),
    ]);

    const { container, root } = await renderDetail(item.id);
    const claims = [...container.querySelectorAll('[data-testid^="ai-summary-claim-"]')];

    expect(claims).toHaveLength(2);
    expect(claims.every((claim) => claim.textContent?.includes("未绑定证据"))).toBe(true);
    expect(claims.every((claim) => claim.closest("button") === null)).toBe(true);
    expect(container.textContent).toContain("Evidence A");
    expect(container.textContent).toContain("Evidence B");

    await act(async () => root.unmount());
  });

  it("ignores delayed A responses after the detail prop switches to B", async () => {
    const itemA = intelligence("intel-a", "Intelligence A");
    const itemB = intelligence("intel-b", "Intelligence B");
    const evidenceA = evidence("evidence-a", itemA.id, "Evidence A");
    const evidenceB = evidence("evidence-b", itemB.id, "Evidence B");
    const delayedItemA = deferred<IntelligenceItem>();
    const delayedEvidenceA = deferred<Evidence[]>();

    getIntelligenceMock.mockImplementation((intelligenceId) =>
      intelligenceId === itemA.id ? delayedItemA.promise : Promise.resolve(itemB),
    );
    listEvidencesMock.mockImplementation((intelligenceId) =>
      intelligenceId === itemA.id ? delayedEvidenceA.promise : Promise.resolve([evidenceB]),
    );

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(IntelligenceDetailWorkspace, { intelligenceId: itemA.id }));
      await flush();
      root.render(createElement(IntelligenceDetailWorkspace, { intelligenceId: itemB.id }));
      await flush();
    });

    expect(container.textContent).toContain("Intelligence B");
    expect(container.textContent).toContain("Evidence B");

    await act(async () => {
      delayedItemA.resolve(itemA);
      delayedEvidenceA.resolve([evidenceA]);
      await flush();
    });

    expect(container.textContent).toContain("Intelligence B");
    expect(container.textContent).toContain("Evidence B");
    expect(container.textContent).not.toContain("Intelligence A");
    expect(container.textContent).not.toContain("Evidence A");

    await act(async () => root.unmount());
  });
});
