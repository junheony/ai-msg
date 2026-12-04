/// <reference types="vite/client" />
/** 타점 개편 미리보기: 실제 허브 스타일시트를 그대로 읽고, 타점 화면만 예시 자료로 그린다. 읽기 전용 · 서버 호출 없음. */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import '@fontsource-variable/hahmlet/wght.css';
import '../styles.css';
import '../hub/hub-sections.css';
import '../hub/hub-themes.css';
import '../hub/hub-shell.css';
import '../hub/hub-responsive.css';
import '../terminal.css';
import '../hub/hub-brand.css';
import '../hub/hub-nav.css';
import '../hub/overview.css';
import '../hub/lacquer.css';
import '../hub/opsmap.css';
import '../hub/limits.css';
import '../hub/fit25.css';
import '../hub/terminal-chrome.css';
import '../hub/terminal-bubbles.css';
import '../hub/antislop.css';
import '../hub/compact3.css';
import '../hub/cardbuttons.css';
import '../hub/ink.css';
import '../hub/terminal-r2.css';
import '../hub/terminal-r4.css';
import './frame.css';
import { applyPrefs, loadPrefs } from '../prefs';
import { EntryView } from '../hub/entry/EntryView';
import type { EntryApi } from '../hub/entry/api';
import type { SrApi } from '../hub/sr/api';
import { fcvFixture, previewEntries, previewEvents, previewFusion, previewNexus, PREVIEW_NOW, SELECTED, wvpFixture } from './fixtures';

applyPrefs(loadPrefs());
const priceOf = async (sym: string): Promise<number> => (previewEntries().data.find((r) => r.sym === sym && 'price' in r) as { price: number } | undefined)?.price ?? 1;
const api: EntryApi = {
  entries: async () => previewEntries(),
  fcv: async (sym, tf) => fcvFixture(sym, tf, await priceOf(sym)),
  wvp: async (sym) => wvpFixture(sym, await priceOf(sym)),
  cycle: async (sym) => ({ symbol: sym, cycle: null, reason: '없음' }),
  events: async () => previewEvents(),
  fusion: async () => previewFusion(),
};
const srApi: SrApi = { sr: async () => { throw new Error('구간 없음'); }, klines: async () => [] };
const nexus = previewNexus();
const RAIL = ['개요', '트레이딩', '타점', '퀀트', '영상', '블로그'];

function Preview() {
  const [hash, setHash] = useState(location.hash || `#entry=${SELECTED}`);
  useEffect(() => { const f = () => setHash(location.hash || `#entry=${SELECTED}`); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return (
    <div className="tp-frame">
      <nav className="tp-rail" aria-label="미리보기 사이드바 (자리 표시)">{RAIL.map((n) => <span key={n} className={n === '타점' ? 'on' : undefined}>{n}</span>)}</nav>
      <main className="hub-page" data-mode="trading" data-testid="hub-mode-trading">
        <header className="ph"><h1>트레이딩</h1></header>
        <EntryView api={api} srApi={srApi} nexus={nexus} now={PREVIEW_NOW} hash={hash} />
      </main>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<Preview />);
