import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3100";
const baselineSession = "test-results/.auth/baseline.json";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
  },
  projects: [
    { name: "mvp-1", testMatch: "mvp-1-session-isolation.spec.ts" },
    {
      name: "baseline-session",
      testMatch: "baseline-auth.setup.ts",
      dependencies: ["mvp-1"],
    },
    {
      name: "baseline",
      testMatch: "srs-editor.spec.ts",
      dependencies: ["baseline-session"],
      use: { storageState: baselineSession },
    },
    {
      name: "mvp-2",
      testMatch: "mvp-2-autosave-revisions.spec.ts",
      dependencies: ["baseline-session"],
      use: { storageState: baselineSession },
    },
    {
      name: "mvp-3",
      testMatch: "mvp-3-assistant-transport.spec.ts",
      dependencies: ["baseline-session"],
      use: { storageState: baselineSession },
    },
    {
      name: "mvp-4",
      testMatch: "mvp-4-c2-outsourcing.spec.ts",
      dependencies: ["baseline-session"],
      use: { storageState: baselineSession },
    },
    {
      name: "mvp-5",
      testMatch: "mvp-5-c3-offloading.spec.ts",
      dependencies: ["baseline-session"],
      use: { storageState: baselineSession },
    },
    {
      name: "mvp-6",
      testMatch: "mvp-6-suggestion-decisions.spec.ts",
      dependencies: ["baseline-session", "mvp-4", "mvp-5"],
      use: { storageState: baselineSession },
    },
    {
      name: "mvp-7",
      testMatch: "mvp-7-preview-submission.spec.ts",
      dependencies: ["baseline-session"],
      use: { storageState: baselineSession },
    },
    {
      name: "mvp-8",
      testMatch: "mvp-8-ai-free-assessment.spec.ts",
      dependencies: ["baseline-session"],
    },
    {
      name: "mvp-9",
      testMatch: "mvp-9-synthetic-gate.spec.ts",
      dependencies: ["mvp-6", "mvp-7", "mvp-8"],
    },
  ],
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 3100",
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
