/**
 * 하네스 사실: what the harness itself checked about a run, attached to its REPORT before grading so neither the worker
 * nor the grader has to restate it (2026-11-20: loop jobs kept missing on "끝줄 불일치 · 종료 코드 없음 · 커밋 없음" while the
 * work was there). Collected from the job folder and git, never from what the report claims:
 *  - each `evidence/<name>.txt.command` (msg-evidence writes it): the command, its `.rc` exit code, the last lines;
 *  - the outputs: files under the job's `out/` and every `산출물: <path>` the report names — size, sha256, made this run;
 *  - the commits: the branch's and the cited ones, with `merge-base --is-ancestor <h> main` and `branch --contains`.
 * The facts go to `<job>/harness-facts.json` and into REPORT.md as a marked section just above the STATUS line.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface HarnessCheck { name: string; command: string; rc: number | null; tail: string[]; fresh: boolean; /** evidence file mtime (ms) */ at?: number }
export interface HarnessOutput { path: string; size: number; sha: string; fresh: boolean; cited?: boolean }
export interface HarnessCommit { hash: string; subject: string; repo: string; inMain: boolean; branches: string[] }
export interface HarnessFacts {
  checks: HarnessCheck[]; outputs: HarnessOutput[]; missing: string[]; commits: HarnessCommit[];
  /** passing or unrecorded checks left out over MAX_CHECKS (a failed one is never left out) */
  checksCut?: number;
}

export const HARNESS_HEAD = '## 하네스 사실 (자동)';
const HARNESS_END = '<!-- /하네스 사실 -->';
export const HARNESS_FILE = 'harness-facts.json';
export const MAX_CHECKS = 10;
const MAX_READ = 200, MAX_OUTPUTS = 12, MAX_COMMITS = 8, TAIL = 5;

export type Git = (cwd: string, args: string[]) => Promise<string | null>;

