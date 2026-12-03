import { useEffect, useRef, useState } from 'react';
import type { GrokStatus } from '../../shared/protocol';
import type { Seat } from '../../shared/accounts';
import type { UsageSnapshot } from '../../shared/usage-types';
import { useAccounts } from '../accounts';
import { buildSeats, levelClass, resetLabel, resetStamp, SeatIdentity, shortCountdown, shownPct, useUsageRefresh, chipCountdown, chipState, GROK_NO_LIMIT, GROK_UNCHECKED, pickMain, RESET_PASSED_NOTE, RESET_PASSED_SAID, spokenCountdown, staleNote, useClock, windowPassed, type ChipKind, type RouteNext, type SeatData } from './usageSeats';
import { ClockIcon, RefreshIcon } from './icons';

/**
 * How much each segment says, widest first: full = label · bar · % · reset; mid = label · % (the reset only when amber /
 * red / spent); min = label · %. The header pill does not use these stages: it stays a one-seat summary, and the
 * popover always shows full. `row` remains the "does not fit" result of pickStage.
 */
export type StripStage = 'full' | 'mid' | 'min' | 'row';
const STAGES = ['full', 'mid', 'min'] as const;
export type StripNeeds = Record<(typeof STAGES)[number], number>;

/** Extra room a wider stage needs before it comes back, so a width near a boundary does not flicker between two. */
export const STRIP_SLACK = 16;

/**
 * The widest stage that fits `avail` px. Going back up (to a wider stage than `cur`) asks STRIP_SLACK more than the
 * stage needs; staying or going down asks only the need itself.
 */
export function pickStage(cur: StripStage, avail: number, need: StripNeeds, slack = STRIP_SLACK): StripStage {
  const rank = (s: StripStage) => (s === 'row' ? STAGES.length : STAGES.indexOf(s));
  for (const s of STAGES) {
    if (avail >= need[s] + (rank(s) < rank(cur) ? slack : 0)) return s;
  }
  return 'row';
}

/**
 * The room the strip may take in the top bar: the bar's inner width less everything else on its row — the other
 * in-flow items (☰, the actions) at their width, the session chip at its minimum (it grows into whatever the strip
 * leaves) and the gaps between them, the strip always counted as one item. `own` marks the strip's boxes, which are
 * skipped: the result never depends on where the strip is or how wide it is, so a stage change or the line under the
 * bar coming and going cannot move it (no loop), and a strip that grows (a seat added) is judged against the real room
 * at once. Auto margins (the actions' margin-left) are left out: with the session chip growing they are 0.
 */
export function barRoom(bar: HTMLElement, own: (el: Element) => boolean): number {
  const px = (v: string | undefined) => parseFloat(v ?? '') || 0;
  const cs = getComputedStyle(bar);
  let room = bar.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight);
  let items = 1;
  for (const el of bar.children) {
    if (own(el)) continue;
    const ecs = getComputedStyle(el);
    if (ecs.display === 'none' || ecs.position === 'fixed' || ecs.position === 'absolute') continue;
    items++;
    room -= el.classList.contains('topbar-head') ? px(ecs.minWidth) : el.getBoundingClientRect().width;
  }
  return room - (items - 1) * px(cs.columnGap || cs.gap);
}

/** One seat in the strip. */
export type StripSeg = {
  seat: Seat;
  label: string;
  kind: ChipKind;
  /** Old numbers: the whole seat a step dimmer (muted number and bar), with a clock or a refresh icon. */
  stale: boolean;
  /** 'clock': old numbers, not reset yet (the age follows); 'refresh': past the reset (the value is "리셋됨"). */
  icon: 'clock' | 'refresh' | null;
  /** The bar's fill: the REMAINING % (a battery; spent: 0, on a red track); null: no number (a cooldown, numbers
   *  whose window has reset since), an empty track. */
  bar: number | null;
  /** The remaining "58%", "리셋됨", "소진", "쿨다운", "미확인", "?". */
  value: string;
  /** "2h", "12m" (spent, a cooldown's end), "3일 전" (old numbers: when read), "오래됨"; '' when none. */
  reset: string;
  /** `reset` is said with a "·" before it (spent, a cooldown's end; an old reading's age has the clock instead). */
  dot: boolean;
  /** For the strip's title: an old reading said in full ("C 10% — 3일 전 마지막 턴 기준 값. …"); '' when none. */
  note: string;
  spoken: string;
  current: boolean;
  /** The next turn goes here (and not to the current seat). */
  next: boolean;
  /** Nothing can run here now: spent (0 % left), a live cooldown, or the CLI is logged out — a red pill beside the header chip. */
  blocked: boolean;
};

