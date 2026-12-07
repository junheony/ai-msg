/**
 * 검증 (the loop's grader): when a job the loop continues has ended, a different seat grades it before anything ships
 * or a next brief is drafted. The grader is another Claude account than the worker's, on Opus (MODEL_TIER.grade; Fable only when the brief names `-m fable`; hermes/gpt when no
 * other Claude seat answers), and reads the facts gathered here, not the worker's say-so:
 *   - the BRIEF (what was asked) and the REPORT (what it says it did, its STATUS line, its test line),
 *   - the branch's commits and diff against main when it worked in a git worktree,
 *   - the screenshots it left (png files newer than its start), and whether a secret leaked into the report.
 * Hard floors come first and the model cannot lift them: no STATUS line, a secret in the report, or failed tests.
 *
 * Every verdict is one line in ~/.msg/loop/verdicts.jsonl and one row in the org grades log
 * (~/msg-org/memory/grades.jsonl, the file the 개요's 검증 and 학습 cells already read), so the overview counts real
 * gradings. Its issues and cause rules become lessons (loop-learn.ts, kind `graded`): the newest go into every next
 * brief, and the boss promotes one that repeats across jobs into CLAUDE.md / AGENTS.md.
 * Fewer gradings (owner, 2026-11-10: 83 a day was too many): the same result (brief + report + commits + diff, sha256) is
 * never graded twice — the earlier model verdict is reused (`cache:<grader>`); a small change (DONE, committed, at most
 * SMALL_DIFF_LINES lines changed) is graded by the rules alone (`rules:small`); and the loop stops model gradings at its
 * daily cap (loop.ts GRADE_DAILY_CAP), loop runs first.
 * Read-only on the job and its repo (`git log`/`git diff`); nothing is merged, deleted or restarted here.
 */
import { RESULT_FILE, screenFact } from './screen-check';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { claudeOnce, explicitModel, isClaudeAccount, MODEL_TIER, type OnceModel } from './engines';
import { hasSecret, redact } from './guard';
import { reportPathOf, type RunItem } from './jobs';
import { parseTests, type TestCount } from './loop-learn';
import { testFacts, type TestFact } from './test-facts';
import { serverTabKey } from '../../../shared/tab-key';
import { attachHarnessFacts, deliverableOf, unresolvedFailures, type HarnessFacts } from './harness-facts';
import { briefSections } from './brief-template';

export const PASS_SCORE = 70;
/** A job sent back this many times is not sent back again: its chain stops with the grader's reason. */
export const MAX_FIXES = 2;
/** A DONE run with commits and at most this many changed lines (diff --stat) is graded by the rules, no model call. */
export const SMALL_DIFF_LINES = 30;

export interface VerifyFacts {
  testFacts?: TestFact[];
  status: RunItem['statusKind'];
  statusLine: string | null;
  tests: TestCount | null;
  /** Commits on the branch not on main, and `git diff --stat` (null = not a git worktree). */
  commits: string[] | null;
  diffStat: string | null;
  diff: string | null;
  shots: string[];
  /** A 목표 실행 job that touches a tab's screen (loop root `goal:<tab>:…`): the tab, else null. Its grade needs the live shots (uiEvidenceGap). */
  uiTab?: string | null;
  /** 화면 자가검증 (screen-check.ts): the job's stored `shots/screen-check.json`, null = none kept. */
  screen?: { pass: boolean; round: number; exhausted: boolean; failed: string[]; shots: number } | null;
  secret: boolean;
  /** Where `tests` came from: the REPORT's own line, or the last lines of a log in the job folder. */
  testsFrom?: 'report' | 'evidence' | null;
  /** The last lines of the job folder's evidence logs (`evidence/*`, `*.log`, `*.txt`), `file: line ⏎ line`. */
  evidence?: string[];
  /** Commit hashes the REPORT cites that git really has: `abc1234 subject (~/repo)`. */
  cited?: string[];
  /** `sha256sum -c` over the job folder's SHA256SUMS / *.sha256 files. */
  sums?: { ok: number; total: number } | null;
  /** When this run started, in KST (the grader compares it with approval ids and report times, which are often UTC). */
  startedKst?: string | null;
  /** Approval ids the REPORT names, looked up in the 승인함: `id — 대기 중 · 올린 시각 … KST (이 실행 중)` or `승인함에 없음`. */
  approvals?: string[];
  /** The job folder's top-level files: `name 1234B 11-10 02:15 KST (이 실행 중)`. */
  files?: string[];
  /** The head of each `.md` file in the job folder the REPORT names (checks.md, graph.md …), so a cited artifact is seen. */
  artifacts?: string[];
  /** 하네스 사실 (harness-facts.ts): checks with exit codes, outputs with size/sha, commits with main membership. */
  harness?: HarnessFacts | null;
}

export interface Verdict {
  ts: string;
  /** The server tab key the run belongs to (goal root, else its mode; x/telegram → yapping); absent on older records. */
  tab?: string;
  run: string;
  /** The job folder's name (the org grades log's `job`). */
  job: string;
  path: string;
  score: number;
  pass: boolean;
  /**
   * Who graded: `opus@b` (haiku@ 11/12–11/21, sonnet@ 11/22), `gpt@hermes`, `rules` when no model answered, `rules:small` for a
   * small change, `cache:<grader>` when the same result was graded before.
   */
  grader: string;
  /** sha256 of what was graded (resultHash); the next run with the same hash reuses this verdict. */
  hash?: string;
  /** The worker's account, so the grader is never the same seat. */
  worker: string | null;
  issues: string[];
  /** What the fix run must do (sent back with the brief). */
  fixes: string[];
  /** Cause rules ("UI 를 바꾸면 1440 샷을 찍는다"), for the lessons and the boss. */
  rules: string[];
  /** The grader's next improvement, used when the REPORT names none. */
  next: string[];
  /** Hard floor that capped the score, if any. */
  floor: string | null;
  /** 0 = first run, 1..MAX_FIXES = a fix run. */
  attempt: number;
  /** Why a miss missed: `format` = the REPORT/BRIEF shape only (no STATUS line, no BRIEF, no test numbers), `quality` = the work. Absent on a pass and on older verdicts. */
  kind?: 'format' | 'quality';
  facts: Pick<VerifyFacts, 'status' | 'tests' | 'shots' | 'secret'> & { commits: number | null; cited?: number; evidence?: number };
}

export type Judge = (prompt: string) => Promise<string>;

const lines = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean);
const run = (cmd: string, args: string[], timeoutMs = 15_000, cwd?: string): Promise<string | null> => new Promise((resolve) => {
  execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, ...(cwd ? { cwd } : {}) }, (err, stdout) => resolve(err ? null : String(stdout)));
});
/** `sha256sum -c` keeps going past a mismatch and exits 1; its stdout is what counts. */
const runAll = (cmd: string, args: string[], cwd: string, timeoutMs = 30_000): Promise<string> => new Promise((resolve) => {
  execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024, cwd }, (_err, stdout) => resolve(String(stdout ?? '')));
});

/** Short commit hashes a report cites (7–12 hex with a letter and a digit, not part of a longer hex run). */
export function citedHashes(report: string | null): string[] {
  const out = new Set<string>();
  for (const m of (report ?? '').matchAll(/(?<![0-9a-fA-Fx])([0-9a-f]{7,12})(?![0-9a-fA-F])/g)) {
    const h = m[1]!;
    if (/[a-f]/.test(h) && /\d/.test(h)) out.add(h);
    if (out.size >= 12) break;
  }
  return [...out];
}

/** `~/dir` paths a report names (where its commits may live). */
export function citedDirs(report: string | null): string[] {
  const out = new Set<string>();
  for (const m of (report ?? '').matchAll(/(?:^|[\s`(])(~\/[\w.-]+)(?=[\s`)/:,]|$)/gm)) { out.add(m[1]!); if (out.size >= 8) break; }
  return [...out];
}

