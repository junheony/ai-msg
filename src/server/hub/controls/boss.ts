/**
 * 보스: the same mistake made twice gets fixed where it comes from. Each scan collects evidence of mistakes —
 *   (a) a REPORT says DONE but its branch sat unmerged (or merged but not restarted) for more than N hours,
 *   (b) the owner said the same thing twice (lessons.jsonl: rejections, reverts, notes; rejected 승인함 drafts),
 *   (c) a job that has ended (or hung) still shows as running (a PID left behind),
 *   (d) slop called out in a review (REPORT/AUDIT "Anti-slop review" lines),
 * groups it by pattern, and when one pattern has two or more separate sources: writes its cause rule into the
 * "반복 실수 규칙" section of ~/.claude/CLAUDE.md and ~/.codex/AGENTS.md (a timestamped backup first, each rule once),
 * and opens a check item that every next brief carries ("보스 체크"), so the next REPORT says whether it is fixed.
 * Later scans close the check (fixed) or flag it again (recurred). A weekly summary goes to ~/wiki/log/boss/.
 *
 * It never merges, deploys, stops or deletes anything: an overdue DONE branch becomes one 승인함 request.
 * Files it writes: ~/.msg/boss/{state.json,findings.jsonl,latest.json}, the two rule files (after a backup), the wiki log.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { unmergedApprovals, type UnmergedApproval } from './approved-resume';
import { gitMerged, type ApprovalItem } from './approvals';
import { reportPathOf, type RunItem } from './jobs';
import type { Lesson } from './loop-learn';
import { briefWorkDir, failureKey } from './next';

export type BossRule = 'a' | 'b' | 'c' | 'd';
export const RULE_LABEL: Record<BossRule, string> = { a: 'DONE 후 머지·배포 방치', b: '같은 지적 반복', c: '죽은 잡이 실행 중으로 표시', d: '슬롭 지적' };

export interface BossPattern { id: string; rule: BossRule; label: string; re: RegExp | null; fix: string }

/** The mistakes the boss knows by name, and the rule that removes each one's cause. */
export const PATTERNS: BossPattern[] = [
  { id: 'unmerged-done', rule: 'a', label: 'DONE 인데 머지·재시작 안 된 채 방치', re: /방치|머지\s*안\s*(?:됨|된)|배포\s*안\s*(?:됨|된)|재시작\s*안\s*(?:됨|된)/,
    fix: 'REPORT 를 `STATUS: DONE` 으로 닫기 전에 머지·재시작을 끝낸다(브리프가 허락한 경우). 허락이 없으면 `msg-approve request` 로 승인함에 올리고 REPORT 둘째 줄에 `승인 대기: <id>` 를 적는다. 둘 다 없이 DONE 으로 닫지 않는다.' },
  { id: 'dead-running', rule: 'c', label: '끝난 잡의 프로세스가 남아 실행 중으로 보임', re: /죽은\s*잡|남은\s*프로세스|좀비|실행\s*중으로\s*(?:표시|보임)/,
    fix: '작업을 끝낼 때(DONE·BLOCKED 모두) 직접 띄운 dev 서버·미리보기·watch 프로세스를 끄고 REPORT 에 `남긴 프로세스: 없음` 또는 PID·이유를 적는다.' },
  { id: 'overlap', rule: 'd', label: '긴 텍스트가 옆 칸과 겹침', re: /겹침|겹쳐|겹치|overlap/i,
    fix: 'UI 를 바꾸면 가장 긴 실데이터로 1440·390 샷을 찍어 글자가 옆 칸과 겹치지 않는지 본다. 기본은 nowrap 이 아니라 줄바꿈 또는 말줄임.' },
  { id: 'loading-as-zero', rule: 'd', label: '로딩 중 값을 0 처럼 보여 줌', re: /로딩\s*중[^\n]{0,30}(?:0|확정값)|확정값처럼/,
    fix: '첫 응답 전·로딩 중 숫자는 0 이 아니라 "—" 로 보인다. 컴포넌트 테스트로 고정한다.' },
  { id: 'count-mismatch', rule: 'd', label: '헤드라인 숫자와 표·목록이 어긋남', re: /(?:집계|숫자|헤드라인)[^\n]{0,40}(?:어긋|불일치|안\s*맞|다름)/,
    fix: '헤드라인 숫자와 그 아래 표·목록이 같은 집합에서 나오게 하고, 둘이 같은지 테스트로 고정한다.' },
  { id: 'stale-shot', rule: 'd', label: '이전 빌드로 찍은 스크린샷', re: /이전\s*(?:빌드|샷)|옛\s*빌드|재촬영/,
    fix: '스크린샷은 마지막 커밋을 빌드한 뒤 찍고, REPORT 에 그 커밋 해시를 적는다.' },
  { id: 'vague-button', rule: 'd', label: '결과를 말하지 않는 버튼 문구', re: /버튼[^\n]{0,30}(?:결과를\s*말하지|문구)|"다음"이/,
    fix: '버튼 문구는 누르면 일어나는 일을 말한다("다음"·"확인" 단독 금지).' },
  { id: 'dup-content', rule: 'd', label: '같은 항목을 두 번 보여 줌', re: /중복|두\s*번\s*보여/,
    fix: '한 화면에서 같은 항목을 두 목록에 반복하지 않는다(특히 390). 하나를 접거나 숫자 한 줄로.' },
  { id: 'low-contrast', rule: 'd', label: '흐린 글자·회색 위 회색', re: /흐려|흐릿|회색\s*위\s*회색|대비\s*(?:부족|낮)/,
    fix: '본문 정보는 회색 위 회색 금지. scripts/contrast-check.mjs 를 통과시킨다.' },
  { id: 'english-labels', rule: 'd', label: '영문 상태명·라벨', re: /영문\s*(?:상태명|라벨)|영어\s*(?:상태명|라벨)/,
    fix: '상태명·라벨·버튼은 한국어로 쓴다.' },
  { id: 'decision-far', rule: 'd', label: '결정 항목이 헤드라인에서 멂', re: /결정[^\n]{0,30}(?:거리|멀|맨\s*위|아래)|정하실\s*일[^\n]{0,20}(?:위로|맨\s*위)/,
    fix: '정하실 일(결정)이 있는 화면은 그 항목을 헤드라인 바로 아래에 둔다. 레이아웃 변경이 필요하면 승인함에 먼저 올린다.' },
  // what the loop's grader (verify.ts) keeps saying, in its own words
  { id: 'no-test-evidence', rule: 'd', label: '테스트·빌드 숫자 없이 완료라고 함', re: /테스트[^\n]{0,20}(?:숫자|결과|증거)[^\n]{0,10}(?:없|누락|빠)|(?:빌드|build)[^\n]{0,15}(?:증거|결과)[^\n]{0,10}(?:없|누락)|증거\s*(?:없|부족)/,
    fix: 'REPORT 에 실제로 돌린 테스트·빌드 명령과 그 끝줄 숫자(예: `Tests 161 passed (161)`)를 그대로 적는다. 돌리지 않았으면 "안 돌림"과 이유를 적는다.' },
  { id: 'no-shot', rule: 'd', label: 'UI 변경인데 스크린샷 없음', re: /스크린샷[^\n]{0,15}(?:없|누락|빠)|샷[^\n]{0,10}(?:없|누락)/,
    fix: 'UI 를 바꾼 작업은 마지막 커밋을 빌드한 뒤 1440(필요하면 390) 스크린샷을 찍고 REPORT 에 경로를 적는다.' },
  { id: 'no-next', rule: 'd', label: '다음 개선 제안 없음', re: /다음\s*(?:개선|단계|작업)[^\n]{0,15}(?:제안)?[^\n]{0,10}(?:없|누락|빠|모호)/,
    fix: 'REPORT 에 "## 다음 단계" 를 두고 바로 실행할 수 있는 다음 개선 1~3개를 구체적으로(파일·화면·기준 숫자) 적는다.' },
  { id: 'scope-creep', rule: 'd', label: '브리프 밖 변경', re: /브리프\s*(?:밖|범위\s*밖|외)|범위\s*(?:이탈|밖|초과)|요청하지\s*않은\s*변경/,
    fix: '브리프가 요구한 파일·화면만 바꾼다. 꼭 필요한 곁가지 변경은 REPORT 에 왜 필요했는지 한 줄로 적는다.' },
  { id: 'slop-generic', rule: 'd', label: 'SaaS 템플릿처럼 보임(슬롭)', re: /슬롭\s*테스트\s*(?:탈락|실패)|템플릿처럼|카드\s*(?:반복|그리드)|글래스모피즘|그라데이션/,
    fix: 'after 샷마다 ANTI-SLOP.md 금지 목록을 하나씩 확인하고 REPORT 의 Anti-slop review 에 통과·수정 내역을 적는다.' },
];
const PATTERN_BY_ID = new Map(PATTERNS.map((p) => [p.id, p]));

