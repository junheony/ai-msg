// msg-loop — one tick of the 자가 개선 루프 (src/server/hub/controls/loop.ts), for the systemd --user timer.
//
//   tsx scripts/msg-loop.ts tick      → one decision (at most one launch), printed and appended to ~/.msg/loop/decisions.jsonl
//   tsx scripts/msg-loop.ts status    → switch, today's count, last decision, stalled chains
//   tsx scripts/msg-loop.ts on|off    → the switch (the hub's 켜기/끄기 does the same)
//   tsx scripts/msg-loop.ts kill      → writes ~/.msg/loop/KILL and SIGTERMs running loop jobs. Undo: rm ~/.msg/loop/KILL by hand.
//
// Off by default: a tick with the switch off does nothing and writes nothing.
import os from 'node:os';
import path from 'node:path';
import { createApprovals } from '../src/server/hub/controls/approvals';
import { createJobs } from '../src/server/hub/controls/jobs';
import { decisionText } from '../src/server/hub/controls/loop';
import { createLoopLive } from '../src/server/hub/controls/loop-live';

const home = os.homedir();
const root = path.join(home, '.msg');
const jobs = createJobs({ home });
const loop = createLoopLive({ home, root, jobs, approvals: createApprovals({ root }) });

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
} else {
  console.error('usage: msg-loop tick|status|on|off|kill');
  process.exit(2);
}
