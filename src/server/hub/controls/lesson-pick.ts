/**
 * Which lessons a brief carries (P1-5, 2026-11-23). Before this the newest 8 lessons went into every brief whatever the work,
 * and a goal job got none: '테스트 evidence 끝줄 불일치' was written into briefs 478 times and still came back 142 times,
 * because the line was a title ("this went wrong"), not a rule the worker could follow, and was soon pushed out by newer ones.
 *
 * Now each lesson belongs to a family (the same mistake in other words). A family the grader found in two or more runs is a
 * 반복 실수: it goes to a 금지 section at the top, with one concrete rule. Other lessons go in only when they relate to the
 * work (a screen rule only to a screen job, an unknown one when it shares words with the brief). The owner's own rejections
 * and notes always go in. A marker comment names the families a brief warned about, so the loop can count a family that comes
 * back in the very run it was warned in (repeatStats measures the rest).
 */
import { forbiddenAsk, hasSecret } from './guard';
import type { Lesson } from './loop-learn';

/** What a brief is about: its title and text, where it works, and the runs it continues (their own lessons always apply). */
export interface LessonContext { title: string; text?: string; cwd?: string | null; runs?: string[] }

export interface LessonFamily {
  id: string; label: string; test: RegExp;
  /** `ui`: only for a job that touches a screen. */
  scope: 'all' | 'ui';
  /** The rule a worker can follow (one line), written instead of the lesson's own words. */
  rule: string;
}

export const LESSON_FAMILIES: LessonFamily[] = [
  { id: 'test-evidence', label: '테스트 evidence 끝줄 불일치', scope: 'all', test: /끝줄/,
    rule: '`테스트:` 줄은 이렇게 쓴다 — 테스트: <명령> → `<evidence 파일의 마지막 줄 그대로>` (evidence/<이름>.txt). 끝줄은 백틱 안에 한 글자도 바꾸지 않고 붙이고(숫자 요약·고쳐 쓰기 금지), 부분 재실행 숫자는 다른 줄에 적는다.' },
  { id: 'no-output', label: '산출물 없음', scope: 'all', test: /산출물 없음|산출물(?:을|이)? (?:만들었다는|있다는) (?:언급|증거)/,
    rule: '`산출물: <경로>` 줄에 이 실행이 만든 파일·커밋을 하나 이상 적는다. 하나도 없으면 DONE 이 아니라 `STATUS: BLOCKED: <무엇이 막았나>` 로 닫는다.' },
  { id: 'test-failed', label: '테스트 실패', scope: 'all', test: /테스트 \d+건 실패/,
    rule: '실패한 테스트가 남아 있으면 DONE 으로 닫지 않는다. 고치고 다시 돌린 끝줄을 적거나, 내 변경과 무관하면 그 테스트 이름과 근거를 적고 BLOCKED 로 닫는다.' },
  { id: 'live-shot', label: '화면 라이브 샷 부족', scope: 'ui', test: /라이브 샷|샷 부족|스크린샷(?:이|도)? (?:없|부족)/,
    rule: '화면을 바꿨으면 마지막 커밋을 빌드한 뒤 1440·390 과 상세·펼친 보기 샷을 찍어 `evidence/` 에 두고 REPORT 에 경로와 커밋 해시를 적는다.' },
  { id: 'ui-selfcheck', label: '화면 자가검증 실패', scope: 'ui', test: /화면 자가검증/,
    rule: '샷을 찍은 뒤 화면 자가검증(겹침·대비·중복)을 다시 돌려 통과한 출력을 evidence 에 남긴다.' },
  { id: 'secret-like', label: '보고서에 비밀값처럼 보이는 문자열', scope: 'all', test: /비밀값/,
    rule: 'REPORT 에 긴 무작위 문자열(해시·ID·주소 포함)을 통째로 붙이지 않는다. 앞 8자만 적거나 파일 경로로 가리킨다.' },
  { id: 'no-status', label: 'REPORT 에 STATUS 줄이 없음', scope: 'all', test: /STATUS 줄/,
    rule: 'REPORT.md 의 마지막 줄은 `STATUS: DONE` 또는 `STATUS: BLOCKED: <이유>` 다.' },
  { id: 'left-process', label: '남긴 프로세스 누락', scope: 'all', test: /남긴 프로세스/,
    rule: 'REPORT 에 `남긴 프로세스: 없음` 또는 PID 와 이유를 적는다.' },
  { id: 'claim-evidence', label: '주장과 증거 불일치', scope: 'all', test: /(?:출력 파일|evidence 파일|로그 파일|원문 출력).{0,40}(?:대조|뒷받침|붙여|남긴다|적는다)|숫자나 evidence\/ 파일 경로가 없|사실로 확인할 수 없/,
    rule: 'REPORT 의 숫자·경로·"확인함" 은 같은 실행에서 `msg-evidence` 로 저장한 파일의 줄과 맞춘다. 저장하지 않은 확인은 `미검증` 이라고 적는다.' },
];

const UI_WORDS = /화면|UI|ui\b|스크린샷|샷|1440|390|레이아웃|카드|버튼|페이지|대시보드|tsx|css|프론트|web\//;

