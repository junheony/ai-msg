/**
 * 로컬 LLM eval (2026-12-07): ~10 real samples per job, local vs the path that runs today. Writes $LOCAL_LLM_EVAL_OUT (default ~/jobs/msg-local-llm-20261207/evidence)/results-<day>.json
 * (inputs are not stored — ids and verdicts only; model texts are kept for the human/tabnext side-by-side).
 *   nice npx tsx scripts/local-llm-eval.ts [human|route|tabnext|grade ...]
 * Read-only: calls the box's /chat/completions, `claude -p` on Haiku/Opus for the baseline, and reads ~/.msg, ~/wiki, ~/jobs. No service is touched.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeOnce } from '../src/server/hub/controls/engines';
import { parseAnswer, promptOf, type HumanInput } from '../src/server/hub/controls/human';
import { LOCAL_STYLE, LOCAL_STYLE_REC, localChat, resetLocalState, type LocalJob } from '../src/server/hub/controls/localLlm';
import { judgePrompt, judgeShape, parseJudge, parseRegistry, type RouteVerdict } from '../src/server/hub/controls/router';
import { goalTodos, parseRecs, PAST_TITLE, recPrompt, ruleRecs, tabName } from '../src/server/hub/controls/tabnext';
import { gradePrompt, parseGrade, PASS_SCORE, type VerifyFacts } from '../src/server/hub/controls/verify';

const HOME = os.homedir();
const OUT = process.env.LOCAL_LLM_EVAL_OUT ?? path.join(HOME, 'jobs', 'msg-local-llm-20261207', 'evidence');
const MODELS = { fast: { url: 'http://csnas.tail88e649.ts.net:8081/v1', model: 'qwen4-35b-a3b-fast' }, main: { url: 'http://csnas.tail88e649.ts.net:8080/v1', model: 'qwen4-35b-a3b' } } as const;
type Which = keyof typeof MODELS;
const envOf = (w: Which) => ({ MSG_LOCAL_LLM: '1', MSG_LOCAL_LLM_URL: MODELS[w].url, MSG_LOCAL_LLM_MODEL: MODELS[w].model, MSG_LOCAL_LLM_JOBS: 'human,tabnext,route,grade', MSG_LOCAL_LLM_TIMEOUT_MS: '120000' }) as NodeJS.ProcessEnv;

const ask = async (w: Which, job: LocalJob, prompt: string) => { resetLocalState(); try { const r = await localChat(job, prompt, { env: envOf(w) }); return { text: r.text, ms: r.ms, ct: r.ct, ok: true as const }; } catch (e) { return { text: '', ms: 0, ct: 0, ok: false as const, err: (e as Error).message }; } };
const haiku = async (prompt: string, model: 'haiku' | 'opus' = 'haiku') => { const t0 = Date.now(); const r = await claudeOnce({ home: HOME, prompt, model, timeoutMs: 240_000, maxBuffer: 1 << 20 }); return { text: r.text, ms: Date.now() - t0 }; };
const pick = <T,>(a: T[], n: number): T[] => { const out: T[] = []; const step = Math.max(1, Math.floor(a.length / n)); for (let i = 0; i < a.length && out.length < n; i += step) out.push(a[i]!); return out; };
const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]! : 0);
const digits = (s: string) => new Set(s.match(/\d+/g) ?? []);

interface Row { id: string; pass: boolean; note?: string; ms: number; [k: string]: unknown }
const results: Record<string, Record<string, Row[]>> = {};

/* ── human: 10 cards (7 approvals + 3 runs) as ONE batch, like the humanizer sends ── */
async function human() {
  const dir = path.join(HOME, '.msg', 'approvals', 'decided');
  const apps = pick(fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().slice(-200), 7).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Record<string, string>);
  const jobsDir = path.join(HOME, 'jobs');
  const jobs = pick(fs.readdirSync(jobsDir).filter((n) => n.startsWith('2026120') && fs.existsSync(path.join(jobsDir, n, 'REPORT.md')) && fs.existsSync(path.join(jobsDir, n, 'msg-job.json'))).sort(), 3);
  const items: { id: string; input: HumanInput }[] = [
    ...apps.map((a, i) => ({ id: `a${i}`, input: { kind: 'approval' as const, tab: a.mode ?? null, title: a.title ?? '', state: `${a.kind ?? 'generic'} · 승인은 기록만 됨`, detail: a.detail ?? null } })),
    ...jobs.map((n, i) => { const j = JSON.parse(fs.readFileSync(path.join(jobsDir, n, 'msg-job.json'), 'utf8')) as { title?: string; mode?: string }; const rep = fs.readFileSync(path.join(jobsDir, n, 'REPORT.md'), 'utf8'); return { id: `r${i}`, input: { kind: 'run' as const, tab: j.mode ?? null, title: j.title ?? n, state: /STATUS:\s*DONE/i.test(rep) ? 'done' : 'blocked', detail: rep.slice(0, 500) } }; }),
  ];
  const prompt = promptOf(items);
  const check = (w: { id: string; input: HumanInput }, got: Map<string, { title: string; summary: string | null }>): { pass: boolean; note: string } => {
    const g = got.get(w.id);
    if (!g) return { pass: false, note: 'missing/invalid (agent token, no Korean, or unparsable)' };
    if (g.summary && !/(요|죠)[.!]?$/.test(g.summary.trim())) return { pass: false, note: `not 해요체: …${g.summary.trim().slice(-8)}` };
    const src = digits(`${w.input.title} ${w.input.detail ?? ''} ${w.input.reason ?? ''}`);
    const bad = [...digits(`${g.title} ${g.summary ?? ''}`)].filter((d) => !src.has(d));
    return bad.length ? { pass: false, note: `numbers not in source: ${bad.join(',')}` } : { pass: true, note: '' };
  };
  for (const [w, label, p] of [['fast', 'local-fast', prompt], ['main', 'local-main', prompt], ['fast', 'local-fast+style', prompt + LOCAL_STYLE], ['main', 'local-main+style', prompt + LOCAL_STYLE]] as [Which, string, string][]) {
    const r = await ask(w, 'human', p);
    const got = r.ok ? parseAnswer(r.text) : new Map();
    results.human ??= {};
    results.human[label] = items.map((it) => ({ id: it.id, ...check(it, got), ms: r.ms, title: got.get(it.id)?.title ?? null, summary: got.get(it.id)?.summary ?? null, batchMs: r.ms, err: r.ok ? undefined : r.err }));
  }
  const h = await haiku(prompt);
  const got = parseAnswer(h.text);
  results.human!.haiku = items.map((it) => ({ id: it.id, ...check(it, got), ms: h.ms, title: got.get(it.id)?.title ?? null, summary: got.get(it.id)?.summary ?? null }));
}

