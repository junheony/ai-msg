import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { HubGame, HubMode, HubModeId } from '../../shared/hub-types';
import { isTechnical, plain } from './plain';
import { relTime, spanText } from './time';
import type { DecideHeld } from './briefing';
import { humanize, modeLabel } from './briefing';
import { CtlConfirm } from './controls/Confirm';
import type { ControlsFeed } from './controls/useControls';
import { onCtlRestarting, RESTARTING_TEXT } from './controls/api';
import type { ControlsState, RunItem } from './controls/types';
import { firstShareOf, flowOf, GLANCE_PAST_SHOWN, glanceHeadline, loopHealthOf, ownerDecisionsOf, resultsOf, tgSyncOf, waitWordOf, type AutoRow, type FlowChip, type FlowRow, type OwnerDecide, type PastDecide, type ResultGroup } from './glance';
import { BOT_LOOK, botsOf, LIVE_SHOWN, liveBotsOf, primaryOf, questRestOf, RISK_WORD, tickerOf, topicOf, UNDO, type TickRow } from './hud';
import { DoneGauge, LiveRail, Ic, LiveTicker, TickLine, LoopRing, QuestRest, SHARE_ICON, StreakChip, BotGlyph } from './HudParts';
import { hubModeOf } from '../../shared/run-hub-mode';
import { consequenceOf, type Consequence } from '../../shared/consequence';
import { autoDoneOf, tallyOf } from '../../shared/health-view';
import './glance.css';
import './hud.css';
import { publishLive } from './liveRings';

