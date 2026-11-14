import type { HubGame, HubMode } from '../../shared/hub-types';
import { ORG_JOB_RE, type OrgJob, type OrgSnapshot, type OrgVerdict } from '../../shared/org-types';
import { alertText, approvalText, isLive, modeLabel, runMode, runText, verbOf } from './briefing';
import { say } from '../../shared/human-text';
import { spanText } from './time';
import type { Rec } from './controls/recommend';
import type { ControlsState, RunItem } from './controls/types';

/**
 * BRIEF23: the 개요 as the map of an organisation that runs itself — one loop, five stations, read off the feeds the hub
 * already has. Nothing here is estimated: a station whose role has no agent behind it yet says 연결 안 됨 and shows the
 * real thing that stands in for it today (the hub's rules plan, the engine picker routes). A hand-off is lit only when
 * something real sits in it.
 *
 *   계획 (참모장) → 배분 (PM) → 실행 (워커) → 검증 (채점자) → 학습 → back to 계획
 *
 * When the org loop's state is there (BRIEF23 addendum, GET /api/hub/org), its 참모장 plan, PM queue, 채점자 grades and
 * 교훈 fill those stations, and the dial is today's 채점자 pass rate: pass over pass + fail, with 한도 대기 and 오너 확인
 * left out. Without it the dial falls back to the share of finished reports whose last line says DONE (a run stopped by a
 * used-up quota is not a verdict on the work, so it is left out) — the workers' own STATUS line, and it says so.
 */

export type StationId = 'plan' | 'route' | 'work' | 'grade' | 'learn';
export const STATIONS: readonly StationId[] = ['plan', 'route', 'work', 'grade', 'learn'];

export interface Station {
  id: StationId;
  /** The role, as the org would name it. */
  role: string;
  /** What it does in the loop. */
  verb: string;
  /** null = an agent holds the role; else the plain reason nobody does yet. */
  unlinked: string | null;
  /** The one figure (null = nothing to count, shown as words). */
  figure: number | null;
  unit: string;
  /** One line of what is true there now. */
  line: string;
  /** A second, quieter line (how the role is held today). */
  note: string | null;
  /** Something real is in this station right now (a worker running, a job waiting, a verdict in the last half hour). */
  active: boolean;
  /** The one thing the owner can do here with a tap (PM: today's job cap is used up → raise it). */
  act?: OpsAct | null;
}

/** A hand-off from a station to the next; lit when `n` > 0. */
/** `live` = work is crossing this hand-off right now (a worker is running), the only hand-off that may move. */
export interface Flow { from: StationId; to: StationId; n: number; label: string; live: boolean }

export interface Worker { key: string; engine: string; who: string; mode: string | null; text: string; since: string | null }

export interface Grade {
  /** 'org' = the 채점자's verdicts today; 'report' = the workers' own last lines in the window. */
  source: 'org' | 'report';
  done: number; partial: number; blocked: number; total: number; checks: number;
  /** Graded but left out of the rate (한도 대기, 오너 확인). */
  held: number;
}

/** `text` is `subject` + `verb`; the subject is what the entry is about, so one job's start, grade and retry group as one. */
export interface LogEntry { key: string; at: string; stage: StationId | 'field'; who: string; subject: string; verb: string; text: string; tone: 'ok' | 'warn' | 'bad' | 'info' }

/** One thing in the log with everything that happened to it, newest first; `steps` oldest first, repeats folded. */
export interface LogGroup {
  key: string; at: string; stage: LogEntry['stage']; who: string; subject: string;
  /** The latest step's word and tone: what is true of it now. */
  verb: string; tone: LogEntry['tone'];
  steps: { verb: string; tone: LogEntry['tone']; n: number }[];
  count: number;
  /** A verdict, a failure or a warning: shown louder than the routine starts and hand-offs. */
  loud: boolean;
  /** The pending request this row is about (its card is in 정하실 일). */
  approvalId?: string;
}

/**
 * What a tap on the 운영 고리 can do. The org loop's jobs (ids `ORG_JOB_RE`) go through its act.sh: start a queued job now,
 * take it out of the queue, stop a stalled one's processes and grade it, raise today's cap. MSG's own runs (~/jobs, a
 * worktree) that left processes behind go through the hub's own stop: SIGTERM to each of their stoppable live PIDs.
 */
export type OpsAct =
  | { kind: 'start' | 'drop' | 'stop'; job: string }
  | { kind: 'cap-add'; n: number }
  | { kind: 'clean'; run: string; pids: number[] };

