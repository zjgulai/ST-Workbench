import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONNECT_PAGE = path.join(APP_ROOT, "src/app/connect/page.tsx");
const SKILL_DETAIL = path.join(
  APP_ROOT,
  "src/components/skills/skill-detail.tsx",
);

async function source(file: string): Promise<string> {
  return readFile(file, "utf8");
}

test("REST examples use the access_token cookie without diff markers", async () => {
  for (const file of [CONNECT_PAGE, SKILL_DETAIL]) {
    const contents = await source(file);

    expect(contents).toContain("SCRAPY_ACCESS_TOKEN");
    expect(contents).toContain("Cookie: access_token=$SCRAPY_ACCESS_TOKEN");
    expect(contents).not.toContain("\\n+  -H");
    expect(contents).not.toContain("\\n+  -d");
  }
});

test("REST guidance explains cookie handling and authentication boundaries", async () => {
  for (const file of [CONNECT_PAGE, SKILL_DETAIL]) {
    const contents = await source(file);

    expect(contents).toContain("HttpOnly");
    expect(contents).toContain("401");
    expect(contents).toContain("项目 ID");
    expect(contents).toContain("项目 API key");
    expect(contents).toContain("MCP Bearer");
  }
});

test("Skill CodePanel reports copy success and failure", async () => {
  const contents = await source(SKILL_DETAIL);

  expect(contents).toContain("navigator.clipboard.writeText(code)");
  expect(contents).toContain('"已复制"');
  expect(contents).toContain('"复制失败，请手动选择"');
  expect(contents).toContain('aria-live="polite"');
});