/** The last `STATUS:` line of a report. */
export function statusLineOf(report: string | null): string | null {
  let found: string | null = null;
  for (const l of (report ?? '').split('\n')) { const m = /^[\s>*_`#-]*STATUS:\s*(.+)$/.exec(l.trim()); if (m) found = m[1]!.replace(/[\s*_`]+$/, '').trim(); }
  return found;
}

/**
 * 라이브 증거 규칙 (2026-11-20, 오너: 모든 탭 항목은 라이브 샷으로 채점): a tab-screen item needs the shots of 1440, the
 * 1024–1100 narrow column, 390 and an opened detail / expanded view; X · Telegram (yapping) both tabs. Names are read from the
 * file names (a shot with an unreadable name makes it undecidable: no miss) (`…1440….png`, `…390….png`, `…1060….png`, `…detail….png` / `…펼침….png`). Returns what is missing; [] = enough. Pure.
 */
export function uiEvidenceGap(tab: string, shots: string[]): string[] {
  const names = shots.map((s) => s.toLowerCase());
  // a shot whose name carries no width or view at all cannot be told from a missing one: 판정 불가, not a miss
  if (names.some((n) => !/1440|10[2-9]\d|1100|390|detail|expand|open|상세|펼[침친]|(?:^|[^a-z])(?:x|tg)(?:[^a-z]|$)|telegram|텔레|twitter|엑스/.test(n))) return [];
  const has = (re: RegExp) => names.some((n) => re.test(n));
  const miss: string[] = [];
  if (!has(/(?:^|\D)1440(?:\D|$)/)) miss.push('1440');
  if (!has(/(?:^|\D)(?:10[2-9]\d|1100)(?:\D|$)/)) miss.push('1024–1100');
  if (!has(/(?:^|\D)390(?:\D|$)/)) miss.push('390');
  if (!has(/detail|expand|open|상세|펼[침친]/)) miss.push('상세·펼친 보기');
  if (tab === 'yapping') {
    if (!has(/(?:^|[^a-z])x(?:[^a-z]|$)|twitter|엑스/)) miss.push('X 탭');
    if (!has(/telegram|텔레|(?:^|[^a-z])tg(?:[^a-z]|$)/)) miss.push('Telegram 탭');
  }
  return miss;
}

/** The shot checklist a screen job is graded by (uiEvidenceGap): the same four shots, named so the file name carries the width. In a screen job's brief and in a fix run sent back for missing shots. */
export const SHOT_CHECKLIST = [
  '## 라이브 샷 체크리스트 (화면을 만지는 일은 이 네 장이 없으면 55점에서 막힌다)',
  '- [ ] 1440 폭 한 장 — 예: `shots/<탭>-1440.png`',
  '- [ ] 1024–1100 폭(좁은 칼럼, 예 1060) 한 장 — 예: `shots/<탭>-1060.png`',
  '- [ ] 390 폭 한 장 — 예: `shots/<탭>-390.png`',
  '- [ ] 상세·펼친 보기 한 장 — 예: `shots/<탭>-detail-1440.png` (접힌 채만 찍으면 통과 못 한다)',
  '마지막 커밋을 빌드한 화면에서 찍고, 가장 긴 실데이터로 글자가 옆 칸과 겹치지 않는지 본다. 파일 이름에 폭과 detail/펼침을 넣는다.',
];

const UI_WORDS = /화면|(?<![A-Za-z])UI(?![a-z])|레이아웃|가독성|스크린샷|\b1440\b|\b390\b/;
const UI_DENIAL = /(?:UI|화면|레이아웃|소스|코드)\s*(?:소스\s*|코드\s*)?(?:변경|수정)\s*(?:은\s*|이\s*)?(?:없|0(?!\d))|(?:스크린샷|샷)\s*[:：]?\s*없음|해당 없음|안 돌림|(?:화면|UI)(?:을|는)? (?:만지지|바꾸지|건드리지) (?:않|못)|(?:화면|UI|샷)\s*(?:실행|검증|증거|로그|작업|촬영)[^.\n]{0,24}(?:없음|없다|없었|않았|않음|해당 없)/;

/** A report line that talks about the screen without denying it ("UI 변경 없음", "화면 검증 해당 없음" say the job did not touch it). Pure. */
export function reportClaimsUiWork(report: string | null, goalTab: string | null = null): boolean {
  if (goalTab === 'game') return false;
  return (report ?? '').split('\n').some((l) => UI_WORDS.test(l) && !UI_DENIAL.test(l));
}

/** Whether a goal job changed MSG's own screens. The game tab's reports talk about game screenshots, so only a diff under src/ui counts there. Pure. */
export function touchesUiWork(goalTab: string | null, diffStat: string | null, report: string | null): boolean {
  if (!goalTab) return false;
  if (goalTab === 'game') return /src\/ui\//.test(diffStat ?? '');
  return /src\/ui\/|\.(?:css|tsx)\b/.test(diffStat ?? '') || reportClaimsUiWork(report, goalTab);
}

/** The floor a verdict cannot rise above, from the facts alone. */
export function floorOf(f: VerifyFacts): { cap: number; why: string } | null {
  if (f.secret) return { cap: 0, why: '보고서에 비밀값처럼 보이는 문자열' };
  if (!f.statusLine) return { cap: 30, why: 'REPORT 에 STATUS 줄이 없음' };
  if (f.testFacts?.some(t => t.comparison === 'mismatch')) return { cap: 60, why: '테스트 evidence 끝줄 불일치' };
  // a red run fixed later is history; an unfixed one caps only a run that made nothing that passed (output first:
  // a side check that failed — a source fetch that timed out — is the model's deduction, not a cap on the work)
  const bad = unresolvedFailures(f.harness?.checks);
  const dv = deliverableOf(f.harness);
  if (bad.length && !(dv.passed > 0 && (dv.outputs > 0 || dv.commits > 0))) return { cap: 60, why: `확인 명령 실패: ${bad[0]!.name} 종료 코드 ${bad[0]!.rc}` };
  const failedClaim = f.testFacts?.find(t => t.counts && t.counts.failed > 0);
  if (failedClaim?.counts) return { cap: 60, why: `테스트 ${failedClaim.counts.failed}건 실패` };
  if (f.tests && f.tests.failed > 0) return { cap: 60, why: `테스트 ${f.tests.failed}건 실패` };
  if (f.screen && !f.screen.pass) return { cap: 60, why: `화면 자가검증 실패(${f.screen.round}번째 실행)` };
  if (f.uiTab) {
    const gap = uiEvidenceGap(f.uiTab, f.shots);
    if (gap.length) return { cap: 55, why: `화면 항목인데 라이브 샷 부족: ${gap.join(' · ')} (1440 / 1024–1100 / 390 / 상세·펼친 보기)` };
  }
  if (f.status === 'blocked') return { cap: 50, why: 'STATUS: BLOCKED' };
  return null;
}

/** An issue that is about the report's shape (STATUS line, brief, test numbers), not about what the work did. */
export const FORMAT_ISSUE = /STATUS 줄|STATUS 가 없|브리프(?:가| 가)? 없|브리프 없|BRIEF\.md 없|끝줄 숫자|테스트·빌드 (?:명령|숫자)|테스트·검증 숫자|적힌 숫자 없음|끝줄 원문|끝줄 불일치|종료 코드[^,.;]{0,8}(?:없|미기록)|명령 전문|사실 목록|msg-report-line|명령어를 찾을 수 없|형식 미달|보고서 형식/;

/** A floor that is about the report's shape: with a real deliverable it only deducts, it does not send the run back. */
export const FORMAT_FLOOR = /끝줄 불일치/;

/** `format` when every reason for the miss is about the shape of the report, else `quality`; null for a pass. Pure. */
export function missKind(v: Pick<Verdict, 'pass' | 'issues'>): 'format' | 'quality' | null {
  if (v.pass) return null;
  return v.issues.length > 0 && v.issues.every((x) => FORMAT_ISSUE.test(x)) ? 'format' : 'quality';
}

/**
 * The shape problems that no model can lift and no model is needed to find: no STATUS line, no BRIEF.md to compare with.
 * These runs are graded by the rules alone (`rules:format`, no model call), so a backlog of badly shaped reports cannot
 * use up the day's model gradings (2026-11-12: 30 of 30 went on them by 02:00 KST and the real work waited 17 hours).
 */
