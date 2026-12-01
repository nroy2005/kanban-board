import { defineConfig, devices } from '@playwright/test';

// Real server + real Postgres (DATABASE_URL from .env), built bundle, no injected failures.
const PORT = 4519;

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  workers: 1, // shared dev database
  reporter: 'list',
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm build && node --env-file=.env apps/server/dist/index.js',
    url: `http://localhost:${PORT}/api/health`,
    // Real env vars win over --env-file, so these override .env.
    env: { PORT: String(PORT), FAILURE_RATE: '0', NODE_ENV: 'test' },
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
