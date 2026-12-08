import { useEffect, useMemo, useState } from 'react';
import type { HubMode, HubStatus } from '../../shared/hub-types';
import { ChevronRightIcon, ReloadIcon } from './HubIcons';
import { isTechnical, plain } from './plain';
import { retitleRuns } from './opsmap';
import { shownModes, type HubModeKey } from './modes';
import { useOrgFeed } from './orgApi';
import { relTime, untilTime } from './time';
import { DAY_MS, modeLabel, isLive, LEAK_SHOWN, leaksOf, markSeen, readDecideHeld, readSeen, sinceOf, standText, writeDecideHeld, writeSeen, type DecideHeld, type Leak } from './briefing';
import { Glance } from './Glance';
import { BadgeToast } from './game/Badges';
import './game/game.css';
import { OverviewBoard } from './OverviewBoard';
import { seatsOf } from './board';
import { activityVerdict, tabActivityOf } from './tabActivity';
import { ownerDecisionsOf } from './glance';
import { overviewBoardOn } from '../features';
import { InfraMap } from './InfraMap';
import { useInfraState } from './infraApi';
import { ApprovalInbox } from './controls/Approvals';
import { Recommendations } from './controls/Recommend';
import { LoopPanel, loopLine } from './controls/Loop';
import { useCtl } from './controls/context';
import type { RunItem } from './controls/types';
import { RunViewer } from './controls/Runs';
import { NextTask } from './controls/NextTask';
import { CardButtons, GroupButtons, isHidden } from './controls/CardButtons';
import { StallRegrade } from './controls/StallRegrade';
import type { CardAction, CardBody, ControlsState } from './controls/types';
import type { HoldWait } from '../../server/hub/hold';
import { ownerText, sessionName } from '../../shared/devtext';
import { DECIDE_HASH } from './attention';