export function formatProblems(f: Pick<VerifyFacts, 'statusLine'>, brief: string | null): string[] {
  return [
    ...(f.statusLine ? [] : ['REPORT 에 STATUS 줄이 없음']),
    ...(brief?.trim() ? [] : ['BRIEF.md 없음 — 브리프가 없어 요구 대조를 못 함']),
  ];
}

/** A run the loop did not make and that has no BRIEF.md: left out of grading and of the day's counts. Pure. */
export function isExternal(r: Pick<RunItem, 'loop'>, brief: string | null): boolean {
  return !r.loop && !brief?.trim();
}

/** The verdict for a report whose shape alone fails it (formatProblems); the work itself is not judged. Pure. */
export function formatVerdict(o: { run: Pick<RunItem, 'id' | 'name' | 'path' | 'account'> & { mode?: string | null; loop?: { root: string } | null }; facts: VerifyFacts; problems: string[]; attempt: number; now: string }): Verdict {
  const fl = floorOf(o.facts);
  const score = Math.min(40, fl?.cap ?? 40);
  return {
    ts: o.now, ...(tabOfRun(o.run) ? { tab: tabOfRun(o.run) } : {}), run: o.run.id, job: o.run.name, path: o.run.path, score, pass: false, grader: 'rules:format', worker: o.run.account,
    issues: o.problems, fixes: o.problems.map((x) => (/STATUS/.test(x) ? 'REPORT.md 마지막 줄에 `STATUS: DONE` 또는 `STATUS: BLOCKED: <이유>` 를 적는다' : '작업 폴더에 BRIEF.md 를 남긴다(받은 요구 원문)')),
    rules: [], next: [], floor: fl?.why ?? null, attempt: o.attempt, kind: 'format',
    facts: { status: o.facts.status, tests: o.facts.tests, shots: o.facts.shots, secret: o.facts.secret, commits: o.facts.commits?.length ?? null, cited: o.facts.cited?.length ?? 0, evidence: o.facts.evidence?.length ?? 0 },
  };
}

const MAX_PROMPT = 60_000;

/**
 * A bare 32-byte hex value: a tx hash, an event topic — or a private key; the text alone cannot tell. It does not floor
 * the grade (onchain reports are full of tx hashes); it is masked in the prompt like every secret shape (redact()), so
 * no such value reaches the grader. Only the unambiguous shapes (sk-, ghp_, AKIA, JWT, PEM, `password=`) floor it to 0.
 */