/** How much one tap raises today's org job cap by. */
export const CAP_STEP = 4;

/** A piece of work on its way round the loop now: a running worker, or one of today's org jobs. */
export interface Moving {
  key: string; title: string; who: string;
  /** The station it is at: 배분 (queued), 실행 (running), 검증 (graded). */
  at: 'route' | 'work' | 'grade';
  /** The verdict, once graded. */
  verdict: string | null; tone: LogEntry['tone'];
  since: string | null;
  /** Not moving although it still says it is: why (a worker gone quiet, a queued job nobody started). Listed last. */
  stalled: string | null;
  /** The taps this card offers, in order (none = nothing the hub can do about it from here). */
  acts?: OpsAct[];
}

export interface OpsMap {
  stations: Record<StationId, Station>;
  moving: Moving[];
  flows: Flow[];
  workers: Worker[];
  grade: Grade | null;
  log: LogEntry[];
  /** Bots in the field that are raising a 주의 now (not paused). */
  signals: number;
  /** 참모장's drafts for 정하실 일 (not in the 승인함). */
  ownerCards: { title: string; why: string }[];
  /** The org loop's state files were read. */
  orgLinked: boolean;
  /** msg-autopilot's last 24 h: merges made, branches still blocked, fix jobs sent (the ship step's own number). */
  autoMerge: { merged: number; blocked: number; fixJobs: number } | null;
}

const ENGINE_LABEL: Record<string, string> = { claude: 'Claude', codex: 'GPT', hermes: 'GPT' };
/** The worker's model family, as the owner says it (codex and hermes both run on the OpenAI seats). */
export const engineName = (id: string | null | undefined, ctl: ControlsState | null): string =>
  (id && ENGINE_LABEL[id]) || ctl?.engines.find((e) => e.id === id)?.label || '';

const t = (iso: string | null | undefined): number => { const v = Date.parse(iso ?? ''); return Number.isFinite(v) ? v : NaN; };
const endOf = (r: RunItem): number => t(r.endedAt ?? r.updatedAt);
const quotaStop = (r: RunItem): boolean => r.limitHit || /limit|한도/i.test(r.status ?? '');
/** A queued org job nobody started for this long is stuck at 배분, not on its way. */
export const ROUTE_STALE_MS = 3 * 3_600_000;
/** A running org job with no live worker behind it for this long has stopped. */
const ORG_RUN_STALE_MS = 30 * 60_000;
const FINAL_WORD: Partial<Record<RunItem['statusKind'], string>> = { done: '완료', blocked: '막힘', partial: '일부만 끝남' };
/** Why a run with a live PID is not running: its report is in and only the processes it started stayed, or its log went quiet. */
export function stallText(r: RunItem, now: number): string | null {
  if (!r.alive || isLive(r)) return null;
  if (r.stalled === 'reported') {
    const n = r.pids.filter((p) => p.alive).length;
    return `보고서는 ${FINAL_WORD[r.statusKind] ?? '끝남'}, 띄워 둔 프로세스 ${n}개만 남음`;
  }
  const moved = t(r.movedAt ?? r.updatedAt);
  return Number.isFinite(moved) ? `로그가 ${spanText(now - moved)}째 그대로` : '로그 갱신 없음';
}

export interface OpsInput {
  modes: HubMode[];
  game: HubGame | null;
  ctl: ControlsState | null;
  runs: RunItem[] | null;
  recs: Rec[] | null;
  /** The 개요's window start (지난번 이후). */
  since: number;
  now: number;
  /** The org loop's state; null = not linked. */
  org?: OrgSnapshot | null;
}