/**
 * Every seat as a strip segment, in buildSeats order; the numbers and words come from chipState (one seat each). The
 * numbers are what is LEFT (ChatGPT's own "78% 남음"); the colours still follow levelClass (amber ≤20% left, red ≤5%).
 * Aria: "GPT 78퍼센트 남음, 5일 뒤 초기화"; a cooldown only with what is known (its end, when there is one).
 */
export function stripSegs({ seats, current, next, stale, now, label }: {
  seats: SeatData[]; current: Seat | null; next: RouteNext | null; stale: boolean; now: number; label: (s: Seat) => string;
}): StripSeg[] {
  return seats.map((d) => {
    const st = chipState({ seats, current: d.seat, next: null, stale, now, label })!;
    const spent = st.kind === 'spent';
    const cooldown = st.kind === 'cooldown';
    const until = cooldown ? chipCountdown(d.until, now) : '';
    const name = label(d.seat);
    const value = cooldown ? '쿨다운' : st.resetPassed ? '리셋됨' : spent ? '소진' : st.left !== null ? `${st.left}%` : st.text;
    const reset = cooldown ? until : spent ? st.reset : st.left !== null ? (st.stale ? st.ago || '오래됨' : st.reset) : '';
    const said = cooldown ? `쿨다운${until ? ` ${spokenCountdown(until)} 뒤 해제` : ''}`
      : st.resetPassed ? RESET_PASSED_SAID
      : spent ? '소진' : st.left !== null ? `${st.left}퍼센트 남음` : st.text === GROK_UNCHECKED ? `사용 가능, ${GROK_NO_LIMIT}` : st.text === '?' ? '알 수 없음' : st.text;
    const resetSaid = (spent || st.left !== null) && st.reset ? `, ${spokenCountdown(st.reset)} 뒤 초기화` : '';
    const old = st.stale && !st.resetPassed && st.left !== null;
    const note = old ? staleNote(st.ago, d.polled) : '';
    const spoken = `${name} ${said}${resetSaid}${old ? `, ${note.replace('. ', ', ')}` : st.kind === 'estimated' ? ', 추정' : ''}`;
    return {
      seat: d.seat, label: name, kind: st.kind, stale: st.stale || st.kind === 'stale', icon: st.resetPassed ? 'refresh' : old ? 'clock' : null,
      bar: spent ? 0 : cooldown ? null : st.left, value, reset, dot: (spent || cooldown) && !old, spoken,
      note: st.resetPassed ? `${name} — ${RESET_PASSED_NOTE}` : old ? `${name} ${st.left}% — ${note}` : '',
      current: d.seat === current, next: !!next && next.account === d.seat && next.account !== current,
      blocked: spent || cooldown || !!d.loginNeeded,
    };
  });
}

/** The strip's hover title, first line: the numbers are what is left (they read the other way round before). */
const STRIP_TITLE = '계정별 남은 사용량 — 숫자와 막대는 남은 양 · 노랑 20% 이하 · 빨강 5% 이하';

/**
 * The seat the collapsed chip names: the one with the MOST left (of its own tightest window), so the chip says where
 * a turn can still go. A seat with a remaining % beats one with no number (미확인 / ? / 로그인 필요); the larger % wins,
 * then a fresh reading over an old one, then the earlier seat. With no number anywhere, the first seat that is not blocked, else the first.
 */
