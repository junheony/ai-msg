/**
 * 개요 「탭마다 지금 하는 일」 (2026-12-04): one row per rail tab, plus the self-improvement loop, msg-autopilot and the
 * jobs no tab owns (그록봇·서버 작업). Each row answers what it is doing now, on which engine, since when, how the last run
 * ended, and, when it waits, why and on whom.
 *
 * Nothing here is a second tally. 오너 확인 대기 is Glance's own 정하실 일 list (ownerDecisionsOf). 막힘 is the 시간이 새는 곳
 * list (leaksOf). Running and finished runs are the controls feed's runs, attributed to a tab with hubModeOfRun. The header
 * counts are this list's rows counted (countsOfRows), never a separate number (boss: count-mismatch). A fact a feed does
 * not carry is null, and the row says so, with the reason (데이터 없음 · …). It is never guessed.
 */
import type { HubMode } from '../../shared/hub-types';
import type { OrgSnapshot, OrgVerdict } from '../../shared/org-types';
import { hubModeOfRun } from '../../shared/run-hub-mode';
import { say, sayOrNull } from '../../shared/human-text';
import { ownerText } from '../../shared/devtext';
import type { ControlsState, RunItem } from './controls/types';
import type { Leak } from './briefing';
import { endOf, isLive, runText } from './briefing';
import type { OwnerDecide } from './glance';
import { causeOf, LAMP_WORD, numsOf, type TileNum } from './board';
import { HUB_MODES, modeLabel, type HubModeDef, type HubModeKey } from './modes';
import { isTechnical, plain } from './plain';
import { fmtKstFull, relTime } from './time';

/** 오너 확인 대기 · 막힘 · 주의 (the mode's own alert, not a stop) · 실행 중 · 대기 · 데이터 없음. */
export type ActState = 'owner' | 'blocked' | 'warn' | 'running' | 'idle' | 'none';
/** Who has to move for a stopped row to go again: the owner, a bot already on it, or just time (a quota, a timer). */
export type Unblocker = '오너' | '봇' | '시간';
/** Who drives the row: MSG by itself (loop, autopilot, a bot, a timer) or the owner (launched it, paused it, must decide). */
export type Drive = 'auto' | 'owner';

export const ACT_WORD: Record<ActState, string> = {
  owner: '오너 확인 대기', blocked: LAMP_WORD.down, warn: LAMP_WORD.warn, running: '실행 중', idle: '대기', none: LAMP_WORD.none,
};
/** The order the board reads in: what waits on the owner, what is stuck, what moves, what rests, what is silent. */
export const ACT_ORDER: readonly ActState[] = ['owner', 'blocked', 'running', 'warn', 'idle', 'none'];
export const DRIVE_WORD: Record<Drive, string> = { auto: '자동', owner: '오너' };

export interface ActRow {
  /** A tab id, 'xtg' (X and Telegram, one bot), or 'loop' · 'autopilot' · 'jobs'. */
  key: string;
  name: string;
  /** The tab the row opens. */
  open: HubModeKey;
  state: ActState;
  word: string;
  /** What it is doing (or waiting for) now, in plain Korean; null = nothing recorded (see `noData`). */
  doing: string | null;
  /** Why a fact is missing, said on the row as 데이터 없음 · <reason>. */
  noData: string | null;
  /** 'Claude a' · 'Codex' · 'Hermes' · '규칙/자동'; null = the feed does not say. */
  engine: string | null;
  /** When the current thing started, or when it last moved (ISO); null = not recorded. */
  at: string | null;
  atKind: 'started' | 'last' | 'asked' | null;
  /** How the last finished run ended, one line; null = no finished run in the feed. */
  last: string | null;
  /** 막힘 · 오너 확인 대기: why. */
  why: string | null;
  /** 막힘 · 오너 확인 대기: who has to move; null = the record does not say. */
  who: Unblocker | null;
  /** null = the feed does not say who drives it. */
  drive: Drive | null;
  /** The mode's own badge in the owner's words (PAPER ONLY → 모의 거래만), said beside the name; null = none. */
  tag: string | null;
  /** The tab's own numbers (the 경보판 tiles' KPIs, board.ts numsOf); empty = the feed has none. */
  nums: TileNum[];
}

