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
      testMatch: [
        'mac.spec.ts',
        'board-more.spec.ts',
        'choosing.spec.ts',
        'filters.spec.ts',
        'files.spec.ts',
        'conversation.spec.ts',
        'comments.spec.ts',
        'selecting.spec.ts',
        'spaces.spec.ts',
        'links.spec.ts',
        'wide.spec.ts',
        'undo.spec.ts',
        'edges.spec.ts',
        'shortcuts.spec.ts',
        'extension.spec.ts',
        'news.spec.ts',
        'thin.spec.ts',
      ],
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, channel: 'chromium' },
    },
    {
      name: 'touch',
      testMatch: ['choosing.spec.ts', 'touch.spec.ts', 'sideways.spec.ts', 'taps.spec.ts'],
      use: { ...devices['Pixel 7'], channel: 'chromium' },
    },
    {
      name: 'iphone',
      testMatch: [
        'iphone.spec.ts',
        'choosing.spec.ts',
        'conversation.spec.ts',
        'spaces.spec.ts',
        'links.spec.ts',
        'news.spec.ts',
      ],
      use: {
        ...devices['iPhone 15 Pro'],
        launchOptions: { executablePath: process.env.WEBKIT_PATH || undefined },
      },
    },
  ],
});
