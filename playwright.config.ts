import { defineConfig, devices } from '@playwright/test'

// E2E runs against the app's DEMO mode: fictional data, seeded identically in every test (each test gets a fresh browser
// context, so localStorage starts empty). It never touches a Supabase project. Live specs (e2e/live.spec.ts) are opt-in.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: 'http://localhost:5199', trace: 'retain-on-failure', screenshot: 'only-on-failure', video: 'off' },
  // E2E_PROD=1 tests the production build behind vercel.json's headers (CSP etc.) instead of the dev server.
  webServer: process.env.E2E_PROD
    ? { command: 'npm run build && PORT=5199 node scripts/serve-dist.mjs', url: 'http://localhost:5199', reuseExistingServer: false, timeout: 120_000 }
    : { command: 'npx vite --port 5199 --strictPort', url: 'http://localhost:5199', reuseExistingServer: false, timeout: 60_000 },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
})