/** `ownerItems` = the owner's 정하실 일 items (the same `decide` list the headline counts): 「N곳 · M건」 on the 오너 확인 대기 chip. */
export interface ActCounts { owner: number; blocked: number; warn: number; running: number; idle: number; none: number; total: number; ownerItems: number }

/** The engine and seat a run used: Claude a/b/c, Codex, Hermes. */
export function engineOfRun(r: Pick<RunItem, 'engine' | 'account' | 'source'>): string | null {
  if (r.engine === 'codex') return 'Codex';
  if (r.engine === 'hermes') return 'Hermes';
  if (r.engine === 'claude') return r.account && /^[a-z]$/.test(r.account) ? `Claude ${r.account}` : 'Claude';
  if (r.source === 'grok') return '그록봇';
  return null;
}
/** An engine id the loop or the org queue wrote (claude · codex · hermes · gpt-5…), said the same way. */
export function engineName(id: string | null | undefined): string | null {
  const e = id?.trim().toLowerCase();
  if (!e) return null;
  if (e === 'claude' || e === 'codex' || e === 'hermes') return engineOfRun({ engine: e, account: null, source: 'msg' });
  return id!.trim();
}

/** A run started by the loop, msg-autopilot or a bot is MSG's own; one the owner launched from MSG is the owner's. */
export function driveOfRun(r: Pick<RunItem, 'loop' | 'autopilot' | 'source' | 'launchedByMsg'>): Drive | null {
  if (r.loop || r.autopilot || r.source === 'grok' || r.source === 'activity') return 'auto';
  if (r.launchedByMsg) return 'owner';
  return null;
}

const KIND_WORD: Record<string, string> = { done: '끝남', blocked: '막힘', partial: '일부만 끝남' };
/** "끝남 · 매수 신호 점검" — the run's own status word, then what it was. */
export function lastOfRun(r: RunItem): string {
  return `${KIND_WORD[r.statusKind] ?? '멈춤'} · ${runLine(r)}`;
}
const finished = (r: RunItem): boolean => !isLive(r) && !r.working && r.statusKind in KIND_WORD;
const running = (r: RunItem): boolean => isLive(r) || (!!r.working && !r.stalled);
/** "3분 전" and, for the title, "2026-12-04 14:50 KST". */
export function atText(iso: string | null, now: number): { rel: string; abs: string } | null {
  if (!iso || !Number.isFinite(Date.parse(iso))) return null;
  return { rel: relTime(iso, now), abs: fmtKstFull(iso) };
}
const latest = (...isos: (string | null | undefined)[]): string | null =>
  isos.filter((x): x is string => !!x && Number.isFinite(Date.parse(x))).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
/** A line in plain words, without a dangling joiner a cut title leaves ("… 기준 +"). */
const tidy = (t: string): string => t.replace(/[\s+·,—–-]+$/, '').trim();
const words = (t: string | null | undefined): string | null => {
  const s = t?.trim();
  if (!s) return null;
  const said = sayOrNull(isTechnical(s) ? plain(s) : s);
  return said ? tidy(said) || null : null;
};
const runLine = (r: RunItem): string => tidy(runText(r));
/** The loop's launch line without its seat bookkeeping ("Claude 작업 2/2개 실행 중 → Hermes" is the engine column's job). */
export const loopWhy = (why: string): string | null => words(why.split(' · ').filter((p) => !/→|\d+\/\d+개 실행 중/.test(p)).join(', '));

/** The row a run, an approval or a leak belongs to (by its mode, else its name and title, as the HUD bots do). */
export function rowKeyOf(x: { mode?: string | null; name?: string | null; title?: string | null; loop?: { root?: string } | null }, tabKeys: ReadonlySet<string>): string | null {
  // a loop run names the tab it works for in its chain root (goal:quant:…, assign:nexus…), even when launched in ops
  const goal = /^(?:goal|assign):([a-z]+)/.exec(x.loop?.root ?? '')?.[1];
  if (goal && goal !== 'home') { const k = rowKeyOf({ mode: goal }, tabKeys); if (k) return k; }
  const hub = hubModeOfRun(x);
  if (hub === 'yapping') return tabKeys.has('xtg') ? 'xtg' : null;
  if (hub) return tabKeys.has(hub) ? hub : null;
  const m = x.mode ?? '';
  if (m === 'x' || m === 'telegram') return tabKeys.has('xtg') ? 'xtg' : null;
  return tabKeys.has(m) ? m : null;
}

