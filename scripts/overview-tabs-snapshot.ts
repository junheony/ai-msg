/**
 * 개요 「탭별 지금 하는 일」 preview: a read-only snapshot of the live feeds the 개요 reads, built with the server's own
 * collectors against the real ~/.msg, ~/jobs and ~/.local/state files. Nothing is written but the snapshot itself.
 *
 *   npx tsx scripts/overview-tabs-snapshot.ts [out.json]
 *
 * - HTTP: GET only, and only to the ports the brief allows (8771/8783/8792/8793/8830). A mode whose collector needs any
 *   other port is taken from the server's own last-pass record (hub-history.json: the 주의 it had open), marked `_from`.
 * - No exec (no ssh/psql/sqlite), no usage-deck call (seat use stays empty), no approvals service (its list can expire
 *   cards — a write): pending requests are parsed straight from their files.
 * - Secret-looking strings (long hex/base64, tokens, emails) are masked before the file is written.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { collectHubStatus, liveHubDeps } from '../src/server/hub/status';
import { applyHold, openWaits, readHold } from '../src/server/hub/hold';
import { parseHistory } from '../src/server/hub/history';
import { createJobs } from '../src/server/hub/controls/jobs';
import { createLoop } from '../src/server/hub/controls/loop';
import { parseRequest, type ApprovalItem } from '../src/server/hub/controls/approvals';
import { createSettleFacts, settledVerdicts, stillReasons } from '../src/server/hub/controls/approvals-settled';
import { readMarks } from '../src/server/hub/controls/autopilot-marks';
import { readHeld } from '../src/server/hub/controls/approvals-held';
import { engineStates, scanOpenAiLimit } from '../src/server/hub/controls/engines';
import { createOrgService, orgDir } from '../src/server/hub/org';
import type { HubMode, HubModeId, HubStatus } from '../src/shared/hub-types';

const home = os.homedir();
const msgRoot = path.join(home, '.msg');
const out = process.argv[2] ?? path.join(process.cwd(), 'shots-overview-tabs', 'snapshot.json');
const ALLOWED_PORTS = new Set(['8771', '8783', '8792', '8793', '8830']);
const now = Date.now();

const deps = liveHubDeps({ home, host: os.hostname(), self: () => ({ uptimeMs: 0, sessions: null, activeTurns: null }), studioDir: path.join(process.cwd(), 'studio') });
const blocked = new Set<string>();
deps.fetchJson = async (url, timeoutMs) => {
  const u = new URL(url);
  if (u.hostname !== '127.0.0.1' || !ALLOWED_PORTS.has(u.port)) { blocked.add(u.port); throw new Error('snapshot: port not allowed'); }
  const r = await fetch(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};
delete (deps as { exec?: unknown }).exec;

// ── 상태: the collectors, then the modes they could not read from the last live pass's record
const live = await collectHubStatus(deps);
const history = parseHistory(await fs.readFile(path.join(home, '.config', 'deck', 'hub-history.json'), 'utf8').catch(() => null));
const needsOtherPort = (m: HubMode) => m.sources.length > 0 && m.sources.every((s) => !s.ok);
const modes = live.modes.map((m): HubMode & { _from?: string } => {
  if (!needsOtherPort(m) || m.id === 'msg') return m;
  const open = Object.values(history.open).filter((a) => a.mode === m.id);
  const level = open.some((a) => a.level === 'bad') ? 'down' : open.length ? 'warn' : 'ok';
  return {
    id: m.id as HubModeId, name: m.name, state: level, lastActivity: null, metrics: {},
    alerts: open.map((a) => ({ level: a.level, text: a.text })), links: [], sources: [],
    page: { headline: open[0]?.text ?? '', decision: '', kpis: [], sections: [] },
    _from: 'hub-history.json (server last pass; this snapshot may not call its port)',
  };
});
const hold = await readHold(msgRoot);
const status: HubStatus = applyHold({ ...live, modes }, hold);

// ── 작업: ~/jobs, worktrees (read-only list), the loop's own status, org + autopilot
const jobs = createJobs({ home, spawnDetached: async () => { throw new Error('read-only snapshot'); }, kill: () => { throw new Error('read-only snapshot'); } });
const runs = await jobs.list();
const noop = async () => { throw new Error('read-only snapshot'); };
const loop = await createLoop({ root: msgRoot, home, jobs: { list: async () => runs, nextDraft: noop, create: noop, stop: noop } } as never).status(runs).catch((e: unknown) => { console.error('loop', e); return null; });
const org = await createOrgService(orgDir(home), Date.now, path.join(msgRoot, 'autopilot')).get().catch(() => null);

// ── 승인함: the pending files as they are
const pendingDir = path.join(msgRoot, 'approvals', 'pending');
const pending: ApprovalItem[] = [];
for (const f of (await fs.readdir(pendingDir).catch(() => [] as string[])).filter((n) => n.endsWith('.json'))) {
  const raw = await fs.readFile(path.join(pendingDir, f), 'utf8').then((t) => JSON.parse(t) as unknown, () => null);
  const req = parseRequest(raw, f.replace(/\.json$/, ''));
  if (req) pending.push({ ...req, locked: null, hook: false });
}
// the marks the live list carries: msg-autopilot's (approvals.ts), 지난 일 (approvals-settled.ts, read-only facts)
const marks = await readMarks(msgRoot);
for (const a of pending) if (marks.approvals[a.id]) a.autopilot = marks.approvals[a.id];
const facts = await createSettleFacts({ home, root: msgRoot })(pending);
const settled = settledVerdicts(pending, facts);
const still = stillReasons(pending.filter((a) => !settled.has(a.id)), facts);
for (const a of pending) { const v = settled.get(a.id); if (v) a.settled = v; else if (still.has(a.id)) a.still = still.get(a.id)!; }
const held = await readHeld(msgRoot);
const waits = openWaits(hold, new Set(pending.map((p) => p.id)), now);
const engines = engineStates(await scanOpenAiLimit({ home, now: () => now }).catch(() => null), []);

// autopilot's 24h ship record (the same read as http.ts glanceLoop, without the merge-hold files)
let ship: Record<string, { result?: string; why?: string; at?: string }> = {};
try { ship = (JSON.parse(await fs.readFile(path.join(msgRoot, 'autopilot', 'state.json'), 'utf8')) as { ship?: typeof ship }).ship ?? {}; } catch { /* none */ }
const recent = Object.entries(ship).filter(([, v]) => v && now - (Date.parse(v.at ?? '') || 0) < 86_400_000);
const glanceLoop = { merged: recent.filter(([, v]) => v.result === 'merged').map(([b]) => b), blocked: recent.filter(([, v]) => v.result === 'blocked').map(([branch, v]) => ({ branch, why: String(v.why ?? '').slice(0, 200) })), held: [], released: [] };

