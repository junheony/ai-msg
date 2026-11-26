/**
 * The engines 다음 작업 can launch, their command lines, and their quota state. Codex and Hermes share one OpenAI
 * quota: when a recent job log says "hit your usage limit … try again at <time>", both are greyed out until then and
 * Claude is suggested. Claude's state comes from the deck usage snapshot (per seat: 5h / weekly).
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { FABLE_MAX_PCT, MODEL_ARG } from '../../routing/ModelPolicy';

export const ENGINES = ['claude', 'codex', 'hermes'] as const;
export type EngineId = (typeof ENGINES)[number];
/** The Claude model aliases the router may ask for (`claude --model <alias>`); none = the account's default. */
export const CLAUDE_MODELS = ['sonnet', 'opus', 'fable'] as const;
export type ClaudeModel = (typeof CLAUDE_MODELS)[number];
export const isClaudeModel = (v: unknown): v is ClaudeModel => typeof v === 'string' && (CLAUDE_MODELS as readonly string[]).includes(v);
export const isEngine = (v: unknown): v is EngineId => typeof v === 'string' && (ENGINES as readonly string[]).includes(v);

export const CLAUDE_ACCOUNTS: Record<'a' | 'b' | 'c', string> = { a: '.claude', b: '.claude-b', c: '.claude-c' };
export type ClaudeAccount = keyof typeof CLAUDE_ACCOUNTS;
export const isClaudeAccount = (v: string): v is ClaudeAccount => v === 'a' || v === 'b' || v === 'c';

/**
 * Claude accounts no automatic job may use: c was cancelled (2026-11-22 past due → 해지). claude-pick only skipped it while
 * its usage card was stale, and its exit 3 prints an excluded account anyway, so every pick passes `--exclude` and the
 * result is checked again (`usableAccount`). `MSG_CLAUDE_RETIRED=c,b` overrides; an empty value retires none.
 */
export function retiredClaude(env: NodeJS.ProcessEnv = process.env): ClaudeAccount[] {
  const raw = env.MSG_CLAUDE_RETIRED ?? 'c';
  return [...new Set(raw.split(/[\s,]+/).filter(isClaudeAccount))];
}

/** claude-pick's argv for an automatic job: the protected account last, the retired ones and `exclude` never. */
export function pickArgv(o: { exclude?: string[]; verbose?: boolean; env?: NodeJS.ProcessEnv } = {}): string[] {
  const ex = [...new Set([...retiredClaude(o.env), ...(o.exclude ?? []).filter(isClaudeAccount)])].sort();
  return ['--allow-protected-last', ...(ex.length ? ['--exclude', ex.join(',')] : []), ...(o.verbose ? ['--verbose'] : [])];
}

/** The account a job may run on: claude-pick's answer unless it is retired or excluded, else the first other usable one (b, then a). */
export function usableAccount(picked: string, o: { exclude?: string[]; env?: NodeJS.ProcessEnv } = {}): ClaudeAccount | null {
  const no = new Set<string>([...retiredClaude(o.env), ...(o.exclude ?? [])]);
  if (isClaudeAccount(picked) && !no.has(picked)) return picked;
  return (['b', 'a'] as const).find((a) => !no.has(a)) ?? null;
}

/**
 * Model tiers (owner, 2026-11-10 21:35: "쓸데없는 작업은 페이블 시키지마"). Every hub launch is Opus (owner, 2026-11-26: "당연히 오푸스" — was Sonnet) unless the brief or
 * the owner names a model (`explicitModel`); Fable 5.2 only for the owner's own core product/code work (`-m fable`).
 * `--model` gets the exact id for Fable: the CLI alias `fable` still resolves to claude-fable-5-1 (CLI 2.1.312).
 */
export const DEFAULT_HUB_MODEL: ClaudeModel = 'opus';
/** A one-shot answer's model (claudeOnce): the hub's three plus Haiku, which needs no tools here. */
export type OnceModel = ClaudeModel | 'haiku';
/** The tier of each automatic Claude call: plain words and routing on Haiku, grading on Opus (Fable only when the graded brief names `-m fable`, verify.ts). */
// 2026-11-22: grade moved Haiku → Sonnet (then Opus, see below). 14 days of data: Haiku passed 9.4% (30/320) while the same jobs' own tests passed 99.85%; Sonnet/Opus/Fable-graded runs passed 34–87%.
// 2026-11-22 (owner): the grader is Opus, not Sonnet — Haiku (11/12–11/21) mis-graded; Opus judges, seat b skipped via MSG_GRADER_SKIP_SEATS.
export const MODEL_TIER = { grade: 'opus', human: 'haiku', route: 'haiku' } as const satisfies Record<string, OnceModel>;
export const cliModel = (m: OnceModel): string => (m === 'fable' ? MODEL_ARG.fable : m === 'haiku' ? 'claude-haiku-5-5' : m);
/**
 * The model a brief names on a line of its own — `-m fable`, `--model opus`, `model: sonnet`, `모델: fable` (a `- ` bullet
 * allowed). A mention inside a sentence ("브리프에 -m fable 명시") is not a pick. Null = none named.
 */