export interface ActInput {
  /** The rail tabs on screen (shownModes()); 개요 and 확인 필요 are this page, not rows. */
  tabs: readonly Pick<HubModeDef, 'id' | 'short'>[];
  modes: readonly HubMode[];
  st: ControlsState | null;
  runs: readonly RunItem[] | null;
  org: OrgSnapshot | null | undefined;
  /** Glance's 정하실 일 (ownerDecisionsOf().items); null = not read. */
  decide: readonly OwnerDecide[] | null;
  /** 시간이 새는 곳 (leaksOf, the muted ones already out). */
  leaks: readonly Leak[];
  now: number;
}

const SKIP = new Set<string>(['home', 'attn']);
export const NO_FEED = '이 탭은 상태 피드가 없어요';

interface Base { key: string; name: string; open: HubModeKey }
const row = (b: Base, x: Partial<ActRow> & { state: ActState }): ActRow => ({
  doing: null, noData: null, engine: null, at: null, atKind: null, last: null, why: null, who: null, drive: null, tag: null, nums: [], ...b, ...x, word: x.word ?? ACT_WORD[x.state],
});

function tabRow(b: Base, mode: HubMode | null, rs: readonly RunItem[], owner: readonly OwnerDecide[], leaks: readonly Leak[], st: ControlsState | null, now: number): ActRow {
  const live = rs.filter(running).sort((a, z) => Date.parse(z.startedAt ?? '') - Date.parse(a.startedAt ?? ''))[0] ?? null;
  const done = rs.filter(finished).sort((a, z) => endOf(z) - endOf(a))[0] ?? null;
  const last = done ? lastOfRun(done) : null;
  const ranOn = live ?? done;
  const engine = ranOn ? engineOfRun(ranOn) : null;
  const lastAt = latest(done ? new Date(endOf(done)).toISOString() : null, mode?.lastActivity);
  const common = { last, engine, nums: mode ? numsOf(mode).filter((n) => !/데이터 없음|기록 없음/.test(n.value)) : [], tag: mode?.tag?.trim() ? ownerText(mode.tag.trim()) || null : null };

  if (owner.length) {
    const d = owner[0]!;
    return row(b, {
      ...common, state: 'owner', doing: owner.length > 1 ? `${d.text} 외 ${owner.length - 1}건` : d.text, why: d.why, who: '오너', drive: 'owner',
      at: d.item.createdAt, atKind: 'asked',
    });
  }
  // a stop waiting on an owner decision or a timer (hub-hold.json waits; leaksOf leaves these out of 시간이 새는 곳)
  const wait = (st?.waits ?? []).find((w) => w.key.slice(w.key.indexOf(':') + 1) === (b.key === 'xtg' ? 'yapping' : b.key));
  if (wait) {
    const until = wait.until && Date.parse(wait.until) > now ? wait.until : null;
    return row(b, {
      ...common, state: wait.approval ? 'owner' : 'blocked', doing: words(wait.why) ?? '결정을 기다려요', why: words(wait.why),
      who: wait.approval ? '오너' : until ? '시간' : null, drive: wait.approval ? 'owner' : null, at: lastAt, atKind: lastAt ? 'last' : null,
    });
  }
  const blocked = leaks.find((l) => l.kind === 'blocked') ?? (mode?.state === 'down' ? leaks.find((l) => l.kind === 'alert') ?? null : null);
  if (blocked || mode?.state === 'down') {
    const run = blocked?.runId ? rs.find((r) => r.id === blocked.runId) ?? null : null;
    // who moves it: a bot already running on this tab, the loop that launched the run (it retries), else the owner's 다음 작업
    const who: Unblocker | null = live ? '봇' : run?.limitHit ? '시간' : run ? (run.loop ? '봇' : '오너') : null;
    return row(b, {
      ...common, state: 'blocked', doing: blocked?.text ?? (mode ? causeOf(mode) : null) ?? '원인 기록 없음',
      why: blocked?.sub ?? (blocked?.kind === 'alert' ? blocked.text : null), who, drive: run ? driveOfRun(run) : null,
      at: blocked?.since ?? lastAt, atKind: blocked?.since || lastAt ? 'last' : null,
    });
  }
  if (live) {
    // the loop's own launch line says what a loop run is for better than its job name ("목표 실행")
    const ld = st?.loop?.last;
    const said = live.loop && ld?.act === 'launched' && ld.run === live.loop.root ? loopWhy(ld.why) : null;
    return row(b, { ...common, engine: engineOfRun(live), state: 'running', doing: said ?? runLine(live), drive: driveOfRun(live), at: live.startedAt ?? live.updatedAt, atKind: live.startedAt ? 'started' : 'last' });
  }
  if (mode?.state === 'warn') {
    const alert = leaks.find((l) => l.kind === 'alert');
    return row(b, { ...common, state: 'warn', doing: alert?.text ?? causeOf(mode) ?? '원인 기록 없음', why: alert?.sub ?? (alert ? null : causeOf(mode)), drive: (done && driveOfRun(done)) || 'auto', at: alert?.since ?? lastAt, atKind: alert?.since || lastAt ? 'last' : null });
  }
  if (mode && (mode.state === 'ok' || mode.state === 'idle')) {
    const paused = !!mode.paused;
    return row(b, {
      ...common, state: 'idle', word: paused ? '대기 (일부러 멈춤)' : ACT_WORD.idle,
      doing: paused ? '오너가 일부러 멈춰 뒀어요' : '지금 돌리는 작업 없음', drive: paused ? 'owner' : (done && driveOfRun(done)) || 'auto',
      at: lastAt, atKind: lastAt ? 'last' : null,
    });
  }
  // no state from the feed (unknown, or a tab the status has no feed for): what the runs say, else 데이터 없음
  const why = mode ? '상태를 읽지 못했어요' : NO_FEED;
  if (done) return row(b, { ...common, state: 'idle', doing: '지금 돌리는 작업 없음', noData: why, drive: driveOfRun(done), at: lastAt, atKind: 'last' });
  return row(b, { ...common, state: 'none', noData: why, at: lastAt, atKind: lastAt ? 'last' : null });
}

