/// <reference types="vite/client" />
import { createRoot } from 'react-dom/client';
import { App } from './App';
// BRIEF18: the product face, split by glyph range so a page downloads only the Hangul it shows.
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import '@fontsource-variable/hahmlet/wght.css';
import './styles.css';
import './hub/hub-sections.css';
import './hub/hub-themes.css';
// BRIEF9: the shared hub skeleton and the terminal, after every tab's own sheet so their overrides win at equal specificity.
import './hub/hub-shell.css';
// BRIEF13: the page as a size container (cover screen, duo, unfolded inner screen) — after the shell, before the terminal.
import './hub/hub-responsive.css';
import './terminal.css';
// BRIEF16/18: the brand layer (type, depth); BRIEF19: the shared frame and the 개요 briefing — last, over every sheet.
import './hub/hub-brand.css';
import './hub/hub-nav.css';
import './hub/overview.css';
import './hub/lacquer.css';
// BRIEF23: the 개요's 운영 고리 (the ops map), after the lacquer it is inlaid into.
import './hub/opsmap.css';
// BRIEF22: the usage chip and its popover, said once — after the lacquer.
import './hub/limits.css';
// BRIEF25: rotation and short windows (rail, terminal bar, landscape phone) — last, over every sheet.
import './hub/fit25.css';
// The terminal inside the hub frame: the icon rail beside the session list, thin themed scrollbars.
import './hub/terminal-chrome.css';
import './hub/terminal-bubbles.css';
// ANTI-SLOP pass (2026-11-09): removals and the one-thing-first weights, last of all (see the file's header).
import './hub/antislop.css';
// 개요 세 칸 촘촘하게 + 두 줄 말줄임 (2026-11-10), after the anti-slop pass.
import './hub/compact3.css';
import './hub/cardbuttons.css';
// 관제 잉크 (전역 P0 2026-11-15): one dark ink, one primary button, sans titles — last, so its tokens win
import './hub/ink.css';
import './hub/terminal-r2.css';
import './hub/terminal-r4.css';
import './hub/nogray.css';
import './hub/terminal-v2.css';
import { applyPrefs, loadPrefs } from './prefs';
import { pinShell, relaxViewport, watchShell } from './shellFit';
import { watchShortScreen } from './shortScreen';
import { installChunkReload } from './chunkReload';

// Before the first render (no inline script: the CSP forbids it) so a saved theme/font size doesn't flash.
watchShortScreen();
applyPrefs(loadPrefs());
// 시스템 테마 follows the OS live; the hub theme falls back to classic while that is light, so re-apply on a flip.
if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => applyPrefs(loadPrefs()));
// 재배포 뒤 낡은 chunk 를 못 받으면 한 번만 새로 읽는다(chunkReload.ts).
installChunkReload();
relaxViewport();
pinShell();
watchShell();

createRoot(document.getElementById('root')!).render(<App />);

// PWA: offline shell + Web Push. Production build only (in dev Vite serves changing, unhashed modules).
if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
}
