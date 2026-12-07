/**
 * 로컬 LLM (2026-12-07, 오너: "로컬 LLM 은 qwen4 띄워논건가? 이것도 써보자 간단한 작업만 시키면 되잖아"): the owner's EVO box serves an
 * OpenAI-compatible API on the tailnet. Simple, cheap hub calls (the Haiku ones — card wording, tab next-steps, the router's second
 * opinion) try it first and fall back to the Claude path they used before. Real work, coding and grading stay on Opus.
 *
 * It must never block anything:
 *   - a hard timeout per call (AbortController) — a slow EVO is a miss, not a wait;
 *   - a breaker: BREAKER_FAILS misses in a row and the box is skipped for BREAKER_MS (no timeout is paid twice in a row);
 *   - at most MAX_INFLIGHT calls at once;
 *   - the caller's `valid` check: an answer it cannot use counts as a miss and the old path runs;
 *   - every miss, of any kind, resolves to `fallback()` — `viaLocal` never rejects because of EVO.
 * Every call is one line in `~/.msg/local-llm/calls.jsonl` (job, ok/reason, ms, the box's own token counts) so the hub can show
 * how many calls moved and how many Claude tokens that kept. No prompt or answer text is stored.
 *
 * Config (env, read per call): MSG_LOCAL_LLM=0|1 (default 1), MSG_LOCAL_LLM_URL, MSG_LOCAL_LLM_MODEL, MSG_LOCAL_LLM_TIMEOUT_MS,
 * MSG_LOCAL_LLM_JOBS (csv; default LOCAL_JOBS_DEFAULT). The box's own config is never touched — only /chat/completions is called.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

/** The jobs that may use the box. `grade` (Opus) and every worker run are deliberately not here. */
export const LOCAL_JOBS = ['human', 'tabnext', 'route'] as const;
export type LocalJob = (typeof LOCAL_JOBS)[number];
/** Jobs whose eval passed (docs/local-llm-eval.md). `route` (60% agreement with Haiku) stays on Haiku until MSG_LOCAL_LLM_JOBS=human,tabnext,route asks for it. */
export const LOCAL_JOBS_DEFAULT: readonly LocalJob[] = ['human', 'tabnext'];

export const DEFAULT_URL = 'http://csnas.tail88e649.ts.net:8081/v1';
export const DEFAULT_MODEL = 'qwen4-35b-a3b-fast';
/** A job's own ceiling: the router wants a verdict in seconds; a card batch may take longer. */
const JOB_TIMEOUT_MS: Record<LocalJob, number> = { human: 60_000, tabnext: 60_000, route: 20_000 };
/** Appended to a card-wording prompt for the box: it writes 합쇼체 unless told (the prompt asks for 해요체 once; the box needs it twice). */
export const LOCAL_STYLE = '\n\n문체 주의(꼭 지킨다): summary 는 반드시 "~했어요 / ~해요 / ~예요 / ~돼요" 로 끝낸다. "~습니다 / ~입니다" 는 금지. 원문에 있는 숫자(테스트 N건 등)와 승인하면 생기는 일은 summary 에 넣는다. 원문에 없는 숫자는 쓰지 않는다.';
/** Same for the tab next-step picks (title and why are 해요체; "lane" and "id" are copied, not invented). */
export const LOCAL_STYLE_REC = '\n\n문체 주의(꼭 지킨다): 이건 "앞으로 할 일" 목록이다. title 은 지금 시작할 일을 "~해요 / ~만들어요 / ~확인해요 / ~해 주세요" 처럼 현재형 해요체로 쓰고, "~했어요 / ~했습니다" 같은 과거형(이미 끝난 일처럼 보이는 말)과 "~합니다 / ~입니다" 는 금지. why 는 해요체. 후보에 있는 일을 고르면 id 를 그대로 쓴다. 상태에 적힌 사실만 쓰고 지어내지 않는다.';
export const BREAKER_FAILS = 3;
export const BREAKER_MS = 5 * 60_000;
const MAX_INFLIGHT = 2;
const MAX_TOKENS = 1800;

export interface LocalConfig { enabled: boolean; baseUrl: string; model: string; timeoutMs: number; jobs: ReadonlySet<string> }

