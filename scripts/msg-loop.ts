// msg-loop — one tick of the 자가 개선 루프 (src/server/hub/controls/loop.ts), for the systemd --user timer.
//
//   tsx scripts/msg-loop.ts tick      → one decision (at most one launch), printed and appended to ~/.msg/loop/decisions.jsonl
//   tsx scripts/msg-loop.ts status    → switch, today's count, last decision, stalled chains
//   tsx scripts/msg-loop.ts on|off    → the switch (the hub's 켜기/끄기 does the same)
//   tsx scripts/msg-loop.ts kill      → writes ~/.msg/loop/KILL and SIGTERMs running loop jobs. Undo: rm ~/.msg/loop/KILL by hand.
//   tsx scripts/msg-loop.ts lesson "x" ["why"] → appends a lesson; the newest lessons go into every next brief
//   tsx scripts/msg-loop.ts metrics   → where the per-job metrics are (~/.msg/loop/metrics.jsonl)
//   tsx scripts/msg-loop.ts summary [YYYY-MM-DD] → writes the day's 하루 요약 into ~/wiki/log/rsi/<day>.md now
//   tsx scripts/msg-loop.ts regrade <root> [jobs:<run>] → the 개요's 다시 채점 button without the hub (same state.lock, same
//                                       refusals): for a 검증 미달 stall after a grader fix, while the hub is slow or down
//   tsx scripts/msg-loop.ts regrade-run jobs:<run> [<goal file> "<item>"] → any finished run graded again with the code now
//                                       (a pass the old grader gave wrongly); a miss unticks its goal item
//
// Each tick: grade what ended (another seat) → send back below 70 (≤2) or continue → log the cycle in ~/wiki/log/rsi.
// ~/.msg/loop/KILL or ~/.msg-autopilot.stop stops it.
//
// Off by default: a tick with the switch off does nothing and writes nothing.
import os from 'node:os';
import path from 'node:path';
import { createApprovals } from '../src/server/hub/controls/approvals';
import { createJobs } from '../src/server/hub/controls/jobs';
import { decisionText } from '../src/server/hub/controls/loop';
import { createBossLive, createLearnLive, createLoopLive, createRouterLive } from '../src/server/hub/controls/loop-live';
import type { LessonContext } from '../src/server/hub/controls/lesson-pick';

const home = os.homedir();
const root = path.join(home, '.msg');
const approvals = createApprovals({ root });
const learn = createLearnLive({ home, root, approvals });
// every brief carries the owner's lessons and the boss's open checks; the router (Sonnet only when unsure) picks the engine
const router = createRouterLive({ home, root });
let boss: ReturnType<typeof createBossLive> | null = null;
const lessons = async (ctx?: LessonContext) => [ctx ? await learn.lessonBrief(ctx) : await learn.lessonLines(), boss ? await boss.checksSection().catch(() => '') : ''].filter(Boolean).join('\n\n');
const jobs = createJobs({ home, lessons, route: (i) => router.quick(i) });
boss = createBossLive({ home, root, jobs, approvals });
const loop = createLoopLive({ home, root, jobs, approvals, router, boss });

const cmd = process.argv[2] ?? 'status';
if (cmd === 'tick') {
  const ds = await loop.tick();
  for (const d of ds) console.log(`${d.ts} ${d.act}${d.run ? ` ${d.run}` : ''} — ${decisionText(d)}`);
  if (!ds.length) console.log('loop off: nothing to do');
} else if (cmd === 'status') {
  console.log(JSON.stringify(await loop.status(await jobs.list()), null, 2));
} else if (cmd === 'on' || cmd === 'off') {
  const c = await loop.setEnabled(cmd === 'on');
  console.log(`loop ${c.enabled ? 'on' : 'off'} (daily ${c.dailyCap}, chain ${c.chainCap}, Codex at weekly ${c.codexAtWeeklyPct}%)`);
} else if (cmd === 'kill') {
  const out = await loop.kill(await jobs.list());
  console.log(`KILL written: ${loop.paths.kill}; stopped ${out.stopped.length ? out.stopped.join(', ') : 'nothing'}`);
} else if (cmd === 'lesson') {
  // a lesson by hand: it goes into every next brief, like an owner rejection
  const l = await learn.addLesson(process.argv[3] ?? '', process.argv[4] ?? '');
  console.log(`lesson added: ${l.title}`);
} else if (cmd === 'summary') {
  console.log(await loop.writeSummary(process.argv[3]) ?? 'no log');
} else if (cmd === 'regrade') {
  const root = (process.argv[3] ?? '').replace(/^stall:/, '');
  if (!root) { console.error('usage: msg-loop regrade <root> [jobs:<run>]'); process.exit(2); }
  try {
    const r = await loop.regrade({ key: `stall:${root}`, runId: process.argv[4] ?? null });
    console.log(JSON.stringify(r));
  } catch (err) {
    console.log(JSON.stringify({ refused: (err as Error).message, status: (err as { status?: number }).status ?? null }));
    process.exitCode = 1;
  }
} else if (cmd === 'regrade-run') {
  const id = process.argv[3] ?? '';
  if (!id) { console.error('usage: msg-loop regrade-run jobs:<run> [<goal file> "<item>"]'); process.exit(2); }
  const item = process.argv[4] && process.argv[5] ? { file: path.resolve(process.argv[4]), text: process.argv[5] } : null;
  try {
    console.log(JSON.stringify(await loop.regradeRun(id, item)));
  } catch (err) {
    console.log(JSON.stringify({ refused: (err as Error).message, status: (err as { status?: number }).status ?? null }));
    process.exitCode = 1;
  }
} else if (cmd === 'metrics') {
  console.log(learn.paths.metrics);
} else {
  console.error('usage: msg-loop tick|status|on|off|kill|lesson "<what not to do>" ["<why>"]|metrics|summary [day]|regrade <root> [jobs:<run>]|regrade-run jobs:<run> [<goal file> "<item>"]');
  process.exit(2);
}
