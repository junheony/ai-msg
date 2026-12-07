import { useEffect, useMemo, useState } from 'react';
import { LIMIT_TICK } from '../../shared/hub-game';
import type { HubGame, HubGameLimit, HubMode, HubResolved, HubStatus } from '../../shared/hub-types';
import { ChevronRightIcon, ReloadIcon } from './HubIcons';
import { isTechnical, plain } from './plain';
import { shownModes, STATE_LABEL, type HubModeKey } from './modes';
import { OpsMap, type OpsActions } from './OpsMap';
import { useOrgFeed } from './orgApi';
import { opsMapOf, retitleRuns, type OpsAct } from './opsmap';
import { relTime, spanText, untilTime } from './time';
import { DAY_MS, modeLabel, isLive, LEAK_SHOWN, leaksOf, markSeen, readDecideHeld, readSeen, sinceOf, standText, writeDecideHeld, writeSeen, type DecideHeld, type Leak } from './briefing';
import { Glance } from './Glance';
import { TodayRings } from './game/TodayRings';
import { StreakStrip } from './game/StreakStrip';
import { TodayMid } from './game/TodayMid';
import { DoneHeatmap } from './game/DoneHeatmap';
import { RecordCard } from './game/RecordCard';
import { OpsHealth } from './game/OpsHealth';
import { BadgeGrid, BadgeToast } from './game/Badges';
import './game/game.css';
import { OverviewBoard } from './OverviewBoard';
import { seatsOf } from './board';
import { activityVerdict, tabActivityOf } from './tabActivity';
import { ownerDecisionsOf } from './glance';
import { overviewBoardOn } from '../features';
import { InfraStrip } from './InfraStrip';
import { InfraMap } from './InfraMap';
import { useInfraState } from './infraApi';
import { ApprovalInbox, inboxFoldNote } from './controls/Approvals';
import { useCtl } from './controls/context';
import { Recommendations } from './controls/Recommend';
import { recommend } from './controls/recommend';
import type { RunItem } from './controls/types';
import { RunViewer } from './controls/Runs';
import { LoopPanel, loopLine } from './controls/Loop';
import { GoalList, goalsLine } from './controls/Goals';
import { NextTask } from './controls/NextTask';
import { CardButtons, GroupButtons, isHidden } from './controls/CardButtons';
import { StallRegrade } from './controls/StallRegrade';
import { BotAudit, botAuditLine } from './BotAudit';
import { LocalLlm, localLlmLine } from './LocalLlm';
import type { CardAction, CardBody, ControlsState } from './controls/types';
import type { HoldWait } from '../../server/hub/hold';
import { ownerText, sessionName } from '../../shared/devtext';
import { HEALTH_WORD, type HealthView } from '../../shared/health-view';
import { DECIDE_HASH } from './attention';


/** 해결 기록: a 주의 that left, struck through, with how long it stood. */
function groupResolved(items: HubResolved[]): HubResolved[][] {
  const map = new Map<string, HubResolved[]>();
  for (const r of items) {
    const arr = map.get(r.text) ?? [];
    arr.push(r);
    map.set(r.text, arr);
  }
  return [...map.values()];
}

function resolvedRow(r: HubResolved, now: number) {
  return (
    <li key={`${r.mode}-${r.resolvedAt}-${r.text}`} className={r.level}>
      <span className="t"><i className="ov-dot-ok" aria-hidden="true" /><b className="hub-who">{r.modeName}</b><span>{plain(r.text)}</span><span className="hint">{spanText(r.tookMs)} 만에 해결</span></span>
      <span className="at">{relTime(r.resolvedAt, now)}</span>
    </li>
  );
}