export function explicitModel(text: string): ClaudeModel | null {
  const m = /^[ \t]*(?:[-*][ \t]+)?(?:-m|--model|model|모델)[ \t]*[:=]?[ \t]*(fable|opus|sonnet)\b/im.exec(text);
  return m ? (m[1]!.toLowerCase() as ClaudeModel) : null;
}
/** A Claude turn refused because the account's Fable week is spent (`claude -p` result / stdout). */
export const FABLE_LIMIT_RE = /reached your Fable limit/i;

const DECK_CARD: Record<ClaudeAccount, string> = { a: 'claude:main', b: 'claude:second', c: 'claude:third' };

/** Fable (7d) used % per account from usage-deck's state.json (`Fable (7d)` row of claude:main/second/third); null = unknown. */
export function fablePctFromDeck(raw: unknown): Record<ClaudeAccount, number | null> {
  const cards = (raw as { providers?: { claude?: { cards?: { id?: string; status?: string; rows?: { label?: string; used?: number; cap?: number }[] }[] } } })?.providers?.claude?.cards ?? [];
  const out: Record<ClaudeAccount, number | null> = { a: null, b: null, c: null };
  for (const a of ['a', 'b', 'c'] as const) {
    const c = cards.find((x) => x.id === DECK_CARD[a]);
    const r = c?.status === 'ok' ? c.rows?.find((x) => /^fable/i.test(x.label ?? '')) : undefined;
    out[a] = r && typeof r.used === 'number' && r.cap ? (r.used / r.cap) * 100 : null;
  }
  return out;
}

export async function readFablePct(home: string): Promise<Record<ClaudeAccount, number | null>> {
  try { return fablePctFromDeck(JSON.parse(await fs.readFile(path.join(home, '.local', 'state', 'usage-deck', 'state.json'), 'utf8'))); } catch { return { a: null, b: null, c: null }; }
}

/**
 * The model one account runs: Fable while that account's Fable week is under FABLE_MAX_PCT (as chat's resolveModel),
 * else Opus on the same account — the work stays spread over the seats claude-pick chose, never piled onto the one
 * seat that still has Fable. Unknown (no deck value) keeps Fable; a refused turn is retried on Opus (claudeOnce).
 */
export function seatModel(wanted: ClaudeModel, fableUsedPct: number | null): { model: ClaudeModel; note: string | null } {
  if (wanted !== 'fable' || fableUsedPct === null || fableUsedPct < FABLE_MAX_PCT) return { model: wanted, note: null };
  return { model: 'opus', note: `Fable ${Math.round(fableUsedPct)}% 사용 → Opus` };
}

/**
 * One `claude -p` answer with no tools and no saved session (the router's and the grader's judges, the plain words):
 * `o.model` (MODEL_TIER). Fable only when asked — then Opus when the seat's Fable is spent or the turn is refused for it.
 */
export function claudeOnce(o: { home: string; prompt: string; model: OnceModel; account?: ClaudeAccount; timeoutMs: number; maxBuffer: number }): Promise<{ text: string; model: OnceModel }> {
  const env = { ...process.env, ...(o.account ? { CLAUDE_CONFIG_DIR: path.join(o.home, CLAUDE_ACCOUNTS[o.account]) } : {}) };
  const run = (m: OnceModel) => new Promise<{ text: string; model: OnceModel }>((resolve, reject) => {
    execFile(path.join(o.home, '.local', 'bin', 'claude'), ['-p', o.prompt, '--model', cliModel(m), '--tools', '', '--no-session-persistence', '--output-format', 'text'],
      { timeout: o.timeoutMs, env, maxBuffer: o.maxBuffer }, (err, stdout, stderr) => {
        if (!err) return resolve({ text: String(stdout), model: m });
        reject(Object.assign(err, { fableLimit: m === 'fable' && FABLE_LIMIT_RE.test(`${stdout}\n${stderr}`) }));
      });
  });
  if (o.model !== 'fable') return run(o.model);
  return readFablePct(o.home).then((pct) => {
    const first = seatModel('fable', pct[o.account ?? 'a']).model;
    return run(first).catch((err: Error & { fableLimit?: boolean }) => (err.fableLimit ? run('opus') : Promise.reject(err)));
  });
}

export interface EngineState {
  id: EngineId;
  label: string;
  /** false = greyed out (limit hit); the reason and the reset time say why and until when. */
  available: boolean;
  limitedUntil: string | null;
  reason: string | null;
  /** Shared quota group (codex + hermes = 'openai'). */
  quota: 'anthropic' | 'openai';
  /** Short facts for the picker: seat usage, the command it runs. */
  detail: string;
}

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/**
 * "try again at Nov 4th, 2026 3:41 PM" → the instant, read as KST (the server's and the owner's zone). Null when the
 * text has no such time.
 */
