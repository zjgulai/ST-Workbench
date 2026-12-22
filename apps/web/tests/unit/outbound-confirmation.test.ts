// @vitest-environment jsdom

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DatasetsWorkspace } from "@/components/datasets/datasets-workspace";
import { ReportDetailPanel } from "@/components/reports/report-detail-panel";
import {
  getMockAutomationProductDatasetVersions,
  getMockAutomationProductDatasets,
  getMockAutomationProductDriftAlertEmailSend,
  getMockAutomationProductDriftAlertEventCreate,
  getMockAutomationProductDriftAlertPreview,
  getMockAutomationProductDriftAlertRuleCreate,
  getMockAutomationProductDriftEvents,
} from "@/lib/api/mock";
import type { Report } from "@/types/report";

const reportApi = vi.hoisted(() => ({
  createAuditEvent: vi.fn(),
  listAuditEvents: vi.fn(),
  listEvidenceReferences: vi.fn(),
}));

const automationApi = vi.hoisted(() => ({
  createDatasetExport: vi.fn(),
  createDriftAlertEvents: vi.fn(),
  createDriftAlertRule: vi.fn(),
  listDatasetExports: vi.fn(),
  listDatasetVersions: vi.fn(),
  listDatasets: vi.fn(),
  listDriftEvents: vi.fn(),
  previewDriftAlertRule: vi.fn(),
  sendDriftAlertEmails: vi.fn(),
  sendDriftAlertNotifications: vi.fn(),
}));

vi.mock("@/lib/api/reports", () => ({
  createReportAuditEvent: reportApi.createAuditEvent,
  listReportAuditEvents: reportApi.listAuditEvents,
  listReportEvidenceReferences: reportApi.listEvidenceReferences,
}));

