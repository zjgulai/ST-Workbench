import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const source = read(
  "../../src/components/api-market/api-market-detail-workspace.tsx",
);

describe("API market automation handoff", () => {
  it("does not attach unsupported platform or endpoint query parameters", () => {
    expect(source).not.toContain("/automation?platform=");
    expect(source).not.toContain("endpoint=${encodeURIComponent(endpoint.endpoint)}");
  });

  it("links to the real automation workbench without claiming prefill", () => {
    expect(source).toContain('href="/automation"');
    expect(source).toContain("打开自动化工作台");
    expect(source).toContain("不会带入当前平台或端点参数");
    expect(source).not.toContain("生成预案");
  });
});

function read(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
}
