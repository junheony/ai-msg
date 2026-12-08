import { Fragment, useEffect, useRef, useState } from 'react';
import type { HubStatus } from '../../shared/hub-types';
import { HubIcon } from './HubIcons';
import { digitFor, modeName, modeShort, serverModeId, shownModes, STATE_LABEL, stateClass, type HubModeKey } from './modes';
import { HUB_MODE_IDS, type HubModeId } from '../../shared/hub-types';
import { isLive, ringStateOf, type RingState } from './hud';
import { liveOf, useLive } from './liveRings';
import { tr, useLocale } from '../locale';
import { useAttentionCount } from './attnBadge';

/** Sets data-more-l / data-more-r on a sideways-scrolling rail while tabs hide past that edge (1px slack for rounding). */
export function markRailEdges(el: HTMLElement): void {
  const max = el.scrollWidth - el.clientWidth;
  el.toggleAttribute('data-more-l', max > 1 && el.scrollLeft > 1);
  el.toggleAttribute('data-more-r', max > 1 && el.scrollLeft < max - 1);
  // the column rail on a short (landscape) window scrolls too: the same cue at its top and bottom
  const maxY = el.scrollHeight - el.clientHeight;
  el.toggleAttribute('data-more-t', maxY > 1 && el.scrollTop > 1);
  el.toggleAttribute('data-more-b', maxY > 1 && el.scrollTop < maxY - 1);
}

/**
 * The fixed mode rail: the first child of `.body` in every mode (the terminal included), so navigation never moves.
 * Desktop: a 64px column on the left. Phone (CSS): a bottom tab bar. Each entry carries the mode's state as a dot plus
 * the state word in its accessible name. From 1280px (CSS) it widens into a labelled sidebar, and the group headings
 * below show: the order is the ⌘n order, so each group is a contiguous run of it.
 */
/** The status entry behind a rail tab's dot: none for the tabs without one, or for a mode on hold (보류 reads dim, no dot). */
function dotModeOf(id: HubModeKey, status: HubStatus | null) {
  return id === 'home' || id === 'research' || id === 'design' || id === 'wiki' || id === 'products' ? null : status?.modes.find((x) => x.id === id) ?? null;
}

/** 터미널 R4 (2026-11-23): the modes whose dot the rail shows — the header's 정상 / 주의 / 장애 counts this same set. */
export function railDotModes(status: HubStatus | null, only?: readonly string[]): HubStatus['modes'] {
  return shownModes().filter((m) => !only || only.includes(m.id)).map((m) => dotModeOf(m.id, status)).filter((x): x is NonNullable<typeof x> => !!x && !x.paused);
}

const GROUP: Partial<Record<HubModeKey, string>> = { home: '작업 공간', quant: '운영과 제작', research: '읽을거리' };

/** R4 (2026-11-23): under 1600px the terminal's rail is 64px of icons; this toggle (kept per browser) widens it. */
const RAIL_WIDE_KEY = 'msg.rail.wide';
function useRailWide(): [boolean, () => void] {
  const [wide, setWide] = useState(() => { try { return localStorage.getItem(RAIL_WIDE_KEY) === '1'; } catch { return false; } });
  useEffect(() => {
    document.documentElement.toggleAttribute('data-rail-wide', wide);
    try { localStorage.setItem(RAIL_WIDE_KEY, wide ? '1' : '0'); } catch { /* private mode */ }
  }, [wide]);
  return [wide, () => setWide((w) => !w)];
}

