import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  fullyParallel: true,
  workers: 4,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: 'line',
  use: { trace: 'retain-on-failure' },
  projects: [
    {
      name: 'mac',
      testMatch: 'mac.spec.ts',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, channel: 'chromium' },
    },
    {
      name: 'touch',
      testMatch: 'touch.spec.ts',
      use: { ...devices['Pixel 7'], channel: 'chromium' },
    },
    {
      name: 'iphone',
      testMatch: 'iphone.spec.ts',
      use: {
        ...devices['iPhone 15 Pro'],
        launchOptions: { executablePath: process.env.WEBKIT_PATH || undefined },
      },
    },
  ],
});
