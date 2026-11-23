// msg-autopilot — one pass of src/server/hub/controls/autopilot.ts, for the systemd --user timer (every 10 minutes).
//
//   tsx scripts/msg-autopilot.ts run      → one tick: stop leftovers, resume stalls, ship DONE ai-msg branches, fix jobs
//   tsx scripts/msg-autopilot.ts dry      → the same decisions printed, nothing changed
//   tsx scripts/msg-autopilot.ts status   → today's count, chains, ship attempts, fix jobs, the kill switch, the 24h loop numbers
//   tsx scripts/msg-autopilot.ts tidy [--dry]  → 정하실 일 cards the disk already answers → superseded/ (state only, restorable)
//
// The unit wraps `run` in `flock -n ~/.msg/autopilot/lock`, so two ticks never overlap.
// Kill switch: touch ~/.msg-autopilot.stop (rm it by hand to resume).
import os from 'node:os';
import path from 'node:path';
import { createApprovals } from '../src/server/hub/controls/approvals';
import { createAutopilot } from '../src/server/hub/controls/autopilot';
import { liveDeployQueue } from '../src/server/hub/controls/deployQueue';
import { createJobs } from '../src/server/hub/controls/jobs';
import { createLearnLive, createRouterLive, livePickVerbose } from '../src/server/hub/controls/loop-live';

const home = os.homedir();
const root = path.join(home, '.msg');
const approvals = createApprovals({ root });
const learn = createLearnLive({ home, root, approvals });
// rules only (no Sonnet judge call per launch): the timer must stay cheap
const router = createRouterLive({ home, root, judge: false });
const jobs = createJobs({ home, lessons: (ctx) => (ctx ? learn.lessonBrief(ctx) : learn.lessonLines()), route: (i) => router.quick(i) });
const ap = createAutopilot({ home, root, jobs, approvals, route: (i) => router.quick(i), pick: livePickVerbose(home), deploy: liveDeployQueue(root) });

const cmd = process.argv[2] ?? 'status';
if (cmd === 'run' || cmd === 'dry') {
  const acts = await ap.tick({ dry: cmd === 'dry' });
  for (const a of acts) console.log(`${a.ok ? 'ok ' : '-- '} [${a.cls}] ${a.item} · ${a.act} → ${a.result}`);
  if (!acts.length) console.log('nothing to do');
} else if (cmd === 'tidy') {
  const t = await ap.tidy({ dry: process.argv.includes('--dry') });
  for (const c of t.closed) console.log(`closed ${c.id} · ${c.reason} · ${c.title.slice(0, 80)}`);
  console.log(`closed ${t.closed.length} · kept ${t.kept.length}`);
  for (const k of t.kept) console.log(`kept   ${k.id} · ${k.title.slice(0, 90)}`);
} else if (cmd === 'status') {
  console.log(JSON.stringify(await ap.status(), null, 2));
} else {
  console.error('usage: msg-autopilot run|dry|status|tidy [--dry]');
  process.exit(2);
}
