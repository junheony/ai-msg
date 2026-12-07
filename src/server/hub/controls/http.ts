/**
 * `/api/hub/ctl/*` — the hub's controls. The global handler already requires the session cookie and, for every
 * mutating method, a same-origin request. On top of that every POST here needs:
 *   - `x-msg-csrf`: the per-login value GET /api/hub/ctl/state hands out (an HMAC of the login token),
 *   - `x-msg-confirm: yes`: set by the UI's confirm dialog only after the owner pressed its confirm button,
 *   - a JSON body.
 * Every action — done or refused — is one line in `~/.msg/msg-actions.log` (approvals also in msg-approvals.log).
 * Nothing secret is ever in a response or a log line: briefs are logged by length and hash, never verbatim.
 */
import { createStateCache } from './stateCache';
import { pickBotAudit, readBotAudit } from './botAuditStore';
import { readLocalStats } from './localLlm';
import { execFile } from 'node:child_process';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import type http from 'node:http';
import path from 'node:path';
import { ApprovalError, AUTO_BY, type ApprovalItem, type ApprovalsService } from './approvals';
import { createSettleFacts, settledVerdicts, stillReasons, type SettleFacts } from './approvals-settled';
import { readHeld, setHeld } from './approvals-held';
import type { TgSyncView } from '../../push/TelegramDecideSync';
import { createCardActs, isCardAction, parseCard } from './cardacts';
import { createTabNext, type RecModel, type TabFacts } from './tabnext';
import { runCrosspost, type CrosspostDeps } from './crosspost';
import { runFactory, type FactoryDeps } from './factory';
import { openWaits, readHold } from '../hold';
import { engineStates, isClaudeModel, isEngine, scanOpenAiLimit, suggestEngine, type EngineState, type SeatUsage } from './engines';
import { forbiddenAsk, isLockedMode, LOCKED_LABEL, LOCKED_MODES } from './guard';
import { readHold as readMergeHold, readReleased, releaseHold } from './autopilot-hold';
import { heldMergeBranch } from '../../../shared/owner-share';
import { doneTotals, hubModeOf } from '../../../shared/run-hub-mode';
import type { HubModeId } from '../../../shared/hub-types';
import { createHumanizer, tabLabel, type HumanInput, type Humanizer } from './human';
import { JobError, MODE_BOT, type createBotTasks, type JobsService, type RunItem } from './jobs';
import type { LoopService } from './loop';
import { launchFor, routeLine, type RouterService } from './router';
import type { WeeklyHeadlines } from './boss';
import { RISK_LABEL, risksOf } from './next';
import { readHealth } from '../../health/view';

/** No model, no file: every line from rules (tests, and a server built without the humanizer). */
const createRuleHumanizer = () => createHumanizer({ file: '/dev/null', model: null });

export const CTL_PREFIX = '/api/hub/ctl/';

/** GET state: a value this young is served as is; past it, a rebuild slower than STATE_WAIT_MS answers with the last value (stale). */
export const STATE_TTL_MS = 2000;
export const STATE_WAIT_MS = 800;

export interface ControlsDeps {
  /** Test hooks for the GET state cache (default STATE_TTL_MS / STATE_WAIT_MS). */
  stateTtlMs?: number;
  stateWaitMs?: number;
  /** The newest deck session in a run's folder (absolute path), for the run card's 이어서 보기. */
  sessionOf?: (cwd: string) => string | null;
  /** `~/.msg` */
  root: string;
  home: string;
  token: string;
  approvals: ApprovalsService;
  jobs: JobsService;
  /** 배포 큐 (deployQueue.ts): a revert asks it for a graceful restart, never restarts anything itself. */
  deploy?: { request(by: string, ref: string): Promise<unknown> };
  tasks: ReturnType<typeof createBotTasks>;
  seats: () => SeatUsage[];
  now?: () => number;
  /** Mode ids the hub knows (for defaults). */
  modes: readonly string[];
  /** Shorts 공장 크로스포스팅 할 일 (status.json + the golf-shorts CLI). Absent = the route answers 503. */
  crosspost?: CrosspostDeps;
  /** Shorts 공장 막힌 작업 (status.json factory_blockers + scripts/factory_blockers.py). Absent = the route answers 503. */
  factory?: FactoryDeps;
  /** 자가 개선 루프 (its switch, KILL and status). Absent = the routes answer 503 and state() says null. */
  loop?: LoopService;
  /** 라우터 (router.ts): rules-only verdicts on what the owner sends to 다음 작업. Absent = no verdict. */
  router?: Pick<RouterService, 'quick'>;
  /** 보스·사용량 감사: the newest weekly lines for the overview (boss.ts). Absent = null. */
  weekly?: () => Promise<WeeklyHeadlines | null>;
  /** human.ts: the owner's words on every run and card. Absent = the raw titles' agent tokens are still taken out (rules). */
  human?: Humanizer;
  /** 탭 다음 할 일 (tabnext.ts): a tab's status facts, and the cheap model that ranks its cards (Haiku/Sonnet, never Fable). */
  tabFacts?: (mode: string) => Promise<TabFacts | null>;
  recModel?: RecModel | null;
  /** 한눈에 「머지 승인」: the branch's head in ~/ai-msg (null = no such branch). Default: `git rev-parse --verify`. */
  branchHead?: (branch: string) => Promise<string | null>;
  /** 지난 일 (approvals-settled.ts): later briefs and every card on disk. Default: read from `home`/jobs and `root`/approvals. */
  settleFacts?: (pending: ApprovalItem[]) => Promise<SettleFacts>;
  /** 텔레와 같음 (push/TelegramDecideSync.ts): the mirror's own count of 정하실 일 shown right in Telegram. */
  tgSync?: () => TgSyncView | null;
  /** A 승인함 change from here (decide·hold·merge): the Telegram mirror edits the same message at once. */
  onApprovalChange?: () => void;
  /** 업적 toast seen on a device → saved server-side (hub-game.json). Returns the full seen list. */
  markBadgesSeen?: (ids: string[]) => Promise<string[]>;
}

