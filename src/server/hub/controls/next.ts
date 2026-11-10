/**
 * 다음 작업: the next brief, drafted from a finished or blocked job's REPORT.md — its "다음 단계 / 남은 약점 / 후속"
 * sections, or the BLOCKED reason when it has none. The same draft feeds the overview's 다음 작업 button and the
 * self-improvement loop (loop.ts). A draft whose own items ask for a merge, a deploy, a push, a delete, a restart or a
 * trading control is never launched: it goes to 정하실 일 (the 승인함) instead. Nothing here reads beyond the texts given.
 */
import { constraintsOf, FENCE_HEAD, forbiddenAsk, NEGATED } from './guard';
import { briefOnly, type RunItem } from './jobs';
import type { RouteVerdict } from './router';

/** Headings whose items are the next work. */
const NEXT_HEAD = /다음\s*(?:단계|작업|할\s*일|과제|스텝|개선)|(?:개선|후속)\s*(?:제안|과제)|제안(?:하는)?\s*(?:다음|작업|개선)|남은\s*(?:약점|일|과제|문제|작업|항목|리스크|위험)|후속|미완|미해결|한계|알려진\s*(?:문제|약점)|개선\s*(?:점|할)|\bnext(?:\s+steps?)?\b|\bremaining\b|\bfollow[\s-]?ups?\b|\bopen\s+(?:issues|items|questions)\b|\bknown\s+(?:issues|gaps|limitations)\b|\btodo\b|\bweak(?:ness|nesses|\s+spots)\b|\blimitations?\b/i;

export const MAX_ITEMS = 12;

export type Risk = 'merge' | 'deploy' | 'push' | 'delete' | 'restart' | 'key' | 'trading';
/**
 * The risks only the owner decides (정하실 일): live trading, keys, deleting files, pushing, and deploying outside
 * ai-msg. A merge and a restart of ai-msg are the loop's own ship step (tests must pass first), so for a draft that
 * works in an ai-msg worktree they are not asks for the owner; anywhere else they still are.
 */
export function ownerRisks(risks: Risk[], aiMsg: boolean): Risk[] {
  return risks.filter((k) => !(aiMsg && (k === 'merge' || k === 'restart' || k === 'deploy')));
}

export const RISK_LABEL: Record<Risk, string> = { merge: '머지', deploy: '배포', push: 'push', delete: '삭제', restart: '서비스 재시작', key: '키·시크릿', trading: '트레이딩 제어' };

const RISKS: { k: Risk; re: RegExp }[] = [
  { k: 'merge', re: /\bmerg(?:e|es|ed|ing)\b|머지|병합|\bPR\s*(?:올리|생성|열|open|create)|\bpull\s+request\b|\bgh\s+pr\b/i },
  // a testnet deploy moves no real money (스테이블 후원 컨트랙트 테스트), and the 출시 체크리스트 is a file, not a release
  { k: 'deploy', re: /(?<!testnet\s+)\bdeploy\w*|(?<!테스트넷(?:에|으로)?\s*)배포|\bpublish\w*|출시(?!\s*(?:체크리스트|점검표))|\bship(?:ping)?\b|\brelease\s+to\b|스토어\s*(?:업로드|제출)|\bvercel\s+--prod\b/i },
  { k: 'push', re: /\bgit\s+push\b|\bpush(?:es|ed|ing)?\b|푸시/i },
  { k: 'delete', re: /\brm\s+-\w|\bdelet\w*|\bremov(?:e|al)\s+(?:the\s+)?(?:file|folder|dir|branch|data)|\bprune\b|\bpurge\b|\bdrop\s+(?:table|database)\b|삭제|지우|제거|정리\s*삭제/i },
  { k: 'key', re: /\bapi[\s_-]*key|\bprivate\s+key|\bsecret\s*key|\bseed\s+phrase|니모닉|시크릿|비밀\s*키|개인\s*키|(?:api|API)\s*키|키\s*(?:발급|교체|회전|등록|재발급|넣|바꾸)|토큰\s*(?:발급|교체|재발급)|\bcredential|자격\s*증명|\.env\b|\brotate\s+(?:the\s+)?(?:key|token)/i },
  { k: 'restart', re: /\bsystemctl\s+(?:--user\s+)?(?:restart|start|stop|enable|disable)\b|\brestart\w*|재시작|재기동|\bkill\s+-?\d*\s*\d{2,}/i },
];


