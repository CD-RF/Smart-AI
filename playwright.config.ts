import { defineConfig, devices } from "@playwright/test";
import { AUTH_STATE_FILE, mysqlTestEnv } from "./tests/e2e/env";

const mysqlEnv = mysqlTestEnv();

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  globalSetup: "./tests/e2e/global-setup.ts",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  use: {
    baseURL: "http://127.0.0.1:3107",
    // 首页要求登录后访问，用例默认携带预置测试账号的会话；门禁用例用空状态覆盖。
    storageState: AUTH_STATE_FILE,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 } } },
  ],
  webServer: process.env.E2E_EXTERNAL_SERVER === "1" ? undefined : {
    command: "npm run start -- --hostname 127.0.0.1 --port 3107",
    url: "http://127.0.0.1:3107/api/health",
    env: {
      SMART_AI_DB_PATH: ":memory:",
      DEEPSEEK_API_KEY: "",
      DEEPSEEK_BASE_URL: "",
      DASHSCOPE_API_KEY: "",
      WEB_SEARCH_DISABLED: "true",
      SMART_AI_LOCAL_PREVIEW: "false",
      AUTH_SECRET: process.env.AUTH_SECRET || "smart-ai-e2e-auth-secret-0123456789abcdef0123456789",
      ...mysqlEnv,
    },
    reuseExistingServer: false,
    timeout: 60000,
  },
});
