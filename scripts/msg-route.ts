// msg-route — the router's verdict (src/server/hub/controls/router.ts) on a task, as JSON.
//
//   tsx scripts/msg-route.ts "<title>" ["<text>"]   → a verdict on a typed task
//   tsx scripts/msg-route.ts --file <BRIEF.md>       → on a brief (first heading = title)
//   tsx scripts/msg-route.ts --run <run id>          → on the 다음 작업 draft of a finished run
//   --rules   rules only (no Sonnet call even when unsure)
//
// Every verdict is appended to ~/.msg/router/verdicts.jsonl.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createJobs } from '../src/server/hub/controls/jobs';
import { createRouterLive } from '../src/server/hub/controls/loop-live';
import { routeLine, type RouteInput } from '../src/server/hub/controls/router';

const home = os.homedir();
const root = path.join(home, '.msg');
const args = process.argv.slice(2);
const rules = args.includes('--rules');
const rest = args.filter((a) => a !== '--rules');
const router = createRouterLive({ home, root, judge: !rules });

let input: RouteInput;
if (rest[0] === '--file') {
  const t = await fs.readFile(rest[1] ?? '', 'utf8');
  input = { title: (/^#\s+(.+)$/m.exec(t)?.[1] ?? path.basename(rest[1] ?? '')).trim(), text: t, cwd: path.dirname(path.resolve(rest[1] ?? '.')) };
} else if (rest[0] === '--run') {
  const jobs = createJobs({ home, route: (i) => router.quick(i) });
  const d = await jobs.nextDraft(rest[1] ?? '');
  if (!d) { console.error(`no draft for run ${rest[1]}`); process.exit(2); }
  input = { title: d.title, text: d.items.join('\n'), cwd: d.cwd };
} else if (rest[0]) {
  input = { title: rest[0], text: rest[1] ?? '' };
} else {
  console.error('usage: msg-route "<title>" ["<text>"] | --file BRIEF.md | --run <id> [--rules]');
  process.exit(2);
}
const v = await router.route(input);
console.log(JSON.stringify(v, null, 2));
console.error(routeLine(v));