/** The tab's rail name (트레이딩, not Trading Room), so the loop row and the tab's row say the same name. */
const tabName = (id: string): string => (id === 'yapping' || id === 'x' || id === 'telegram' ? 'X · Telegram' : HUB_MODES.find((m) => m.id === id)?.short ?? modeLabel(id));

function loopRow(st: ControlsState | null, now: number): ActRow {
  const b: Base = { key: 'loop', name: '자기 개선 루프', open: 'msg' };
  const l = st?.loop ?? null;
  if (!l) return row(b, { state: 'none', noData: st ? '제어 정보에 루프 상태가 없어요' : '제어 정보를 읽지 못했어요' });
  const cap = `오늘 ${l.today}/${l.dailyCap}회${l.stalled.length ? `, 멈춘 체인 ${l.stalled.length}개` : ''}`;
  const engine = engineName(l.last?.engine);
  const base = { last: cap, engine, drive: 'auto' as const };
  if (l.killed) return row(b, { ...base, state: 'idle', word: '대기 (꺼둠)', doing: '오너가 루프를 꺼 뒀어요', drive: 'owner', at: l.lastTickAt, atKind: l.lastTickAt ? 'last' : null });
  if (!l.enabled) return row(b, { ...base, state: 'idle', doing: '루프가 꺼져 있어요', at: l.lastTickAt, atKind: l.lastTickAt ? 'last' : null });
  if (l.running) {
    // the job itself is on its tab's row; here only which tab it works for (one line, not the same text twice)
    const tab = l.last?.act === 'launched' && l.last.goal ? tabName(l.last.goal) : null;
    return row(b, { ...base, state: 'running', doing: tab ? `${tab} 탭 일을 돌리는 중` : '작업 하나를 돌리는 중', at: l.last?.act === 'launched' ? l.last.ts : l.lastTickAt, atKind: l.last?.act === 'launched' ? 'started' : 'last' });
  }
  if (l.today >= l.dailyCap) return row(b, { ...base, state: 'blocked', doing: '오늘 실행 한도를 다 썼어요', why: `하루 ${l.dailyCap}회 한도`, who: '시간', at: l.lastTickAt, atKind: 'last' });
  const next = l.nextAt && Date.parse(l.nextAt) > now ? `다음 확인 ${relUntil(l.nextAt, now)}` : null;
  return row(b, { ...base, state: 'idle', doing: next ?? '다음 할 일을 기다려요', at: l.lastTickAt, atKind: l.lastTickAt ? 'last' : null });
}
const relUntil = (iso: string, now: number): string => {
  const m = Math.max(1, Math.round((Date.parse(iso) - now) / 60_000));
  return m < 60 ? `${m}분 후` : `${Math.round(m / 60)}시간 후`;
};

