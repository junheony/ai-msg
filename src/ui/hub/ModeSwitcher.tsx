import { useEffect, useId, useRef, useState } from 'react';
import type { HubStatus } from '../../shared/hub-types';
import { CheckMarkIcon, ChevronDownIcon, HubIcon } from './HubIcons';
import { digitFor, modeDef, modeName, shownModes, type HubModeKey } from './modes';
import { tr, useLocale } from '../locale';
import { hhmmss } from './time';

/** The top-left mode title: a button showing the current mode, a dropdown listing all ten with ⌘1–9·0 hints (the rail is the other way). */
export function ModeSwitcher({ mode, onChange, mac, phone, onOpenChange }: { mode: HubModeKey; onChange: (m: HubModeKey) => void; mac: boolean; phone: boolean; onOpenChange?: (open: boolean) => void }) {
  useLocale();
  const modes = shownModes();
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const current = modeDef(mode);
  const kbd = (n: number) => (mac ? `⌘${n}` : `Ctrl+${n}`);
  const show = (o: boolean) => { setOpen(o); onOpenChange?.(o); if (o) setCursor(Math.max(0, modes.findIndex((m) => m.id === mode))); };
  const pick = (m: HubModeKey) => { show(false); onChange(m); btn.current?.focus(); };
  // A mode picked elsewhere while the menu is open (⌘n, the rail) closes it too.
  const shownFor = useRef(mode);
  useEffect(() => {
    if (open && shownFor.current !== mode) { show(false); btn.current?.focus(); }
    shownFor.current = mode;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) show(false); };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (!open) return;
    (wrap.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]')[cursor])?.focus();
  }, [open, cursor]);
  const onMenuKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); show(false); btn.current?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => (c + 1) % modes.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => (c - 1 + modes.length) % modes.length); }
    else if (e.key === 'Home') { e.preventDefault(); setCursor(0); }
    else if (e.key === 'End') { e.preventDefault(); setCursor(modes.length - 1); }
    else if (e.key === 'Tab') show(false);
  };
  return (
    <div ref={wrap} className="hub-switch-wrap">
      <button ref={btn} type="button" className={`hub-switch${mode !== 'msg' ? ' hub-on' : ''}`} data-mode={mode} aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} aria-label={`${tr('모드')}: ${modeName(current)}`} title={tr('모드 전환')}
        onClick={() => show(!open)} onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); show(true); } }}>
        <span className="hub-switch-icon"><HubIcon name={current.icon} /></span>
        {!phone && <span className="hub-switch-label">{modeName(current)}</span>}
        <ChevronDownIcon />
      </button>
      {open && (
        <div id={menuId} className="hub-menu" role="menu" aria-label={tr('모드')} onKeyDown={onMenuKey}>
          <div className="hub-menu-head">{tr('모드')}</div>
          {modes.map((m, i) => (
            <button key={m.id} type="button" role="menuitemradio" aria-checked={m.id === mode} className={`hub-mi${m.id === mode ? ' on' : ''}`} data-mode={m.id} tabIndex={i === cursor ? 0 : -1}
              onClick={() => pick(m.id)} onMouseEnter={() => setCursor(i)}>
              <span className="hub-mi-icon"><HubIcon name={m.icon} /></span>
              <span className="hub-mi-label">{modeName(m)}</span>
              {digitFor(m.id) !== null && <kbd className="hub-kbd">{kbd(digitFor(m.id)!)}</kbd>}
              <span className="hub-mi-check"><CheckMarkIcon /></span>
            </button>
          ))}
          <div className="hub-menu-foot">{mac ? '⌘1–9·0' : 'Ctrl+1–9·0'} {tr('로 전환 (메뉴가 열린 동안, 터미널 밖에서) · 왼쪽 레일로도 이동')}</div>
        </div>
      )}
    </div>
  );
}

/** 정상 / 주의 / 장애 counts and the last sync time, for the header (desktop) while the hub is showing. */
export function HubSummary({ status, fetchedAt, error, pushOn }: { status: HubStatus | null; fetchedAt: number | null; error: string | null; pushOn?: boolean }) {
  const n = { ok: 0, warn: 0, down: 0 };
  // before the first answer the counts are unknown, not zero
  const c = (v: number) => (status ? v : '—');
  for (const m of status?.modes ?? []) { if (m.state === 'ok') n.ok++; else if (m.state === 'warn') n.warn++; else if (m.state === 'down') n.down++; }
  return (
    // 전역 P0 (2026-11-15): one line of words, not three chips — a dot only where something needs a look; the sync time
    // is the line's tooltip, and only a failed sync says so on the line
    <div className="hub-sum one" role="status" aria-label="상태 요약" title={error ? undefined : fetchedAt ? `${pushOn ? '푸시' : '동기화'} ${hhmmss(fetchedAt)}` : undefined}>
      <span className="hub-sum-line">
        정상 {c(n.ok)}
        <span className={`hub-sum-n${n.warn ? ' warn' : ''}`}> · {n.warn ? <i /> : null}주의 {c(n.warn)}</span>
        <span className={`hub-sum-n${n.down ? ' bad' : ''}`}> · {n.down ? <i /> : null}장애 {c(n.down)}</span>
      </span>
      {(error || !fetchedAt) && <span className="hub-sync" title={error ? `갱신 실패 · ${error}` : undefined}>{error ? `갱신 실패 · ${error}` : '불러오는 중…'}</span>}
    </div>
  );
}