export function parseLimitReset(text: string): Date | null {
  const m = /try again (?:at|after)\s+([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\s+(\d{1,2}):(\d{2})\s*([AP]M)?/i.exec(text);
  if (!m) return null;
  const mon = MONTHS[m[1]!.toLowerCase().slice(0, 3)];
  if (mon === undefined) return null;
  let h = Number(m[4]);
  const ap = m[6]?.toUpperCase();
  if (ap === 'PM' && h < 12) h += 12;
  if (ap === 'AM' && h === 12) h = 0;
  const utc = Date.UTC(Number(m[3]), mon, Number(m[2]), h - 9, Number(m[5]));
  return Number.isNaN(utc) ? null : new Date(utc);
}

export const LIMIT_RE = /hit your usage limit/i;

export interface LimitScanDeps { home: string; now: () => number; extraLogs?: () => Promise<string[]> }

const TAIL = 128 * 1024;
const SCAN_AGE_MS = 8 * 24 * 3600_000;

async function tail(file: string, bytes: number): Promise<string> {
  const fh = await fs.open(file, 'r');
  try {
    const st = await fh.stat();
    const start = Math.max(0, st.size - bytes);
    const buf = Buffer.alloc(st.size - start);
    await fh.read(buf, 0, buf.length, start);
    return buf.toString('utf8');
  } finally { await fh.close(); }
}

/** The latest future reset any recent job log announces for the OpenAI quota, or null (not limited). */
export async function scanOpenAiLimit(deps: LimitScanDeps): Promise<Date | null> {
  const jobs = path.join(deps.home, 'jobs');
  let names: string[] = [];
  try { names = await fs.readdir(jobs); } catch { /* no jobs */ }
  const files = [...names.map((n) => path.join(jobs, n, 'run.log')), ...(await deps.extraLogs?.() ?? [])];
  let best: Date | null = null;
  await Promise.all(files.map(async (f) => {
    try {
      const st = await fs.stat(f);
      if (deps.now() - st.mtimeMs > SCAN_AGE_MS) return;
      const text = await tail(f, TAIL);
      if (!LIMIT_RE.test(text)) return;
      // The last announcement in the file is the one that counts.
      const hits = text.split(LIMIT_RE).slice(1);
      const at = parseLimitReset(hits[hits.length - 1] ?? '');
      if (at && at.getTime() > deps.now() && (!best || at > best)) best = at;
    } catch { /* unreadable: skip */ }
  }));
  return best;
}

export const fmtKst = (d: Date): string => {
  const k = new Date(d.getTime() + 9 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${k.getUTCFullYear()}-${p(k.getUTCMonth() + 1)}-${p(k.getUTCDate())} ${p(k.getUTCHours())}:${p(k.getUTCMinutes())} KST`;
};

export interface SeatUsage { id: string; fiveHourPct: number | null; weeklyPct: number | null; status: string }

export function engineStates(openAiLimit: Date | null, seats: SeatUsage[]): EngineState[] {
  const limited = openAiLimit !== null;
  const why = limited ? `사용 한도 도달 · ${fmtKst(openAiLimit)} 에 재개` : null;
  const seatText = seats.length
    ? seats.map((s) => `${s.id} ${s.weeklyPct === null ? '—' : `주간 ${Math.round(s.weeklyPct)}%`}`).join(', ')
    : '계정 사용량 미확인';
  const claudeOk = seats.length === 0 || seats.some((s) => s.status !== 'down' && (s.weeklyPct ?? 0) < 95 && (s.fiveHourPct ?? 0) < 95);
  return [
    { id: 'claude', label: 'Claude', quota: 'anthropic', available: claudeOk, limitedUntil: null, reason: claudeOk ? null : '모든 계정 한도 근접', detail: `claude-pick 이 계정 선택 (${seatText})` },
    { id: 'codex', label: 'Codex', quota: 'openai', available: !limited, limitedUntil: limited ? openAiLimit.toISOString() : null, reason: why, detail: 'codex exec · Hermes 와 한도 공유' },
    { id: 'hermes', label: 'Hermes', quota: 'openai', available: !limited, limitedUntil: limited ? openAiLimit.toISOString() : null, reason: why, detail: 'hermes -z · Codex 와 한도 공유' },
  ];
}

/** The engine to preselect: the asked one when available, else Claude. */
export function suggestEngine(states: EngineState[], wanted?: EngineId): EngineId {
  const w = wanted && states.find((s) => s.id === wanted);
  if (w && w.available) return w.id;
  return 'claude';
}

/** argv for an engine. `prompt` is the one-line instruction that points the agent at BRIEF.md. Claude's model as cliModel. */
export function engineArgv(home: string, engine: EngineId, prompt: string, model?: ClaudeModel): string[] {
  const bin = (n: string) => path.join(home, '.local', 'bin', n);
  switch (engine) {
    case 'claude': return [bin('claude'), '-p', prompt, '--dangerously-skip-permissions', ...(model ? ['--model', cliModel(model)] : [])];
    case 'codex': return [bin('codex'), 'exec', '--dangerously-bypass-approvals-and-sandbox', prompt];
    case 'hermes': return [bin('hermes'), '-z', prompt];
  }
}
