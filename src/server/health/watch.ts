/**
 * 헬스 워치 한 번 (scripts/msg-health.ts run, msg-health.timer every minute): probe → judge → latest.json + history.jsonl
 * → at most one action (decideAction). Files live in ~/.local/state/msg-health/:
 *   latest.json   — what the 개요 「서버 상태」 and the HUD read (written tmp → rename)
 *   history.jsonl — one short line per tick; past HISTORY_MAX bytes it moves to history.1.jsonl (the older one is replaced)
 *   state.json    — the action state (streak, cooldown, the one restart, the card); unreadable → no action at all
 *   actions.jsonl — every restart request and card, with why
 * The approval tally (자동 처리 · 남은 승인 · 오래 기다린 것) is recomputed once an hour with shared/health-view.ts tallyOf —
 * the same function the 개요 runs on its own 승인함 read, so the numbers match its lists.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { tallyOf, type HealthTally as Tally } from '../../shared/health-view';
import { cardOf, decideAction, EMPTY_STATE, judge, LEVEL_WORD, parseState, type Action, type ActState, type Check, type Facts, type Judged, type Level } from './judge';

export { tallyOf };
export const HISTORY_MAX = 2 * 1024 * 1024;
export const TALLY_EVERY_MS = 60 * 60_000;
/** After a data read timed out, ask again only this often (pace.json) — never pile reads onto a slow server. */
export const DATA_SLOW_EVERY_MS = 5 * 60_000;

export interface Latest {
  v: 1;
  at: string;
  level: Level;
  word: string;
  /** One line for the 개요: the worst checks, plain. */
  say: string;
  checks: Check[];
  action: { act: Action['act']; why: string; at: string; id?: string | null };
  approvals: Tally | null;
  /** The last restart this watch asked for, and the card, if any. */
  incident: { restartAskedAt: string | null; requestId: string | null; cardId: string | null };
}

export interface WatchDeps {
  dir: string;
  now?: () => number;
  probe: (o: { data: boolean }) => Promise<{ facts: Omit<Facts, 'prevNRestarts'>; ctlState: unknown | null }>;
  servingRef: (pid: number | null) => Promise<string | null>;
  /** `npm run deploy:request -- ai-msg-bot <ref>`; returns the queue id. Only called for ai-msg. */
  requestRestart: (ref: string) => Promise<string>;
  /** Files the 확인 필요 card in the 승인함 (Telegram 정하실 일 mirrors it); returns its id. */
  fileCard: (c: ReturnType<typeof cardOf>) => Promise<string>;
  /** Print only; nothing written but latest.json/history (tests, `msg-health dry`). */
  dry?: boolean;
}

const readJson = async (file: string): Promise<{ ok: true; v: unknown } | { ok: false; missing: boolean }> => {
  try { return { ok: true, v: JSON.parse(await fs.readFile(file, 'utf8')) }; } catch (e) { return { ok: false, missing: (e as NodeJS.ErrnoException).code === 'ENOENT' }; }
};
async function writeAtomic(file: string, v: unknown) {
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(v, null, 1), { mode: 0o600 });
  await fs.rename(tmp, file);
}
async function appendCapped(file: string, line: string, max = HISTORY_MAX) {
  const st = await fs.stat(file).catch(() => null);
  if (st && st.size + line.length > max) await fs.rename(file, file.replace(/\.jsonl$/, '.1.jsonl'));
  await fs.appendFile(file, line, { mode: 0o600 });
}

/** `msg-health ack-jobs`: the jobs the last tick listed (its 서버 작업 raw), marked as looked at now, merged into the old
 *  acks. Old timed-out / stalled jobs otherwise keep the whole watch at 주의 and bury a new warning. */
export function ackJobsOf(latest: Pick<Latest, 'checks'> | null, old: Record<string, number>, now: number): Record<string, number> {
  const raw = latest?.checks.find((c) => c.id === 'jobs')?.raw ?? '';
  const out = { ...old };
  for (const m of raw.matchAll(/^(?:timeout·no REPORT|stalled) (\S+)$/gm)) if (m[1]) out[m[1]] = now;
  // a week is long past the probes' own one-day window
  for (const [k, at] of Object.entries(out)) if (now - at > 7 * 86_400_000) delete out[k];
  return out;
}

/** The 개요's one line: the non-ok checks, worst first, else 「모두 정상」. */
export function sayOf(j: Judged): string {
  const bad = [...j.checks.filter((c) => c.level === 'bad'), ...j.checks.filter((c) => c.level === 'warn')];
  if (!bad.length) return '모두 정상이에요';
  return bad.slice(0, 3).map((c) => `${c.label} ${c.say}`).join(' · ') + (bad.length > 3 ? ` 외 ${bad.length - 3}개` : '');
}

