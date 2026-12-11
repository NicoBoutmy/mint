// Playwright end-to-end test: loads the real extension in Chromium.
// Kept separate from the fast unit tests (test/unit/, node:test + jsdom).
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "test/e2e",
  timeout: 30_000,
  // No automatic retries: a retry can hide a flaky test. If this test ever
  // fails intermittently, find and fix the cause rather than adding retries.
  retries: 0,
  workers: 1, // one browser with one extension; nothing to parallelise
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    // On failure, keep a trace (screenshots, DOM snapshots, console) that
    // can be opened with `npx playwright show-trace`.
    trace: "retain-on-failure",
  },
});