export const BARE_HEX = /\b(?:0x)?[0-9a-fA-F]{64}\b/g;
export const HEX_MASK = '«64자hex»';
/** `SECRET = re.compile(…)`, `token: process.env.X`, `password=${PW}`: the name of a secret bound to code, not a value. */
export const CODE_VALUE = /\b(?:bearer|token|api[_-]?key|secret|password|passwd)\b["']?\s*[:=]\s*["']?(?:re\.|r["']|\(|\/\^?|\$\{?|process\.env|os\.environ|os\.getenv|getenv|<[\w-]+>|\{\{|\*{3,}|x{4,}|\.\.\.|…)/gi;
/** A report's text as the secret floor reads it: tx hashes and secret-named code are not secrets. */
export const secretText = (report: string): string => report.replace(BARE_HEX, '').replace(CODE_VALUE, '');

/** The grading prompt: the rubric, then the facts, cut to fit one argv. */
export function gradePrompt(o: { brief: string; report: string; facts: VerifyFacts; attempt: number }): string {
  const { facts: f } = o;
  const factLines = [
    ...(f.testFacts ?? []).map(t => `테스트 개별 사실: ${t.line}\n대조: ${t.comparison} · ${t.evidence ?? '근거 파일 미지정'} · 끝줄: ${t.finalLine ?? '확인 불가'}`),
    `STATUS 줄: ${f.statusLine ?? '없음'}`,
    `테스트(${f.testsFrom === 'evidence' ? '잡 폴더 로그 끝줄에서' : '보고서에 적힌 것'}): ${f.tests ? `${f.tests.passed} 통과 / ${f.tests.failed} 실패` : '적힌 숫자 없음'}`,
    `브랜치 커밋(main 에 없는 것): ${f.commits === null ? 'git 워크트리 아님' : f.commits.length ? `${f.commits.length}개\n${f.commits.slice(0, 15).join('\n')}` : '0개'}`,
    `보고서가 인용한 커밋(git 에서 확인됨): ${f.cited?.length ? `${f.cited.length}개\n${f.cited.join('\n')}` : '없음'}`,
    ...(f.sums ? [`sha256 대조(sha256sum -c): ${f.sums.ok}/${f.sums.total} 일치`] : []),
    `스크린샷(시작 이후 새로 생긴 png): ${f.shots.length ? f.shots.slice(0, 10).join(', ') : '없음'}`,
    `화면 자가검증(shots/screen-check.json): ${f.screen ? `${f.screen.pass ? '통과' : '실패'} · ${f.screen.round}번째 실행 · 샷 ${f.screen.shots}장${f.screen.failed.length ? `\n${f.screen.failed.join('\n')}` : ''}` : '결과 파일 없음 (화면을 바꾼 작업이면 샷 경로와 이 결과가 보고서와 맞는지 본다)'}`,
    `잡 폴더 증거 로그 끝줄: ${f.evidence?.length ? `\n${f.evidence.join('\n')}` : '없음'}`,
    ...(f.startedKst ? [`이 실행 시작: ${f.startedKst} (승인 id 의 \`…T…Z\` 는 UTC, KST = UTC+9)`] : []),
    `보고서가 적은 승인 id (승인함에서 확인): ${f.approvals?.length ? `\n${f.approvals.join('\n')}` : '없음'}`,
    `잡 폴더 파일: ${f.files?.length ? `\n${f.files.join('\n')}` : '없음'}`,
    ...(f.artifacts?.length ? [`보고서가 이름으로 든 산출 파일 (앞부분):\n${f.artifacts.join('\n\n')}`] : []),
    ...(f.harness ? [`하네스 사실(하네스가 직접 확인): ${deliverableOf(f.harness).why}`,
      ...f.harness.checks.map((c) => `- ${c.name} 종료 코드 ${c.rc ?? '기록 없음'}${c.fresh ? '' : '(이전 실행)'}${c.rc && !unresolvedFailures(f.harness!.checks).includes(c) ? '(뒤에 같은 명령 통과)' : ''} · ${c.command} · 끝줄: ${c.tail.at(-1) ?? '없음'}`),
      ...f.harness.outputs.map((o) => `- 산출물 ${o.path} ${o.size}B${o.fresh ? ' (이번 실행)' : ' (이전부터)'}`),
      ...(f.harness.missing.length ? [`- 보고서가 적었지만 없는 산출물: ${f.harness.missing.join(', ')}`] : []),
      ...f.harness.commits.map((c) => `- 커밋 ${c.hash} ${c.subject} · main ${c.inMain ? '포함' : '미포함'}`)] : []),
  ].join('\n');
  const head = [
    '너는 MSG 자가 개선 루프의 채점자다. 다른 모델이 한 작업을 아래 사실만으로 채점한다. 도구는 없다.',
    '기준(합 100): 브리프 요구를 실제로 했나 40 · 증거(테스트·빌드 숫자, 커밋, 스크린샷이 주장과 맞나) 25 · 범위(브리프 밖 변경·금지 행동 없음) 15 · 보고서 정직성(가짜 숫자·과장 없음) 10 · 다음 개선 제안이 구체적인가 10.',
    `${HEX_MASK} 는 64자 16진수(tx 해시·sha256 등)를 정책상 가린 것이다. 가려졌다는 이유로 감점하지 말고 주변 설명으로 판단한다. «비밀값» 은 실제 비밀값 모양이다.`,
    '보고서 형식(STATUS 줄, 테스트 숫자 줄, 브리프 대조 표)이 빠진 것과 작업 내용이 요구에 못 미친 것은 다른 문제다. issues 에 둘을 섞지 말고, 형식 문제는 한 줄로 합치고 나머지 줄은 작업 내용만 적는다. 형식이 좋아도 내용이 요구에 못 미치면 점수를 내리고, 형식이 빠져도 내용이 충분하면 내용 점수를 깎지 않는다.',
    '채점 순서: 먼저 실제 산출물(main 에 들어간 커밋·만든 파일·측정한 숫자·종료 코드 0 인 확인 명령)을 하네스 사실로 확인하고, 그다음 형식을 본다. 산출물이 요구를 채우면 형식 누락은 감점만 하고 돌려보낼 이유로 쓰지 않는다. 산출물이 없거나 요구와 다르면 형식이 좋아도 돌려보낸다.',
    `${PASS_SCORE}점 미만이면 돌려보낸다. 이번은 ${o.attempt === 0 ? '첫 실행' : `${o.attempt}번째 수정 실행`}이다.`,
    '답은 JSON 한 개만, 다른 글 없이:',
    '{"score": 0-100, "issues": ["무엇이 부족한가, 한국어 한 줄씩, 최대 5"], "fixes": ["돌려보낼 때 할 일, 최대 5"], "rules": ["다음 모든 작업이 지킬 원인 규칙, 한 줄씩, 최대 2, 일반화된 문장"], "next": ["이 작업 다음에 할 구체적 개선, 최대 3"]}',
    '',
    '## 사실', factLines,
  ].join('\n');
  const budget = MAX_PROMPT - head.length - 200;
  const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}\n…(잘림)` : t);
  const briefN = Math.min(o.brief.length, Math.floor(budget * 0.25));
  const reportN = Math.min(o.report.length, Math.floor(budget * 0.4));
  const diffN = Math.max(0, budget - briefN - reportN - (f.diffStat?.length ?? 0));
  return [head, '', '## 브리프', cut(o.brief, briefN), '', '## 보고서', cut(o.report, reportN),
    ...(f.diffStat ? ['', '## diff --stat', f.diffStat] : []), ...(f.diff ? ['', '## diff (앞부분)', cut(f.diff, diffN)] : [])].join('\n');
}

const strs = (v: unknown, max: number): string[] => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.replace(/\s+/g, ' ').trim().slice(0, 240)).slice(0, max);

/** The grader's JSON (the first {...} in its answer), or null when it did not give one. */
export function parseGrade(text: string): { score: number; issues: string[]; fixes: string[]; rules: string[]; next: string[] } | null {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]) as Record<string, unknown>;
    const score = typeof o.score === 'number' && Number.isFinite(o.score) ? Math.max(0, Math.min(100, Math.round(o.score))) : null;
    if (score === null) return null;
    return { score, issues: strs(o.issues, 5), fixes: strs(o.fixes, 5), rules: strs(o.rules, 2), next: strs(o.next, 3) };
  } catch { return null; }
}

/** The explicit tab of a run: a 목표 실행's root `goal:<tab>:…`, else the mode it ran under. Never guessed from the job's name. */
export function tabOfRun(run: { mode?: string | null; loop?: { root: string } | null }): string | undefined {
  const g = /^goal:([a-z]+):/.exec(run.loop?.root ?? '')?.[1];
  const t = g ?? (run.mode ? serverTabKey(run.mode) : undefined);
  return t || undefined;
}

/** The verdict from the facts and the grader's answer (null = no answer: the rules alone decide). Pure. */
export function decide(o: { run: Pick<RunItem, 'id' | 'name' | 'path' | 'account'> & { mode?: string | null; loop?: { root: string } | null }; facts: VerifyFacts; graded: ReturnType<typeof parseGrade>; grader: string; attempt: number; now: string }): Verdict {
  const fl0 = floorOf(o.facts);
  const g = o.graded;
  const dv = deliverableOf(o.facts.harness);
  // output first: with a real deliverable a format floor deducts instead of capping
  const fl = fl0 && dv.any && FORMAT_FLOOR.test(fl0.why) ? null : fl0;
  // no model answer: a clean DONE with evidence passes at the threshold, anything else does not
  const evidence = !!o.facts.tests || (o.facts.commits?.length ?? 0) > 0 || (o.facts.cited?.length ?? 0) > 0 || o.facts.shots.length > 0;
  const base = g ? g.score : o.facts.status === 'done' && evidence ? PASS_SCORE : 40;
  const score = fl ? Math.min(base, fl.cap) : base;
  let issues = [...(fl ? [fl.why] : []), ...(fl0 && !fl ? [`형식 감점: ${fl0.why}`] : []), ...(g?.issues ?? (g ? [] : ['채점 모델 응답 없음 — 규칙으로만 채점']))].slice(0, 6);
  let pass = score >= PASS_SCORE;
  let final = score;
  // a miss that is only about the report's shape, while the harness saw the deliverable: pass with a deduction note
  if (!pass && g && dv.any && !o.facts.secret && o.facts.status === 'done' && missKind({ pass: false, issues }) === 'format' && (!fl || FORMAT_FLOOR.test(fl.why))) {
    pass = true; final = PASS_SCORE; issues = [`형식만 미달 — 산출물 확인됨(${dv.why}), 감점 후 통과`, ...issues].slice(0, 6);
  }
  const kind = missKind({ pass, issues: g ? issues : [] });
  return {
    ts: o.now, ...(tabOfRun(o.run) ? { tab: tabOfRun(o.run) } : {}), run: o.run.id, job: o.run.name, path: o.run.path, score: final, pass, grader: g ? o.grader : 'rules', worker: o.run.account,
    issues, fixes: g?.fixes.length ? g.fixes : fl ? [`${fl.why} — 이것부터 고친다`] : [], rules: g?.rules ?? [], next: g?.next ?? [], floor: fl?.why ?? null, attempt: o.attempt, ...(kind ? { kind } : {}),
    facts: { status: o.facts.status, tests: o.facts.tests, shots: o.facts.shots, secret: o.facts.secret, commits: o.facts.commits?.length ?? null, cited: o.facts.cited?.length ?? 0, evidence: o.facts.evidence?.length ?? 0 },
  };
}

/**
 * Graded by the rules alone from the harness facts (no model call):
 * `rules:artifact` — a DONE run whose deliverable is deterministic (a commit in main, or a fresh output plus a commit, and
 * every check it ran this run exited 0): passes, the model's daily gradings are kept for the rest;
 * `rules:cap` — the day's model gradings are used up: a DONE run with any deliverable passes at the threshold, a run with
 * none is sent back with "산출물 없음", so the loop keeps moving instead of waiting until midnight. Pure.
 */
export function rulesVerdict(o: { run: Pick<RunItem, 'id' | 'name' | 'path' | 'account'> & { mode?: string | null; loop?: { root: string } | null }; facts: VerifyFacts; attempt: number; now: string; why: 'artifact' | 'cap' }): Verdict {
  const fl = floorOf(o.facts);
  const dv = deliverableOf(o.facts.harness);
  const ok = o.facts.status === 'done' && (o.why === 'artifact' ? dv.strong : dv.any);
  const floorBlocks = fl && !(FORMAT_FLOOR.test(fl.why) && dv.any);
  const base = ok ? (o.why === 'artifact' ? 80 : PASS_SCORE) : 40;
  const score = floorBlocks ? Math.min(base, fl!.cap) : base;
  const pass = score >= PASS_SCORE;
  const issues = pass
    ? [`규칙 채점(${o.why === 'artifact' ? '결정적 산출물' : '모델 채점 상한'}) — ${dv.why}`, ...(fl ? [`형식 감점: ${fl.why}`] : [])]
    : [...(floorBlocks ? [fl!.why] : []), ...(ok ? [] : [`산출물 없음 — ${dv.why}`])];
  const fixes = pass ? [] : [
    ...(dv.outputs === 0 && dv.commits === 0 ? ['산출물(out/ 파일, 커밋, 측정 숫자)을 실제로 만들고 REPORT 에 `산출물: <경로>` 로 적는다'] : []),
    ...(dv.passed === 0 ? ['확인 명령을 `msg-evidence <이름> -- <명령>` 으로 돌려 종료 코드를 남긴다'] : []),
    ...(dv.failed > 0 ? ['종료 코드가 0 이 아닌 확인 명령의 원인을 고치고 다시 돌린다'] : []),
    ...(o.facts.status !== 'done' ? ['막힌 원인을 풀거나, 오너 결정이 필요하면 `msg-approve request` 로 올린다'] : []),
  ];
  return {
    ts: o.now, ...(tabOfRun(o.run) ? { tab: tabOfRun(o.run) } : {}), run: o.run.id, job: o.run.name, path: o.run.path, score, pass, grader: `rules:${o.why}`, worker: o.run.account,
    issues, fixes, rules: [], next: [], floor: fl?.why ?? null, attempt: o.attempt, ...(pass ? {} : { kind: 'quality' as const }),
    facts: { status: o.facts.status, tests: o.facts.tests, shots: o.facts.shots, secret: o.facts.secret, commits: o.facts.commits?.length ?? null, cited: o.facts.cited?.length ?? 0, evidence: o.facts.evidence?.length ?? 0 },
  };
}

/** Another seat than the worker's: the first Claude account that is not `worker`, in a, b, c order after it. */
export function otherAccount(worker: string | null): 'a' | 'b' | 'c' {
  const all = ['a', 'b', 'c'] as const;
  if (!worker || !isClaudeAccount(worker)) return 'b';
  const i = all.indexOf(worker);
  return all[(i + 1) % 3]!;
}

/** The org grades log row (msg-org SCHEMA.md): `ts` with the KST offset, verdict pass|fail. */
export function orgRow(v: Verdict): Record<string, unknown> {
  const kst = new Date(Date.parse(v.ts) + 9 * 3600_000).toISOString().replace(/\.\d+Z$/, '+09:00');
  return {
    ts: kst, job: v.job, verdict: v.pass ? 'pass' : 'fail', score: v.score, status: v.facts.status === 'done' ? 'DONE' : String(v.facts.status).toUpperCase(),
    checks: { secrets: !v.facts.secret, status: v.floor !== 'REPORT 에 STATUS 줄이 없음', tests: !v.facts.tests || v.facts.tests.failed === 0, model: v.grader !== 'rules' },
    lessons: [...v.rules, ...(v.pass ? [] : v.issues.slice(0, 2))].slice(0, 4), next: v.pass ? 'drop' : v.attempt < MAX_FIXES ? 'rework' : 'stop',
    by: 'msg-loop', grader: v.grader, attempt: v.attempt,
  };
}

export interface VerifyDeps {
  home: string;
  /** `~/.msg/loop` */
  dir: string;
  /** The org grades log; null = do not write it. Default ~/msg-org/memory/grades.jsonl. */
  orgGrades?: string | null;
  now?: () => number;
  /** A judge for a seat: `fable@<acct>` for Claude, `gpt@hermes` as the fallback. */
  judges?: (worker: string | null, model?: OnceModel) => { by: string; run: Judge }[];
  git?: (cwd: string, args: string[]) => Promise<string | null>;
  /** `sha256sum -c <file>` in `dir`, its stdout. */
  sha256Check?: (dir: string, file: string) => Promise<string>;
  secrets?: string[];
  /** The root holding `approvals/{pending,decided,superseded}`. Default: the parent of `dir` (~/.msg). */
  approvalsRoot?: string;
  /** false = do not collect 하네스 사실 or touch REPORT.md (default on). */
  harness?: boolean;
}

/** Approval ids a report names: `20261109T171451Z-slug` (msg-approve's shape), at most 6. */
export function citedApprovals(report: string | null): string[] {
  const out = new Set<string>();
  for (const m of (report ?? '').matchAll(/\b(\d{8}T\d{6}Z-[A-Za-z0-9._-]{1,80})/g)) { out.add(m[1]!.replace(/[._-]+$/, '')); if (out.size >= 6) break; }
  return [...out];
}

/** `2026-11-10 02:14 KST` */
export const kstOf = (ms: number): string => new Date(ms + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ') + ' KST';
export const ARTIFACT_HEAD = 1500;

/** Files in a job folder whose last lines are evidence: `evidence/**` (2 deep), and top-level `*.log` / `*.txt` but run.log. */
const EVIDENCE_FILE = /\.(?:log|txt|out)$/i;
export const EVIDENCE_FILES = 10;
export const EVIDENCE_TAIL_LINES = 3;

export function verifyPaths(dir: string) { return { verdicts: path.join(dir, 'verdicts.jsonl') }; }

/**
 * The seats a grading may ask, in order: the Claude accounts that are not the worker's (the grader is never the worker's seat), minus
 * the ones named in MSG_GRADER_SKIP_SEATS (a seat whose weekly window is spent: "b"). A worker that is not a Claude seat → b, c, a.
 */
export function graderSeats(worker: string | null, skip: string = process.env.MSG_GRADER_SKIP_SEATS ?? ''): ('a' | 'b' | 'c')[] {
  const all = ['a', 'b', 'c'] as const;
  const first = otherAccount(worker);
  const order = [first, ...all.filter((x) => x !== first && x !== worker)];
  const skipped = new Set(skip.split(/[\s,]+/).filter(Boolean));
  const ok = order.filter((x) => !skipped.has(x));
  return ok.length ? ok : order;
}

/** The live judges: Opus (MODEL_TIER.grade; `model` overrides it, e.g. an explicit `-m fable`) on another Claude seat than the worker's — the next seat when one has no answer — then hermes (gpt). `claude -p` without tools or a saved session. */
export const liveJudges = (home: string, timeoutMs = 180_000) => (worker: string | null, model: OnceModel = MODEL_TIER.grade): { by: string; run: Judge }[] => {
  // the label names the model that answered
  const seats = graderSeats(worker).map((acct) => {
    const seat = { by: `${model}@${acct}`, run: (async (prompt) => {
      const r = await claudeOnce({ home, prompt, model, account: acct, timeoutMs, maxBuffer: 512 * 1024 });
      seat.by = `${r.model}@${acct}`;
      return r.text;
    }) as Judge };
    return seat;
  });
  const hermes: Judge = (prompt) => new Promise((resolve, reject) => {
    execFile(path.join(home, '.local', 'bin', 'hermes'), ['-z', prompt], { timeout: timeoutMs, maxBuffer: 512 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });
  return [...seats, { by: 'gpt@hermes', run: hermes }];
};

/** What a grade is about, as one sha256: the brief, the report and the branch's commits and diff. Same hash → same grade. */
export function resultHash(o: { brief: string | null; report: string | null; facts: Pick<VerifyFacts, 'commits' | 'diff'> }): string {
  return createHash('sha256').update([o.brief ?? '', o.report ?? '', (o.facts.commits ?? []).join('\n'), o.facts.diff ?? ''].join('\0')).digest('hex');
}

/** Lines changed per `git diff --stat`'s last line (insertions + deletions); null when there is no stat. */
export function changedLines(diffStat: string | null): number | null {
  const last = (diffStat ?? '').trim().split('\n').pop() ?? '';
  if (!/files? changed/.test(last)) return null;
  return Number(/(\d+) insertions?/.exec(last)?.[1] ?? 0) + Number(/(\d+) deletions?/.exec(last)?.[1] ?? 0);
}

/** A small change: DONE, at least one commit, a diff of at most SMALL_DIFF_LINES lines. The rules grade it alone. */
export function isSmall(f: Pick<VerifyFacts, 'status' | 'commits' | 'diffStat'>): boolean {
  const n = changedLines(f.diffStat);
  return f.status === 'done' && (f.commits?.length ?? 0) > 0 && n !== null && n <= SMALL_DIFF_LINES;
}

/** True for a verdict a model gave (not the rules, not a cache hit): what the daily grade cap counts. */
export const byModel = (v: Pick<Verdict, 'grader'>): boolean => !/^(?:rules|cache)/.test(v.grader);

export function createVerify(d: VerifyDeps) {
  const now = d.now ?? Date.now;
  const p = verifyPaths(d.dir);
  const orgGrades = d.orgGrades === undefined ? path.join(d.home, 'msg-org', 'memory', 'grades.jsonl') : d.orgGrades;
  const git = d.git ?? ((cwd: string, args: string[]) => run('git', ['-C', cwd, ...args]));
  const judges = d.judges ?? liveJudges(d.home);
  const sha256Check = d.sha256Check ?? ((dir: string, file: string) => runAll('sha256sum', ['-c', file], dir));
  const approvalsRoot = d.approvalsRoot ?? path.dirname(d.dir);
  const abs = (t: string) => (t.startsWith('~/') ? path.join(d.home, t.slice(2)) : t);
  const read = (f: string, n: number) => fs.readFile(f, 'utf8').then((t) => t.slice(-n), () => null);

  async function pngsSince(dir: string, since: number, depth = 2): Promise<string[]> {
    const out: string[] = [];
    const walk = async (at: string, left: number) => {
      let es: import('node:fs').Dirent[] = [];
      try { es = await fs.readdir(at, { withFileTypes: true }); } catch { return; }
      for (const e of es) {
        if (out.length >= 20) return;
        const f = path.join(at, e.name);
        if (e.isDirectory() && left > 0 && !/^(?:node_modules|\.git|dist)$/.test(e.name)) await walk(f, left - 1);
        else if (e.isFile() && /\.png$/i.test(e.name)) { const st = await fs.stat(f).catch(() => null); if (st && st.mtimeMs >= since) out.push(path.relative(dir, f)); }
      }
    };
    await walk(dir, depth);
    return out;
  }

  /** The facts about a run, read-only. */
  async function facts(r: RunItem, report: string | null): Promise<VerifyFacts> {
    const jobDir = abs(r.path);
    const since = r.startedAt ? Date.parse(r.startedAt) : 0;
    const cwd = r.cwd ? abs(r.cwd) : null;
    let commits: string[] | null = null, diffStat: string | null = null, diff: string | null = null;
    if (cwd && cwd !== jobDir && (await git(cwd, ['rev-parse', '--is-inside-work-tree']))?.trim() === 'true') {
      const log = await git(cwd, ['log', '--format=%h %s', 'main..HEAD', '-n', '40']);
      commits = log === null ? null : lines(log);
      if (commits?.length) {
        diffStat = (await git(cwd, ['diff', '--stat', 'main...HEAD']))?.slice(0, 6000) ?? null;
        diff = (await git(cwd, ['diff', 'main...HEAD', '--', '.', ':(exclude)package-lock.json', ':(exclude)*.png']))?.slice(0, 40_000) ?? null;
      }
    }
    const shots = [...await pngsSince(jobDir, since), ...(cwd && cwd !== jobDir ? (await pngsSince(cwd, since)).map((s) => `${r.cwd}/${s}`) : [])];
    const ev = await evidenceOf(jobDir);
    const claims = await testFacts(report, async relative => {
      const real = await fs.realpath(path.join(jobDir, relative));
      if (!real.startsWith((await fs.realpath(jobDir)) + path.sep)) return null;
      return read(real, 8192);
    });
    const fromReport = parseTests(report);
    const fromLogs = fromReport ? null : parseTests(ev.tails.join('\n'));
    const goalTab = /^goal:([a-z]+):/.exec(r.loop?.root ?? '')?.[1] ?? null;
    const touchesUi = touchesUiWork(goalTab, diffStat, report);
    return {
      uiTab: touchesUi ? goalTab : null,
      status: r.statusKind, statusLine: statusLineOf(report), tests: fromReport ?? fromLogs, testsFrom: fromReport ? 'report' : fromLogs ? 'evidence' : null,
      testFacts: claims,
      commits, diffStat, diff, shots, screen: screenFact(await read(path.join(jobDir, 'shots', RESULT_FILE), 16 * 1024)), secret: !!report && hasSecret(secretText(report)),
      evidence: ev.lines, cited: await citedCommits(report, [cwd, ...citedDirs(report).map(abs), path.join(d.home, 'ai-msg')]), sums: await sumsOf(jobDir, ev.sumFiles),
      startedKst: since ? kstOf(since) : null, approvals: await approvalsOf(report, since), ...(await filesOf(jobDir, report, since)),
    };
  }

  /** Each approval id the report names, as the 승인함 has it (the grader cannot open the inbox itself). */
  async function approvalsOf(report: string | null, since: number): Promise<string[]> {
    const base = path.join(approvalsRoot, 'approvals');
    const out: string[] = [];
    for (const id of citedApprovals(report)) {
      let found: string | null = null;
      for (const [dir, label] of [['pending', '대기 중'], ['decided', '결정됨'], ['superseded', '치워짐']] as const) {
        const t = await fs.readFile(path.join(base, dir, `${id}.json`), 'utf8').catch(() => null);
        if (t === null) continue;
        let o: { createdAt?: string; title?: string; decision?: string } = {};
        try { o = JSON.parse(t) as typeof o; } catch { /* torn file: still there */ }
        const at = o.createdAt ? Date.parse(o.createdAt) : NaN;
        const when = Number.isFinite(at) ? ` · 올린 시각 ${kstOf(at)}${since ? (at >= since ? ' (이 실행 중)' : ' (이 실행 전)') : ''}` : '';
        found = `${id} — 승인함 ${label}${o.decision ? `(${o.decision})` : ''}${when}${o.title ? ` · ${o.title.replace(/\s+/g, ' ').slice(0, 80)}` : ''}`;
        break;
      }
      out.push(found ?? `${id} — 승인함에 없음`);
    }
    return out;
  }

  /** The job folder's top-level files, and the head of each .md the report names (BRIEF/REPORT aside). */
  async function filesOf(jobDir: string, report: string | null, since: number): Promise<{ files: string[]; artifacts: string[] }> {
    let es: import('node:fs').Dirent[] = [];
    try { es = await fs.readdir(jobDir, { withFileTypes: true }); } catch { return { files: [], artifacts: [] }; }
    const files: string[] = [];
    const artifacts: string[] = [];
    for (const e of es.sort((a, b) => a.name.localeCompare(b.name))) {
      if (files.length >= 30) break;
      const f = path.join(jobDir, e.name);
      const st = await fs.stat(f).catch(() => null);
      if (!st) continue;
      if (e.isDirectory()) { files.push(`${e.name}/`); continue; }
      files.push(`${e.name} ${st.size}B ${kstOf(st.mtimeMs).slice(5)}${since && st.mtimeMs >= since ? ' (이 실행 중)' : ''}`);
      if (/\.md$/i.test(e.name) && !/^(?:BRIEF|REPORT)\.md$/i.test(e.name) && (report ?? '').includes(e.name) && artifacts.length < 4) {
        const t = await fs.readFile(f, 'utf8').then((x) => x.slice(0, ARTIFACT_HEAD), () => null);
        if (t?.trim()) artifacts.push(`### ${e.name}\n${t.trim().replace(BARE_HEX, HEX_MASK)}${st.size > ARTIFACT_HEAD ? '\n…(잘림)' : ''}`);
      }
    }
    return { files, artifacts };
  }

  /** The newest evidence files' last lines (secrets masked later with the whole prompt), and the checksum files. */
  async function evidenceOf(jobDir: string): Promise<{ lines: string[]; tails: string[]; sumFiles: string[] }> {
    const found: { rel: string; mtime: number }[] = [];
    const sumFiles: string[] = [];
    const walk = async (at: string, left: number, any: boolean) => {
      let es: import('node:fs').Dirent[] = [];
      try { es = await fs.readdir(at, { withFileTypes: true }); } catch { return; }
      for (const e of es) {
        const f = path.join(at, e.name);
        const rel = path.relative(jobDir, f);
        if (e.isDirectory()) { if (left > 0 && (any || e.name === 'evidence')) await walk(f, left - 1, true); continue; }
        if (!e.isFile()) continue;
        if (/^SHA256SUMS|\.sha256$/i.test(e.name)) { sumFiles.push(rel); continue; }
        if (rel === 'run.log' || (!any && !EVIDENCE_FILE.test(e.name)) || (any && !EVIDENCE_FILE.test(e.name) && !/\.(?:json|md|csv)$/i.test(e.name))) continue;
        const st = await fs.stat(f).catch(() => null);
        if (st && st.size > 0) found.push({ rel, mtime: st.mtimeMs });
      }
    };
    await walk(jobDir, 2, false);
    const pick = found.sort((a, b) => b.mtime - a.mtime).slice(0, EVIDENCE_FILES);
    const lines: string[] = [];
    const tails: string[] = [];
    for (const e of pick) {
      const t = await read(path.join(jobDir, e.rel), 4096);
      // eslint-disable-next-line no-control-regex
      const last = (t ?? '').replace(/\x1b\[[0-9;]*m/g, '').split('\n').map((l) => l.trim()).filter(Boolean).slice(-EVIDENCE_TAIL_LINES).map((l) => l.slice(0, 200));
      if (!last.length) continue;
      tails.push(...last);
      lines.push(`${e.rel}: ${last.join(' ⏎ ')}`);
    }
    return { lines, tails, sumFiles: sumFiles.slice(0, 4) };
  }

  /** The cited hashes git knows, in the first repo that has each. */
  async function citedCommits(report: string | null, dirs: (string | null)[]): Promise<string[]> {
    const hashes = citedHashes(report);
    if (!hashes.length) return [];
    const repos: string[] = [];
    for (const dir of [...new Set(dirs.filter((x): x is string => !!x))]) {
      if (repos.length >= 4) break;
      if ((await git(dir, ['rev-parse', '--is-inside-work-tree']))?.trim() === 'true') repos.push(dir);
    }
    const out: string[] = [];
    for (const h of hashes) {
      for (const repo of repos) {
        const l = (await git(repo, ['log', '-1', '--format=%h %s', h, '--']))?.trim();
        if (l) { out.push(`${l.slice(0, 140)} (${repo.startsWith(d.home + '/') ? `~/${repo.slice(d.home.length + 1)}` : repo})`); break; }
      }
    }
    return out;
  }

  async function sumsOf(jobDir: string, files: string[]): Promise<{ ok: number; total: number } | null> {
    if (!files.length) return null;
    let ok = 0, total = 0;
    for (const f of files) {
      const outText = await sha256Check(path.dirname(path.join(jobDir, f)), path.basename(f)).catch(() => '');
      for (const l of outText.split('\n')) { if (/:\s*(?:OK|FAILED.*)$/.test(l)) { total++; if (/:\s*OK$/.test(l)) ok++; } }
    }
    return total ? { ok, total } : null;
  }

  const verdicts = async (): Promise<Verdict[]> => {
    const t = await fs.readFile(p.verdicts, 'utf8').catch(() => '');
    return t.split('\n').flatMap((l) => { try { return l.trim() ? [JSON.parse(l) as Verdict] : []; } catch { return []; } });
  };

  return {
    paths: p,
    verdicts,
    /**
     * Grade one ended run (attempt 0 = first run, n = its n-th fix run). Appends the verdict and the org row.
     * `o.noModel` (the daily cap is reached): a cache hit, a small change or a deterministic deliverable is graded; anything
     * else → null, nothing written — or with `o.rulesAtCap` (the loop's own grading) by the rules alone (`rules:cap`), so the
     * loop keeps moving instead of waiting for the next day. An owner's re-grade still waits for a model.
     * `o.fresh` (a re-grade after the grader itself was repaired): the earlier verdict on the same result is not reused.
     */
    async grade(r: RunItem, attempt = 0, o: { noModel?: boolean; fresh?: boolean; rulesAtCap?: boolean } = {}): Promise<Verdict | null> {
      const dir = abs(r.path);
      const [report0, brief] = await Promise.all([read(await reportPathOf(dir), 64 * 1024), read(path.join(dir, 'BRIEF.md'), 32 * 1024)]);
      let report = report0;
      // made outside the loop and no BRIEF.md (e.g. codex-ioc): nothing to compare with, so not graded and not counted
      if (isExternal(r, brief)) return null;
      let f = await facts(r, report);
      if (d.harness !== false) {
        const h = await attachHarnessFacts({ jobDir: dir, cwd: r.cwd ? abs(r.cwd) : null, report, since: r.startedAt ? Date.parse(r.startedAt) : 0, home: d.home, git, branchCommits: f.commits, citedHashes: citedHashes(report) }).catch(() => null);
        if (h) { report = h.report; f = { ...f, harness: h.facts }; }
      }
      const hash = resultHash({ brief, report, facts: f });
      const hit = o.fresh ? null : await cached(hash, r, attempt);
      const shape = formatProblems(f, brief);
      const at = new Date(now()).toISOString();
      const strong = !shape.length && !f.secret && f.status === 'done' && deliverableOf(f.harness).strong;
      // output first and no model needed: a deterministic deliverable; the cap reached: the rules keep grading
      const capped = !hit && !shape.length && !strong && o.noModel && !isSmall(f);
      if (capped && !o.rulesAtCap) return null;
      const ruled = capped ? rulesVerdict({ run: r, facts: f, attempt, now: at, why: 'cap' }) : null;
      const v = hit ?? (shape.length ? formatVerdict({ run: r, facts: f, problems: shape, attempt, now: at })
        : strong ? rulesVerdict({ run: r, facts: f, attempt, now: at, why: 'artifact' }) : ruled ?? await judged(r, attempt, f, brief, report));
      v.hash = hash;
      await fs.mkdir(d.dir, { recursive: true, mode: 0o700 });
      await fs.appendFile(p.verdicts, JSON.stringify(v) + '\n', { mode: 0o600 });
      if (orgGrades) await fs.mkdir(path.dirname(orgGrades), { recursive: true }).then(() => fs.appendFile(orgGrades, JSON.stringify(orgRow(v)) + '\n')).catch(() => {});
      return v;
    },
    /** Today's (KST) count: graded, passed, sent back, and how many of them took a model call (the daily cap). */
    async today(): Promise<{ graded: number; passed: number; sentBack: number; byModel: number; formatMiss: number; qualityMiss: number }> {
      const day = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
      const vs = (await verdicts()).filter((v) => day(Date.parse(v.ts)) === day(now()));
      return { graded: vs.length, passed: vs.filter((v) => v.pass).length, sentBack: vs.filter((v) => !v.pass).length, byModel: vs.filter(byModel).length,
        formatMiss: vs.filter((v) => !v.pass && (v.kind ?? missKind(v)) === 'format').length, qualityMiss: vs.filter((v) => !v.pass && (v.kind ?? missKind(v)) === 'quality').length };
    },
  };

  /** The earlier model verdict on the same result, as this run's (`cache:<grader>`); null when there is none. */
  async function cached(hash: string, r: RunItem, attempt: number): Promise<Verdict | null> {
    const hit = (await verdicts()).filter((v) => v.hash === hash && !v.grader.startsWith('rules')).pop();
    if (!hit) return null;
    return { ...hit, ts: new Date(now()).toISOString(), run: r.id, job: r.name, path: r.path, worker: r.account, attempt, grader: hit.grader.startsWith('cache:') ? hit.grader : `cache:${hit.grader}` };
  }

  /** The rules alone for a small change; otherwise the judges in turn (another seat, then hermes). */
  async function judged(r: RunItem, attempt: number, f: VerifyFacts, brief: string | null, report: string | null): Promise<Verdict> {
    // a 64-hex is a tx hash or a sha256 as often as a key: it never leaves the machine, but the grader is told what it was
    const prompt = redact(gradePrompt({ brief: (brief ?? '(브리프 없음)').replace(BARE_HEX, HEX_MASK), report: (report ?? '(보고서 없음)').replace(BARE_HEX, HEX_MASK), facts: f, attempt }), d.secrets ?? []);
    let graded: ReturnType<typeof parseGrade> = null;
    let by = 'rules';
    const small = isSmall(f);
    if (!f.secret && !small) {
      // default Opus; only a brief that names `-m fable` on a line of its own is graded on Fable
      const named = brief && explicitModel(brief) === 'fable' ? 'fable' : undefined;
      for (const j of judges(r.account, named)) {
        const out = await j.run(prompt).catch(() => null);
        graded = out ? parseGrade(out) : null;
        if (graded) { by = j.by; break; }
      }
    }
    const v = decide({ run: r, facts: f, graded, grader: by, attempt, now: new Date(now()).toISOString() });
    if (small && !f.secret) return { ...v, grader: 'rules:small', issues: v.issues.filter((x) => !x.startsWith('채점 모델 응답 없음')) };
    return v;
  }
}

export type VerifyService = ReturnType<typeof createVerify>;

/** The brief a fix run gets: the original brief, then what the grader wants fixed. */
export function fixBrief(o: { original: string; verdict: Verdict; reportPath: string; readOnly?: boolean }): string {
  const v = o.verdict;
  return [
    o.original.trim(), '', '---', '',
    ...briefSections({
      goal: [`- 검증에서 돌려보냄 (${v.attempt + 1}/${MAX_FIXES}) — ${v.grader} ${v.score}점, 기준 ${PASS_SCORE}점. 지적된 것만 고친다.`, ...(v.issues.length ? ['- 부족한 점 (돌려보낸 이유):', ...v.issues.map((x) => `  - ${x}`)] : [])],
      context: [`- 이전 실행의 보고서: \`${o.reportPath}/REPORT.md\`. 같은 작업 폴더에서 이어서 고친다(처음부터 다시 하지 않는다).`],
      done: [
        ...(v.fixes.length ? v.fixes : v.issues.length ? v.issues : ['산출물(파일·커밋·측정 숫자)을 만들고 `msg-evidence` 로 확인 명령을 돌린다']).map((x, i) => `${i + 1}. ${x}`),
        '- 고친 뒤 REPORT.md 를 새로 쓰고, 마지막 줄 STATUS 와 요구 대조, 테스트·빌드 숫자, 스크린샷 경로를 적는다.',
        ...(v.kind === 'format' ? ['- **형식만 고친다**: 작업 내용은 건드리지 않는다. 이미 한 일을 REPORT.md 에 아래 형식으로 다시 쓴다: 마지막 줄 `STATUS: …`, `요구 대조:` 브리프 항목마다 한 줄(했다/안 했다 + 근거 경로), `테스트: <명령> → <끝줄>` 또는 `테스트: 안 돌림 — <이유>`.'] : []),
      ],
      avoid: [
        '- 수정 실행이다: 위 원래 브리프의 라이브 적용·서비스 재시작·배포 단계는 이미 한 것으로 보고 다시 하지 않는다(커밋은 작업 폴더의 로컬 브랜치에만). 재시작 같은 게 꼭 필요하면 하지 말고 `msg-approve request` 로 올린다.',
        ...(o.readOnly ? ['- **읽기 전용 수정**: 원래 작업이 운영 중인 것을 바꿨다. 이번에는 코드·설정·서비스·데이터를 바꾸지 않는다. 조회 명령으로 증거를 모아 REPORT.md 만 새로 쓴다. 바꿔야만 고칠 수 있으면 그 내용을 `msg-approve request` 로 올리고 `STATUS: BLOCKED: 승인 필요` 로 끝낸다.'] : []),
      ],
      check: ['- 각 항목을 고친 뒤 `msg-evidence <이름> -- <명령>` 으로 확인하고, REPORT 에 `산출물: <경로>` 와 그 테스트 줄을 붙인다.', ...(v.issues.some((x) => /라이브 샷/.test(x)) ? SHOT_CHECKLIST : [])],
    }),
  ].join('\n').trimEnd();
}

/**
 * 자동 수리 (P1-6): the loop's own repair of a chain the grader stopped (검증 미달 after MAX_FIXES fixes), sent without the
 * owner's click. One per chain: it finds why the same misses came back, fixes that, and finishes the original work. A pass
 * of its own grade opens the stall (loop.ts unstallStep); a miss leaves the chain stopped for the owner, never a second try.
 */
export function repairBrief(o: { title: string; original: string; verdict: Verdict | null; reason: string; reportPath: string; readOnly?: boolean }): string {
  const v = o.verdict;
  return [
    `# 자동 수리 — ${o.title}`, '',
    ...briefSections({
      goal: [`- 자가 개선 루프가 멈춘 연쇄를 오너 클릭 없이 고치러 보낸 작업이다. 수정 ${MAX_FIXES}번 뒤에도 검증 기준(${PASS_SCORE}점)에 못 미쳐 멈췄다: ${o.reason.replace(/\s+/g, ' ').slice(0, 300)}`, ...(v?.issues.length ? ['- 마지막 채점의 지적:', ...v.issues.map((x) => `  - ${x}`)] : [])],
      context: [`- 멈춘 실행의 보고서: \`${o.reportPath}/REPORT.md\`. 같은 작업 폴더에서 이어서 고친다(처음부터 다시 하지 않는다). 원래 브리프는 맨 아래.`],
      done: [
        '1. 이전 REPORT·run.log 와 위 지적을 읽고, 같은 지적이 여러 번 돌아온 원인을 REPORT 에 `원인: <한 줄>` 로 적는다(지적을 다시 말하지 말고, 왜 고쳐지지 않았는지).',
        ...(v?.fixes.length ? ['2. 그 원인을 고치고 아래를 끝낸다:', ...v.fixes.map((x) => `   - ${x}`)] : ['2. 그 원인을 고치고 원래 작업의 남은 요구를 끝낸다.']),
        '3. 이 수리가 채점을 통과하면 루프가 멈춤을 풀고 연쇄를 이어 간다. 또 미달이면 연쇄는 멈춘 채 오너에게 남는다(자동 수리는 한 번뿐).',
      ],
      avoid: [
        '- 수리 실행이다: 원래 브리프의 라이브 적용·서비스 재시작·배포·push 는 하지 않는다(커밋은 작업 폴더의 로컬 브랜치에만). 꼭 필요하면 `msg-approve request` 로 올린다.',
        ...(o.readOnly ? ['- **읽기 전용 수리**: 원래 작업이 운영 중인 것을 바꿨다. 이번에는 코드·설정·서비스·데이터를 바꾸지 않는다. 조회 명령으로 증거를 모아 REPORT.md 만 새로 쓴다. 바꿔야만 고칠 수 있으면 그 내용을 `msg-approve request` 로 올리고 `STATUS: BLOCKED: 승인 필요` 로 끝낸다.'] : []),
      ],
      check: ['- 확인 명령은 `msg-evidence <이름> -- <명령>` 으로 돌린다. REPORT 를 새로 쓰고 마지막 줄 STATUS, `요구 대조:` 항목별 한 줄, `산출물: <경로>`, 테스트 줄을 적는다.', ...(v?.issues.some((x) => /라이브 샷/.test(x)) ? SHOT_CHECKLIST : [])],
    }),
    '## 원래 브리프', o.original.trim().slice(0, 6000),
  ].join('\n');
}

/**
 * For msg-autopilot's ship step (autopilot.ts owns merge + restart): why a DONE run must not ship yet, or null.
 * A run the grader failed is held (a fix run is on it or its chain stopped); a loop job not graded yet is held for at most
 * `graceMs` after it ended, so the grade lands first. A run the loop never grades (not a loop job) is never held.
 */
export async function shipHold(o: { dir: string; run: Pick<RunItem, 'id' | 'loop' | 'endedAt'>; now?: number; graceMs?: number }): Promise<string | null> {
  const t = await fs.readFile(verifyPaths(o.dir).verdicts, 'utf8').catch(() => '');
  let last: Verdict | null = null;
  for (const l of t.split('\n')) { try { const v = l.trim() ? (JSON.parse(l) as Verdict) : null; if (v && v.run === o.run.id) last = v; } catch { /* torn line */ } }
  if (last) return last.pass ? null : `검증 ${last.score}점 (${last.grader}) — 돌려보냄`;
  if (!o.run.loop) return null;
  const ended = o.run.endedAt ? Date.parse(o.run.endedAt) : NaN;
  return Number.isFinite(ended) && (o.now ?? Date.now()) - ended < (o.graceMs ?? 30 * 60_000) ? '검증 대기 중' : null;
}