export function localConfig(env: NodeJS.ProcessEnv = process.env): LocalConfig {
  const off = /^(0|false|off|no)$/i.test((env.MSG_LOCAL_LLM ?? '1').trim());
  const t = Number(env.MSG_LOCAL_LLM_TIMEOUT_MS);
  const jobs = env.MSG_LOCAL_LLM_JOBS?.trim() ? env.MSG_LOCAL_LLM_JOBS.split(/[\s,]+/).filter(Boolean) : [...LOCAL_JOBS_DEFAULT];
  return {
    enabled: !off,
    baseUrl: (env.MSG_LOCAL_LLM_URL?.trim() || DEFAULT_URL).replace(/\/+$/, ''),
    model: env.MSG_LOCAL_LLM_MODEL?.trim() || DEFAULT_MODEL,
    /** 0 = each job its own ceiling (JOB_TIMEOUT_MS) */
    timeoutMs: Number.isFinite(t) && t >= 1000 ? t : 0,
    jobs: new Set(jobs),
  };
}

export type MissReason = 'off' | 'job-off' | 'breaker' | 'busy' | 'timeout' | 'error' | 'empty' | 'invalid';

export interface LocalCall { ts: string; job: string; ok: boolean; reason?: MissReason; ms: number; pt: number; ct: number; model: string }

export interface LocalDeps {
  fetchFn?: typeof fetch;
  now?: () => number;
  /** `~/.msg` — where calls.jsonl goes. Omit = no log. */
  root?: string;
  env?: NodeJS.ProcessEnv;
}

const state = { fails: 0, openUntil: 0, inflight: 0 };
/** For tests. */
export const resetLocalState = (): void => { state.fails = 0; state.openUntil = 0; state.inflight = 0; };
export const breakerOpen = (now = Date.now()): boolean => now < state.openUntil;

export const callsFile = (root: string): string => path.join(root, 'local-llm', 'calls.jsonl');

async function record(root: string | undefined, c: LocalCall): Promise<void> {
  if (!root) return;
  try {
    const f = callsFile(root);
    await fs.mkdir(path.dirname(f), { recursive: true, mode: 0o700 });
    await fs.appendFile(f, JSON.stringify(c) + '\n', { mode: 0o600 });
  } catch { /* the log is never worth failing a call */ }
}

interface ChatBody { choices?: { message?: { content?: unknown } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } }

/** One chat answer from the box, or a thrown miss. Thinking is off (the box's template honours enable_thinking) — these are short, direct jobs. */
export async function localChat(job: LocalJob, prompt: string, deps: LocalDeps = {}): Promise<{ text: string; pt: number; ct: number; ms: number }> {
  const cfg = localConfig(deps.env);
  const miss = (reason: MissReason): never => { throw Object.assign(new Error(`local-llm ${reason}`), { reason }); };
  if (!cfg.enabled) return miss('off');
  if (!cfg.jobs.has(job)) return miss('job-off');
  const now = deps.now ?? Date.now;
  if (now() < state.openUntil) return miss('breaker');
  if (state.inflight >= MAX_INFLIGHT) return miss('busy');
  const ac = new AbortController();
  const timeoutMs = cfg.timeoutMs || JOB_TIMEOUT_MS[job];
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  timer.unref?.();
  const t0 = now();
  state.inflight++;
  try {
    const res = await (deps.fetchFn ?? fetch)(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: cfg.model, messages: [{ role: 'user', content: prompt }], temperature: 0, max_tokens: MAX_TOKENS, stream: false, chat_template_kwargs: { enable_thinking: false } }),
    });
    if (!res.ok) return miss('error');
    const body = (await res.json()) as ChatBody;
    const text = body.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) return miss('empty');
    state.fails = 0;
    return { text, pt: Number(body.usage?.prompt_tokens) || 0, ct: Number(body.usage?.completion_tokens) || 0, ms: now() - t0 };
  } catch (e) {
    const r = (e as { reason?: MissReason }).reason;
    if (r) throw e;
    return miss(ac.signal.aborted ? 'timeout' : 'error');
  } finally {
    clearTimeout(timer);
    state.inflight--;
  }
}

/**
 * The answer from the box when it is up, quick and usable (`valid`); otherwise `fallback()` — the path that ran before.
 * Never rejects because of the box (a rejection from `fallback` itself is the caller's, as before).
 */
export async function viaLocal(job: LocalJob, prompt: string, valid: (text: string) => boolean, fallback: () => Promise<string>, deps: LocalDeps = {}): Promise<string> {
  return (await viaLocalEx(job, prompt, valid, fallback, deps)).text;
}

