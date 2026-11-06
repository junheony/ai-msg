import type { HubGame, HubMode } from '../../shared/hub-types';
import type { OrgJob, OrgSnapshot, OrgVerdict } from '../../shared/org-types';
import { humanize, modeLabel, runMode, verbOf } from './briefing';
import { plain, slugName } from './plain';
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
}

/** A hand-off from a station to the next; lit when `n` > 0. */
export interface Flow { from: StationId; to: StationId; n: number; label: string }

export interface Worker { key: string; engine: string; who: string; text: string; since: string | null }

export interface Grade {
  /** 'org' = the 채점자's verdicts today; 'report' = the workers' own last lines in the window. */
  source: 'org' | 'report';
  done: number; partial: number; blocked: number; total: number; checks: number;
  /** Graded but left out of the rate (한도 대기, 오너 확인). */
  held: number;
}

export interface LogEntry { key: string; at: string; stage: StationId | 'field'; who: string; text: string; tone: 'ok' | 'warn' | 'bad' | 'info' }

export interface OpsMap {
  stations: Record<StationId, Station>;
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
}

const ENGINE_LABEL: Record<string, string> = { claude: 'Claude', codex: 'GPT', hermes: 'GPT' };
/** The worker's model family, as the owner says it (codex and hermes both run on the OpenAI seats). */
export const engineName = (id: string | null | undefined, ctl: ControlsState | null): string =>
  (id && ENGINE_LABEL[id]) || ctl?.engines.find((e) => e.id === id)?.label || '';

const t = (iso: string | null | undefined): number => { const v = Date.parse(iso ?? ''); return Number.isFinite(v) ? v : NaN; };
const endOf = (r: RunItem): number => t(r.endedAt ?? r.updatedAt);
const quotaStop = (r: RunItem): boolean => r.limitHit || /limit|한도/i.test(r.status ?? '');
const runText = (r: RunItem): string => {
  const h = humanize(r.title);
  return h ? h.replace(/^「([^」]+)」$/, '$1') : slugName(r.name) || r.title;
};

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
  const g = goal.split(/(?<=[.。])\s|,\s/)[0]!.replace(/[.。]$/, '').trim();
  return g.length > 34 ? `${g.slice(0, 33).trimEnd()}…` : g || '작업';
};
const firstSentence = (s: string) => s.split(/(?<=[.。])\s/)[0]!.trim();

export const LOG_SHOWN = 8;