/** A long line kept to two lines, with 펼치기 to read the rest (owner, 2026-11-10: cards smaller, nothing cut off for good). */
export function Clamp({ text, className }: { text: string; className: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > CLAMP_AT;
  return (
    <p className={`${className} ov-clamp${open ? ' open' : ''}`}>
      <span className="ov-clamp-t">{text}</span>
      {long && <button type="button" className="ov-clamp-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? '접기' : '펼치기'}</button>}
    </p>
  );
}
const CLAMP_AT = 46;
/** 추천 다음 작업 shows this many cards on the 개요 (the rest are counted, not listed). */
const RECS_TOP = 3;

/** 2. 시간이 새는 곳: worst first, then the longest standing; a way in on each row. */
/**
 * A leak's buttons by what it is: one up front, the rest under ⋯ (owner, 2026-11-15: three buttons on every row read as
 * four main buttons). An alert is looked into or muted, a stopped run retried, a stalled chain repaired.
 */
function leakButtons(l: Leak, locked: boolean): { main: CardAction[]; more: CardAction[] } {
  if (locked) return { main: ['mute'], more: [] };
  if (l.kind === 'blocked') return { main: ['retry'], more: ['investigate', 'repair', 'tidy'] };
  if (l.kind === 'stall') return { main: ['repair'], more: l.regrade ? ['regrade', 'investigate', 'retry', 'tidy'] : ['investigate', 'retry', 'tidy'] };
  if (l.kind === 'limit' || l.kind === 'engines') return { main: ['mute'], more: [] };
  return { main: ['investigate'], more: ['mute', 'repair', 'tidy'] };
}
export const leakCard = (l: Leak): CardBody => ({ key: l.key, mode: l.mode, who: l.src ?? l.who, text: l.text, why: l.sub ?? null, runId: l.runId ?? null });

/** Cards the owner muted or tidied, one line with a way back (nothing is gone for good). */
function Hidden({ st, now }: { st: ControlsState | null; now: number }) {
  const c = st?.cards;
  if (!c) return null;
  const muted = Object.keys(c.mutes).filter((k) => Date.parse(c.mutes[k]!) > now);
  const tidied = Object.entries(c.tidied);
  if (!muted.length && !tidied.length) return null;
  return (
    <details className="ov-more ov-hidden" data-testid="ov-hidden">
      <summary>숨긴 {muted.length + tidied.length}건 · 다시 보기</summary>
      <ul className="ov-hidden-list">
        {muted.map((k) => <li key={k}><span className="t">{hiddenName(k)} <span className="hint">알림 끔{untilTime(c.mutes[k]!, now) ? `, ${untilTime(c.mutes[k]!, now)} 다시 켜짐` : ''}</span></span><CardButtons card={{ key: k, text: hiddenName(k) }} main={['unmute']} /></li>)}
        {tidied.map(([k, t]) => <li key={k}><span className="t">{t.text ?? hiddenName(k)} <span className="hint">치움, {relTime(t.at, now)}</span></span><CardButtons card={{ key: k, text: t.text ?? hiddenName(k), approvalId: t.approvalId ?? null }} main={['untidy']} /></li>)}
      </ul>
    </details>
  );
}
const hiddenName = (key: string): string => {
  const [kind, rest = ''] = key.split(/:(.*)/s);
  const what = kind === 'alert' ? '알림' : kind === 'flap' ? '깜빡이는 알림' : kind === 'blocked' || kind === 'stall' ? '멈춘 작업' : kind === 'a' ? '승인 요청' : '카드';
  return `${modeLabel(rest) || ''} ${what}`.trim();
};

function LeakBlock({ leaks, paused, waits, now, act, reportOf, onNext, st, old = [] }: { /** 24시간 지난 기록 (boss / audit lines from an earlier day): a grey 「지난 N」 chip on the title line, its lines under it. */ old?: { key: string; line: string; path: string }[]; leaks: Leak[]; paused: HubMode[]; waits: HoldWait[]; now: number; act: (l: Leak) => { label: string; run?: () => void; link?: boolean }; reportOf: (runId: string | null | undefined) => (() => void) | null; onNext: ((runId: string) => void) | null; st: ControlsState | null }) {
  const [all, setAll] = useState(false);
  const [oldOpen, setOldOpen] = useState(false);
  // the panel's one main button: the top row's first; every other row's buttons are outlined
  const row = (l: Leak, i: number) => {
    const stand = standText(l.since, now);
    const a = act(l);
    const first = i === 0;
    const group = l.group && l.group.length > 1 ? l.group : null;
    const b = leakButtons(l, !!(l.mode && st?.modes[l.mode]?.locked));
    return (
      <li key={l.key} className={`ov-leak-row ${l.tone}${group ? ' ov-leak-group' : ''}`} data-leak={l.key}>
        <i className={`hub-dot ${l.tone}`} aria-hidden="true" />
        <span className="t">
          {(l.src ?? l.who) && <b className={`hub-who${l.src ? ' src' : ''}`}>{l.src ?? l.who}</b>}
          <span className="what">{ownerText(l.text)}{l.more > 0 && <span className="hint" title={`같은 곳 알림 ${l.more}건 더`}> +{l.more}</span>}</span>
          {group && <span className="ov-count" data-testid="ov-leak-count">{group.length}건</span>}
          {l.kind === 'stall' && !group && <StallRegrade root={l.key.slice('stall:'.length)} />}
        </span>
        <span className={`ov-stand${stand ? '' : ' none'}`}>{stand ?? ''}</span>
        {(a.run || (onNext && l.canNext && l.runId)) && (
          <span className="ov-acts">
            {onNext && l.canNext && l.runId && <button type="button" className="ov-next" onClick={() => onNext(l.runId!)} aria-label={`${l.src ?? l.who ?? l.text} 다음 작업`}>다음 작업</button>}
            {a.run && (a.link ? <button type="button" className="ov-link" onClick={a.run}>{a.label}</button> : <button type="button" className="ov-go" onClick={a.run}>{a.label} <ChevronRightIcon /></button>)}
          </span>
        )}
        {l.sub && <Clamp className="ov-sub2" text={ownerText(l.sub)} />}
        {group && (
          <details className="ov-group" data-testid="ov-leak-group">
            <summary><span className="nms">{group.map((x) => sessionName(x.name)).join(', ')}</span><span className="open-w">펼치기</span><span className="close-w">접기</span></summary>
            <ul className="ov-group-list">
              {group.map((x) => {
                const open = reportOf(x.runId);
                return (
                  <li key={x.key} data-stall={x.key}>
                    <span className="nm">{sessionName(x.name)}</span>
                    <span className="sc">{x.score === null ? '' : `마지막 ${x.score}점`}</span>
                    <span className="st">{standText(x.since, now) ?? ''}</span>
                    {open && <button type="button" className="ov-link" onClick={open}>보고서</button>}
                    <StallRegrade root={x.root} />
                  </li>
                );
              })}
            </ul>
          </details>
        )}
        {group
          ? <GroupButtons cards={group.map((x) => ({ key: x.key, who: x.name, text: `${x.name}: ${l.text}`, why: l.sub ?? null, runId: x.runId }))} main="repair" more={l.regrade ? ['regrade', 'tidy'] : ['tidy']} solid={first} />
          : <CardButtons card={leakCard(l)} main={b.main} more={b.more} solid={first} iconMore />}
      </li>
    );
  };
  const rest = leaks.length - LEAK_SHOWN;
  const names = paused.map((m) => m.name);
  return (
    <section className="ov-q ov-leaks" aria-labelledby="ov-q-leak" data-testid="ov-leaks">
      {/* designer (나), 2026-11-16: folded to its title line on the 개요 — one 48px row with the real count; a tap opens the list */}
      <details className="ov-leak-fold" data-testid="ov-leak-fold">
      <summary className="ov-leak-sum" title="급하고 오래된 순"><h2 id="ov-q-leak">시간이 새는 곳</h2>{leaks.length ? <span className="ov-leak-n"><b className="num">{leaks.length}</b>곳</span> : <span className="ov-leak-n zero">없음</span>}
        {/* 2026-11-16 P2: the 24-hour-old lines no longer float under the card — one grey chip here; a tap shows them (not the list) */}
        {old.length > 0 && <button type="button" className="ov-old-chip" data-testid="ov-weekly-old" aria-expanded={oldOpen} aria-controls="ov-weekly-old-lines" title="24시간 지난 기록" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOldOpen((o) => !o); }}>지난 <b className="num">{old.length}</b></button>}
        <ChevronRightIcon /></summary>
      {leaks.length === 0
        ? <p className="ov-none">새는 곳 없음. 막히거나 반복되는 문제가 보이지 않아요.</p>
        : <ol className="ov-leak-list">{(all ? leaks : leaks.slice(0, LEAK_SHOWN)).map(row)}</ol>}
      {rest > 0 && (
        <button type="button" className="cb-btn ov-more-btn" aria-expanded={all} data-testid="ov-leak-more" onClick={() => setAll((o) => !o)}>{all ? '접기' : `${rest}곳 더 보기`}</button>
      )}
      {waits.length > 0 && (
        <p className="ov-paused" data-testid="ov-waits" title={waits.map((w) => `${hiddenName(w.key)}: ${w.why}`).join('\n')}>
          오너 결정이나 정해진 시각을 기다리는 {waits.length}곳은 세지 않았어요.
        </p>
      )}
      <Hidden st={st} now={now} />
      {paused.length > 0 && (
        <p className="ov-paused" data-testid="ov-paused" title={paused.map((m) => `${m.name}: ${m.paused!.signal}`).join('\n')}>
          일부러 멈춘 {names.length}곳({names.join(', ')})은 빼고 셌어요.
        </p>
      )}
      </details>
      {oldOpen && old.length > 0 && (
        <div className="ov-weekly ov-weekly-old-lines" id="ov-weekly-old-lines" data-testid="ov-weekly-old-lines">
          <p className="ov-old-h">24시간 지난 기록</p>
          {old.map((w) => <span key={w.key} className="old" data-old="1">{w.line}</span>)}
        </div>
      )}
    </section>
  );
}

