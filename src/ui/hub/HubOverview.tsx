import { useEffect, useMemo, useState } from 'react';
import { LIMIT_TICK } from '../../shared/hub-game';
import type { HubAchievement, HubGame, HubGameLimit, HubMode, HubResolved, HubStatus } from '../../shared/hub-types';
import { ChevronRightIcon, GameIcon, ReloadIcon } from './HubIcons';
import { isTechnical, plain } from './plain';
import { STATE_LABEL, type HubModeKey } from './modes';
import { OpsMap, type OpsActions } from './OpsMap';
import { useOrgFeed } from './orgApi';
import { opsMapOf, retitleRuns, type OpsAct } from './opsmap';
import { relTime, spanText, untilTime } from './time';
import { modeLabel, isLive, LEAK_SHOWN, leaksOf, markSeen, readDecideHeld, readSeen, sinceOf, standText, writeDecideHeld, writeSeen, type DecideHeld, type Leak } from './briefing';
import { Glance } from './Glance';
import { ApprovalInbox } from './controls/Approvals';
import { useCtl } from './controls/context';
import { Recommendations } from './controls/Recommend';
import { recommend } from './controls/recommend';
import type { RunItem } from './controls/types';
import { RunViewer } from './controls/Runs';
import { LoopPanel, loopLine } from './controls/Loop';
import { GoalList, goalsLine } from './controls/Goals';
import { NextTask } from './controls/NextTask';
import { CardButtons, isHidden } from './controls/CardButtons';
import { StallRegrade } from './controls/StallRegrade';
import type { CardAction, CardBody, ControlsState } from './controls/types';
import type { HoldWait } from '../../server/hub/hold';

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