const KST_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
const dayOf = (ms: number) => KST_DAY.format(ms);
const VERDICT: Record<OrgVerdict, { word: string; tone: LogEntry['tone'] }> = {
  pass: { word: '통과', tone: 'ok' }, fail: { word: '다시 하기', tone: 'bad' }, blocked_ok: { word: '한도 대기', tone: 'info' }, needs_owner: { word: '오너 확인 필요', tone: 'warn' },
};
/** A job's goal as a short title: its first clause. */
export const goalTitle = (goal: string): string => {
  let src = goal.replace(/`([^`]*)`/g, '$1');
  // asides and paths are detail ("`/`(90%, 남은 175G)와 …"): the title is the words around them
  for (let i = 0; i < 3 && /\([^()]*\)/.test(src); i++) src = src.replace(/\s*\([^()]*\)/g, '');
  src = src.replace(/(^|\s)[/~][^\s]*?(?:와|과|에서|의|을|를|은|는|에)?(?=\s|$)/g, '$1').replace(/\s{2,}/g, ' ').trim();
  const g = src.split(/(?<=[.。])\s|,\s/)[0]!.replace(/[.。]$/, '').trim();
  const h = g ? say(g) : '작업';
  return h.length > 34 ? `${h.slice(0, 33).trimEnd()}…` : h;
};
const firstSentence = (s: string) => s.split(/(?<=[.。])\s/)[0]!.trim();

export const LOG_SHOWN = 8;

/** Today's org job cap is used up: as many started as the day allows. */
const capHit = (b: OrgSnapshot['budgets']): boolean =>
  !!b && b.maxJobsPerDay !== null && b.maxJobsPerDay > 0 && b.startedToday !== null && b.startedToday >= b.maxJobsPerDay;

/**
 * The one rule every tap on a job or run passes first: nothing until the run list has been read (a job only looks
 * stalled for want of it), and nothing on a locked (trading) run — act.sh has no lock check of its own.
 */
const mayAct = (runsKnown: boolean, run: RunItem | undefined): boolean => runsKnown && !run?.locked;

/**
 * A run whose processes outlived its work (report in, or log gone quiet). An org job the queue still calls running is
 * stopped and graded by the org's act.sh; anything else (MSG's own run, or an org job already graded, which act.sh
 * would refuse) gets SIGTERM on each live PID the hub may stop. Nothing stoppable, nothing offered.
 */
function cleanActs(r: RunItem, orgState: OrgJob['state'] | undefined, orgKnown: boolean): OpsAct[] {
  if (!mayAct(true, r)) return [];
  const orgJob = r.root === 'jobs' && ORG_JOB_RE.test(r.name);
  // Until the org feed is read we can't tell running (act.sh stop, which grades) from graded (PID stop) — offer nothing.
  if (orgJob && !orgKnown) return [];
  if (orgJob && orgState === 'running') return [{ kind: 'stop', job: r.name }];
  const pids = r.pids.filter((p) => p.alive && p.stoppable).map((p) => p.pid);
  return pids.length ? [{ kind: 'clean', run: r.id, pids }] : [];
}

/**
 * An org job's taps by its queue state: a queued one (ready, or waiting on quota — act.sh start takes both) can start
 * now, unless every worker seat is taken, or leave the queue; a running one that stopped can be stopped and graded.
 */
function jobActs(j: OrgJob, run: RunItem | undefined, runsKnown: boolean, seatsFull: boolean): OpsAct[] {
  if (!ORG_JOB_RE.test(j.id) || !mayAct(runsKnown, run)) return [];
  if (j.state === 'ready' || j.state === 'waiting_quota') return [...(seatsFull ? [] : [{ kind: 'start' as const, job: j.id }]), { kind: 'drop', job: j.id }];
  if (j.state === 'running') return [{ kind: 'stop', job: j.id }];
  return [];
}

export function opsMapOf({ modes, game, ctl, runs, recs, since, now, org = null }: OpsInput): OpsMap {
  const rs = runs ?? [];
  const runsKnown = runs !== null;
  const o = org?.linked ? org : null;
  const today = dayOf(now);
  const isToday = (iso: string | null) => !!iso && Number.isFinite(t(iso)) && dayOf(t(iso)) === today;
  // the 채점자's last word on each job today (a job sent back and done again counts once, as its latest verdict)
  const latest = new Map<string, NonNullable<OrgSnapshot['grades']>[number]>();
  for (const g of o?.grades ?? []) if (isToday(g.at) && t(g.at) <= now + 60_000 && !latest.has(g.job)) latest.set(g.job, g);
  const verdicts = [...latest.values()];
  const orgLessons = (o?.grades ?? []).filter((g) => isToday(g.at)).reduce((n, g) => n + g.lessons.length, 0);
  const jobGoal = new Map<string, string>((o?.jobs ?? []).map((j: OrgJob) => [j.id, goalTitle(j.goal)]));
  const inWindow = (ms: number) => Number.isFinite(ms) && ms >= since && ms <= now + 60_000;
  const alive = rs.filter(isLive);
  const stuck = rs.filter((r) => r.alive && !isLive(r));
  const launched = rs.filter((r) => inWindow(t(r.startedAt)));
  const finished = rs.filter((r) => !isLive(r) && inWindow(endOf(r)) && (r.statusKind === 'done' || r.statusKind === 'partial' || r.statusKind === 'blocked'));
  const graded = finished.filter((r) => !(r.statusKind === 'blocked' && quotaStop(r)));
  const cleared = (game?.resolved ?? []).filter((x) => inWindow(t(x.resolvedAt)));

  const vc = (v: OrgVerdict) => verdicts.filter((g) => g.verdict === v).length;
  const grade: Grade | null = o?.grades ? {
    source: 'org', done: vc('pass'), partial: 0, blocked: vc('fail'), total: vc('pass') + vc('fail'), checks: 0, held: vc('blocked_ok') + vc('needs_owner'),
  } : runs === null ? null : {
    source: 'report', held: 0,
    done: graded.filter((r) => r.statusKind === 'done').length,
    partial: graded.filter((r) => r.statusKind === 'partial').length,
    blocked: graded.filter((r) => r.statusKind === 'blocked').length,
    total: graded.length,
    checks: graded.filter((r) => r.statusKind !== 'blocked' && verbOf(r) === '검증').length,
  };
  const learned = graded.filter((r) => r.statusKind !== 'blocked' && verbOf(r) === '배움').length;
  const lessons = graded.filter((r) => r.statusKind !== 'done').length;
  const reportLine = graded.length ? `작업 끝줄로는 ${graded.length}건 중 ${graded.filter((r) => r.statusKind === 'done').length}건 완료` : null;
  const plan = o?.plan ?? null;
  const queue = o?.queue ?? null;
  const budgets = o?.budgets ?? null;

  const workers: Worker[] = alive.map((r) => ({ key: r.id, engine: engineName(r.engine, ctl), who: modeLabel(runMode(r)), mode: runMode(r), text: runText(r), since: r.startedAt }));
  const recentVerdict = verdicts.some((g) => now - t(g.at) <= 30 * 60_000);
  const fam = new Map<string, number>();
  for (const w of workers) if (w.engine) fam.set(w.engine, (fam.get(w.engine) ?? 0) + 1);
  const goRecs = recs?.filter((r) => r.lane === 'go') ?? null;
  const usable = ctl?.engines.filter((e) => e.available) ?? [];
  const next = ctl ? (usable.find((e) => e.id === ctl.suggested) ?? usable[0] ?? null) : null;

  const stations: Record<StationId, Station> = {
    plan: o ? {
      id: 'plan', role: '참모장', verb: '계획', unlinked: null,
      figure: plan ? plan.items.length : 0, unit: '건',
      line: plan ? firstSentence(plan.summary) || `오늘 계획 ${plan.items.length}건` : '오늘 계획은 아직 없음',
      note: plan?.engine === 'script' ? '규칙으로 쓴 계획, 모델 참모장은 아직 연결 안 됨' : null, active: false,
    } : {
      id: 'plan', role: '참모장', verb: '계획', unlinked: '참모장 에이전트는 아직 연결 안 됨',
      figure: goRecs ? goRecs.length : null, unit: '건',
      line: goRecs === null ? '추천을 읽지 못했어요' : goRecs.length ? `지금은 허브 규칙이 다음 작업 ${goRecs.length}건을 제안` : '지금은 허브 규칙이 맡고, 제안할 다음 작업은 없음',
      note: null, active: false,
    },
    route: o && queue ? {
      id: 'route', role: 'PM', verb: '배분', unlinked: null,
      figure: budgets?.startedToday ?? null, unit: budgets?.maxJobsPerDay ? `/${budgets.maxJobsPerDay}` : '건',
      line: [`대기 ${queue.ready}`, `실행 ${queue.running}`, `완료 ${queue.done}`, queue.waitingQuota ? `한도 대기 ${queue.waitingQuota}` : ''].filter(Boolean).join(', '),
      note: budgets?.startedToday !== null && budgets?.startedToday !== undefined ? `오늘 시작한 작업${budgets.maxJobsPerDay ? `, 하루 ${budgets.maxJobsPerDay}건까지` : ''}` : null,
      active: queue.ready + queue.running > 0,
      act: capHit(budgets) ? { kind: 'cap-add', n: CAP_STEP } : null,
    } : {
      id: 'route', role: 'PM', verb: '배분', unlinked: 'PM 에이전트는 아직 연결 안 됨',
      figure: ctl ? usable.length : null, unit: `/${ctl?.engines.length ?? 0}`,
      line: !ctl ? '엔진 상태를 읽지 못했어요' : next ? `다음 작업은 ${engineName(next.id, ctl) || next.label} 쪽으로 자동 선택` : '쓸 수 있는 엔진이 없어 배분을 멈춤',
      note: null, active: false,
    },
    work: {
      id: 'work', role: '워커', verb: '실행', unlinked: null,
      figure: runs ? alive.length : null, unit: budgets?.maxConcurrent ? `/${budgets.maxConcurrent}명` : '명',
      line: runs === null ? '작업 목록을 읽지 못했어요' : alive.length
        ? [...fam].map(([k, n]) => `${k} ${n}`).join(', ') + ' 실행 중'
        : '지금 실행 중인 워커 없음',
      note: stuck.length ? `프로세스만 남고 멈춘 작업 ${stuck.length}건` : null, active: alive.length > 0,
    },
    grade: grade?.source === 'org' ? {
      id: 'grade', role: '채점자', verb: '검증', unlinked: null,
      figure: verdicts.length, unit: '건',
      line: verdicts.length ? [`통과 ${grade.done}`, grade.blocked ? `다시 하기 ${grade.blocked}` : '', grade.held ? `대기 ${grade.held}` : ''].filter(Boolean).join(', ') : '오늘 채점한 작업은 아직 없음',
      note: reportLine, active: recentVerdict,
    } : {
      id: 'grade', role: '채점자', verb: '검증', unlinked: '독립 채점자는 아직 연결 안 됨',
      figure: grade ? grade.total : null, unit: '건',
      line: !grade ? '보고서를 읽지 못했어요' : grade.total ? `보고서 ${grade.total}건을 끝줄로 채점${grade.checks ? `, 검증 작업 ${grade.checks}건` : ''}` : '채점할 보고서가 아직 없음',
      note: null, active: false,
    },
    learn: {
      id: 'learn', role: '되먹임', verb: '학습', unlinked: null,
      figure: runs || game || o ? cleared.length + learned + orgLessons : null, unit: '건',
      line: [orgLessons ? `채점 교훈 ${orgLessons}건` : '', cleared.length ? `풀린 문제 ${cleared.length}건` : '', learned ? `조사 ${learned}건` : '', lessons ? `막힌 보고서 ${lessons}건` : ''].filter(Boolean).join(', ') || '이번 창에 배운 것은 아직 없음',
      note: o?.lessons ? (o.lessons.length ? `다음 계획에 넘긴 교훈 ${o.lessons.length}건` : '다음 계획에 넘긴 교훈은 아직 없음') : null,
      active: false,
    },
  };

  // every card the hub's rules raise comes from a result or a standing problem: that is the loop closing
  const fed = (goRecs?.length ?? 0) + (o?.lessons?.length ?? 0);
  const flows: Flow[] = [
    { from: 'plan', to: 'route', n: o ? (o.jobs ?? []).filter((j) => isToday(j.queuedAt)).length : launched.filter((r) => r.launchedByMsg).length, label: '맡김', live: false },
    { from: 'route', to: 'work', n: launched.length, label: '시작', live: alive.length > 0 },
    grade?.source === 'org' ? { from: 'work', to: 'grade', n: verdicts.length, label: '채점', live: false } : { from: 'work', to: 'grade', n: finished.length, label: '보고서', live: false },
    { from: 'grade', to: 'learn', n: lessons + learned + cleared.length + orgLessons, label: '교훈', live: false },
    { from: 'learn', to: 'plan', n: fed, label: '다음 계획', live: false },
  ];

  // the log: the loop's own events, newest first — each one a record the hub already keeps
  const log: LogEntry[] = [];
  const add = (key: string, at: string, stage: LogEntry['stage'], who: string, subject: string, verb: string, tone: LogEntry['tone']) =>
    log.push({ key, at, stage, who, subject, verb, text: `${subject} ${verb}`, tone });
  for (const r of rs) {
    const who = [engineName(r.engine, ctl), modeLabel(runMode(r))].filter(Boolean).join(' · ');
    if (Number.isFinite(t(r.startedAt))) add(`s:${r.id}`, r.startedAt!, 'work', who, runText(r), '시작', 'info');
    if (!isLive(r) && Number.isFinite(endOf(r)) && r.statusKind !== 'none' && r.statusKind !== 'other') {
      const word = r.statusKind === 'done' ? '통과' : r.statusKind === 'partial' ? '일부만 끝남' : quotaStop(r) ? '한도로 멈춤' : '막힘';
      add(`e:${r.id}`, new Date(endOf(r)).toISOString(), 'grade', who, runText(r), word, r.statusKind === 'done' ? 'ok' : r.statusKind === 'partial' || quotaStop(r) ? 'warn' : 'bad');
    }
  }
  for (const a of ctl?.approvals.pending ?? []) add(`a:${a.id}`, a.createdAt, 'plan', modeLabel(a.mode), approvalText(a), '승인 요청', 'warn');
  for (const a of ctl?.approvals.decided ?? []) if (a.decision) add(`d:${a.id}`, a.decision.at, 'route', modeLabel(a.mode), approvalText(a), a.decision.status === 'approved' ? '승인됨' : '반려됨', 'info');
  for (const x of game?.resolved ?? []) add(`r:${x.mode}-${x.resolvedAt}-${x.text}`, x.resolvedAt, 'learn', x.modeName, alertText(x.text, x.modeName), '풀림', 'ok');
  for (const a of game?.open ?? []) add(`o:${a.mode}-${a.text}`, a.since, 'field', a.modeName, alertText(a.text, a.modeName), '주의 시작', a.level === 'bad' ? 'bad' : 'warn');
  if (plan?.at) add(`p:${plan.date}`, plan.at, 'plan', '참모장', `오늘 계획 ${plan.items.length}건`, '작성', 'info');
  for (const j of o?.jobs ?? []) if (j.queuedAt) add(`q:${j.id}`, j.queuedAt, 'route', 'PM', goalTitle(j.goal), `배정${j.engine ? `, ${engineName(j.engine, ctl) || j.engine}` : ''}`, 'info');
  for (const g of o?.grades ?? []) {
    const v = VERDICT[g.verdict];
    add(`g:${g.job}-${g.at}`, g.at, 'grade', '채점자', jobGoal.get(g.job) ?? '작업', `${v.word}${g.score !== null ? ` ${g.score}점` : ''}${g.lessons.length ? `, 교훈 ${g.lessons.length}건` : ''}`, v.tone);
  }
  const sorted = log.filter((e) => Number.isFinite(t(e.at)) && t(e.at) <= now + 60_000).sort((a, b) => t(b.at) - t(a.at));

  const signals = modes.filter((m) => !m.paused && m.alerts.some((a) => a.level === 'bad' || a.level === 'warn')).length;
  const moving: Moving[] = workers.map((w) => ({ key: w.key, title: w.text, who: [w.engine, w.who].filter(Boolean).join(' · '), at: 'work' as const, verdict: null, tone: 'info' as const, since: w.since, stalled: null }));
  const orgState = new Map((o?.jobs ?? []).map((j) => [j.id, j.state]));
  const stalled: Moving[] = stuck.map((r) => ({
    key: r.id, title: runText(r), who: [engineName(r.engine, ctl), modeLabel(runMode(r))].filter(Boolean).join(' · '),
    at: 'work' as const, verdict: '멈춤', tone: 'warn' as const, since: r.movedAt ?? r.updatedAt, stalled: stallText(r, now), acts: cleanActs(r, orgState.get(r.name), o !== null),
  }));
  const runOf = new Map(rs.map((r) => [r.name, r]));
  const seatsFull = !!budgets?.maxConcurrent && (queue?.running ?? 0) >= budgets.maxConcurrent;
  for (const j of o?.jobs ?? []) {
    if (!isToday(j.queuedAt) && j.state === 'done') continue;
    const title = goalTitle(j.goal);
    if ([...moving, ...stalled].some((m) => m.title === title || m.key === `jobs:${j.id}`)) continue;
    const v = latest.get(j.id)?.verdict ?? j.grade;
    const who = engineName(j.engine, ctl);
    const run = runOf.get(j.id);
    const acts = jobActs(j, run, runsKnown, seatsFull);
    const stop = (since: string | null, why: string) => stalled.push({ key: `j:${j.id}`, title, who, at: j.state === 'running' ? 'work' : 'route', verdict: '멈춤', tone: 'warn', since, stalled: why, acts });
    if (j.state === 'running') {
      // the org's queue says running; the job folder's processes say whether it is — and with no run list read yet,
      // nothing says it is not
      const age = now - t(j.startedAt);
      if (!runsKnown) moving.push({ key: `j:${j.id}`, title, who, at: 'work', verdict: null, tone: 'info', since: j.startedAt, stalled: null });
      else if (run && !isLive(run) && !run.working) stop(j.startedAt, stallText(run, now) ?? '실행 프로세스가 없음');
      else if (!run && age > ORG_RUN_STALE_MS) stop(j.startedAt, '실행 프로세스를 찾지 못함');
      else moving.push({ key: `j:${j.id}`, title, who, at: 'work', verdict: null, tone: 'info', since: j.startedAt, stalled: null });
    } else if (j.state === 'done') moving.push({ key: `j:${j.id}`, title, who, at: 'grade', verdict: v ? VERDICT[v].word : null, tone: v ? VERDICT[v].tone : 'info', since: j.finishedAt, stalled: null });
    else if (now - t(j.queuedAt) > ROUTE_STALE_MS && !(o?.queue?.running)) {
      stop(j.queuedAt, `배분 후 ${spanText(now - t(j.queuedAt))}째 시작 안 됨${j.state === 'waiting_quota' ? ', 한도 대기' : ''}`);
    } else moving.push({ key: `j:${j.id}`, title, who, at: 'route', verdict: j.state === 'waiting_quota' ? '한도 대기' : null, tone: 'info', since: j.queuedAt, stalled: null, acts });
  }
  // what is moving first; what only says it is, last, with its reason
  moving.push(...stalled);

  return { stations, moving, flows, workers, grade, log: sorted, signals, ownerCards: plan?.ownerCards ?? [], orgLinked: !!o, autoMerge: o?.autopilot ? { merged: o.autopilot.merged, blocked: o.autopilot.blocked, fixJobs: o.autopilot.fixJobs } : null };
}

/** The word a step is known by in a trail: 「다시 하기 20점, 교훈 2건」 → 다시 하기, 「배정, Claude」 → 배정. */
const stepWord = (verb: string) => verb.replace(/,.*$/, '').replace(/\s\d+점$/, '').trim();

/**
 * The log, one row per thing: a job's 배정, 시작, 채점 and retries, or one bot's same 주의 raised again, fold into one row
 * with its steps in order (a repeat shows as ×n). The 채점자 and PM name the job by its goal and the worker names it by
 * its run title, which are the same words once retitled, so a job reads as one row from 배정 to 통과. A bot's alert
 * whose words differ only in their numbers folds too.
 */
export function groupLog(log: LogEntry[]): LogGroup[] {
  const by = new Map<string, LogEntry[]>();
  for (const e of log) {
    // a bot's alert raised, cleared and raised again with new numbers is the same leak: one row
    const alert = e.key.startsWith('o:') || e.key.startsWith('r:');
    const k = alert ? `f:${e.who}:${e.subject.replace(/[\d.,]+/g, '#')}` : `w:${e.subject}`;
    const xs = by.get(k);
    if (xs) xs.push(e); else by.set(k, [e]);
  }
  return [...by.entries()].map(([key, xs]) => {
    const last = xs[0]!;
    const steps: LogGroup['steps'] = [];
    for (const e of [...xs].reverse()) {
      const w = stepWord(e.verb);
      const p = steps.at(-1);
      if (p && p.verb === w) { p.n += 1; p.tone = e.tone; } else steps.push({ verb: w, tone: e.tone, n: 1 });
    }
    const who = xs.find((e) => e.stage === 'work' || e.stage === 'field')?.who ?? last.who;
    const ask = xs.find((e) => e.key.startsWith('a:'));
    return { key, at: last.at, stage: last.stage, who, subject: last.subject, verb: last.verb, tone: last.tone, steps, count: xs.length, loud: last.tone === 'bad' || last.tone === 'warn' || last.stage === 'grade', ...(ask ? { approvalId: ask.key.slice(2) } : {}) };
  });
}

/** An org job's brief is headed by its job id, so its run would be titled with a slug; give it the job's goal instead. */
export function retitleRuns(runs: RunItem[] | null, org: OrgSnapshot | null): RunItem[] | null {
  if (!runs || !org?.linked || !org.jobs.length) return runs;
  const goal = new Map(org.jobs.filter((j) => j.goal).map((j) => [j.id, goalTitle(j.goal)]));
  return runs.map((r) => (goal.has(r.name) && (r.title === r.name || !r.title.trim()) ? { ...r, title: goal.get(r.name)! } : r));
}

/**
 * The loop as one strip (the 운영 고리 redesign, 2026-11-09): six cells in loop order, each one number with a label that
 * says what the number counts, and one line of what stands behind it. The figures are the stations' and hand-offs'
 * own; a cell with nothing read says so (`figure` null) instead of a zero.
 */
export interface StripCell {
  id: StationId | 'hand';
  verb: string;
  figure: number | null;
  /** Read right after the figure: "/8", "건", "/6 통과". */
  unit: string;
  /** What the figure counts, in words. */
  means: string;
  /** One line behind it; `tone` colours it only when it is a problem. */
  detail: string | null;
  tone: 'warn' | 'bad' | null;
  /** The role has no agent yet: the reason. */
  unlinked: string | null;
  active: boolean;
  /** 검증 only: pass / sent back / held, for the segmented bar. */
  split?: { pass: number; fail: number; held: number };  /** 배분 only: the tap the PM's cap state offers (오늘 한도 +4 once today's cap is used up). */
  act?: OpsAct | null;
}

export function stripOf(map: OpsMap): StripCell[] {
  const s = map.stations, org = map.orgLinked, g = map.grade, hand = map.flows[0]!;
  const cell = (c: Omit<StripCell, 'tone' | 'active' | 'unlinked'> & Partial<Pick<StripCell, 'tone' | 'active' | 'unlinked'>>): StripCell => ({ tone: null, active: false, unlinked: null, ...c });
  const work = s.work, route = s.route;
  const grade: StripCell = !g ? cell({ id: 'grade', verb: '검증', figure: null, unit: '', means: '채점 결과', detail: s.grade.line, unlinked: s.grade.unlinked })
    : g.source === 'org' ? cell({
      id: 'grade', verb: '검증', figure: g.total ? g.done : 0, unit: g.total ? `/${g.total} 통과` : '건',
      means: g.total ? `오늘 채점 통과 ${Math.round((g.done / g.total) * 100)}%` : '오늘 채점한 작업',
      detail: g.blocked ? `다시 하기 ${g.blocked}건${g.held ? `, 한도·오너 대기 ${g.held}건 제외` : ''}` : g.held ? `한도·오너 대기 ${g.held}건은 통과율에서 뺌` : g.total ? '오늘 판정 모두 통과' : null,
      tone: g.blocked ? 'bad' : null, active: s.grade.active, split: { pass: g.done, fail: g.blocked, held: g.held },
    }) : cell({
      id: 'grade', verb: '검증', figure: g.done, unit: `/${g.total} 완료`, means: '보고서 끝줄 기준 완료',
      detail: [g.partial ? `일부만 ${g.partial}건` : '', g.blocked ? `막힘 ${g.blocked}건` : ''].filter(Boolean).join(', ') || (g.total ? '모두 끝까지 끝남' : '채점할 보고서 없음'),
      tone: g.blocked ? 'bad' : g.partial ? 'warn' : null, unlinked: s.grade.unlinked, split: { pass: g.done, fail: g.blocked + g.partial, held: 0 },
    });
  // the ship step comes after the grade: the loop is only done when something reaches main, so its count sits with 검증
  const am = map.autoMerge;
  if (am) {
    const line = `자동 머지 24시간 ${am.merged}건${am.blocked ? ` · 막힌 브랜치 ${am.blocked}개` : ''}`;
    grade.detail = grade.detail ? `${grade.detail} · ${line}` : line;
    if (!am.merged && am.blocked && !grade.tone) grade.tone = 'warn';
  }
  return [
    cell({ id: 'plan', verb: '계획', figure: s.plan.figure, unit: s.plan.unit, means: org ? '오늘 계획에 오른 작업' : '허브 규칙이 제안한 다음 작업', detail: s.plan.line, unlinked: s.plan.unlinked }),
    // without the org the count is of runs MSG launched, so an unread job list is a dash, not 0
    cell({ id: 'hand', verb: '맡김', figure: org || s.work.figure !== null ? hand.n : null, unit: '건', means: org ? '오늘 PM에 넘긴 작업' : '지난번 이후 MSG가 띄운 작업', detail: org || s.work.figure !== null ? null : '작업 목록을 읽지 못했어요' }),
    cell({
      id: 'route', verb: '배분', figure: route.figure, unit: route.unit,
      means: route.unlinked ? '쓸 수 있는 엔진 / 전체' : route.unit.startsWith('/') ? '오늘 시작 / 하루 한도' : '오늘 시작한 작업',
      // the org queue counts only its own jobs; 실행 counts every worker, so the queue line says whose it is
      detail: route.unlinked ? route.line : `조직 대기열 ${route.line}`, unlinked: route.unlinked, active: route.active, act: route.act,
    }),
    cell({
      id: 'work', verb: '실행', figure: work.figure, unit: work.unit, means: work.unit.startsWith('/') ? '지금 도는 워커 전체 / 동시 한도' : '지금 도는 워커 전체',
      detail: work.note ?? work.line, tone: work.note ? 'warn' : null, active: work.active,
    }),
    grade,
    cell({ id: 'learn', verb: '학습', figure: s.learn.figure, unit: s.learn.unit, means: '교훈·풀린 문제·조사', detail: s.learn.line, active: s.learn.active }),
  ];
}
