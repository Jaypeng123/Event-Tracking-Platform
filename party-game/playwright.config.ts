import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// 端對端測試：需先 `npx supabase start` 並套用 migrations。
// 測試模式建置（模擬標記）跑遊戲流程；正式模式建置配合 Chromium 假鏡頭驗證真實標記辨識。
const fakeVideo = fileURLToPath(new URL('./tests/e2e/.output/badge3.y4m', import.meta.url));

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    ...devices['Pixel 7'],
    trace: 'off',
    locale: 'zh-TW',
  },
  projects: [
    { name: 'flows', testMatch: /flows\.spec\.ts/, use: { baseURL: 'http://localhost:3100' } },
    {
      name: 'camera',
      testMatch: /camera\.spec\.ts/,
      use: {
        baseURL: 'http://localhost:3200',
        launchOptions: {
          args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${fakeVideo}`],
        },
      },
    },
  ],
  webServer: [
    {
      command: 'NEXT_PUBLIC_TEST_MODE=1 NEXT_DIST_DIR=.next-test npx next build && NEXT_DIST_DIR=.next-test npx next start -p 3100',
      url: 'http://localhost:3100',
      timeout: 300_000,
      reuseExistingServer: true,
    },
    {
      command: 'node tests/e2e/make-fake-video.mjs && NEXT_PUBLIC_TEST_MODE=0 npx next build && npx next start -p 3200',
      url: 'http://localhost:3200',
      timeout: 300_000,
      reuseExistingServer: true,
    },
  ],
});
