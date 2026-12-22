// @vitest-environment jsdom

import * as React from "react";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlannerModeStep } from "@/components/workflow-planner/planner-mode-step";
import {
  createWorkflowPlannerDraft,
  type WorkflowPlannerDraft,
} from "@/lib/workflow-planner";

type Rendered = {
  container: HTMLDivElement;
  root: Root;
};

function renderNode(node: React.ReactNode): Rendered {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(node));
  return { container, root };
}

function ModeHarness({ modeLocked = false }: { modeLocked?: boolean }) {
  const [draft, setDraft] = useState<WorkflowPlannerDraft>(() => {
    const initial = createWorkflowPlannerDraft("batch_research");
    initial.purpose = "competitive_research";
    initial.scopes[0]!.canonicalTerm = "keep this research target";
    initial.revision = 4;
    return initial;
  });

  return createElement(
    React.Fragment,
    null,
    createElement(PlannerModeStep, {
      draft,
      fieldErrors: {},
      modeLocked,
      onDraftChange: setDraft,
    }),
    createElement(
      "output",
      { "data-testid": "draft-state" },
      JSON.stringify({
        canonicalTerm: draft.scopes[0]?.canonicalTerm,
        mode: draft.mode,
        purpose: draft.purpose,
        revision: draft.revision,
      }),
    ),
  );
}

function radio(container: HTMLElement, mode: string): HTMLInputElement {
  const input = container.querySelector(`#planner-mode-${mode}`);
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`Mode radio not found: ${mode}`);
  }
  return input;
}

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  vi.stubGlobal("React", React);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("PlannerModeStep mode changes", () => {
  it("preserves the complete draft when reset is cancelled and clears it only after confirmation", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { container, root } = renderNode(createElement(ModeHarness));
    const originalDraft = container.querySelector(
      '[data-testid="draft-state"]',
    )?.textContent;

    act(() => radio(container, "periodic_monitoring").click());

    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining("清空当前草稿"),
    );
    expect(
      container.querySelector('[data-testid="draft-state"]')?.textContent,
    ).toBe(originalDraft);
    expect(radio(container, "batch_research").checked).toBe(true);

    confirm.mockReturnValue(true);
    act(() => radio(container, "periodic_monitoring").click());

    expect(
      JSON.parse(
        container.querySelector('[data-testid="draft-state"]')?.textContent ??
          "{}",
      ),
    ).toEqual({
      canonicalTerm: null,
      mode: "periodic_monitoring",
      purpose: "brand_monitoring",
      revision: 0,
    });

    act(() => root.unmount());
  });

  it("does not prompt or reset for the current mode or a locked mode", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const unlocked = renderNode(createElement(ModeHarness));
    const unlockedDraft = unlocked.container.querySelector(
      '[data-testid="draft-state"]',
    )?.textContent;

    act(() => radio(unlocked.container, "batch_research").click());
    expect(confirm).not.toHaveBeenCalled();
    expect(
      unlocked.container.querySelector('[data-testid="draft-state"]')
        ?.textContent,
    ).toBe(unlockedDraft);
    act(() => unlocked.root.unmount());

    const locked = renderNode(createElement(ModeHarness, { modeLocked: true }));
    const lockedDraft = locked.container.querySelector(
      '[data-testid="draft-state"]',
    )?.textContent;
    expect(radio(locked.container, "periodic_monitoring").disabled).toBe(true);

    act(() => radio(locked.container, "periodic_monitoring").click());
    expect(confirm).not.toHaveBeenCalled();
    expect(
      locked.container.querySelector('[data-testid="draft-state"]')
        ?.textContent,
    ).toBe(lockedDraft);

    act(() => locked.root.unmount());
  });
});
