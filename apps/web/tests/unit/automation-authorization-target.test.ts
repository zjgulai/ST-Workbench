// @vitest-environment jsdom

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AutomationWorkbench } from "@/components/automation/automation-workbench";

const apiMocks = vi.hoisted(() => ({
  analyzeAutomationSite: vi.fn(),
  createSource: vi.fn(),
  listAutomationCapabilityProbes: vi.fn(),
  listAutomationPlatformPackages: vi.fn(),
  listAutomationSiteAnalyses: vi.fn(),
  listProjects: vi.fn(),
  runToolkitPreflight: vi.fn(),
}));

vi.mock("@/lib/api/automation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/automation")>();
  return {
    ...actual,
    analyzeAutomationSite: apiMocks.analyzeAutomationSite,
    listAutomationCapabilityProbes: apiMocks.listAutomationCapabilityProbes,
    listAutomationPlatformPackages: apiMocks.listAutomationPlatformPackages,
    listAutomationSiteAnalyses: apiMocks.listAutomationSiteAnalyses,
  };
});

vi.mock("@/lib/api/projects", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/projects")>();
  return { ...actual, listProjects: apiMocks.listProjects };
});

vi.mock("@/lib/api/sources", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/sources")>();
  return { ...actual, createSource: apiMocks.createSource };
});

vi.mock("@/lib/api/toolkit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/toolkit")>();
  return { ...actual, runToolkitPreflight: apiMocks.runToolkitPreflight };
});

vi.mock("@/components/automation/social-provider-dry-run-panel", () => ({
  SocialProviderDryRunPanel: () => null,
}));

type Rendered = {
  container: HTMLDivElement;
  root: Root;
};

async function renderWorkbench(): Promise<Rendered> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(createElement(AutomationWorkbench));
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { container, root };
}

function authorizationCheckbox(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector('input[type="checkbox"]');
  if (!(input instanceof HTMLInputElement)) {
    throw new Error("Authorization checkbox not found");
  }
  return input;
}

