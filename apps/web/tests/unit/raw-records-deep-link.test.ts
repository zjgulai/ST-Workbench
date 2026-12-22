// @vitest-environment jsdom

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RawRecordsWorkspace } from "@/components/raw-records/raw-records-workspace";
import { getRawRecord, listRawRecords } from "@/lib/api/raw-records";
import type { RawRecord } from "@/types/raw-record";

vi.mock("@/lib/api/raw-records", () => ({
  getRawRecord: vi.fn(),
  listRawRecords: vi.fn(),
}));

const getRawRecordMock = vi.mocked(getRawRecord);
const listRawRecordsMock = vi.mocked(listRawRecords);

vi.stubGlobal("React", React);
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function rawRecord(id: string, headline: string): RawRecord {
  return {
    id,
    workspaceId: "workspace-a",
    projectId: "project-a",
    sourceId: "source-a",
    taskRunId: "task-run-a",
    workflowRunId: null,
    workflowStepRunId: null,
    workflowLineageContractVersion: null,
    recordType: "generic_web",
    sourceUrl: `https://example.com/${id}`,
    content: { headline },
    contentHash: `${id}-hash`,
    screenshotUrl: null,
    collectedAt: "2026-11-02T00:00:00Z",
    createdAt: "2026-11-02T00:00:00Z",
  };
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
    root.render(createElement(RawRecordsWorkspace));
    await flush();
  });
  return { container, root };
}

describe("RawRecordsWorkspace deep-link evidence identity", () => {
  const visibleRecord = rawRecord("raw-visible", "Visible record");
  const linkedRecord = rawRecord("raw-linked", "Linked record");

  beforeEach(() => {
    listRawRecordsMock.mockResolvedValue([visibleRecord]);
  });

  afterEach(() => {
    vi.clearAllMocks();
    document.body.replaceChildren();
    window.history.replaceState(null, "", "/raw-records");
  });

  it("selects a target that is already present in the visible list without a second request", async () => {
    window.history.replaceState(null, "", "/raw-records?record=raw-visible");

    const { container, root } = await renderWorkspace();

    expect(container.textContent).toContain("Visible record");
    expect(container.textContent).not.toContain("当前页未找到指定记录");
    expect(getRawRecordMock).not.toHaveBeenCalled();

    await act(async () => root.unmount());
  });

  it("loads a linked target by id when it is outside the visible list and does not impersonate it with the first row", async () => {
    window.history.replaceState(null, "", "/raw-records?record=raw-linked");
    getRawRecordMock.mockResolvedValue(linkedRecord);

    const { container, root } = await renderWorkspace();

    expect(container.textContent).toContain("Linked record");
    expect(container.textContent).not.toContain("当前页未找到指定记录");
    const visibleCard = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Visible record"),
    );
    expect(visibleCard?.getAttribute("class")).not.toContain("ring-2");

    await act(async () => root.unmount());
  });

  it("shows the requested id and truthful recovery controls when the by-id request fails", async () => {
    window.history.replaceState(null, "", "/raw-records?record=raw-missing&domain=social");
    getRawRecordMock.mockRejectedValue(new Error("Raw record not found"));

    const { container, root } = await renderWorkspace();

    expect(container.textContent).toContain("当前页未找到指定记录");
    expect(container.textContent).toContain("raw-missing");
    expect(container.textContent).toContain("未使用列表中的其他记录替代该证据");
    expect(container.textContent).not.toContain("Visible record事实字段");
    const clearLink = container.querySelector<HTMLAnchorElement>(
      '[data-testid="raw-record-clear-deep-link"]',
    );
    expect(clearLink?.getAttribute("href")).toBe("/raw-records?domain=social");
    expect(container.textContent).toContain("查看当前列表");
    expect(container.textContent).not.toContain("查看全部记录");

    await act(async () => root.unmount());
  });
});
