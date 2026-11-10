import { useEffect, useMemo, useState } from 'react';
import { LIMIT_TICK } from '../../shared/hub-game';
import type { HubAchievement, HubGame, HubGameLimit, HubMode, HubResolved, HubStatus } from '../../shared/hub-types';
import { ChevronRightIcon, GameIcon, ReloadIcon } from './HubIcons';
import { isTechnical, plain } from './plain';
import { say, sayOrNull } from '../../shared/human-text';
import { STATE_LABEL, type HubModeKey } from './modes';
import { OpsMap, type OpsActions } from './OpsMap';
import { useOrgFeed } from './orgApi';
import { opsMapOf, retitleRuns, type OpsAct } from './opsmap';
import { relTime, spanText, untilTime } from './time';
import {
  decisionsOf, didOf, headlineOf, isLive, LEAK_SHOWN, leaksOf, markSeen, readDecideHeld, readSeen, sinceLabel, sinceOf, standText,
  writeDecideHeld, writeSeen, type Decide, type DecideHeld, type Did, type Leak, type Verb,
} from './briefing';
import { ApprovalInbox } from './controls/Approvals';
import { CtlConfirm } from './controls/Confirm';
import { useCtl } from './controls/context';
import { Recommendations } from './controls/Recommend';
import { recommend } from './controls/recommend';
import type { RunItem } from './controls/types';
import { RunViewer } from './controls/Runs';
import { LoopPanel, loopLine } from './controls/Loop';
import { GoalList, goalsLine } from './controls/Goals';
import { NextTask } from './controls/NextTask';

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
const weekdayOf = (day: string) => WEEKDAY[new Date(`${day}T00:00:00Z`).getUTCDay()] ?? '';

/** 무장애 연속: the run, the last seven KST days as ticks (oldest first), the best run. */
function Streak({ game, today }: { game: HubGame; today: string }) {
  const first = game.since === today;
  return (
    <section className="ov-cell ov-streak" aria-label="무장애 연속">
      <span className="ov-cell-l">무장애 연속</span>
      <span className="ov-cell-v"><b>{game.streak}</b>일</span>
      <ol className="ov-week" aria-label="최근 7일">
        {game.last7.map((d) => (
          <li key={d.day} className={d.state} title={`${d.day} ${d.state === 'ok' ? '무장애' : d.state === 'down' ? '장애' : '기록 없음'}`}>
            <i />
            <span>{weekdayOf(d.day)}</span>
          </li>
        ))}
      </ol>
      <span className="ov-cell-s">최장 {game.best}일, 오늘 해결 {game.resolvedToday}건, {first ? '오늘부터 기록' : `${game.since.slice(5).replace('-', '/')}부터 기록`}</span>
    </section>
  );
}

/** 해결 기록: a 주의 that left, struck through, with how long it stood. */
function Resolved({ items, now }: { items: HubResolved[]; now: number }) {
  if (items.length === 0) return <p className="ov-none">아직 없음</p>;
  return (
    <ul className="ov-resolved" aria-label="해결 기록">
      {items.map((r) => (
        <li key={`${r.mode}-${r.resolvedAt}-${r.text}`} className={r.level}>
          <span className="t"><b className="hub-who">{r.modeName}</b><s>{plain(r.text)}</s><span className="hint">{spanText(r.tookMs)} 만에 해결</span></span>
          <span className="at">{relTime(r.resolvedAt, now)}</span>
        </li>
      ))}
    </ul>
  );
}