const ctl = {
  csrf: '', home: '~', lockedLabel: '', lockedModes: [],
  approvals: { pending, decided: [], held }, engines, suggested: 'claude', modes: {}, bots: [],
  loop, waits, glance: { loop: glanceLoop, tgSync: null, health: null },
};

const snapshot = { _note: 'read-only snapshot for the 개요 preview; see scripts/overview-tabs-snapshot.ts', takenAt: new Date(now).toISOString(), blockedPorts: [...blocked].sort(), status, ctl, runs, org };

// mask anything secret-looking before it touches disk
const mask = (s: string): string => s
  .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '•••@•••')
  .replace(/\b(sk|xox[abp]|ghp|gho|github_pat|AKIA)[-_A-Za-z0-9]{8,}/g, '•••')
  .replace(/\b[0-9a-f]{32,}\b/gi, '•••')
  .replace(/\b(?=[A-Za-z0-9+/_]*[A-Z])(?=[A-Za-z0-9+/_]*[a-z])(?=[A-Za-z0-9+/_]*\d)[A-Za-z0-9+/_]{32,}={0,2}/g, '•••')
  .replace(/(token|secret|password|passwd|api[_-]?key)(["'\s:=]+)[^"\s,}]+/gi, '$1$2•••');
const json = JSON.stringify(snapshot, (_k, v: unknown) => (typeof v === 'string' ? mask(v) : v), 2);
await fs.mkdir(path.dirname(out), { recursive: true });
await fs.writeFile(out, json + '\n');
console.log(`snapshot: ${out} · modes ${status.modes.length} · runs ${runs.length} · pending ${pending.length} · waits ${waits.length} · loop ${loop ? 'yes' : 'no'} · org ${org?.linked ? 'linked' : 'no'} · blocked ports ${[...blocked].join(',') || 'none'}`);