/** What in `text` needs the owner: one entry per kind, in a fixed order. Clauses that forbid the act are not asks. */
export function risksOf(text: string): Risk[] {
  const found = new Set<Risk>();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    // a line that asks for a trading control is the owner's; "라이브 트레이딩 금지" is a constraint, not an ask
    if (forbiddenAsk(line)) found.add('trading');
    // a line headed "금지:" / "Do not:" forbids everything it lists
    if (FENCE_HEAD.test(line)) continue;
    // per clause: "main 에 머지 후 재시작. push·삭제 금지." asks for the merge and the restart, not for the push
    for (const clause of line.split(/[.;。!?]\s+|,\s+|\s+—\s+/)) {
      if (!clause.trim() || NEGATED.test(clause)) continue;
      for (const r of RISKS) if (r.re.test(clause)) found.add(r.k);
    }
  }
  return (['merge', 'deploy', 'push', 'delete', 'restart', 'key', 'trading'] as Risk[]).filter((k) => found.has(k));
}

interface Section { head: string; level: number; body: string[] }

function sections(md: string): Section[] {
  const out: Section[] = [];
  let cur: Section | null = null;
  let fence = false;
  for (const line of md.split('\n')) {
    if (/^\s*```/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line) ?? (/^\s*\*\*([^*]{2,60})\*\*\s*:?\s*$/.exec(line) ? ['', '######', /^\s*\*\*([^*]{2,60})\*\*/.exec(line)![1]!] : null);
    if (h) { cur = { head: h[2]!.trim(), level: h[1]!.length, body: [] }; out.push(cur); continue; }
    if (cur) cur.body.push(line);
  }
  return out;
}

const clean = (l: string) => l.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ x]\]\s+)?/i, '').replace(/\*\*|__/g, '').replace(/\s+/g, ' ').trim();

/** The items under the report's next-work headings (bullets, else the paragraph lines), de-duplicated, at most MAX_ITEMS. */
export function nextItems(report: string): { items: string[]; from: string[] } {
  const items: string[] = [];
  const from: string[] = [];
  const seen = new Set<string>();
  const secs = sections(report);
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i]!;
    if (!NEXT_HEAD.test(s.head)) continue;
    // the section runs until a heading at its own level or above; deeper headings are part of it
    const body = [...s.body];
    for (let j = i + 1; j < secs.length && secs[j]!.level > s.level; j++) body.push(`- ${secs[j]!.head}`, ...secs[j]!.body);
    const bullets = body.filter((l) => /^\s*(?:[-*+]|\d+[.)])\s+/.test(l));
    const lines = (bullets.length ? bullets : body).map(clean).filter((l) => l.length > 1 && !/^STATUS:/i.test(l) && !/^\|/.test(l));
    let took = false;
    for (const l of lines) {
      const k = l.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k); items.push(l.slice(0, 300)); took = true;
      if (items.length >= MAX_ITEMS) break;
    }
    if (took) from.push(s.head.slice(0, 60));
    if (items.length >= MAX_ITEMS) break;
  }
  return { items, from };
}

/** `작업 폴더: ~/x` (or `작업 폴더: \`~/x\``, `Work dir: ~/x`, `cwd: ~/x`) in a brief → `~/x`, else null. */
export function briefWorkDir(brief: string | null): string | null {
  const m = /(?:작업\s*폴더|작업\s*디렉터리|work(?:ing)?\s*dir(?:ectory)?|cwd)\s*[:：]\s*`?(~\/[\w./-]+|\/home\/[\w./-]+)`?/i.exec(brief ?? '');
  return m ? m[1]!.replace(/[.,)]+$/, '') : null;
}

export interface NextDraft {
  /** The run it continues. */
  of: string;
  title: string;
  brief: string;
  /** Where the next run works (`~/x`), or null = a new job folder. */
  cwd: string | null;
  items: string[];
  /** The headings the items came from; ['STATUS'] when drafted from the BLOCKED reason. */
  from: string[];
  /** Non-empty = not launchable; it goes to 정하실 일. */
  risks: Risk[];
  /** Nothing to continue: the report names no next step and the run is not blocked. */
  empty: boolean;
  /** The router's verdict (router.ts), attached by jobs.nextDraft; absent on an older server. */
  route?: RouteVerdict;
}

const shortTitle = (t: string) => t.replace(/^\s*(?:BRIEF\s*[—:-]\s*|#\s*)/i, '').replace(/^(?:(?:다음 작업|수정 \d\/\d)\s*[—:-]\s*)+/, '').replace(/\s+/g, ' ').trim().slice(0, 70);

/** The next brief for a run, from its REPORT.md (and its BRIEF.md for the work folder). Pure. */
export function draftNext(o: { run: Pick<RunItem, 'id' | 'name' | 'path' | 'title' | 'statusKind' | 'status' | 'reason' | 'cwd'>; report: string | null; brief: string | null; /** loop-learn's lessons section, written in as is (never judged for risk). */ lessons?: string }): NextDraft {
  const { run } = o;
  const { items, from } = o.report ? nextItems(o.report) : { items: [], from: [] };
  const blocked = run.statusKind === 'blocked' || run.statusKind === 'partial';
  const reason = run.reason ?? (blocked ? (run.status ?? '').replace(/^\w+\s*:?\s*/, '') : '');
  const todo = items.length ? items : blocked && reason ? [`막힌 이유를 먼저 푼다: ${reason}`, '풀리면 원래 브리프의 남은 부분을 끝낸다.'] : [];
  const usedFrom = items.length ? from : todo.length ? ['STATUS'] : [];
  const cwd = run.cwd ?? briefWorkDir(o.brief ? briefOnly(o.brief) : null);
  const title = `다음 작업 — ${shortTitle(run.title) || run.name}`;
  // "트레이딩·키 금지" in the old brief is carried as a constraint (never a reason to refuse the draft)
  const constraints = constraintsOf(o.brief ? briefOnly(o.brief) : null);
  const statusWord = run.statusKind === 'done' ? 'STATUS: DONE' : run.status ? `STATUS: ${run.status}` : '보고 없음';
  const body = [
    `# ${title}`,
    '',
    `이전 작업: \`${run.path}\` (${statusWord}). 그 폴더의 REPORT.md 를 먼저 읽고, 아래 남은 항목을 이어서 처리한다.`,
    ...(cwd ? [`작업 폴더: \`${cwd}\``] : []),
    '',
    '## 할 일',
    ...todo.map((t) => `- ${t}`),
    '',
    ...(o.lessons?.trim() ? [o.lessons.trim(), ''] : []),
    ...(constraints.length ? ['## 제약 (이전 브리프에서 그대로)', ...constraints.map((c) => `- ${c}`), ''] : []),
    '## 지킬 것',
    '- 로컬 커밋만 한다. push·PR·merge·배포·서비스 재시작·파일 삭제가 필요하면 하지 말고 `msg-approve request` 로 승인함에 올린다.',
    '- 끝나면 무엇을 했고 무엇이 남았는지 REPORT.md 의 "다음 단계" 와 "남은 약점" 에 적는다.',
  ].join('\n');
  // risk is judged on what the draft asks for (its items), not on the standing rules it carries
  return { of: run.id, title, brief: body, cwd, items: todo, from: usedFrom, risks: risksOf([run.title, ...todo].join('\n')), empty: todo.length === 0 };
}

/** The same failure said twice: lowercased, ids/numbers/paths/times dropped, so "timeout after 31s" == "timeout after 40s". */
export function failureKey(reason: string | null | undefined): string {
  return (reason ?? '').toLowerCase()
    .replace(/[`'"«»「」]/g, '')
    .replace(/(?:~|\/)[\w./-]+/g, '')
    .replace(/\b[0-9a-f]{7,40}\b/g, '')
    .replace(/\d+(?:[.:]\d+)*\s*(?:ms|s|m|h|분|초|시간|%|kb|mb)?/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .slice(0, 120);
}
