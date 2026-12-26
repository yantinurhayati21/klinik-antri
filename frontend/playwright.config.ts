import { defineConfig, devices } from "@playwright/test";

// The E2E tests need the API running (docker compose up) with the demo data.
// The frontend dev server is started automatically if it is not running yet.
// Queue tests use their own doctor ("dr. Uji Otomatis", created on the first run)
// and empty its queue before each test, so they can run again without resetting
// the database.
//
// To use the Edge or Chrome already installed instead of downloading Playwright's
// browser, set PW_CHANNEL=msedge (or chrome).
const channel = process.env.PW_CHANNEL || undefined;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5176",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    timezoneId: "Asia/Jakarta",
    locale: "id-ID",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel } },
    { name: "mobile", use: { ...devices["Pixel 7"], channel }, grep: /smoke/ },
  ],
  webServer: {
    command: "npm run dev",
    url: "http://localhost:5176",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
