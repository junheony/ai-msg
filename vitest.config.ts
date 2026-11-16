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
    // 대시보드 소스가 release/deps 의 react 를 따로 끌어오면 훅이 깨진다 — 빌드(vite.config.ts)와 같은 단일 React.
    dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client', 'lightweight-charts'],
    alias: [
      // Production code-splits these views. Tests keep the synchronous components.
      // Match the whole specifier. Vite replaces only the matched span, so a
      // suffix pattern would leave "./" or a directory prefix in front of the absolute path.
      { find: /^(?:.*\/)?lazyViews(?:\.tsx)?$/, replacement: path.join(root, 'src/ui/lazyViews.sync.tsx') },
    ],
  },
  test: {
    environment: 'node',
    // 여러 동시 잡이 공유하는 호스트에서 과도한 병렬도는 UI 1초 대기(waitFor)를 실패시킨다 — 기본은 1 worker.
    // 개발자는 CLI `--maxWorkers=N` 으로 바꿀 수 있다.
    maxWorkers: 1,
    include: e2e ? ['tests/e2e/**/*.e2e.test.ts'] : ['src/**/*.test.{ts,tsx}'],
    globalSetup: e2e ? [] : ['src/test/waitForInstall.ts'],
    setupFiles: e2e ? [] : ['src/test/setup.ts'],
    testTimeout: e2e ? 180_000 : 30_000,
    hookTimeout: e2e ? 180_000 : 30_000,
  },
});
