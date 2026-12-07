// msg-token-ledger — 토큰 장부 (src/server/hub/controls/tokenLedger.ts): the last 7 days of ~/jobs by kind · engine · tab.
//
//   tsx scripts/msg-token-ledger.ts            → markdown on stdout
//   tsx scripts/msg-token-ledger.ts <file.md>  → written to <file.md> (nothing under ~/.msg or ~/wiki is touched)
// Reads only; no LLM. The 로컬 LLM section reads ~/.msg/local-llm/calls.jsonl.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readLocalStats } from '../src/server/hub/controls/localLlm';
import { collectLedger, ledgerMarkdown } from '../src/server/hub/controls/tokenLedger';

const facts = await collectLedger(os.homedir());
const local = await readLocalStats(path.join(os.homedir(), '.msg'), 7, facts.now).catch(() => null);
const md = await ledgerMarkdown(facts, new Date(facts.now + 9 * 3600_000).toISOString().slice(0, 10), local);
if (process.argv[2]) { await fs.writeFile(process.argv[2], md); console.log(`→ ${process.argv[2]}`); } else console.log(md);
