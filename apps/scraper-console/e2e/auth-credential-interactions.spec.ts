import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOGIN_PAGE = path.join(APP_ROOT, "src/app/login/page.tsx");
const CREDENTIALS_PAGE = path.join(
  APP_ROOT,
  "src/app/settings/credentials/page.tsx",
);

async function source(file: string): Promise<string> {
  return readFile(file, "utf8");
}

test("login redirect accepts only same-origin internal paths", async () => {
  const contents = await source(LOGIN_PAGE);

  expect(contents).toContain("resolveLoginRedirect");
  expect(contents).toContain('"/workbench"');
  expect(contents).toContain("url.origin !== origin");
  expect(contents).toContain('nextPath.includes("\\\\")');
  expect(contents).not.toContain("replaceAll");
  expect(contents).toContain('!nextPath.startsWith("/")');
  expect(contents).not.toContain('const target = nextPath.startsWith("/")');
  expect(contents).not.toContain('?? "/dashboard"');
});

test("credential deletion requires confirmation and reports its outcome", async () => {
  const contents = await source(CREDENTIALS_PAGE);

  expect(contents).toContain("确认删除");
  expect(contents).toContain("platform.label");
  expect(contents).toContain("remove.isPending");
  expect(contents).toContain("if (remove.isPending || save.isPending) return;");
  expect(contents).toContain("disabled={!vaultEnabled || remove.isPending}");
  expect(contents).toContain("disabled={save.isPending || remove.isPending}");
  expect(contents).toContain("disabled={remove.isPending}");
  expect(contents).toContain("setDeleteMessage(null);");
  expect(contents).toContain('onClick={cancelDelete}');
  expect(contents).toContain('onClick={confirmDelete}');
  expect(contents).toContain('role="status"');
  expect(contents).toContain('role="alert"');
  expect(contents).toContain("删除失败，请稍后重试或联系管理员。");
  expect(contents).toContain("凭证保险库未启用，请联系管理员。");
  expect(contents).toContain("aria-label={`删除${platform.label}凭证`}");
  expect(contents).not.toContain("onClick={() => remove.mutate()}");
});