/** `산출물: <path>` lines in a report — the paths, `~/` kept as written. */
export function outputsCited(report: string | null): string[] {
  const out = new Set<string>();
  for (const l of (report ?? '').split('\n')) {
    const m = /^[\s>*_`-]*산출물\s*[:：]\s*(.+)$/.exec(l);
    if (!m) continue;
    for (const p of m[1]!.matchAll(/`?((?:~\/|\/|out\/|\.\/)[^\s`,;)]+)`?/g)) { out.add(p[1]!.replace(/[.:]+$/, '')); if (out.size >= MAX_OUTPUTS) break; }
  }
  return [...out];
}

const tailOf = (t: string): string[] =>
  // eslint-disable-next-line no-control-regex
  t.replace(/\x1b\[[0-9;]*m/g, '').split('\n').map((l) => l.trim()).filter(Boolean).slice(-TAIL).map((l) => l.slice(0, 200));

async function sha(f: string): Promise<string> {
  const b = await fs.readFile(f);
  return createHash('sha256').update(b).digest('hex').slice(0, 16);
}

/**
 * The checks the section and the grade see: every failed one (rc not 0), and the passing runs of the same command after
 * it (they turn a red-then-green retry into history, unresolvedFailures), then the others newest first up to `max`.
 * Failed first, so a cut never hides a failure. `cut` = how many were left out. Pure.
 */
export function pickChecks(all: HarnessCheck[], max: number): { checks: HarnessCheck[]; cut: number } {
  const failed = all.filter((c) => c.rc !== null && c.rc !== 0);
  const keep = new Set<HarnessCheck>(failed);
  for (const f of failed) for (const g of all) if (g.rc === 0 && g.command === f.command && (g.at ?? 0) >= (f.at ?? 0)) keep.add(g);
  const rest = all.filter((c) => !keep.has(c)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  for (const c of rest) { if (keep.size >= max) break; keep.add(c); }
  const rank = (c: HarnessCheck) => (c.rc !== null && c.rc !== 0 ? 0 : 1);
  const checks = all.filter((c) => keep.has(c)).sort((a, b) => rank(a) - rank(b));
  return { checks, cut: all.length - checks.length };
}

export async function collectHarnessFacts(o: { jobDir: string; cwd: string | null; report: string | null; since: number; home: string; git: Git; branchCommits: string[] | null; citedHashes: string[] }): Promise<HarnessFacts> {
  const abs = (p: string) => (p.startsWith('~/') ? path.join(o.home, p.slice(2)) : path.isAbsolute(p) ? p : path.join(o.jobDir, p));
  const tilde = (p: string) => (p.startsWith(o.home + '/') ? `~/${p.slice(o.home.length + 1)}` : p);
  // checks: every one read (up to MAX_READ), then the failed ones all kept and the rest cut to MAX_CHECKS, newest first
  // (2026-11-20: names cut at 10 in name order left a video run's four red `source-*` fetches out, and it passed)
  const all: HarnessCheck[] = [];
  const evDir = path.join(o.jobDir, 'evidence');
  const names = (await fs.readdir(evDir).catch(() => [] as string[])).filter((n) => n.endsWith('.command')).sort();
  for (const n of names.slice(0, MAX_READ)) {
    const base = n.slice(0, -'.command'.length);
    const command = ((await fs.readFile(path.join(evDir, n), 'utf8').catch(() => '')).split('\n')[0] ?? '').trim().slice(0, 300);
    const rcText = await fs.readFile(path.join(evDir, `${base}.rc`), 'utf8').catch(() => null);
    const rc = rcText !== null && /^\s*-?\d+\s*$/.test(rcText) ? Number(rcText.trim()) : null;
    const st = await fs.stat(path.join(evDir, base)).catch(() => null);
    const text = st ? await fs.readFile(path.join(evDir, base), 'utf8').then((t) => t.slice(-8192), () => '') : '';
    all.push({ name: `evidence/${base}`, command, rc, tail: tailOf(text), fresh: !!st && st.mtimeMs >= o.since, ...(st ? { at: st.mtimeMs } : {}) });
  }
  const { checks, cut } = pickChecks(all, MAX_CHECKS);
  const checksCut = cut + Math.max(0, names.length - MAX_READ);
  // outputs
  const outputs: HarnessOutput[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();
  const add = async (f: string, label: string, cited = false) => {
    if (seen.has(f) || outputs.length >= MAX_OUTPUTS) return;
    seen.add(f);
    const st = await fs.stat(f).catch(() => null);
    if (!st) { missing.push(label); return; }
    if (st.isDirectory()) {
      const es = await fs.readdir(f, { withFileTypes: true }).catch(() => []);
      for (const e of es.filter((x) => x.isFile()).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 6)) await add(path.join(f, e.name), tilde(path.join(f, e.name)), cited);
      return;
    }
    if (!st.isFile()) return;
    outputs.push({ path: label, size: st.size, sha: await sha(f).catch(() => '?'), fresh: st.mtimeMs >= o.since, ...(cited ? { cited } : {}) });
  };
  for (const p of outputsCited(o.report)) await add(abs(p), p, true);
  const outDir = path.join(o.jobDir, 'out');
  for (const e of (await fs.readdir(outDir, { withFileTypes: true }).catch(() => [])).filter((x) => x.isFile() && x.name !== 'REPORT.md').sort((a, b) => a.name.localeCompare(b.name))) {
    await add(path.join(outDir, e.name), tilde(path.join(outDir, e.name)));
  }
  // commits
  const commits: HarnessCommit[] = [];
  const repos = [...new Set([o.cwd, path.join(o.home, 'ai-msg')].filter((x): x is string => !!x))];
  const hashes = [...new Set([...(o.branchCommits ?? []).map((l) => l.split(' ')[0]!), ...o.citedHashes])].slice(0, MAX_COMMITS * 2);
  for (const h of hashes) {
    if (commits.length >= MAX_COMMITS) break;
    for (const repo of repos) {
      const l = (await o.git(repo, ['log', '-1', '--format=%h %s', h, '--']))?.trim();
      if (!l) continue;
      const short = l.split(' ')[0]!;
      if (commits.some((c) => c.hash === short)) break;
      const inMain = (await o.git(repo, ['merge-base', '--is-ancestor', short, 'main'])) !== null;
      const br = (await o.git(repo, ['branch', '--contains', short, '--format=%(refname:short)']))?.split('\n').map((x) => x.trim()).filter(Boolean) ?? [];
      commits.push({ hash: short, subject: l.slice(short.length + 1, 120), repo: tilde(repo), inMain, branches: br.slice(0, 4) });
      break;
    }
  }
  return { checks, outputs, missing, commits, ...(checksCut ? { checksCut } : {}) };
}

/** The REPORT section (no `테스트:` or `STATUS` line in it, so it never changes what the report itself claims). */
export function harnessSection(h: HarnessFacts): string {
  const out = [HARNESS_HEAD, '하네스가 채점 직전에 잡 폴더·git 에서 직접 확인한 것. 작업자가 쓴 줄이 아니다.'];
  const red = h.checks.filter((c) => c.rc !== null && c.rc !== 0).length;
  out.push(`- 확인 명령 ${h.checks.length}개${h.checks.length ? '' : ' (evidence/*.command 없음)'}${red ? ` · 실패 ${red}개 먼저` : ''}${h.checksCut ? ` · 통과·미기록 ${h.checksCut}개는 잘라서 안 보임(실패는 전부 포함)` : ''}`);
  for (const c of h.checks) out.push(`  - ${c.name} · 종료 코드 ${c.rc ?? '기록 없음'}${c.fresh ? '' : ' · 이전 실행 것'} · \`${c.command || '명령 미기록'}\` · 끝줄 \`${(c.tail.at(-1) ?? '(빈 출력)').replace(/`/g, "'")}\``);
  out.push(`- 산출물 ${h.outputs.length}개${h.missing.length ? ` · 없음 ${h.missing.length}개 (${h.missing.join(', ')})` : ''}`);
  for (const f of h.outputs) out.push(`  - ${f.path} · ${f.size}B · sha256 ${f.sha}…${f.fresh ? ' · 이번 실행에서 만듦' : ' · 이전부터 있던 것'}`);
  out.push(`- 커밋 ${h.commits.length}개`);
  for (const c of h.commits) out.push(`  - ${c.hash} ${c.subject} (${c.repo}) · main ${c.inMain ? '포함' : '미포함'}${c.branches.length ? ` · 브랜치 ${c.branches.join(', ')}` : ''}`);
  out.push(HARNESS_END);
  return out.join('\n');
}

/** The report with the section put (or replaced) just above its last STATUS line, or at the end when there is none. */
export function withHarnessSection(report: string, section: string): string {
  let text = report;
  const a = text.indexOf(HARNESS_HEAD), b = text.indexOf(HARNESS_END);
  if (a >= 0 && b > a) text = (text.slice(0, a).trimEnd() + '\n' + text.slice(b + HARNESS_END.length).replace(/^\n+/, '\n')).trimEnd() + '\n';
  const lines = text.replace(/\s+$/, '').split('\n');
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (/^[\s>*_`#-]*STATUS:/.test(lines[i]!)) { at = i; break; }
  if (at < 0) return `${lines.join('\n')}\n\n${section}\n`;
  return [...lines.slice(0, at), '', section, '', ...lines.slice(at)].join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

/**
 * Fresh failed checks the run did not later fix: a red run (test first, a retry) whose same command passed afterwards is
 * history, not a failure (2026-11-20: a video run's three red `verify.py` runs before the green one capped it at 60).
 */
export function unresolvedFailures(checks: HarnessCheck[] | null | undefined): HarnessCheck[] {
  const fresh = (checks ?? []).filter((c) => c.fresh);
  return fresh.filter((c) => c.rc !== null && c.rc !== 0 && !fresh.some((g) => g.rc === 0 && g.command === c.command && (g.at ?? 0) >= (c.at ?? 0)));
}

/** What the run made, from the harness facts alone: the base of the output-first grade. Pure. */
export function deliverableOf(h: HarnessFacts | null | undefined): { passed: number; failed: number; outputs: number; commits: number; inMain: number; strong: boolean; any: boolean; why: string } {
  const fresh = (h?.checks ?? []).filter((c) => c.fresh);
  const passed = fresh.filter((c) => c.rc === 0).length;
  const failed = unresolvedFailures(h?.checks).length;
  const outputs = (h?.outputs ?? []).filter((f) => f.fresh && f.size > 0).length;
  const commits = h?.commits.length ?? 0;
  const inMain = (h?.commits ?? []).filter((c) => c.inMain).length;
  const made = outputs > 0 || commits > 0;
  const any = made && passed > 0 && failed === 0;
  // no model call only for what cannot be faked by a stray file: a commit in main, or an output the REPORT declares
  // (`산출물:`) made this run together with a commit (fable mid-review 2026-11-20: an empty or trivial commit alone is not it)
  const declared = (h?.outputs ?? []).filter((f) => f.fresh && f.size > 0 && f.cited).length;
  const strong = any && (inMain > 0 || (declared > 0 && commits > 0));
  const why = `확인 명령 통과 ${passed}·실패 ${failed}${h?.checksCut ? `(잘림 ${h.checksCut})` : ''} · 새 산출물 ${outputs} · 커밋 ${commits}(main 포함 ${inMain})`;
  return { passed, failed, outputs, commits, inMain, strong, any, why };
}

/** Collect, write `harness-facts.json`, put the section in REPORT.md; returns the facts and the new report text. */
export async function attachHarnessFacts(o: Parameters<typeof collectHarnessFacts>[0]): Promise<{ facts: HarnessFacts; report: string | null }> {
  const facts = await collectHarnessFacts(o);
  await fs.writeFile(path.join(o.jobDir, HARNESS_FILE), JSON.stringify(facts, null, 2) + '\n').catch(() => {});
  // the whole file, not the grader's 64 KB tail: the section must never cut a long report
  const file = path.join(o.jobDir, 'REPORT.md');
  const full = o.report === null ? null : await fs.readFile(file, 'utf8').catch(() => null);
  if (full === null) return { facts, report: o.report };
  const next = withHarnessSection(full, harnessSection(facts));
  if (next !== full) await fs.writeFile(file, next).catch(() => {});
  return { facts, report: next.slice(-64 * 1024) };
}
