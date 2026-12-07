/**
 * 토큰 장부 (2026-12-07, 오너: "Claude/Codex 계정이 너무 빨리 닳는다"): the last 7 days of ~/jobs grouped by what started them
 * (kind · engine · tab), with jobs, tokens (Codex writes `tokens used\nN` at the end of run.log; Claude jobs leave no per-job count,
 * so their run minutes stand in) and how many ended with nothing changed. No LLM, read-only. The top groups carry an upper bound of
 * what a deterministic gate (token-gate.ts) could save. botAudit.ts reuses the same facts.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { LocalStats } from './localLlm';
import { reportNoChange } from './token-gate';
import { touchesUiWork } from './verify';

export type JobKind = '목표 실행' | '돌려보냄' | '담당 점검' | '이어서' | '직접';

export interface LedgerJob {
  name: string;
  startedAt: string;
  engine: string;
  mode: string;
  title: string;
  kind: JobKind;
  /** the goal's tab, else the job's mode */
  tab: string;
  root: string | null;
  tokens: number | null;
  minutes: number | null;
  hasReport: boolean;
  /** REPORT says nothing changed / nothing wrong */
  noChange: boolean;
  /** no files in out/ and no REPORT */
  noOutput: boolean;
  status: 'done' | 'blocked' | 'none';
}

export interface LedgerVerdict { run: string; tab: string; pass: boolean; score: number; grader: string; issues: string[]; at: string }
export interface LedgerFacts { now: number; jobs: LedgerJob[]; verdicts: LedgerVerdict[]; decisions: { act: string; run?: string; ts: string; goal?: string; why?: string }[]; reportOf: (job: string) => Promise<string | null> }

export interface Group { key: string; kind: JobKind; engine: string; tab: string; jobs: number; tokens: number; tokenJobs: number; minutes: number; noChange: number; noOutput: number; /** upper bound of the weekly saving: tokens (Codex) or minutes (Claude) of the jobs that changed nothing */ saveTokens: number; saveMinutes: number }

export const kindOf = (loop: { root?: string; fix?: number } | null | undefined, nextOf: unknown): JobKind =>
  loop?.fix ? '돌려보냄' : loop?.root?.startsWith('goal:') ? '목표 실행' : loop?.root?.startsWith('assign:') ? '담당 점검' : loop || nextOf ? '이어서' : '직접';

export function groups(jobs: LedgerJob[]): Group[] {
  const m = new Map<string, Group>();
  for (const j of jobs) {
    const key = `${j.kind} · ${j.engine} · ${j.tab}`;
    const g = m.get(key) ?? { key, kind: j.kind, engine: j.engine, tab: j.tab, jobs: 0, tokens: 0, tokenJobs: 0, minutes: 0, noChange: 0, noOutput: 0, saveTokens: 0, saveMinutes: 0 };
    g.jobs++;
    if (j.tokens !== null) { g.tokens += j.tokens; g.tokenJobs++; }
    g.minutes += j.minutes ?? 0;
    const idle = j.noChange || j.noOutput;
    if (j.noChange) g.noChange++;
    if (j.noOutput) g.noOutput++;
    if (idle) { g.saveTokens += j.tokens ?? 0; g.saveMinutes += j.minutes ?? 0; }
    m.set(key, g);
  }
  return [...m.values()];
}

/** Heaviest first: Codex tokens count by themselves; a Claude group is ranked by its minutes at the week's tokens-per-minute of Codex. */
export function rank(gs: Group[], tokPerMin: number): Group[] {
  const weight = (g: Group) => g.tokens + (g.tokenJobs < g.jobs ? (g.minutes * tokPerMin * (g.jobs - g.tokenJobs)) / g.jobs : 0);
  return [...gs].sort((a, b) => weight(b) - weight(a));
}

export const tokensPerMinute = (jobs: LedgerJob[]): number => {
  const t = jobs.filter((j) => j.tokens !== null && j.minutes);
  const min = t.reduce((a, j) => a + (j.minutes ?? 0), 0);
  return min ? t.reduce((a, j) => a + (j.tokens ?? 0), 0) / min : 0;
};

/** Same title started again within the week (after the first): the same input asked again. */
export function repeatedInputs(jobs: LedgerJob[]): { title: string; n: number; tokens: number; minutes: number }[] {
  const norm = (t: string) => t.replace(/^다음 작업\s*[—-]\s*/, '').replace(/\d{4,}|\(\d+\)|[-_]\d+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 70);
  const m = new Map<string, LedgerJob[]>();
  for (const j of jobs) { const k = norm(j.title); if (k.length >= 8) (m.get(k) ?? m.set(k, []).get(k)!).push(j); }
  return [...m.entries()].filter(([, l]) => l.length >= 3).map(([title, l]) => ({ title, n: l.length, tokens: l.slice(1).reduce((a, j) => a + (j.tokens ?? 0), 0), minutes: Math.round(l.slice(1).reduce((a, j) => a + (j.minutes ?? 0), 0)) })).sort((a, b) => b.n - a.n);
}