export function bestSeg(segs: StripSeg[]): StripSeg {
  const numbered = segs.filter((s) => s.bar !== null && !s.blocked);
  // On a tie a fresh reading beats an old one: an old % is only an upper bound of what is left now.
  if (numbered.length > 0) return numbered.reduce((best, s) => (s.bar! > best.bar! || (s.bar === best.bar && best.stale && !s.stale) ? s : best));
  return segs.find((s) => !s.blocked) ?? segs[0]!;
}

/** The seats nothing can run on (spent, cooldown, logged out), minus the one the chip already names: the red pills. */
export function outSegs(segs: StripSeg[], best: StripSeg): StripSeg[] {
  return segs.filter((s) => s.blocked && s.seat !== best.seat);
}

/**
 * What the chip says about the seats nothing can run on: one orange "계정 2개 확인 필요" (R2 2026-11-22 — the 소진 /
 * 쿨다운 / 로그인 split is the popover's job); on a phone "확인 2".
 */
export function outSummary(out: StripSeg[], _login: (s: StripSeg) => boolean, phone: boolean): { key: string; text: string }[] {
  if (out.length === 0) return [];
  return [{ key: 'check', text: phone ? `확인 ${out.length}` : `계정 ${out.length}개 확인 필요` }];
}

/** One seat of the popover, said once: its state, what is left, when it resets, and the few notes worth a line. */
export type LimitRow = {
  s: StripSeg; d: SeatData;
  state: 'use' | 'spent' | 'cooldown' | 'login';
  /** "98%", "소진", "쿨다운", "리셋됨", "미확인", "모름"; '' for 로그인 필요 (the row says it with its button). */
  value: string;
  /** Time to the reset that matters ("4일", "1일 20시간", "47분"); '' when none is known. */
  reset: string;
  /** The exact KST time, for the title. */
  stamp: string;
  /** Lines under the row, only when they change what can run: another window spent or low ("Fable 소진"), old numbers. */
  notes: { text: string; tone: 'warn' | 'muted'; clock?: boolean }[];
};

/** "4일", "1일 20시간", "47분"; '' without a future reset. The popover's one reset wording, under its 리셋까지 column. */
function untilText(at: string | null | undefined, now: number): string {
  const t = at ? shortCountdown(at, now) : '';
  return t === '리셋됨' ? '' : t;
}

/**
 * The popover's rows: every seat once, split into the ones a turn can go to now and the ones it cannot (spent, a
 * cooldown, logged out). The main window's % is shown once; another window gets a note only when it blocks or nearly
 * blocks something (spent or ≤20% left), with its own reset when that differs. The rest stays in 자세히 (the sheet).
 */
export function limitRows({ segs, seats, now, login }: { segs: StripSeg[]; seats: SeatData[]; now: number; login: (d: SeatData) => boolean }): { usable: LimitRow[]; blocked: LimitRow[] } {
  const rows = segs.map((s): LimitRow => {
    const d = seats.find((x) => x.seat === s.seat)!;
    const main = pickMain(d.rows.filter((r) => !(s.stale && windowPassed(r.w, now))));
    const at = d.status === 'cooldown' ? d.until : main?.row.w?.resetsAt;
    const state = login(d) ? 'login' : s.kind === 'cooldown' ? 'cooldown' : s.kind === 'spent' ? 'spent' : 'use';
    const value = state === 'login' ? '' : s.value === '?' ? '모름' : s.value;
    const reset = state === 'login' || s.icon === 'refresh' ? '' : untilText(at, now);
    const notes: LimitRow['notes'] = [];
    if (state === 'use') {
      for (const r of d.rows) {
        if (r === main?.row || !r.w || (s.stale && windowPassed(r.w, now))) continue;
        const rem = shownPct(r.w);
        if (rem === null || levelClass(r.w) === 'ok') continue;
        const own = untilText(r.w.resetsAt, now);
        const when = own && own !== reset ? ` · ${own} 후 리셋` : '';
        notes.push({ text: rem === 0 ? `${r.name} 소진${when}` : `${r.name} ${rem}% 남음${when}`, tone: 'warn' });
      }
      if (s.icon === 'clock') notes.push({ text: s.reset && s.reset !== '오래됨' ? `${s.reset}에 읽은 값` : '오래된 값', tone: 'muted', clock: true });
    }
    return { s, d, state, value, reset, stamp: at ? resetStamp(at) : '', notes };
  });
  const order = { spent: 0, cooldown: 1, login: 2, use: 3 } as const;
  return {
    usable: rows.filter((r) => r.state === 'use'),
    blocked: rows.filter((r) => r.state !== 'use').sort((a, b) => order[a.state] - order[b.state]),
  };
}

