import type { NextConfig } from 'next';
import { fileURLToPath } from 'node:url';

// 本專案位於 repo 子目錄 party-game/，明確指定根目錄以免抓到上層的 lockfile
const root = fileURLToPath(new URL('.', import.meta.url));

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // 相機只給本站；方向感測需允許 self
  { key: 'Permissions-Policy', value: 'camera=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self), microphone=()' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // 測試時可用不同輸出目錄同時保留兩種建置（例如測試模式與正式模式）
  distDir: process.env.NEXT_DIST_DIR || '.next',
  turbopack: { root },
  outputFileTracingRoot: root,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
