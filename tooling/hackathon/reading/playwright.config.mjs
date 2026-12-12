import { defineConfig, devices } from '@playwright/test';

const channel = process.env.READING_BROWSER ?? (process.platform === 'win32' ? 'msedge' : 'chromium');

export default defineConfig({
  testDir: '.',
  testMatch: 'reading-ui.spec.mjs',
  outputDir: '../results/reading-ui',
  timeout: 45_000,
  expect: { timeout: 6_000 },
  use: { channel, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
