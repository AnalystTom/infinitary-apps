import { defineConfig, devices } from "@playwright/test";
import { STATE_PATH, TEST_LOGIN, TEST_PORT } from "./tests/e2e/world.ts";

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${TEST_PORT}`,
    extraHTTPHeaders: { "tailscale-user-login": TEST_LOGIN },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "pixel", use: { ...devices["Pixel 7"] } },
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: "npm run build && node server/main.ts",
    url: `http://127.0.0.1:${TEST_PORT}/manifest.webmanifest`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      MOBILE_WEB_PORT: String(TEST_PORT),
      MOBILE_WEB_ALLOWED_LOGINS: TEST_LOGIN,
      MOBILE_WEB_AXI_BIN: "tests/fixtures/fake-axi.mjs",
      FAKE_AXI_STATE: STATE_PATH,
    },
  },
});
