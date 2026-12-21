import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against a running stack (docker compose up, then `npm run e2e`).
 * Set E2E_BASE_URL to test another environment. Not run in unit-test CI.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 2 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env['E2E_BASE_URL'] ?? 'http://localhost:4200',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    // Tablet layout for store managers (Chromium engine so only one browser download is needed).
    { name: 'tablet', use: { ...devices['iPad (gen 7) landscape'], defaultBrowserType: 'chromium' } },
  ],
});
