// Snapshot for scripts/infra-preview.ts: the real hub state (read-only GET of the controls state over ~/.msg and ~) with the
// bot-audit list taken from a dry-run JSON instead of ~/.msg, so a preview never needs a write there.
//
//   tsx scripts/botaudit-snapshot.ts <bot-audit.json> <out.json>
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApprovals } from '../src/server/hub/controls/approvals';
import { createControls } from '../src/server/hub/controls/http';
import { createBotTasks, createJobs } from '../src/server/hub/controls/jobs';
import { HUB_MODE_IDS } from '../src/shared/hub-types';

const [auditFile, outFile] = process.argv.slice(2);
if (!auditFile || !outFile) { console.error('usage: botaudit-snapshot <bot-audit.json> <out.json>'); process.exit(2); }
const home = os.homedir();
const root = path.join(home, '.msg');
const controls = createControls({
  root, home, token: 'p'.repeat(64), modes: HUB_MODE_IDS, seats: () => [],
  approvals: createApprovals({ root }), tasks: createBotTasks({ root }), jobs: createJobs({ home, secrets: [], spawnDetached: async () => { throw new Error('preview: no spawn'); } }),
  branchHead: async () => null,
});
const ctl = (await controls.state()) as unknown as Record<string, unknown>;
const botAudit = JSON.parse(await fs.readFile(auditFile, 'utf8')) as unknown;
await fs.writeFile(outFile, JSON.stringify({ status: { host: 'preview', generated_at: new Date().toISOString(), modes: [] }, ctl: { ...ctl, botAudit }, runs: [], org: null }));
console.log(`snapshot → ${outFile}`);
process.exit(0);
