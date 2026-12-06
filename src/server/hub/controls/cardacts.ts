/**
 * 개요 카드 버튼 (owner 2026-11-10 20:14: "누를 게 없잖아"): every problem or waiting item on the 개요 gets its own
 * buttons, and pressing one does the work from the hub instead of a message to a bot.
 *   - 원인 조사 맡기기 / 고쳐서 다시 / 이렇게 해 줘 → a job (jobs.create: Claude on the hub default model, engines.ts DEFAULT_HUB_MODEL;
 *     Codex, then Hermes, when every Claude seat is near its limit). The owner's one line goes into the brief.
 *   - 다시 시도 → the same brief again (jobs.rerun), or a fix job when the card has no run of its own.
 *   - 새 코드로 다시 채점 → the loop grades a 검증 미달 stall's run once more (loop.ts `regrade`: it checks the stall in its own
 *     state, not from the card) and opens the stall only when that grade passes. No job is started.
 *   - 알림 끄기 → the card leaves the 개요 for a day (or a week); 다시 보기 brings it back.
 *   - 치우기 → a request card moves to approvals/superseded/ (never deleted; 되돌리기 moves it back), anything else is
 *     hidden from the 개요 the same way.
 * What a card's buttons did is kept in `~/.msg/hub-cards.json` (the last 300 presses, the mutes, the hidden cards), so
 * the card itself can say 진행 중 → 끝남 from the runs feed. A line from the owner that asks for a merge, a deploy, a
 * push, a delete or a restart is not started: it is filed to 정하실 일, the same rule 다음 작업 follows. Trading
 * modes and trading asks are refused by jobs.create's guard (403), so no button here can reach a trading control.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ApprovalsService } from './approvals';
import type { EngineState } from './engines';
import { type EngineId } from './engines';
import { isLockedMode, LOCKED_LABEL } from './guard';
import { JobError, type JobsService, type RunItem } from './jobs';
import { RISK_LABEL, risksOf, type Risk } from './next';
import { briefSections } from './brief-template';

export const CARD_ACTIONS = ['investigate', 'repair', 'retry', 'custom', 'mute', 'unmute', 'tidy', 'untidy', 'regrade', 'assign'] as const;
export type CardAction = (typeof CARD_ACTIONS)[number];
export const isCardAction = (v: unknown): v is CardAction => typeof v === 'string' && (CARD_ACTIONS as readonly string[]).includes(v);

/** What the 개요 knows about the card the button sits on. Only `key` identifies it; the rest is words for the brief. */
export interface CardRef {
  key: string;
  /** The tab it belongs to (a hub mode id), when it has one. */
  mode: string | null;
  /** Who/where in the owner's words (`영상 스튜디오`, `자가 개선 루프`). */
  who: string;
  text: string;
  why: string | null;
  /** The run it came from (`jobs:<name>`), when it has one. */
  runId: string | null;
  /** The request card it is (승인함 id), when it is one. */
  approvalId: string | null;
}

export interface CardActRecord {
  id: string;
  card: string;
  action: CardAction;
  at: string;
  /** The job a press started. */
  runId?: string;
  /** A line that needed the owner went to 정하실 일 instead. */
  queued?: string;
  /** The owner's one line (kept short; never a secret — jobs.create refuses those). */
  note?: string;
  engine?: EngineId;
}

export interface CardStore {
  acts: CardActRecord[];
  /** card key → muted until (ISO). */
  mutes: Record<string, string>;
  /** card key → when it was put away, and the request card moved with it. */
  tidied: Record<string, { at: string; text?: string; approvalId?: string }>;
}

/** What GET /state hands the 개요: the presses of the last three days, live mutes, hidden cards. */
export type CardsView = CardStore;

export const MUTE_MS = { day: 86_400_000, week: 7 * 86_400_000 } as const;
const KEEP_ACTS = 300;
const VIEW_ACTS_MS = 3 * 86_400_000;
const KEY_RE = /^[A-Za-z0-9가-힣:._@/ -]{1,200}$/;

const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');