export interface Evidence { pattern: string; rule: BossRule; source: string; at: string; text: string; /** A grading's own cause rule, used when no known pattern matched. */ fix?: string }

/** Headings whose lines are review remarks (where a mistake is named), not feature descriptions. */
const REVIEW_HEAD = /anti-?slop|리뷰|review|지적|슬롭|피드백|오너|codex/i;

/**
 * Remarks in a report's review sections that name a known mistake. One per (pattern, source): a report that names
 * overlap four times is still one time the mistake was made.
 */
export function reportEvidence(source: string, at: string, md: string): Evidence[] {
  const out = new Map<string, Evidence>();
  let inReview = false;
  let fence = false;
  for (const line of md.split('\n')) {
    if (/^\s*```/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const h = /^#{1,6}\s+(.+)$/.exec(line);
    if (h) { inReview = REVIEW_HEAD.test(h[1]!); continue; }
    if (!inReview || !line.trim()) continue;
    for (const p of PATTERNS) {
      if (p.rule !== 'd' || !p.re || out.has(p.id) || !p.re.test(line)) continue;
      out.set(p.id, { pattern: p.id, rule: 'd', source, at, text: line.replace(/\s+/g, ' ').trim().slice(0, 200) });
    }
  }
  return [...out.values()];
}

/** Owner lessons and rejected drafts: a known pattern when one matches, else grouped by their normalised text. */
export function lessonEvidence(lessons: Lesson[], rejected: ApprovalItem[]): Evidence[] {
  const items = [
    // a grading's lesson is matched by its title alone (its note is the score line, the same for every grading)
    ...lessons.map((l) => ({ source: `lesson:${l.kind}:${l.ref}`, at: l.ts, text: l.kind === 'graded' ? l.title : `${l.title}${l.note ? ` — ${l.note}` : ''}`, fix: l.rule })),
    ...rejected.filter((a) => a.decision?.status === 'rejected').map((a) => ({ source: `approval:${a.id}`, at: a.decision!.at, text: `${a.title}${a.decision!.note ? ` — ${a.decision!.note}` : ''}`, fix: undefined as string | undefined })),
  ];
  const seen = new Set<string>();
  return items.flatMap((it) => {
    if (seen.has(it.source)) return [];
    seen.add(it.source);
    const known = PATTERNS.find((p) => p.re?.test(it.text));
    const key = known ? known.id : `said:${failureKey(it.text).slice(0, 60)}`;
    if (!known && key === 'said:') return [];
    return [{ pattern: key, rule: known && known.rule !== 'd' ? known.rule : 'b', source: it.source, at: it.at, text: it.text.slice(0, 200), ...(it.fix ? { fix: it.fix } : {}) }];
  });
}

export interface MergeFact {
  run: string; path: string; worktree: string; branch: string; doneAt: string;
  /** When main got the branch (the first-parent merge), or null = still not merged. */
  mergedAt: string | null;
  /** ai-msg only: when the live service last started; before mergedAt = merged but not restarted. */
  restartedAt?: string | null;
}

/** (a) as evidence: a DONE branch that took longer than `hours` to reach main (or still has not), or merged but not restarted. */
export function mergeEvidence(f: MergeFact, now: number, hours: number): Evidence | null {
  const done = Date.parse(f.doneAt);
  const merged = f.mergedAt ? Date.parse(f.mergedAt) : null;
  const waitH = ((merged ?? now) - done) / 3600_000;
  const kst = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(5, 16).replace('T', ' ');
  if (waitH >= hours) {
    const text = merged
      ? `${f.branch}: REPORT DONE ${kst(done)} → main 머지 ${kst(merged)} (${waitH.toFixed(1)}시간 방치)`
      : `${f.branch}: REPORT DONE ${kst(done)} 이후 ${waitH.toFixed(1)}시간째 머지 안 됨`;
    // dated when it became overdue, so a branch still waiting is not "seen again" on every scan
    return { pattern: 'unmerged-done', rule: 'a', source: f.path, at: new Date(merged ?? done + hours * 3600_000).toISOString(), text };
  }
  if (merged && f.restartedAt !== undefined && (f.restartedAt === null || Date.parse(f.restartedAt) < merged) && (now - merged) / 3600_000 >= hours) {
    return { pattern: 'unmerged-done', rule: 'a', source: `${f.path}#restart`, at: new Date(merged + hours * 3600_000).toISOString(), text: `${f.branch}: main 머지 ${kst(merged)} 후 ${((now - merged) / 3600_000).toFixed(1)}시간째 서비스 재시작 안 됨` };
  }
  return null;
}

/** (c): a job whose worker is gone or hung while a PID it left keeps it looking alive. */
export function deadRunEvidence(r: RunItem): Evidence | null {
  if (!r.alive || r.live || !r.stalled) return null;
  const pids = r.pids.filter((p) => p.alive).map((p) => p.pid).join(',');
  const why = r.stalled === 'reported' ? `REPORT 는 ${r.status ?? '끝'} 인데 PID ${pids} 살아 있음` : `로그가 멈췄는데 PID ${pids} 살아 있음`;
  return { pattern: 'dead-running', rule: 'c', source: r.path, at: r.movedAt ?? r.updatedAt, text: `${r.name}: ${why}` };
}

export interface Repeat { pattern: string; rule: BossRule; label: string; fix: string | null; count: number; first: string; last: string; evidence: Evidence[] }

/** The job a source belongs to: a REPORT.md and an AUDIT.md of the same folder are one place, not two. */
const placeOf = (source: string) => source.replace(/#.*$/, '').replace(/\/[^/]+\.(?:md|jsonl?)$/i, '');

/** Patterns with evidence from two or more separate jobs (the same remark copied into two files counts once). */
export function repeats(ev: Evidence[], min = 2): Repeat[] {
  const by = new Map<string, Evidence[]>();
  for (const e of ev) (by.get(e.pattern) ?? by.set(e.pattern, []).get(e.pattern)!).push(e);
  const out: Repeat[] = [];
  for (const [id, list] of by) {
    const uniq: Evidence[] = [];
    const seenSrc = new Set<string>();
    const seenText = new Set<string>();
    for (const e of [...list].sort((a, b) => a.at.localeCompare(b.at))) {
      const t = e.text.replace(/\s+/g, ' ').toLowerCase();
      const place = placeOf(e.source);
      if (seenSrc.has(place) || seenText.has(t)) continue;
      seenSrc.add(place); seenText.add(t); uniq.push(e);
    }
    if (uniq.length < min) continue;
    const p = PATTERN_BY_ID.get(id);
    out.push({ pattern: id, rule: p?.rule ?? 'b', label: p?.label ?? `같은 지적: ${uniq[0]!.text.slice(0, 80)}`, fix: p?.fix ?? uniq.find((e) => e.fix)?.fix ?? null, count: uniq.length, first: uniq[0]!.at, last: uniq[uniq.length - 1]!.at, evidence: uniq });
  }
  return out.sort((a, b) => b.count - a.count || a.pattern.localeCompare(b.pattern));
}

export const RULES_HEAD = '## 반복 실수 규칙 (보스 자동 — 같은 실수 2회 이상)';
const marker = (id: string) => `<!-- boss:${id} -->`;

/**
 * The rule file with the repeated mistakes' cause rules in its "반복 실수 규칙" section: the section is created at the
 * end when missing, a rule already there (by its marker) is left alone. Returns the text and the ids it added.
 */
export function withRules(text: string, reps: Repeat[], day: string): { text: string; added: string[] } {
  const add = reps.filter((r) => r.fix && !text.includes(marker(r.pattern)));
  if (!add.length) return { text, added: [] };
  const lines = add.map((r) => `- ${marker(r.pattern)} **${r.label}** — ${r.fix} (근거 ${r.count}회, ${r.first.slice(0, 10)}~${r.last.slice(0, 10)}, ${day} 추가)`);
  const i = text.indexOf(RULES_HEAD);
  if (i < 0) return { text: `${text.replace(/\s*$/, '')}\n\n${RULES_HEAD}\n이 섹션은 \`msg-boss\` 가 쓴다. 손으로 고쳐도 되고, 줄 앞의 boss 표시를 지우면 다음 스캔이 다시 넣는다.\n${lines.join('\n')}\n`, added: add.map((r) => r.pattern) };
  // append at the end of the section (the next heading of level ≤ 2, or the end of the file)
  const after = text.slice(i + RULES_HEAD.length);
  const next = after.search(/\n#{1,2}\s/);
  const at = next < 0 ? text.length : i + RULES_HEAD.length + next;
  const head = text.slice(0, at).replace(/\s*$/, '');
  return { text: `${head}\n${lines.join('\n')}\n${text.slice(at)}`, added: add.map((r) => r.pattern) };
}

export interface BossCheck {
  id: string; pattern: string; label: string; fix: string; createdAt: string;
  status: 'open' | 'fixed' | 'recurred';
  checkedAt: string | null;
  /** Why the last check decided what it did. */
  note: string;
}

/** The brief section every next run carries while checks are open: what to verify and how to report it. */
export function checksSection(checks: BossCheck[]): string {
  const open = checks.filter((c) => c.status !== 'fixed').slice(-6);
  if (!open.length) return '';
  return ['## 보스 체크 (자동 포함 — 반복된 실수)', '이 작업 REPORT 에 항목마다 한 줄: `보스 체크: <id> — 해결|해당 없음|미해결 — 근거`.',
    ...open.map((c) => `- \`${c.id}\` ${c.status === 'recurred' ? '(다시 일어남) ' : ''}${c.label}: ${c.fix}`.slice(0, 400))].join('\n');
}

/** `보스 체크: <id> — 해결|해당 없음|미해결` lines in a report → id → answer. */
export function checkAnswers(md: string): Map<string, 'fixed' | 'na' | 'open'> {
  const out = new Map<string, 'fixed' | 'na' | 'open'>();
  for (const m of md.matchAll(/보스\s*체크\s*[:：]\s*`?([\w.-]+)`?\s*[—–-]+\s*(해결|해당\s*없음|미해결)/g)) out.set(m[1]!, m[2] === '해결' ? 'fixed' : m[2] === '미해결' ? 'open' : 'na');
  return out;
}

/**
 * One check, re-judged: the pattern seen again after it opened → recurred; otherwise fixed once a later report says
 * 해결 (or two later DONE runs ended without the pattern). Pure.
 */
export function judgeCheck(c: BossCheck, ev: Evidence[], later: { at: string; answers: Map<string, 'fixed' | 'na' | 'open'> }[], nowIso: string): BossCheck {
  const after = ev.filter((e) => e.pattern === c.pattern && e.at > c.createdAt);
  if (after.length) return { ...c, status: 'recurred', checkedAt: nowIso, note: `열린 뒤 ${after.length}회 다시: ${after[after.length - 1]!.text.slice(0, 120)}` };
  const runs = later.filter((l) => l.at > c.createdAt);
  const said = runs.find((l) => l.answers.get(c.id) === 'fixed');
  if (said) return { ...c, status: 'fixed', checkedAt: nowIso, note: 'REPORT 가 해결이라 적었고 그 뒤 다시 일어나지 않음' };
  if (runs.length >= 2) return { ...c, status: 'fixed', checkedAt: nowIso, note: `열린 뒤 끝난 작업 ${runs.length}건에서 다시 안 일어남` };
  return { ...c, checkedAt: nowIso, note: runs.length ? `확인 중 (뒤에 끝난 작업 ${runs.length}건)` : '아직 뒤에 끝난 작업 없음' };
}

export interface BossScan {
  at: string;
  evidence: Evidence[];
  repeats: Repeat[];
  rulesAdded: string[];
  checks: BossCheck[];
  overdue: MergeFact[];
  approvals: string[];
  /** 보스 경고: 오너가 승인했는데 그 카드의 브랜치가 아직 main(base)에 없음 */
  unmerged: UnmergedApproval[];
}

export interface WeeklyHeadline { at: string; line: string; path: string }
export interface WeeklyHeadlines { boss: WeeklyHeadline | null; audit: WeeklyHeadline | null }

/** The weekly summary page (Korean, for ~/wiki/log/boss/YYYY-MM-DD.md). */
export function weeklyMarkdown(s: BossScan, day: string, weekFrom: string): string {
  const week = s.evidence.filter((e) => e.at >= weekFrom);
  const byRule = (r: BossRule) => week.filter((e) => e.rule === r).length;
  const L: string[] = [
    `updated: ${day}, source: scripts/msg-boss.ts weekly (~/.msg/boss, ~/.msg/loop/lessons.jsonl, ~/jobs/*/REPORT.md, git). 시크릿 없음.`,
    '',
    `# 보스 주간 요약 — ${day}`,
    '',
    `이번 주(${weekFrom.slice(0, 10)}~${day}) 실수 ${week.length}건: ${(['a', 'b', 'c', 'd'] as BossRule[]).map((r) => `${RULE_LABEL[r]} ${byRule(r)}`).join(' · ')}.`,
    `반복(2회 이상) ${s.repeats.length}종, 새 원인 규칙 ${s.rulesAdded.length}개, 체크 열림 ${s.checks.filter((c) => c.status === 'open').length} · 재발 ${s.checks.filter((c) => c.status === 'recurred').length} · 해결 ${s.checks.filter((c) => c.status === 'fixed').length}.`,
    '',
    '## 반복된 실수',
    ...(s.repeats.length ? s.repeats.map((r) => `- **${r.label}** (${RULE_LABEL[r.rule]}, ${r.count}회) — ${r.evidence.slice(-3).map((e) => e.text).join(' / ')}`) : ['- 없음']),
    '',
    '## 체크 항목 (원인 규칙이 효과가 있었나)',
    ...(s.checks.length ? s.checks.map((c) => `- \`${c.id}\` ${c.status === 'fixed' ? '해결' : c.status === 'recurred' ? '**재발**' : '확인 중'} — ${c.note}`) : ['- 없음']),
    '',
    '## 방치된 DONE (머지·재시작 대기)',
    ...(s.overdue.length ? s.overdue.map((f) => `- ${f.branch} (${f.path}) — DONE ${kstTime(f.doneAt)}${f.mergedAt ? `, 머지 ${kstTime(f.mergedAt)} (${((Date.parse(f.mergedAt) - Date.parse(f.doneAt)) / 3600_000).toFixed(1)}시간 뒤)` : ', 아직 머지 안 됨'}`) : ['- 없음']),
    '',
    '## 승인됐는데 main 에 없는 브랜치 (보스 경고)',
    ...(s.unmerged.length ? s.unmerged.map((u) => `- ${u.id} ${u.branch} (${u.repo}, ${u.base} 에 없음) — 승인 ${kstTime(u.approvedAt)}`) : ['- 없음']),
    '',
    '## 다음 주에 할 일',
    ...(s.checks.filter((c) => c.status === 'recurred').map((c) => `- 재발한 \`${c.id}\`: 규칙만으로 안 고쳐짐 → 테스트나 훅으로 막는 작업을 브리프로 만든다.`)),
    ...(s.overdue.some((f) => !f.mergedAt) ? ['- 승인함의 머지 요청을 처리한다 (보스가 올림).'] : []),
    '- 새 실수 패턴이 보이면 src/server/hub/controls/boss.ts PATTERNS 에 추가한다.',
    '',
  ];
  return L.join('\n');
}

/* ───────── I/O ───────── */

const git = (cwd: string, args: string[]): Promise<string | null> => new Promise((resolve) => {
  execFile('git', ['-C', cwd, ...args], { timeout: 10_000, maxBuffer: 1024 * 1024 }, (err, stdout) => resolve(err ? null : String(stdout).trim()));
});

/** The branch, its main and when main got it (first-parent merge), read-only. Null when `dir` is not a git checkout off main. */
export async function gitMergeFact(dir: string): Promise<{ branch: string; mergedAt: string | null; repo: string } | null> {
  const branch = await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (!branch || branch === 'HEAD' || branch === 'main' || branch === 'master') return null;
  const main = (await git(dir, ['rev-parse', '--verify', '-q', 'main'])) ? 'main' : (await git(dir, ['rev-parse', '--verify', '-q', 'master'])) ? 'master' : null;
  if (!main) return null;
  const common = await git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const repo = common ? path.dirname(common) : dir;
  const ahead = await git(dir, ['rev-list', '--count', `${main}..HEAD`]);
  if (ahead !== '0') return { branch, mergedAt: null, repo };
  const tip = await git(dir, ['rev-parse', 'HEAD']);
  const onMain = tip ? await git(dir, ['rev-list', '--first-parent', '--ancestry-path', `${tip}..${main}`]) : null;
  const first = onMain?.split('\n').filter(Boolean).pop();
  if (!first) return null; // the branch is main's tip itself: nothing was ever ahead
  const at = await git(dir, ['log', '-1', '--format=%cI', first]);
  return { branch, mergedAt: at && Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : null, repo };
}

export const serviceStartedAt = (unit: string): Promise<string | null> => new Promise((resolve) => {
  execFile('systemctl', ['--user', 'show', unit, '-p', 'ActiveEnterTimestamp', '--value'], { timeout: 5_000 }, (err, stdout) => {
    const t = Date.parse(String(stdout).trim().replace(/^\w{3}\s+/, '').replace(/\s+KST$/, '+09:00').replace(' ', 'T'));
    resolve(err || Number.isNaN(t) ? null : new Date(t).toISOString());
  });
});

export interface BossDeps {
  home: string;
  /** `~/.msg` */
  root: string;
  now?: () => number;
  runs: () => Promise<RunItem[]>;
  lessons: () => Promise<Lesson[]>;
  approvals: { list(): Promise<{ pending: ApprovalItem[]; decided: ApprovalItem[] }>; request(o: { title: string; detail: string; from: string; mode?: string; key?: string; git?: { repo: string; head: string; base: string } }): Promise<string> };
  /** Hours a DONE branch may wait for main (rule a). */
  hours?: number;
  /** Days of reports to read. */
  lookbackDays?: number;
  /** The rule files; default ~/.claude/CLAUDE.md and ~/.codex/AGENTS.md. */
  ruleFiles?: string[];
  mergeFact?: (dir: string) => Promise<{ branch: string; mergedAt: string | null; repo: string } | null>;
  startedAt?: (unit: string) => Promise<string | null>;
  /** Is a card's branch in its base; default: git in the card's repo (approvals.ts gitMerged). */
  merged?: (g: { repo: string; head: string; base: string }) => Promise<boolean>;
  readText?: (file: string) => Promise<string | null>;
}

interface BossState { checks: BossCheck[]; filed: Record<string, string>; lastScanAt: string | null }

export function bossPaths(root: string) {
  const dir = path.join(root, 'boss');
  return { dir, state: path.join(dir, 'state.json'), findings: path.join(dir, 'findings.jsonl'), latest: path.join(dir, 'latest.json') };
}

const abs = (home: string, p: string) => (p.startsWith('~/') ? path.join(home, p.slice(2)) : p);
const tilde = (home: string, p: string) => (p.startsWith(home + '/') ? `~/${p.slice(home.length + 1)}` : p);
const kstDay = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
/** "2026-11-09 06:54" in KST, for people. */
export const kstTime = (iso: string) => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
const stamp = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 16).replace(/[-:T]/g, '');

/** `워크트리 ~/x`, `작업 폴더: ~/x`, `Work dir: ~/x` in a brief or report → `~/x`. */
export function workTreeOf(text: string | null): string | null {
  const m = /워크트리\s*[:：]?\s*`?(~\/[\w./-]+)`?/.exec(text ?? '');
  return m ? m[1]!.replace(/[.,)/]+$/, '') : briefWorkDir(text);
}

/** gitMerged, but a branch that no longer exists counts as landed (it was merged and deleted; nothing to warn about). */
const branchMerged = (home: string) => {
  const inBase = gitMerged(home);
  return async (g: { repo: string; head: string; base: string }): Promise<boolean> => {
    const repo = g.repo.startsWith('~/') ? path.join(home, g.repo.slice(2)) : g.repo;
    if (!path.isAbsolute(repo) || (await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${g.head}`])) === null) return true;
    return inBase(g);
  };
};

export function createBoss(d: BossDeps) {
  const p = bossPaths(d.root);
  const now = d.now ?? Date.now;
  const hours = d.hours ?? 4;
  const lookback = (d.lookbackDays ?? 14) * 86400_000;
  const read = d.readText ?? ((f: string) => fs.readFile(f, 'utf8').then((t) => t.slice(0, 512 * 1024), () => null));
  const mergeFact = d.mergeFact ?? gitMergeFact;
  const startedAt = d.startedAt ?? serviceStartedAt;
  const ruleFiles = d.ruleFiles ?? [path.join(d.home, '.claude', 'CLAUDE.md'), path.join(d.home, '.codex', 'AGENTS.md')];

  const readState = async (): Promise<BossState> => {
    try { const o = JSON.parse((await read(p.state)) ?? '') as Partial<BossState>; return { checks: o.checks ?? [], filed: o.filed ?? {}, lastScanAt: o.lastScanAt ?? null }; } catch { return { checks: [], filed: {}, lastScanAt: null }; }
  };
  const writeJson = async (f: string, v: unknown) => {
    await fs.mkdir(p.dir, { recursive: true, mode: 0o700 });
    const tmp = `${f}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(v, null, 2) + '\n', { mode: 0o600 });
    await fs.rename(tmp, f);
  };

  /** Rule (a): for each DONE run in the window that names a git branch off main. */
  async function mergeFacts(runs: RunItem[]): Promise<MergeFact[]> {
    const out: MergeFact[] = [];
    const seen = new Set<string>();
    let restarted: string | null | undefined;
    for (const r of runs) {
      if (r.statusKind !== 'done' || !r.endedAt || now() - Date.parse(r.endedAt) > lookback) continue;
      const dir = abs(d.home, r.path);
      const wt = r.root === 'wt' ? r.path : r.cwd ?? workTreeOf(await read(path.join(dir, 'BRIEF.md'))) ?? workTreeOf(await read(await reportPathOf(dir)));
      if (!wt || seen.has(wt)) continue;
      seen.add(wt);
      const f = await mergeFact(abs(d.home, wt)).catch(() => null);
      if (!f) continue;
      const fact: MergeFact = { run: r.id, path: r.path, worktree: wt, branch: f.branch, doneAt: r.endedAt, mergedAt: f.mergedAt };
      // the hub itself: merged is not live until ai-msg.service restarts
      if (f.mergedAt && path.basename(f.repo) === 'ai-msg') fact.restartedAt = restarted === undefined ? (restarted = await startedAt('ai-msg.service')) : restarted;
      out.push(fact);
    }
    return out;
  }

  async function collect(runs: RunItem[]): Promise<{ ev: Evidence[]; facts: MergeFact[]; later: { at: string; answers: Map<string, 'fixed' | 'na' | 'open'> }[] }> {
    const ev: Evidence[] = [];
    const later: { at: string; answers: Map<string, 'fixed' | 'na' | 'open'> }[] = [];
    const seenReport = new Set<string>();
    for (const r of runs) {
      const dead = deadRunEvidence(r);
      if (dead) ev.push(dead);
      if (!r.hasReport || !r.endedAt || now() - Date.parse(r.endedAt) > lookback) continue;
      const dir = abs(d.home, r.path);
      const report = path.relative(dir, await reportPathOf(dir)); // REPORT.md, or out/REPORT.md when only that exists
      for (const name of [report, 'AUDIT.md']) {
        const t = await read(path.join(dir, name));
        if (!t) continue;
        const h = createHash('sha1').update(t).digest('hex');
        if (seenReport.has(h)) continue; // a worktree REPORT copied into its job folder counts once
        seenReport.add(h);
        ev.push(...reportEvidence(`${r.path}/${name}`, r.endedAt, t));
        if (name === report && r.statusKind === 'done') later.push({ at: r.endedAt, answers: checkAnswers(t) });
      }
    }
    const { decided } = await d.approvals.list().catch(() => ({ decided: [] as ApprovalItem[] }));
    ev.push(...lessonEvidence(await d.lessons().catch(() => []), decided));
    const facts = await mergeFacts(runs);
    for (const f of facts) { const e = mergeEvidence(f, now(), hours); if (e) ev.push(e); }
    return { ev, facts, later };
  }

  /** Backs a rule file up next to itself, then writes the new rules into it. Returns the ids added (same for every file). */
  async function writeRules(reps: Repeat[]): Promise<string[]> {
    const added = new Set<string>();
    for (const f of ruleFiles) {
      const text = await read(f);
      if (text === null) continue;
      const out = withRules(text, reps, kstDay(now()));
      if (!out.added.length) continue;
      // through a symlink to its target, keeping the file's mode
      const real = await fs.realpath(f).catch(() => f);
      const mode = (await fs.stat(real)).mode & 0o777;
      await fs.copyFile(real, `${f}.bak-boss-${stamp(now())}`);
      const tmp = `${real}.boss.tmp`;
      await fs.writeFile(tmp, out.text, { mode });
      await fs.rename(tmp, real);
      out.added.forEach((a) => added.add(a));
    }
    return [...added];
  }

  return {
    paths: p,
    /** The open checks as a brief section (for every 다음 작업 / loop brief). */
    async checksSection(): Promise<string> { return checksSection((await readState()).checks); },
    async headline(): Promise<WeeklyHeadline | null> {
      try { return JSON.parse((await read(p.latest)) ?? '') as WeeklyHeadline; } catch { return null; }
    },
    /**
     * One scan: evidence → repeats → rules (backup first) → checks (new ones opened, open ones re-judged) → one 승인함
     * request per DONE branch overdue for main. `dry` = compute and return, write nothing.
     */
    async scan(o: { dry?: boolean } = {}): Promise<BossScan> {
      const nowIso = new Date(now()).toISOString();
      const st = await readState();
      const runs = await d.runs();
      const { ev, facts, later } = await collect(runs);
      const reps = repeats(ev);
      const rulesAdded = o.dry ? reps.filter((r) => r.fix).map((r) => r.pattern) : await writeRules(reps);
      const day = kstDay(now());
      const have = new Set(st.checks.map((c) => c.pattern));
      for (const r of reps) {
        if (!r.fix || have.has(r.pattern)) continue;
        st.checks.push({ id: `${r.pattern}-${day.replace(/-/g, '')}`, pattern: r.pattern, label: r.label, fix: r.fix, createdAt: nowIso, status: 'open', checkedAt: null, note: `근거 ${r.count}회` });
      }
      st.checks = st.checks.map((c) => (c.createdAt === nowIso ? c : c.status === 'fixed' ? c : judgeCheck(c, ev, later, nowIso)));
      const overdue = facts.filter((f) => mergeEvidence(f, now(), hours));
      const approvals: string[] = [];
      const unmerged = await unmergedApprovals((await d.approvals.list().catch(() => ({ decided: [] as ApprovalItem[] }))).decided, d.merged ?? branchMerged(d.home));
      if (!o.dry) {
        for (const f of overdue) {
          if (f.mergedAt || st.filed[f.run]) continue;
          const waitH = ((now() - Date.parse(f.doneAt)) / 3600_000).toFixed(1);
          const id = await d.approvals.request({
            title: `머지 대기 ${waitH}시간: ${f.branch}`, from: 'msg-boss', mode: 'msg',
            // merged → the card expires; a newer 머지 대기 for the branch replaces it (approvals.ts sweep)
            key: `msg-boss:merge:${f.branch}`, git: { repo: f.worktree, head: f.branch, base: 'main' },
            detail: `보스(규칙 a): ${f.path} 가 ${kstTime(f.doneAt)} 에 STATUS: DONE 으로 끝났는데 ${f.branch} 가 아직 main 에 없습니다.\n워크트리: ${f.worktree}\n승인하시면 머지·재시작은 직접 하거나 다음 작업으로 맡기세요 (보스는 머지하지 않습니다).`,
          }).catch(() => null);
          if (id) { st.filed[f.run] = id; approvals.push(id); }
        }
        await fs.mkdir(p.dir, { recursive: true, mode: 0o700 });
        const lines = reps.map((r) => JSON.stringify({ ts: nowIso, pattern: r.pattern, rule: r.rule, count: r.count, last: r.last })).join('\n');
        if (lines) await fs.appendFile(p.findings, lines + '\n', { mode: 0o600, flag: 'a' });
        st.lastScanAt = nowIso;
        await writeJson(p.state, st);
      }
      return { at: nowIso, evidence: ev, repeats: reps, rulesAdded, checks: st.checks, overdue, approvals, unmerged };
    },
    /** The Friday summary: ~/wiki/log/boss/<day>.md and the overview's one line (latest.json). Returns the page path. */
    async weekly(s: BossScan, o: { wikiDir?: string } = {}): Promise<{ file: string; line: string }> {
      const day = kstDay(now());
      const weekFrom = new Date(now() - 7 * 86400_000).toISOString();
      const dir = o.wikiDir ?? path.join(d.home, 'wiki', 'log', 'boss');
      await fs.mkdir(dir, { recursive: true });
      const file = path.join(dir, `${day}.md`);
      await fs.writeFile(file, weeklyMarkdown(s, day, weekFrom));
      const week = s.evidence.filter((e) => e.at >= weekFrom).length;
      const recurred = s.checks.filter((c) => c.status === 'recurred').length;
      const top = s.repeats[0];
      const line = `보스 ${day.slice(5)}: 실수 ${week}건 · 반복 ${s.repeats.length}종${top ? ` (최다: ${top.label} ${top.count}회)` : ''} · 재발 ${recurred}`;
      await writeJson(p.latest, { at: s.at, line, path: tilde(d.home, file) } satisfies WeeklyHeadline);
      return { file, line };
    },
  };
}

export type BossService = ReturnType<typeof createBoss>;