function Resolved({ items, now }: { items: HubResolved[]; now: number }) {
  if (items.length === 0) return <p className="ov-none">아직 없음</p>;
  const groups = groupResolved(items).slice(0, 8);
  return (
    <ul className="ov-resolved" aria-label="해결 기록">
      {groups.map((g) => {
        if (g.length === 1) return resolvedRow(g[0]!, now);
        const avg = Math.round(g.reduce((s, r) => s + r.tookMs, 0) / g.length);
        const latest = g.reduce((a, b) => (Date.parse(a.resolvedAt) >= Date.parse(b.resolvedAt) ? a : b));
        return (
          <li key={g[0]!.text} className={`ov-resolved-g ${latest.level}`}>
            <details>
              <summary>
                <span className="t"><i className="ov-dot-ok" aria-hidden="true" /><span>{plain(g[0]!.text)} ×{g.length} · 평균 {spanText(avg)} 만에 해결 · 최근 {relTime(latest.resolvedAt, now)}</span></span>
              </summary>
              <ul>{g.map((r) => resolvedRow(r, now))}</ul>
            </details>
          </li>
        );
      })}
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
function HealthChecks({ h, now }: { h: HealthView; now: number }) {
  const rank = { bad: 0, warn: 1, ok: 2 } as const;
  const rows = [...h.checks].sort((a, b) => rank[a.level] - rank[b.level]);
  return (
    <div className="ov-health" data-testid="ov-health">
      <p className={`ov-health-say ${h.level}`}><b>{h.word}</b> · {h.say} <span className="gl-quiet">· 점검 {relTime(h.at, now)}</span></p>
      <ul className="ov-health-list">
        {rows.map((c) => <li key={c.id} className={c.level}><span className="ov-health-lv">{HEALTH_WORD[c.level]}</span><span className="ov-health-k">{c.label}</span><span className="ov-health-v">{c.say}</span></li>)}
      </ul>
      <details className="gl-fold" data-testid="ov-health-raw"><summary>자세히</summary>
        <ul className="gl-raw-list">
          {rows.map((c) => <li key={c.id}>{c.id} · {c.raw}</li>)}
          <li>마지막 조치 · {h.action.act === 'none' ? '없음' : h.action.act === 'request' ? '재시작 요청' : '확인 필요 카드'}{h.action.why ? ` — ${h.action.why}` : ''}</li>
          {h.incident.restartAskedAt && <li>최근 재시작 요청 · {relTime(h.incident.restartAskedAt, now)}{h.incident.requestId ? ` · ${h.incident.requestId}` : ''}{h.incident.cardId ? ` · 카드 ${h.incident.cardId}` : ''}</li>}
        </ul>
      </details>
    </div>
  );
}

export function HubOverview({ status, error, loading, fetchedAt, now, pushOn, onOpenMode, onRefresh }: { status: HubStatus | null; error: string | null; loading: boolean; fetchedAt: number | null; now: number; pushOn: boolean; onOpenMode: (m: HubModeKey) => void; onRefresh: () => void }) {
  const modes = status?.modes ?? [];
  const game = status?.game ?? null;
  const ctl = useCtl();
  const st = ctl?.feed.state ?? null;
  const health = st?.glance?.health ?? null;
  // 배포 큐가 모으는 중이면 접힌 줄에서도 보이게: '배포 대기 n건 · hh:mm 적용' (health/judge.ts 의 문구 그대로)
  const deployWait = health?.checks.find((c) => c.id === 'deploy' && c.say.startsWith('배포 대기'))?.say ?? null;
  const healthCounts = health ? [['위험', health.checks.filter((c) => c.level === 'bad').length], ['주의', health.checks.filter((c) => c.level === 'warn').length]].filter(([, n]) => n).map(([w, n]) => ` · ${w} ${n}`).join('') : '';
  const { view: infra, retry: retryInfra, attemptAt: infraAt } = useInfraState();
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
  const leakAct = (l: Leak): { label: string; run?: () => void; link?: boolean } => {
    // a report only when there is one (owner, 2026-11-15: a grey 기록 없음 on every row said nothing)
    if (l.runId) { const r = runs?.find((x) => x.id === l.runId); return r && (r.hasReport || r.summary) ? { label: r.hasReport ? '보고서' : '봇 기록', run: () => setReport(r), link: true } : { label: '' }; }
    if (l.kind === 'engines' || l.kind === 'limit') return { label: '한도 보기', run: () => openFold('ov-fold-limits') };
    if (!l.mode) return { label: '' };
    if (runs?.some((r) => isLive(r) && r.mode === l.mode)) return { label: '조사 중' };
    const locked = st?.modes[l.mode]?.locked;
    // with card buttons the row's own 원인 조사 맡기기 is the button; this link is only the way to the details
    if (l.kind === 'alert' && st && !locked && !ctl?.feed.api.cardAct && recIds.has(`mode:${l.mode}`)) return { label: '원인 조사 맡기기', run: () => { setRecOpen(true); setFocus({ id: `mode:${l.mode}`, n: Date.now() }); } };
    return { label: ctl?.feed.api.cardAct ? '자세히' : '보기', run: () => onOpenMode(l.mode as HubModeKey) };
  };
  const reportOf = (runId: string | null | undefined): (() => void) | null => {
    const r = runId ? runs?.find((x) => x.id === runId) : null;
    return r?.hasReport ? () => setReport(r) : null;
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
  // 구조도 → 상세 카드: open the fold, then bring the machine's own card (or block) into view
  const openInfraCard = (target: string | null) => {
    const fold = document.getElementById('ov-fold-infra');
    if (fold instanceof HTMLDetailsElement) fold.open = true;
    const go = () => {
      const el = target ? document.querySelector(`#ov-fold-infra [data-testid="${CSS.escape(target)}"]`) : null;
      if (el instanceof HTMLDetailsElement) el.open = true;
      (el ?? fold)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    };
    requestAnimationFrame(go);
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
  const today = game ? (game.last7.at(-1)?.day ?? game.since) : '';
  const pendingAll = st?.approvals.pending.length ?? 0;
  // 다음 작업 needs a hub that drafts it and controls that are not read-only
  const onNext = ctl?.feed.api.nextDraft && ctl.feed.api.next ? setNextOf : null;
  const loop = st?.loop ?? null;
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
    <div className="hub-page ov" data-testid="hub-overview">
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
          <InfraMap view={infra} now={now} onOpenCards={openInfraCard} onRetry={retryInfra} attemptAt={infraAt} />
          <Glance st={st} feed={ctl?.feed ?? null} runs={runs} now={now} held={held} onHold={hold} onUnhold={unhold}
            onReport={(id) => { const r = runs?.find((x) => x.id === id); if (r) setReport(r); }} onNext={onNext} onOpenInbox={() => openFold('ov-fold-inbox')}
            modes={modes} game={game} onOpenMode={(m) => onOpenMode(m as HubModeKey)}
            {...(act ? { sayOf: (n: number | null) => activityVerdict(act.rows, n), lean: true } : {})}
            stamp={<span className="gl-stamp" title={`${KST.format(now)} 기준${ctl ? '' : ' · 읽기 전용'}`}><time className="num">{HM.format(now)}</time><button type="button" className="gl-reload" onClick={onRefresh} disabled={loading} aria-busy={loading} aria-label="지금 새로고침" title="새로고침"><ReloadIcon /></button></span>} />
          <div className="gm-today-row" data-testid="gm-today-row">
            <TodayRings game={game ?? undefined} decided={st?.approvals.decided ?? null} now={now} />
            {game && <TodayMid game={game} />}
            {game && <StreakStrip game={game} />}
          </div>
          {act && <OverviewBoard rows={act.rows} counts={act.counts} seats={seats} now={now} onOpenMode={onOpenMode} />}
          <div className="ov-three ov-rest">
            <LeakBlock leaks={leaks} paused={modes.filter((m) => m.paused)} waits={st?.waits ?? []} now={now} act={leakAct} reportOf={reportOf} onNext={onNext} st={st} old={weeklyOld} />
          </div>
          {weeklyNew.length > 0 && (
            <div className="ov-weekly" data-testid="ov-weekly">
              {weeklyNew.map((w) => <span key={w.key}>{w.line}</span>)}
            </div>
          )}
          {st?.botAudit && st.botAudit.items.length > 0 && (
            <div className="ov-folds ov-folds-audit">
              <details className="sec ov-fold" id="ov-fold-botaudit" data-testid="ov-botaudit">
                <summary><span className="sec-title">봇 감사</span><span className="n">{botAuditLine(st.botAudit)}</span></summary>
                <div className="b"><BotAudit view={st.botAudit} api={ctl!.feed.api} onFiled={ctl!.feed.refresh} /></div>
              </details>
            </div>
          )}
          {st?.localLlm && (st.localLlm.calls > 0 || !st.localLlm.enabled) && (
            <div className="ov-folds ov-folds-audit">
              <details className="sec ov-fold" id="ov-fold-localllm" data-testid="ov-localllm">
                <summary><span className="sec-title">로컬 LLM</span><span className="n">{localLlmLine(st.localLlm)}</span></summary>
                <div className="b"><LocalLlm view={st.localLlm} /></div>
              </details>
            </div>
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
                <summary><span className="sec-title">승인함 전체</span><span className="n">{inboxFoldNote(pendingAll, st.approvals.decided.length)}</span></summary>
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
                <summary><span className="sec-title">기록과 업적</span><span className="n">무장애 {game.streak}일 · 해결 {game.resolved.length}건</span></summary>
                <div className="b ov-record">
                  <OpsHealth game={game} />
                  <div className="gm-record-row" data-testid="gm-record-row">
                    <DoneHeatmap doneByDay={game.doneByDay} today={today} />
                    <RecordCard records={game.records} today={today} />
                  </div>
                  <Resolved items={game.resolved} now={now} />
                  <BadgeGrid items={game.achievements} earnedAt={game.badgeEarnedAt} />
                  <p className="gx-foot">무장애와 해결 기록은 한국 날짜 기준, 최근 90일. 10분 안에 사라진 알림은 해결로 세지 않아요.</p>
                </div>
              </details>
            )}
            <details className="sec ov-fold" data-testid="hub-server">
              <summary><span className="sec-title">서버 상태</span><span className="n">{health ? `${health.word} · 점검 ${health.checks.length}개${healthCounts}${deployWait ? ` · ${deployWait}` : ''}` : '점검 기록 없음'} · 갱신 {fetched}</span></summary>
              <div className="b">
                {health && <HealthChecks h={health} now={now} />}
                <div className="kv one">
                  <div><span>컴퓨터</span><b>{status.host}</b></div>
                  <div><span>상태 생성</span><b>{relTime(status.generated_at, now)}</b></div>
                  <div><span>마지막 수신</span><b>{fetchedAt ? relTime(new Date(fetchedAt).toISOString(), now) : '—'}</b></div>
                  <div><span>갱신</span><b>{pushOn ? '변화가 있을 때마다 바로 (15초마다 점검)' : '15초마다 확인'}</b></div>
                  <div><span>상태 뜻</span><b>{Object.values(STATE_LABEL).join(' / ')}</b></div>
                </div>
              </div>
            </details>
            <details className="sec ov-fold" id="ov-fold-infra" data-testid="ov-fold-infra">
              <summary><span className="sec-title">인프라 자세히</span><span className="n">장비별 상세, 내 인프라, AWS 서버</span></summary>
              <div className="b">
                <div id="ov-infra-extras" />
                <InfraStrip view={infra} now={now} />
              </div>
            </details>
          </div>
        </>
      )}
      <BadgeToast game={game ?? undefined} />
      {nextOf && ctl && <NextTask feed={ctl.feed} runId={nextOf} onClose={() => setNextOf(null)} onShowRuns={ctl.openRuns} />}
      {report && <RunViewer run={report} what="report" onClose={() => setReport(null)} />}
    </div>
  );
}