export function HubRail({ mode, status, onChange, mac, only }: { mode: HubModeKey; status: HubStatus | null; onChange: (m: HubModeKey) => void; mac: boolean; /** 손님: show these tabs only (the server enforces the same list). */ only?: readonly string[] }) {
  const nav = useRef<HTMLElement>(null);
  const [wide, toggleWide] = useRailWide();
  useLocale();
  // the 개요's live counts (작업 중 / 정하실 일): the ring the bot rail used to carry sits on the tab icon now (2026-11-16)
  useLive();
  // 확인 필요's badge: the length of the one list HubView built (attnBadge.ts); null or 0 = no badge
  const attn = useAttentionCount();
  // The phone tab bar scrolls sideways: keep the current mode's tab in view when the mode changes (⌘n, the switcher).
  // After the new tab's first frame: called during the commit, it forced the whole new page's layout before paint.
  useEffect(() => {
    let t = 0;
    const raf = requestAnimationFrame(() => { t = window.setTimeout(() => nav.current?.querySelector<HTMLElement>('.rail-btn.on')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })); });
    return () => { cancelAnimationFrame(raf); clearTimeout(t); };
  }, [mode]);
  // More tabs past an edge (data-more-l / data-more-r): the CSS edge fade for browsers without scroll-driven animations.
  useEffect(() => {
    const el = nav.current;
    if (!el) return;
    const sync = () => markRailEdges(el);
    sync();
    el.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    return () => { el.removeEventListener('scroll', sync); window.removeEventListener('resize', sync); };
  }, []);
  return (
    <>
    <nav ref={nav} className="rail" aria-label={tr('모드')} data-testid="hub-rail">
      {shownModes().map((m, i) => {
        if (only && !only.includes(m.id)) return null;
        const on = m.id === mode;
        const sm = dotModeOf(m.id, status);
        const st = sm?.state ?? null;
        // a mode the owner put on hold (보류) reads dim, no state dot (owner, 2026-11-11)
        const held = !!sm?.paused;
        const digit = digitFor(m.id);
        const bot = (HUB_MODE_IDS as readonly string[]).includes(serverModeId(m.id)) ? serverModeId(m.id) as HubModeId : null;
        const live = liveOf(bot);
        const ring: RingState | null = bot ? ringStateOf(status?.modes.find((x) => x.id === bot), live.work, live.wait) : null;
        const waitOn = ring === 'wait' && isLive(ring) && !held;
        const ringWord = waitOn ? `${tr('정하실 일')} ${live.wait}건` : null;
        const badge = m.id === 'attn' && attn ? attn : null;
        return (
          <Fragment key={m.id}>
          {GROUP[m.id] && <span className="rail-group" aria-hidden="true">{tr(GROUP[m.id]!)}</span>}
          <button type="button" className={`rail-btn${on ? ' on' : ''}${held ? ' held' : ''}`} aria-current={on ? 'page' : undefined} data-mode={m.id}
            aria-label={[modeName(m), held ? tr('보류') : st ? STATE_LABEL[st] : null, ringWord, badge ? `${badge}건` : null].filter(Boolean).join(' · ')} title={waitOn ? ringWord! : (digit === null ? modeName(m) : `${modeName(m)} (${mac ? '⌘' : 'Ctrl+'}${digit})`)} onClick={() => onChange(m.id)}>
            <span className="rail-ico" data-ring={waitOn ? 'wait' : undefined}><HubIcon name={m.icon} size={18} />{st && !held && <i className={`hub-dot ${stateClass(st)}`} />}</span>
            <span className="rail-label">{modeShort(m)}{held && <span className="rail-held">{tr('보류')}</span>}</span>
            {badge && <span className="rail-badge num" data-testid="attn-badge" aria-hidden="true">{badge > 99 ? '99+' : badge}</span>}
          </button>
          </Fragment>
        );
      })}
      <span className="rail-sp" />
      <button type="button" className="rail-btn rail-wide-toggle" aria-pressed={wide} aria-label={wide ? tr('메뉴 접기') : tr('메뉴 펼치기')} title={wide ? tr('메뉴 접기') : tr('메뉴 펼치기')} onClick={toggleWide}>
        <span className="rail-ico"><svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2" /><path d="M6 2.5v11" />{wide ? <path d="m10.5 6.5-1.5 1.5 1.5 1.5" /> : <path d="m9 6.5 1.5 1.5L9 9.5" />}</svg></span>
        <span className="rail-label">{wide ? tr('접기') : tr('펼치기')}</span>
      </button>
      <details className="rail-legend" data-testid="rail-legend">
        <summary aria-label="레일 표시 설명">?</summary>
        <div className="rail-legend-pop" role="note">
          <p><i className="rail-leg-dot ok" aria-hidden="true" /> 정상 · <i className="rail-leg-dot warn" aria-hidden="true" /> 주의 · <i className="rail-leg-dot down" aria-hidden="true" /> 장애</p>
          <p>고리 · 정하실 일</p>
        </div>
      </details>
    </nav>
    {/* the settings avatar (the terminal's Sidebar portals it here on a desktop): fixed under the rail, out of its scroll */}
    <div className="rail-foot" data-rail-foot="" />
    </>
  );
}
