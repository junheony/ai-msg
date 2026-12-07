// msg-bot-audit — 주간 봇 감사 (src/server/hub/controls/botAudit.ts). No model calls, nothing applied.
//
//   tsx scripts/msg-bot-audit.ts dry [out.md|out.json] [top]  → markdown (or the hub's JSON) to the file, else stdout; writes nothing under ~/.msg or ~/wiki
//   tsx scripts/msg-bot-audit.ts run                 → also ~/.msg/usage-audit/bot-audit.json for the hub (called by msg-usage-audit)
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { botAuditMarkdown, botFindings, collectBotFacts } from '../src/server/hub/controls/botAudit';
import { botAuditPath, writeBotAudit } from '../src/server/hub/controls/botAuditStore';

const home = os.homedir();
const cmd = process.argv[2] ?? 'dry';
if (cmd !== 'run' && cmd !== 'dry') { console.error('usage: msg-bot-audit run|dry [out.md] [top]'); process.exit(2); }
const now = Date.now();
const items = botFindings(await collectBotFacts(home, now));
const day = new Date(now + 9 * 3600_000).toISOString().slice(0, 10);
if (cmd === 'dry') {
  const out = process.argv[3];
  if (out?.endsWith('.json')) await fs.writeFile(out, JSON.stringify({ at: new Date(now).toISOString(), items }, null, 2) + '\n');
  else {
    const md = botAuditMarkdown(items, day, Number(process.argv[4]) || items.length);
    if (out) await fs.writeFile(out, md); else console.log(md);
  }
} else {
  await writeBotAudit(home, path.join(home, '.msg'), now);
  console.log(`봇 감사 ${day.slice(5)}: ${items.length}건 → ${botAuditPath(path.join(home, '.msg'))}`);
}
