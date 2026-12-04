/**
 * RiseX OPS preview data: runs the real collectOps against this machine (GET-only, journalctl/systemctl read-only) and
 * writes the OPS mode JSON. Usage: tsx scripts/qa/risex-ops-snapshot.ts <out.json>
 */
import fs from "node:fs/promises";
import os from "node:os";
import { liveHubDeps } from "../../src/server/hub/status";
import { collectOps } from "../../src/server/hub/ops";

const out = process.argv[2];
if (!out) throw new Error("usage: risex-ops-snapshot.ts <out.json>");
const deps = liveHubDeps({ home: os.homedir(), host: os.hostname(), self: () => ({ uptimeMs: 0, sessions: 0, activeTurns: 0 }) });
const t0 = Date.now();
let mode = await collectOps(deps);
if (process.env.WAIT !== "0") { await new Promise((r) => setTimeout(r, 25_000)); mode = await collectOps(deps); }
await fs.writeFile(out, JSON.stringify({ at: new Date().toISOString(), ms: Date.now() - t0, mode }, null, 2));
console.log("ok", out, mode.page?.headline);
process.exit(0);