function buttonByName(container: HTMLElement, name: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Button not found: ${name}`);
  }
  return button;
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function setTextareaValue(textarea: HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  setter?.call(textarea, value);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  textarea.dispatchEvent(new Event("change", { bubbles: true }));
}

function browserDiagnosticJson(requestedUrl: string, finalUrl = requestedUrl): string {
  return JSON.stringify({
    schema_version: "browser_structure_diagnostic.v1",
    generated_at: "2026-11-09T00:00:00Z",
    requested_url: requestedUrl,
    final_url: finalUrl,
    run_policy: {
      authorization_confirmed: true,
      execution_mode: "browser_harness_real_chrome_read_only",
      production_write: false,
      login_or_private_page_allowed: false,
      cookies_exported: false,
    },
    extraction_strategy: {
      recommended_path: "browser_automation",
      fit: "high",
      confidence: 90,
      field_stability: "high",
      reasons: [],
      next_steps: [],
      cleaning_notes: [],
    },
    visible_text: {},
    dom_counters: {},
    network_summary: {},
    evidence: { source: "browser-harness", errors: [] },
  });
}

function setSelectValue(select: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLSelectElement.prototype,
    "value",
  )?.set;
  setter?.call(select, value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  vi.stubGlobal("React", React);
  apiMocks.listProjects.mockResolvedValue([
    {
      id: "project-ecommerce",
      name: "Ecommerce",
      description: null,
      domain: "ecommerce",
      status: "active",
      intelligenceCount: 0,
      sourceCount: 0,
    },
    {
      id: "project-osint",
      name: "OSINT",
      description: null,
      domain: "osint",
      status: "active",
      intelligenceCount: 0,
      sourceCount: 0,
    },
  ]);
  apiMocks.listAutomationCapabilityProbes.mockResolvedValue({ items: [] });
  apiMocks.listAutomationPlatformPackages.mockResolvedValue({ items: [] });
  apiMocks.listAutomationSiteAnalyses.mockResolvedValue({ items: [] });
  apiMocks.runToolkitPreflight.mockResolvedValue({
    requestedUrl: "https://example.com/original",
    finalUrl: "https://example.com/original",
    checkedAt: "2026-11-09T00:00:00Z",
    authorizationConfirmed: true,
    headers: {},
    redirects: [],
    robots: {
      url: "https://example.com/robots.txt",
      statusCode: 200,
      contentType: "text/plain",
      contentLength: 0,
      available: true,
      summary: "allowed",
    },
    sitemap: {
      url: "https://example.com/sitemap.xml",
      statusCode: null,
      contentType: null,
      contentLength: null,
      available: false,
      summary: "not found",
    },
    securityTxt: {
      url: "https://example.com/.well-known/security.txt",
      statusCode: null,
      contentType: null,
      contentLength: null,
      available: false,
      summary: "not found",
    },
    dom: {
      title: "Original",
      description: null,
      canonicalUrl: "https://example.com/original",
      metaRobots: null,
      headings: [],
      linkCount: 0,
      scriptCount: 0,
      stylesheetCount: 0,
      imageCount: 0,
      formCount: 0,
      textSample: "",
    },
    network: {
      requestMethod: "GET",
      finalStatusCode: 200,
      finalContentType: "text/html",
      redirectCount: 0,
      sameOriginLinks: 0,
      externalLinks: 0,
      scriptCount: 0,
      stylesheetCount: 0,
      imageCount: 0,
      formCount: 0,
    },
    authorizationGate: {
      allowedToContinue: true,
      riskLevel: "low",
      blockedReasons: [],
      requiredNextActions: [],
    },
    collectionStrategy: {
      recommendedPath: "generic_web",
      label: "Generic Web",
      fit: "high",
      confidence: 1,
      fieldStability: "high",
      reasons: [],
      nextSteps: [],
      cleaningNotes: [],
    },
    recommendations: [],
  });
  apiMocks.analyzeAutomationSite.mockImplementation(
    () => new Promise(() => undefined),
  );
  apiMocks.createSource.mockImplementation(() => new Promise(() => undefined));
});

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("AutomationWorkbench authorization target", () => {
  it("does not restore authorization when a target changes away and back", async () => {
    const { container, root } = await renderWorkbench();
    const productUrl = container.querySelector(
      'input[placeholder="https://example.com/products/item"]',
    );
    if (!(productUrl instanceof HTMLInputElement)) {
      throw new Error("Product URL input not found");
    }
    const originalUrl = productUrl.value;

    act(() => authorizationCheckbox(container).click());
    act(() => setInputValue(productUrl, "https://shop.example/products/other"));
    act(() => setInputValue(productUrl, originalUrl));

    expect(authorizationCheckbox(container).checked).toBe(false);
    expect(container.textContent).toContain("目标变化后需重新确认授权");

    act(() => root.unmount());
  });

  it("blocks creating a generic_web source when authorization no longer matches the preflight target", async () => {
    const { container, root } = await renderWorkbench();

    act(() => buttonByName(container, "结构预检").click());
    const preflightUrl = container.querySelector(
      'input[placeholder="https://example.com"]',
    );
    const preflightForm = preflightUrl?.closest("form");
    if (
      !(preflightUrl instanceof HTMLInputElement) ||
      !(preflightForm instanceof HTMLFormElement)
    ) {
      throw new Error("Preflight target form not found");
    }
    act(() => setInputValue(preflightUrl, "https://example.com/original"));
    act(() => authorizationCheckbox(container).click());
    await act(async () => {
      preflightForm.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    act(() => setInputValue(preflightUrl, "https://example.com/changed"));
    act(() => authorizationCheckbox(container).click());
    act(() => buttonByName(container, "创建并运行 generic_web").click());

    expect(apiMocks.createSource).not.toHaveBeenCalled();
    expect(container.textContent).toContain("预检目标已变化");

    act(() => root.unmount());
  });

  it("blocks saving a browser automation plan for a diagnostic from another target", async () => {
    const { container, root } = await renderWorkbench();

    act(() => buttonByName(container, "结构预检").click());
    const preflightUrl = container.querySelector(
      'input[placeholder="https://example.com"]',
    );
    const preflightForm = preflightUrl?.closest("form");
    if (
      !(preflightUrl instanceof HTMLInputElement) ||
      !(preflightForm instanceof HTMLFormElement)
    ) {
      throw new Error("Preflight URL form not found");
    }
    act(() => setInputValue(preflightUrl, "https://example.com/original"));
    act(() => authorizationCheckbox(container).click());
    await act(async () => {
      preflightForm.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const diagnosticJson = container.querySelector(
      'textarea[aria-label="Browser diagnostic JSON"]',
    );
    if (!(diagnosticJson instanceof HTMLTextAreaElement)) {
      throw new Error("Browser diagnostic JSON input not found");
    }
    act(() =>
      setTextareaValue(
        diagnosticJson,
        browserDiagnosticJson("https://example.com/old"),
      ),
    );
    act(() => buttonByName(container, "导入浏览器诊断 JSON").click());
    act(() => buttonByName(container, "保存只读自动化方案").click());

    expect(container.textContent).toContain("浏览器诊断目标与当前授权目标不一致");

    act(() => root.unmount());
  });

  it("invalidates authorization before a changed URL, Project, mode, or GitHub topic can submit", async () => {
    const { container, root } = await renderWorkbench();
    const authorize = () => act(() => authorizationCheckbox(container).click());

    authorize();
    expect(authorizationCheckbox(container).checked).toBe(true);

    const productUrl = container.querySelector(
      'input[placeholder="https://example.com/products/item"]',
    );
    const productForm = productUrl?.closest("form");
    if (
      !(productUrl instanceof HTMLInputElement) ||
      !(productForm instanceof HTMLFormElement)
    ) {
      throw new Error("Product target form not found");
    }
    act(() => {
      setInputValue(productUrl, "https://shop.example/products/changed");
      productForm.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    expect(apiMocks.analyzeAutomationSite).not.toHaveBeenCalled();
    expect(authorizationCheckbox(container).checked).toBe(false);

    authorize();
    const project = container.querySelector("select");
    if (!(project instanceof HTMLSelectElement)) {
      throw new Error("Project selector not found");
    }
    act(() => setSelectValue(project, "project-osint"));
    expect(authorizationCheckbox(container).checked).toBe(false);

    authorize();
    act(() => buttonByName(container, "GitHub 主题").click());
    expect(authorizationCheckbox(container).checked).toBe(false);

    authorize();
    const topic = container.querySelector('input[placeholder="web-scraping"]');
    const topicForm = topic?.closest("form");
    if (
      !(topic instanceof HTMLInputElement) ||
      !(topicForm instanceof HTMLFormElement)
    ) {
      throw new Error("GitHub topic form not found");
    }
    act(() => {
      setInputValue(topic, "browser-automation");
      topicForm.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    expect(apiMocks.createSource).not.toHaveBeenCalled();
    expect(authorizationCheckbox(container).checked).toBe(false);

    act(() => root.unmount());
  });
});
