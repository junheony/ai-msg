// Claude seats on the box, shared by msg-autopilot and the 자가 개선 루프.
//
//   count     headless `claude -p` workers really working: a grader call (no tools, no session), a stopped or zombie
//             process, and a worker whose own REPORT.md (STATUS line, written after it started) has sat 30+ min do not
//             hold a seat — the finished/dead job's slot comes back.
//   priority  오너 체감 장애 (0) > 출하 대기 (1) > 수리 (2) > 신규 (3). Work that could not start waits in
//             ~/.msg/seats/queue.json; a lower class does not take a seat while a higher one waits.
//   overflow  Claude full → code goes to Codex, ops/research to Hermes (they share the OpenAI quota), when that is free.
import fs from 'node:fs/promises';
import path from 'node:path';

export type SeatPrio = 0 | 1 | 2 | 3;
export const SEAT_PRIO_LABEL: Record<SeatPrio, string> = { 0: '오너 체감 장애', 1: '출하 대기', 2: '수리', 3: '신규' };
/** A worker whose REPORT has been final this long is finished, whatever its process does. */
export const SEAT_REPORTED_MS = 30 * 60_000;
/** A queued entry nobody re-asked for this long is dropped (autopilot re-asks every tick, 10 min). */
export const SEAT_QUEUE_TTL_MS = 30 * 60_000;

const OUTAGE = /장애|다운|\bdown\b|응답 없음|접속 (?:불가|안 ?됨)|5\d\d\b|오너 체감|안 ?열림|빈 화면|크래시|crash/i;

/** The class of a piece of work from what it is (`ship` = a done branch waiting to merge, `new` = a next job). */
export function seatPrio(o: { kind: 'ship' | 'repair' | 'new'; text?: string }): SeatPrio {
  if (o.kind !== 'new' && OUTAGE.test(o.text ?? '')) return 0;
  return o.kind === 'ship' ? 1 : o.kind === 'repair' ? 2 : 3;
}

export interface SeatProc { pid: number; argv: string[]; state: string; cwd: string | null; startMs: number | null }
export interface SeatCount { busy: number; reclaimed: { pid: number; why: string }[] }

