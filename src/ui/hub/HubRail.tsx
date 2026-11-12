import { Fragment, useEffect, useRef } from 'react';
import type { HubStatus } from '../../shared/hub-types';
import { HubIcon } from './HubIcons';
import { modeDigit, modeName, modeShort, shownModes, STATE_LABEL, stateClass, type HubModeKey } from './modes';
import { tr, useLocale } from '../locale';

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
const GROUP: Partial<Record<HubModeKey, string>> = { home: '작업 공간', nexus: '운영과 제작', research: '읽을거리' };

export function HubRail({ mode, status, onChange, mac, only }: { mode: HubModeKey; status: HubStatus | null; onChange: (m: HubModeKey) => void; mac: boolean; /** 손님: show these tabs only (the server enforces the same list). */ only?: readonly string[] }) {
  const nav = useRef<HTMLElement>(null);
  useLocale();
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
    <nav ref={nav} className="rail" aria-label={tr('모드')} data-testid="hub-rail">
      {shownModes().map((m, i) => {
        if (only && !only.includes(m.id)) return null;
        const on = m.id === mode;
        const sm = m.id === 'home' || m.id === 'research' || m.id === 'design' ? null : status?.modes.find((x) => x.id === m.id) ?? null;
        const st = sm?.state ?? null;
        // a mode the owner put on hold (보류) reads dim, no state dot (owner, 2026-11-11)
        const held = !!sm?.paused;
        const digit = modeDigit(i);
        return (
          <Fragment key={m.id}>
          {GROUP[m.id] && <span className="rail-group" aria-hidden="true">{tr(GROUP[m.id]!)}</span>}
          <button type="button" className={`rail-btn${on ? ' on' : ''}${held ? ' held' : ''}`} aria-current={on ? 'page' : undefined} data-mode={m.id}
            aria-label={held ? `${modeName(m)} · ${tr('보류')}` : st ? `${modeName(m)} · ${STATE_LABEL[st]}` : modeName(m)} title={digit === null ? modeName(m) : `${modeName(m)} (${mac ? '⌘' : 'Ctrl+'}${digit})`} onClick={() => onChange(m.id)}>
            <span className="rail-ico"><HubIcon name={m.icon} size={18} />{st && !held && <i className={`hub-dot ${stateClass(st)}`} />}</span>
            <span className="rail-label">{modeShort(m)}{held && <span className="rail-held">{tr('보류')}</span>}</span>
          </button>
          </Fragment>
        );
      })}
      <span className="rail-sp" />
    </nav>
  );
}