/** Same, and says who answered (the router labels its verdict with it). */
export async function viaLocalEx(job: LocalJob, prompt: string, valid: (text: string) => boolean, fallback: () => Promise<string>, deps: LocalDeps = {}): Promise<{ text: string; by: 'local' | 'fallback' }> {
  const cfg = localConfig(deps.env);
  const now = deps.now ?? Date.now;
  const t0 = now();
  let reason: MissReason;
  try {
    const r = await localChat(job, prompt, deps);
    if (valid(r.text)) {
      void record(deps.root, { ts: new Date(now()).toISOString(), job, ok: true, ms: r.ms, pt: r.pt, ct: r.ct, model: cfg.model });
      return { text: r.text, by: 'local' };
    }
    reason = 'invalid';
  } catch (e) {
    reason = (e as { reason?: MissReason }).reason ?? 'error';
  }
  // 'off'/'job-off' are config, not a miss: no log line, no breaker
  if (reason !== 'off' && reason !== 'job-off') {
    if (reason === 'timeout' || reason === 'error' || reason === 'empty') {
      if (++state.fails >= BREAKER_FAILS) { state.openUntil = now() + BREAKER_MS; state.fails = 0; }
    }
    if (reason !== 'breaker') void record(deps.root, { ts: new Date(now()).toISOString(), job, ok: false, reason, ms: now() - t0, pt: 0, ct: 0, model: cfg.model });
  }
  return { text: await fallback(), by: 'fallback' };
}

/* ───────── what the hub shows ───────── */

export interface LocalJobStats { job: string; calls: number; ok: number; fallback: number; avgMs: number; tokens: number }
export interface LocalStats {
  /** window in days */
  days: number;
  calls: number;
  ok: number;
  fallback: number;
  /** tokens (prompt + completion, as the box counted them) that did not go to Claude */
  tokensSaved: number;
  jobs: LocalJobStats[];
  /** the box was skipped by the breaker right now */
  breaker: boolean;
  enabled: boolean;
}

export function summarize(calls: LocalCall[], days: number, enabled = true): LocalStats {
  const by = new Map<string, LocalJobStats & { ms: number }>();
  for (const c of calls) {
    const j = by.get(c.job) ?? { job: c.job, calls: 0, ok: 0, fallback: 0, avgMs: 0, tokens: 0, ms: 0 };
    j.calls++;
    if (c.ok) { j.ok++; j.tokens += c.pt + c.ct; j.ms += c.ms; } else j.fallback++;
    by.set(c.job, j);
  }
  const jobs = [...by.values()].map(({ ms, ...j }) => ({ ...j, avgMs: j.ok ? Math.round(ms / j.ok) : 0 })).sort((a, b) => b.tokens - a.tokens);
  return {
    days, calls: calls.length, ok: jobs.reduce((a, j) => a + j.ok, 0), fallback: jobs.reduce((a, j) => a + j.fallback, 0),
    tokensSaved: jobs.reduce((a, j) => a + j.tokens, 0), jobs, breaker: breakerOpen(), enabled,
  };
}

const TAIL = 2 * 1024 * 1024;

/** The last `days` days of calls.jsonl, summarized. Missing file = zeros. Cached 30 s. */
let cached: { at: number; key: string; v: LocalStats } | null = null;
export async function readLocalStats(root: string, days = 7, now = Date.now()): Promise<LocalStats> {
  const key = `${root}:${days}`;
  if (cached && cached.key === key && now - cached.at < 30_000) return { ...cached.v, breaker: breakerOpen(now) };
  let text = '';
  try {
    const fh = await fs.open(callsFile(root), 'r');
    try {
      const st = await fh.stat();
      const start = Math.max(0, st.size - TAIL);
      const buf = Buffer.alloc(st.size - start);
      await fh.read(buf, 0, buf.length, start);
      text = buf.toString('utf8');
    } finally { await fh.close(); }
  } catch { /* none yet */ }
  const since = now - days * 86400_000;
  const calls: LocalCall[] = [];
  for (const l of text.split('\n')) {
    if (!l) continue;
    try { const c = JSON.parse(l) as LocalCall; if (typeof c.job === 'string' && Date.parse(c.ts) >= since) calls.push(c); } catch { /* torn first line of the tail */ }
  }
  const v = summarize(calls, days, localConfig().enabled);
  cached = { at: now, key, v };
  return v;
}
