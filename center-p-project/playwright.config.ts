import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  workers: 1,
  reporter: "list",
  // Uses the installed Edge by default, so no browser download is needed. Set E2E_CHANNEL= to use Playwright's Chromium.
  use: { baseURL: "http://127.0.0.1:8799", channel: process.env.E2E_CHANNEL ?? "msedge", viewport: { width: 1300, height: 900 }, contextOptions: { reducedMotion: "reduce" } },
  webServer: {
    command: "npx tsx server/src/index.ts",
    url: "http://127.0.0.1:8799/api/health",
    reuseExistingServer: false,
    // Credentials are blanked so the tests never call the real API, even when .env holds a key.
    env: { PORT: "8799", DEMO: "0", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", ANTHROPIC_BASE_URL: "" },
  },
});