/** A card as the client sent it, or a 400. */
export function parseCard(raw: unknown): CardRef {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const key = clip(o.key, 200);
  if (!key || !KEY_RE.test(key)) throw new JobError(400, '어느 카드인지 알 수 없습니다');
  const runId = clip(o.runId, 200);
  const approvalId = clip(o.approvalId, 80);
  return {
    key, mode: clip(o.mode, 40) || null, who: clip(o.who, 80), text: clip(o.text, 300) || key, why: clip(o.why, 600) || null,
    runId: /^(?:jobs|wt|design):[A-Za-z0-9._-]{1,120}$/.test(runId) ? runId : null,
    approvalId: /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(approvalId) ? approvalId : null,
  };
}

/** The engine a press runs on: Claude while any seat has room, else Codex, else Hermes; none = 409. */
export function pickEngine(states: EngineState[]): EngineId {
  for (const id of ['claude', 'codex', 'hermes'] as const) if (states.find((s) => s.id === id)?.available) return id;
  throw new JobError(409, '지금 쓸 수 있는 엔진이 없습니다 — 한도가 풀리면 다시 눌러 주세요');
}

const FENCE = '금지: 실거래·트레이딩 제어·키 사용, 원장 수정, 비밀값 출력. 머지·배포·push·삭제·서비스 재시작은 직접 하지 않고 `msg-approve request` 로 승인함에 올린다.';

/** The brief a press writes: the card in the owner's words, what to do, the owner's line, the fence. */
export function cardBrief(action: 'investigate' | 'repair' | 'custom', c: CardRef, note: string): { title: string; brief: string } {
  const subject = [c.who, c.text].filter(Boolean).join(' — ');
  const head = action === 'investigate' ? '원인 조사' : action === 'repair' ? '고쳐서 다시' : '오너 지시';
  const title = `${head}: ${c.who ? `${c.who} ` : ''}${c.text}`.slice(0, 120);
  const todo = action === 'investigate'
    ? [
        '- 왜 이런 상태인지 원인을 찾는다. 기록·로그·보고서를 읽는 조사만 하고 코드나 설정은 고치지 않는다.',
        '- REPORT.md 첫 줄: 원인 한 문장. 둘째 줄: 고칠 방법 1~3개 (사람 말로). 셋째 줄: 에이전트가 고칠 수 있는지, 오너가 정해야 하는지.',
      ]
    : action === 'repair'
      ? [
          '- 원인을 찾아 고친다. 코드를 바꾸면 실서비스 폴더에서 직접 고치지 않고 `git worktree add` 로 새 브랜치를 만들어 그 안에서 고치고 테스트한다.',
          '- 고친 것이 실제로 풀렸는지 같은 증상을 다시 확인한다. main 머지·재시작이 필요하면 승인함에 올리고 REPORT 둘째 줄에 `승인 대기: <id>` 를 적는다.',
        ]
      : ['- 아래 오너 지시대로 한다. 지시가 모호하면 가장 보수적인 해석으로 하고 REPORT 에 어떻게 해석했는지 한 줄 적는다.'];
  const lines = [
    `# ${title}`,
    '',
    ...briefSections({
      goal: [`- ${head}: ${subject}${c.why ? ` — 상황: ${c.why}` : ''}`, ...(note ? [`- 오너 한 줄 지시: ${note}`] : [])],
      context: [`- 오너가 MSG 허브 개요의 카드에서 '${head === '오너 지시' ? '이렇게 해 줘' : head === '원인 조사' ? '원인 조사 맡기기' : '고쳐서 다시'}'를 눌렀다.`, ...(c.runId ? [`- 관련 작업: ${c.runId} (그 작업 폴더의 BRIEF.md·REPORT.md·run.log 를 먼저 읽는다)`] : []), ...(c.approvalId ? [`- 관련 승인 요청: ~/.msg/approvals/pending/${c.approvalId}.json`] : [])],
      done: todo,
      avoid: [FENCE],
      check: [action === 'repair' ? '- 같은 증상을 다시 확인한 결과를 REPORT 에 적는다.' : '- 근거로 읽은 기록·로그 경로를 REPORT 에 적는다.'],
    }),
  ];
  return { title, brief: lines.join('\n').trimEnd() };
}

