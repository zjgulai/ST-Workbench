// @vitest-environment jsdom

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProjectWorkspace } from "@/components/projects/project-workspace";
import { createProject, listProjects } from "@/lib/api/projects";
import type { Project } from "@/types/project";

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
    createElement("a", { href: String(href), ...props }, children),
}));

vi.mock("@/lib/api/projects", () => ({
  createProject: vi.fn(),
  listProjects: vi.fn(),
}));

vi.mock("@/lib/use-training-overview", () => ({
  useTrainingOverview: () => ({
    error: null,
    loading: false,
    overview: null,
  }),
}));

const createProjectMock = vi.mocked(createProject);
const listProjectsMock = vi.mocked(listProjects);
vi.stubGlobal("React", React);

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function buttonByName(container: ParentNode, name: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`button_not_found:${name}`);
  }
  return button;
}

function inputByLabel(container: ParentNode, label: string): HTMLInputElement {
  const input = [...container.querySelectorAll("label")]
    .find((candidate) => candidate.textContent?.trim().startsWith(label))
    ?.querySelector("input");
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`input_not_found:${label}`);
  }
  return input;
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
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
    root.render(createElement(ProjectWorkspace));
    await Promise.resolve();
  });
  await settle();
  return { container, root };
}

beforeEach(() => {
  listProjectsMock.mockResolvedValue([]);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("ProjectWorkspace create dialog", () => {
  it("submits without an Owner field, blocks duplicate submission, and closes only after success", async () => {
    let resolveCreate: ((project: Project) => void) | undefined;
    createProjectMock.mockImplementationOnce(
      () =>
        new Promise<Project>((resolve) => {
          resolveCreate = resolve;
        }),
    );
    const { container, root } = await renderWorkspace();
    const trigger = buttonByName(container, "New Project");

    act(() => trigger.click());
    await settle();

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).not.toContain("Owner");
    const nameInput = inputByLabel(dialog!, "Name");
    expect(document.activeElement).toBe(nameInput);

    act(() => setInputValue(nameInput, "真实项目"));
    const submit = buttonByName(dialog!, "创建");
    act(() => {
      submit.click();
      submit.click();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    await settle();

    expect(createProjectMock).toHaveBeenCalledTimes(1);
    expect(createProjectMock).toHaveBeenCalledWith({
      description: undefined,
      domain: "osint",
      name: "真实项目",
    });
    expect(submit.disabled).toBe(true);
    expect(
      dialog?.querySelector<HTMLButtonElement>(
        'button[aria-label="关闭创建项目对话框"]',
      )?.disabled,
    ).toBe(true);

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();

    await act(async () => {
      resolveCreate?.({
        description: null,
        domain: "osint",
        id: "project-created",
        intelligenceCount: 0,
        name: "真实项目",
        sourceCount: 0,
        status: "active",
      });
      await Promise.resolve();
    });
    await settle();

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain("真实项目已创建。");
    expect(container.textContent).not.toContain("created for");
    expect(document.activeElement).toBe(trigger);

    act(() => root.unmount());
  });

  it("shows Chinese validation and API errors inside the dialog, focuses Name, and preserves the draft", async () => {
    createProjectMock.mockRejectedValueOnce(new Error("backend unavailable"));
    const { container, root } = await renderWorkspace();
    const trigger = buttonByName(container, "New Project");

    act(() => trigger.click());
    await settle();
    let dialog = container.querySelector('[role="dialog"]')!;
    let nameInput = inputByLabel(dialog, "Name");

    act(() => buttonByName(dialog, "创建").click());
    await settle();

    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("请输入项目名称。");
    expect(document.activeElement).toBe(nameInput);
    expect(createProjectMock).not.toHaveBeenCalled();

    act(() => setInputValue(nameInput, "保留草稿"));
    act(() => buttonByName(dialog, "创建").click());
    await settle();

    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe(
      "创建项目失败，请稍后重试。",
    );
    expect(document.activeElement).toBe(nameInput);
    expect(nameInput.value).toBe("保留草稿");
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();

    const closeButton = dialog.querySelector<HTMLButtonElement>(
      'button[aria-label="关闭创建项目对话框"]',
    );
    expect(closeButton).not.toBeNull();
    act(() => closeButton?.click());
    await settle();
    expect(document.activeElement).toBe(trigger);

    act(() => trigger.click());
    await settle();
    dialog = container.querySelector('[role="dialog"]')!;
    nameInput = inputByLabel(dialog, "Name");
    expect(nameInput.value).toBe("保留草稿");

    act(() => root.unmount());
  });

  it("traps Tab within the dialog and returns focus after Escape", async () => {
    const { container, root } = await renderWorkspace();
    const trigger = buttonByName(container, "New Project");

    act(() => trigger.click());
    await settle();
    const dialog = container.querySelector('[role="dialog"]')!;
    const closeButton = dialog.querySelector<HTMLButtonElement>(
      'button[aria-label="关闭创建项目对话框"]',
    )!;
    const submit = buttonByName(dialog, "创建");

    act(() => {
      submit.focus();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    });
    expect(document.activeElement).toBe(closeButton);

    act(() => {
      closeButton.focus();
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true }),
      );
    });
    expect(document.activeElement).toBe(submit);

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    await settle();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    act(() => root.unmount());
  });
});
