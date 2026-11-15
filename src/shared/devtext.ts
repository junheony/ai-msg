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

export type DevKind = 'command' | 'url' | 'ip' | 'unit' | 'snake' | 'camel' | 'dotted' | 'assign' | 'path' | 'file' | 'line' | 'branch' | 'hash' | 'jobid' | 'pid' | 'port' | 'email' | 'chatid' | 'status' | 'log' | 'jargon';

/** [kind, pattern]. Every pattern is global; the order is the order `ownerText` takes them out. */
export const DEV_PATTERNS: [DevKind, RegExp][] = [
  ['url', /\bhttps?:\/\/[^\s)>\]」"'`]+/g],
  ['email', /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b|\b[\w.-]+@\d{1,3}(?:\.\d{1,3}){3}\b/g],
  ['ip', /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{2,5})?\b/g],
  ['unit', /\b[a-z][a-z0-9]*(?:-[a-z0-9]+)*-(?:collector|service|daemon|bot|engine|worker|relay|watcher|runner|agent|server|timer|cron)\b/g],
  ['path', /(?:~|\/home\/[\w.-]+|\/tmp|\/var|\/etc|\/opt|\/usr)\/[\w.\/@-]*|(?<![\w/])(?:src|scripts|tests?|dist|out|jobs|wiki|studio|docs|deploy|node_modules|\.msg|\.config)\/[\w.\/@-]+(?::\d+(?::\d+)?)?/g],
  ['line', /\b[\w-]+\.(?:tsx?|mjs|jsx?|py|sh|rs|go)(?::\d+(?::\d+)?)\b/g],
  ['file', /\b(?:[\w.-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:tsx?|mjs|cjs|jsx?|py|sh|jsonl?|md|log|env|ya?ml|toml|csv|db|sqlite|lock|tmp|bak|service|timer|socket)\b(?::\d+(?::\d+)?)?/g],
  ['branch', /\b(?:feat|fix|release|chore|polish|hotfix|triage|review|studio|wip|loop|grok|tabnext|integ|nexus|backup|style|refactor|docs)\/[\w.\/-]+/g],
  ['jobid', /\b(?:jobs:)?[a-z][a-z0-9]*(?:-[a-z0-9]+)*-\d{8}(?:T?\d{4,6}Z?)?(?:-[a-z0-9]+)*\b|\b\d{8}T\d{4,6}Z?(?:-[\w]+)*|\b\d{8}-[a-z][\w-]*/g],
  ['hash', /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g],
  ['pid', /\b(?:PID|pid|PIDs|pids)\s*[:=#]?\s*\d{2,}/g],
  ['port', /(?:(?<![\w])(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\d{1,3}(?:\.\d{1,3}){3}))?:\d{4,5}\b(?![:\d])|(?:포트|\bport)\s*\d{4,5}\b/g],
  ['chatid', /(?<![\d,.])-100\d{7,}\b|\b(?:chat|thread|message|msg|topic|user)[_ ]?id\b\s*[:=]?\s*-?\d*|\b(?:chat|thread|topic)\s*#?\d{2,}\b|(?:스레드|채팅방?|토픽)\s*#?\d{2,}/gi],
  ['command', /\b(?:ssh|scp|rsync|git|gh|npm|npx|pnpm|curl|wget|sudo|systemctl|journalctl|python3?|pip|bash|node|tsx|docker|kubectl|tmux|claude|codex)\s+(?:-{1,2}[\w-]+|[a-z][\w:-]*)(?:\s+-{1,2}[\w-]+)*/g],
  ['assign', /\b[A-Za-z_][\w.]*\s?(?:==?|!=)\s?(?:[\w.'"-]+)/g],
  ['snake', /\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/g],
  ['camel', /\b[a-z]+(?:[A-Z][a-z0-9]*)+\b/g],
  ['dotted', /\b[a-z][a-z0-9]*(?:\.[a-z_][a-z0-9_]*)+(?:\(\))?/g],
  ['log', /\[(?:DOWN|UP|WARN|WARNING|INFO|ERR|ERROR|FAIL|OK|DEBUG)\]|\bis not running\b|\bretired on purpose\b|\bself-stopped\b|\bfail-closed\b|\bfail-open\b|\bTests?\s+\d+\s+(?:passed|failed)|\b\d+\s+(?:passed|failed)\s*\(\d+\)|\bTraceback\b|\b(?:Type|Reference|Syntax|Range)?Error:|\bat\s+\w+\s+\(|\bexit(?:ed)?\s+(?:code\s+)?\d+|\bnpm\s+(?:ERR|run)\b|\bstd(?:out|err)\b|\bvitest\b|\bvite\b|\btsx?\b(?=\s)/g],
  ['status', /\bSTATUS:\s*\w+|\b(?:NEEDS_APPROVAL|BLOCKED|WIP|PARTIAL|DONE|FAILED|FAIL|PASS|PASSED|PENDING|TIMEOUT|ERROR|OK|NOOP|SUCCESS|SKIPPED|SKIP|STALE|IDLE|RUNNING|QUEUED|REJECTED|APPROVED|DRY[ _-]?RUN|PAPER ONLY|LIVE ONLY|HALT|HALTED)\b|\b(?:ok|fail|failed|error|pending|blocked|done|stale|idle|running|queued|skipped|timeout|true|false|null|undefined|NaN|dry[ _-]?run|wip|noop|halt|halted)\b/g],
  ['jargon', /테스트\s*evidence\s*끝줄\s*불일치|테스트\s*끝줄\s*불일치|테스트\s*끝줄|원문\s*출력\s*끝줄|끝줄\s*(?:불일치|숫자)?|검증\s*미달|브리프|\bBRIEF\b|\bREPORT\b|워크트리|\bworktrees?\b|리베이스|\brebase\b|커밋\s*해시|체리픽|\bcherry-pick\b|스키마|\bschema\b|페이로드|\bpayload\b|엔드포인트|\bendpoint\b|콜백|\bcallback\b|파싱|\bparse\b|직렬화|디버그\s*로그|\bstack ?trace\b|컬렉터|\bcollector\b|\bevidence\b|\bOOS\b|\bIS\/OOS\b/g],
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
  if (allow.has(text) || LIB_RE.test(text)) return true;
  if (kind !== 'hash' && kind !== 'status' && kind !== 'jobid' && kind !== 'ip' && ALLOW_RE.test(text)) return true;
  // a lowercase word inside an English sentence is a word ("both are done and"), not a status code
  if (kind === 'status' && /^[a-z]/.test(text) && /[A-Za-z]{2,}[,]?\s+$/.test(line.slice(Math.max(0, at - 24), at)) && /^\s+[A-Za-z]{2,}/.test(line.slice(at + text.length, at + text.length + 24))) return true;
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
  콜백: '알림', callback: '알림', 파싱: '읽기', parse: '읽기', 컬렉터: '수집기', collector: '수집기', stdout: '출력', stderr: '오류 출력', vitest: '테스트', vite: '화면 빌드',
};

const HANGUL = /[가-힯]/;
const batchim = (word: string): boolean => { const w = word.replace(/[^가-힯]+$/, ''); const c = w.charCodeAt(w.length - 1); return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0; };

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
];

/** The line in the owner's words (DICT first, then every remaining hit said or taken out). Idempotent. */
export function ownerText(line: string): string;
export function ownerText(line: string | null | undefined): string | null;
export function ownerText(line: string | null | undefined): string | null {
  if (line == null) return null;
  let s = line;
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
      // a status word opening the line is its headline: "PARTIAL 새로고침으로…" → "일부만 끝남 · 새로고침으로…"
      if (i === 0 && h.kind === 'status' && said && !/[가-힯]/.test(s.slice(0, h.index))) said += ' ·';
      // the particle after a word that changed agrees with the new word: "a.md 를" → "문서를"
      const tail = /^\s*(을|를|이|가|은|는|과|와|으로|로|의|에)(?![가-힯])/.exec(s.slice(h.index + h.text.length));
      if (said && tail && HANGUL.test(said)) {
        const b = batchim(said);
        const p = { 을: b ? '을' : '를', 를: b ? '을' : '를', 이: b ? '이' : '가', 가: b ? '이' : '가', 은: b ? '은' : '는', 는: b ? '은' : '는', 과: b ? '과' : '와', 와: b ? '과' : '와', 으로: b ? '으로' : '로', 로: b ? '으로' : '로', 의: '의', 에: '에' }[tail[1]!]!;
        out += s.slice(at, h.index) + said + p;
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

/** A session or folder name on a row: the readable words of it (ownerText), else the identifier read as words. */
export const sessionName = (name: string): string => {
  if (!hasDevText(name)) return name;
  const said = ownerText(name);
  return said && /[\p{L}]{2,}/u.test(said) ? said : nameText(name);
};