/** The family of a lesson (its title and rule); an unknown one is its own title with numbers and brackets taken out. */
export function lessonFamily(l: Pick<Lesson, 'title'> & { rule?: string }): string {
  const t = `${l.title} ${l.rule ?? ''}`;
  const f = LESSON_FAMILIES.find((x) => x.test.test(t));
  if (f) return f.id;
  return `x:${l.title.replace(/\(.*?\)|\[.*?\]/g, '').replace(/\d[\d,.]*/g, '#').replace(/\s+/g, ' ').trim().slice(0, 60)}`;
}

/** The run a lesson came from (graded refs are `<run>#<attempt>#<n>`); owner lessons are their own. */
const runOf = (l: Lesson) => (l.kind === 'graded' ? l.ref.split('#')[0]! : `${l.kind}:${l.ref}`);

// a Korean word without its particle (숫자를 → 숫자), so the same noun matches in other sentences
const stem = (w: string) => (/[가-힣]/.test(w) && w.length > 2 ? w.replace(/(?:으로|에서|에게|까지|부터|이나|과|와|을|를|이|가|은|는|에|의|로|도|만)$/, '') : w);
const words = (s: string) => new Set((s.toLowerCase().match(/[가-힣]{2,}|[a-z][a-z0-9_-]{2,}/g) ?? []).map(stem).filter((w) => w.length >= 2 && !STOP.has(w)));
const STOP = new Set(['보고서', 'report', '적는다', '같은', '한다', '하지', '않는다', '있다', '없다', '브리프', '이번', '실행', '작업', '그리고', '때문에', '에서', '으로', '테스트']);

export const isUiWork = (c: LessonContext) => UI_WORDS.test(`${c.title}\n${c.text ?? ''}\n${c.cwd ?? ''}`);

export interface LessonPick {
  /** Families seen in ≥2 runs that apply here: the 금지 section. */
  banned: { id: string; label: string; rule: string; runs: number }[];
  /** Other lessons that apply, newest first. */
  related: Lesson[];
  /** The owner's own rejections and notes (always in). */
  owner: Lesson[];
}

/** The lessons for one brief: repeats as bans, the related rest, the owner's always. */
export function pickLessons(lessons: Lesson[], ctx: LessonContext, o: { maxRelated?: number; maxOwner?: number } = {}): LessonPick {
  const ui = isUiWork(ctx);
  const ctxWords = words(`${ctx.title}\n${(ctx.text ?? '').slice(0, 4000)}`);
  const graded = lessons.filter((l) => l.kind === 'graded');
  const own = new Set(ctx.runs ?? []);
  const runsBy = new Map<string, Set<string>>();
  for (const l of graded) { const f = lessonFamily(l); (runsBy.get(f) ?? runsBy.set(f, new Set()).get(f)!).add(runOf(l)); }
  const fam = (id: string) => LESSON_FAMILIES.find((f) => f.id === id);
  const applies = (id: string, l?: Lesson) => {
    const f = fam(id);
    if (f) return f.scope === 'all' || ui;
    if (!l) return false;
    if (own.has(runOf(l))) return true;
    // two shared words (one when the lesson has no more than one of its own)
    const lw = words(`${l.title} ${l.rule ?? ''}`);
    const need = Math.min(2, lw.size);
    let n = 0;
    for (const w of lw) if (ctxWords.has(w) && ++n >= need) return need > 0;
    return false;
  };
  const banned: LessonPick['banned'] = [];
  for (const [id, runs] of runsBy) {
    if (runs.size < 2 || !applies(id, graded.findLast((l) => lessonFamily(l) === id))) continue;
    const f = fam(id);
    const last = graded.findLast((l) => lessonFamily(l) === id)!;
    banned.push({ id, label: f?.label ?? last.title.slice(0, 80), rule: f?.rule ?? (last.rule ?? last.title).slice(0, 240), runs: runs.size });
  }
  banned.sort((a, b) => b.runs - a.runs);
  const bannedIds = new Set(banned.map((b) => b.id));
  const seen = new Set<string>();
  const related: Lesson[] = [];
  for (const l of [...graded].reverse()) {
    if (related.length >= (o.maxRelated ?? 5)) break;
    const id = lessonFamily(l);
    if (bannedIds.has(id) || seen.has(id) || !(applies(id, l) || own.has(runOf(l)))) continue;
    seen.add(id); related.push(l);
  }
  const owner = lessons.filter((l) => l.kind !== 'graded').slice(-(o.maxOwner ?? 6)).reverse();
  return { banned: banned.slice(0, 6), related, owner };
}