export async function tick(d: WatchDeps): Promise<Latest> {
  const now = d.now ?? Date.now;
  await fs.mkdir(d.dir, { recursive: true, mode: 0o700 });
  const files = { latest: path.join(d.dir, 'latest.json'), history: path.join(d.dir, 'history.jsonl'), state: path.join(d.dir, 'state.json'), actions: path.join(d.dir, 'actions.jsonl'), pace: path.join(d.dir, 'pace.json') };

  const rs = await readJson(files.state);
  // a state.json that is there but not readable: no action until a person looks (fail-closed); a missing one starts fresh
  const prev: ActState | null = rs.ok ? parseState(rs.v) : rs.missing ? { ...EMPTY_STATE } : null;
  const pr = await readJson(files.pace);
  const pace = pr.ok ? pr.v as { dataAt?: number; dataSlow?: boolean } : {};
  const askData = !(pace.dataSlow && typeof pace.dataAt === 'number' && now() - pace.dataAt < DATA_SLOW_EVERY_MS);
  const { facts, ctlState } = await d.probe({ data: askData });
  if (askData) await writeAtomic(files.pace, { dataAt: now(), dataSlow: facts.aimsg.state.status === null || facts.aimsg.runs.status === null });
  const full: Facts = { ...facts, prevNRestarts: prev?.prevNRestarts ?? null };
  const judged = judge(full);
  const t = now();

  let action: Action = { act: 'none', why: 'state.json 을 읽지 못해 조치하지 않음' };
  let next: ActState | null = null;
  let actId: string | null = null;
  if (prev) {
    // a restart already signalled and draining counts as one in the queue: never a second on top of it
    const queued = facts.deploy ? facts.deploy.pending.length + (facts.deploy.drainingSince ? 1 : 0) : null;
    const needRef = judged.danger !== null && judged.danger.length > 0;
    const r = decideAction(prev, { now: t, danger: judged.danger, pid: facts.aimsg.pid, queued, servingRef: needRef ? await d.servingRef(facts.aimsg.pid).catch(() => null) : null });
    action = r.action; next = { ...r.next, prevNRestarts: facts.aimsg.nRestarts ?? r.next.prevNRestarts };
    if (!d.dry && action.act === 'request') {
      try { actId = await d.requestRestart(action.ref); next.lastRequestId = actId; }
      // the request did not go in: as if never asked, so the next tick may try again (still once per 30 minutes)
      catch (e) { action = { act: 'none', why: `재시작 요청 실패: ${String((e as Error).message).slice(0, 160)}` }; next = { ...prev, prevNRestarts: next.prevNRestarts, dangerSince: next.dangerSince, dangerTicks: next.dangerTicks, okSince: next.okSince, lastRequestAt: t }; }
    }
    if (!d.dry && action.act === 'card') {
      try { actId = await d.fileCard(cardOf(action.why, judged)); next.cardId = actId; }
      catch (e) { action = { act: 'none', why: `확인 필요 카드 실패: ${String((e as Error).message).slice(0, 160)}` }; }
    }
    if (!d.dry) await writeAtomic(files.state, next);
    if (!d.dry && action.act !== 'none') await appendCapped(files.actions, JSON.stringify({ at: new Date(t).toISOString(), act: action.act, why: action.why, id: actId }) + '\n');
  }

  const old = await readJson(files.latest);
  const prevTally = old.ok ? (old.v as Partial<Latest>).approvals ?? null : null;
  const fresh = !prevTally || t - Date.parse(prevTally.at) >= TALLY_EVERY_MS;
  const tally = fresh ? tallyOf(ctlState, t) ?? prevTally : prevTally;
  const st = next ?? prev;
  const latest: Latest = {
    v: 1, at: new Date(t).toISOString(), level: judged.level, word: LEVEL_WORD[judged.level], say: sayOf(judged), checks: judged.checks,
    action: { act: action.act, why: action.why, at: new Date(t).toISOString(), ...(actId ? { id: actId } : {}) },
    approvals: tally,
    incident: { restartAskedAt: st?.lastRequestAt ? new Date(st.lastRequestAt).toISOString() : null, requestId: st?.lastRequestId ?? null, cardId: st?.cardId ?? null },
  };
  await writeAtomic(files.latest, latest);
  const short = { at: latest.at, level: latest.level, bad: judged.checks.filter((c) => c.level !== 'ok').map((c) => `${c.id}:${c.level}`), fd: facts.aimsg.fd, act: action.act, ...(fresh && tally ? { approvals: { auto24h: tally.auto24h, owner: tally.owner, longWait: tally.longWait } } : {}) };
  await appendCapped(files.history, JSON.stringify(short) + '\n');
  return latest;
}