export interface CardActsDeps {
  /** `~/.msg` */
  root: string;
  jobs: JobsService;
  approvals: ApprovalsService;
  engines: () => Promise<EngineState[]>;
  /** Mode ids the hub knows: a card of another mode starts its job as MSG's. */
  modes: readonly string[];
  now?: () => number;
  /** The loop's re-grade of a stalled chain (loop.ts regrade). Without it the 'regrade' button answers 503. */
  regrade?: (card: { key: string; runId: string | null }) => Promise<{ say: string; pass: boolean; score: number }>;
  /** 담당에게 맡기기: the loop notes the field's open alert for its worker (loop.ts askAssign). Without it the button answers 503. */
  assign?: (mode: string) => Promise<{ say: string }>;
}

export interface CardActResult {
  record: CardActRecord;
  /** The run a press started (201). */
  run?: RunItem;
  jobDir?: string;
  /** Filed to 정하실 일 instead (202): the approval id and why. */
  queued?: string;
  risks?: Risk[];
  /** The short sentence the card shows. */
  say: string;
}

export function createCardActs(deps: CardActsDeps) {
  const now = deps.now ?? Date.now;
  const file = path.join(deps.root, 'hub-cards.json');
  let chain: Promise<unknown> = Promise.resolve();

  async function read(): Promise<CardStore> {
    try {
      const o = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<CardStore>;
      return { acts: Array.isArray(o.acts) ? o.acts : [], mutes: o.mutes && typeof o.mutes === 'object' ? o.mutes : {}, tidied: o.tidied && typeof o.tidied === 'object' ? o.tidied : {} };
    } catch { return { acts: [], mutes: {}, tidied: {} }; }
  }
  async function write(s: CardStore): Promise<void> {
    await fs.mkdir(deps.root, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ ...s, acts: s.acts.slice(-KEEP_ACTS) }, null, 1) + '\n', { mode: 0o600 });
    await fs.rename(tmp, file);
  }
  /** One read-modify-write at a time (two presses never lose each other's line). */
  const update = <T,>(fn: (s: CardStore) => Promise<T>): Promise<T> => {
    const next = chain.then(async () => { const s = await read(); const out = await fn(s); await write(s); return out; });
    chain = next.catch(() => undefined);
    return next;
  };

  /** The mode a job runs under: the card's own when the hub knows it, MSG's otherwise; a trading mode refuses. */
  const jobMode = (c: CardRef): string => {
    if (c.mode && isLockedMode(c.mode)) throw new JobError(403, `${LOCKED_LABEL} · 이 카드는 해당 채팅에서 정합니다`);
    return c.mode && deps.modes.includes(c.mode) ? c.mode : 'msg';
  };

  async function launch(action: 'investigate' | 'repair' | 'custom', c: CardRef, note: string, s: CardStore, rec: CardActRecord): Promise<CardActResult> {
    const mode = jobMode(c);
    const { title, brief } = cardBrief(action, c, note);
    // the owner's own line is judged as sent: a merge/deploy/push/delete/restart goes to 정하실 일, never started
    const risks = note ? risksOf(note) : [];
    if (risks.length) {
      const words = risks.map((k) => RISK_LABEL[k]).join('·');
      const queued = await deps.approvals.request({ title: `${title} (${words})`.slice(0, 200), from: 'owner(hub)', mode, detail: `개요 카드에서 보낸 지시에 ${words} 가 들어 있어 바로 시작하지 않고 정하실 일로 올렸습니다. 승인하면 이 지시대로 작업을 시작해도 된다는 뜻입니다.\n\n${brief}`.slice(0, 4000), key: `card:${c.key}` });
      Object.assign(rec, { queued });
      s.acts.push(rec);
      return { record: rec, queued, risks, say: `${words} 이(가) 들어 있어 바로 시작하지 않고 정하실 일로 올렸어요` };
    }
    const engine = pickEngine(await deps.engines());
    const out = await deps.jobs.create({ mode, engine, brief, title, cwd: '' });
    Object.assign(rec, { runId: out.run.id, engine });
    s.acts.push(rec);
    return { record: rec, run: out.run, jobDir: out.jobDir, say: `${action === 'investigate' ? '원인 조사를' : action === 'repair' ? '수리 작업을' : '지시한 작업을'} 시작했어요` };
  }

  return {
    /** What the 개요 shows on its cards: recent presses, live mutes, hidden cards. Expired mutes are left out. */
    async view(): Promise<CardsView> {
      const s = await read();
      const t = now();
      return {
        acts: s.acts.filter((a) => t - Date.parse(a.at) < VIEW_ACTS_MS),
        mutes: Object.fromEntries(Object.entries(s.mutes).filter(([, until]) => Date.parse(until) > t)),
        tidied: s.tidied,
      };
    },
    async act(action: CardAction, c: CardRef, o: { note?: string; span?: 'day' | 'week' } = {}): Promise<CardActResult> {
      const note = clip(o.note, 500);
      if (action === 'custom' && !note) throw new JobError(400, '어떻게 할지 한 줄 적어 주세요');
      if (action === 'regrade') {
        // outside update(): a grading takes minutes and must not hold up other presses (loop.regrade claims the chain itself,
        // so a second click is refused there). Only a finished grading is written down; a refusal or an error throws.
        if (!deps.regrade) throw new JobError(503, '다시 채점은 이 서버에서 쓸 수 없어요');
        const out = await deps.regrade({ key: c.key, runId: c.runId });
        return update(async (s) => {
          const at = new Date(now()).toISOString();
          const rec: CardActRecord = { id: `${at.replace(/[-:.]/g, '')}-${s.acts.length}`, card: c.key, action, at };
          s.acts.push(rec);
          return { record: rec, say: out.say };
        });
      }
      if (action === 'assign') {
        if (!deps.assign) throw new JobError(503, '자동 할당은 이 서버에서 쓸 수 없어요');
        if (!c.mode) throw new JobError(400, '맡길 현장을 알 수 없어요');
        const out = await deps.assign(c.mode);
        return update(async (s) => {
          const at = new Date(now()).toISOString();
          const rec: CardActRecord = { id: `${at.replace(/[-:.]/g, '')}-${s.acts.length}`, card: c.key, action, at };
          s.acts.push(rec);
          return { record: rec, say: out.say };
        });
      }
      return update(async (s) => {
        const at = new Date(now()).toISOString();
        const rec: CardActRecord = { id: `${at.replace(/[-:.]/g, '')}-${s.acts.length}`, card: c.key, action, at, ...(note ? { note } : {}) };
        switch (action) {
          case 'investigate': case 'repair': case 'custom':
            return launch(action, c, note, s, rec);
          case 'retry': {
            if (!c.runId) return launch('repair', c, note, s, { ...rec, action: 'retry' });
            jobMode(c);
            const engine = pickEngine(await deps.engines());
            const out = await deps.jobs.rerun(c.runId, engine, note ? { note: `## 오너 한 줄 지시 (다시 시도)\n${note}` } : {});
            Object.assign(rec, { runId: out.run.id, engine });
            s.acts.push(rec);
            return { record: rec, run: out.run, jobDir: out.jobDir, say: '같은 작업을 다시 시작했어요' };
          }
          case 'mute': {
            const span = o.span === 'week' ? 'week' : 'day';
            s.mutes[c.key] = new Date(now() + MUTE_MS[span]).toISOString();
            s.acts.push(rec);
            return { record: rec, say: span === 'week' ? '일주일 동안 이 알림을 개요에서 뺐어요' : '하루 동안 이 알림을 개요에서 뺐어요' };
          }
          case 'unmute': {
            delete s.mutes[c.key];
            s.acts.push(rec);
            return { record: rec, say: '알림을 다시 보여요' };
          }
          case 'tidy': {
            // a request card moves to superseded/ (kept, not decided); anything else is only hidden from the 개요
            if (c.approvalId) {
              const moved = await deps.approvals.shelve(c.approvalId, '오너가 개요에서 치움 (되돌리기 가능)');
              if (!moved) throw new JobError(404, '대기 중인 요청이 아닙니다');
            }
            s.tidied[c.key] = { at, text: c.text, ...(c.approvalId ? { approvalId: c.approvalId } : {}) };
            s.acts.push(rec);
            return { record: rec, say: c.approvalId ? '요청을 치웠어요. 승인함 기록에 남아 있고 되돌릴 수 있어요' : '개요에서 치웠어요. 되돌릴 수 있어요' };
          }
          case 'untidy': {
            const t = s.tidied[c.key];
            const id = t?.approvalId ?? c.approvalId;
            if (id) await deps.approvals.unshelve(id);
            delete s.tidied[c.key];
            s.acts.push(rec);
            return { record: rec, say: '되돌렸어요' };
          }
        }
      });
    },
  };
}

export type CardActsService = ReturnType<typeof createCardActs>;