const STATUS_LINE = /^[\s>*_`#-]*STATUS:\s*\S/m;

/** Which of the box's `claude -p` processes hold a seat (pure, given the processes and a REPORT reader). */
export async function countSeats(procs: SeatProc[], report: (cwd: string) => Promise<{ text: string; mtimeMs: number } | null>, now: number): Promise<SeatCount> {
  let busy = 0;
  const reclaimed: SeatCount['reclaimed'] = [];
  for (const p of procs) {
    const bin = p.argv[0] ?? '';
    if (!(bin === 'claude' || bin.endsWith('/claude')) || p.argv[1] !== '-p') continue;
    if (p.argv.includes('--no-session-persistence') && p.argv.includes('--tools')) continue; // a grader call
    if (/^[TtZX]/.test(p.state)) { reclaimed.push({ pid: p.pid, why: p.state.startsWith('Z') ? '좀비' : '멈춘 프로세스' }); continue; }
    const rep = p.cwd ? await report(p.cwd).catch(() => null) : null;
    if (rep && STATUS_LINE.test(rep.text) && (p.startMs === null || rep.mtimeMs > p.startMs) && now - rep.mtimeMs >= SEAT_REPORTED_MS) {
      reclaimed.push({ pid: p.pid, why: `REPORT 끝난 지 ${Math.round((now - rep.mtimeMs) / 60_000)}분` });
      continue;
    }
    busy++;
  }
  return { busy, reclaimed };
}

const bootMs = async (): Promise<number | null> => {
  const m = /^btime (\d+)/m.exec(await fs.readFile('/proc/stat', 'utf8').catch(() => ''));
  return m ? Number(m[1]) * 1000 : null;
};

/** The live reading from /proc. */
export async function liveSeats(now = Date.now()): Promise<SeatCount> {
  const boot = await bootMs();
  const procs: SeatProc[] = [];
  for (const d of await fs.readdir('/proc').catch(() => [] as string[])) {
    if (!/^\d+$/.test(d)) continue;
    const argv = (await fs.readFile(`/proc/${d}/cmdline`, 'utf8').catch(() => '')).split('\0');
    if (!(argv[0] === 'claude' || argv[0]?.endsWith('/claude')) || argv[1] !== '-p') continue;
    const stat = await fs.readFile(`/proc/${d}/stat`, 'utf8').catch(() => '');
    const after = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const ticks = Number(after[19]);
    procs.push({ pid: Number(d), argv, state: after[0] ?? '', cwd: await fs.readlink(`/proc/${d}/cwd`).catch(() => null), startMs: boot !== null && Number.isFinite(ticks) ? boot + (ticks / 100) * 1000 : null });
  }
  return countSeats(procs, async (cwd) => {
    const f = path.join(cwd, 'REPORT.md');
    const [text, st] = await Promise.all([fs.readFile(f, 'utf8'), fs.stat(f)]);
    return { text: text.slice(-4096), mtimeMs: st.mtimeMs };
  }, now);
}

export interface SeatWait { key: string; prio: SeatPrio; title: string; by: string; since: string; at: string }

export function seatPaths(root: string) { return { dir: path.join(root, 'seats'), queue: path.join(root, 'seats', 'queue.json') }; }

/** The waiting queue (~/.msg/seats/queue.json): best class first, then oldest. */
export function createSeatQueue(o: { root: string; now?: () => number }) {
  const p = seatPaths(o.root);
  const now = o.now ?? Date.now;
  const read = async (): Promise<SeatWait[]> => {
    try {
      const v = JSON.parse(await fs.readFile(p.queue, 'utf8')) as unknown;
      return (Array.isArray(v) ? v : []).filter((w): w is SeatWait => !!w && typeof w === 'object' && typeof (w as SeatWait).key === 'string' && [0, 1, 2, 3].includes((w as SeatWait).prio))
        .filter((w) => now() - Date.parse(w.at) < SEAT_QUEUE_TTL_MS);
    } catch { return []; }
  };
  const write = async (ws: SeatWait[]) => {
    await fs.mkdir(p.dir, { recursive: true, mode: 0o700 });
    const tmp = `${p.queue}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(ws, null, 2) + '\n', { mode: 0o600 });
    await fs.rename(tmp, p.queue);
  };
  const order = (ws: SeatWait[]) => [...ws].sort((a, b) => a.prio - b.prio || a.since.localeCompare(b.since));
  return {
    paths: p,
    list: async () => order(await read()),
    /** Still waiting: keeps its first `since`, refreshes `at`. */
    async wait(w: Omit<SeatWait, 'since' | 'at'>): Promise<number> {
      const ws = await read();
      const at = new Date(now()).toISOString();
      const prev = ws.find((x) => x.key === w.key);
      const next = [...ws.filter((x) => x.key !== w.key), { ...w, since: prev?.since ?? at, at }];
      await write(next);
      return order(next).findIndex((x) => x.key === w.key) + 1;
    },
    async done(key: string): Promise<void> { const ws = await read(); if (ws.some((x) => x.key === key)) await write(ws.filter((x) => x.key !== key)); },
    /** Entries of a better class than `prio` (they go first). */
    async ahead(prio: SeatPrio, key?: string): Promise<SeatWait[]> { return order(await read()).filter((x) => x.prio < prio && x.key !== key); },
  };
}

export type SeatQueue = ReturnType<typeof createSeatQueue>;

/** Where work goes when Claude has no seat: code → Codex, ops/research → Hermes; null = wait (the OpenAI quota is spent). */
export function overflowEngine(o: { code: boolean; openAiLimited: boolean }): 'codex' | 'hermes' | null {
  if (o.openAiLimited) return null;
  return o.code ? 'codex' : 'hermes';
}
