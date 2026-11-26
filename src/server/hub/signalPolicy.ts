/**
 * TR-3 signal policy (2026-11-25, Trading Room scorecard): a small JSON switchboard read at runtime (mtime-cached), so a
 * signal family can be paused or resumed without a rebuild. File: $MSG_SIGNAL_POLICY or ~/.config/deck/signal-policy.json.
 * Missing file = every signal on (the old behaviour). A file that fails to parse keeps the last good policy.
 *   { "proposals5m": { "allow": ["SHORT:sweep_reclaim", "SHORT:retest_reject"] }, "entry4h": { "allowDirs": ["SHORT"] } }
 * It also appends 플로우 감시 events to ~/.local/state/ai-msg/flow-events.jsonl (capped at 50 MB) so they can be scored.
 */
import { appendFileSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

interface SignalPolicy { proposals5m?: { allow?: unknown }; entry4h?: { allowDirs?: unknown } }
const FILE = process.env.MSG_SIGNAL_POLICY || path.join(os.homedir(), ".config", "deck", "signal-policy.json");
let cache: { m: number; pol: SignalPolicy | null } = { m: -2, pol: null };

export function signalPolicy(): SignalPolicy | null {
  let m = -1;
  try { m = statSync(FILE).mtimeMs; } catch { cache = { m: -1, pol: null }; return null; }
  if (m !== cache.m) { try { cache = { m, pol: JSON.parse(readFileSync(FILE, "utf8")) as SignalPolicy }; } catch { cache.m = m; } }
  return cache.pol;
}
export function allowProposal(dir: string, kind: string): boolean { const a = signalPolicy()?.proposals5m?.allow; return !Array.isArray(a) || a.includes(`${dir}:${kind}`); }
export function allowEntry4h(dir: string): boolean { const a = signalPolicy()?.entry4h?.allowDirs; return !Array.isArray(a) || a.includes(dir); }
export function logFlowEvent(e: object): void {
  if (process.env.VITEST) return; // tests must not write the real log
  try {
    const f = path.join(os.homedir(), ".local", "state", "ai-msg", "flow-events.jsonl");
    let sz = 0; try { sz = statSync(f).size; } catch { /* new file */ }
    if (sz < 5e7) appendFileSync(f, JSON.stringify({ v: 1, loggedAt: Date.now(), ...e }) + "\n", { mode: 0o600 });
  } catch { /* logging never breaks the watch */ }
}
