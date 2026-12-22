// @vitest-environment jsdom

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EntitiesWorkspace } from "@/components/entities/entities-workspace";
import { listEntities, listEntitySnapshots } from "@/lib/api/entities";
import { listEntitySignals } from "@/lib/api/signals";
import type { Entity, EntitySnapshot } from "@/types/entity";
import type { Signal } from "@/types/signal";

vi.mock("@/lib/api/entities", () => ({
  listEntities: vi.fn(),
  listEntitySnapshots: vi.fn(),
}));

vi.mock("@/lib/api/signals", () => ({
  listEntitySignals: vi.fn(),
}));

vi.mock("@/lib/use-training-overview", () => ({
  useTrainingOverview: () => ({ overview: null, loading: false, error: null }),
}));

const listEntitiesMock = vi.mocked(listEntities);
const listEntitySnapshotsMock = vi.mocked(listEntitySnapshots);
const listEntitySignalsMock = vi.mocked(listEntitySignals);

vi.stubGlobal("React", React);
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function entity(id: string, name: string): Entity {
  return {
    id,
    workspaceId: "workspace-a",
    projectId: "project-a",
    entityType: "account",
    externalId: `${id}-external`,
    canonicalUrl: null,
    name,
    domain: "social",
    latestSnapshotId: `${id}-snapshot`,
    firstSeenAt: "2026-11-01T00:00:00Z",
    lastSeenAt: "2026-11-02T00:00:00Z",
  };
}

function snapshot(id: string, entityId: string, label: string): EntitySnapshot {
  return {
    id,
    entityId,
    rawRecordId: `${id}-raw`,
    snapshotData: { label },
    metrics: { followers: label },
    capturedAt: "2026-11-02T00:00:00Z",
    createdAt: "2026-11-02T00:00:00Z",
  };
}

function signal(id: string, entityId: string, signalType: string): Signal {
  return {
    id,
    workspaceId: "workspace-a",
    projectId: "project-a",
    entityId,
    signalType,
    previousSnapshotId: `${id}-previous`,
    currentSnapshotId: `${id}-current`,
    currentValue: 2,
    previousValue: 1,
    delta: 1,
    deltaRatio: 1,
    confidence: 0.9,
    severity: "medium",
    metadata: {},
    detectedAt: "2026-11-02T00:00:00Z",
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
    root.render(createElement(EntitiesWorkspace));
    await flush();
  });
  return { container, root };
}

