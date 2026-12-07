/**
 * 헬스 워치 판정 (owner 2026-11-16 13:19): what scripts/msg-health.ts saw → 정상/주의/위험 per check, in plain Korean for
 * the 개요, the raw facts kept apart for 「자세히」. Pure: no clock, no disk, no network — probe.ts gathers, watch.ts writes.
 *
 * The one thing it may act on is ai-msg itself (decideAction): a 위험 that lasts 3 minutes asks the deploy queue for one
 * plain restart (never a forced one), at most once per 30 minutes; still 위험 after that restart → one 확인 필요 card
 * for the owner and no second restart. Anything unsure (state unreadable, facts missing, the queue already holding a
 * restart) does nothing — fail-closed.
 */

export type Level = 'ok' | 'warn' | 'bad';
export const LEVEL_WORD: Record<Level, string> = { ok: '정상', warn: '주의', bad: '위험' };

export const FD_WARN = 2000;
export const FD_BAD = 5000;
/** A just-started server answers 503 「시작 중」 for a while: 주의, not 위험, this long after it started. */
export const START_GRACE_MS = 3 * 60_000;
/** The queue collects 12 min and keeps 15 min between restarts (hub/controls/deployQueue.ts): a request is only late after both plus a tick. */
export const DEPLOY_STALE_MS = 35 * 60_000;
export const JOB_STALL_MS = 30 * 60_000;
export const DISK_WARN_FREE = 0.1;
export const DISK_BAD_FREE = 0.05;
export const DANGER_HOLD_MS = 3 * 60_000;
export const DANGER_TICKS = 3;
export const RESTART_COOLDOWN_MS = 30 * 60_000;
/** After this long healthy, an incident is over: the next 위험 may ask for a restart again. */
export const RECOVERED_MS = 30 * 60_000;
/** A 위험 nothing can fix by itself (queue busy, ref unknown) goes to the owner after this long. */
export const OWNER_AFTER_MS = 30 * 60_000;
/** Our restart still sits in the deploy queue (12-min batch + an autopilot tick that can take 16+ min under load):
 *  that is the queue being slow, not the restart failing — the card waits this long instead of OWNER_AFTER_MS. */
export const QUEUE_SLOW_MS = 90 * 60_000;
/** The only unit this watch may ask to restart. Everything protected is looked at, never restarted. */
export const RESTART_TARGET = 'ai-msg-bot';
const PROTECTED = [/^cblabx-/, /^trading-status/, /^go-live-status/, /^hermes-/, /^nexus-engine/, /^fsd-supervisor/, /^T2$/i, /collector/, /^(8771|8783|8792|8793|8830)$/, /^(3183495|3124164)$/];
/** The deploy:request args for a restart, or a throw: only ai-msg-bot, only a commit, never a protected unit/port/pid. */
export function restartArgsOf(target: string, ref: string): string[] {
  if (PROTECTED.some((r) => r.test(target))) throw new Error(`보호 대상은 재시작하지 않아요: ${target}`);
  if (target !== RESTART_TARGET) throw new Error(`ai-msg 말고는 재시작하지 않아요: ${target}`);
  if (!/^[0-9a-f]{7,40}$/.test(ref)) throw new Error(`커밋이 아님: ${ref}`);
  return ['scripts/msg-deploy.ts', 'request', target, ref];
}
/** Load per core above which the whole machine is too busy: a restart would not help, only add to it. */
export const HOST_BUSY = 4;

export interface HttpFact { status: number | null; ms: number; err?: string }
/** skipped: not asked this tick — the last read timed out, so the watch asks only every DATA_SLOW_EVERY_MS (watch.ts). */
export interface DataFact extends HttpFact { count: number | null; skipped?: boolean }

