import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3099',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run build && npm run db:reset && node scripts/start.mjs',
    url: 'http://127.0.0.1:3099/api/v1/health',
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      ...process.env,
      AI_PROVIDER: 'fixture',
      AI_MODEL: '',
      AI_API_KEY: '',
      DATABASE_URL: 'file:./data/e2e.db',
      HOST: '127.0.0.1',
      PORT: '3099',
      WEB_ORIGIN: 'http://127.0.0.1:3099',
      SERVE_STATIC: 'true',
      LOG_LEVEL: 'warn',
    },
  },
});
