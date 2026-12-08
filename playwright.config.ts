import dotenv from 'dotenv';
import { defineConfig, devices } from '@playwright/test';

dotenv.config();

const testDbUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || '';
const e2eApiPort = process.env.E2E_API_PORT || '4010';
const e2eWebPort = process.env.E2E_WEB_PORT || '5183';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: `http://localhost:${e2eWebPort}`,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'npm run dev:api',
      url: `http://localhost:${e2eApiPort}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        PORT: e2eApiPort,
        APP_ORIGIN: `http://localhost:${e2eWebPort}`,
        DATABASE_URL: testDbUrl,
        REQUIRE_EMAIL_VERIFICATION: 'true',
        EMAIL_DRIVER: 'console',
        PLATFORM_ADMIN_BOOTSTRAP_TOKEN:
          process.env.PLATFORM_ADMIN_BOOTSTRAP_TOKEN || 'e2e-bootstrap-token-for-playwright-24chars',
      },
    },
    {
      command: 'npm run dev:web',
      url: `http://localhost:${e2eWebPort}`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        ...process.env,
        VITE_PORT: e2eWebPort,
        VITE_API_URL: `http://localhost:${e2eApiPort}`,
        VITE_WS_URL: `http://localhost:${e2eApiPort}`,
        VITE_DEV_PROXY_TARGET: `http://localhost:${e2eApiPort}`,
      },
    },
  ],
});
