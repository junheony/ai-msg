import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { nexusNativePlugin } from './nexus-native.vite.ts';

const e2e = process.env.DECK_E2E === '1';
const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [nexusNativePlugin()],
  // NEXUS 대시보드 파일은 제 tsconfig 가 `jsx: preserve`(Next 용)라 — 허브처럼 자동 런타임으로 변환한다(빌드는 plugin-react 가 맡는다).
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: {
    alias: [
      // Production code-splits these views. Tests keep the synchronous components.
      // Match the whole specifier. Vite replaces only the matched span, so a
      // suffix pattern would leave "./" or a directory prefix in front of the absolute path.
      { find: /^(?:.*\/)?lazyViews(?:\.tsx)?$/, replacement: path.join(root, 'src/ui/lazyViews.sync.tsx') },
    ],
  },
  test: {
    environment: 'node',
    include: e2e ? ['tests/e2e/**/*.e2e.test.ts'] : ['src/**/*.test.{ts,tsx}'],
    setupFiles: e2e ? [] : ['src/test/setup.ts'],
    testTimeout: e2e ? 180_000 : 10_000,
    hookTimeout: e2e ? 180_000 : 10_000,
  },
});
