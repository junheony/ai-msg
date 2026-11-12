/**
 * `/api/hub/ctl/*` — the hub's controls. The global handler already requires the session cookie and, for every
 * mutating method, a same-origin request. On top of that every POST here needs:
 *   - `x-msg-csrf`: the per-login value GET /api/hub/ctl/state hands out (an HMAC of the login token),
 *   - `x-msg-confirm: yes`: set by the UI's confirm dialog only after the owner pressed its confirm button,
 *   - a JSON body.
 * Every action — done or refused — is one line in `~/.msg/msg-actions.log` (approvals also in msg-approvals.log).
 * Nothing secret is ever in a response or a log line: briefs are logged by length and hash, never verbatim.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import type http from 'node:http';
import path from 'node:path';
import { ApprovalError, type ApprovalItem, type ApprovalsService } from './approvals';
import { createCardActs, isCardAction, parseCard } from './cardacts';
import { createTabNext, type RecModel, type TabFacts } from './tabnext';
import { runCrosspost, type CrosspostDeps } from './crosspost';
import { runFactory, type FactoryDeps } from './factory';
import { openWaits, readHold } from '../hold';
import { engineStates, isClaudeModel, isEngine, scanOpenAiLimit, suggestEngine, type EngineState, type SeatUsage } from './engines';
import { isLockedMode, LOCKED_LABEL, LOCKED_MODES } from './guard';
import { createHumanizer, tabLabel, type HumanInput, type Humanizer } from './human';
import { JobError, MODE_BOT, type createBotTasks, type JobsService, type RunItem } from './jobs';
import type { LoopService } from './loop';
import { launchFor, routeLine, type RouterService } from './router';
import type { WeeklyHeadlines } from './boss';
import { RISK_LABEL, risksOf } from './next';

/** No model, no file: every line from rules (tests, and a server built without the humanizer). */
const createRuleHumanizer = () => createHumanizer({ file: '/dev/null', model: null });

export const CTL_PREFIX = '/api/hub/ctl/';

export interface ControlsDeps {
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
}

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

  async function state() {
    const [approvals, eng, bots, loop, weekly] = await Promise.all([deps.approvals.list().then(humanCards), engines(), deps.tasks.bots(), deps.loop ? deps.jobs.list().catch(() => undefined).then((runs) => deps.loop!.status(runs)).catch(() => null) : null, deps.weekly ? deps.weekly().catch(() => null) : null]);
    const cardView = await cards.view().catch(() => null);
    // 새는 곳 rows that only wait on an open owner decision or a set time (hold.ts), dropped once that is settled
    const waits = openWaits(await readHold(deps.root), new Set(approvals.pending.map((a) => a.id)), now());
    const modes = Object.fromEntries(deps.modes.map((m) => [m, { locked: isLockedMode(m), cwd: deps.jobs.defaultCwd(m), bot: MODE_BOT[m] ?? null, pending: approvals.pending.filter((a) => a.mode === m).length }]));
    return { csrf, home: deps.home, lockedLabel: LOCKED_LABEL, lockedModes: LOCKED_MODES, approvals, engines: eng, suggested: suggestEngine(eng), modes, bots, loop, weekly, cards: cardView, waits };
  }

  /** Mutations: csrf + confirm + JSON, then the action. Errors keep their status; everything is logged. */
  async function mutate(req: http.IncomingMessage, res: http.ServerResponse, action: string, run: (body: Record<string, unknown>) => Promise<{ status?: number; body: unknown; log?: Record<string, unknown> }>) {
    const tok = s(req.headers['x-msg-csrf'], 128);
    if (!tok || !eq(tok, csrf)) { await log({ action, result: 'refused', reason: 'csrf' }); json(res, 403, { error: 'CSRF 확인 실패 — 페이지를 새로고침하세요' }); return; }
    if (req.headers['x-msg-confirm'] !== 'yes') { await log({ action, result: 'refused', reason: 'no-confirm' }); json(res, 428, { error: '확인 단계가 필요합니다' }); return; }
    if (!/^application\/json\b/i.test(s(req.headers['content-type']))) { json(res, 415, { error: 'JSON 으로 보내세요' }); return; }
    let body: Record<string, unknown> = {};
    try {
      body = await readJson(req);
      const out = await run(body);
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
    if (rest === 'state') { if (!get) return json(res, 405, { error: 'method not allowed' }); return json(res, 200, await state()); }
    if (rest === 'runs') { if (!get) return json(res, 405, { error: 'method not allowed' }); return json(res, 200, { runs: await humanRuns(await deps.jobs.list()) }); }

    let m = /^approvals\/([A-Za-z0-9._-]{1,80})\/decide$/.exec(rest);
    if (m) {
      if (!post) return json(res, 405, { error: 'method not allowed' });
      const id = m[1]!;
      return mutate(req, res, 'approval.decide', async (b) => {
        const decision = b.decision === 'approve' ? 'approved' : b.decision === 'reject' ? 'rejected' : null;
        if (!decision) throw new JobError(400, 'decision 은 approve 또는 reject');
        const item = await deps.approvals.decide(id, decision, s(b.note, 1000), 'owner(hub)');
        return { body: { item }, log: { id, decision, kind: item.kind, mode: item.mode } };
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
        const out = await cards.act(b.action, card, { note, span: b.span === 'week' ? 'week' : 'day' });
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
        const out = await deps.jobs.create({ mode: 'msg', engine: b.engine, ...(model ? { model } : {}), brief, title, cwd: s(b.cwd, 400), nextOf: of });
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
        const out = await deps.jobs.rerun(id, b.engine);
        return { status: 201, body: out, log: { run: id, engine: b.engine, account: out.run.account, job: out.jobDir } };
      });
    }
    json(res, 404, { error: 'not found' });
  }

  return { handle, csrf, state };
}

export type ControlsService = ReturnType<typeof createControls>;
