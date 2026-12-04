import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** 타점 개편 미리보기 전용 (배포 번들과 무관). 사용: npx vite --config vite.trading-preview.config.ts --port 51480 */
export default defineConfig({
  root: 'src/ui',
  define: { __DECK_VERSION__: JSON.stringify('preview'), __NEXUS_DASH_COMMIT__: JSON.stringify('preview') },
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client', 'lightweight-charts'] },
  optimizeDeps: { entries: ['trading-preview/index.html'] },
  server: { host: '127.0.0.1', strictPort: true, open: false },
});