/** 한눈에 > 루프 건강: the autopilot's last 24 hours, every number counted from the same lists it sends. */
export interface GlanceLoop { merged: string[]; blocked: { branch: string; why: string }[]; held: { branch: string; why: string }[]; released: string[] }

/** A second press of the same launch within this long is refused: the first one is already in 진행 중. */
export const ONCE_MS = 10 * 60_000;

/** The area a free line belongs to, when the router has no bot for it: the words the owner uses for each tab. */
const AREA_WORDS: [RegExp, string][] = [
  [/트레이딩|trading|실거래|퀀트|quant/i, 'trading'],
  [/쇼츠|영상|shorts|video|유튜브/i, 'video'],
  [/게임|game/i, 'game'],
  [/야핑|yapping/i, 'yapping'],
  [/넥서스|nexus/i, 'nexus'],
  [/업다운|updown/i, 'updown'],
  [/블로그|blog/i, 'blog'],
  [/아티스트|artist|suno|음악|곡/i, 'artist'],
  [/서버|디스크|운영|\bops\b|프린터|백업/i, 'ops'],
];

/** Runs the owner may still see on the 개요 (live, or moved in the last three days): only these go to the model. */
const HUMAN_FRESH_MS = 3 * 86_400_000;

export const runInput = (r: RunItem): HumanInput => ({
  kind: 'run', tab: tabLabel(r.mode), title: r.title || r.name, state: r.live || r.working ? 'working' : r.statusKind,
  reason: r.reason ?? null, detail: r.summary ?? null,
});
export const approvalInput = (a: ApprovalItem): HumanInput => ({
  kind: 'approval', tab: tabLabel(a.mode), title: a.title,
  state: `${a.kind}${a.hook ? ' · 승인하면 바로 실행됨' : ' · 승인은 기록만 됨'}${a.locked ? ' · 허브에서 못 정함' : ''}`,
  detail: a.detail || null, given: { title: a.humanTitle ?? null, summary: a.humanSummary ?? null },
});

export const csrfFor = (token: string): string => createHmac('sha256', token).update('msg-hub-ctl').digest('hex');

const json = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

function readJson(req: http.IncomingMessage, limit = 64 * 1024): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c: Buffer) => { data += c.toString('utf8'); if (data.length > limit) { reject(new JobError(413, '요청이 너무 큽니다')); req.destroy(); } });
    req.on('end', () => { try { const o = JSON.parse(data || '{}') as unknown; resolve(o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : {}); } catch { reject(new JobError(400, 'JSON 이 아닙니다')); } });
    req.on('error', reject);
  });
}

const eq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const s = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');