/** A usable row with no remaining amount to show: '모름', or a Grok seat without subscription numbers ('미확인'). */
const unknownLeft = (r: LimitRow) => r.value === '모름' || r.value === GROK_UNCHECKED;

/** One popover row: identity · bar · value · 리셋까지, on the shared column grid; a 로그인 button in place of the numbers. */
function LimitRowView({ r, onLogin }: { r: LimitRow; onLogin?: () => void }) {
  const { s, d } = r;
  const title = [r.stamp && (r.state === 'cooldown' ? `${r.stamp} 이후 다시 쓸 수 있음` : `${r.stamp} 리셋`), d.engine === 'gpt' ? 'Hermes와 한도 공유' : '', s.note, d.hint && r.state === 'login' ? d.hint : ''].filter(Boolean).join('\n');
  return (
    <div className={`usage-pop-seat lim-${r.state}${s.current ? ' current' : ''}`} data-testid={`pop-${s.seat}`} {...(title ? { title } : {})}>
      <span className={`usage-seg ${s.kind}${s.stale && s.kind !== 'stale' ? ' stale' : ''}`} data-testid={`seg-${s.seat}`} {...(s.current ? { 'data-current': '' } : {})}>
        <span className="usage-pop-who">
          {s.next && <span className="usage-seg-next" data-testid={`next-${s.seat}`}>→</span>}
          <SeatIdentity d={d} label={s.label} />
        </span>
        {r.state === 'login' ? (
          <span className="usage-pop-login">
            <span className="usage-seg-num">로그인 필요</span>
            {onLogin && <span data-testid={`reauth-${s.seat}`}><button type="button" className="text-btn usage-reauth-btn" onClick={onLogin}>로그인</button></span>}
          </span>
        ) : (
          <>
            <span className="usage-seg-bar" aria-hidden="true"><i style={{ width: `${s.bar ?? 0}%` }} /></span>
            <span className="usage-seg-num">
              {s.icon === 'refresh' && <RefreshIcon className="usage-seg-icon" />}
              {r.value}
            </span>
            <span className="usage-pop-reset">{r.reset}</span>
          </>
        )}
      </span>
      {r.notes.length > 0 && (
        <span className="usage-pop-notes">
          {r.notes.map((n) => <span key={n.text} className={`usage-pop-note ${n.tone}`}>{n.clock && <ClockIcon className="usage-seg-icon" />}{n.text}</span>)}
        </span>
      )}
    </div>
  );
}

/** Shared provider identity, single remaining-capacity bar, and a calm exhausted/login state. */
export function UsageSeatSummary({ s, d, now, login, onLogin }: { s: StripSeg; d: SeatData; now: number; login: boolean; onLogin?: () => void }) {
  const main = pickMain(d.rows.filter((r) => !(s.stale && windowPassed(r.w, now))));
  const at = d.status === 'cooldown' ? d.until : main?.row.w?.resetsAt;
  const reset = at ? resetLabel(at, now) : '';
  const exhausted = s.kind === 'spent' || s.kind === 'cooldown';
  return <span className={`usage-seg ${s.kind}${s.stale && s.kind !== 'stale' ? ' stale' : ''}`} data-testid={`seg-${s.seat}`} {...(s.current ? { 'data-current': '' } : {})}>
    <span className="usage-pop-heading">
      {s.next && <span className="usage-seg-next" data-testid={`next-${s.seat}`}>→</span>}
      <SeatIdentity d={d} label={s.label} />
      <span className={`usage-seg-num${exhausted && !login ? ' usage-exhausted' : ''}`} title={at ? resetStamp(at) : undefined}>
        {s.icon === 'refresh' && !login && <RefreshIcon className="usage-seg-icon" />}
        {login ? '로그인 필요' : s.value}
        {!login && exhausted && reset && <span className="usage-exhausted-reset"> · {reset}</span>}
      </span>
      {login && onLogin && <span data-testid={`reauth-${s.seat}`}><button type="button" className="text-btn usage-reauth-btn" onClick={onLogin}>로그인</button></span>}
    </span>
    {!login && <span className="usage-seg-bar" aria-hidden="true"><i style={{ width: `${s.bar ?? 0}%` }} /></span>}
    {!login && s.icon === 'clock' && <span className="usage-seg-reset usage-seg-age"><ClockIcon className="usage-seg-icon" />{s.reset}</span>}
  </span>;
}

