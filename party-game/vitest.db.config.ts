import { defineConfig } from 'vitest/config';

// 資料庫整合測試：需先執行 `npx supabase start`。共用時鐘偏移，所以必須依序執行。
export default defineConfig({
  test: {
    include: ['tests/db/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
