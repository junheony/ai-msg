/**
 * 개발자 글자 (owner, 2026-11-15 08:25: "함수 명 써잇는곳들 좀 없애자 ... 너가 보는거 아니고 내가 보는거잖아").
 * What the screen must never say: a function/variable/field name, a file path or line number, a job/queue/commit id,
 * a branch, a PID or port, a mail address or chat id, an English status code, a raw log tail, the agents' own jargon.
 *
 *   findDevText(line)  → every hit, with its kind (the screen-text tests, `screen:verify`, the FOUND scan)
 *   ownerText(line)    → the line in the owner's words: known names said in Korean (DICT), status codes in Korean,
 *                        unknown names / paths / ids taken out. The raw line belongs under 자세히(개발자 보기) only.
 *
 * Coin tickers, brand names and units are allowed (ALLOW). The detector is plain regexes on purpose: `screen-check`
 * stringifies DEVTEXT_SOURCE into the page so the browser and the tests judge with the same list.
 */

export type DevKind = 'secret' | 'route' | 'command' | 'url' | 'ip' | 'unit' | 'snake' | 'camel' | 'dotted' | 'assign' | 'path' | 'file' | 'line' | 'branch' | 'hash' | 'jobid' | 'pid' | 'port' | 'email' | 'chatid' | 'status' | 'log' | 'jargon' | 'time';

/**
 * A key, a token or a password file, or the folder that holds them: `~/.ssh/x.pem`, `id_ed25519`, `.env`, the deck token.
 * A function, so DEV_PATTERNS and hasSecret each get their own global regex.
 */
function SECRET_SRC(): RegExp {
  return /(?:~|\/home\/[\w.-]+)?\/?\.ssh(?:\/[\w.@-]*)*|(?:~|\/home\/[\w.-]+)?\/?\.config\/deck\/token\b|(?:[\w.\/~-]*\/)?[\w.-]+\.(?:pem|ppk|p12|pfx|key|keystore|jks)\b|\bid_(?:rsa|ed25519|ecdsa|dsa)(?:\.pub)?\b|(?:[\w.\/~-]*\/)?\.env(?:\.[\w-]+)?\b|\b(?:credentials|secrets?|tokens?)\.(?:json|txt|ya?ml|env)\b|\b(?:api|secret|access|private)[_-]?key\s*[:=]\s*\S+/gi;
}
/** Does the line carry a key or a secret's place? Such a line never reaches the screen as written (not even masked). */
export const hasSecret = (line: string | null | undefined): boolean => !!line && SECRET_SRC().test(line);
/** The line with every key / secret place and the flag in front of it ("-i ~/.ssh/a.pem") taken out. */
export const dropSecrets = (line: string): string => line
  .replace(new RegExp(String.raw`(?:\b(?:ssh|scp|sftp|rsync)\b(?:\s+-[A-Za-z]+)*\s+)?(?:-[A-Za-z]\s+)?(?:${SECRET_SRC().source})`, 'gi'), ' ')
  // what the key opened goes with it: "ssh … ubuntu@1.2.3.4"
  .replace(/\b(?:ssh|scp|sftp)\b(?:\s+-{1,2}[\w-]+)*(?=\s|$)/g, ' ');