export interface Facts {
  now: number;
  aimsg: {
    pid: number | null;
    /** When systemd says the unit became active (ms), null unknown. */
    activeSince: number | null;
    nRestarts: number | null;
    fd: number | null;
    rssKb: number | null;
    healthz: HttpFact;
    root: HttpFact;
    /** /api/hub/ctl/state: count = open approval cards (an array, even empty, is a real value). */
    state: DataFact;
    /** /api/hub/ctl/runs: count = 작업 기록 rows (0 is empty — the box always has runs). */
    runs: DataFact;
    /** The last 5 minutes of the unit's journal. */
    journal: { http500: number; errCodes: number; sample: string[] } | null;
  };
  /** The NRestarts the previous tick saw (null on the first). */
  prevNRestarts: number | null;
  /** drainingSince: a restart the queue signalled whose new process has not served yet (log.jsonl). */
  deploy: { pending: { id: string; by: string; ref: string; at: number }[]; drainingSince?: number | null; /** When the queue is due (deployQueue.scheduleOf); absent = unknown. */ applyAt?: number | null } | null;
  jobs: { timedOutNoReport: string[]; stalled: string[]; localStalled?: LocalStalled[] } | null;
  disk: { free: number; total: number } | null;
  /** The machine's 1-minute load and core count: past HOST_BUSY × cores a timeout is the box, not ai-msg. */
  host?: { load1: number; cores: number } | null;
  timers: { unit: string; result: string }[] | null;
  build?: { distAt: number; mainAt: number; main: string } | null;
}

/** A ~/jobs/* item the health watch should surface: process gone with no REPORT, or past -t + 15 min. */
export type LocalStalled = {
  name: string;
  owner: string;
  cause: string;
  kind: 'died-without-report' | 'overtime';
};

export interface Check { id: string; label: string; level: Level; say: string; raw: string }

export interface Judged {
  level: Level;
  checks: Check[];
  /** Why ai-msg counts as 위험 for decideAction ([] = not), null = could not tell (no action either way). */
  danger: string[] | null;
}

const worst = (ls: Level[]): Level => (ls.includes('bad') ? 'bad' : ls.includes('warn') ? 'warn' : 'ok');
const ok2xx = (s: number | null) => s !== null && s >= 200 && s < 300;
const httpRaw = (f: HttpFact) => `${f.status ?? '응답 없음'} · ${f.ms}ms${f.err ? ` · ${f.err}` : ''}`;
const mins = (ms: number) => Math.max(1, Math.round(ms / 60_000));

