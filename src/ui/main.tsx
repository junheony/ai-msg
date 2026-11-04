/// <reference types="vite/client" />
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import './hub/hub-sections.css';
import { applyPrefs, loadPrefs } from './prefs';
import { pinShell, relaxViewport, watchShell } from './shellFit';
import { watchShortScreen } from './shortScreen';

// Before the first render (no inline script: the CSP forbids it) so a saved theme/font size doesn't flash.
watchShortScreen();
applyPrefs(loadPrefs());
relaxViewport();
pinShell();
watchShell();

createRoot(document.getElementById('root')!).render(<App />);

// PWA: offline shell + Web Push. Production build only (in dev Vite serves changing, unhashed modules).
if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
}