export function opsMapOf({ modes, game, ctl, runs, recs, since, now, org = null }: OpsInput): OpsMap {
  const rs = runs ?? [];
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
  const alive = rs.filter((r) => r.alive);
  const launched = rs.filter((r) => inWindow(t(r.startedAt)));
  const finished = rs.filter((r) => !r.alive && inWindow(endOf(r)) && (r.statusKind === 'done' || r.statusKind === 'partial' || r.statusKind === 'blocked'));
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

  const workers: Worker[] = alive.map((r) => ({ key: r.id, engine: engineName(r.engine, ctl), who: modeLabel(runMode(r)), text: runText(r), since: r.startedAt }));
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
      note: plan?.engine === 'script' ? '규칙으로 쓴 계획, 모델 참모장은 아직 연결 안 됨' : null,
    } : {
      id: 'plan', role: '참모장', verb: '계획', unlinked: '참모장 에이전트는 아직 연결 안 됨',
      figure: goRecs ? goRecs.length : null, unit: '건',
      line: goRecs === null ? '추천을 읽지 못했어요' : goRecs.length ? `지금은 허브 규칙이 다음 작업 ${goRecs.length}건을 제안` : '지금은 허브 규칙이 맡고, 제안할 다음 작업은 없음',
      note: null,
    },
    route: o && queue ? {
      id: 'route', role: 'PM', verb: '배분', unlinked: null,
      figure: budgets?.startedToday ?? null, unit: budgets?.maxJobsPerDay ? `/${budgets.maxJobsPerDay}` : '건',
      line: [`대기 ${queue.ready}`, `실행 ${queue.running}`, `완료 ${queue.done}`, queue.waitingQuota ? `한도 대기 ${queue.waitingQuota}` : ''].filter(Boolean).join(', '),
      note: budgets?.startedToday !== null && budgets?.startedToday !== undefined ? `오늘 시작한 작업${budgets.maxJobsPerDay ? `, 하루 ${budgets.maxJobsPerDay}건까지` : ''}` : null,
    } : {
      id: 'route', role: 'PM', verb: '배분', unlinked: 'PM 에이전트는 아직 연결 안 됨',
      figure: ctl ? usable.length : null, unit: `/${ctl?.engines.length ?? 0}`,
      line: !ctl ? '엔진 상태를 읽지 못했어요' : next ? `다음 작업은 ${engineName(next.id, ctl) || next.label} 쪽으로 자동 선택` : '쓸 수 있는 엔진이 없어 배분을 멈춤',
      note: null,
    },
    work: {
      id: 'work', role: '워커', verb: '실행', unlinked: null,
      figure: runs ? alive.length : null, unit: budgets?.maxConcurrent ? `/${budgets.maxConcurrent}명` : '명',
      line: runs === null ? '작업 목록을 읽지 못했어요' : alive.length
        ? [...fam].map(([k, n]) => `${k} ${n}`).join(', ') + ' 실행 중'
        : '지금 실행 중인 워커 없음',
      note: null,
    },
    grade: grade?.source === 'org' ? {
      id: 'grade', role: '채점자', verb: '검증', unlinked: null,
      figure: verdicts.length, unit: '건',
      line: verdicts.length ? [`통과 ${grade.done}`, grade.blocked ? `다시 하기 ${grade.blocked}` : '', grade.held ? `대기 ${grade.held}` : ''].filter(Boolean).join(', ') : '오늘 채점한 작업은 아직 없음',
      note: reportLine,
    } : {
      id: 'grade', role: '채점자', verb: '검증', unlinked: '독립 채점자는 아직 연결 안 됨',
      figure: grade ? grade.total : null, unit: '건',
      line: !grade ? '보고서를 읽지 못했어요' : grade.total ? `보고서 ${grade.total}건을 끝줄로 채점${grade.checks ? `, 검증 작업 ${grade.checks}건` : ''}` : '채점할 보고서가 아직 없음',
      note: null,
    },
    learn: {
      id: 'learn', role: '되먹임', verb: '학습', unlinked: null,
      figure: runs || game || o ? cleared.length + learned + orgLessons : null, unit: '건',
      line: [orgLessons ? `채점 교훈 ${orgLessons}건` : '', cleared.length ? `풀린 문제 ${cleared.length}건` : '', learned ? `조사 ${learned}건` : '', lessons ? `막힌 보고서 ${lessons}건` : ''].filter(Boolean).join(', ') || '이번 창에 배운 것은 아직 없음',
      note: o?.lessons ? (o.lessons.length ? `다음 계획에 넘긴 교훈 ${o.lessons.length}건` : '다음 계획에 넘긴 교훈은 아직 없음') : null,
    },
  };

  // every card the hub's rules raise comes from a result or a standing problem: that is the loop closing
  const fed = (goRecs?.length ?? 0) + (o?.lessons?.length ?? 0);
  const flows: Flow[] = [
    { from: 'plan', to: 'route', n: o ? (o.jobs ?? []).filter((j) => isToday(j.queuedAt)).length : launched.filter((r) => r.launchedByMsg).length, label: '맡김' },
    { from: 'route', to: 'work', n: launched.length, label: '시작' },
    grade?.source === 'org' ? { from: 'work', to: 'grade', n: verdicts.length, label: '채점' } : { from: 'work', to: 'grade', n: finished.length, label: '보고서' },
    { from: 'grade', to: 'learn', n: lessons + learned + cleared.length + orgLessons, label: '교훈' },
    { from: 'learn', to: 'plan', n: fed, label: '다음 계획' },
  ];

  // the log: the loop's own events, newest first — each one a record the hub already keeps
  const log: LogEntry[] = [];
  for (const r of rs) {
    const who = [engineName(r.engine, ctl), modeLabel(runMode(r))].filter(Boolean).join(' · ');
    if (Number.isFinite(t(r.startedAt))) log.push({ key: `s:${r.id}`, at: r.startedAt!, stage: 'work', who, text: `${runText(r)} 시작`, tone: 'info' });
    if (!r.alive && Number.isFinite(endOf(r)) && r.statusKind !== 'none' && r.statusKind !== 'other') {
      const word = r.statusKind === 'done' ? '통과' : r.statusKind === 'partial' ? '일부만 끝남' : quotaStop(r) ? '한도로 멈춤' : '막힘';
      log.push({ key: `e:${r.id}`, at: new Date(endOf(r)).toISOString(), stage: 'grade', who, text: `${runText(r)} ${word}`, tone: r.statusKind === 'done' ? 'ok' : r.statusKind === 'partial' || quotaStop(r) ? 'warn' : 'bad' });
    }
  }
  for (const a of ctl?.approvals.pending ?? []) log.push({ key: `a:${a.id}`, at: a.createdAt, stage: 'plan', who: modeLabel(a.mode), text: `${humanize(a.title) ?? a.title} 승인 요청`, tone: 'warn' });
  for (const a of ctl?.approvals.decided ?? []) if (a.decision) log.push({ key: `d:${a.id}`, at: a.decision.at, stage: 'route', who: modeLabel(a.mode), text: `${humanize(a.title) ?? a.title} ${a.decision.status === 'approved' ? '승인됨' : '반려됨'}`, tone: 'info' });
  for (const x of game?.resolved ?? []) log.push({ key: `r:${x.mode}-${x.resolvedAt}-${x.text}`, at: x.resolvedAt, stage: 'learn', who: x.modeName, text: `${humanize(x.text, x.modeName) ?? plain(x.text)} 풀림`, tone: 'ok' });
  for (const o of game?.open ?? []) log.push({ key: `o:${o.mode}-${o.text}`, at: o.since, stage: 'field', who: o.modeName, text: `${humanize(o.text, o.modeName) ?? plain(o.text)} 주의 시작`, tone: o.level === 'bad' ? 'bad' : 'warn' });
  if (plan?.at) log.push({ key: `p:${plan.date}`, at: plan.at, stage: 'plan', who: '참모장', text: `오늘 계획 ${plan.items.length}건 작성`, tone: 'info' });
  for (const j of o?.jobs ?? []) if (j.queuedAt) log.push({ key: `q:${j.id}`, at: j.queuedAt, stage: 'route', who: 'PM', text: `${goalTitle(j.goal)} 배정${j.engine ? `, ${engineName(j.engine, ctl) || j.engine}` : ''}`, tone: 'info' });
  for (const g of o?.grades ?? []) {
    const v = VERDICT[g.verdict];
    log.push({ key: `g:${g.job}-${g.at}`, at: g.at, stage: 'grade', who: '채점자', text: `${jobGoal.get(g.job) ?? '작업'} ${v.word}${g.score !== null ? ` ${g.score}점` : ''}${g.lessons.length ? `, 교훈 ${g.lessons.length}건` : ''}`, tone: v.tone });
  }
  const sorted = log.filter((e) => Number.isFinite(t(e.at)) && t(e.at) <= now + 60_000).sort((a, b) => t(b.at) - t(a.at));

  const signals = modes.filter((m) => !m.paused && m.alerts.some((a) => a.level === 'bad' || a.level === 'warn')).length;
  return { stations, flows, workers, grade, log: sorted, signals, ownerCards: plan?.ownerCards ?? [], orgLinked: !!o };
}

/** An org job's brief is headed by its job id, so its run would be titled with a slug; give it the job's goal instead. */
export function retitleRuns(runs: RunItem[] | null, org: OrgSnapshot | null): RunItem[] | null {
  if (!runs || !org?.linked || !org.jobs.length) return runs;
  const goal = new Map(org.jobs.filter((j) => j.goal).map((j) => [j.id, goalTitle(j.goal)]));
  return runs.map((r) => (goal.has(r.name) && (r.title === r.name || !r.title.trim()) ? { ...r, title: goal.get(r.name)! } : r));
}
