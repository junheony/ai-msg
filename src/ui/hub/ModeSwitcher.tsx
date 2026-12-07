import { useEffect, useId, useRef, useState } from 'react';
import type { HubStatus } from '../../shared/hub-types';
import { kstDay } from '../../shared/hub-game';
import { CheckMarkIcon, ChevronDownIcon, HubIcon } from './HubIcons';
import { digitFor, modeDef, modeName, shownModes, type HubModeKey } from './modes';
import { tr, useLocale } from '../locale';
import { railDotModes } from './HubRail';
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
  // the rail's dots and this line count one set (R4: a mode on hold or off the rail counted here, not there)
  for (const m of railDotModes(status)) { if (m.state === 'ok') n.ok++; else if (m.state === 'warn') n.warn++; else if (m.state === 'down') n.down++; }
  // R2 (2026-11-22): one pill — the worst state's dot, then only the counts that are not zero; all fine reads 모두 정상
  const tone = !status ? 'unknown' : n.down ? 'bad' : n.warn ? 'warn' : 'ok';
  const parts = [n.ok && `정상 ${n.ok}`, n.warn && `주의 ${n.warn}`, n.down && `장애 ${n.down}`].filter(Boolean);
  const line = !status ? '상태 확인 중' : !n.warn && !n.down ? '모두 정상' : parts.join(' · ');
  const game = status?.game;
  const today = kstDay(Date.now());
  const done = game?.doneByDay?.[today];
  const ended = game?.endedByDay?.[today];
  const streak = game?.streak;
  const streak7 = game?.achievements?.some((a) => a.id === 'streak7' && a.earned);
  const identity = !game ? null
    : typeof done === 'number' && typeof ended === 'number'
      ? `오늘 끝난 작업 ${done}/${ended} · 무장애 ${streak ?? 0}일째`
      : `무장애 ${streak ?? 0}일째`;
  return (
    // 전역 P0 (2026-11-15): one line of words, not three chips — a dot only where something needs a look; the sync time
    // is the line's tooltip, and only a failed sync says so on the line
    <div className="hub-sum-wrap">
    <div className={`hub-sum one pill ${tone}`} role="status" aria-label="상태 요약" title={error ? undefined : fetchedAt ? `${pushOn ? '푸시' : '동기화'} ${hhmmss(fetchedAt)}` : undefined}>
      <i className="hub-sum-dot" aria-hidden="true" />
      <span className="hub-sum-line">{line}</span>
      {(error || !fetchedAt) && <span className="hub-sync" title={error ? `갱신 실패 · ${error}` : undefined}>{error ? `갱신 실패 · ${error}` : '불러오는 중…'}</span>}
    </div>
    {identity && (
      <p className="hub-today" data-testid="hub-today-line">
        {streak7 && <b className="hub-today-hero">7일 무장애</b>}
        <span>{identity}</span>
      </p>
    )}
    </div>
  );
}
