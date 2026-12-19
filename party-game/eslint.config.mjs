import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // 測試檔大量處理未型別化的 JSON 快照
    files: ['tests/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  globalIgnores(['.next/**', '.next-test/**', 'tests/e2e/.output/**', 'out/**', 'next-env.d.ts', 'supabase/**', 'test-results/**', 'playwright-report/**']),
]);
