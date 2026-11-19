/**
 * 개요 HUD pieces (designer 03 `overview-hud.html`, 2026-11-16): the bot rail, the pinned quest and the rest tiles, the loop
 * ring, the 24-hour gauge, the no-incident week, the live feed and the XP bars. Numbers only on the face; the words are
 * behind a tap. Everything drawn comes from props — no motion or figure without a real value behind it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { HubGame } from '../../shared/hub-types';
import type { OwnerShare } from '../../shared/owner-share';
import { HubIcon } from './HubIcons';
import { relTime } from './time';
import { BOT_LOOK, LIVE_SHOWN, UNDO, type BotView, type LiveBot, type TickRow, type XpRow } from './hud';
import { waitWordOf } from './glance';

const P: Record<string, string> = {
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
  xp: 'M12 3l7.5 4.5v9L12 21l-7.5-4.5v-9zM12 8.5l3 1.8v3.4L12 15.5l-3-1.8v-3.4z',
  shield: 'M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6zM9 12l2 2 4-4',
  check: 'M5 12l4 4 10-10',
  x: 'M6 6l12 12M18 6L6 18',
  send: 'M21 3L10 14M21 3l-7 18-4-7-7-4z',
  chev: 'M9 6l6 6-6 6',
  chevD: 'M6 9l6 6 6-6',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  deploy: 'M12 16V4M7 9l5-5 5 5M5 20h14',
  merge: 'M7 4v16M7 8a5 5 0 0 0 5 5h3M17 13a2 2 0 1 0 0 .01',
  key: 'M14 10a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM13 12l7 7M17 16l2-2',
  coin: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9 9.5c0-1.2 1.3-2 3-2s3 .8 3 2-1.3 1.7-3 2-3 .8-3 2 1.3 2 3 2 3-.8 3-2M12 6v1.5M12 16.5V18',
  login: 'M15 4h4v16h-4M10 8l4 4-4 4M14 12H3',
  bot: 'M5 9h14v10H5zM12 5v4M9 13h.01M15 13h.01M9 16h6',
};
export function Ic({ n, size = 16, className }: { n: keyof typeof P; size?: number; className?: string }) {
  return <svg className={`ic${className ? ` ${className}` : ''}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d={P[n]} /></svg>;
}
export const SHARE_ICON: Record<OwnerShare, keyof typeof P> = { 실거래: 'coin', 키: 'key', 로그인: 'login', 삭제: 'trash', 배포: 'deploy', 머지: 'merge' };

/** The bot's own glyph, or the plain bot face for a run no hub bot owns (그록봇). */
export function BotGlyph({ bot, size = 16 }: { bot: BotView['id'] | null; size?: number }) {
  return bot ? <span className="hud-glyph" style={{ color: `var(--hud-bot-${bot})` }}><HubIcon name={BOT_LOOK[bot].icon} size={size} /></span> : <span className="hud-glyph"><Ic n="bot" size={size} /></span>;
}

/* ───────── 상태 스트립 ───────── */

export const RING_WORD: Record<BotView['state'], string> = { down: '장애', wait: '정하실 일', work: '작업 중', warn: '주의', ok: '정상', hold: '쉬는 중' };

/** 1440 cell: what the bot is doing, cut here so the first screen's character count reads what is drawn (the whole line
 * stays in the cell's title and in the 390 sheet). The cells share one budget, so four cells cost no more than two:
 * the 첫 화면 300자 cap holds however many bots work. */
export const LIVE_LINE_MAX = 9;
export const LIVE_LINE_BUDGET = 24;
export const lineMaxOf = (cells: number): number => Math.max(4, Math.min(LIVE_LINE_MAX, Math.floor(LIVE_LINE_BUDGET / Math.max(1, cells))));
export const clipLine = (t: string, max = LIVE_LINE_MAX) => ([...t].length > max ? `${[...t].slice(0, max).join('').trimEnd()}…` : t);