function autopilotRow(st: ControlsState | null, org: OrgSnapshot | null | undefined): ActRow {
  const b: Base = { key: 'autopilot', name: '자동 머지 (autopilot)', open: 'msg' };
  const g = st?.glance?.loop ?? null;
  const ap = org?.linked ? org.autopilot : null;
  if (!g && !ap) return row(b, { state: 'none', noData: '자동 머지 기록을 읽지 못했어요', engine: '규칙/자동' });
  const merged = g ? g.merged.length : ap!.merged;
  const blockedN = g ? g.blocked.length : ap!.blocked;
  const base = { engine: '규칙/자동', drive: 'auto' as const, last: `24시간 머지 ${merged}, 막힘 ${blockedN}`, at: ap?.at ?? null, atKind: ap?.at ? ('last' as const) : null };
  if (g && g.held.length) return row(b, { ...base, state: 'owner', doing: `머지 승인 대기 ${g.held.length}건`, why: '자동 합치기가 멈추고 확인을 기다려요', who: '오너', drive: 'owner' });
  if (blockedN > 0) {
    const fixing = (ap?.fixJobs ?? 0) > 0;
    return row(b, {
      ...base, state: 'blocked', doing: `브랜치 ${blockedN}개 머지 막힘${fixing ? `, 고치는 작업 ${ap!.fixJobs}개` : ''}`,
      why: words(g?.blocked[0]?.why) ?? '막힌 이유 기록 없음', who: fixing ? '봇' : '오너',
    });
  }
  return row(b, { ...base, state: 'idle', doing: '10분마다 합칠 브랜치를 살펴요' });
}

const GRADE_WORD: Record<OrgVerdict, string> = { pass: '통과', fail: '채점 미달', blocked_ok: '막힘 (정당)', needs_owner: '오너 확인 필요' };

function jobsRow(rs: readonly RunItem[], org: OrgSnapshot | null | undefined): ActRow {
  const b: Base = { key: 'jobs', name: '그록봇 · 서버 작업', open: 'msg' };
  const q = org?.linked ? org.queue : null;
  const orgLive = (org?.linked ? org.jobs : []).filter((j) => j.state === 'running').sort((a, z) => (z.startedAt ?? '').localeCompare(a.startedAt ?? ''))[0] ?? null;
  const live = rs.filter(running).sort((a, z) => Date.parse(z.startedAt ?? '') - Date.parse(a.startedAt ?? ''))[0] ?? null;
  const done = rs.filter(finished).sort((a, z) => endOf(z) - endOf(a))[0] ?? null;
  const orgDone = (org?.linked ? org.jobs : []).filter((j) => j.state === 'done' && j.finishedAt).sort((a, z) => z.finishedAt!.localeCompare(a.finishedAt!))[0] ?? null;
  const doneAt = done ? endOf(done) : 0;
  const lastOrg = orgDone && Date.parse(orgDone.finishedAt!) > doneAt;
  const last = lastOrg ? `${orgDone.grade ? GRADE_WORD[orgDone.grade] : '끝남'} · ${say(orgDone.goal)}` : done ? lastOfRun(done) : null;
  const queue = q ? `대기 ${q.ready}, 한도 대기 ${q.waitingQuota}` : null;
  if (live) return row(b, { state: 'running', doing: runLine(live), engine: engineOfRun(live), drive: driveOfRun(live) ?? 'auto', at: live.startedAt ?? live.updatedAt, atKind: live.startedAt ? 'started' : 'last', last });
  if (orgLive) return row(b, { state: 'running', doing: say(orgLive.goal), engine: engineName(orgLive.engine), drive: 'auto', at: orgLive.startedAt, atKind: orgLive.startedAt ? 'started' : null, last });
  if (!rs.length && !q) return row(b, { state: 'none', noData: '작업 목록과 조직 피드를 읽지 못했어요' });
  const at = latest(done ? new Date(doneAt).toISOString() : null, orgDone?.finishedAt);
  return row(b, {
    state: 'idle', doing: q && (q.ready || q.waitingQuota) ? `지금 돌리는 작업 없음, ${queue}` : '지금 돌리는 작업 없음',
    engine: lastOrg ? engineName(orgDone.engine) : done ? engineOfRun(done) : null, drive: 'auto', at, atKind: at ? 'last' : null, last,
  });
}