/**
 * One pill in the header for every seat: the tightest remaining amount (tightestSeg). A press opens the seat list
 * (label · bar · remaining % · reset, the same segments as before) under the pill; 자세히 opens the usage sheet.
 * The same pill on a phone — the list is the popover, not a second row of every seat. `phone` and `rowSlot` stay on
 * the props so the header call site is unchanged.
 */
export function UsageStrip({ usage, current, next = null, grok = null, phone = false, open = false, onToggle, now: fixedNow, reauth = [], onReauth, onRefresh, quietAbove = null }: {
  usage: UsageSnapshot | null; current: Seat | null; next?: RouteNext | null; grok?: GrokStatus | null;
  phone?: boolean;
  rowSlot?: HTMLElement | null;
  /** The usage sheet is open (자세히). The pill's own list closes so it does not sit under the sheet. */
  open?: boolean; onToggle: () => void; now?: number;
  /** Seats whose login probe is `no` (authLogin). */
  reauth?: readonly string[];
  onReauth?: (seat: string) => void;
  onRefresh?: () => void;
  /** R4 (the terminal's bar): while the best seat has at least this % left the bar says nothing (사용량 has it all);
   *  below it, one amber chip "Gemini 18% 남음". null = the summary pill as before. */
  quietAbove?: number | null;
}) {
  const now = useClock(fixedNow);
  const { active, label } = useAccounts();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [pop, setPop] = useState(false);
  useUsageRefresh(pop, onRefresh);
  const seats = usage ? buildSeats(usage, active, grok, now) : [];
  // A logged-out seat still needs the pill: with no remaining-% yet there is otherwise nothing to press for 로그인.
  const shown = seats.length > 0 && (!!current || !!next || seats.some((s) => pickMain(s.rows) || s.loginNeeded) || reauth.length > 0);
  /** Seats whose CLI needs a login: the setup probe's list, or the snapshot itself (Gemini without its Google login, Grok after an auth failure). */
  const needsLogin = (d: SeatData) => reauth.includes(d.seat) || !!d.loginNeeded;

  useEffect(() => { if (open) setPop(false); }, [open]);
  useEffect(() => {
    if (!pop) return;
    const onDown = (e: MouseEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setPop(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) setPop(false); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [pop]);

  if (!usage || !shown) return null;
  const snapshotStale = usage.usageMode !== 'cli' && !usage.deckReachable;
  const segs = stripSegs({ seats, current, next, stale: snapshotStale, now, label });
  const sum = bestSeg(segs);
  const out = outSegs(segs, sum);
  const nextSays = next && (next.account !== current || next.asOpus) ? `; 다음 턴 ${label(next.account)}${next.asOpus ? '(Opus)' : ''}` : '';
  const aria = `계정별 남은 사용량: ${segs.map((s) => `${s.current ? '지금 ' : ''}${s.spoken}`).join('; ')}${nextSays}`;
  const title = [STRIP_TITLE, ...segs.map((s) => s.note), next ? `다음 턴: ${label(next.account)}${next.asOpus ? ' · Opus' : ''} — ${next.reason}` : ''].filter(Boolean).join('\n');
  const loginSeg = (x: StripSeg) => needsLogin(seats.find((d) => d.seat === x.seat)!);
  const outSays = outSummary(out, loginSeg, phone);
  // R4 (the terminal's bar): quiet unless the best seat is under quietAbove% or blocked; then one amber chip opens the same seat list.
  const quiet = quietAbove != null;
  const low = quiet && ((sum.bar !== null && sum.bar < quietAbove) || sum.blocked);
  if (quiet && !pop && !low) return null;
  return (
    <div ref={wrapRef} className="usage-strip-wrap" data-summary="">
      {quiet ? (
        <button type="button" className="usage-low-chip" data-testid="usage-low-chip" aria-label={aria} aria-haspopup="true" aria-expanded={pop} aria-controls="usage-strip-pop" data-sheet-return="" title={title} onClick={() => setPop((v) => !v)}>
          <i className="usage-low-dot" aria-hidden="true" />{sum.bar === null ? `${sum.label} ${sum.value}` : `${sum.label} ${Math.round(sum.bar)}% 남음`}
        </button>
      ) : (
        <button
          type="button"
          className={`usage-strip ${sum.kind}${sum.stale && sum.kind !== 'stale' ? ' stale' : ''}${out.length ? ' has-out' : ''}`}
          data-testid="usage-strip"
          aria-label={aria}
          aria-haspopup="true"
          aria-expanded={pop}
          aria-controls="usage-strip-pop"
          data-sheet-return=""
          title={title}
          onClick={() => setPop((v) => !v)}
        >
          <span className="usage-summary" data-testid="usage-summary">
            <span className="usage-seg-who">{sum.label}</span>
            <span className="usage-seg-bar" aria-hidden="true"><i style={{ width: `${sum.bar ?? 0}%` }} /></span>
            <span className="usage-seg-num">
              {sum.icon === 'refresh' && <RefreshIcon className="usage-seg-icon" />}
              {sum.icon === 'clock' && <ClockIcon className="usage-seg-icon" />}
              {sum.value}
            </span>
          </span>
          {outSays.length > 0 && (
            <span className="usage-out" data-testid="usage-out" aria-hidden="true">
              {outSays.map((o) => <span key={o.key} className={`usage-out-word out-${o.key}`} data-testid={`out-${o.key}`}>{o.text}</span>)}
            </span>
          )}
          <span className="usage-strip-caret" aria-hidden="true">{pop ? '▴' : '▾'}</span>
        </button>
      )}
      {pop && (() => {
        const { usable, blocked } = limitRows({ segs, seats, now, login: needsLogin });
        const login = (seat: Seat) => (onReauth ? { onLogin: () => { setPop(false); onReauth(seat); } } : {});
        return (
          <div id="usage-strip-pop" className="usage-strip-pop" role="group" aria-label="계정별 남은 사용량" data-testid="usage-strip-pop">
            <div className="usage-pop-head">
              <p className="usage-pop-say" data-testid="usage-pop-say">{usable.length === 0 ? '지금 쓸 수 있는 곳이 없어요' : usable.length === segs.length ? `${segs.length}곳 모두 쓸 수 있어요` : `${segs.length}곳 중 ${usable.length}곳을 쓸 수 있어요`}{usable.some(unknownLeft) ? ` · ${usable.filter(unknownLeft).length}곳은 남은 양 모름` : ''}</p>
              {usable.length > 0 && <span className="usage-pop-cols" aria-hidden="true"><span>남음</span><span>리셋까지</span></span>}
            </div>
            {usable.length > 0 && <div className="usage-pop-list">{usable.map((r) => <LimitRowView key={r.s.seat} r={r} />)}</div>}
            {blocked.length > 0 && (
              <div className="usage-pop-out" data-testid="usage-pop-out">
                <p className="usage-pop-out-head">못 쓰는 곳 {blocked.length}</p>
                {blocked.map((r) => <LimitRowView key={r.s.seat} r={r} {...login(r.s.seat)} />)}
              </div>
            )}
            <button type="button" className="text-btn usage-strip-more" onClick={onToggle}>주간·Fable·5h 자세히</button>
          </div>
        );
      })()}
    </div>
  );
}
