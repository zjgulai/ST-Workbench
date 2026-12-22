// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const scopedSources = {
  coursePack: read("../../src/components/toolkit/toolkit-course-pack-page.tsx"),
  lecture: read("../../src/components/toolkit/lecture-playbook-detail.tsx"),
  workspace: read("../../src/components/toolkit/toolkit-workspace.tsx"),
};

const internalRoutes = ["/toolkit", "/intelligence", "/reports"];

describe("toolkit internal navigation", () => {
  it("uses Next Link for every scoped internal toolkit or intelligence route", () => {
    for (const [name, source] of Object.entries(scopedSources)) {
      expect(source, name).not.toMatch(
        /<a\b[^>]*\bhref=\{?(?:`|["'])(?:\/toolkit|\/intelligence|\/reports)/,
      );
    }
  });

  it("keeps internal Link href values unprefixed so Next adds basePath once", () => {
    const hrefs = Object.values(scopedSources).flatMap(extractInternalLinkHrefs);

    expect(hrefs).toEqual(
      expect.arrayContaining([
        "/toolkit",
        "/toolkit/course-pack",
        "/toolkit/playbooks/${playbook.id}",
        "/intelligence/${playbook.intelligenceId}",
        "/intelligence/${item.id}",
      ]),
    );
    expect(hrefs.some((href) => href.startsWith("/insight/"))).toBe(false);

    const container = document.createElement("div");
    container.innerHTML = hrefs
      .map((href) => `<a href="${withBasePath(href, "/insight")}"></a>`)
      .join("");
    const renderedHrefs = Array.from(container.querySelectorAll("a"), (anchor) =>
      anchor.getAttribute("href") ?? "",
    );

    expect(renderedHrefs.every((href) => href.startsWith("/insight/"))).toBe(true);
    expect(renderedHrefs.some((href) => href.startsWith("/insight/insight/"))).toBe(false);
  });

  it("keeps external evidence anchors as ordinary anchors", () => {
    expect(scopedSources.lecture).toContain("href={url}");
    expect(scopedSources.coursePack).toContain("href={url}");
    expect(scopedSources.workspace).toContain("href={diagnostic.sourceUrl}");
    expect(scopedSources.workspace).toContain("href={source.url}");
  });
});

function extractInternalLinkHrefs(source: string): string[] {
  return Array.from(source.matchAll(/<Link\b[\s\S]*?\bhref=(?:"([^"]+)"|\{`([^`]+)`\})[\s\S]*?<\/Link>/g))
    .map((match) => match[1] ?? match[2])
    .filter((href) => internalRoutes.some((route) => href === route || href.startsWith(`${route}/`)));
}

function withBasePath(href: string, basePath: string): string {
  if (href === basePath || href.startsWith(`${basePath}/`)) {
    return href;
  }
  return `${basePath}${href}`;
}

function read(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
}