/** 내 답 기다리는 중 · N분째: a button to the card the run stopped for (in place of its line, never a second line). */
function WaitChip({ ask, now, onWait, line }: { ask: NonNullable<LiveBot['ask']>; now: number; onWait: (cardId: string) => void; line?: string }) {
  const word = waitWordOf(ask, now);
  return <button type="button" className="hud-wait" data-testid="hud-wait" data-card={ask.cardId} title={line ? `${line} — 승인 카드로 가기` : '승인 카드로 가기'} onClick={() => onWait(ask.cardId)}>{word}</button>;
}

function LiveCell({ b, clip, now, onWait }: { b: LiveBot; clip: number | null; now: number; onWait: ((cardId: string) => void) | null }) {
  const look = BOT_LOOK[b.id];
  const ask = onWait && b.ask ? b.ask : null;
  return (
    <li className={`hud-bot s-${b.state}${ask ? ' asks' : ''}`} data-bot={b.id} data-ring={b.state} title={`${look.label} · ${RING_WORD[b.state]} · ${ask ? waitWordOf(ask, now) : b.line}`}>
      <span className="av" role="img" aria-label={`${look.label} ${RING_WORD[b.state]}`}><span className="av-core" style={{ color: `var(--hud-bot-${b.id})` }}><HubIcon name={look.icon} size={16} /></span><i className="ring" /></span>
      <span className="bot-txt"><span className="bot-name">{look.label}</span>{ask ? <WaitChip ask={ask} now={now} onWait={onWait!} line={b.line} /> : <span className="bot-line">{clip ? clipLine(b.line, clip) : b.line}</span>}</span>
    </li>
  );
}

/**
 * 지금 일하는 봇 (메뉴 중복 제거, 2026-11-16 P0): no menu — the tabs are the sidebar's (1440) and the tab bar's (390). Only
 * bots at work or needing a look, worst first, four at most, then a 「+N 대기」 chip for the resting ones. Nobody working =
 * no rail. 390 folds it to one 48px line that opens a sheet with every working bot.
 */