const HM = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const KST = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

/**
 * The 개요 (BRIEF21): three answers and nothing in front of them — what the agents did since the owner last looked, where
 * time is leaking, and the few things only the owner can decide. One sentence on top says which of the three matters
 * now; the 자개 inlay keeps every mode one press away. The rest — 추천 다음 작업, the full 승인함, limits, records, the
 * server — is folded underneath, closed until asked for. Every figure is read from a feed; an empty answer says 아직 없음.
 */
/**
 * 「서버 상태」 fold: every check of the 헬스 워치 (shared/health-view.ts) in plain words, worst first; the raw facts and
 * what the watch did last only under 「자세히」.
 */

export function HubOverview({ status, error, loading, fetchedAt, now, pushOn, onOpenMode, onRefresh }: { status: HubStatus | null; error: string | null; loading: boolean; fetchedAt: number | null; now: number; pushOn: boolean; onOpenMode: (m: HubModeKey) => void; onRefresh: () => void }) {
  const modes = status?.modes ?? [];
  const game = status?.game ?? null;
  const ctl = useCtl();
  const st = ctl?.feed.state ?? null;
  const health = st?.glance?.health ?? null;
  // 서버 상태 fold is gone from the 개요: only a real problem (위험) stays, as one chip in the 인프라 head
  const badChecks = health ? health.checks.filter((c) => c.level === 'bad').length : 0;
  const problem = badChecks ? `서버 상태 위험 ${badChecks}` : null;
  const { view: infra, retry: retryInfra, attemptAt: infraAt } = useInfraState();
  const { org: orgRead } = useOrgFeed();
  const org = orgRead ?? null;
  const feedRuns = ctl?.feed.runs ?? null;
  const runs = useMemo(() => retitleRuns(feedRuns, org), [feedRuns, org]);
  const [window_] = useState(() => sinceOf(readSeen(), now));
  useEffect(() => { writeSeen(markSeen(readSeen(), Date.now())); }, []);
  const [held, setHeld] = useState<DecideHeld>(readDecideHeld);
  const [report, setReport] = useState<RunItem | null>(null);
  const [nextOf, setNextOf] = useState<string | null>(null);

  // muted and tidied cards leave the lists (Hidden lists them with a way back)
  const leaks = useMemo(() => leaksOf(modes, game, st, runs, now).filter((l) => !isHidden(st, l.key, now)), [modes, game, st, runs, now]);
  const fetched = relTime(fetchedAt ? new Date(fetchedAt).toISOString() : null, now);

  const hold = (id: string) => { const h = { ...held, [id]: true as const }; setHeld(h); writeDecideHeld(h); };
  const unhold = () => { setHeld({}); writeDecideHeld({}); };
  // a leak row's way in: the matching 원인 조사 card, the running job, the report, or the mode's page
  const leakAct = (l: Leak): { label: string; run?: () => void; link?: boolean } => {
    // a report only when there is one (owner, 2026-11-15: a grey 기록 없음 on every row said nothing)
    if (l.runId) { const r = runs?.find((x) => x.id === l.runId); return r && (r.hasReport || r.summary) ? { label: r.hasReport ? '보고서' : '봇 기록', run: () => setReport(r), link: true } : { label: '' }; }
    if (l.kind === 'engines' || l.kind === 'limit') return { label: '' };
    if (!l.mode) return { label: '' };
    if (runs?.some((r) => isLive(r) && r.mode === l.mode)) return { label: '조사 중' };
    return { label: ctl?.feed.api.cardAct ? '자세히' : '보기', run: () => onOpenMode(l.mode as HubModeKey) };
  };
  const reportOf = (runId: string | null | undefined): (() => void) | null => {
    const r = runId ? runs?.find((x) => x.id === runId) : null;
    return r?.hasReport ? () => setReport(r) : null;
  };
  const openFold = (id: string) => {
    const el = document.getElementById(id);
    if (el instanceof HTMLDetailsElement) el.open = true;
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  // 확인 필요 → one request card: #decide=<id> brings it into view (the pinned card, else its row in 승인함 전체), once
  const loaded = status !== null;
  useEffect(() => {
    if (!loaded || !window.location.hash.startsWith(DECIDE_HASH)) return;
    const id = decodeURIComponent(window.location.hash.slice(DECIDE_HASH.length));
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch { /* the hash stays; harmless */ }
    const show = (el: Element | null) => { if (!(el instanceof HTMLElement)) return; el.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); (el.querySelector<HTMLElement>('button, a[href]') ?? el).focus({ preventScroll: true }); };
    const pinned = document.querySelector(`[data-testid="gl-decide"] [data-decide="${CSS.escape(id)}"]`);
    if (pinned) return show(pinned);
    openFold('ov-fold-inbox');
    const t = setTimeout(() => show(document.querySelector(`#hub-inbox [data-testid="approval-${CSS.escape(id)}"]`)), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the status first arrives
  }, [loaded]);
  // 다음 작업 needs a hub that drafts it and controls that are not read-only
  const loop = st?.loop ?? null;
  const onNext = ctl?.feed.api.nextDraft && ctl.feed.api.next ? setNextOf : null;
  // the boss's weekly summary and the usage audit, one line each, newest file in the title
  // a line older than 24 hours is folded under 지난 기록 (owner, 2026-11-15: two-day-old lines read as today's news)
  const weekly = [st?.weekly?.boss, st?.weekly?.audit].flatMap((w, i) => (w?.line ? [{ key: i ? 'audit' : 'boss', line: w.line, path: w.path ?? '', old: !w.at || !(now - Date.parse(w.at) <= DAY_MS) }] : []));
  const weeklyNew = weekly.filter((w) => !w.old);
  const weeklyOld = weekly.filter((w) => w.old);
  // 경보판 → 탭마다 지금 하는 일 (overviewBoard): the sentence, the rows and the counts all come from these rows. 오너 확인
  // 대기 is Glance's own 정하실 일 (the same ownerDecisionsOf call), 막힘 the 시간이 새는 곳 list above, so no section disagrees.
  const boardOn = overviewBoardOn();
  const act = useMemo(() => {
    if (!boardOn) return null;
    const decide = ownerDecisionsOf(st, held);
    return tabActivityOf({ tabs: shownModes(), modes, st, runs, org, decide: decide ? decide.items : null, leaks, now });
  }, [boardOn, st, held, modes, runs, org, leaks, now]);
  const seats = useMemo(() => seatsOf(st, game?.limits, now), [st, game, now]);

  return (
    <div className="hub-page ov" data-testid="hub-overview" data-refresh={pushOn ? 'push' : 'poll'}>
      {/* 2026-11-16 designer: once the status is in, the time and the refresh sit beside the conclusion (Glance `stamp`) */}
      {!status && (
        <div className="ov-bar">
          <button type="button" className="ov-reload" onClick={onRefresh} disabled={loading} aria-label="지금 새로고침"><ReloadIcon /> <span className="pill-label">{loading ? '불러오는 중…' : '새로고침'}</span></button>
        </div>
      )}
      {error && <div className="hub-notice" role="alert">상태를 불러오지 못했어요{isTechnical(error) ? '' : `. ${plain(error)}`}{status ? `. 마지막 성공 ${fetched}` : ''}</div>}
      {!status && !error && <div className="hub-notice muted hub-loading" role="status">상태를 불러오는 중…</div>}
      {status && (
        <>
          <InfraMap view={infra} now={now} onRetry={retryInfra} attemptAt={infraAt} problem={problem} />
          <Glance st={st} feed={ctl?.feed ?? null} runs={runs} now={now} held={held} onHold={hold} onUnhold={unhold}
            onReport={(id) => { const r = runs?.find((x) => x.id === id); if (r) setReport(r); }} onNext={onNext} onOpenInbox={() => openFold('ov-fold-inbox')}
            modes={modes} game={game} onOpenMode={(m) => onOpenMode(m as HubModeKey)}
            {...(act ? { sayOf: (n: number | null) => activityVerdict(act.rows, n), lean: true } : {})}
            stamp={<span className="gl-stamp" title={`${KST.format(now)} 기준${ctl ? '' : ' · 읽기 전용'}`}><time className="num">{HM.format(now)}</time><button type="button" className="gl-reload" onClick={onRefresh} disabled={loading} aria-busy={loading} aria-label="지금 새로고침" title="새로고침"><ReloadIcon /></button></span>} />
          {st && <ApprovalInbox now={now} top={3} />}
          {act && <OverviewBoard rows={act.rows} counts={act.counts} seats={seats} now={now} onOpenMode={onOpenMode} />}
          <div className="ov-three ov-rest">
            <LeakBlock leaks={leaks} paused={modes.filter((m) => m.paused)} waits={st?.waits ?? []} now={now} act={leakAct} reportOf={reportOf} onNext={onNext} st={st} old={weeklyOld} />
          </div>
          {weeklyNew.length > 0 && (
            <div className="ov-weekly" data-testid="ov-weekly">
              {weeklyNew.map((w) => <span key={w.key}>{w.line}</span>)}
            </div>
          )}
          {/* what is left of the folds (owner 2026-12-08: 너무 잡다): things to do, not things to read. 추천 = the top 3 to start + 직접 입력;
              승인 is the list above, 기록·서버·한도·로컬 LLM·봇 감사·탭 목표·운영 고리 left the 개요 */}
          {(st || (ctl && loop)) && (
            <div className="ov-folds">
              {st && (
                <details className="sec ov-fold" id="ov-fold-rec">
                  <summary><span className="sec-title">추천 다음 작업</span></summary>
                  <div className="b"><Recommendations modes={modes} now={now} top={RECS_TOP} /></div>
                </details>
              )}
              {ctl && loop && (
                <details className="sec ov-fold" id="ov-fold-loop" data-testid="ov-loop">
                  <summary><span className="sec-title">자가 개선 루프</span><span className="n">{loopLine(loop, now)}</span></summary>
                  <div className="b"><LoopPanel feed={ctl.feed} loop={loop} now={now} /></div>
                </details>
              )}
            </div>
          )}
        </>
      )}
      <BadgeToast game={game ?? undefined} />
      {nextOf && ctl && <NextTask feed={ctl.feed} runId={nextOf} onClose={() => setNextOf(null)} onShowRuns={ctl.openRuns} />}
      {report && <RunViewer run={report} what="report" onClose={() => setReport(null)} />}
    </div>
  );
}
