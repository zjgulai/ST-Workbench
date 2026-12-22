import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const source = read("../../src/components/notifications/notifications-workspace.tsx");

describe("notification preference truthfulness", () => {
  it("states that saved preferences are local UI state and do not change delivery", () => {
    expect(source).toContain("仅保存本机界面偏好，不改变站内或邮件投递");
    expect(source).toContain("查看真实投递与邮件通道");
  });

  it("does not claim the localStorage write applied delivery preferences", () => {
    expect(source).toContain('setMessage("本机界面偏好已保存，站内和邮件投递未改变。")');
    expect(source).not.toContain('setMessage("通知偏好已保存")');
    expect(source).not.toContain("已套用通知交付模板：");
  });

  it("labels controls as a preview and disables ineffective delivery controls", () => {
    expect(source).toContain("设置预览");
    expect(source).toContain("disabled");
    expect(source).toContain("投递控件仅作界面预览");
  });
});

function read(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
}
