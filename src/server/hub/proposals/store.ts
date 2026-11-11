/**
 * Files of the proposal feature — all new, none of them the ledger or the paper book. Logs are append-only JSON lines
 * (mode 0600, one write per line); the live state and the rule registry are small atomic JSON files (0600). The daily
 * review (a separate process, systemd user timer) and the server share them: the review only appends to improvement.jsonl
 * and rewrites rule-versions.json; the server only appends to proposals.jsonl and rewrites proposals-live.json.
 */
import { appendFile, chmod, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Proposal, RuleVersion, VersionRegistry } from '../../../shared/proposal-types';
import { DEFAULT_PARAMS } from './rules';

export const FILES = { events: 'proposals.jsonl', trials: 'improvement.jsonl', versions: 'rule-versions.json', live: 'proposals-live.json' } as const;
export interface LiveState { active: Proposal[]; recent: Proposal[]; /** `SYM:DIR` → ms the last one closed (cooldown). */ cool: Record<string, number>; cursor: number }
export type TrialDecision = 'adopt' | 'reject' | 'hold';
export interface TrialLine { t: number; type: 'review' | 'trial' | 'seed' | 'adopt'; decision?: TrialDecision; label: string; reason: string; data?: Record<string, unknown> }

export const seedRegistry = (now: number): VersionRegistry => ({
  current: 1,
  versions: [{ ver: 1, createdAt: now, parent: null, params: { ...DEFAULT_PARAMS }, note: 'v1 — aria-watch 규칙(손절 max(0.8%, 0.6×ATR), 상한 2.5%, T1≥1.2R, 쿨다운·촙·플로우/OI 합의)', evidence: null }],
});

export function createProposalStore(dir: string) {
  const f = (name: string) => path.join(dir, name);
  const ensure = () => mkdir(dir, { recursive: true, mode: 0o700 });
  const atomic = async (target: string, body: string) => {
    await ensure();
    const tmp = `${target}.${process.pid}.tmp`;
    await writeFile(tmp, body, { mode: 0o600 });
    await rename(tmp, target);
  };
  const readJson = <T>(file: string): Promise<T | null> => readFile(file, 'utf8').then((t) => JSON.parse(t) as T).catch(() => null);
  async function appendLine(file: string, obj: unknown): Promise<void> {
    await ensure();
    await appendFile(file, `${JSON.stringify(obj)}\n`, { mode: 0o600 });
    await chmod(file, 0o600).catch(() => undefined);
  }
  async function readLines<T>(file: string, limit = 0): Promise<T[]> {
    const text = await readFile(file, 'utf8').catch(() => '');
    const out: T[] = [];
    for (const line of text.split('\n')) { if (!line) continue; try { out.push(JSON.parse(line) as T); } catch { /* a torn last line is skipped */ } }
    return limit > 0 ? out.slice(-limit) : out;
  }
  return {
    dir,
    appendEvent: (type: 'frozen' | 'fired' | 'closed', p: Proposal, at: number) => appendLine(f(FILES.events), { t: at, type, p }),
    events: <T = { t: number; type: string; p: Proposal }>(limit = 0) => readLines<T>(f(FILES.events), limit),
    appendTrial: (line: TrialLine) => appendLine(f(FILES.trials), line),
    trials: (limit = 0) => readLines<TrialLine>(f(FILES.trials), limit),
    async loadVersions(now: number): Promise<VersionRegistry> {
      const r = await readJson<VersionRegistry>(f(FILES.versions));
      if (r && Array.isArray(r.versions) && r.versions.length) return r;
      const seed = seedRegistry(now);
      await atomic(f(FILES.versions), JSON.stringify(seed, null, 2));
      return seed;
    },
    saveVersions: (r: VersionRegistry) => atomic(f(FILES.versions), JSON.stringify(r, null, 2)),
    async versionsMtime(): Promise<number> { return (await stat(f(FILES.versions)).catch(() => null))?.mtimeMs ?? 0; },
    async loadLive(): Promise<LiveState> {
      const s = await readJson<LiveState>(f(FILES.live));
      return { active: s?.active ?? [], recent: s?.recent ?? [], cool: s?.cool ?? {}, cursor: Number.isInteger(s?.cursor) ? s!.cursor : 0 };
    },
    saveLive: (s: LiveState) => atomic(f(FILES.live), JSON.stringify(s)),
  };
}
export type ProposalStore = ReturnType<typeof createProposalStore>;

export const currentVersion = (r: VersionRegistry): RuleVersion => r.versions.find((v) => v.ver === r.current) ?? r.versions[r.versions.length - 1]!;