/** The 390 layout (hud.css max-width 760px): 시키기 moves into the top head line. */
const PHONE_Q = '(max-width: 760px)';
const phoneMq = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(PHONE_Q) : null);
function usePhone(): boolean {
  const [on, setOn] = useState(() => !!phoneMq()?.matches);
  useEffect(() => {
    const mq = phoneMq();
    if (!mq?.addEventListener) return;
    const f = () => setOn(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  return on;
}

/** Rows shown in 진행 중 before the fold. */
const MOVING_SHOWN = 3;

const errText = (err: unknown, what: string): string => {
  const m = err instanceof Error ? err.message : '';
  return m && !isTechnical(m) ? `${what} · ${plain(m)}` : what;
};

/** The asking bot as the card's meta names it (터미널, 영상…). */
const askBotOf = (d: OwnerDecide): HubModeId => hubModeOf(d.item.mode) ?? 'msg';
/** X 팁 2026-11-16 "Show the consequence, not the permission": what 승인 changes, its scope, and the undo (shared/consequence.ts). */
const thenOf = (d: OwnerDecide): Consequence => consequenceOf(d.item, d.share, { branch: d.branch, who: BOT_LOOK[askBotOf(d)].label });

/** 진행 줄 칩: the HUD's own state colours — danger for stuck, warn for waiting on the owner (the risk chips'), the live accent.
 *  The hover title says why (방금 바뀜: when). */
const FLOW_CHIP: Record<FlowChip, { tone: string; why: string }> = {
  막힘: { tone: 'r-high', why: '사용 한도에 걸린 뒤 30분 넘게 그대로예요' },
  '승인 기다림': { tone: 'r-mid', why: '위 정하실 일에 이 작업의 요청이 있어요' },
  '방금 바뀜': { tone: 'r-now', why: '5분 안에 기록이 바뀌었어요' },
};

type Ask =
  | { kind: 'approve'; d: OwnerDecide }
  | { kind: 'rerun'; r: FlowRow }
  | { kind: 'stop'; r: FlowRow };

/**
 * 한눈에 (owner 2026-11-15 04:33 "좀 모아서 줘봐 msg 메인에 줘봐 그리고 바로바로 눌러서 시킬 수 있게"): one sentence, the
 * owner's decisions right under it, then what finished, what is moving or stuck, and the merge loop — every button on the
 * row it acts on. Without controls (a tailnet guest, an older server) it reads the same and shows no buttons.
 */
export function Glance({ st, feed, runs, now, held, onHold, onUnhold, onReport, onNext, onOpenInbox, modes = [], game = null, onOpenMode, stamp = null, sayOf, board = null, lean = false }: {
  st: ControlsState | null; feed: ControlsFeed | null; runs: RunItem[] | null; now: number;
  /** 경보판 (overviewBoard): the sentence from the board's tiles and this list's 정하실 일 count (board.ts verdictOf). */
  sayOf?: (decide: number | null) => string;
  /** 경보판: drawn right under the decisions and the server line. */
  board?: ReactNode;
  /** 경보판: no live rail, rings, gauges or XP on the first screen (the board says the same in fewer marks). */
  lean?: boolean;
  /** HUD (2026-11-16): the nine bot rings, the no-incident week, and where a bot's avatar opens. */
  modes?: readonly HubMode[]; game?: HubGame | null; onOpenMode?: (mode: string) => void;
  /** The time of the read and the refresh, right of the conclusion (designer 2026-11-16: no date line above). */
  stamp?: ReactNode;
  held: DecideHeld; onHold: (id: string) => void; onUnhold: () => void;
  onReport: (runId: string) => void; onNext: ((runId: string) => void) | null; onOpenInbox: () => void;
}) {
  const api = feed?.api ?? null;
  const decide = useMemo(() => ownerDecisionsOf(st, held), [st, held]);
  const tg = useMemo(() => tgSyncOf(st, decide?.items ?? []), [st, decide]);
  const health = st?.glance?.health ?? null;
  // 남은 승인 · 오래 기다린 것 on this read, by the rule the 정하실 일 list uses (the watch's hourly copy is in latest.json)
  const tally = useMemo(() => tallyOf(st, now, held), [st, held, now]);
  // 자동 처리 기록: the rows behind 자동 처리(24시간) N건 — the same set (health-view autoDoneOf), folded until asked
  const autoDone = useMemo(() => autoDoneOf(st, now), [st, now]);
  const [autoOpen, setAutoOpen] = useState(false);
  const results = useMemo(() => resultsOf(runs, now), [runs, now]);
  // a row's 「승인 기다림」 is a card on this screen's 정하실 일 (or one put aside) that names its job
  const flow = useMemo(() => flowOf(runs, now, decide ? [...decide.items.map((d) => d.item), ...decide.held] : []), [runs, now, decide]);
  const loop = loopHealthOf(st?.glance?.loop);
  const resultN = results.reduce((n, g) => n + g.rows.length, 0);
  const say = sayOf ? sayOf(decide ? decide.items.length : null) : glanceHeadline({ decide: decide ? decide.items.length : null, first: decide ? firstShareOf(decide.items) : null, stalled: flow.stalled.length, results: resultN, moving: flow.moving.length });
  const bots = useMemo(() => botsOf(modes, flow.moving, decide?.items ?? []), [modes, flow.moving, decide]);
  const live = useMemo(() => liveBotsOf(bots, modes, flow.moving, (t, id) => { const h = humanize(t, modeLabel(id)); return h && !isTechnical(h) ? h : null; }), [bots, modes, flow.moving]);
  // the sidebar / tab bar icons carry these rings now (liveRings.ts); runs not read yet = nothing published
  useEffect(() => { if (runs) publishLive(Object.fromEntries(bots.map((b) => [b.id, { work: b.work, wait: b.wait }]))); }, [bots, runs]);
  const rest = useMemo(() => questRestOf(decide?.items ?? []), [decide]);
  // a run the rail already names (its bot's 하는 일) is not repeated as a 하는 중 line in the feed (dup-content)
  const railRuns = useMemo(() => new Set(live.live.slice(0, LIVE_SHOWN).flatMap((b) => (b.runId ? [`m:${b.runId}`] : []))), [live]);
  const ticks = useMemo(() => tickerOf(results, flow).filter((t) => !railRuns.has(t.key)), [results, flow, railRuns]);
  const ticksAll = useMemo(() => tickerOf(results, flow), [results, flow]);
  const phone = usePhone();
  const [head, setHead] = useState<Element | null>(null);
  useEffect(() => { setHead(document.querySelector('[data-testid="hub-head"]')); }, []);
  const [restOpen, setRestOpen] = useState(false);
  const openTick = (r: TickRow) => { if (r.verb === '끝냄') onReport(r.key.slice(2)); else setMore(true); };
  const [askOpen, setAskOpen] = useState(false);
  /** The pinned card that was just handled: it fades out (320ms) before the list moves up. */
  const [leaving, setLeaving] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => onCtlRestarting((waiting) => setNote(waiting ? { tone: 'ok', text: RESTARTING_TEXT } : null)), []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2400); return () => clearTimeout(t); }, [toast]);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const [more, setMore] = useState(false);
  const done = (text: string) => { setNote({ tone: 'ok', text }); feed?.refresh(); };

  /** Fade the pinned card, then let the next one slide up (no wait under reduced motion). */
  const leave = (id: string, then: () => void) => {
    const still = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (still || decide?.items[0]?.item.id !== id) { then(); return; }
    setLeaving(id);
    setTimeout(() => { setLeaving(null); then(); }, 320);
  };
  const hold = (id: string) => leave(id, () => holdNow(id));
  const holdNow = (id: string) => {
    onHold(id);
    // the server only records who put it aside and when; the list is the owner's own
    api?.holdApproval?.(id).catch(() => undefined);
  };
  const unhold = () => {
    onUnhold();
    for (const id of Object.keys(st?.approvals.held ?? {})) api?.holdApproval?.(id, true).catch(() => undefined);
    feed?.refresh();
  };
  const approve = async (d: OwnerDecide) => {
    if (!api) return;
    if (d.branch && api.mergeApprove) { const r = await api.mergeApprove(d.item.id); done(plain(r.say)); return; }
    const r = await api.decide(d.item.id, 'approve', '');
    if (r === 'already') { done('이미 처리된 요청이에요 · 결과는 정하실 일에서 확인해요'); return; }
    done('승인을 기록했어요. 기다리던 작업이 이어서 해요');
    // how long it waited for the owner: the real age of the request, never a promised reward
    setToast(`기다린 시간 ${spanText(Math.max(0, now - Date.parse(d.item.createdAt)))}`);
  };
  const rerun = async (r: FlowRow) => {
    if (!api?.cardAct) return;
    const res = await api.cardAct({ action: 'retry', card: { key: `glance:${r.runId}`, who: r.who, text: r.text, runId: r.runId } });
    done(plain(res.say));
  };
  const stop = async (r: FlowRow) => {
    if (!api) return;
    let n = 0, last: unknown = null;
    for (const pid of r.pids) { try { await api.stop(r.runId, pid); n++; } catch (err) { last = err; } }
    if (!n) throw last instanceof Error ? last : new Error('멈추지 못했어요');
    done(`${r.who} ${r.text}: 정지 신호를 보냈어요`);
  };

  // 전역 P0 (2026-11-15, ALL-TABS 개요 P0-2): only the first decision is a pinned card with the one primary button;
  // the others open with a ghost 보기 and their approve lives in that detail. 보류·다시 보기 are text links.
  // Anything but a login goes through the confirm; 실거래 also needs the checkbox ticked there.
  const askOrApprove = (d: OwnerDecide) => (d.weighty || d.branch ? setAsk({ kind: 'approve', d }) : void approve(d).catch((e) => setNote({ tone: 'bad', text: errText(e, '승인하지 못했어요') })));
  // IMPLEMENT §0: one rule with Telegram — what buttonsOf opens (삭제·실거래·키·hook·owner-only words) has no approve here
  const approveBtn = (d: OwnerDecide) => api && primaryOf(d) === 'decide' && <button type="button" className="hud-btn primary" data-glance-act={d.branch ? 'merge' : 'approve'} onClick={() => askOrApprove(d)}>{d.branch ? '머지 승인' : '승인'}</button>;
  const detailOf = (d: OwnerDecide, locked: boolean) => (
    <div className="gl-detail q-sheet" data-testid="q-sheet">
      {locked && <p className="q-lock"><Ic n="lock" />{topicOf(d.share)} 터미널에서만</p>}
      <p className="gl-why" data-testid="gl-why">{d.why}</p>
      <p className="gl-quiet" data-testid="gl-asked">요청 · {d.text}</p>
      {d.detail && <p className="gl-quiet">{d.detail}</p>}
      {d.branch && <p className="gl-raw">브랜치 {d.branch}</p>}
      {locked && onOpenMode && <span className="gl-acts start"><button type="button" className="hud-btn ghost" data-glance-act="terminal" onClick={() => onOpenMode('msg')}>터미널 열기</button></span>}
    </div>
  );
  /** The one quest: kind and risk, who asked and when, the title, undo and reward chips, one primary button. */
  const questPin = (d: OwnerDecide) => {
    const id = `d:${d.item.id}`;
    const locked = primaryOf(d) === 'open';
    const askBot = askBotOf(d);
    const u = UNDO[d.share];
    const c = thenOf(d);
    return (
      <article key={d.item.id} className={`quest r-${u.risk}${leaving === d.item.id ? ' q-leave' : ''}`} data-decide={d.item.id} data-testid="hud-quest" data-locked={locked ? '1' : '0'}>
        <span className="br" aria-hidden="true" /><span className="q-risk-bar" aria-hidden="true" />
        <p className="q-top">
          <span className={`chip r-${u.risk}`}><Ic n={SHARE_ICON[d.share]} />{d.share} {RISK_WORD[u.risk]}</span>
          <span className="q-meta"><BotGlyph bot={askBot} /><span>{BOT_LOOK[askBot].label}</span><span>{relTime(d.item.createdAt, now)}</span></span>
          <button type="button" className="icon-btn" data-glance-act="review" aria-expanded={open === id} aria-label="왜 정하셔야 하는지 보기" onClick={() => setOpen(open === id ? null : id)}><Ic n="info" /></button>
        </p>
        <h2 className="q-title" title={d.text} data-testid="q-then">{c.then ?? d.text}</h2>
        <p className="q-chips">
          <span className="chip" data-testid="q-scope">{c.scope}</span>
          <span className={`chip${u.risk === 'high' ? ' r-high' : ''}`} data-testid="q-undo">{c.undo}</span>
          <span className="chip waitchip" data-testid="q-wait">기다린 시간 {spanText(Math.max(0, now - Date.parse(d.item.createdAt)))}</span>
          {locked && <span className="chip lockchip" title="직접 열어서 정하기" aria-label="승인 필요"><Ic n="lock" />승인 필요</span>}
        </p>
        <span className="q-act">
          {locked
            ? <button type="button" className="hud-btn primary" data-glance-act="open" aria-expanded={open === id} title="직접 열어서 정하기" onClick={() => setOpen(open === id ? null : id)}>열어서 정하기</button>
            : approveBtn(d)}
          {api && <button type="button" className="hud-btn text" data-glance-act="hold" onClick={() => hold(d.item.id)}>보류</button>}
        </span>
        {open === id && detailOf(d, locked)}
      </article>
    );
  };
  /** A decision in the 나머지 sheet: one line, 보기 opens its reasons (and its approve, by the same rule). */
  const decideRow = (d: OwnerDecide) => {
    const id = `d:${d.item.id}`;
    const locked = primaryOf(d) === 'open';
    const c = thenOf(d);
    return (
      <li key={d.item.id} className="gl-own" data-decide={d.item.id}>
        <span className="gl-share" data-share={d.share}>{d.share}</span>
        <p className="gl-own-t" title={d.text}>{c.then ?? d.text}<span className="gl-at"> · {c.scope} · {c.undo} · {relTime(d.item.createdAt, now)}</span></p>
        <span className="gl-acts">
          <button type="button" className="hud-btn ghost" data-glance-act="review" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>보기</button>
          {api && <button type="button" className="hud-btn text" data-glance-act="hold" onClick={() => hold(d.item.id)}>보류</button>}
        </span>
        {open === id && <>{detailOf(d, locked)}{!locked && api && <span className="gl-acts start">{approveBtn(d)}</span>}</>}
      </li>
    );
  };

  const groupRow = (g: ResultGroup) => {
    const id = `g:${g.who}`;
    const top = g.rows[0]!;
    return (
      <li key={g.who} className="gl-group">
        <p className="gl-line"><b>{g.who}</b><span className="gl-n">{g.rows.length}건</span><span className="gl-t">{top.text}</span></p>
        <button type="button" className="gl-more" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>{open === id ? '접기' : '펼치기'}</button>
        {open === id && (
          <ul className="gl-rows">
            {g.rows.map((r) => (
              <li key={r.key}>
                <button type="button" className="gl-what" onClick={() => onReport(r.runId)} aria-label={`${r.text} 보고서 보기`}>{r.text}{r.partial && <span className="gl-quiet"> 일부만 끝남</span>}</button>
                <span className="gl-at">{relTime(r.at, now)}</span>
                {r.sub && <p className="gl-quiet gl-sub">{r.sub}</p>}
                {onNext && r.canNext && <button type="button" className="cb-btn" data-glance-act="next" onClick={() => onNext(r.runId)}>다음 단계 시키기</button>}
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  const flowRow = (r: FlowRow) => (
    <li key={r.key} className={`gl-flow${r.stalled ? ' stalled' : ''}`}>
      <p className="gl-line"><b>{r.who}</b><span className="gl-t">{r.text}</span></p>
      <span className="gl-at">
        {r.chip === '승인 기다림' && r.wait && decide
          ? <button type="button" className={`chip gl-flow-chip ${FLOW_CHIP[r.chip].tone}`} data-flow-chip={r.chip} title="승인 카드로 가기" onClick={() => openWait(r.wait!.cardId)}>{waitWordOf(r.wait, now)}</button>
          : r.chip && <span className={`chip gl-flow-chip ${FLOW_CHIP[r.chip].tone}`} data-flow-chip={r.chip} title={r.chip === '방금 바뀜' && r.movedAt ? `${relTime(r.movedAt, now)} 마지막 변화` : FLOW_CHIP[r.chip].why}>{r.chip}</span>}
        {/* 방금 바뀜 already says when (the exact time is its hover title) */}
        {r.chip === '방금 바뀜' ? null : r.movedAt ? `${relTime(r.movedAt, now)} 마지막 변화` : '변화 기록 없음'}
      </span>
      {api && r.act === 'rerun' && api.cardAct && <button type="button" className="cb-btn solid" data-glance-act="rerun" onClick={() => setAsk({ kind: 'rerun', r })}>다시 시키기</button>}
      {api && r.act === 'stop' && r.pids.length > 0 && <button type="button" className="cb-btn" data-glance-act="stop" onClick={() => setAsk({ kind: 'stop', r })}>멈추기</button>}
      {r.stalled && !(api && ((r.act === 'rerun' && api.cardAct) || (r.act === 'stop' && r.pids.length > 0))) && <span className="gl-hint">{r.act === null ? '해당 채팅에서 다뤄요' : '허브가 멈출 수 있는 프로세스가 없어요'}</span>}
    </li>
  );

  const autoRow = (d: AutoRow) => (
    <li key={d.item.id} title={`${d.text} — ${d.line}`}><span className="gl-past-t">{d.text}</span><span className="gl-quiet"> · {d.line}</span></li>
  );
  const pastRow = (d: PastDecide) => (
    <li key={d.item.id} title={`${d.text} — ${d.reason}`}><span className="gl-past-t">{d.text}</span><span className="gl-at"> · {relTime(d.item.createdAt, now)}</span><span className="gl-quiet"> · {d.reason}</span></li>
  );

  // 내 답 기다리는 중 → the card itself: the pinned one, one under 나머지 (opened), or a put-aside one in 승인함
  const openWait = (id: string) => {
    const at = (root: ParentNode | null) => root?.querySelector<HTMLElement>(`[data-decide="${CSS.escape(id)}"], [data-testid="approval-${CSS.escape(id)}"]`) ?? null;
    const go = (el: HTMLElement | null) => { if (!el) return; el.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); (el.querySelector<HTMLElement>('button, a[href]') ?? el).focus({ preventScroll: true }); };
    const i = decide?.items.findIndex((d) => d.item.id === id) ?? -1;
    if (i === 0) return go(at(document.querySelector('[data-testid="gl-decide"]')));
    if (i > 0) { setRestOpen(true); return requestAnimationFrame(() => go(at(document.getElementById('gl-rest-sheet')))); }
    onOpenInbox();
    setTimeout(() => go(at(document.getElementById('hub-inbox'))), 400);
  };
  const askBtn = api?.ask && st ? <button type="button" className="hud-btn ghost hud-ask-btn" data-testid="hud-ask" aria-label="시키기" title="한 줄로 시키기" aria-expanded={askOpen} aria-controls="gl-ask" onClick={() => setAskOpen(!askOpen)}><Ic n="send" /><span aria-hidden="true">시키기</span></button> : null;
  const restOne = decide && decide.items.length === 2 ? decide.items[1]! : null;

  return (
    <section className="gl hud" data-testid="ov-glance" aria-labelledby="gl-say">
      {!lean && <LiveRail live={live.live} idle={live.idle} now={now} onWait={decide ? openWait : null} />}
      {/* 시키기 (2026-11-16 P0-4): 1440 right of the conclusion; 390 a 44px icon at the right of the top head line */}
      <div className="gl-sayrow"><h1 id="gl-say" className="gl-say" data-testid="gl-say">{say}</h1>{restOne && <button type="button" className="gl-plus1" data-testid="gl-plus1" onClick={() => setRestOpen(true)}>+1 {restOne.share}</button>}{stamp}{askBtn && !(phone && head) && askBtn}</div>
      {askBtn && phone && head && createPortal(askBtn, head)}
      {askOpen && api?.ask && st && <AskBox ask={api.ask} onDone={(t) => { setAskOpen(false); done(t); }} />}

      <div className="gl-decide hud-quests" data-testid="gl-decide" aria-label="오너 결정 필요">
        {!decide ? <p className="gl-quiet">승인 요청을 읽지 못했어요.</p> : (
          <>
            {decide.items[0] ? questPin(decide.items[0]) : <p className="quest-none">지금은 정하실 일이 없어요</p>}
            {!restOne && <QuestRest rest={rest} open={restOpen} onToggle={() => setRestOpen(!restOpen)} />}
          </>
        )}
        {decide && (
          // 나머지: the other decisions, the tally, Telegram sync and 지난 일 — only here, folded until asked
          <details className="hud-sheet" id="gl-rest-sheet" data-testid="gl-rest" open={restOpen} onToggle={(e) => setRestOpen((e.currentTarget as HTMLDetailsElement).open)}>
            <summary className="sr-only">나머지 보기</summary>
            {decide.items.length > 1 && <ul className="gl-owns">{decide.items.slice(1).map(decideRow)}</ul>}
            <div className="gl-tally" data-testid="gl-tally">
              {decide.auto.length === 0 ? <span>자동 승인 대기 <b>0</b>건</span> : (
                // 자동 처리: the number and the list are the same rows (glance.ts ownerDecisionsOf → auto)
                <details className="gl-fold gl-auto" data-testid="gl-auto"><summary>자동 승인 대기 <b>{decide.auto.length}</b>건</summary>
                  <ul className="gl-past-list">{decide.auto.map(autoRow)}</ul>
                </details>
              )}
              {decide.agents.length > 0 && (
                // 다른 에이전트 몫: open cards MSG does not do by itself and that are not the owner's six kinds
                <details className="gl-fold gl-auto" data-testid="gl-agents"><summary>다른 에이전트 몫 <b>{decide.agents.length}</b>건</summary>
                  <ul className="gl-past-list">{decide.agents.map(autoRow)}</ul>
                </details>
              )}
              {decide.locked.length > 0 && <span>해당 채팅에서 정함 <b>{decide.locked.length}</b>건</span>}
              {decide.held.length > 0 && <span>보류 <b>{decide.held.length}</b>건 <button type="button" className="gl-link" onClick={unhold}>다시 꺼내기</button></span>}
              {st && <button type="button" className="gl-link" onClick={onOpenInbox}>승인함 전체</button>}
            </div>
            {tg && (
              // 텔레와 같음: the Telegram '정하실 일' topic mirrors this list (server push/TelegramDecideSync.ts)
              <div className="gl-tg" data-testid="gl-tg">
                <span>{tg.state === 'failed' ? '텔레와 비교 못 함' : '텔레와 같음'} <b>{tg.same}/{tg.total}</b></span>
                {(tg.reasons.length > 0 || tg.oldUnknown > 0) && (
                  <details className="gl-fold"><summary>자세히</summary>
                    <ul className="gl-tg-why">
                      {tg.reasons.map((r) => <li key={r.why}>{r.n}건 · {r.why}</li>)}
                      {tg.oldUnknown > 0 && <li>{tg.oldUnknown}건 · 이 기능 전에 보낸 텔레 카드라 메시지 번호를 몰라, 이미 끝난 일인데도 텔레에는 결과가 안 붙어 있어요</li>}
                    </ul>
                  </details>
                )}
              </div>
            )}
            {decide.past.length > 0 && (
              <div className="gl-past" data-testid="gl-past">
                <p className="gl-past-h">지난 일 <b>{decide.past.length}</b>건 · 이미 다뤘거나 다른 곳에서 정리됐어요</p>
                <ul className="gl-past-list">{decide.past.slice(0, GLANCE_PAST_SHOWN).map(pastRow)}</ul>
                {decide.past.length > GLANCE_PAST_SHOWN && (
                  <details className="gl-fold"><summary>나머지 {decide.past.length - GLANCE_PAST_SHOWN}건</summary><ul className="gl-past-list">{decide.past.slice(GLANCE_PAST_SHOWN).map(pastRow)}</ul></details>
                )}
              </div>
            )}
          </details>
        )}
      </div>
      {/* 서버 상태 (헬스 워치, shared/health-view.ts): one plain line under the decisions; the checks are in the 개요's fold */}
      {health && (
        <p className={`gl-health ${health.level}`} data-testid="gl-health" role={health.level === 'bad' ? 'alert' : undefined}>
          <span className="gl-health-word">서버 {health.word}</span>
          {health.level !== 'ok' && <span className="gl-health-say">{health.say}</span>}
          {tally && (
            <span className="gl-health-tally" data-testid="gl-health-tally">
              <button type="button" className="gl-auto-btn" data-testid="gl-auto-done-btn" aria-expanded={autoOpen} aria-controls="gl-auto-done" onClick={() => setAutoOpen(!autoOpen)}>자동 처리(24시간) <b>{tally.auto24h}</b>건</button>
              {' · '}남은 승인 <b>{tally.owner}</b>건 · 오래 기다린 것 <b>{tally.longWait}</b>건
            </span>
          )}
        </p>
      )}
      {health && tally && autoOpen && (
        // 무엇 → 결과 · 시각, newest first: what MSG approved by itself, in the 결과 한 줄's words
        <ul className="gl-past-list gl-auto-done" id="gl-auto-done" data-testid="gl-auto-done">
          {autoDone.length === 0 ? <li className="gl-quiet">지난 24시간 동안 자동으로 처리한 일이 없어요</li> : autoDone.map((r) => (
            <li key={r.id} title={`${r.then} · ${r.result}`}><span className="gl-past-t">{r.then}</span><span className="gl-quiet"> · {r.result} · {relTime(r.at, now)}</span></li>
          ))}
        </ul>
      )}
      {board}
      {/* 390: the live feed's newest lines, one at a time, right under the cards (the 4-line feed below is 1440's) */}
      {!lean && <TickLine rows={ticksAll} now={now} onOpen={openTick} />}
      {toast && <p className="hud-toast" role="status" data-testid="hud-toast">{toast}</p>}
      {note && <p className={`gl-note ${note.tone}`} role={note.tone === 'bad' ? 'alert' : 'status'}>{note.text}</p>}

      {!lean && <>
      <div className="hud-hero">
        <LoopRing s={{ detect: decide?.items.length ?? 0, fix: flow.moving.length + flow.stalled.length, stalled: flow.stalled.length, check: loop ? loop.blocked + loop.held + loop.released : 0, ship: loop?.merged ?? 0, auto: decide?.auto.length ?? 0, chat: decide?.locked.length ?? 0 }} />
        <DoneGauge done={resultN} moving={flow.moving.length} stalled={flow.stalled.length} />
        {game && <StreakChip game={game} />}
      </div>
      <div className="hud-bottom">
        <LiveTicker rows={ticks} now={now} onOpen={openTick} more={{ open: more, onToggle: () => setMore((o) => !o) }} />
      </div>
      </>}

      <details className="gl-more" id="gl-more" data-testid="gl-more" open={more} onToggle={(e) => setMore((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>자세히</summary>
      <div className="gl-grid">
        <section className="gl-part" aria-labelledby="gl-h-done" data-testid="gl-results">
          <h2 id="gl-h-done">최근 24시간 결과 <span className="gl-fig">{runs ? `${resultN}건` : '—'}</span></h2>
          {!runs ? <p className="gl-quiet">작업 기록을 읽지 못했어요.</p>
            : results.length === 0 ? <p className="gl-quiet">하루 사이 끝난 작업이 아직 없어요.</p>
            : <ul className="gl-list">{results.map(groupRow)}</ul>}
        </section>
        <section className="gl-part" aria-labelledby="gl-h-flow" data-testid="gl-flow">
          <h2 id="gl-h-flow">진행 중 <span className="gl-fig">{runs ? `${flow.moving.length}건` : '—'}</span> · 멈춤 <span className={`gl-fig${flow.stalled.length ? ' warn' : ''}`}>{runs ? `${flow.stalled.length}건` : '—'}</span></h2>
          {!runs && <p className="gl-quiet">작업 기록을 읽지 못했어요.</p>}
          {flow.stalled.length > 0 && <ul className="gl-list" aria-label="멈춤">{flow.stalled.map(flowRow)}</ul>}
          {flow.moving.length > 0 && <ul className="gl-list" aria-label="진행 중">{flow.moving.slice(0, MOVING_SHOWN).map(flowRow)}</ul>}
          {flow.moving.length > MOVING_SHOWN && <details className="gl-fold"><summary>진행 중 {flow.moving.length - MOVING_SHOWN}건 더</summary><ul className="gl-list">{flow.moving.slice(MOVING_SHOWN).map(flowRow)}</ul></details>}
          {runs && flow.moving.length + flow.stalled.length === 0 && <p className="gl-quiet">지금 하는 작업도, 30분 넘게 멈춘 작업도 없어요.</p>}
        </section>
        <section className="gl-part" aria-labelledby="gl-h-loop" data-testid="gl-loop">
          <h2 id="gl-h-loop">루프 건강 <span className="gl-quiet">24시간</span></h2>
          {!loop ? <p className="gl-quiet">자동 머지 기록을 읽지 못했어요.</p> : (
            <>
              <dl className="gl-nums">
                <div><dt>자동 머지</dt><dd><b>{loop.merged}</b>건</dd></div>
                <div className={loop.blocked ? 'warn' : ''}><dt>막힌 브랜치</dt><dd><b>{loop.blocked}</b>개</dd></div>
                <div><dt>머지 보류</dt><dd><b>{loop.held}</b>개</dd></div>
              </dl>
              {loop.released > 0 && <p className="gl-quiet">승인해서 다음 점검 때 합칠 것 {loop.released}개</p>}
              {st?.glance?.loop && loop.merged + loop.blocked + loop.held + loop.released > 0 && (
                <details className="gl-fold"><summary>브랜치 보기</summary>
                  <ul className="gl-raw-list">
                    {st.glance.loop.blocked.map((b) => <li key={`b${b.branch}`}>막힘 · {b.branch}<span className="gl-quiet"> {plain(b.why)}</span></li>)}
                    {st.glance.loop.held.map((b) => <li key={`h${b.branch}`}>보류 · {b.branch}<span className="gl-quiet"> {plain(b.why)}</span></li>)}
                    {st.glance.loop.released.map((b) => <li key={`r${b}`}>승인됨 · {b}</li>)}
                    {st.glance.loop.merged.map((b) => <li key={`m${b}`}>머지 · {b}</li>)}
                  </ul>
                </details>
              )}
            </>
          )}
        </section>
      </div>
      </details>

      {ask?.kind === 'approve' && (
        <CtlConfirm title={thenOf(ask.d).then ?? '이 요청을 승인할까요?'} confirmLabel={ask.d.branch ? '머지 승인' : '승인'} tone={ask.d.share === '실거래' ? 'danger' : 'primary'} disabled={ask.d.share === '실거래' && !sure} onClose={() => { setAsk(null); setSure(false); }} onConfirm={() => approve(ask.d)}>
          <p className="ctl-muted" data-testid="confirm-scope">{thenOf(ask.d).scope} · {thenOf(ask.d).undo}</p>
          <p className="ctl-muted">{ask.d.who} 요청 · {ask.d.text}</p>
          {ask.d.share === '실거래' && <label className="gl-sure"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> 실제 돈이 움직이는 일임을 확인했어요</label>}
        </CtlConfirm>
      )}
      {ask?.kind === 'rerun' && (
        <CtlConfirm title="이 작업을 다시 시킬까요?" confirmLabel="다시 시키기" onClose={() => setAsk(null)} onConfirm={() => rerun(ask.r)}>
          <p><b>{ask.r.who} {ask.r.text}</b></p>
          <p className="ctl-muted">보고 없이 멈춘 작업을 같은 지시로 다시 띄워요.</p>
        </CtlConfirm>
      )}
      {ask?.kind === 'stop' && (
        <CtlConfirm title="이 작업을 멈출까요?" confirmLabel="멈추기" tone="danger" onClose={() => setAsk(null)} onConfirm={() => stop(ask.r)}>
          <p><b>{ask.r.who} {ask.r.text}</b></p>
          <p className="ctl-muted">30분 넘게 아무 변화가 없어요. 정지 신호를 보내요(강제 종료 아님).</p>
        </CtlConfirm>
      )}
    </section>
  );
}

/** 바로 시키기: one line → the server guesses the tab, writes the BRIEF and starts the job (or files it when it is risky). */
function AskBox({ ask, onDone }: { ask: (text: string) => Promise<{ say: string; run?: RunItem; queued?: string }>; onDone: (text: string) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true); setErr(null);
    try {
      const r = await ask(t);
      setText('');
      onDone(r.queued ? `위험한 말이 있어 정하실 일로 올렸어요 · ${plain(r.say)}` : plain(r.say));
    } catch (er) { setErr(errText(er, '시키지 못했어요')); }
    finally { setBusy(false); }
  };
  return (
    <form className="gl-ask" id="gl-ask" onSubmit={(e) => void submit(e)} data-testid="gl-ask">
      <label htmlFor="gl-ask-in">바로 시키기</label>
      <input id="gl-ask-in" type="text" value={text} maxLength={500} placeholder="한 줄로 적으면 맞는 탭에 작업으로 넘겨요" onChange={(e) => setText(e.target.value)} disabled={busy} />
      <button type="submit" className="cb-btn solid" disabled={busy || !text.trim()}>{busy ? '보내는 중…' : '시키기'}</button>
      {err && <p className="gl-note bad" role="alert">{err}</p>}
    </form>
  );
}