export function createControls(deps: ControlsDeps) {
  const now = deps.now ?? Date.now;
  const csrf = csrfFor(deps.token);
  const actionLog = path.join(deps.root, 'msg-actions.log');
  const log = async (line: Record<string, unknown>) => {
    try {
      await fs.mkdir(deps.root, { recursive: true, mode: 0o700 });
      await fs.appendFile(actionLog, JSON.stringify({ ts: new Date(now()).toISOString(), by: 'owner(hub)', ...line }) + '\n', { mode: 0o600, flag: 'a' });
    } catch (err) { console.error('deck: hub action log write failed', err instanceof Error ? err.message : err); }
  };

  // a launch pressed twice (two tabs, a double click, a slow reply) starts one job: the key is held for ONCE_MS and
  // let go again when the first press failed, so a refusal can be retried at once
  const launched = new Map<string, number>();
  const once = async <T,>(key: string, run: () => Promise<T>): Promise<T> => {
    const t = now();
    for (const [k, at] of launched) if (t - at >= ONCE_MS) launched.delete(k);
    if (launched.has(key)) throw new JobError(409, '방금 같은 걸 시켰어요 — 진행 중에서 보세요');
    launched.set(key, t);
    try { return await run(); } catch (err) { launched.delete(key); throw err; }
  };

  const branchHead = deps.branchHead ?? ((branch: string) => new Promise<string | null>((resolve) => {
    execFile('git', ['-C', path.join(deps.home, 'ai-msg'), 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { timeout: 10_000 }, (err, out) => {
      const h = String(out ?? '').trim();
      resolve(!err && /^[0-9a-f]{40}$/.test(h) ? h : null);
    });
  }));

  async function glanceLoop(): Promise<GlanceLoop> {
    const t = now();
    let ship: Record<string, { result?: string; why?: string; at?: string }> = {};
    try { ship = (JSON.parse(await fs.readFile(path.join(deps.root, 'autopilot', 'state.json'), 'utf8')) as { ship?: typeof ship }).ship ?? {}; } catch { /* no autopilot yet */ }
    const recent = Object.entries(ship).filter(([, v]) => v && t - (Date.parse(v.at ?? '') || 0) < 86_400_000);
    const [hold, released] = await Promise.all([readMergeHold(deps.home), readReleased(deps.home)]);
    return {
      merged: recent.filter(([, v]) => v.result === 'merged').map(([b]) => b),
      blocked: recent.filter(([, v]) => v.result === 'blocked').map(([branch, v]) => ({ branch, why: String(v.why ?? '').slice(0, 200) })),
      held: Object.entries(hold).map(([branch, why]) => ({ branch, why: why.slice(0, 200) })),
      released: Object.keys(released).filter((b) => !ship[b] || ship[b]!.result !== 'merged' || Date.parse(ship[b]!.at ?? '') < Date.parse(released[b]!.at)),
    };
  }

  /** The tab a free line belongs to: the router's bot, else the owner's words for each tab, else MSG. */
  async function areaOf(text: string): Promise<string> {
    const route = deps.router ? await deps.router.quick({ title: text.slice(0, 120), text, cwd: null }).catch(() => null) : null;
    const byBot = route?.bot ? Object.entries(MODE_BOT).find(([, b]) => b === route.bot)?.[0] : undefined;
    if (byBot && deps.modes.includes(byBot)) return byBot;
    const byWord = AREA_WORDS.find(([re, m]) => re.test(text) && deps.modes.includes(m))?.[1];
    return byWord ?? 'msg';
  }

  let engineCache: { at: number; states: EngineState[] } | null = null;
  const engines = async (): Promise<EngineState[]> => {
    if (engineCache && now() - engineCache.at < 30_000) return engineCache.states;
    const limit = await scanOpenAiLimit({ home: deps.home, now });
    const states = engineStates(limit, deps.seats());
    engineCache = { at: now(), states };
    return states;
  };

  // 개요 카드 버튼 (cardacts.ts): 조사·수리·다시 시도·지시·알림 끄기·치우기 — the same engines and gates as 새 작업
  const cards = createCardActs({ root: deps.root, jobs: deps.jobs, approvals: deps.approvals, engines, modes: deps.modes, now, ...(deps.loop ? { regrade: (c) => deps.loop!.regrade(c), assign: (m) => deps.loop!.askAssign(m) } : {}) });

  // 탭마다 다음 할 일 (tabnext.ts): 지금 상태 · 추천 카드 [실행·다른 걸로·보류] · 루프가 최근 한 일 · 탭의 [실행]·결정 버튼
  const tabs = createTabNext({ root: deps.root, home: deps.home, jobs: deps.jobs, approvals: deps.approvals, engines, modes: deps.modes, ...(deps.tabFacts ? { facts: deps.tabFacts } : {}), model: deps.recModel ?? null, now, log: (m) => console.error(`deck: ${m}`) });

  const human = deps.human ?? createRuleHumanizer();
  const humanRuns = async (runs: RunItem[]): Promise<RunItem[]> => {
    await human.ready();
    const t = now();
    const out = runs.map((r) => {
      const fresh = r.live || r.working || t - (Date.parse(r.endedAt ?? r.updatedAt) || 0) < HUMAN_FRESH_MS;
      const sessionId = deps.sessionOf && r.cwd ? deps.sessionOf(r.cwd.startsWith('~') ? deps.home + r.cwd.slice(1) : r.cwd) : null;
      return { ...r, ...(sessionId ? { sessionId } : {}), ...human.text(runInput(r), fresh) };
    });
    human.kick();
    return out;
  };
  const humanCards = async (list: { pending: ApprovalItem[]; decided: ApprovalItem[] }) => {
    await human.ready();
    const one = (a: ApprovalItem): ApprovalItem => ({ ...a, ...human.text(approvalInput(a)) });
    const out = { pending: list.pending.map(one), decided: list.decided.map(one) };
    human.kick();
    return out;
  };

  // 지난 일: pending cards the owner's sessions already moved past — marked, never moved (approvals-settled.ts)
  const settleFacts = deps.settleFacts ?? createSettleFacts({ home: deps.home, root: deps.root, now });
  // the verdicts scan every brief line (~0.1s on the live box): computed again only when the facts refresh or the open cards change
  let settleMemo: { f: SettleFacts; key: string; v: ReturnType<typeof settledVerdicts>; still: Map<string, string> } | null = null;
  const markSettled = async <L extends { pending: ApprovalItem[] }>(list: L): Promise<L> => {
    const f: SettleFacts = await settleFacts(list.pending).catch(() => ({ briefs: [], cards: [], now: now() }));
    const key = list.pending.map((a) => `${a.id}:${a.locked ? 1 : 0}:${a.decision ? 1 : 0}`).join(',');
    if (!settleMemo || settleMemo.f.briefs !== f.briefs || settleMemo.f.cards !== f.cards || settleMemo.f.reports !== f.reports || settleMemo.key !== key) {
      const v = settledVerdicts(list.pending, f);
      settleMemo = { f, key, v, still: stillReasons(list.pending.filter((a) => !v.has(a.id)), f) };
    }
    const { v, still } = settleMemo;
    return { ...list, pending: list.pending.map((a) => (v.has(a.id) ? { ...a, settled: v.get(a.id)! } : still.has(a.id) ? { ...a, still: still.get(a.id)! } : a)) };
  };

  async function holdCard(id: string, on: boolean, by: string): Promise<ApprovalItem> {
    const a = (await deps.approvals.list()).pending.find((x) => x.id === id);
    if (!a) throw new JobError(404, '이미 정해졌거나 없는 요청이에요');
    await setHeld(deps.root, [id], on, by);
    deps.onApprovalChange?.();
    return a;
  }
  async function mergeCard(id: string, by: string, note: string) {
    const a = (await deps.approvals.list()).pending.find((x) => x.id === id);
    if (!a) throw new JobError(404, '이미 정해졌거나 없는 요청이에요');
    if (a.locked) throw new JobError(403, `${LOCKED_LABEL} · 이 요청은 해당 채팅에서 정합니다`);
    const branch = a.from === 'msg-autopilot' ? heldMergeBranch(a) : null;
    if (!branch) throw new JobError(400, '자동 머지가 보류한 브랜치 카드가 아니에요');
    if (forbiddenAsk(branch)) throw new JobError(403, `${LOCKED_LABEL} · 이 브랜치는 해당 채팅에서 정합니다`);
    const head = await branchHead(branch);
    if (!head) throw new JobError(404, '브랜치를 찾지 못했어요');
    const rec = await releaseHold(deps.home, branch, { by, head, now: new Date(now()) });
    const item = await deps.approvals.decide(id, 'approved', note, by);
    await setHeld(deps.root, [id], false, by).catch(() => undefined);
    deps.onApprovalChange?.();
    return { item, branch, head, why: rec.why };
  }
  /**
   * 텔레그램 거울이 쓰는 것: the 승인함 with 지난 일 marks and server 보류 (the 개요's input, without the wording pass), and
   * a 승인 from a Telegram button — the same path as the 개요 (a held merge releases its hold), logged as owner(telegram).
   */
  async function decideSnapshot() {
    const [list, held] = await Promise.all([deps.approvals.list().then(markSettled), readHeld(deps.root)]);
    return { pending: list.pending, decided: list.decided, held };
  }
  async function approveFromTelegram(id: string): Promise<void> {
    const a = (await deps.approvals.list()).pending.find((x) => x.id === id);
    if (!a) throw new JobError(404, '이미 정해졌거나 없는 요청이에요');
    if (a.from === 'msg-autopilot' && heldMergeBranch(a)) await mergeCard(id, 'owner(telegram)', '텔레그램에서 머지 승인 — 다음 자동 주기에 테스트·빌드 후 머지');
    else { await deps.approvals.decide(id, 'approved', '텔레그램에서 승인', 'owner(telegram)'); await setHeld(deps.root, [id], false, 'owner(telegram)').catch(() => undefined); deps.onApprovalChange?.(); }
    await log({ action: 'approval.decide', result: 'ok', by: 'owner(telegram)', id, decision: 'approved', kind: a.kind, mode: a.mode });
  }
  async function holdFromTelegram(id: string): Promise<void> {
    const a = await holdCard(id, true, 'owner(telegram)');
    await log({ action: 'approval.hold', result: 'ok', by: 'owner(telegram)', id, kind: a.kind, mode: a.mode });
  }

  async function unholdFromTelegram(id: string): Promise<void> {
    const a = await holdCard(id, false, 'owner(telegram)');
    await log({ action: 'approval.hold', result: 'ok', by: 'owner(telegram)', id, kind: a.kind, mode: a.mode, undo: true });
  }
  async function rejectFromTelegram(id: string): Promise<void> {
    const a = (await deps.approvals.list()).pending.find((x) => x.id === id);
    if (!a) throw new JobError(404, '이미 정해졌거나 없는 요청이에요');
    await deps.approvals.decide(id, 'rejected', '텔레그램에서 반려', 'owner(telegram)');
    await setHeld(deps.root, [id], false, 'owner(telegram)').catch(() => undefined);
    deps.onApprovalChange?.();
    await log({ action: 'approval.decide', result: 'ok', by: 'owner(telegram)', id, decision: 'rejected', kind: a.kind, mode: a.mode });
  }
  /** 「할 일」 from Telegram: the same path as 개요 > 바로 시키기 (glance.ask). Throws JobError with the refusal reason. */
  async function askFromTelegram(raw: string): Promise<{ mode: string; started: boolean; queued: boolean }> {
    const text = raw.replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!text) throw new JobError(400, '시킬 일을 한 줄 적어 주세요');
    const why = forbiddenAsk(text);
    if (why) throw new JobError(403, `${LOCKED_LABEL} · 이 지시는 버튼으로 시킬 수 없어요 (${why})`);
    const mode = await areaOf(text);
    if (isLockedMode(mode)) throw new JobError(403, `${LOCKED_LABEL} · 트레이딩 일은 해당 채팅에서 시켜요`);
    const key = `ask:${sha(text)}`;
    const out = await once(key, () => cards.act('custom', parseCard({ key, mode, who: tabLabel(mode), text: text.slice(0, 120) }), { note: text }));
    await log({ action: 'glance.ask', result: 'ok', by: 'owner(telegram)', mode, run: out.run?.id ?? null, job: out.jobDir ?? null, queued: out.queued ?? null, textLen: text.length, textSha: sha(text) });
    return { mode, started: Boolean(out.run), queued: Boolean(out.queued) };
  }
  /** 「멈춰」 = setEnabled(false), 「다시 돌려」 = setEnabled(true). KILL is never removed here. */
  async function loopFromTelegram(on: boolean | null): Promise<{ enabled: boolean; killed: boolean; today: number; dailyCap: number } | null> {
    if (!deps.loop) return null;
    if (on !== null) {
      await deps.loop.setEnabled(on);
      await log({ action: 'loop.switch', result: 'ok', by: 'owner(telegram)', enabled: on });
    }
    const st = await deps.loop.status(await deps.jobs.list());
    return { enabled: st.enabled, killed: st.killed, today: st.today, dailyCap: st.dailyCap };
  }

  /** What the 개요 게이미피케이션 needs from here: run totals (done / ended) and the owner's decisions with how long each waited. */
  async function gameInputs(): Promise<{ done: number | null; ended: number | null; decisions: { at: string; waitMs: number }[] | null }> {
    const [runs, ap] = await Promise.all([deps.jobs.list(Number.MAX_SAFE_INTEGER).catch(() => null), deps.approvals.list().catch(() => null)]);
    // ended = a run that is no longer alive and wrote a verdict (done / blocked / partial / other); no report at all is unknown, not counted
    const ended = runs ? runs.filter((r) => !r.alive && r.statusKind !== 'none') : null;
    const decisions = ap ? ap.decided.filter((a) => a.decision && a.decision.by !== AUTO_BY).map((a) => ({ at: a.decision!.at, waitMs: Date.parse(a.decision!.at) - Date.parse(a.createdAt) })).filter((d) => Number.isFinite(d.waitMs) && d.waitMs >= 0) : null;
    return { done: ended ? ended.filter((r) => r.statusKind === 'done').length : null, ended: ended ? ended.length : null, decisions };
  }

  async function state() {
    const [approvalsRaw, held, eng, bots, allRuns, weekly, botAudit] = await Promise.all([deps.approvals.list().then(markSettled).then(humanCards), readHeld(deps.root), engines(), deps.tasks.bots(), deps.jobs.list(Number.MAX_SAFE_INTEGER).catch(() => undefined), deps.weekly ? deps.weekly().catch(() => null) : null, readBotAudit(deps.root).catch(() => null)]);
    // 루프 reads the newest 80 as before; 봇 레벨 (doneTotal) counts every finished run the server can see
    const loop = deps.loop ? await deps.loop.status(allRuns?.slice(0, 80)).catch(() => null) : null;
    const done = allRuns ? doneTotals(allRuns) : null;
    const approvals = { ...approvalsRaw, held };
    const cardView = await cards.view().catch(() => null);
    // 새는 곳 rows that only wait on an open owner decision or a set time (hold.ts), dropped once that is settled
    const waits = openWaits(await readHold(deps.root), new Set(approvals.pending.map((a) => a.id)), now());
    const modes = Object.fromEntries(deps.modes.map((m) => [m, { locked: isLockedMode(m), cwd: deps.jobs.defaultCwd(m), bot: MODE_BOT[m] ?? null, pending: approvals.pending.filter((a) => a.mode === m).length, ...(done && hubModeOf(m) === m ? { doneTotal: done[m as HubModeId] ?? 0 } : {}) }]));
    const glance = { loop: await glanceLoop().catch(() => null), tgSync: deps.tgSync?.() ?? null, health: await readHealth(deps.home, now()) };
    const localLlm = await readLocalStats(deps.root, 7, now()).catch(() => null);
    return { csrf, home: deps.home, lockedLabel: LOCKED_LABEL, lockedModes: LOCKED_MODES, approvals, engines: eng, suggested: suggestEngine(eng), modes, bots, loop, weekly, botAudit, localLlm, cards: cardView, waits, glance };
  }

  // GET state: 2 s cache; past that a rebuild slower than 0.8 s answers with the last screen marked stale (stateCache.ts).
  const stateCache = createStateCache(state, { ttlMs: deps.stateTtlMs ?? STATE_TTL_MS, waitMs: deps.stateWaitMs ?? STATE_WAIT_MS, now });

  /** Mutations: csrf + confirm + JSON, then the action. Errors keep their status; everything is logged. */
  async function mutate(req: http.IncomingMessage, res: http.ServerResponse, action: string, run: (body: Record<string, unknown>) => Promise<{ status?: number; body: unknown; log?: Record<string, unknown> }>) {
    const tok = s(req.headers['x-msg-csrf'], 128);
    if (!tok || !eq(tok, csrf)) { await log({ action, result: 'refused', reason: 'csrf' }); json(res, 403, { error: 'CSRF 확인 실패 — 페이지를 새로고침하세요' }); return; }
    if (req.headers['x-msg-confirm'] !== 'yes') { await log({ action, result: 'refused', reason: 'no-confirm' }); json(res, 428, { error: '확인 단계가 필요합니다' }); return; }
    if (!/^application\/json\b/i.test(s(req.headers['content-type']))) { json(res, 415, { error: 'JSON 으로 보내세요' }); return; }
    let body: Record<string, unknown> = {};
    // Whatever the action did, the next GET state is built fresh (not served from before it).
    stateCache.invalidate();
    try {
      body = await readJson(req);
      const out = await run(body);
      stateCache.invalidate();
      await log({ action, result: 'ok', ...out.log });
      json(res, out.status ?? 200, out.body);
    } catch (err) {
      const status = err instanceof JobError || err instanceof ApprovalError ? err.status : 500;
      const msg = status === 500 ? '서버 내부 오류' : (err as Error).message;
      if (status === 500) console.error('deck hub ctl:', action, err);
      await log({ action, result: 'refused', status, reason: msg.slice(0, 200) });
      json(res, status, { error: msg });
    }
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
    const rest = url.pathname.slice(CTL_PREFIX.length);
    const method = req.method ?? 'GET';
    const get = method === 'GET';
    const post = method === 'POST';
    if (rest === 'state') { if (!get) return json(res, 405, { error: 'method not allowed' }); return json(res, 200, await stateCache.get()); }
    if (rest === 'runs') { if (!get) return json(res, 405, { error: 'method not allowed' }); return json(res, 200, { runs: await humanRuns(await deps.jobs.list()) }); }

    let m = /^approvals\/([A-Za-z0-9._-]{1,80})\/decide$/.exec(rest);
    if (m) {
      if (!post) return json(res, 405, { error: 'method not allowed' });
      const id = m[1]!;
      return mutate(req, res, 'approval.decide', async (b) => {
        const decision = b.decision === 'approve' ? 'approved' : b.decision === 'reject' ? 'rejected' : null;
        if (!decision) throw new JobError(400, 'decision 은 approve 또는 reject');
        const item = await deps.approvals.decide(id, decision, s(b.note, 1000), 'owner(hub)');
        await setHeld(deps.root, [id], false, 'owner(hub)').catch(() => undefined);
        deps.onApprovalChange?.();
        return { body: { item }, log: { id, decision, kind: item.kind, mode: item.mode } };
      });
    }
    // 업적 토스트: the owner saw these; kept in hub-game.json so a second device does not show them again
    if (rest === 'game/seen') {
      if (!post) return json(res, 405, { error: 'method not allowed' });
      if (!deps.markBadgesSeen) return json(res, 404, { error: 'not available' });
      return mutate(req, res, 'game.seen', async (b) => {
        const ids = Array.isArray(b.ids) ? b.ids.map((x) => s(x, 40)).filter(Boolean).slice(0, 12) : [];
        return { body: { seen: await deps.markBadgesSeen!(ids) }, log: { n: ids.length } };
      });
    }
    // 봇 감사 > 고르기: the picked findings become 승인함 cards (the existing flow decides). Nothing is applied from here.
    if (rest === 'bot-audit/pick') {
      if (!post) return json(res, 405, { error: 'method not allowed' });
      return mutate(req, res, 'botAudit.pick', async (b) => {
        const ids = Array.isArray(b.ids) ? b.ids.map((x) => s(x, 160)).filter(Boolean) : [];
        if (!ids.length) throw new JobError(400, '고른 항목이 없어요');
        const out = await pickBotAudit(deps.root, ids, deps.approvals);
        if (!out.filed.length) throw new JobError(404, '고른 항목이 이번 감사 목록에 없어요 — 새로고침해 주세요');
        deps.onApprovalChange?.();
        return { status: 201, body: { ...out, say: `승인함에 ${out.filed.length}건 올렸어요` }, log: { filed: out.filed.length, ignored: out.ignored.length } };
      });
    }
    // 한눈에 「머지 승인」: msg-autopilot's 「머지 승인 필요」 card only. The hold moves to `released` for the head the
    // owner saw and the next autopilot tick merges it through test → build → ff; nothing is merged from here.
    m = /^approvals\/([A-Za-z0-9._-]{1,80})\/(merge|hold)$/.exec(rest);
    if (m) {
      if (!post) return json(res, 405, { error: 'method not allowed' });
      const id = m[1]!, op = m[2]!;
      if (op === 'hold') {
        // 보류: kept on the server (approvals-held.json) so the 개요 on every device and the Telegram card read the same
        return mutate(req, res, 'approval.hold', async (b) => {
          const out = await holdCard(id, b.undo !== true, 'owner(hub)');
          return { body: { ok: true, held: b.undo === true ? false : true }, log: { id, kind: out.kind, mode: out.mode, undo: b.undo === true } };
        });
      }
      return mutate(req, res, 'approval.merge', async () => once(`merge:${id}`, async () => {
        const out = await mergeCard(id, 'owner(hub)', '개요에서 머지 승인 — 다음 자동 주기에 테스트·빌드 후 머지');
        return { status: 202, body: { item: out.item, queued: true, say: '머지를 승인했어요. 다음 자동 주기에 테스트하고 합쳐요' }, log: { id, branch: out.branch, head: out.head, why: out.why } };
      }));
    }
    // 한눈에 > 바로 시키기: one line → the tab it belongs to → a BRIEF → a job (the 지시 card path: risks go to 정하실 일,
    // a trading tab or a forbidden ask is refused by cards.act / jobs.create)
    if (rest === 'ask') {
      if (!post) return json(res, 405, { error: 'method not allowed' });
      return mutate(req, res, 'glance.ask', async (b) => {
        const text = s(b.text, 500).replace(/\s+/g, ' ').trim();
        if (!text) throw new JobError(400, '시킬 일을 한 줄 적어 주세요');
        const why = forbiddenAsk(text);
        if (why) throw new JobError(403, `${LOCKED_LABEL} · 이 지시는 버튼으로 시킬 수 없어요 (${why})`);
        const mode = await areaOf(text);
        if (isLockedMode(mode)) throw new JobError(403, `${LOCKED_LABEL} · 트레이딩 일은 해당 채팅에서 시켜요`);
        const key = `ask:${sha(text)}`;
        const out = await once(key, () => cards.act('custom', parseCard({ key, mode, who: tabLabel(mode), text: text.slice(0, 120) }), { note: text }));
        const status = out.run ? 201 : out.queued ? 202 : 200;
        return { status, body: { ...out, mode }, log: { mode, run: out.run?.id ?? null, job: out.jobDir ?? null, queued: out.queued ?? null, textLen: text.length, textSha: sha(text) } };
      });
    }
    if (rest === 'cards/act') {
      if (!post) return json(res, 405, { error: 'method not allowed' });
      // 개요 카드의 버튼: a job (201), a card filed to 정하실 일 because the owner's line asks for something weighty (202),
      // or a quiet change — muted, tidied, restored (200). Locked modes and trading asks are refused by jobs.create.
      return mutate(req, res, 'card.act', async (b) => {
        if (!isCardAction(b.action)) throw new JobError(400, '알 수 없는 버튼');
        const card = parseCard(b.card);
        const note = s(b.note, 2000);
        const act = () => cards.act(b.action as Parameters<typeof cards.act>[0], card, { note, span: b.span === 'week' ? 'week' : 'day' });
        const launches = b.action === 'investigate' || b.action === 'repair' || b.action === 'retry' || b.action === 'custom';
        const out = launches ? await once(`card:${b.action}:${card.runId ?? card.key}:${note ? sha(note) : ''}`, act) : await act();
        const status = out.run ? 201 : out.queued ? 202 : 200;
        return { status, body: out, log: { card: card.key, cardAction: b.action, run: out.run?.id ?? null, job: out.jobDir ?? null, queued: out.queued ?? null, engine: out.record.engine ?? null, noteLen: note.length, noteSha: note ? sha(note) : null } };
      });
    }
    // tab/act · tab/run · tab/decide are the POSTs below, not a tab named act/run/decide
    m = /^tab\/(?!(?:act|run|decide)$)([a-z]{2,20})$/.exec(rest);
    if (m) {
      if (!get) return json(res, 405, { error: 'method not allowed' });
      try { return json(res, 200, await tabs.view(m[1]!)); } catch (err) { if (err instanceof JobError) return json(res, err.status, { error: err.message }); throw err; }
    }
    if (rest === 'tab/act' || rest === 'tab/run' || rest === 'tab/decide') {
      if (!post) return json(res, 405, { error: 'method not allowed' });
      const op = rest.slice(4);
      // 201 = a job started, 202 = filed to 정하실 일, 200 = held / skipped / recorded
      return mutate(req, res, `tab.${op}`, async (b) => {
        const mode = s(b.mode, 20);
        const out: { run?: RunItem; jobDir?: string; queued?: string } & Record<string, unknown> = op === 'act'
          ? await tabs.act(mode, s(b.id, 200), b.action === 'hold' ? 'hold' : b.action === 'other' ? 'other' : 'run')
          : op === 'run'
            ? await tabs.run(mode, { key: s(b.key, 200), title: s(b.title, 160), why: s(b.why, 400), brief: s(b.brief, 8000) })
            : await tabs.decide(mode, { key: s(b.key, 200), question: s(b.question, 300), choice: s(b.choice, 200), note: s(b.note, 500), apply: s(b.apply, 6000) });
        const status = out.run ? 201 : out.queued ? 202 : 200;
        return { status, body: out, log: { mode, key: s(b.key ?? b.id, 200), op: s(b.action, 10) || op, run: out.run?.id ?? null, job: out.jobDir ?? null, queued: out.queued ?? null } };
      });
    }
    if (rest === 'jobs') {
      if (!post) return json(res, 405, { error: 'method not allowed' });
      return mutate(req, res, 'job.launch', async (b) => {
        const mode = s(b.mode, 40);
        if (!deps.modes.includes(mode)) throw new JobError(400, '알 수 없는 모드');
        if (!isEngine(b.engine)) throw new JobError(400, '엔진을 고르세요');
        const eng = (await engines()).find((e) => e.id === b.engine)!;
        if (!eng.available) throw new JobError(409, `${eng.label} 는 지금 쓸 수 없습니다 · ${eng.reason ?? ''}`);
        const brief = s(b.brief, 25_000);
        const out = await deps.jobs.create({ mode, engine: b.engine, brief, title: s(b.title, 160), cwd: s(b.cwd, 400) });
        return { status: 201, body: out, log: { mode, engine: b.engine, account: out.run.account, job: out.jobDir, pid: out.run.pids[0]?.pid ?? null, briefLen: brief.length, briefSha: sha(brief) } };
      });
    }
    if (rest === 'next') {
      if (!post) return json(res, 405, { error: 'method not allowed' });
      // 다음 작업: the owner's (possibly edited) draft. Risk is judged again here, on what was sent — a draft that asks
      // for a merge, a deploy, a push, a delete or a restart is filed to 정하실 일 and never started.
      return mutate(req, res, 'job.next', async (b) => {
        const of = s(b.of, 200);
        if (!/^(?:jobs|wt|design):[A-Za-z0-9._-]{1,120}$/.test(of)) throw new JobError(400, '이어갈 작업 id 가 없습니다');
        const brief = s(b.brief, 25_000), title = s(b.title, 160);
        if (!brief.trim()) throw new JobError(400, '할 일을 적어 주세요');
        const risks = risksOf(`${title}\n${brief}`);
        // the router judges what was actually sent (rules only — the owner is waiting on this request)
        const route = deps.router ? await deps.router.quick({ title, text: brief, cwd: s(b.cwd, 400) || null }).catch(() => null) : null;
        if (risks.length) {
          const words = risks.map((k) => RISK_LABEL[k]).join('·');
          const id = await deps.approvals.request({ title: `${title || '다음 작업'} (${words})`, from: 'owner(hub)', mode: 'msg', detail: `다음 작업 초안 — ${words} 가 들어 있어 실행하지 않고 정하실 일로 보냈습니다. 이어갈 작업: ${of}${route ? `\n라우터: ${routeLine(route)} — ${route.why}` : ''}\n\n${brief}`, ...(route ? { route } : {}) });
          return { status: 202, body: { queued: id, risks }, log: { of, queued: id, risks, briefLen: brief.length, briefSha: sha(brief) } };
        }
        if (!isEngine(b.engine)) throw new JobError(400, '엔진을 고르세요');
        const eng = (await engines()).find((e) => e.id === b.engine)!;
        if (!eng.available) throw new JobError(409, `${eng.label} 는 지금 쓸 수 없습니다 · ${eng.reason ?? ''}`);
        // Claude runs with the model the owner kept (the router's suggestion by default); none = the account default
        const model = b.engine === 'claude' ? (isClaudeModel(b.model) ? b.model : route ? launchFor(route.engine).model : undefined) : undefined;
        const out = await once(`next:${of}`, () => deps.jobs.create({ mode: 'msg', engine: b.engine as Parameters<typeof deps.jobs.create>[0]['engine'], ...(model ? { model } : {}), brief, title, cwd: s(b.cwd, 400), nextOf: of }));
        return { status: 201, body: out, log: { of, engine: b.engine, model: model ?? null, account: out.run.account, job: out.jobDir, pid: out.run.pids[0]?.pid ?? null, briefLen: brief.length, briefSha: sha(brief), route: route ? routeLine(route) : null } };
      });
    }
    if (rest === 'loop' || rest === 'loop/kill') {
      if (!deps.loop) return json(res, 503, { error: '루프가 설정되지 않았습니다' });
      const loop = deps.loop;
      if (rest === 'loop' && get) return json(res, 200, await loop.status(await deps.jobs.list()));
      if (!post) return json(res, 405, { error: 'method not allowed' });
      if (rest === 'loop/kill') return mutate(req, res, 'loop.kill', async () => { const out = await loop.kill(await deps.jobs.list()); return { body: out, log: { stopped: out.stopped } }; });
      return mutate(req, res, 'loop.switch', async (b) => {
        if (typeof b.enabled !== 'boolean') throw new JobError(400, 'enabled 는 true 또는 false');
        const cfg = await loop.setEnabled(b.enabled);
        return { body: { status: await loop.status(await deps.jobs.list()) }, log: { enabled: cfg.enabled } };
      });
    }
    if (rest === 'tasks') {
      if (!post) return json(res, 405, { error: 'method not allowed' });
      return mutate(req, res, 'bot.task', async (b) => {
        const text = s(b.text, 25_000);
        const out = await deps.tasks.file({ bot: s(b.bot, 40), mode: s(b.mode, 40), text, by: 'owner(hub)' });
        return { status: 201, body: out, log: { bot: s(b.bot, 40), mode: s(b.mode, 40), file: out.file, textLen: text.length, textSha: sha(text) } };
      });
    }
    if (rest === 'shorts/crosspost') {
      if (!post) return json(res, 405, { error: 'method not allowed' });
      return mutate(req, res, 'shorts.crosspost', (b) => runCrosspost(deps.crosspost, b));
    }
    if (rest === 'shorts/factory') {
      if (!post) return json(res, 405, { error: 'method not allowed' });
      return mutate(req, res, 'shorts.factory', (b) => runFactory(deps.factory, b));
    }
    // The client encodes the id (`jobs%3A<name>`): decode the one segment, then validate the decoded id.
    m = /^runs\/([^/]{1,200})\/(log|report|brief|next|stop|rerun|steps|revert)$/.exec(rest);
    const runId = m ? (() => { try { return decodeURIComponent(m[1]!); } catch { return ''; } })() : '';
    if (m && /^(?:jobs|wt|design):[A-Za-z0-9._-]{1,120}$/.test(runId)) {
      const id = runId, op = m[2]!;
      if (op === 'next') {
        if (!get) return json(res, 405, { error: 'method not allowed' });
        try { return json(res, 200, await deps.jobs.nextDraft(id)); } catch (err) { if (err instanceof JobError) return json(res, err.status, { error: err.message }); throw err; }
      }
      if (op === 'steps') {
        if (!get) return json(res, 405, { error: 'method not allowed' });
        try {
          const st = await deps.jobs.steps(id);
          // the hash stays on the server: the screen names a step by its number
          return json(res, 200, { ...st, checkpoints: st.checkpoints.map(({ sha: _sha, ...c }) => c) });
        } catch (err) { if (err instanceof JobError) return json(res, err.status, { error: err.message }); throw err; }
      }
      if (op === 'log' || op === 'report' || op === 'brief') {
        if (!get) return json(res, 405, { error: 'method not allowed' });
        try { return json(res, 200, await deps.jobs.read(id, op)); } catch (err) { if (err instanceof JobError) return json(res, err.status, { error: err.message }); throw err; }
      }
      if (!post) return json(res, 405, { error: 'method not allowed' });
      if (op === 'revert') {
        // owner only: the global handler already refuses a guest (guest.ts is GET-only) and mutate() needs the owner's CSRF value + confirm
        return mutate(req, res, 'run.revert', async (b) => {
          const step = typeof b.step === 'number' && Number.isInteger(b.step) ? b.step : NaN;
          if (!(step >= 1)) throw new JobError(400, '되돌릴 단계를 고르세요');
          const out = await deps.jobs.revertTo(id, step);
          // 재시작은 배포 큐가 모아서 한 번만 (강제 재시작 없음). No queue wired = the commit is made and nothing is queued.
          const queued = deps.deploy ? await deps.deploy.request('ai-msg-bot', out.head).then(() => true, () => false) : false;
          return { status: 201, body: { ok: true, label: out.label, undone: out.undone, queued }, log: { run: id, step, undone: out.undone, head: out.head, queued } };
        });
      }
      if (op === 'stop') {
        return mutate(req, res, 'run.stop', async (b) => {
          const pid = typeof b.pid === 'number' ? b.pid : NaN;
          await deps.jobs.stop(id, pid);
          return { body: { ok: true, signal: 'SIGTERM', pid }, log: { run: id, pid, signal: 'SIGTERM' } };
        });
      }
      return mutate(req, res, 'run.rerun', async (b) => {
        if (!isEngine(b.engine)) throw new JobError(400, '엔진을 고르세요');
        const eng = (await engines()).find((e) => e.id === b.engine)!;
        if (!eng.available) throw new JobError(409, `${eng.label} 는 지금 쓸 수 없습니다 · ${eng.reason ?? ''}`);
        const engine = b.engine;
        const out = await once(`card:retry:${id}:`, () => deps.jobs.rerun(id, engine));
        return { status: 201, body: out, log: { run: id, engine: b.engine, account: out.run.account, job: out.jobDir } };
      });
    }
    json(res, 404, { error: 'not found' });
  }

  /** Builds the GET state cache once (at start, after the session scan): the hub's first call is then a cache answer. */
  const warmState = (): Promise<void> => stateCache.get().then(() => undefined, () => undefined);

  return { handle, csrf, state, warmState, gameInputs, decideSnapshot, approveFromTelegram, holdFromTelegram, unholdFromTelegram, rejectFromTelegram, askFromTelegram, loopFromTelegram };
}

export type ControlsService = ReturnType<typeof createControls>;