export function judge(f: Facts): Judged {
  const a = f.aimsg;
  const checks: Check[] = [];
  const danger: string[] = [];
  const starting = a.activeSince !== null && f.now - a.activeSince < START_GRACE_MS;
  const busy = !!f.host && f.host.cores > 0 && f.host.load1 > HOST_BUSY * f.host.cores;

  // the server answers at all (/healthz, then the page itself)
  const web = (id: string, label: string, h: HttpFact) => {
    if (ok2xx(h.status)) return checks.push({ id, label, level: h.ms > 5000 ? 'warn' : 'ok', say: h.ms > 5000 ? `느려요 (${(h.ms / 1000).toFixed(1)}초)` : '열려요', raw: httpRaw(h) });
    if (starting && (h.status === 503 || h.status === null)) return checks.push({ id, label, level: 'warn', say: '방금 다시 켜져서 준비 중이에요', raw: httpRaw(h) });
    // the whole box is overloaded and the page only came late: a restart would not fix that, so 주의 and no action
    if (busy && h.status === null && /초 안에 답 없음/.test(h.err ?? '')) return checks.push({ id, label, level: 'warn', say: `컴퓨터가 바빠 제때 답하지 않아요`, raw: `${httpRaw(h)} · load ${f.host!.load1.toFixed(0)}/${f.host!.cores}` });
    danger.push(`${label} ${h.status ?? '응답 없음'}`);
    return checks.push({ id, label, level: 'bad', say: h.status === null ? '답이 없어요' : '열리지 않아요', raw: httpRaw(h) });
  };
  if (a.pid === null) {
    checks.push({ id: 'aimsg-up', label: 'MSG 서버', level: 'bad', say: '꺼져 있어요 (systemd 가 다시 올려요)', raw: 'MainPID 0' });
  }
  web('healthz', '서버 응답', a.healthz);
  web('page', '개요 화면', a.root);

  // the 개요's data: open approval cards and 작업 기록 — an error or an empty answer is what showed everything as 0
  const data = (id: string, label: string, d: DataFact, emptyIsBad: boolean) => {
    const raw = `${httpRaw(d)} · ${d.count === null ? '값 없음' : `${d.count}건`}`;
    if (ok2xx(d.status) && d.count !== null && (!emptyIsBad || d.count > 0)) return checks.push({ id, label, level: d.ms > 15000 ? 'warn' : 'ok', say: d.ms > 15000 ? `읽혀요, 느려요 (${(d.ms / 1000).toFixed(0)}초)` : `읽혀요 (${d.count}건)`, raw });
    if (d.skipped) return checks.push({ id, label, level: 'warn', say: '느려서 5분마다만 확인해요', raw: '이번엔 건너뜀 — 지난번 읽기가 시간 초과' });
    // a timeout or a just-started server: unsure, so 주의 only (the healthz check above carries a real outage)
    if (d.status === null || (starting && d.status === 503)) return checks.push({ id, label, level: 'warn', say: starting ? '방금 다시 켜져서 준비 중이에요' : '제때 답하지 않았어요', raw });
    danger.push(`${label} ${ok2xx(d.status) ? '빈 값' : d.status}`);
    return checks.push({ id, label, level: 'bad', say: ok2xx(d.status) ? '비어 있어요 (화면에 0 으로 보여요)' : '읽지 못해요 (화면에 「읽지 못했어요」)', raw });
  };
  data('data-approvals', '승인 요청 데이터', a.state, false);
  data('data-runs', '작업 기록 데이터', a.runs, true);

  if (a.fd === null) checks.push({ id: 'fd', label: '열린 파일', level: a.pid === null ? 'bad' : 'warn', say: '세지 못했어요', raw: 'fd ?' });
  else {
    const level: Level = a.fd >= FD_BAD ? 'bad' : a.fd >= FD_WARN ? 'warn' : 'ok';
    if (level === 'bad') danger.push(`열린 파일 ${a.fd}개`);
    checks.push({ id: 'fd', label: '열린 파일', level, say: level === 'ok' ? `${a.fd}개, 괜찮아요` : `${a.fd}개 — ${level === 'bad' ? '새는 중이에요' : '많아지고 있어요'}`, raw: `fd ${a.fd} (주의 ${FD_WARN}, 위험 ${FD_BAD})` });
  }
  if (a.rssKb !== null) {
    const gb = a.rssKb / 1024 / 1024;
    checks.push({ id: 'rss', label: '메모리', level: gb >= 6 ? 'bad' : gb >= 3 ? 'warn' : 'ok', say: `${gb.toFixed(1)}GB 사용`, raw: `VmRSS ${a.rssKb} kB` });
  }
  if (a.journal) {
    const n = a.journal.http500 + a.journal.errCodes;
    checks.push({ id: 'journal', label: '최근 5분 오류', level: n >= 20 ? 'bad' : n > 0 ? 'warn' : 'ok', say: n ? `${n}번 있었어요` : '없어요', raw: `500 ${a.journal.http500} · ERR_ ${a.journal.errCodes}${a.journal.sample.length ? `\n${a.journal.sample.join('\n')}` : ''}` });
  }
  if (a.nRestarts !== null && f.prevNRestarts !== null && a.nRestarts > f.prevNRestarts) {
    checks.push({ id: 'restarts', label: '서버 재시작', level: 'warn', say: `방금 다시 켜졌어요 (${a.nRestarts - f.prevNRestarts}번)`, raw: `NRestarts ${f.prevNRestarts} → ${a.nRestarts}` });
  }

  if (f.deploy) {
    const late = f.deploy.pending.filter((r) => f.now - r.at > DEPLOY_STALE_MS);
    const drain = f.deploy.drainingSince ? f.now - f.deploy.drainingSince : null;
    const drainLate = drain !== null && drain > DEPLOY_STALE_MS;
    const say = late.length ? `${late.length}건이 ${mins(f.now - Math.min(...late.map((r) => r.at)))}분째 반영 안 됐어요`
      : drain !== null ? `재시작 진행 중 (${mins(drain)}분째)${drainLate ? ' — 오래 걸려요' : ''}`
      : f.deploy.pending.length ? `배포 대기 ${f.deploy.pending.length}건${f.deploy.applyAt ? ` · ${new Date(f.deploy.applyAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' })} 적용` : ' · 곧 반영'}` : '밀린 것 없어요';
    checks.push({ id: 'deploy', label: '배포 큐', level: late.length || drainLate ? 'warn' : 'ok', say, raw: [drain !== null ? `signal ${new Date(f.deploy.drainingSince!).toISOString()} — served 없음` : '', ...f.deploy.pending.map((r) => `${r.id} ${r.by} ${r.ref} ${new Date(r.at).toISOString()}`)].filter(Boolean).join('\n') || 'pending 0' });
  }
  if (f.jobs) {
    const local = f.jobs.localStalled ?? [];
    const seen = new Set([...f.jobs.timedOutNoReport, ...f.jobs.stalled]);
    const extra = local.filter((j) => !seen.has(j.name));
    const nDied = extra.filter((j) => j.kind === 'died-without-report').length;
    const nOver = extra.filter((j) => j.kind === 'overtime').length;
    const n = f.jobs.timedOutNoReport.length + f.jobs.stalled.length + extra.length;
    const parts = [
      f.jobs.timedOutNoReport.length ? `시간 초과로 끝나고 보고 없음 ${f.jobs.timedOutNoReport.length}건` : '',
      f.jobs.stalled.length ? `30분 넘게 멈춤 ${f.jobs.stalled.length}건` : '',
      nDied ? `프로세스 없이 보고 없음 ${nDied}건` : '',
      nOver ? `제한 시간+15분을 넘김 ${nOver}건` : '',
    ].filter(Boolean);
    const rawLines = [
      ...f.jobs.timedOutNoReport.map((j) => `timeout·no REPORT ${j}`),
      ...f.jobs.stalled.map((j) => `stalled ${j}`),
      ...extra.map((j) => `${j.kind === 'overtime' ? 'overtime' : 'died·no REPORT'} ${j.name} · ${j.owner} · ${j.cause}`),
    ];
    checks.push({ id: 'jobs', label: '서버 작업', level: n ? 'warn' : 'ok', say: n ? parts.join(' · ') : '멈춘 작업 없어요', raw: rawLines.join('\n') || '—' });
  }
  if (f.host) checks.push({ id: 'host', label: '컴퓨터 부하', level: busy ? 'warn' : 'ok', say: busy ? `많이 바빠요 (코어 ${f.host.cores}개에 부하 ${f.host.load1.toFixed(0)})` : '여유 있어요', raw: `loadavg1 ${f.host.load1.toFixed(1)} · cores ${f.host.cores} · busy > ${HOST_BUSY * f.host.cores}` });
  if (f.disk && f.disk.total > 0) {
    const free = f.disk.free / f.disk.total;
    checks.push({ id: 'disk', label: '디스크', level: free < DISK_BAD_FREE ? 'bad' : free < DISK_WARN_FREE ? 'warn' : 'ok', say: `${Math.round(free * 100)}% 비어 있어요 (${Math.round(f.disk.free / 1e9)}GB)`, raw: `free ${f.disk.free} / ${f.disk.total}` });
  }
  if (f.build) {
    const behind = f.build.mainAt - f.build.distAt;
    const t = (ms: number) => new Date(ms).toISOString();
    checks.push({ id: 'build', label: '배포 반영', level: behind > 0 ? 'warn' : 'ok', say: behind > 0 ? `main ${f.build.main} 이 서버 빌드보다 ${mins(behind)}분 새로워요 — 머지는 됐는데 반영 안 됐어요` : '서버 빌드가 main 보다 새로워요', raw: `dist/server/bin.js ${t(f.build.distAt)} · main ${f.build.main} ${t(f.build.mainAt)}` });
  }
  if (f.timers) {
    const bad = f.timers.filter((t) => t.result !== 'success');
    checks.push({ id: 'timers', label: '자동 타이머', level: bad.length ? 'warn' : 'ok', say: bad.length ? `${bad.length}개가 지난번에 실패했어요` : `${f.timers.length}개 모두 지난번 성공`, raw: f.timers.map((t) => `${t.unit} ${t.result}`).join('\n') });
  }

  // could not tell: no pid and no answer at all is the systemd restart window, not ours to act on
  const unsure = a.pid === null || starting;
  return { level: worst(checks.map((c) => c.level)), checks, danger: unsure ? null : danger };
}

/** What the watch keeps between ticks (~/.local/state/msg-health/state.json). */
export interface ActState {
  dangerSince: number | null;
  dangerTicks: number;
  okSince: number | null;
  lastRequestAt: number | null;
  /** The MainPID when the restart was asked: a new pid means it happened. */
  lastRequestPid: number | null;
  lastRequestRef: string | null;
  lastRequestId: string | null;
  /** This incident already had its one restart. */
  restartTried: boolean;
  cardId: string | null;
  prevNRestarts: number | null;
}

export const EMPTY_STATE: ActState = { dangerSince: null, dangerTicks: 0, okSince: null, lastRequestAt: null, lastRequestPid: null, lastRequestRef: null, lastRequestId: null, restartTried: false, cardId: null, prevNRestarts: null };

/** state.json as an ActState, or null when it is not one (then the watch does nothing: fail-closed). */
export function parseState(v: unknown): ActState | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const num = (x: unknown) => (x === null || (typeof x === 'number' && Number.isFinite(x)) ? (x as number | null) : undefined);
  const str = (x: unknown) => (x === null || typeof x === 'string' ? (x as string | null) : undefined);
  const s = {
    dangerSince: num(o.dangerSince), dangerTicks: typeof o.dangerTicks === 'number' && o.dangerTicks >= 0 ? o.dangerTicks : undefined, okSince: num(o.okSince),
    lastRequestAt: num(o.lastRequestAt), lastRequestPid: num(o.lastRequestPid), lastRequestRef: str(o.lastRequestRef), lastRequestId: str(o.lastRequestId),
    restartTried: typeof o.restartTried === 'boolean' ? o.restartTried : undefined, cardId: str(o.cardId), prevNRestarts: num(o.prevNRestarts),
  };
  return Object.values(s).some((x) => x === undefined) ? null : (s as ActState);
}

export type Action =
  | { act: 'none'; why: string }
  | { act: 'request'; why: string; ref: string }
  | { act: 'card'; why: string };

export interface ActInput {
  now: number;
  danger: string[] | null;
  pid: number | null;
  /** Requests already in the deploy queue (null: unreadable). */
  queued: number | null;
  /** The commit ai-msg serves now, null unknown. */
  servingRef: string | null;
}

/** One tick's decision and the state after it. The caller records the request/card id once it is done. */
export function decideAction(prev: ActState, i: ActInput): { action: Action; next: ActState } {
  const s: ActState = { ...prev };
  if (i.danger === null) return { action: { act: 'none', why: '판정 보류 (서버가 켜지는 중이거나 확인 못 함)' }, next: { ...s, dangerSince: null, dangerTicks: 0 } };
  if (!i.danger.length) {
    s.dangerSince = null; s.dangerTicks = 0; s.okSince ??= i.now;
    if ((s.restartTried || s.cardId) && i.now - s.okSince >= RECOVERED_MS) { s.restartTried = false; s.cardId = null; }
    return { action: { act: 'none', why: '위험 아님' }, next: s };
  }
  s.okSince = null; s.dangerSince ??= i.now; s.dangerTicks += 1;
  const lasted = i.now - s.dangerSince;
  const reason = i.danger.join(', ');
  if (s.dangerTicks < DANGER_TICKS || lasted < DANGER_HOLD_MS) return { action: { act: 'none', why: `위험 ${mins(lasted)}분째 (${reason}) — 3분 넘게 이어지면 재시작을 요청해요` }, next: s };
  const card = (why: string): { action: Action; next: ActState } => (s.cardId ? { action: { act: 'none', why: `확인 필요 카드를 이미 올림 (${s.cardId})` }, next: s } : { action: { act: 'card', why }, next: s });
  if (s.restartTried) {
    if (i.pid !== null && i.pid !== s.lastRequestPid) return card(`재시작했는데도 다시 위험해요: ${reason}`);
    // "after the restart" is the MainPID changing, not the clock: while our request is still queued or draining the
    // queue is only slow (autopilot tick 16+ min), so no card before QUEUE_SLOW_MS
    const waitMs = i.queued !== null && i.queued > 0 ? QUEUE_SLOW_MS : OWNER_AFTER_MS;
    if (s.lastRequestAt !== null && i.now - s.lastRequestAt >= waitMs) return card(`재시작을 요청한 지 ${mins(i.now - s.lastRequestAt)}분이 지났는데 아직 재시작되지 않았고 위험해요: ${reason}`);
    return { action: { act: 'none', why: `재시작 요청함 (${s.lastRequestId ?? '?'}) — 배포 큐가 재시작하길 기다려요` }, next: s };
  }
  if (s.lastRequestAt !== null && i.now - s.lastRequestAt < RESTART_COOLDOWN_MS) return { action: { act: 'none', why: `30분 안에 이미 재시작을 요청했어요 (${mins(i.now - s.lastRequestAt)}분 전)` }, next: s };
  const stuck = lasted >= OWNER_AFTER_MS;
  if (i.queued === null) return stuck ? card(`배포 큐를 읽지 못해 재시작을 요청하지 못했어요: ${reason}`) : { action: { act: 'none', why: '배포 큐를 읽지 못함 — 요청 안 함' }, next: s };
  if (i.queued > 0) return stuck ? card(`배포 큐에 재시작 ${i.queued}건이 걸려 있는데 ${mins(lasted)}분째 위험해요: ${reason}`) : { action: { act: 'none', why: `배포 큐에 이미 ${i.queued}건 — 그 재시작을 기다려요` }, next: s };
  if (!i.servingRef) return stuck ? card(`서빙 중인 커밋을 몰라 재시작을 요청하지 못했어요: ${reason}`) : { action: { act: 'none', why: '서빙 중인 커밋을 모름 — 요청 안 함' }, next: s };
  s.restartTried = true; s.lastRequestAt = i.now; s.lastRequestPid = i.pid; s.lastRequestRef = i.servingRef;
  return { action: { act: 'request', why: `위험 ${mins(lasted)}분째: ${reason}`, ref: i.servingRef }, next: s };
}

/** The 확인 필요 card: an owner share (재시작 → 배포) that 자동 승인 never takes (정해 주세요 → 오너가 골라야 하는 질문). */
export function cardOf(why: string, judged: Judged): { title: string; detail: string; humanTitle: string; humanSummary: string } {
  const bad = judged.checks.filter((c) => c.level !== 'ok');
  return {
    title: '확인 필요: MSG 서버가 재시작 뒤에도 위험해요 — 어떻게 할지 정해 주세요',
    humanTitle: '확인 필요: MSG 서버가 재시작 뒤에도 위험해요',
    humanSummary: `헬스 워치가 한 번 재시작을 요청했지만 다시 위험해졌어요. 더 재시작하지 않고 기다리고 있어요. 원인: ${why}`.slice(0, 400),
    detail: [
      `msg-health (헬스 워치): ${why}`,
      '',
      '지금 상태:',
      ...bad.map((c) => `- ${LEVEL_WORD[c.level]} · ${c.label}: ${c.say} (${c.raw.split('\n')[0]})`),
      '',
      '헬스 워치는 30분에 한 번만, 평범한 재시작만 요청합니다. 두 번째 재시작은 하지 않고 이 카드로 넘깁니다.',
      '자세한 기록: ~/.local/state/msg-health/latest.json, history.jsonl',
    ].join('\n').slice(0, 4000),
  };
}