/** The families a brief was warned about (its last marker: a fix brief quotes the run it fixes), [] when none. */
export const warnedFamilies = (brief: string): string[] => ([...brief.matchAll(/<!-- msg-lessons: ([^>]*) -->/g)].at(-1)?.[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/**
 * A brief without the lesson sections an earlier launch put in it (a fix quotes its run's brief, then adds today's lessons).
 * A marked section (today's headings) goes up to its marker, whatever its lines hold. The older unmarked
 * `(자동 포함)` one has no end mark: it is its heading, the one line under it, its `- ` items and blank lines, and any other
 * line ends it, so the brief's own text after it stays.
 */
export const stripLessons = (brief: string): string => {
  const lines = brief.split('\n');
  const out: string[] = [];
  const isMarker = (l: string) => /^<!-- msg-lessons: [^>]*-->\s*$/.test(l);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (isMarker(line)) continue;
    const marked = /^## (?:같은 실수 반복 — 금지 \(자동 포함\)|지난 거절·되돌림·채점 지적 \(이 작업과 관련된 것, 자동 포함\))/.test(line);
    const end = marked ? lines.findIndex((l, j) => j > i && isMarker(l)) : -1;
    if (end > i) { i = end; continue; }
    if (marked || line.startsWith('## 지난 거절·되돌림·채점 지적 (자동 포함)')) {
      let j = i + 1;
      if (j < lines.length && lines[j]!.trim() && !lines[j]!.startsWith('## ') && !lines[j]!.startsWith('- ')) j++;
      while (j < lines.length && (!lines[j]!.trim() || lines[j]!.startsWith('- '))) j++;
      i = j - 1; continue;
    }
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
};

// a lesson is one line in a brief: a rule or note written on several lines is joined (stripLessons relies on it too)
const oneLine = (t: string) => t.replace(/\s*\n\s*/g, ' ');

/** The brief section for one job; '' when nothing applies. */
export function lessonBriefSection(lessons: Lesson[], ctx: LessonContext): string {
  // a lesson line the brief guard would refuse (a trading ask, a secret shape) is left out: it must never stop the job it warns
  const safe = (t: string) => !forbiddenAsk(t) && !hasSecret(t);
  const p = pickLessons(lessons.filter((l) => safe(`${l.title} ${l.rule ?? ''} ${l.note}`)), ctx);
  if (!p.banned.length && !p.related.length && !p.owner.length) return '';
  const word: Record<Lesson['kind'], string> = { rejected: '오너가 거절', reverted: '오너가 되돌림', manual: '오너 메모', graded: '채점 지적' };
  const out: string[] = [];
  if (p.banned.length) {
    out.push('## 같은 실수 반복 — 금지 (자동 포함)', '아래는 다른 작업들이 이미 여러 번 같은 이유로 돌려받은 것이다. 이번 REPORT 에서 한 번 더 나오면 바로 돌려보낸다.');
    out.push(...p.banned.map((b) => oneLine(`- 금지: ${b.label} (${b.runs}개 작업에서 반복) → ${b.rule}`).slice(0, 420)));
  }
  if (p.related.length || p.owner.length) {
    out.push(...(out.length ? [''] : []), '## 지난 거절·되돌림·채점 지적 (이 작업과 관련된 것, 자동 포함)', '같은 방향을 다시 제안하지 말고, 같은 지적을 다시 받지 않게 한다. 피할 수 없으면 왜 다른지 REPORT 에 적는다.');
    out.push(...[...p.owner, ...p.related].map((l) => oneLine(`- ${word[l.kind]}: ${l.rule ?? l.title}${l.kind !== 'graded' && l.note ? ` — ${l.note}` : ''}`).slice(0, 300)));
  }
  out.push(`<!-- msg-lessons: ${p.banned.map((b) => b.id).join(',')} -->`);
  return out.join('\n');
}

export interface RepeatStats {
  /** (run, family) pairs the grader wrote in the window. */
  occurrences: number;
  /** Of those, a family some earlier run already had. */
  repeats: number;
  /** repeats / occurrences (0 when none). */
  rate: number;
  top: { id: string; label: string; runs: number }[];
}

/**
 * How often the grader writes a mistake another run already had: per (run, family) once, in time order, over the lessons
 * since `since` (the earlier ones only count as "seen before").
 */
export function repeatStats(lessons: Lesson[], o: { since?: number } = {}): RepeatStats {
  const seen = new Set<string>();
  const pairs = new Set<string>();
  const runs = new Map<string, Set<string>>();
  let occurrences = 0; let repeats = 0;
  for (const l of [...lessons].filter((x) => x.kind === 'graded').sort((a, b) => a.ts.localeCompare(b.ts))) {
    const f = lessonFamily(l); const run = runOf(l);
    const k = `${run}\n${f}`;
    if (pairs.has(k)) continue;
    pairs.add(k);
    const inWindow = !o.since || Date.parse(l.ts) >= o.since;
    if (inWindow) {
      occurrences++;
      if (seen.has(f)) repeats++;
      (runs.get(f) ?? runs.set(f, new Set()).get(f)!).add(run);
    }
    seen.add(f);
  }
  const top = [...runs].filter(([, s]) => s.size >= 2).sort((a, b) => b[1].size - a[1].size).slice(0, 5)
    .map(([id, s]) => ({ id, label: LESSON_FAMILIES.find((f) => f.id === id)?.label ?? id.replace(/^x:/, ''), runs: s.size }));
  return { occurrences, repeats, rate: occurrences ? Math.round((repeats / occurrences) * 1000) / 1000 : 0, top };
}
