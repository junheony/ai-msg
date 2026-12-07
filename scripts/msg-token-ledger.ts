// msg-token-ledger — 토큰 장부 (src/server/hub/controls/tokenLedger.ts): the last 7 days of ~/jobs by kind · engine · tab.
//
//   tsx scripts/msg-token-ledger.ts            → markdown on stdout
//   tsx scripts/msg-token-ledger.ts <file.md>  → written to <file.md> (nothing under ~/.msg or ~/wiki is touched)
// Reads only; no LLM.
import fs from 'node:fs/promises';
import os from 'node:os';
import { collectLedger, ledgerMarkdown } from '../src/server/hub/controls/tokenLedger';

const facts = await collectLedger(os.homedir());
const md = await ledgerMarkdown(facts, new Date(facts.now + 9 * 3600_000).toISOString().slice(0, 10));
if (process.argv[2]) { await fs.writeFile(process.argv[2], md); console.log(`→ ${process.argv[2]}`); } else console.log(md);