describe("EntitiesWorkspace selected entity ownership", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/entities");
  });

  afterEach(() => {
    vi.clearAllMocks();
    document.body.replaceChildren();
  });

  it("clears A snapshots and signals on B selection, shows a regional error, and retries B", async () => {
    const entityA = entity("entity-a", "Entity A");
    const entityB = entity("entity-b", "Entity B");
    const snapshotA = snapshot("snapshot-a", entityA.id, "A-only snapshot");
    const snapshotB = snapshot("snapshot-b", entityB.id, "B-only snapshot");
    const signalA = signal("signal-a", entityA.id, "A-only signal");
    const signalB = signal("signal-b", entityB.id, "B-only signal");
    let bAttempts = 0;

    listEntitiesMock.mockResolvedValue([entityA, entityB]);
    listEntitySnapshotsMock.mockImplementation(async (entityId) => {
      if (entityId === entityA.id) {
        return [snapshotA];
      }
      bAttempts += 1;
      if (bAttempts === 1) {
        throw new Error("B detail unavailable");
      }
      return [snapshotB];
    });
    listEntitySignalsMock.mockImplementation(async (entityId) =>
      entityId === entityA.id ? [signalA] : [signalB],
    );

    const { container, root } = await renderWorkspace();
    expect(container.textContent).toContain("A-only snapshot");
    expect(container.textContent).toContain("A-only signal");

    await act(async () => {
      buttonByText(container, "Entity B").click();
      await flush();
    });

    expect(container.textContent).not.toContain("A-only snapshot");
    expect(container.textContent).not.toContain("A-only signal");
    expect(container.textContent).toContain("实体详情加载失败，请重试。");
    expect(container.textContent).not.toContain("B detail unavailable");
    expect(container.textContent).toContain("重试实体详情");

    await act(async () => {
      buttonByText(container, "重试实体详情").click();
      await flush();
    });

    expect(container.textContent).toContain("B-only snapshot");
    expect(container.textContent).toContain("B-only signal");
    expect(container.textContent).not.toContain("A-only snapshot");

    await act(async () => root.unmount());
  });

  it("ignores delayed A detail responses after B becomes the selected entity", async () => {
    const entityA = entity("entity-a", "Entity A");
    const entityB = entity("entity-b", "Entity B");
    const snapshotA = snapshot("snapshot-a", entityA.id, "A-only snapshot");
    const snapshotB = snapshot("snapshot-b", entityB.id, "B-only snapshot");
    const signalA = signal("signal-a", entityA.id, "A-only signal");
    const signalB = signal("signal-b", entityB.id, "B-only signal");
    const delayedSnapshotsA = deferred<EntitySnapshot[]>();
    const delayedSignalsA = deferred<Signal[]>();

    listEntitiesMock.mockResolvedValue([entityA, entityB]);
    listEntitySnapshotsMock.mockImplementation((entityId) =>
      entityId === entityA.id ? delayedSnapshotsA.promise : Promise.resolve([snapshotB]),
    );
    listEntitySignalsMock.mockImplementation((entityId) =>
      entityId === entityA.id ? delayedSignalsA.promise : Promise.resolve([signalB]),
    );

    const { container, root } = await renderWorkspace();

    await act(async () => {
      buttonByText(container, "Entity B").click();
      await flush();
    });
    expect(container.textContent).toContain("B-only snapshot");
    expect(container.textContent).toContain("B-only signal");

    await act(async () => {
      delayedSnapshotsA.resolve([snapshotA]);
      delayedSignalsA.resolve([signalA]);
      await flush();
    });

    expect(container.textContent).toContain("B-only snapshot");
    expect(container.textContent).toContain("B-only signal");
    expect(container.textContent).not.toContain("A-only snapshot");
    expect(container.textContent).not.toContain("A-only signal");

    await act(async () => root.unmount());
  });

  it("does not show A details beside fallback-selected B before the selection effect catches up", async () => {
    const entityA = entity("entity-a", "Entity A");
    const entityB = entity("entity-b", "Entity B");
    listEntitiesMock.mockResolvedValue([entityA, entityB]);
    listEntitySnapshotsMock.mockImplementation(async (entityId) =>
      entityId === entityA.id
        ? [snapshot("snapshot-a", entityA.id, "A-only snapshot")]
        : [],
    );
    listEntitySignalsMock.mockImplementation(async (entityId) =>
      entityId === entityA.id ? [signal("signal-a", entityA.id, "A-only signal")] : [],
    );

    const { container, root } = await renderWorkspace();
    expect(container.textContent).toContain("A-only snapshot");

    await act(async () => {
      const search = container.querySelector<HTMLInputElement>('input[placeholder="搜索实体、外部 ID"]');
      if (!search) {
        throw new Error("search_not_found");
      }
      const valueSetter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      valueSetter?.call(search, "Entity B");
      search.dispatchEvent(new Event("input", { bubbles: true }));
      search.dispatchEvent(new Event("change", { bubbles: true }));
      await flush();
    });

    expect(container.textContent).toContain("Entity B");
    expect(container.textContent).not.toContain("A-only snapshot");
    expect(container.textContent).not.toContain("A-only signal");
    expect(listEntitySnapshotsMock).toHaveBeenCalledWith(entityB.id);
    expect(listEntitySignalsMock).toHaveBeenCalledWith(entityB.id);

    await act(async () => root.unmount());
  });
});
