// regrade-replay — measure a grader change without touching the live loop: grade finished runs again with the code in THIS checkout,
// into a scratch dir (no ~/.msg/loop/verdicts.jsonl row, no ~/msg-org grades row, no goal tick, no stall change), and print before → after.
//   tsx scripts/regrade-replay.ts --fails 40 --passes 10 --days 3 [--concurrency 2] [--out file.jsonl]
// Env MSG_GRADER_SKIP_SEATS=b skips a spent seat (verify.ts graderSeats).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createJobs } from '../src/server/hub/controls/jobs';
import { createVerify, liveJudges, type Verdict } from '../src/server/hub/controls/verify';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1]! : d; };
const NF = Number(arg('fails', '40')), NP = Number(arg('passes', '10')), DAYS = Number(arg('days', '3')), CONC = Number(arg('concurrency', '2'));
const out = arg('out', path.join(os.tmpdir(), 'regrade-replay.jsonl'));
const home = os.homedir();
const jobs = createJobs({ home, lessons: async () => '', route: undefined as never });
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'regrade-replay-'));
const verify = createVerify({ home, dir: scratch, orgGrades: null, judges: liveJudges(home) });

const lines = (await fs.readFile(path.join(home, '.msg/loop/verdicts.jsonl'), 'utf8')).split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l) as Verdict]; } catch { return []; } });
const since = Date.now() - DAYS * 86400_000;
const latest = new Map<string, Verdict>();
for (const v of lines) if (Date.parse(v.ts) >= since && !v.grader.startsWith('cache')) latest.set(`${v.run}#${v.attempt}`, v);
const all = [...latest.values()].reverse();
// spread the fails over the tabs so one tab does not decide it
const byTab = new Map<string, Verdict[]>();
for (const v of all.filter((x) => !x.pass)) (byTab.get(v.tab ?? '?') ?? byTab.set(v.tab ?? '?', []).get(v.tab ?? '?')!).push(v);
const fails: Verdict[] = [];
for (let i = 0; fails.length < NF && [...byTab.values()].some((a) => a[i]); i++) for (const a of byTab.values()) if (a[i] && fails.length < NF) fails.push(a[i]!);
const passes = all.filter((x) => x.pass).slice(0, NP);
const pick = [...fails.map((v) => ({ v, group: 'fail' })), ...passes.map((v) => ({ v, group: 'pass' }))];
console.log(`replay: ${fails.length} fails + ${passes.length} passes from the last ${DAYS} days → ${out}`);

let next = 0;
async function worker() {
  for (;;) {
    const i = next++; const p = pick[i]; if (!p) return;
    const { v, group } = p;
    const row: Record<string, unknown> = { run: v.run, tab: v.tab, group, before: { grader: v.grader, score: v.score, pass: v.pass, floor: v.floor } };
    try {
      const r = await jobs.get!(v.run);
      if (!r || !r.hasReport || r.alive || r.working) row.skip = 'no report / still running';
      else {
        const a = await verify.grade(r, v.attempt, { fresh: true });
        row.after = a ? { grader: a.grader, score: a.score, pass: a.pass, floor: a.floor, issue: a.issues[0]?.slice(0, 120) } : null;
      }
    } catch (e) { row.error = String(e).slice(0, 160); }
    await fs.appendFile(out, JSON.stringify(row) + '\n');
    console.log(`${i + 1}/${pick.length} ${v.run} ${group} ${v.score}${v.pass ? 'P' : 'F'} → ${(row.after as { score?: number; pass?: boolean } | null)?.score ?? row.skip ?? row.error ?? 'null'}`);
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
console.log('done');