/** 계정 한도: each seat's weekly use as a gauge with the 80% tick. */
function Limits({ limits, now }: { limits: HubGameLimit[]; now: number }) {
  return (
    <ul className="gx-xps" aria-label="계정 한도">
      {limits.map((l) => {
        const pct = l.weekly === null ? null : Math.max(0, Math.min(100, Math.round(l.weekly)));
        const tone = pct === null ? 'none' : pct >= 95 ? 'bad' : pct >= LIMIT_TICK ? 'warn' : 'ok';
        const reset = untilTime(l.resetsAt, now);
        return (
          <li key={l.id} className={tone}>
            <span className="gx-xp-l">{l.label}</span>
            <span className="gx-xp" role="meter" aria-label={`${l.label} 주간 한도`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined} aria-valuetext={pct === null ? '정보 없음' : `${pct}%`}>
              <i style={{ width: `${pct ?? 0}%` }} />
              <b className="gx-tick" style={{ left: `${LIMIT_TICK}%` }} />
            </span>
            <span className="gx-xp-v">{pct === null ? '—' : `${pct}%`}</span>
            <span className="gx-xp-r">{reset ? `초기화 ${reset}` : pct === null ? '정보 없음' : ''}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Badges({ items }: { items: HubAchievement[] }) {
  return (
    <ul className="gx-badges" aria-label="업적">
      {items.map((a) => (
        <li key={a.id} className={a.earned ? 'earned' : 'locked'} data-ach={a.id}>
          <span className="gx-medal" aria-hidden="true"><GameIcon name={a.earned ? 'medal' : 'lock'} size={22} /></span>
          <span className="gx-badge-l">{a.label}</span>
          <span className="gx-badge-d">{a.earned ? `획득, ${a.detail}` : a.detail}</span>
          {!a.earned && <span className="gx-prog" role="meter" aria-label={`${a.label} 진행`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(a.progress * 100)}><i style={{ width: `${Math.round(a.progress * 100)}%` }} /></span>}
        </li>
      ))}
    </ul>
  );
}

const VERBS: Verb[] = ['배움', '보완', '검증'];
const VERB_NOTE: Record<Verb, string> = { 배움: '조사하고 원인을 정리한 일', 보완: '고치거나 만든 일', 검증: '확인하고 시험한 일' };
const DONE_SHOWN = 3;

/** The same job run again reads as one row with ×n, its newest run first. */
function foldDone(done: Did['done']): (Did['done'][number] & { n: number })[] {
  const by = new Map<string, Did['done'][number] & { n: number }>();
  for (const d of done) { const k = `${d.who}|${d.text}`; const x = by.get(k); if (x) x.n += 1; else by.set(k, { ...d, n: 1 }); }
  return [...by.values()];
}

/** A question's one figure, set big beside its name, so the three read at a glance. */
function QFig({ n, unit, none }: { n: number | null; unit: string; none: string }) {
  return <span className={`ov-q-fig${n ? '' : ' zero'}`}>{n ? <><b>{n}</b>{unit}</> : none}</span>;
}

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

/** 1. 에이전트가 한 일: how many finished, by tag, the finished runs newest first (a re-run folded in), what is under way. */
function DidBlock({ did, label, runs, now, onReport, onNext }: { did: Did; label: string; runs: boolean; now: number; onReport: (runId: string) => void; onNext: ((runId: string) => void) | null }) {
  const done = foldDone(did.done);
  const row = (d: (typeof done)[number]) => (
    <li key={d.key} className="ov-did-row" data-verb={d.verb}>
      <span className="ov-verb">{d.verb}</span>
      <span className="t">{(d.src ?? d.who) && <b className={`hub-who${d.src ? ' src' : ''}`}>{d.src ?? d.who}</b>}<button type="button" className="what ov-what" onClick={() => onReport(d.runId)} aria-label={`${d.text} 보고서 보기`}>{d.text}{d.n > 1 && <span className="ov-times"> ×{d.n}</span>}{d.partial && <span className="hint"> 일부만 끝남</span>}</button></span>
      {onNext && d.canNext ? <button type="button" className="ov-next" onClick={() => onNext(d.runId)} aria-label={`${d.text} 다음 작업`}>다음 작업</button> : <span />}
      <span className="ov-at">{relTime(d.at, now)}</span>
      {d.sub && <Clamp className="ov-sub2" text={d.sub} />}
    </li>
  );
  return (
    <section className="ov-q ov-did" aria-labelledby="ov-q-did" data-testid="ov-did">
      <header className="ov-qh"><h2 id="ov-q-did">에이전트가 한 일</h2>{runs && <QFig n={did.done.length} unit="건" none="아직 없음" />}<span className="n">{label}</span></header>
      {!runs ? <p className="ov-none">작업 기록을 읽지 못했어요. 이 서버는 작업 목록을 보내지 않아요.</p> : (
        <>
          <dl className="ov-tally">
            {VERBS.map((v) => (
              <div key={v} className={did.tally[v] ? '' : 'zero'} title={VERB_NOTE[v]}>
                <dt>{v}</dt>
                <dd>{did.tally[v] ? <><b>{did.tally[v]}</b>건</> : '아직 없음'}</dd>
              </div>
            ))}
          </dl>
          {done.length > 0 && <ul className="ov-did-list" aria-label="끝낸 작업">{done.slice(0, DONE_SHOWN).map(row)}</ul>}
          {done.length > DONE_SHOWN && (
            <details className="ov-more"><summary>나머지 {done.length - DONE_SHOWN}건</summary><ul className="ov-did-list">{done.slice(DONE_SHOWN).map(row)}</ul></details>
          )}
          {did.working.length > 0 && (
            <p className="ov-working"><span className="ov-pulse" aria-hidden="true" />지금 하는 중 {did.working.length}건: {did.working.slice(0, 2).map((w) => { const who = w.src ?? w.who; return who ? `${who} ${w.text}` : w.text; }).join(', ')}{did.working.length > 2 ? ` 외 ${did.working.length - 2}건` : ''}</p>
          )}
        </>
      )}
      <p className="ov-cleared">
        {did.cleared.length === 0
          ? '그 사이 풀린 문제: 아직 없음'
          : <>그 사이 풀린 문제 {did.cleared.length}건{did.cleared[0] ? <span className="hint">, 가장 최근 {did.cleared[0].who} {did.cleared[0].text}</span> : null}</>}
      </p>
    </section>
  );
}

/** The topic particle after a name: 은 after a final consonant, 는 after a vowel; 은(는) when the last letter is not Hangul. */
function topic(name: string): string {
  const c = name.trim().charCodeAt(name.trim().length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return `${name}${(c - 0xac00) % 28 ? '은' : '는'}`;
  return `${name}은(는)`;
}

/** 2. 시간이 새는 곳: worst first, then the longest standing; a way in on each row. */
function LeakBlock({ leaks, paused, now, act, onNext }: { leaks: Leak[]; paused: HubMode[]; now: number; act: (l: Leak) => { label: string; run?: () => void }; onNext: ((runId: string) => void) | null }) {
  const row = (l: Leak) => {
    const stand = standText(l.since, now);
    const a = act(l);
    return (
      <li key={l.key} className={`ov-leak-row ${l.tone}`} data-leak={l.key}>
        <i className={`hub-dot ${l.tone}`} aria-hidden="true" />
        <span className="t">
          {(l.src ?? l.who) && <b className={`hub-who${l.src ? ' src' : ''}`}>{l.src ?? l.who}</b>}
          <span className="what">{l.text}{l.more > 0 && <span className="hint"> 외 {l.more}건</span>}</span>
        </span>
        <span className={`ov-stand${stand ? '' : ' none'}`}>{stand ?? (l.kind === 'alert' ? '시작 기록 없음' : '')}</span>
        <span className="ov-acts">
          {onNext && l.canNext && l.runId && <button type="button" className="ov-next" onClick={() => onNext(l.runId!)} aria-label={`${l.src ?? l.who ?? l.text} 다음 작업`}>다음 작업</button>}
          {a.run ? <button type="button" className="ov-go" onClick={a.run}>{a.label} <ChevronRightIcon /></button> : <span className="ov-go idle">{a.label}</span>}
        </span>
        {l.sub && <Clamp className="ov-sub2" text={l.sub} />}
      </li>
    );
  };
  return (
    <section className="ov-q ov-leaks" aria-labelledby="ov-q-leak" data-testid="ov-leaks">
      <header className="ov-qh"><h2 id="ov-q-leak">시간이 새는 곳</h2><QFig n={leaks.length} unit="곳" none="없음" /><span className="n">급하고 오래된 순</span></header>
      {leaks.length === 0
        ? <p className="ov-none">새는 곳 없음. 막히거나 반복되는 문제가 보이지 않아요.</p>
        : <ol className="ov-leak-list">{leaks.slice(0, LEAK_SHOWN).map(row)}</ol>}
      {leaks.length > LEAK_SHOWN && (
        <details className="ov-more"><summary>나머지 {leaks.length - LEAK_SHOWN}곳</summary><ol className="ov-leak-list">{leaks.slice(LEAK_SHOWN).map(row)}</ol></details>
      )}
      {paused.length > 0 && (
        <p className="ov-paused" data-testid="ov-paused" title={paused.map((m) => `${m.name}: ${m.paused!.signal}`).join('\n')}>
          {topic(paused.map((m) => m.name).join(', '))} 일부러 멈춰 둔 상태라 새는 곳으로 세지 않았어요{paused[0]!.paused!.since ? ` · ${relTime(paused[0]!.paused!.since, now)}부터` : ''}.
        </p>
      )}
    </section>
  );
}

/** 3. 정하실 일: at most three, each one press to 승인 or 보류; a merge, deploy or anything that runs goes through the confirm. */
function DecideBlock({ data, drafts, now, onApprove, onHold, onUnhold, lockedLabel }: {
  data: ReturnType<typeof decisionsOf>; drafts: { title: string; why: string }[]; now: number; lockedLabel: string;
  onApprove: (d: Decide) => void; onHold: (id: string) => void; onUnhold: () => void;
}) {
  return (
    <section className="ov-q ov-decide" aria-labelledby="ov-q-decide" data-testid="ov-decide">
      <header className="ov-qh"><h2 id="ov-q-decide">정하실 일</h2>{data && <QFig n={data.items.length} unit="건" none="없음" />}<span className="n">사장님만 정할 수 있는 것</span></header>
      {!data ? <p className="ov-none">승인 요청을 읽지 못했어요. 이 서버는 승인함을 보내지 않아요.</p> : (
        <>
          {data.items.length === 0
            ? <p className="ov-none">지금 정하실 일 없음{drafts.length ? '. 참모장 초안만 아래에 있어요.' : ''}</p>
            : (
              <ul className="ov-decide-list">
                {data.items.map((d) => (
                  <li key={d.item.id} className="ov-ask" data-decide={d.item.id}>
                    <span className="ov-ask-who"><b className="hub-who">{d.who}</b><span className="at">{relTime(d.item.createdAt, now)} 요청</span></span>
                    <p className="ov-ask-t">{d.text}</p>
                    {d.detail && <Clamp className="ov-ask-d" text={d.detail} />}
                    <span className="ov-ask-btns">
                      <button type="button" className="ctl-btn ghost sm" onClick={() => onHold(d.item.id)}>보류</button>
                      <button type="button" className="ctl-btn solid sm" onClick={() => onApprove(d)}>{d.weighty ? '확인하고 승인' : '승인'}</button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          {data.locked.length > 0 && <p className="ov-locked">{[...new Set(data.locked.map((a) => a.lockedLabel ?? lockedLabel))].join(', ')} {data.locked.length}건은 여기서 정하지 않아요</p>}
          {data.old.length > 0 && <p className="ov-locked" data-testid="ov-decide-old">24시간 넘은 요청 {data.old.length}건은 승인함 ‘오래됨’에 접어 뒀어요</p>}
          {data.held.length > 0 && <p className="ov-held">보류한 일 {data.held.length}건 <button type="button" className="ov-link" onClick={onUnhold}>다시 꺼내기</button></p>}
        </>
      )}
      {drafts.length > 0 && (data?.items.length ?? 0) < 3 && (
        <div className="ov-drafts" data-testid="ov-drafts">
          <p className="ov-drafts-h">참모장이 올린 초안, 승인함에는 아직 없음</p>
          <ul className="ov-decide-list">
            {drafts.slice(0, 3 - (data?.items.length ?? 0)).map((c) => (
              <li key={c.title} className="ov-ask draft"><p className="ov-ask-t">{say(c.title)}</p>{sayOrNull(c.why) && <Clamp className="ov-ask-d" text={sayOrNull(c.why)!} />}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

const KST = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

/**
 * The 개요 (BRIEF21): three answers and nothing in front of them — what the agents did since the owner last looked, where
 * time is leaking, and the few things only the owner can decide. One sentence on top says which of the three matters
 * now; the 자개 inlay keeps every mode one press away. The rest — 추천 다음 작업, the full 승인함, limits, records, the
 * server — is folded underneath, closed until asked for. Every figure is read from a feed; an empty answer says 아직 없음.
 */
export function HubOverview({ status, error, loading, fetchedAt, now, pushOn, onOpenMode, onRefresh }: { status: HubStatus | null; error: string | null; loading: boolean; fetchedAt: number | null; now: number; pushOn: boolean; onOpenMode: (m: HubModeKey) => void; onRefresh: () => void }) {
  const modes = status?.modes ?? [];
  const game = status?.game ?? null;
  const ctl = useCtl();
  const st = ctl?.feed.state ?? null;
  const { org: orgRead, refresh: refreshOrg } = useOrgFeed();
  const org = orgRead ?? null;
  const feedRuns = ctl?.feed.runs ?? null;
  const runs = useMemo(() => retitleRuns(feedRuns, org), [feedRuns, org]);
  const [window_] = useState(() => sinceOf(readSeen(), now));
  useEffect(() => { writeSeen(markSeen(readSeen(), Date.now())); }, []);
  const [held, setHeld] = useState<DecideHeld>(readDecideHeld);
  const [recOpen, setRecOpen] = useState(false);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [ask, setAsk] = useState<Decide | null>(null);
  const [report, setReport] = useState<RunItem | null>(null);
  const [nextOf, setNextOf] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);

  const did = useMemo(() => didOf(runs, game, window_.since, now), [runs, game, window_.since, now]);
  const leaks = useMemo(() => leaksOf(modes, game, st, runs, now), [modes, game, st, runs, now]);
  const decide = useMemo(() => decisionsOf(st, held, now), [st, held, now]);
  const recs = useMemo(() => (st ? recommend({ modes, ctl: st, runs, now }) : null), [modes, st, runs, now]);
  const recIds = useMemo(() => new Set((recs ?? []).map((r) => r.id)), [recs]);
  const map = useMemo(() => opsMapOf({ modes, game, ctl: st, runs, recs, since: window_.since, now, org }), [modes, game, st, runs, recs, window_.since, now, org]);
  // 운영 고리's buttons: org jobs through the org's act.sh, MSG's own leftover runs through the hub's stop; both feeds re-read after
  const opsActions = useMemo<OpsActions | undefined>(() => {
    if (!ctl) return undefined;
    const api = ctl.feed.api;
    return {
      org: !!api.orgAct,
      run: async (a: OpsAct) => {
        try {
          if (a.kind === 'clean') {
            let n = 0, last: unknown = null;
            for (const pid of a.pids) { try { await api.stop(a.run, pid); n++; } catch (err) { last = err; } }
            if (!n) throw last instanceof Error ? last : new Error('프로세스를 멈추지 못했어요');
            return n === a.pids.length ? `프로세스 ${n}개에 정지 신호를 보냈어요` : `프로세스 ${a.pids.length}개 중 ${n}개에 정지 신호를 보냈어요`;
          }
          if (!api.orgAct) throw new Error('이 서버에서는 조직 작업을 다룰 수 없어요');
          const r = await api.orgAct(a.kind === 'cap-add' ? { action: 'cap-add', n: a.n } : { action: a.kind, id: a.job });
          return r.msg || '처리했어요';
        } finally { refreshOrg(); ctl.feed.refresh(); }
      },
    };
  }, [ctl, refreshOrg]);
  const label = sinceLabel(window_.since, window_.first, now);
  const fetched = relTime(fetchedAt ? new Date(fetchedAt).toISOString() : null, now);
  const tone = leaks.some((l) => l.tone === 'bad') ? 'bad' : decide?.items.length || leaks.length ? 'warn' : 'ok';
  const doneN = did.done.length;
  const sub = runs === null
    ? '작업 기록은 이 서버에서 읽지 못했어요'
    : `${label} 에이전트가 ${doneN ? `${doneN}건을 끝냈고` : '끝낸 작업은 아직 없고'}, ${did.working.length ? `${did.working.length}건을 하고 있어요` : '지금 하는 작업은 없어요'}`;

  const hold = (id: string) => { const h = { ...held, [id]: true as const }; setHeld(h); writeDecideHeld(h); };
  const unhold = () => { setHeld({}); writeDecideHeld({}); };
  const approve = async (d: Decide) => {
    if (!ctl) return;
    if (d.weighty) { setAsk(d); return; }
    setBusy(d.item.id); setFail(null);
    try { await ctl.feed.api.decide(d.item.id, 'approve', ''); ctl.feed.refresh(); }
    catch (err) { setFail(`승인을 기록하지 못했어요${err instanceof Error && !isTechnical(err.message) ? ` · ${plain(err.message)}` : ''}`); }
    finally { setBusy(null); }
  };
  // a leak row's way in: the matching 원인 조사 card, the running job, the report, or the mode's page
  const leakAct = (l: Leak): { label: string; run?: () => void } => {
    if (l.runId) { const r = runs?.find((x) => x.id === l.runId); return r && (r.hasReport || r.summary) ? { label: r.hasReport ? '보고서' : '봇 기록', run: () => setReport(r) } : { label: '기록 없음' }; }
    if (l.kind === 'engines' || l.kind === 'limit') return { label: '한도 보기', run: () => openFold('ov-fold-limits') };
    if (!l.mode) return { label: '' };
    if (runs?.some((r) => isLive(r) && r.mode === l.mode)) return { label: '조사 중' };
    const locked = st?.modes[l.mode]?.locked;
    if (l.kind === 'alert' && st && !locked && recIds.has(`mode:${l.mode}`)) return { label: '원인 조사 맡기기', run: () => { setRecOpen(true); setFocus({ id: `mode:${l.mode}`, n: Date.now() }); } };
    return { label: '보기', run: () => onOpenMode(l.mode as HubModeKey) };
  };
  const openFold = (id: string) => {
    const el = document.getElementById(id);
    if (el instanceof HTMLDetailsElement) el.open = true;
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const today = game ? (game.last7.at(-1)?.day ?? game.since) : '';
  const pendingAll = st?.approvals.pending.length ?? 0;
  // 다음 작업 needs a hub that drafts it and controls that are not read-only
  const onNext = ctl?.feed.api.nextDraft && ctl.feed.api.next ? setNextOf : null;
  const loop = st?.loop ?? null;
  // the boss's weekly summary and the usage audit, one line each, newest file in the title
  const weekly = [st?.weekly?.boss, st?.weekly?.audit].flatMap((w, i) => (w?.line ? [{ key: i ? 'audit' : 'boss', line: w.line, path: w.path ?? '' }] : []));

  return (
    <div className="hub-page ov" data-testid="hub-overview">
      <div className="ov-bar">
        <span className="ov-when">{KST.format(now)} 기준</span>
        <span className="ov-ro">{ctl ? '보기는 자유, 조치는 확인한 뒤에만 실행' : '읽기 전용'}</span>
        <button type="button" className="ov-reload" onClick={onRefresh} disabled={loading} aria-label="지금 새로고침"><ReloadIcon /> <span className="pill-label">{loading ? '불러오는 중…' : '새로고침'}</span></button>
      </div>
      {error && <div className="hub-notice" role="alert">상태를 불러오지 못했어요{isTechnical(error) ? '' : `. ${plain(error)}`}{status ? `. 마지막 성공 ${fetched}` : ''}</div>}
      {!status && !error && <div className="hub-notice muted hub-loading" role="status">상태를 불러오는 중…</div>}
      {status && (
        <>
          <header className={`ov-lead ${tone}`} data-testid="hub-lead">
            <h1 className="ov-say">{headlineOf({ decide: decide ? decide.items.length : null, leaks, old: decide?.old.length })}</h1>
            <p className="ov-sub">{sub}</p>
            {weekly.length > 0 && (
              <p className="ov-weekly" data-testid="ov-weekly">
                {weekly.map((w) => <span key={w.key} title={w.path}>{w.line}</span>)}
              </p>
            )}
          </header>
          <OpsMap map={map} modes={modes} now={now} fetched={fetched} onOpenMode={onOpenMode} orgLoading={orgRead === undefined} actions={opsActions} />
          <div className="ov-three">
            <DidBlock did={did} label={label} runs={runs !== null} now={now} onReport={(id) => { const r = runs?.find((x) => x.id === id); if (r) setReport(r); }} onNext={onNext} />
            <LeakBlock leaks={leaks} paused={modes.filter((m) => m.paused)} now={now} act={leakAct} onNext={onNext} />
            <DecideBlock data={decide} drafts={map.ownerCards} now={now} lockedLabel={st?.lockedLabel ?? ''} onApprove={(d) => { if (busy !== d.item.id) void approve(d); }} onHold={hold} onUnhold={unhold} />
          </div>
          {fail && <p className="hub-notice" role="alert">{fail}</p>}
          <div className="ov-folds">
            {st && (
              <details className="sec ov-fold" id="ov-fold-rec" open={recOpen} onToggle={(e) => setRecOpen((e.currentTarget as HTMLDetailsElement).open)}>
                <summary><span className="sec-title">추천 다음 작업</span><span className="n">원인 조사, 이어서 하기, 결과 확인, 직접 입력</span></summary>
                <div className="b"><Recommendations modes={modes} now={now} focus={focus} /></div>
              </details>
            )}
            {st && (
              <details className="sec ov-fold" id="ov-fold-inbox">
                <summary><span className="sec-title">승인함 전체</span><span className="n">{pendingAll ? `대기 ${pendingAll}건, 최근 결정 포함` : '대기 없음, 최근 결정 포함'}</span></summary>
                <div className="b" id="hub-inbox"><ApprovalInbox now={now} /></div>
              </details>
            )}
            {loop?.goals && loop.goals.length > 0 && (
              <details className="sec ov-fold" id="ov-fold-goals" data-testid="ov-goals">
                <summary><span className="sec-title">탭 목표</span><span className="n">{goalsLine(loop.goals)}</span></summary>
                <div className="b"><GoalList goals={loop.goals} now={now} /></div>
              </details>
            )}
            {ctl && loop && (
              <details className="sec ov-fold" id="ov-fold-loop" data-testid="ov-loop">
                <summary><span className="sec-title">자가 개선 루프</span><span className="n">{loopLine(loop, now)}</span></summary>
                <div className="b"><LoopPanel feed={ctl.feed} loop={loop} now={now} /></div>
              </details>
            )}
            {game && game.limits.length > 0 && (
              <details className="sec ov-fold" id="ov-fold-limits">
                <summary><span className="sec-title">계정 한도</span><span className="n">이번 주 사용량, 눈금은 {LIMIT_TICK}%</span></summary>
                <div className="b gx-limits" id="hub-limits"><Limits limits={game.limits} now={now} /></div>
              </details>
            )}
            {game && (
              <details className="sec ov-fold" id="ov-fold-record">
                <summary><span className="sec-title">기록과 업적</span><span className="n">무장애 {game.streak}일, 해결 {game.resolved.length}건, 업적 {game.achievements.filter((a) => a.earned).length}/{game.achievements.length}</span></summary>
                <div className="b ov-record">
                  <Streak game={game} today={today} />
                  <Resolved items={game.resolved.slice(0, 8)} now={now} />
                  <Badges items={game.achievements} />
                  <p className="gx-foot">무장애와 해결 기록은 한국 날짜 기준, 최근 90일. 10분 안에 사라진 알림은 해결로 세지 않아요.</p>
                </div>
              </details>
            )}
            <details className="sec ov-fold" data-testid="hub-server">
              <summary><span className="sec-title">서버 상태</span><span className="n">갱신 {fetched}</span></summary>
              <div className="b">
                <div className="kv one">
                  <div><span>컴퓨터</span><b>{status.host}</b></div>
                  <div><span>상태 생성</span><b>{relTime(status.generated_at, now)}</b></div>
                  <div><span>마지막 수신</span><b>{fetchedAt ? relTime(new Date(fetchedAt).toISOString(), now) : '—'}</b></div>
                  <div><span>갱신</span><b>{pushOn ? '변화가 있을 때마다 바로 (15초마다 점검)' : '15초마다 확인'}</b></div>
                  <div><span>상태 뜻</span><b>{Object.values(STATE_LABEL).join(' / ')}</b></div>
                </div>
              </div>
            </details>
          </div>
        </>
      )}
      {ask && ctl && (
        <CtlConfirm
          title="이 요청을 승인할까요?"
          confirmLabel="승인"
          onClose={() => setAsk(null)}
          onConfirm={async () => { await ctl.feed.api.decide(ask.item.id, 'approve', ''); ctl.feed.refresh(); }}
        >
          <p><b>{ask.text}</b></p>
          <p className="ctl-muted">{ask.who} 요청</p>
          <p className="ctl-muted">{ask.item.hook ? '승인하면 요청한 쪽의 실행이 시작돼요.' : '결정은 기록으로만 남아요.'}</p>
        </CtlConfirm>
      )}
      {nextOf && ctl && <NextTask feed={ctl.feed} runId={nextOf} onClose={() => setNextOf(null)} onShowRuns={ctl.openRuns} />}
      {report && <RunViewer run={report} what="report" onClose={() => setReport(null)} />}
    </div>
  );
}