vi.mock("@/lib/api/automation", () => ({
  createAutomationProductDatasetExport: automationApi.createDatasetExport,
  createAutomationProductDriftAlertEvents: automationApi.createDriftAlertEvents,
  createAutomationProductDriftAlertRule: automationApi.createDriftAlertRule,
  datasetExportDownloadHref: (path: string) => path,
  listAutomationProductDatasetExports: automationApi.listDatasetExports,
  listAutomationProductDatasetVersions: automationApi.listDatasetVersions,
  listAutomationProductDatasets: automationApi.listDatasets,
  listAutomationProductDriftEvents: automationApi.listDriftEvents,
  previewAutomationProductDriftAlertRule: automationApi.previewDriftAlertRule,
  sendAutomationProductDriftAlertEmails: automationApi.sendDriftAlertEmails,
  sendAutomationProductDriftAlertNotifications: automationApi.sendDriftAlertNotifications,
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const REPORT: Report = {
  id: "report-confirm-1",
  workspaceId: "workspace-1",
  projectId: "project-1",
  reportType: "daily",
  title: "供应链风险日报",
  content: "# 供应链风险日报\n\n## 摘要\n风险上升。",
  status: "generated",
  periodStart: "2026-11-08T00:00:00Z",
  periodEnd: "2026-11-09T00:00:00Z",
  createdAt: "2026-11-09T01:00:00Z",
  deliveredChannels: [],
  skippedChannels: {},
  idempotencyReplayed: false,
  idempotencyScope: null,
  idempotencyKeyHash: null,
};

const REPORT_TWO: Report = {
  ...REPORT,
  id: "report-confirm-2",
  title: "渠道风险日报",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function buttonByName(container: HTMLElement, name: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`button_not_found:${name}`);
  }
  return button;
}

async function click(button: HTMLButtonElement): Promise<void> {
  await act(async () => {
    button.click();
    await Promise.resolve();
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function render(element: React.ReactElement): Promise<{
  container: HTMLDivElement;
  root: Root;
}> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
    await Promise.resolve();
  });
  await settle();
  return { container, root };
}

async function changeSelect(select: HTMLSelectElement, value: string): Promise<void> {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  reportApi.createAuditEvent.mockResolvedValue({});
  reportApi.listAuditEvents.mockResolvedValue([]);
  reportApi.listEvidenceReferences.mockResolvedValue([]);

  const datasets = getMockAutomationProductDatasets({ limit: 50 });
  const selected = datasets.items[0]!;
  const versions = getMockAutomationProductDatasetVersions({
    datasetId: selected.dataset.id,
    limit: 50,
  });
  const driftEvents = getMockAutomationProductDriftEvents({
    datasetId: selected.dataset.id,
    datasetVersionId: versions.versions[0]!.id,
    limit: 20,
  });
  automationApi.listDatasets.mockResolvedValue(datasets);
  automationApi.listDatasetVersions.mockResolvedValue(versions);
  automationApi.listDriftEvents.mockResolvedValue(driftEvents);
  automationApi.listDatasetExports.mockResolvedValue({
    items: [],
    total: 0,
    exportCreated: false,
    runStarted: false,
  });
  automationApi.previewDriftAlertRule.mockImplementation(async (input) =>
    getMockAutomationProductDriftAlertPreview(input),
  );
  automationApi.createDriftAlertRule.mockImplementation(async (input) =>
    getMockAutomationProductDriftAlertRuleCreate(input),
  );
  automationApi.createDriftAlertEvents.mockImplementation(async (input) =>
    getMockAutomationProductDriftAlertEventCreate(input),
  );
  automationApi.sendDriftAlertNotifications.mockResolvedValue({});
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("outbound confirmation gates", () => {
  it("requires a fresh report confirmation, cancels with zero requests, and locks duplicate sends", async () => {
    let releaseSend!: () => void;
    const onSend = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseSend = resolve;
        }),
    );
    const { container, root } = await render(
      createElement(ReportDetailPanel, { onSend, report: REPORT }),
    );

    await click(buttonByName(container, "发送报告"));

    expect(onSend).not.toHaveBeenCalled();
    expect(container.textContent).toContain("确认发送报告");
    expect(container.textContent).toContain("供应链风险日报");
    expect(container.textContent).toContain("渠道：站内通知");
    expect(container.textContent).toContain(
      "收件范围：使用服务端允许的工作区收件人；当前页面未提供具体收件人，不推测或扩展。",
    );

    await click(buttonByName(container, "取消"));
    expect(onSend).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("确认发送报告");

    await click(buttonByName(container, "发送报告"));
    await click(buttonByName(container, "确认发送"));

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(buttonByName(container, "发送中").disabled).toBe(true);

    await act(async () => {
      releaseSend();
      await Promise.resolve();
    });
    await settle();
    await act(async () => {
      root.unmount();
    });
  });

  it("ignores late report reads and does not carry confirmation to another report", async () => {
    const firstEvidence = deferred<never[]>();
    const firstAudit = deferred<never[]>();
    reportApi.listEvidenceReferences
      .mockReturnValueOnce(firstEvidence.promise)
      .mockResolvedValueOnce([]);
    reportApi.listAuditEvents
      .mockReturnValueOnce(firstAudit.promise)
      .mockResolvedValueOnce([]);
    const onSend = vi.fn();
    const { container, root } = await render(
      createElement(ReportDetailPanel, { onSend, report: REPORT }),
    );

    await click(buttonByName(container, "发送报告"));
    expect(container.textContent).toContain("确认发送报告");

    await act(async () => {
      root.render(createElement(ReportDetailPanel, { onSend, report: REPORT_TWO }));
      await Promise.resolve();
    });
    await settle();

    expect(container.textContent).not.toContain("确认发送报告");
    expect(container.textContent).toContain("渠道风险日报");

    await act(async () => {
      firstEvidence.resolve([]);
      firstAudit.resolve([]);
      await Promise.resolve();
    });
    await settle();

    expect(container.textContent).toContain("渠道风险日报");
    expect(container.textContent).not.toContain("供应链风险日报");
    await act(async () => {
      root.unmount();
    });
  });

  it("contains a rejected report send and shows a safe alert", async () => {
    const onSend = vi.fn().mockRejectedValue(new Error("provider detail must stay hidden"));
    const { container, root } = await render(
      createElement(ReportDetailPanel, { onSend, report: REPORT }),
    );

    await click(buttonByName(container, "发送报告"));
    await click(buttonByName(container, "确认发送"));
    await settle();

    expect(onSend).toHaveBeenCalledTimes(1);
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("报告发送失败，请稍后重试。");
    expect(alert?.textContent).not.toContain("provider detail");
    await act(async () => {
      root.unmount();
    });
  });

  it("shows report evidence and audit failures as retryable region errors instead of empty states", async () => {
    reportApi.listEvidenceReferences
      .mockRejectedValueOnce(new Error("evidence unavailable"))
      .mockResolvedValueOnce([]);
    reportApi.listAuditEvents
      .mockRejectedValueOnce(new Error("audit unavailable"))
      .mockResolvedValueOnce([]);

    const { container, root } = await render(
      createElement(ReportDetailPanel, {
        onSend: vi.fn(),
        report: REPORT,
      }),
    );

    expect(container.textContent).toContain("证据引用加载失败，请重试。");
    expect(container.textContent).toContain("审计记录加载失败，请重试。");
    expect(container.textContent).not.toContain("当前报告周期没有可追溯情报");
    expect(container.textContent).not.toContain("暂无审计记录");

    await click(buttonByName(container, "重试证据引用"));
    await click(buttonByName(container, "重试审计记录"));
    await settle();

    expect(reportApi.listEvidenceReferences).toHaveBeenCalledTimes(2);
    expect(reportApi.listAuditEvents).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain("证据引用加载失败，请重试。");
    expect(container.textContent).not.toContain("审计记录加载失败，请重试。");
    await act(async () => {
      root.unmount();
    });
  });

  it("disables email for a non-email policy and requires confirmation without inventing recipients", async () => {
    let releaseEmail!: () => void;
    automationApi.sendDriftAlertEmails.mockImplementation(
      (input) =>
        new Promise((resolve) => {
          releaseEmail = () =>
            resolve(getMockAutomationProductDriftAlertEmailSend(input));
        }),
    );

    const { container, root } = await render(createElement(DatasetsWorkspace));

    await click(buttonByName(container, "预览告警策略"));
    await settle();
    await click(buttonByName(container, "确认创建策略"));
    await settle();
    await click(buttonByName(container, "生成告警事件"));
    await settle();

    expect(buttonByName(container, "发送邮件告警").disabled).toBe(true);

    const channelSelect = [...container.querySelectorAll("select")].find((select) =>
      [...select.options].some((option) => option.value === "both"),
    );
    if (!(channelSelect instanceof HTMLSelectElement)) {
      throw new Error("alert_channel_select_not_found");
    }
    await changeSelect(channelSelect, "email");
    await click(buttonByName(container, "预览告警策略"));
    await settle();
    await click(buttonByName(container, "确认创建策略"));
    await settle();
    await click(buttonByName(container, "生成告警事件"));
    await settle();

    await click(buttonByName(container, "发送邮件告警"));

    expect(automationApi.sendDriftAlertEmails).not.toHaveBeenCalled();
    expect(container.textContent).toContain("确认发送邮件告警");
    expect(container.textContent).toContain("渠道：外部邮件（策略配置：邮件）");
    expect(container.textContent).toContain(
      "收件人：使用服务端允许的邮件收件人；当前页面未返回具体地址，不编造。",
    );

    await click(buttonByName(container, "取消"));
    expect(automationApi.sendDriftAlertEmails).not.toHaveBeenCalled();

    await click(buttonByName(container, "发送邮件告警"));
    await click(buttonByName(container, "确认发送邮件告警"));

    expect(automationApi.sendDriftAlertEmails).toHaveBeenCalledTimes(1);
    expect(buttonByName(container, "邮件发送中").disabled).toBe(true);

    await act(async () => {
      releaseEmail();
      await Promise.resolve();
    });
    await settle();
    await act(async () => {
      root.unmount();
    });
  });
});