/** [kind, pattern]. Every pattern is global; the order is the order `ownerText` takes them out. */
export const DEV_PATTERNS: [DevKind, RegExp][] = [
  // a key or a secret's place: never shown, not even masked (P0-1, 2026-11-15) — the line around it is said without it
  ['secret', SECRET_SRC()],
  // a machine time written into a sentence: "공장 루틴 2026-11-17T17:07:16으로" → "11/17 17:07" (2026-11-19)
  ['time', /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?(?![\w:])/g],
  ['url', /\bhttps?:\/\/[^\s)>\]」"'`]+/g],
  ['email', /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b|\b[\w.-]+@\d{1,3}(?:\.\d{1,3}){3}\b/g],
  ['ip', /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{2,5})?\b/g],
  ['unit', /\b[a-z][a-z0-9]*(?:-[a-z0-9]+)*-(?:collector|service|daemon|bot|engine|worker|relay|watcher|runner|agent|server|timer|cron)\b/g],
  ['path', /(?:~|\/home\/[\w.-]+|\/tmp|\/var|\/etc|\/opt|\/usr)\/[\w.\/@-]*|(?<![\w/])(?:src|scripts|tests?|dist|out|jobs|wiki|studio|docs|deploy|node_modules|evidence|logs?|\.msg|\.config)\/[\w.\/@-]+(?::\d+(?::\d+)?)?/g],
  // a page's address inside a site, written alone: "/artists", "/api/hub" (a pair like ETH/USDT has a word before it)
  ['route', /(?<![\w.:/~)\]-])\/[a-z][\w-]*(?:\/[\w.-]+)*\/?(?![\w/])/g],
  ['line', /\b[\w-]+\.(?:tsx?|mjs|jsx?|py|sh|rs|go)(?::\d+(?::\d+)?)\b/g],
  ['file', /\b(?:[\w.-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:tsx?|mjs|cjs|jsx?|py|sh|jsonl?|md|log|env|ya?ml|toml|csv|db|sqlite|lock|tmp|bak|service|timer|socket)\b(?::\d+(?::\d+)?)?/g],
  ['branch', /\b(?:feat|fix|release|chore|polish|hotfix|triage|review|studio|wip|loop|grok|tabnext|integ|nexus|backup|style|refactor|docs)\/[\w.\/-]+/g],
  ['jobid', /\b(?:jobs:)?[a-z][a-z0-9]*(?:-[a-z0-9]+)*-\d{8}(?:T?\d{4,6}Z?)?(?:-[a-z0-9]+)*\b|\b\d{8}T\d{4,6}Z?(?:-[\w]+)*|\b\d{8}-[a-z][\w-]*/g],
  ['hash', /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g],
  ['pid', /\b(?:PID|pid|PIDs|pids)\s*[:=#]?\s*\d{2,}/g],
  ['port', /(?:(?<![\w])(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\d{1,3}(?:\.\d{1,3}){3}))?:\d{4,5}\b(?![:\d])|(?:포트|\bport)\s*\d{4,5}\b/g],
  ['chatid', /(?<![\d,.])-100\d{7,}\b|\b(?:chat|thread|message|msg|topic|user)[_ ]?id\b\s*[:=]?\s*-?\d*|\b(?:chat|thread|topic)\s*#?\d{2,}\b|(?:스레드|채팅방?|토픽)\s*#?\d{2,}/gi],
  // our own tools by name ("msg-report-line test", "fable-advise") and a run's saved-command file (".command")
  ['command', /\b(?:msg|fable|ask|heavy)-[a-z][a-z0-9-]*(?:\s+(?:test|run|check|request)\b)?|(?<![\w/.])\.command\b/g],
  ['command', /\b(?:ssh|scp|rsync|git|gh|npm|npx|pnpm|curl|wget|sudo|systemctl|journalctl|python3?|pip|bash|node|tsx|docker|kubectl|tmux|claude|codex)\s+(?:-{1,2}[\w-]+|[a-z][\w:-]*)(?:\s+-{1,2}[\w-]+)*/g],
  ['assign', /\b[A-Za-z_][\w.]*\s?(?:==?|!=)\s?(?:[\w.'"-]+)/g],
  ['snake', /\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/g],
  ['camel', /\b[a-z]+(?:[A-Z][a-z0-9]*)+\b/g],
  ['dotted', /\b[a-z][a-z0-9]*(?:\.[a-z_][a-z0-9_]*)+(?:\(\))?/g],
  ['log', /\[(?:DOWN|UP|WARN|WARNING|INFO|ERR|ERROR|FAIL|OK|DEBUG)\]|\bis not running\b|\bretired on purpose\b|\bself-stopped\b|\bfail-closed\b|\bfail-open\b|\bTests?\s+\d+\s+(?:passed|failed)|\b\d+\s+(?:passed|failed)\s*\(\d+\)|\bTraceback\b|\b(?:Type|Reference|Syntax|Range)?Error:|\bat\s+\w+\s+\(|\bexit(?:ed)?\s+(?:code\s+)?\d+|\bnpm\s+(?:ERR|run)\b|\bstd(?:out|err)\b|\bvitest\b|\bvite\b|\btsx?\b(?=\s)/g],
  ['status', /\bSTATUS:\s*\w+|\b(?:NEEDS_APPROVAL|BLOCKED|WIP|PARTIAL|DONE|FAILED|FAIL|PASS|PASSED|PENDING|TIMEOUT|ERROR|OK|NOOP|SUCCESS|SKIPPED|SKIP|STALE|IDLE|RUNNING|QUEUED|REJECTED|APPROVED|DRY[ _-]?RUN|PAPER ONLY|LIVE ONLY|HALT|HALTED)\b|\b(?:ok|fail|failed|error|pending|blocked|done|stale|idle|running|queued|skipped|timeout|true|false|null|undefined|NaN|dry[ _-]?run|wip|noop|halt|halted)\b/g],
  ['jargon', /테스트\s*evidence\s*끝줄\s*불일치|테스트\s*끝줄\s*불일치|테스트\s*끝줄|원문\s*출력\s*끝줄|끝줄\s*(?:불일치|숫자)?|검증\s*미달|브리프|\bBRIEF\b|\bREPORT\b|워크트리|\bworktrees?\b|리베이스|\brebase\b|커밋\s*해시|체리픽|\bcherry-pick\b|스키마|\bschema\b|페이로드|\bpayload\b|엔드포인트|\bendpoint\b|콜백|\bcallback\b|파싱|\bparse\b|직렬화|디버그\s*로그|\bstack ?trace\b|컬렉터|\bcollector\b|\bevidence\b|\bOOS\b|\bIS\/OOS\b|\balert\b|\bscheduled\b|\bunverified\b|\bPATH\b|\bSTATUS\b|\bDRAFT\b|\bmeta\b|\bguard\b|\bwarn\b|\bjournal\b|\b(?:haiku|sonnet|opus|fable|codex)@[a-z0-9]+\b/g],
];

/**
 * Words that look like a pattern but are what the owner reads: brands and products written in mixed case, units.
 * Compared case-sensitively against the hit. Coin tickers and pairs (BTC, BTCUSDT), site names (youtube.com) and
 * account handles (@cz_binance) pass by rule, below.
 */
export const ALLOW = new Set<string>([
  'iPhone', 'iPad', 'iOS', 'macOS', 'eBay', 'xAI', 'dYdX', 'eToro', 'vidIQ', 'bStocks', 'lANTS', 'mBTC', 'kWh', 'mAh', 'pump.fun', 'yt-dlp', 'gm', 'gn',
  // formats known by their file name: "Google DESIGN.md 형식", "Suno llms.txt"
  'DESIGN.md', 'SKILL.md', 'AGENTS.md', 'CLAUDE.md', 'llms.txt', 'robots.txt',
]);
/** Only digits and units ("1h", "4h", "0.5x"), a ticker or pair, a version word. */
const LIB_RE = /^[A-Z][A-Za-z0-9]*\.js$/;
const ALLOW_RE = /^(?:[\d.,]+(?:[a-zA-Z%]{0,3})|[A-Z0-9]{2,12}(?:USDT|USDC|USD|KRW|PERP)?|v\d+(?:\.\d+)?)$/;
/** A site name: what a link points at, read as such ("youtube.com", "reports.tiger-research.com"). */
const SITE_RE = /^(?:[a-z0-9-]+\.)+(?:com|net|org|io|app|me|so|co|kr|co\.kr|go\.kr|or\.kr|ai|xyz|fun|gg|tv|be|to|fm|dev|news|wiki|us|jp|uk|cn|de|fr|in|cc|ly|sh|info|biz|pro|finance|exchange|markets?|gallery|design|wtf|site|page|link|studio|art|live|world|tech|cloud|club|space|money|land|run|works|tools|so|blog|xxx)$/;

export interface DevHit { kind: DevKind; text: string; index: number }

const passes = (kind: DevKind, text: string, line: string, at: number, allow: ReadonlySet<string>): boolean => {
  if (kind === 'secret') return false; // no allow list lets a key through
  if (allow.has(text) || LIB_RE.test(text)) return true;
  if (kind !== 'hash' && kind !== 'status' && kind !== 'jobid' && kind !== 'ip' && kind !== 'jargon' && ALLOW_RE.test(text)) return true;
  // a lowercase word inside an English sentence is a word ("both are done and"), not a status code
  if ((kind === 'status' || kind === 'jargon') && /^[a-z]/.test(text) && /[A-Za-z]{2,}[,]?\s+$/.test(line.slice(Math.max(0, at - 24), at)) && /^\s+[A-Za-z]{2,}/.test(line.slice(at + text.length, at + text.length + 24))) return true;
  if ((kind === 'dotted' || kind === 'file') && SITE_RE.test(text.replace(/^www\./, ''))) return true;
  // an account name after @ (X, Telegram, YouTube): what the owner looks up, not code
  if ((kind === 'snake' || kind === 'camel' || kind === 'dotted') && line[at - 1] === '@') return true;
  // a site name runs on into a longer dotted word the pattern cut: "reports.tiger" of reports.tiger-research.com
  if (kind === 'dotted' && line[at + text.length] === '-' && SITE_RE.test((text + line.slice(at + text.length).match(/^[\w.-]*/)![0]).replace(/^www\./, ''))) return true;
  if (kind === 'dotted' && /^\d/.test(text)) return true;
  if (kind === 'port' && !/[:]|포트|port/.test(text)) return true;
  return false;
};

/** Every dev-text hit in one line (overlaps resolved: the first pattern that claims a span wins). */
// Lines repeat on every render (a session list, a card per row): the hits of a line are kept, not found again.
const FOUND = new Map<string, DevHit[]>();
export function findDevText(line: string | null | undefined, allow: ReadonlySet<string> = ALLOW): DevHit[] {
  if (!line) return [];
  if (allow !== ALLOW) return findUncached(line, allow);
  let got = FOUND.get(line);
  if (!got) {
    got = findUncached(line, allow);
    if (FOUND.size > 4000) FOUND.clear();
    FOUND.set(line, got);
  }
  return got;
}
function findUncached(line: string, allow: ReadonlySet<string>): DevHit[] {
  if (!line) return [];
  const taken: [number, number][] = [];
  const out: DevHit[] = [];
  for (const [kind, re] of DEV_PATTERNS) {
    re.lastIndex = 0;
    for (let m = re.exec(line); m; m = re.exec(line)) {
      if (!m[0]) { re.lastIndex++; continue; }
      const lead = m[0].length - m[0].trimStart().length;
      const text = m[0].trim();
      const a = m.index + lead, b = a + text.length;
      if (!text || taken.some(([x, y]) => a < y && b > x)) continue;
      // a site name inside a url is the url's, already taken; a passing word still claims its span (no smaller hit inside it)
      taken.push([a, b]);
      if (passes(kind, text, line, a, allow)) continue;
      out.push({ kind, text, index: a });
    }
  }
  return out.sort((x, y) => x.index - y.index);
}
export const hasDevText = (line: string | null | undefined): boolean => findDevText(line).length > 0;

/**
 * Names the collectors and loops write, said the way the owner says them. Keys are exact (case-sensitive) hits; values
 * are the Korean for the thing, not a translation of the word. Add here before hiding: a hidden word is a lost word.
 */
export const DICT: Record<string, string> = {
  // trading / quant fields
  today_pnl_krw: '오늘 손익(원)', today_pnl: '오늘 손익', total_pnl: '누적 손익', total_pnl_krw: '누적 손익(원)', pnl_krw: '손익(원)', pnl: '손익', unrealized_pnl: '평가 손익',
  realized_pnl: '실현 손익', win_rate: '승률', winrate: '승률', max_dd: '최대 낙폭', max_drawdown: '최대 낙폭', drawdown: '낙폭', sharpe: '샤프 지수',
  strategy_summary: '전략 요약', strategy: '전략', equity: '자산', equity_krw: '자산(원)', balance: '잔고', position: '포지션', positions: '포지션',
  entry_price: '진입가', exit_price: '청산가', stop_loss: '손절가', take_profit: '익절가', leverage: '레버리지', notional: '포지션 규모', funding_rate: '펀딩비',
  open_interest: '미결제약정', paper: '모의', live: '실전', 'han.loop': '한 엔진 반복', han: '한 엔진', 'hold.json': '멈춤 설정', hold: '멈춤', 'mode=off': '꺼짐', 'mode=on': '켜짐',
  'mode=paper': '모의 모드', 'mode=live': '실전 모드', kill_switch: '긴급 정지', killswitch: '긴급 정지', dry_run: '모의 실행', 'dry-run': '모의 실행', DRY_RUN: '모의 실행', 'DRY RUN': '모의 실행',
  // loop / job words
  advanceSetup: '다음 단계 준비', SUCCESS: '완료', success: '완료',
  // artist round fields (goal lines: "round.json metrics 에 as_of 와 함께")
  published_url: '발행 주소', as_of: '확인 시각', 'round.json': '라운드 기록',
  research: '연구', entry_finder: '타점 찾기', day_root: '하루 기준점', paper_tune: '모의 조정',
  // shorts loop: hook shapes and title forms
  number_shock: '숫자 충격', claim_q: '주장+질문', but_not: '반전형', pov: '시점형', warning: '경고형', secret: '비밀형', story: '이야기형', did_then: '해봤더니', statement: '서술형', question: '질문형', listicle: '목록형', howto: '방법형', NEEDS_APPROVAL: '승인 필요', 'STATUS: BLOCKED': '막힘', 'STATUS: DONE': '완료', 'STATUS: PARTIAL': '일부만 끝남', 'STATUS: NEEDS_APPROVAL': '승인 필요',
  BLOCKED: '막힘', blocked: '막힘', WIP: '진행 중', wip: '진행 중', PARTIAL: '일부만 끝남', FAILED: '실패', FAIL: '실패', failed: '실패', fail: '실패', ERROR: '오류', error: '오류',
  PENDING: '대기', pending: '대기', TIMEOUT: '시간 초과', timeout: '시간 초과', ok: '정상', SKIPPED: '건너뜀', skipped: '건너뜀', SKIP: '건너뜀', STALE: '오래됨', stale: '오래됨',
  IDLE: '쉬는 중', idle: '쉬는 중', RUNNING: '도는 중', running: '도는 중', QUEUED: '줄 서는 중', queued: '줄 서는 중', REJECTED: '거절됨', APPROVED: '승인됨', NOOP: '할 일 없음', noop: '할 일 없음',
  HALT: '멈춤', HALTED: '멈춤', halt: '멈춤', halted: '멈춤', done: '완료', true: '예', false: '아니오', null: '없음', undefined: '없음', NaN: '없음',
  'PAPER ONLY': '모의 거래만', 'LIVE ONLY': '실전만', PASSED: '통과', passed: '통과',
  // jargon → what it means
  '테스트 끝줄 불일치': '테스트 결과 숫자가 보고와 달라 다시 확인 중', '테스트 끝줄': '테스트 결과', '끝줄 불일치': '보고와 실제 결과가 다름', '끝줄 숫자': '결과 숫자', 끝줄: '결과',
  '검증 미달': '확인을 통과하지 못함', 브리프: '작업 지시', BRIEF: '작업 지시', REPORT: '작업 보고', 워크트리: '작업 사본', worktree: '작업 사본', 리베이스: '최신본에 맞추기', rebase: '최신본에 맞추기',
  '커밋 해시': '변경 번호', 체리픽: '변경 옮기기', 'cherry-pick': '변경 옮기기', 스키마: '형식', schema: '형식', 페이로드: '내용', payload: '내용', 엔드포인트: '주소', endpoint: '주소',
  // grader lines (2026-11-19): what a word in a grading note means to the owner
  last_run_at: '마지막 실행 시각', alert: '알림', scheduled: '예약 작업', unverified: '확인 안 됨', PATH: '실행 경로', STATUS: '상태', DRAFT: '초안', meta: '기본 정보', guard: '안전장치', warn: '경고', journal: '시스템 기록',
  'msg-report-line': '보고 형식 검사', 'msg-report-line test': '보고 형식 검사', '.command': '명령 기록',
  콜백: '알림', callback: '알림', 파싱: '읽기', parse: '읽기', 컬렉터: '수집기', collector: '수집기', stdout: '출력', stderr: '오류 출력', vitest: '테스트', vite: '화면 빌드',
};

const HANGUL = /[가-힯]/;
const batchim = (word: string): boolean => { const w = word.replace(/[^가-힯]+$/, ''); const c = w.charCodeAt(w.length - 1); return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0; };

const rieul = (word: string): boolean => { const w = word.replace(/[^가-힯]+$/, ''); const c = w.charCodeAt(w.length - 1); return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 === 8; };

const TF: Record<string, string> = { m: '분', h: '시간', d: '일', w: '주' };
/** A strategy / hook name ("kpb_15m", "entry_finder_v1", "number_shock"): DICT, else "KPB 15분", else null (hidden). */
export function nameWord(id: string): string | null {
  if (DICT[id]) return DICT[id]!;
  const tf = /^([a-z][a-z0-9]*(?:_[a-z0-9]+)*?)_(\d+)([mhdw])$/.exec(id);
  if (tf) return `${(DICT[tf[1]!] ?? tf[1]!.replace(/_/g, ' ').toUpperCase())} ${tf[2]}${TF[tf[3]!]}`;
  const ver = /^([a-z][a-z0-9_]*?)_v(\d+)$/.exec(id);
  if (ver && DICT[ver[1]!]) return `${DICT[ver[1]!]} ${ver[2]}판`;
  return null;
}

/** What one hit becomes on the screen ('' = taken out). */
function sayHit(h: DevHit): string {
  const t = h.text;
  const d = DICT[t] ?? DICT[t.toLowerCase()];
  if (d != null) return d;
  switch (h.kind) {
    case 'url': {
      const host = /^https?:\/\/(?:www\.)?([^/?#:]+)/.exec(t)?.[1] ?? '';
      return SITE_RE.test(host) ? host : '링크';
    }
    case 'file': return /\.md$/.test(t) ? '문서' : /\.(?:jsonl?|csv|log|db|sqlite)$/.test(t) ? '기록 파일' : '';
    case 'assign': {
      const n = /^n\s?=\s?(\d+)$/.exec(t);
      return n ? `표본 ${n[1]}개` : '';
    }
    case 'status': { const k = t.replace(/^STATUS:\s*/, ''); return DICT[k] ?? DICT[k.toLowerCase()] ?? ''; }
    case 'snake': return nameWord(t) ?? '';
    case 'time': {
      const m = /^\d{4}-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(t)!;
      // a zoned time is said in KST; a bare one is said as written
      if (/(?:Z|[+-]\d{2}:?\d{2})$/.test(t)) { const d = new Date(Date.parse(t) + 9 * 3600_000); return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; }
      return `${Number(m[1])}/${Number(m[2])} ${m[3]}:${m[4]}`;
    }
    // a page of a site: its last name, read as a word ("/artists" → "artists")
    case 'route': return t.replace(/\/$/, '').split('/').pop()!.replace(/[-_]+/g, ' ');
    default: return '';
  }
}

/**
 * Whole phrases the loops write, said as what they mean (what happened, why) before any single word is looked at.
 * Order matters: the longer phrase first.
 */
export const PHRASES: [RegExp, string][] = [
  [/검증\s*미달\s*(\d+)\s*회/g, '검사를 $1번 통과하지 못함'],
  [/테스트\s*(?:evidence\s*)?끝줄\s*불일치/g, '보고한 테스트 결과가 실제 실행 결과와 달라요'],
  [/원문\s*출력\s*끝줄/g, '실행 결과 원문'],
  [/끝줄\s*불일치/g, '보고와 실제 결과가 달라요'],
  [/\[DOWN\]\s*service is not running/gi, '꺼져 있어요 (프로그램이 돌지 않음)'],
  [/(?:\bwatch\s+)?\bDOWN\b(?:\s*·\s*service is not running)?/g, '꺼짐'],
  [/\bservice is not running\b/gi, '꺼져 있음'],
  [/\bcollector (?:inactive|stopped|dead)\b/gi, '수집이 멈춤'],
  [/\bcollector (?:active|running)\b/gi, '수집 중'],
  [/\bPAPER ONLY\s*·\s*LIVE OFF\b/g, '모의 거래만 · 실전 꺼짐'],
  [/\bLIVE OFF\b/g, '실전 꺼짐'],
  [/\bLIVE ON\b/g, '실전 켜짐'],
  [/\(fail-closed\)/g, '(증거가 없으면 막음)'],
  [/\bOOS\b/g, '새 구간 검증'],
  [/작업\s+브리프/g, '작업 지시'],
  // grader lines (2026-11-19): "'47편 max 1700'" → "최고 1700"; "목표 점검: video" → "목표 점검: 영상"
  [/\bmax\s+(?=\d)/g, '최고 '],
  ...([['video', '영상'], ['game', '게임'], ['blog', '블로그'], ['artist', 'AI 아티스트'], ['quant', 'QUANT'], ['trading', '트레이딩'], ['yapping', 'X'], ['stable', '스테이블'], ['nexus', 'NEXUS'], ['products', '라이브 프로덕트'], ['payback', 'Payback'], ['stock', 'Stock Terminal']] as const)
    .map(([k, v]): [RegExp, string] => [new RegExp(String.raw`(목표\s*점검:?\s*)${k}\b`, 'g'), `$1${v}`]),
  // a round file's key names the place by itself: "round.json metrics 에" → "metrics 에" (said as 성과 기록 on the screen)
  [/\bround\.json\s+(?=(?:metrics|lessons|tracks|references|concepts|prompts|docs)\b)/g, ''],
];

/**
 * What a taken-out name leaves behind when a particle hangs on it ("a.md 는 없어서" → "문서는 없어서"), so the sentence
 * keeps its subject. Kinds not here go with their particle (P0-6: "성과 기록 에 와 함께" was a name gone, its 와 left).
 */
const STAND_IN: Partial<Record<DevKind, string>> = { path: '파일', file: '파일', line: '파일', url: '링크', email: '메일 주소', ip: '서버', port: '서버', unit: '프로그램', branch: '작업 갈래', jobid: '작업', command: '명령', time: '그때' };
const standIn = (h: DevHit): string | undefined => ((h.kind === 'path' || h.kind === 'file') && /\.md$/.test(h.text) ? '문서' : STAND_IN[h.kind]);

/**
 * A sentence broken by a word taken out (P0-6): a particle with nothing before it ("는 없어서", "( 가 대신"), two
 * particles in a row ("에 와 함께"), a particle hanging before a comma ("opentape 에 , 두"), empty brackets, a double space.
 * Plain regexes, like DEV_PATTERNS: the screen tests and the scan judge every visible line with this list.
 */
export const BROKEN_PATTERNS: [string, RegExp][] = [
  ['조사로 시작', /(?:^|[(（\[,·:]\s*)(?:은|는|을|를|에|에서|와|과|의|으로|로|만|가)(?=\s|$)/g],
  ['조사 두 개', /(?<![가-힯\w])(?:에|에서|로|으로|의|는|은|를|을)\s+(?:와|과|를|을|는|은|이|가|에|의)(?![가-힯\w])/g],
  ['조사 뒤 쉼표', /(?<=[\w가-힯])\s+(?:은|는|을|를|에|와|과|의|으로|로|이|가)\s*(?=[,.)·]|$)/g],
  ['빈 괄호', /[(（\[]\s*[,·:]?\s*[)）\]]|[(（]\s+(?=\S)/g],
  ['겹친 빈칸', /\S {2,}\S/g],
];
export interface BrokenHit { kind: string; text: string; index: number }
/** Every place in a line where a sentence reads broken. */
export function findBrokenKo(line: string | null | undefined): BrokenHit[] {
  if (!line || !/[가-힯]/.test(line)) return [];
  const out: BrokenHit[] = [];
  for (const [kind, re] of BROKEN_PATTERNS) {
    re.lastIndex = 0;
    for (let m = re.exec(line); m; m = re.exec(line)) { if (!m[0]) { re.lastIndex++; continue; } out.push({ kind, text: m[0].trim() || m[0], index: m.index }); }
  }
  return out.sort((a, b) => a.index - b.index);
}

/** The line in the owner's words (DICT first, then every remaining hit said or taken out). Idempotent. */
export function ownerText(line: string): string;
export function ownerText(line: string | null | undefined): string | null;
export function ownerText(line: string | null | undefined): string | null {
  if (line == null) return null;
  // a key or its folder is not shown at all (P0-1): out before anything else reads the line
  let s = hasSecret(line) ? dropSecrets(line) : line;
  for (const [re, to] of PHRASES) s = s.replace(re, to);
  // a quoted English label the dictionary knows: 훅 모양 'statement' → 훅 모양 '서술형'
  s = s.replace(/'([A-Za-z][\w-]*)'/g, (m, w: string) => (DICT[w] ? `'${DICT[w]}'` : m));
  for (let pass = 0; pass < 3; pass++) {
    const hits = findDevText(s);
    if (!hits.length) break;
    let out = '';
    let at = 0;
    for (const [i, h] of hits.entries()) {
      let said = sayHit(h);
      const tail = /^\s*(을|를|이|가|은|는|과|와|으로|로|의|에서|에|만)(?![가-힯])/.exec(s.slice(h.index + h.text.length));
      // "b.md 없음" → "파일 없음": a name said not to be there leaves its stand-in too
      if (!said && !tail && standIn(h) && /^\s*없/.test(s.slice(h.index + h.text.length))) said = standIn(h)!;
      if (!said && tail) {
        // a name gone with a particle on it: a stand-in noun keeps the sentence whole, else the particle goes too
        const stand = standIn(h);
        if (stand) said = stand;
        else { out += s.slice(at, h.index); at = h.index + h.text.length + tail[0].length; continue; }
      }
      // a status word opening the line is its headline: "PARTIAL 새로고침으로…" → "일부만 끝남 · 새로고침으로…"
      if (i === 0 && h.kind === 'status' && said && !/[가-힯]/.test(s.slice(0, h.index))) said += ' ·';
      // the particle after a word that changed agrees with the new word: "a.md 를" → "문서를"
      if (said && tail && tail[1] !== '에서' && tail[1] !== '만' && HANGUL.test(said)) {
        const b = batchim(said);
        const p = { 을: b ? '을' : '를', 를: b ? '을' : '를', 이: b ? '이' : '가', 가: b ? '이' : '가', 은: b ? '은' : '는', 는: b ? '은' : '는', 과: b ? '과' : '와', 와: b ? '과' : '와', 으로: b && !rieul(said) ? '으로' : '로', 로: b && !rieul(said) ? '으로' : '로', 의: '의', 에: '에' }[tail[1]!]!;
        out += s.slice(at, h.index) + said + p;
        at = h.index + h.text.length + tail[0].length;
        continue;
      }
      if (said && tail && (tail[1] === '에서' || tail[1] === '만') && HANGUL.test(said)) {
        out += s.slice(at, h.index) + said + tail[1];
        at = h.index + h.text.length + tail[0].length;
        continue;
      }
      out += s.slice(at, h.index) + said;
      at = h.index + h.text.length;
    }
    s = out + s.slice(at);
  }
  if (s === line) return s;
  return s
    .replace(/\*\*\s*\*\*/g, '').replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/[(（]\s*[,·:=\s]*[)）]/g, '').replace(/\[\s*\]/g, '').replace(/`+\s*`+/g, '').replace(/`/g, '').replace(/'\s*'/g, '')
    .replace(/\s+([,.:)\]])/g, '$1').replace(/([(\[])\s+/g, '$1').replace(/\s*·\s*/g, ' · ')
    .replace(/(?:\s*[·,:/|—–]\s*){2,}/g, ' · ')
    .replace(/^[\s·,:/|—–=-]+|[\s·,:/|—–=-]+$/g, '')
    .replace(/^(?:은|는|이|가|을|를|의|에|에서|로|으로|와|과)\s+/, '')
    // a word said twice once its name was said: "발행 주소(발행 주소)" → "발행 주소"
    .replace(/([가-힯][가-힯 ]*)\(\1\)/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** For one line: what the screen shows, and the raw line for the 개발자 보기 fold (null when nothing changed). */
export function ownerLine(line: string | null | undefined): { text: string; raw: string | null } {
  const raw = line ?? '';
  const text = ownerText(raw);
  return { text, raw: text === raw ? null : raw };
}

/** A name written as an identifier ("StandX_volume", "quant-analyzer"), read as words: "StandX volume". */
export const nameText = (name: string): string => (nameWord(name) ?? name.replace(/(?<=[A-Za-z0-9])[_-]+(?=[A-Za-z0-9])/g, ' '));

/** Exact project names with an owner-facing label; do not rewrite ordinary sentences containing these names. */
const SESSION_NAME_ALIASES: Readonly<Record<string, string>> = { 'agentic-harness': '에이전트 작업' };

/** A session or folder name on a row: the readable words of it (ownerText), else the identifier read as words. */
export const sessionName = (name: string): string => {
  if (Object.hasOwn(SESSION_NAME_ALIASES, name)) return SESSION_NAME_ALIASES[name]!;
  if (!hasDevText(name)) return name;
  const said = ownerText(name);
  return said && /[\p{L}]{2,}/u.test(said) ? said : nameText(name);
};