/** Rows (in board order) and their counts. */
export function tabActivityOf({ tabs, modes, st, runs, org, decide, leaks, now }: ActInput): { rows: ActRow[]; counts: ActCounts } {
  const bases: Base[] = [];
  for (const t of tabs) {
    if (SKIP.has(t.id)) continue;
    if (t.id === 'x' || t.id === 'telegram') {
      if (!bases.some((x) => x.key === 'xtg')) bases.push({ key: 'xtg', name: 'X · Telegram', open: t.id });
      continue;
    }
    bases.push({ key: t.id, name: t.short, open: t.id });
  }
  const keys = new Set(bases.map((x) => x.key));
  const byMode = new Map(modes.map((m) => [m.id as string, m]));
  const runsBy = new Map<string, RunItem[]>();
  for (const r of runs ?? []) {
    if (r.autopilot?.hide) continue;
    const k = rowKeyOf(r, keys) ?? 'jobs';
    runsBy.set(k, [...(runsBy.get(k) ?? []), r]);
  }
  const ownerBy = new Map<string, OwnerDecide[]>();
  for (const d of decide ?? []) {
    const k = rowKeyOf({ mode: d.item.mode }, keys);
    if (k) ownerBy.set(k, [...(ownerBy.get(k) ?? []), d]);
  }
  const leaksBy = new Map<string, Leak[]>();
  for (const l of leaks) {
    const k = l.mode ? rowKeyOf({ mode: l.mode }, keys) : null;
    if (k) leaksBy.set(k, [...(leaksBy.get(k) ?? []), l]);
  }
  const rows = bases.map((b) => tabRow(b, byMode.get(b.key === 'xtg' ? 'yapping' : b.key) ?? null, runsBy.get(b.key) ?? [], ownerBy.get(b.key) ?? [], leaksBy.get(b.key) ?? [], st, now));
  rows.push(loopRow(st, now), autopilotRow(st, org), jobsRow(runsBy.get('jobs') ?? [], org));
  // stable: within a state, the rail's order
  const sorted = rows.map((r, i) => ({ r, i })).sort((a, z) => ACT_ORDER.indexOf(a.r.state) - ACT_ORDER.indexOf(z.r.state) || a.i - z.i).map((x) => x.r);
  return { rows: sorted, counts: { ...countsOfRows(sorted), ownerItems: decide?.length ?? 0 } };
}

export function countsOfRows(rows: readonly ActRow[]): ActCounts {
  const c: ActCounts = { owner: 0, blocked: 0, warn: 0, running: 0, idle: 0, none: 0, total: rows.length, ownerItems: 0 };
  for (const r of rows) c[r.state as ActState]++;
  return c;
}

const names = (rs: readonly ActRow[], n = 2): string => (rs.length <= n ? rs.map((r) => r.name).join('·') : `${rs.slice(0, n).map((r) => r.name).join('·')} 외 ${rs.length - n}곳`);

/** The 개요's one sentence from the same rows: what is stuck by name, else what needs a look, then the owner's decisions. */
export function activityVerdict(rows: readonly ActRow[], decide: number | null): string {
  const down = rows.filter((r) => r.state === 'blocked');
  const warn = rows.filter((r) => r.state === 'warn');
  const run = rows.filter((r) => r.state === 'running');
  const state = rows.length === 0 ? '탭 상태 데이터 없음'
    : down.length ? `${names(down)} 막힘`
    : warn.length ? `${names(warn)} 주의`
    : run.length ? `${run.length}곳 실행 중` : '모든 탭 대기';
  const ask = decide === null ? '' : decide === 0 ? ', 정하실 일 없음' : `, 정하실 일 ${decide}건`;
  return state + ask;
}
