import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

const CHROME_APP_PATH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const detectedChannel =
  process.env.PLAYWRIGHT_CHANNEL ||
  (existsSync(CHROME_APP_PATH) ? "chrome" : undefined);

export default defineConfig({
  testDir: "./e2e",
  outputDir: "../../tmp/playwright-trend-workbench-results",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: {
    timeout: 15_000,
  },
  retries: process.env.CI ? 0 : 1,
  reporter: [
    ["list"],
    [
      "html",
      {
        outputFolder: "../../tmp/playwright-trend-workbench-report",
        open: "never",
      },
    ],
  ],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3002",
    viewport: { width: 1440, height: 900 },
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...(detectedChannel ? { channel: detectedChannel } : {}),
      },
    },
  ],
});
