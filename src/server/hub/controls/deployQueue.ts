// The one door to restarting ai-msg.service. Merges (autopilot, the self-improvement loop, jobs) ask here instead of
// running `systemctl restart` / `npm run restart` themselves: a second SIGTERM/SIGUSR2 during a drain is the "force" signal
// (lifecycle.ts) and cuts running turns, which is what wrote "[Request interrupted by user]" into the owners' sessions.
//
//   request  → a line in ~/.msg/deploy-queue/pending.jsonl (a build already on disk in ~/ai-msg/dist waits there)
//   flush    → at most ONE graceful drain signal (SIGUSR2 to the unit's main pid, never a kill) per MIN_GAP_MS, sent when no
//              session is running — or once the oldest request has waited MAX_WAIT_BUSY_MS (the drain then waits for the turns)
//              — and never while the server is already draining.
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const MIN_GAP_MS = 20 * 60_000;
export const MAX_WAIT_BUSY_MS = 40 * 60_000;

export type DeployRequest = { id: string; by: string; ref: string; at: number };
export type DeployState = { lastSignalAt: number; signalPid: number | null };
export type ServerActivity = { pid: number | null; draining: boolean; running: number } | null;

export type FlushResult =
  | { action: 'idle' }
  | { action: 'wait'; why: string; pending: number }
  | { action: 'signaled'; pending: number; pid: number };

export interface DeployQueueDeps {
  dir: string;
  now?: () => number;
  /** The service's main pid, null when it is not running. */
  mainPid: () => Promise<number | null>;
  /** What the server's activity file says (null: unreadable — unknown, not idle; no file: the server is idle, it writes one only when its activity changes). */
  activity: () => Promise<ServerActivity>;
  /** Sends SIGUSR2 (graceful drain) to `pid`. */
  drainSignal: (pid: number) => Promise<void>;
}

const readJson = async <T>(file: string, fallback: T): Promise<T> => { try { return JSON.parse(await fs.readFile(file, 'utf8')) as T; } catch { return fallback; } };

export function createDeployQueue(d: DeployQueueDeps) {
  const now = d.now ?? (() => Date.now());
  const pendingFile = path.join(d.dir, 'pending.json');
  const stateFile = path.join(d.dir, 'state.json');
  const logFile = path.join(d.dir, 'log.jsonl');
  const write = async (file: string, v: unknown) => {
    await fs.mkdir(d.dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(v), { mode: 0o600 });
    await fs.rename(tmp, file);
  };
  const log = (e: Record<string, unknown>) => fs.mkdir(d.dir, { recursive: true, mode: 0o700 }).then(() => fs.appendFile(logFile, JSON.stringify({ ts: new Date(now()).toISOString(), ...e }) + '\n', { mode: 0o600 })).catch(() => {});

  return {
    pending: () => readJson<DeployRequest[]>(pendingFile, []),
    state: () => readJson<DeployState>(stateFile, { lastSignalAt: 0, signalPid: null }),

    /** Asks for a restart; the same `by`+`ref` twice is one request. */
    async request(by: string, ref: string): Promise<DeployRequest> {
      const list = await readJson<DeployRequest[]>(pendingFile, []);
      const dup = list.find((r) => r.by === by && r.ref === ref);
      if (dup) return dup;
      const r: DeployRequest = { id: `${now().toString(36)}-${list.length}`, by, ref, at: now() };
      await write(pendingFile, [...list, r].slice(-200));
      await log({ ev: 'request', by, ref });
      return r;
    },

    async flush(): Promise<FlushResult> {
      const list = await readJson<DeployRequest[]>(pendingFile, []);
      if (!list.length) return { action: 'idle' };
      const st = await readJson<DeployState>(stateFile, { lastSignalAt: 0, signalPid: null });
      const pid = await d.mainPid();
      if (pid === null) return { action: 'wait', why: 'ai-msg.service 가 실행 중이 아님 (systemd 가 알아서 올림)', pending: list.length };
      // A new process (pid changed) means the last signal did its job: the queued requests were served by it.
      if (st.signalPid !== null && st.signalPid !== pid) { await write(pendingFile, list.filter((r) => r.at > st.lastSignalAt)); await write(stateFile, { ...st, signalPid: null }); await log({ ev: 'served', pid }); return this.flush(); }
      let act = await d.activity();
      // the file belongs to an earlier process: this one has had no activity since it started
      if (act && act.pid !== null && act.pid !== pid) act = { pid, draining: false, running: 0 };
      if (act?.draining || st.signalPid === pid) return { action: 'wait', why: '이미 재시작 대기(drain) 중 — 신호를 다시 보내지 않음', pending: list.length };
      const sinceLast = now() - st.lastSignalAt;
      if (sinceLast < MIN_GAP_MS) return { action: 'wait', why: `마지막 재시작 신호 후 ${Math.ceil((MIN_GAP_MS - sinceLast) / 60_000)}분 더 모음`, pending: list.length };
      const oldest = Math.min(...list.map((r) => r.at));
      const idle = act !== null && act.running === 0;
      if (!idle && now() - oldest < MAX_WAIT_BUSY_MS) return { action: 'wait', why: act === null ? '진행 세션을 확인하지 못함 — 대기' : `진행 세션 ${act.running}개 — 비면 재시작`, pending: list.length };
      await d.drainSignal(pid);
      await write(stateFile, { lastSignalAt: now(), signalPid: pid });
      await log({ ev: 'signal', pid, requests: list.map((r) => `${r.by}:${r.ref}`), running: act?.running ?? null });
      return { action: 'signaled', pending: list.length, pid };
    },
  };
}

export type DeployQueue = ReturnType<typeof createDeployQueue>;

const run = promisify(execFile);
const UNIT = 'ai-msg.service';

/** The real thing: `root` = ~/.msg, the unit's pid from systemd, the server's activity file, SIGUSR2 to the main process only. */
export function liveDeployQueue(root: string, configDir: string = process.env.DECK_CONFIG_DIR ?? path.join(path.dirname(root), '.config', 'deck')): DeployQueue {
  return createDeployQueue({
    dir: path.join(root, 'deploy-queue'),
    mainPid: async () => {
      const pid = Number(await run('systemctl', ['--user', 'show', '-p', 'MainPID', '--value', UNIT]).then((r) => r.stdout.trim(), () => '0'));
      return Number.isInteger(pid) && pid > 0 ? pid : null;
    },
    activity: async (): Promise<ServerActivity> => {
      try {
        const a = JSON.parse(await fs.readFile(path.join(configDir, 'activity.json'), 'utf8')) as { pid?: number; draining?: boolean; sessions?: { running?: boolean; bg?: number }[] };
        if (!Array.isArray(a.sessions)) return null;
        return { pid: typeof a.pid === 'number' ? a.pid : null, draining: a.draining === true, running: a.sessions.filter((x) => x.running || (x.bg ?? 0) > 0).length };
      } catch (err) {
        return (err as NodeJS.ErrnoException).code === 'ENOENT' ? { pid: null, draining: false, running: 0 } : null;
      }
    },
    // --kill-whom=main + SIGUSR2 = drain (running turns finish). Never SIGTERM twice, never SIGKILL.
    drainSignal: async () => { await run('systemctl', ['--user', 'kill', '--kill-whom=main', '--signal=SIGUSR2', UNIT]); },
  });
}
