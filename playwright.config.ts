import { defineConfig, devices } from '@playwright/test'

// End-to-end tests. They need the app, the local Supabase stack with its Edge Functions,
// the mock model (scripts/mock-openrouter.mjs) and the demo data (scripts/seed-demo.mjs).
// See "End-to-end tests" in the README.
export default defineConfig({
  testDir: './e2e',
  // Tests share one demo database, so they run one at a time.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    trace: 'off',
    screenshot: 'only-on-failure',
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /mobile\.spec\.ts/ },
    { name: 'phone', use: { ...devices['Pixel 7'] }, testMatch: /mobile\.spec\.ts/ },
  ],
})
