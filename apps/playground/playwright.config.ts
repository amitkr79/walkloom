import { existsSync, readFileSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
export const DOCS_PORT = 4174;
const VISUAL_SPEC = /gallery\.spec\.ts/;
const HAS_DOCS =
  existsSync(new URL('../docs/package.json', import.meta.url)) &&
  !readFileSync(new URL('../../pnpm-workspace.yaml', import.meta.url), 'utf8').includes(
    '!apps/docs',
  );
const IGNORE_SPECS = HAS_DOCS ? [VISUAL_SPEC] : [VISUAL_SPEC, /docs\.spec\.ts/];

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  expect: {
    // Antialiasing differs by a hair between runs on the same platform.
    toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled', scale: 'css' },
  },
  // Pixel baselines are platform-specific, so the visual suite is its own
  // project: `test:e2e` runs the functional ones, `test:e2e:visual` the snapshots.
  projects: [
    { name: 'chromium', testIgnore: IGNORE_SPECS, use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', testIgnore: IGNORE_SPECS, use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', testIgnore: IGNORE_SPECS, use: { ...devices['Desktop Safari'] } },
    { name: 'mobile', testIgnore: IGNORE_SPECS, use: { ...devices['Pixel 7'] } },
    { name: 'mobile-safari', testIgnore: IGNORE_SPECS, use: { ...devices['iPhone 14'] } },
    {
      name: 'visual',
      testMatch: VISUAL_SPEC,
      use: {
        ...devices['Desktop Chrome'],
        // Fixed viewport and scheme: a snapshot must not depend on the runner.
        viewport: { width: 1280, height: 900 },
        colorScheme: 'light',
        deviceScaleFactor: 1,
      },
    },
  ],
  // Two servers: the playground fixtures, and the documentation site, whose
  // interactive examples and on-page tour are worth covering in a real browser.
  webServer: [
    {
      command: `pnpm exec vite --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: !process.env.CI,
    },
    ...(HAS_DOCS
      ? [
          {
            command: `pnpm --filter @walkloom/docs exec vite --port ${DOCS_PORT} --strictPort`,
            url: `http://localhost:${DOCS_PORT}`,
            reuseExistingServer: !process.env.CI,
            timeout: 120_000,
          },
        ]
      : []),
  ],
});