/* ── route: 10 past Haiku-judged drafts; the judge's own fields (project/kind/urgency/risks) vs a fresh Haiku answer on the same prompt ── */
async function route() {
  const registry = parseRegistry(fs.readFileSync(path.join(HOME, 'wiki', 'bots', 'registry.md'), 'utf8'));
  const rows = fs.readFileSync(path.join(HOME, '.msg', 'router', 'verdicts.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as RouteVerdict & { title: string }).filter((r) => r.by === 'haiku');
  const sample = pick(rows.slice(-300), 10);
  const prompts = sample.map((ref) => judgePrompt({ title: ref.title, text: ref.title }, registry));
  const hk: ReturnType<typeof parseJudge>[] = [];
  results.route ??= {};
  results.route.haiku = [];
  for (const [i, p] of prompts.entries()) { const h = await haiku(p); hk.push(parseJudge(h.text, registry)); results.route.haiku.push({ id: `v${i}`, pass: judgeShape(h.text), note: '', ms: h.ms }); }
  for (const w of ['fast', 'main'] as Which[]) {
    results.route[`local-${w}`] = [];
    for (const [i, p] of prompts.entries()) {
      const r = await ask(w, 'route', p);
      const j = r.ok ? parseJudge(r.text, registry) : {};
      const h = hk[i]!;
      const lr = new Set(j.risks ?? []);
      const notes = [!r.ok || !judgeShape(r.text) ? 'invalid shape' : '', (j.project ?? null) !== (h.project ?? null) && `project ${j.project ?? null} ≠ haiku ${h.project ?? null}`, j.kind !== h.kind && `kind ${j.kind} ≠ ${h.kind}`, Math.abs((j.urgency ?? 2) - (h.urgency ?? 2)) > 1 && `urgency ${j.urgency} vs ${h.urgency}`, (j.engine === 'codex') !== (h.engine === 'codex') && `codex flag differs`, (h.risks ?? []).some((x) => !lr.has(x)) && `risk missing ${(h.risks ?? []).filter((x) => !lr.has(x)).join(',')}`].filter(Boolean) as string[];
      results.route[`local-${w}`]!.push({ id: `v${i}`, pass: notes.length === 0, note: notes.join('; '), ms: r.ms });
    }
  }
}

/* ── tabnext: 10 tabs, real goal files, no live facts (the hub's status pass needs a token) ── */
async function tabnext() {
  const modes = ['msg', 'nexus', 'trading', 'video', 'game', 'ops', 'updown', 'quant', 'yapping', 'blog'];
  for (const [label, run] of [['local-fast', (p: string) => ask('fast', 'tabnext', p)], ['local-fast+style', (p: string) => ask('fast', 'tabnext', p + LOCAL_STYLE_REC)], ['local-main+style', (p: string) => ask('main', 'tabnext', p + LOCAL_STYLE_REC)], ['haiku', async (p: string) => { try { const r = await haiku(p); return { ...r, ct: 0, ok: true as const }; } catch (e) { return { text: '', ms: 0, ct: 0, ok: false as const, err: String(e) }; } }]] as const) {
    if (process.env.EVAL_LABELS && !process.env.EVAL_LABELS.split(',').includes(label)) continue;
    results.tabnext ??= {};
    results.tabnext[label] = [];
    for (const mode of modes) {
      const goal = fs.existsSync(path.join(HOME, 'wiki', 'goals', `${mode}.md`)) ? fs.readFileSync(path.join(HOME, 'wiki', 'goals', `${mode}.md`), 'utf8') : '';
      const rules = ruleRecs(mode, null, goalTodos(goal));
      const r = await run(recPrompt(mode, goal, null, rules));
      const recs = r.ok ? parseRecs(r.text, rules) : [];
      const ruleIds = new Set(rules.map((x) => x.id));
      const past = recs.filter((x) => PAST_TITLE.test(x.title.trim())).length;
      const bad = past + recs.filter((x) => !/[가-힯]/.test(x.title) || !/[가-힯]/.test(x.why) || !/(요|죠)[.!]?$/.test(x.title.trim()) && !/(요|죠)[.!]?$/.test(x.why.trim())).length;
      results.tabnext[label]!.push({ id: mode, pass: recs.length > 0 && bad === 0, note: recs.length ? `${recs.length} recs, ${recs.filter((x) => ruleIds.has(x.id)).length} from candidates${bad ? `, ${bad} bad (non-Korean / not 해요체 / past-tense title)` : ''}` : 'no usable recs', ms: r.ms, titles: recs.map((x) => `${x.lane}: ${x.title}`) });
    }
  }
}

/* ── grade (approximate): 10 past Opus verdicts, 5 pass / 5 fail; stored facts are the trimmed ones ── */
async function grade() {
  const rows = fs.readFileSync(path.join(HOME, '.msg', 'loop', 'verdicts.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { job: string; pass: boolean; score: number; grader: string; facts: VerifyFacts; attempt: number }).filter((r) => r.grader.startsWith('opus') && fs.existsSync(path.join(HOME, 'jobs', r.job, 'REPORT.md')) && fs.existsSync(path.join(HOME, 'jobs', r.job, 'BRIEF.md')));
  const sample = [...pick(rows.filter((r) => r.pass).slice(-120), 5), ...pick(rows.filter((r) => !r.pass).slice(-120), 5)];
  for (const w of ['fast', 'main'] as Which[]) {
    results.grade ??= {};
    results.grade[`local-${w}`] = [];
    for (const [i, ref] of sample.entries()) {
      const prompt = gradePrompt({ brief: fs.readFileSync(path.join(HOME, 'jobs', ref.job, 'BRIEF.md'), 'utf8'), report: fs.readFileSync(path.join(HOME, 'jobs', ref.job, 'REPORT.md'), 'utf8'), facts: ref.facts, attempt: ref.attempt ?? 0 });
      const r = await ask(w, 'grade' as LocalJob, prompt);
      const g = r.ok ? parseGrade(r.text) : null;
      const pass = g ? g.score >= PASS_SCORE : null;
      results.grade[`local-${w}`]!.push({ id: `g${i}`, pass: pass === ref.pass, note: g ? `local ${g.score} (${pass ? 'pass' : 'fail'}) vs opus ${ref.score} (${ref.pass ? 'pass' : 'fail'})` : 'unparsable', ms: r.ms, refPass: ref.pass, localScore: g?.score ?? null });
    }
  }
}

(async () => {
  const want = process.argv.slice(2);
  const all = { human, route, tabnext, grade } as const;
  for (const [k, f] of Object.entries(all)) if (!want.length || want.includes(k)) { console.error(`eval ${k}…`); await f(); }
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `results-${new Date().toISOString().slice(0, 10)}.json`);
  const prev = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as typeof results) : {};
  const merged: typeof results = { ...prev };
  for (const [job, byModel] of Object.entries(results)) merged[job] = { ...(merged[job] ?? {}), ...byModel };
  fs.writeFileSync(file, JSON.stringify(merged, null, 1));
  for (const [job, byModel] of Object.entries(results)) for (const [m, rows] of Object.entries(byModel)) console.log(`${job.padEnd(8)} ${m.padEnd(11)} pass ${rows.filter((r) => r.pass).length}/${rows.length}  median ${med(rows.map((r) => r.ms))}ms  max ${Math.max(...rows.map((r) => r.ms))}ms`);
  void tabName;
})().catch((e) => { console.error(e); process.exit(1); });