export function LiveRail({ live, idle, now = Date.now(), onWait = null }: { live: LiveBot[]; idle: number; now?: number; onWait?: ((cardId: string) => void) | null }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    close.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); opener.current?.focus(); };
  }, [open]);
  if (!live.length) return null;
  const shown = live.slice(0, LIVE_SHOWN), more = live.length - shown.length;
  const waited = live.filter((b) => b.ask).sort((x, y) => x.ask!.since.localeCompare(y.ask!.since))[0];
  return (
    <section className="hud-live" data-testid="hud-live" aria-label="지금 일하는 봇">
      <ul className="hud-bots" data-testid="hud-live-bots">
        {shown.map((b) => <LiveCell key={b.id} b={b} clip={lineMaxOf(shown.length)} now={now} onWait={onWait} />)}
      </ul>
      {(more > 0 || idle > 0) && (
        <span className="hud-live-chips">
          {more > 0 && <span className="hud-live-chip" data-testid="hud-live-more" role="img" aria-label={`${more}곳 더 일하는 중`} title={`더 일하는 봇 · ${live.slice(LIVE_SHOWN).map((b) => BOT_LOOK[b.id].label).join(' · ')}`}>+{more}</span>}
          {idle > 0 && <span className="hud-live-chip idle" data-testid="hud-live-idle">+{idle} 대기</span>}
        </span>
      )}
      {/* 390: the rail folds to one line, so the longest pause gets its own button under it (1440: in its cell) */}
      {onWait && waited && <span className="hud-live-wait"><WaitChip ask={waited.ask!} now={now} onWait={onWait} line={`${BOT_LOOK[waited.id].label} · ${waited.line}`} /></span>}
      <button ref={opener} type="button" className="hud-live-sum" data-testid="hud-live-sum" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <span>일하는 봇 <b className="num">{live.length}</b>{idle > 0 && <> · 대기 <b className="num">{idle}</b></>}</span><Ic n="chev" />
      </button>
      {/* on <body>: the tab bar sits outside the 개요's stacking context and would cover the sheet's foot */}
      {open && createPortal(
        <div className="hud-live-sheet" data-testid="hud-live-sheet">
          <div className="sheet-back" aria-hidden="true" onClick={() => setOpen(false)} />
          <div className="sheet-box" role="dialog" aria-modal="true" aria-labelledby="hud-live-h">
            <p className="sheet-h"><span id="hud-live-h">지금 일하는 봇 <b className="num">{live.length}</b></span><button ref={close} type="button" className="icon-btn" aria-label="닫기" onClick={() => setOpen(false)}><Ic n="x" /></button></p>
            <ul className="sheet-list">{live.map((b) => <LiveCell key={b.id} b={b} clip={null} now={now} onWait={onWait && ((id) => { setOpen(false); onWait(id); })} />)}</ul>
            {idle > 0 && <p className="sheet-idle">쉬는 봇 {idle}곳</p>}
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}

/* ───────── 퀘스트 나머지 ───────── */

export function QuestRest({ rest, open, onToggle }: { rest: { share: OwnerShare; n: number }[]; open: boolean; onToggle: () => void }) {
  const total = rest.reduce((n, t) => n + t.n, 0);
  return (
    <button type="button" className="hud-rest" data-testid="hud-rest" aria-expanded={open} aria-controls="gl-rest-sheet" onClick={onToggle}>
      <span className="rest-h">나머지 <b className="num">{total}</b><Ic n={open ? 'chevD' : 'chev'} /></span>
      <span className="tiles">
        {rest.slice(0, 3).map((t) => (
          <span key={t.share} className={`tile r-${UNDO[t.share].risk}`} data-share={t.share}>
            <Ic n={SHARE_ICON[t.share]} size={20} />
            <span className="tile-row"><span className="k">{t.share}</span><b className="n num">{t.n}</b></span>
          </span>
        ))}
        {rest.length > 3 && <span className="tile r-low"><Ic n="info" size={20} /><span className="tile-row"><span className="k">그 밖</span><b className="n num">{rest.slice(3).reduce((n, t) => n + t.n, 0)}</b></span></span>}
        {total === 0 && <span className="tile-none">더 없어요</span>}
      </span>
    </button>
  );
}

/* ───────── 루프 링 ───────── */

const ARCS = ['M83.66 10.1A70 70 0 0 1 149.9 76.34', 'M149.9 83.66A70 70 0 0 1 83.66 149.9', 'M76.34 149.9A70 70 0 0 1 10.1 83.66', 'M10.1 76.34A70 70 0 0 1 76.34 10.1'];
/** Where each quarter ends (the dot sits at the end of the stage that is moving). */
const ENDS: [number, number][] = [[149.9, 76.34], [83.66, 149.9], [10.1, 83.66], [76.34, 10.1]];

export interface LoopStages { detect: number; fix: number; check: number; ship: number; stalled: number; auto: number; chat: number }

export function LoopRing({ s }: { s: LoopStages }) {
  const stages = [
    { k: '감지', n: s.detect, tone: s.detect ? 'warn' : 'idle' },
    { k: '수정', n: s.fix, tone: s.stalled ? 'warn' : s.fix ? 'on' : 'idle' },
    { k: '검증', n: s.check, tone: s.check ? 'on' : 'idle' },
    { k: '반영', n: s.ship, tone: s.ship ? 'ok' : 'idle' },
  ] as const;
  const cur = s.fix - s.stalled > 0 ? 1 : -1;
  return (
    <div className="hud-zone hud-loop" data-testid="hud-loop">
      <div className="ringbox">
        <svg viewBox="0 0 160 160" aria-hidden="true">
          {ARCS.map((d, i) => <path key={d} d={d} className={`arc t-${stages[i]!.tone}`} />)}
          {cur >= 0 && <circle className="dot" cx={ENDS[cur]![0]} cy={ENDS[cur]![1]} r="5" />}
        </svg>
        <div className="ring-in">
          <b className="big num" data-testid="hud-loop-auto">{s.auto}</b>
          <span className="lab">자동</span>
          {s.chat > 0 && <span className="sub" title="트레이딩·QUANT 채팅에서 정하는 일">탭에서 정함 <b className="num">{s.chat}</b></span>}
        </div>
      </div>
      <ul className="stages">
        {stages.map((st, i) => <li key={st.k} className={`${i === cur ? 'cur ' : ''}t-${st.tone}`} data-stage={st.k}><i />{st.k}<b className="num">{st.n}</b></li>)}
      </ul>
    </div>
  );
}

/* ───────── 24시간 완료 게이지 ───────── */

const CELLS = 54;

export function DoneGauge({ done, moving, stalled }: { done: number; moving: number; stalled: number }) {
  const total = done + moving + stalled;
  // one cell per run while they fit; past 54 the cells keep the share, the numbers stay exact
  const per = total > CELLS ? total / CELLS : 1;
  const nDone = Math.round(done / per), nMv = Math.round(moving / per), nSt = total ? Math.min(CELLS, Math.round(total / per)) - nDone - nMv : 0;
  const cells = [...Array(nDone).fill('d'), ...Array(nMv).fill('mv'), ...Array(Math.max(0, nSt)).fill('st'), ...Array(Math.max(0, CELLS - nDone - nMv - Math.max(0, nSt))).fill('e')] as string[];
  return (
    <div className="hud-zone hud-gauge" data-testid="hud-gauge">
      <p className="zone-h">24시간 완료</p>
      <p className="gauge-v"><b className="big num" data-testid="hud-done">{done}</b><span className="of num">/ {total}</span></p>
      <div className="cells" aria-hidden="true">{cells.map((c, i) => <i key={i} className={c} />)}</div>
      <p className="legend"><span><i className="mv" />진행 <b className="num">{moving}</b></span><span><i className="st" />멈춤 <b className="num">{stalled}</b></span></p>
    </div>
  );
}

/* ───────── 무사고 7일 ───────── */

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
const weekdayOf = (day: string) => WEEKDAY[new Date(`${day}T00:00:00Z`).getUTCDay()] ?? '';

export function StreakChip({ game }: { game: HubGame }) {
  const today = game.last7.at(-1)?.day;
  return (
    <div className="hud-zone hud-streak" data-testid="hud-streak">
      <p className="zone-h">무사고</p>
      <p className="streak-v"><Ic n="shield" size={28} /><b className="big num">{game.streak}</b><span className="u">일</span>{game.best > game.streak && <span className="best">최고 {game.best}</span>}</p>
      <ol className="week" aria-label="최근 7일">
        {game.last7.map((d) => (
          <li key={d.day} className={`day ${d.state}${d.day === today ? ' today' : ''}`} title={`${d.day} ${d.state === 'ok' ? '무사고' : d.state === 'down' ? '장애' : '기록 없음'}`}>
            <i>{d.state === 'ok' ? <Ic n="check" size={12} /> : d.state === 'down' ? <Ic n="x" size={12} /> : null}</i>
            <span>{weekdayOf(d.day)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ───────── 라이브 피드 ───────── */

/** The newest lines (up to four, real runs only); a line that was not there on the last render slides in (240ms), the first
 * render does not. `more` puts 「▸ 자세히」 at the right end of the feed's title line (2026-11-16 P2-1). */
/** 1440 feed vs the first screen's 300-character cap (2026-11-16): a long line is cut (the whole line stays in its title and
 * in 자세히), and the feed takes real rows, newest first, up to four, while their visible characters fit the budget — the
 * rest of the first screen is ~226 characters (live, 2026-11-16), so four long lines would push it past 300 (300 wins,
 * brief P2-1). The list keeps four rows of height on 1440 so a shorter feed never pulls the next section into view. */
export const TICK_WHAT_MAX = 16;
export const TICK_CHAR_BUDGET = 70;
export const clipWhat = (t: string) => ([...t].length > TICK_WHAT_MAX ? `${[...t].slice(0, TICK_WHAT_MAX).join('').trimEnd()}…` : t);
const seenChars = (t: string) => [...t.replace(/\s+/g, '')].length;
export function fitTicks(rows: readonly TickRow[], now: number): TickRow[] {
  const out: TickRow[] = [];
  let used = 0;
  for (const r of rows) {
    const n = seenChars(clipWhat(r.what)) + seenChars(relTime(r.at, now)) + (r.verb !== '끝냄' ? seenChars(r.verb) : 0) + (r.bot ? 0 : seenChars(r.who));
    if (out.length && used + n > TICK_CHAR_BUDGET) break;
    out.push(r); used += n;
  }
  return out;
}
export function LiveTicker({ rows, now, onOpen, more }: { rows: TickRow[]; now: number; onOpen: (r: TickRow) => void; more?: { open: boolean; onToggle: () => void } }) {
  const seen = useRef<Set<string> | null>(null);
  const first = seen.current === null;
  const fresh = new Set(first ? [] : rows.filter((r) => !seen.current!.has(r.key)).map((r) => r.key));
  useEffect(() => { seen.current = new Set([...(seen.current ?? []), ...rows.map((r) => r.key)]); }, [rows]);
  return (
    <section className="hud-ticker" data-testid="hud-ticker" aria-label="라이브">
      <div className="tk-head">
        <span className="live"><i />라이브</span>
        {more && <button type="button" className="tk-more" data-testid="hud-more" aria-expanded={more.open} aria-controls="gl-more" onClick={more.onToggle}><span aria-hidden="true">{more.open ? '▾' : '▸'}</span> 자세히</button>}
      </div>
      {rows.length === 0 ? <p className="tk-none">하루 사이 움직인 봇이 없어요</p> : (
        <ul className="tk-list">
          {fitTicks(rows, now).map((r) => (
            <li key={r.key} className={`tk-row${fresh.has(r.key) ? ' in' : ''}${r.verb === '멈춤' ? ' stalled' : ''}`}>
              <button type="button" onClick={() => onOpen(r)} title={`${r.who} · ${r.what}`} aria-label={`${r.who} ${r.what}`}>
                <BotGlyph bot={r.bot} />
                {!r.bot && <b className="who">{r.who}</b>}
                <span className="what">{clipWhat(r.what)}</span>
                {/* fixed 96px status and time columns (2026-11-16 P2): an empty status cell keeps the lines aligned */}
                <span className={`verb${r.verb === '끝냄' ? '' : r.verb === '멈춤' ? ' st' : ' mv'}`}>{r.verb !== '끝냄' ? r.verb : null}</span>
                <span className="tk-time">{relTime(r.at, now)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** 390 한 줄 티커: the same rows as the feed, one at a time — the next slides up every 4s (240ms); held while hovered or
 * focused, still under reduced motion (the newest line stays). Nothing to show = nothing drawn. */
export const TICK_EVERY_MS = 4000;
export function TickLine({ rows, now, onOpen }: { rows: TickRow[]; now: number; onOpen: (r: TickRow) => void }) {
  const [i, setI] = useState(0);
  const [hold, setHold] = useState(false);
  const n = rows.length;
  useEffect(() => {
    if (n < 2 || hold || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    const t = setInterval(() => setI((x) => (x + 1) % n), TICK_EVERY_MS);
    return () => clearInterval(t);
  }, [n, hold]);
  if (!n) return null;
  const r = rows[i % n]!;
  return (
    <div className="hud-tickline" data-testid="hud-tickline" aria-label="라이브" onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
      <i className="live-dot" aria-hidden="true" />
      <button type="button" key={r.key} className={`tl-row${r.verb === '멈춤' ? ' stalled' : ''}`} onClick={() => onOpen(r)} title={`${r.who} · ${r.what}`} aria-label={`${r.who} ${r.what} ${r.verb}`}>
        <BotGlyph bot={r.bot} />
        <span className="what">{r.what}</span>
        {r.verb !== '끝냄' && <span className={`verb ${r.verb === '멈춤' ? 'st' : 'mv'}`}>{r.verb}</span>}
        <span className="tk-time">{relTime(r.at, now)}</span>
      </button>
    </div>
  );
}

/* ───────── 24시간 XP ───────── */

export const XP_SHOWN = 4;

/** One bar per bot (24-hour XP, longest = full), each row named; Lv and the XP left (hover) only when the server sent a running total. */
export function XpBars({ rows }: { rows: XpRow[] }) {
  const max = Math.max(1, ...rows.map((r) => r.xp));
  const shown = rows.slice(0, XP_SHOWN), etc = rows.slice(XP_SHOWN);
  const prev = useRef<Map<string, number> | null>(null);
  const [up, setUp] = useState<Set<string>>(new Set());
  useEffect(() => {
    const was = prev.current;
    prev.current = new Map(rows.flatMap((r) => (r.level === null ? [] : [[r.key, r.level] as [string, number]])));
    if (!was) return;
    const lv = rows.filter((r) => r.level !== null && was.has(r.key) && r.level > was.get(r.key)!).map((r) => r.key);
    if (!lv.length) return;
    setUp(new Set(lv));
    const t = setTimeout(() => setUp(new Set()), 600);
    return () => clearTimeout(t);
  }, [rows]);
  return (
    <section className="hud-xp" data-testid="hud-xp" aria-label="24시간 XP">
      <p className="xp-h"><Ic n="xp" />24시간 XP</p>
      {rows.length === 0 ? <p className="tk-none">끝낸 일이 생기면 XP가 붙어요</p> : (
        <ul className="xp-list">
          {shown.map((r) => (
            <li key={r.key} className={`xp-row${up.has(r.key) ? ' lvup' : ''}`} data-xp={r.xp}>
              {/* P2-2 (2026-11-16): every row reads the same — icon + name; most runs carry no exact mode id, so a level on a few
                  rows only made the list uneven. The level, when the server sent one, is in the name's hover text. */}
              <span className="nm" title={r.level !== null ? `${r.who} · Lv ${r.level} · 지금까지 완료 ${r.done}건 · 다음 레벨까지 ${r.toNext} XP` : r.who}><BotGlyph bot={r.bot} /><span className="who">{r.who}</span></span>
              <span className="track"><i className="fill" style={{ transform: `scaleX(${r.xp / max})` }} /></span>
              <span className="v num" title={r.toNext !== null ? `다음 레벨까지 ${r.toNext} XP` : undefined}>{r.xp}</span>
            </li>
          ))}
          {etc.length > 0 && <li className="xp-row etc"><span className="nm"><span>그 밖 {etc.length}곳</span></span><span /><span className="v num">{etc.reduce((n, r) => n + r.xp, 0)}</span></li>}
        </ul>
      )}
    </section>
  );
}


/* ───────── 탭 머리 (트레이딩 · QUANT: 같은 문법) ───────── */

/** A tab's head in the 개요's grammar: its bot's ring (the tab's own state, never a spin it did not earn) and the one sentence. */
export function TabHead({ bot, state, children, testid }: { bot: BotView['id']; state: BotView['state']; children: ReactNode; testid?: string }) {
  const look = BOT_LOOK[bot];
  return (
    <header className="hud-tab" data-testid={testid ?? 'hud-tab'} data-ring={state}>
      <span className={`hud-bot s-${state}`} role="img" aria-label={`${look.label} ${RING_WORD[state]}`} title={`${look.label} · ${RING_WORD[state]}`}>
        <span className="av"><span className="av-core" style={{ color: `var(--hud-bot-${bot})` }}><HubIcon name={look.icon} size={20} /></span><i className="ring" /></span>
      </span>
      <div className="hud-tab-say">{children}</div>
    </header>
  );
}

/** An explanation folded behind the info mark: the numbers stay in front, the why is one tap away. */
export function Why({ children, label = '설명 보기', testid }: { children: ReactNode; label?: string; testid?: string }) {
  return (
    <details className="hud-why" data-testid={testid}>
      <summary aria-label={label} title={label}><Ic n="info" size={16} /></summary>
      <p>{children}</p>
    </details>
  );
}