/** The topic particle after a name: 은 after a final consonant, 는 after a vowel; 은(는) when the last letter is not Hangul. */
function topic(name: string): string {
  const c = name.trim().charCodeAt(name.trim().length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return `${name}${(c - 0xac00) % 28 ? '은' : '는'}`;
  return `${name}은(는)`;
}

/** 2. 시간이 새는 곳: worst first, then the longest standing; a way in on each row. */
/** A leak's buttons by what it is: an alert is looked into or muted, a stopped run retried or repaired. */
function leakButtons(l: Leak, locked: boolean): { main: CardAction[]; more: CardAction[] } {
  if (locked) return { main: ['mute'], more: [] };
  if (l.kind === 'blocked') return { main: ['retry', 'investigate'], more: ['repair', 'tidy'] };
  if (l.kind === 'stall') return { main: ['repair', 'investigate'], more: l.regrade ? ['retry', 'regrade', 'tidy'] : ['retry', 'tidy'] };
  if (l.kind === 'limit' || l.kind === 'engines') return { main: ['mute'], more: [] };
  return { main: ['investigate', 'mute'], more: ['repair', 'tidy'] };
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

function LeakBlock({ leaks, paused, waits, now, act, onNext, st }: { leaks: Leak[]; paused: HubMode[]; waits: HoldWait[]; now: number; act: (l: Leak) => { label: string; run?: () => void }; onNext: ((runId: string) => void) | null; st: ControlsState | null }) {
  const row = (l: Leak) => {
    const stand = standText(l.since, now);
    const a = act(l);
    const b = leakButtons(l, !!(l.mode && st?.modes[l.mode]?.locked));
    return (
      <li key={l.key} className={`ov-leak-row ${l.tone}`} data-leak={l.key}>
        <i className={`hub-dot ${l.tone}`} aria-hidden="true" />
        <span className="t">
          {(l.src ?? l.who) && <b className={`hub-who${l.src ? ' src' : ''}`}>{l.src ?? l.who}</b>}
          <span className="what">{l.text}{l.more > 0 && <span className="hint" title={`같은 곳 알림 ${l.more}건 더`}> +{l.more}</span>}</span>
          {l.kind === 'stall' && <StallRegrade root={l.key.slice('stall:'.length)} />}
        </span>
        <span className={`ov-stand${stand ? '' : ' none'}`}>{stand ?? (l.kind === 'alert' ? '시작 기록 없음' : '')}</span>
        <span className="ov-acts">
          {onNext && l.canNext && l.runId && <button type="button" className="ov-next" onClick={() => onNext(l.runId!)} aria-label={`${l.src ?? l.who ?? l.text} 다음 작업`}>다음 작업</button>}
          {a.run ? <button type="button" className="ov-go" onClick={a.run}>{a.label} <ChevronRightIcon /></button> : <span className="ov-go idle">{a.label}</span>}
        </span>
        {l.sub && <Clamp className="ov-sub2" text={l.sub} />}
        <CardButtons card={leakCard(l)} main={b.main} more={b.more} />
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
        <details className="ov-more quiet"><summary>+{leaks.length - LEAK_SHOWN}곳</summary><ol className="ov-leak-list">{leaks.slice(LEAK_SHOWN).map(row)}</ol></details>
      )}
      {waits.length > 0 && (
        <p className="ov-paused" data-testid="ov-waits" title={waits.map((w) => `${hiddenName(w.key)}: ${w.why}`).join('\n')}>
          오너 결정이나 정해진 시각을 기다리는 {waits.length}곳은 세지 않았어요.
        </p>
      )}
      <Hidden st={st} now={now} />
      {paused.length > 0 && (
        <p className="ov-paused" data-testid="ov-paused" title={paused.map((m) => `${m.name}: ${m.paused!.signal}`).join('\n')}>
          {topic(paused.map((m) => m.name).join(', '))} 일부러 멈춰 둔 상태라 새는 곳으로 세지 않았어요{paused[0]!.paused!.since ? ` · ${relTime(paused[0]!.paused!.since, now)}부터` : ''}.
        </p>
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
  const [report, setReport] = useState<RunItem | null>(null);
  const [nextOf, setNextOf] = useState<string | null>(null);

  // muted and tidied cards leave the lists (Hidden lists them with a way back)
  const leaks = useMemo(() => leaksOf(modes, game, st, runs, now).filter((l) => !isHidden(st, l.key, now)), [modes, game, st, runs, now]);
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
  const fetched = relTime(fetchedAt ? new Date(fetchedAt).toISOString() : null, now);

  const hold = (id: string) => { const h = { ...held, [id]: true as const }; setHeld(h); writeDecideHeld(h); };
  const unhold = () => { setHeld({}); writeDecideHeld({}); };
  // a leak row's way in: the matching 원인 조사 card, the running job, the report, or the mode's page
  const leakAct = (l: Leak): { label: string; run?: () => void } => {
    if (l.runId) { const r = runs?.find((x) => x.id === l.runId); return r && (r.hasReport || r.summary) ? { label: r.hasReport ? '보고서' : '봇 기록', run: () => setReport(r) } : { label: '기록 없음' }; }
    if (l.kind === 'engines' || l.kind === 'limit') return { label: '한도 보기', run: () => openFold('ov-fold-limits') };
    if (!l.mode) return { label: '' };
    if (runs?.some((r) => isLive(r) && r.mode === l.mode)) return { label: '조사 중' };
    const locked = st?.modes[l.mode]?.locked;
    // with card buttons the row's own 원인 조사 맡기기 is the button; this link is only the way to the details
    if (l.kind === 'alert' && st && !locked && !ctl?.feed.api.cardAct && recIds.has(`mode:${l.mode}`)) return { label: '원인 조사 맡기기', run: () => { setRecOpen(true); setFocus({ id: `mode:${l.mode}`, n: Date.now() }); } };
    return { label: ctl?.feed.api.cardAct ? '자세히' : '보기', run: () => onOpenMode(l.mode as HubModeKey) };
  };
  // 일지·한 일 → the request's row in 한눈에 (opened if folded), never a second copy of it
  const toDecide = (id?: string) => {
    const el = (id && document.querySelector(`[data-decide="${CSS.escape(id)}"]`)) || document.getElementById('gl-say');
    const fold = el?.closest('details');
    if (fold) fold.open = true;
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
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
  // a line from an earlier KST day is shown dimmed as 지난 기록 (no newer value exists to replace it)
  const kst = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(0, 10);
  const weekly = [st?.weekly?.boss, st?.weekly?.audit].flatMap((w, i) => (w?.line ? [{ key: i ? 'audit' : 'boss', line: w.line, path: w.path ?? '', old: !w.at || kst(Date.parse(w.at)) !== kst(now) }] : []));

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
          <Glance st={st} feed={ctl?.feed ?? null} runs={runs} now={now} held={held} onHold={hold} onUnhold={unhold}
            onReport={(id) => { const r = runs?.find((x) => x.id === id); if (r) setReport(r); }} onNext={onNext} onOpenInbox={() => openFold('ov-fold-inbox')} />
          <div className="ov-three ov-rest">
            <LeakBlock leaks={leaks} paused={modes.filter((m) => m.paused)} waits={st?.waits ?? []} now={now} act={leakAct} onNext={onNext} st={st} />
          </div>
          {weekly.length > 0 && (
            <p className="ov-weekly" data-testid="ov-weekly">
              {weekly.map((w) => <span key={w.key} title={w.path} className={w.old ? 'old' : undefined} data-old={w.old ? '1' : undefined}>{w.old && <em className="ov-old">지난 기록 · </em>}{w.line}</span>)}
            </p>
          )}
          <details className="sec ov-fold" id="ov-fold-ops" data-testid="ov-fold-ops">
            <summary><span className="sec-title">운영 고리</span><span className="n">조직 기록과 허브 기록, 현장별 상태</span></summary>
            <div className="b"><OpsMap map={map} modes={modes} now={now} fetched={fetched} onOpenMode={onOpenMode} orgLoading={orgRead === undefined} actions={opsActions} onDecide={toDecide} /></div>
          </details>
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
      {nextOf && ctl && <NextTask feed={ctl.feed} runId={nextOf} onClose={() => setNextOf(null)} onShowRuns={ctl.openRuns} />}
      {report && <RunViewer run={report} what="report" onClose={() => setReport(null)} />}
    </div>
  );
}
