import { defineConfig, devices } from '@playwright/test';

// Runs against the production build (vite preview) so the service worker and the
// WebAssembly database behave as they will on GitHub Pages.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'on-first-retry',
    // The app opens v2 by default (M31). Most tests start on the previous version, as they were written;
    // e2e/v2-default.spec.ts starts from a fresh device.
    storageState: 'e2e/state/v1.json',
    launchOptions: process.env.PLAYWRIGHT_CHROME_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } : {},
  },
  projects: [{ name: 'phone', use: { ...devices['Pixel 7'] } }],
  webServer: {
    // VITE_E2E: the fake feedback sender and admin backend (tests never call real Firebase) and the
    // crash test route. A dummy Google client ID shows the Sync section; tests stub Google's script.
    command: 'npm run build && npm run preview -- --port 4173 --strictPort',
    env: { ...(process.env as Record<string, string>), VITE_E2E: '1', VITE_GOOGLE_CLIENT_ID: 'e2e-client-id' },
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