/** Verdicts capped for missing live shots on a tab whose REPORT says it did not touch the screen (what the 12-07 fix stops). Approximate: the REPORT only. */
export async function screenMisjudged(f: LedgerFacts): Promise<{ total: number; wrong: number; byTab: Record<string, number> }> {
  const hits = f.verdicts.filter((v) => v.issues.some((i) => i.startsWith('화면 항목인데')));
  let wrong = 0;
  const byTab: Record<string, number> = {};
  const seen = new Map<string, boolean>();
  for (const v of hits) {
    const job = v.run.replace(/^jobs:/, '');
    if (!seen.has(job)) {
      const rep = await f.reportOf(job);
      seen.set(job, rep !== null && !touchesUiWork(v.tab === 'game' ? 'game' : v.tab || 'ops', null, rep));
    }
    if (seen.get(job)) { wrong++; byTab[v.tab] = (byTab[v.tab] ?? 0) + 1; }
  }
  return { total: hits.length, wrong, byTab };
}

export const fmtTok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n)));
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const cell = (s: string) => s.replace(/\|/g, '/');

export async function ledgerMarkdown(f: LedgerFacts, day: string, local?: LocalStats | null): Promise<string> {
  const gs = groups(f.jobs);
  const tpm = tokensPerMinute(f.jobs);
  const top = rank(gs, tpm).slice(0, 10);
  const codex = f.jobs.filter((j) => j.tokens !== null);
  const idle = f.jobs.filter((j) => j.noChange || j.noOutput);
  const mis = await screenMisjudged(f);
  const acts: Record<string, number> = {};
  for (const d of f.decisions) acts[d.act] = (acts[d.act] ?? 0) + 1;
  const rep = repeatedInputs(f.jobs).slice(0, 8);
  const gradedBy: Record<string, number> = {};
  for (const v of f.verdicts) { const k = v.grader.replace(/@.*/, ''); gradedBy[k] = (gradedBy[k] ?? 0) + 1; }
  const L = [
    `# 토큰 장부 — 최근 7일 (${day})`,
    '',
    '읽기만 하고 LLM 은 쓰지 않았다. 원천: ~/jobs/*/msg-job.json · run.log 끝의 `tokens used` · REPORT.md · ~/.msg/loop/{decisions,verdicts,metrics}.jsonl.',
    `잡 ${f.jobs.length}개 (Claude ${f.jobs.filter((j) => j.engine === 'claude').length} · Codex ${f.jobs.filter((j) => j.engine === 'codex').length} · hermes ${f.jobs.filter((j) => j.engine === 'hermes').length}). 토큰이 기록된 잡은 ${codex.length}개(합 ${fmtTok(codex.reduce((a, j) => a + (j.tokens ?? 0), 0))}). **Claude 잡은 잡별 토큰 기록이 없어** 실행 분(루프 metrics)으로 대신 본다 — Codex 의 분당 토큰(${fmtTok(tpm)})으로 환산한 값은 *추정*이다.`,
    `결과가 '변화 없음'(REPORT 가 변경·이상 없음이라 적음)이거나 산출물이 없는 잡: ${idle.length}개 (${pct(idle.length, f.jobs.length)}).`,
    '',
    '## 상위 10개 묶음',
    '| 순위 | 묶음 (시작 경위 · 엔진 · 탭) | 잡 | 토큰 | 실행 분 | 변화 없음 | 절감 상한/주 |',
    '|---:|---|---:|---:|---:|---:|---|',
    ...top.map((g, i) => `| ${i + 1} | ${cell(g.key)} | ${g.jobs} | ${g.tokenJobs ? `${fmtTok(g.tokens)}${g.tokenJobs < g.jobs ? ` (${g.tokenJobs}건 기록)` : ''}` : '기록 없음'} | ${Math.round(g.minutes)} | ${g.noChange + g.noOutput}/${g.jobs} (${pct(g.noChange + g.noOutput, g.jobs)}) | ${g.saveTokens ? `${fmtTok(g.saveTokens)} 토큰` : ''}${g.saveTokens && g.saveMinutes ? ' + ' : ''}${g.saveMinutes ? `${Math.round(g.saveMinutes)}분${tpm ? ` (≈${fmtTok(g.saveMinutes * tpm)} 추정)` : ''}` : g.saveTokens ? '' : '—'} |`),
    '',
    '절감 상한 = 그 묶음에서 변화가 없었던 잡이 전부 게이트에 걸러진다고 가정한 값. 실제 절감은 입력이 같은 경우만이라 더 작다.',
    '',
    '## 시작 경위별 (전체)',
    '| 경위 | 잡 | 변화 없음·산출물 없음 |', '|---|---:|---:|',
    ...(['목표 실행', '돌려보냄', '담당 점검', '이어서', '직접'] as JobKind[]).map((k) => { const l = f.jobs.filter((j) => j.kind === k); return `| ${k} | ${l.length} | ${l.filter((j) => j.noChange || j.noOutput).length} (${pct(l.filter((j) => j.noChange || j.noOutput).length, l.length)}) |`; }),
    '',
    '## 루프 결정 (7일)',
    Object.entries(acts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · '),
    `채점 방식: ${Object.entries(gradedBy).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · ')} (rules:* 는 LLM 없이 규칙으로 채점).`,
    '',
    '## 화면 오판 (돌려보냄 연쇄의 주범)',
    `'화면 항목인데 라이브 샷 부족' 으로 55점 캡이 걸린 채점 ${mis.total}건. 그중 REPORT 가 화면을 만지지 않았다고 적은 잡의 것(수정 후엔 걸리지 않음) 약 ${mis.wrong}건${Object.keys(mis.byTab).length ? ` — 탭별 ${Object.entries(mis.byTab).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · ')}` : ''}. (REPORT 문장만으로 다시 판정한 추정치; 커밋 diff 는 보지 않음)`,
    '',
    '## 예상 절감 (게이트별, 주당)',
    ...(() => {
      const sb = f.jobs.filter((j) => j.kind === '돌려보냄');
      const sbTok = sb.reduce((a, j) => a + (j.tokens ?? (j.minutes ?? 0) * tpm), 0);
      const share = mis.total ? mis.wrong / mis.total : 0;
      const gated = f.jobs.filter((j) => (j.kind === '목표 실행' || j.kind === '담당 점검') && (j.noChange || j.noOutput));
      const gTok = gated.reduce((a, j) => a + (j.tokens ?? (j.minutes ?? 0) * tpm), 0);
      return [
        `- 화면 오판 고침: 돌려보냄 잡 ${sb.length}개(≈${fmtTok(sbTok)} 토큰 상당, Claude 분은 환산) × 화면 캡 채점 중 오판 비율 ${Math.round(share * 100)}% → 상한 약 ${fmtTok(sbTok * share)} 토큰/주 (돌려보냄 중 화면 사유가 아닌 것도 섞여 있어 실제는 더 작을 수 있음).`,
        `- 입력 지문 게이트(목표 실행·담당 점검): 변화 없음·산출물 없음으로 끝난 잡 ${gated.length}개 ≈ ${fmtTok(gTok)} 토큰/주가 상한. 입력이 바뀐 경우는 그대로 돌기 때문에 실제는 이 중 일부.`,
        '- 위 두 값은 겹치지 않게 서로 다른 잡 집합(돌려보냄 / 목표 실행·담당 점검)에서 뽑았다. Claude 잡의 토큰은 기록이 없어 분 × Codex 분당 토큰으로 환산한 추정이다.',
      ];
    })(),
    '',
    ...(local ? [
      `## 로컬 LLM (EVO) — 최근 ${local.days}일`,
      local.enabled ? `로컬이 대신 답한 호출 ${local.ok}건, 로컬이 못 받아 Claude 로 돌아간 호출 ${local.fallback}건. 로컬이 처리한 토큰(상자가 센 입력+출력) ${fmtTok(local.tokensSaved)} = Claude 에 안 간 양.${local.breaker ? ' 지금은 EVO 가 응답이 없어 잠시 건너뛰는 중.' : ''}` : '꺼져 있음 (MSG_LOCAL_LLM=0).',
      ...(local.jobs.length ? ['| 일 | 호출 | 로컬 성공 | 되돌림 | 평균 지연 | 토큰 |', '|---|---:|---:|---:|---:|---:|', ...local.jobs.map((j) => `| ${j.job} | ${j.calls} | ${j.ok} | ${j.fallback} | ${j.avgMs}ms | ${fmtTok(j.tokens)} |`)] : []),
      '',
    ] : []),
    '## 같은 입력을 다시 돌린 것 (제목이 3번 이상)',
    ...(rep.length ? ['| 제목 | 횟수 | 2번째부터의 토큰 | 분 |', '|---|---:|---:|---:|', ...rep.map((r) => `| ${cell(r.title)} | ${r.n} | ${r.tokens ? fmtTok(r.tokens) : '—'} | ${r.minutes} |`)] : ['없음']),
    '',
  ];
  return L.join('\n');
}

/* ───────── collectors (read-only) ───────── */

const readJson = async <T>(f: string): Promise<T | null> => { try { return JSON.parse(await fs.readFile(f, 'utf8')) as T; } catch { return null; } };
async function head(f: string, n: number): Promise<string | null> {
  let h: fs.FileHandle | null = null;
  try { h = await fs.open(f, 'r'); const b = Buffer.alloc(n); const { bytesRead } = await h.read(b, 0, n, 0); return b.subarray(0, bytesRead).toString('utf8'); } catch { return null; } finally { await h?.close(); }
}
async function tail(f: string, n: number): Promise<string> {
  let h: fs.FileHandle | null = null;
  try { h = await fs.open(f, 'r'); const { size } = await h.stat(); const len = Math.min(n, size); const b = Buffer.alloc(len); await h.read(b, 0, len, size - len); return b.toString('utf8'); } catch { return ''; } finally { await h?.close(); }
}
export const codexTokens = (logTail: string): number | null => { const m = [...logTail.matchAll(/tokens used\s*\n\s*([\d,]+)/g)].pop(); return m ? Number(m[1]!.replace(/,/g, '')) : null; };
async function jsonl<T>(f: string, since: number): Promise<T[]> {
  const raw = await fs.readFile(f, 'utf8').catch(() => '');
  const out: T[] = [];
  for (const l of raw.split('\n')) { if (!l) continue; try { const o = JSON.parse(l) as { ts?: string; at?: string }; if (Date.parse(o.ts ?? o.at ?? '') >= since) out.push(o as T); } catch { /* a torn line */ } }
  return out;
}

/** One pass over ~/jobs (stat + two small reads for the jobs of the week). */
export async function collectLedger(home: string, now = Date.now()): Promise<LedgerFacts> {
  const since = now - 7 * 86400_000;
  const jobsDir = path.join(home, 'jobs');
  const loopDir = path.join(home, '.msg', 'loop');
  const metrics = await jsonl<{ run: string; durationMs?: number }>(path.join(loopDir, 'metrics.jsonl'), since);
  const dur = new Map(metrics.map((m) => [m.run.replace(/^jobs:/, ''), (m.durationMs ?? 0) / 60000]));
  const jobs: LedgerJob[] = [];
  for (const name of await fs.readdir(jobsDir).catch(() => [] as string[])) {
    const dir = path.join(jobsDir, name);
    const mj = await readJson<{ engine?: string; mode?: string; title?: string; startedAt?: string; loop?: { root?: string; fix?: number }; nextOf?: string }>(path.join(dir, 'msg-job.json'));
    if (!mj?.startedAt || Date.parse(mj.startedAt) < since) continue;
    const report = await head(path.join(dir, 'REPORT.md'), 6000);
    const root = mj.loop?.root ?? null;
    const outFiles = await fs.readdir(path.join(dir, 'out')).catch(() => [] as string[]);
    const st = report ? /STATUS:\s*(DONE|BLOCKED)/i.exec(report)?.[1]?.toUpperCase() : null;
    jobs.push({
      name, startedAt: mj.startedAt, engine: mj.engine ?? '?', mode: mj.mode ?? '?', title: mj.title ?? name,
      kind: kindOf(mj.loop, mj.nextOf), tab: /^goal:([a-z]+):/.exec(root ?? '')?.[1] ?? mj.mode ?? '?', root,
      tokens: mj.engine === 'codex' ? codexTokens(await tail(path.join(dir, 'run.log'), 4096)) : null,
      minutes: dur.get(name) ?? null, hasReport: !!report, noChange: reportNoChange(report), noOutput: !report && !outFiles.length,
      status: st === 'DONE' ? 'done' : st === 'BLOCKED' ? 'blocked' : 'none',
    });
  }
  const verdicts = (await jsonl<{ run: string; tab: string; pass: boolean; score: number; grader: string; issues?: string[]; ts: string }>(path.join(loopDir, 'verdicts.jsonl'), since)).map((v) => ({ run: v.run, tab: v.tab, pass: v.pass, score: v.score, grader: v.grader ?? '', issues: v.issues ?? [], at: v.ts }));
  const decisions = await jsonl<LedgerFacts['decisions'][number]>(path.join(loopDir, 'decisions.jsonl'), since);
  return { now, jobs, verdicts, decisions, reportOf: (job) => head(path.join(jobsDir, job, 'REPORT.md'), 6000) };
}
