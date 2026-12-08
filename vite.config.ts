import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { keepOldAssets } from './src/build/keepOldAssets.ts';
import { noGrayPlugin } from './src/build/noGray.ts';
import { NEXUS_CHUNK_GROUPS, nexusCssPlugin, nexusDashCommit, nexusDashDir, nexusNativePlugin } from './nexus-native.vite.ts';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
// NEXUS 대시보드 소스(배포본)가 허브 번들에 그대로 들어간다 — nexus-native.vite.ts 참고.
const nexusDash = nexusDashDir();

export default defineConfig({
  root: 'src/ui',
  define: { __DECK_VERSION__: JSON.stringify(version), __NEXUS_DASH_COMMIT__: JSON.stringify(nexusDashCommit(nexusDash)) },
  // keepOldAssets: 재배포 뒤에도 열린 탭이 옛 chunk 를 받을 수 있게 7일 남긴다(emptyOutDir 을 대신 맡음).
  plugins: [nexusNativePlugin(), react(), noGrayPlugin({ dashDir: nexusDash }), keepOldAssets()],
  css: { postcss: { plugins: [nexusCssPlugin()] } },
  // 대시보드 node_modules 의 react/lightweight-charts 가 아니라 허브 것 하나만 — 두 React 는 훅이 깨진다.
  resolve: { dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client', 'lightweight-charts'] },
  build: {
    outDir: '../../dist/ui',
    // 비우지 않는다 — 옛 해시 chunk 는 keepOldAssets 가 유예 뒤에 지운다.
    emptyOutDir: false,
    // The CSP has no font-src data: — KaTeX fonts must stay files, never inlined.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf)$/.test(file) ? false : undefined),
    // React and the other deps (mostly react-markdown + remark-gfm) as separate chunks, each under the 500 kB warning.
    rolldownOptions: {
      // Pages: the React shell (index.html) and the small plain-TS status page served at /mini (mini.html).
      input: {
        main: fileURLToPath(new URL('./src/ui/index.html', import.meta.url)),
        mini: fileURLToPath(new URL('./src/ui/mini.html', import.meta.url)),
        // The 게임 스튜디오 alone, for scripts/studio-preview.ts (never linked from the shell).
        studio: fileURLToPath(new URL('./src/ui/game-studio.html', import.meta.url)),
      },
      output: {
        codeSplitting: {
          groups: [
            // NEXUS 대시보드 의존성(recharts · d3 · 그 밖) — 허브 vendor 와 섞이지 않게 먼저 집는다.
            ...NEXUS_CHUNK_GROUPS,
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            // lightweight-charts is dynamically imported by the Trading room's replay chart; its own chunk keeps it out of vendor.
            { name: 'charts', test: /node_modules[\\/]lightweight-charts[\\/]/ },
            // highlight.js, KaTeX and the math/highlight plugins are lazy (src/ui/mdEnhance.ts): left out so they stay out of the first load.
            { name: 'vendor', test: /node_modules[\\/](?!(highlight\.js|lowlight|katex|rehype-highlight|rehype-katex|remark-math|mdast-util-math|micromark-extension-math)[\\/])/ },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:9320',
      '^/lab(/|$)': 'http://127.0.0.1:9320',
      // The socket is `/ws`. A prefix match also swallowed `src/ui/ws.ts` (the module URL `/ws.ts`)
      // and the page never mounted. Only the endpoint itself is proxied.
      '/ws': {
        target: 'ws://127.0.0.1:9320',
        ws: true,
        bypass(req) {
          const url = req.url ?? '';
          if (url === '/ws' || url.startsWith('/ws?')) return;
          return url;
        },
      },
    },
  },
});
