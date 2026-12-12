import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.HACKATHON_PORT ?? '4182');
const url = 'http://127.0.0.1:' + port;
const browserChannel = process.env.HACKATHON_BROWSER
  ?? (process.platform === 'win32' ? 'msedge' : 'chromium');

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.mjs',
  webServer: { command: 'node demo/server.mjs', url, timeout: 15000 },
  use: { baseURL: url, channel: browserChannel, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
