/**
 * Plain words for the hub's display layer. Collectors speak in unit names, file names, config keys and English enums
 * (`wallet-intel.service 실패`, `status.json · history 166줄`, `(x_api.enabled=false)`); the owner reads the hub for what it
 * means, not how it is built. `plain()` rewrites those tokens into short Korean; `isTechnical()` says when a whole line
 * is machine output (a trace, an id list, a URL) and belongs only under 자세히. The data and the API are unchanged:
 * callers keep the raw string and may show it folded away.
 */

/** "vf-alba-theater-20261104-151" → "vf alba theater": an internal slug read as the name it is (date and run number dropped). */
export const slugName = (slug: string): string => slug.replace(/-\d{8}(?:-\d+)?$/, '').replace(/^\d{8}-/, '').replace(/[-_]+/g, ' ').trim();
const named = (_: string, slug: string): string => `「${slugName(slug)}」`;

const RULES: [RegExp, string | ((m: string, g: string) => string)][] = [
  // a command line the owner would have to type: python3 scripts/keys.py keys-check
  [/\b(?:python3?|bash)\s+[\w./~-]+(?:\s+[a-z][\w-]*)*/g, '스크립트 실행'],
  // systemd / launchd units → the thing they are
  [/\b[\w@-]+(?:\.[\w-]+)*\.(?:service|timer|socket)\b/g, '자동 실행 작업'],
  [/\b(?:systemd|launchd)\b/g, '자동 실행'],
  // config assignments in parentheses: (x_api.enabled=false), (exit-code)
  [/\s*\((?:[\w.]+=[\w.]+|exit-code|exit \d+|signal|[a-z]+(?:[-_][a-z]+)+)\)/g, ''],
  // home/relative paths and bare file names
  [/(?:~|\.{0,2})\/[\w./-]+\.(?:env|toml|ya?ml|ini|conf)\b/g, '설정 파일'],
  [/(?:~|\.{0,2})?(?:\/?[\w.-]+\/)+[\w.-]+\.py\b/g, '스크립트'],
  [/\b[\w-]+\.py\b/g, '스크립트'],
  [/\b[\w.-]+\.(?:jsonl?|log|csv|db|sqlite)\b/g, '기록 파일'],
  [/\b[\w.-]+\.(?:wav|mp3|m4a)\b/g, '음성 파일'],
  [/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, '설정값'],
  // backups and internal slugs: 'sprinkler-independent-activation', vf-alba-theater-20261104-151 → the name they carry,
  // in 「」 (BRIEF22 §8: a real name, never a stand-in like 해당 항목); the date and run number go
  [/\.bak-\d{6,}\b/g, ' 백업'],
  [/'([a-z0-9]+(?:-[a-z0-9]+){2,})'/g, named],
  [/\b([a-z]+(?:-[a-z0-9]+)*-\d{8}(?:-\d+)?)\b/g, named],
  // English enums and words the collectors pass through
  [/\bDRY[ _]RUN\b/g, '모의 실행'],
  [/\bstale\b/g, '오래됨'],
  [/\binactive\b/g, '멈춤'],
  [/\bwarn\b/g, '주의'],
  // an HTTP call's own words: "OKX GET failed /api/v5/market/candles error" → OKX 요청 실패 (the route is for 자세히)
  [/\b(?:GET|POST|PUT|DELETE)\s+failed\s+\/[\w./-]+(?:\s+error\b)?(?::\s*<[^>]*>?)?/g, '요청 실패'],
  [/\bfailed\b/g, '실패'],
  [/\s*\((?:LOST|PASS|FAIL)\)/g, ''],
  // tool versions: "codex-cli 0.159.2" says the tool answered; the number is for 자세히
  [/\b[a-z][\w-]*-cli v?\d+(?:\.\d+)+\b/g, '설치됨'],
  // a local port is not something a reader can act on: ":8765", "대시보드 8765"
  [/\s*:\d{4,5}\b/g, ''],
  [/(대시보드|서버|포트)\s+\d{4,5}\b/g, '$1'],
  // how a CLI behaves inside a parenthesis: (agy TUI, 끝나면 q)
  [/\s*\([^)]*\b(?:TUI|CLI|tmux)\b[^)]*\)/g, ''],
];

/** The line with its technical tokens put into words. Idempotent; a line without such tokens is returned as is. */
export function plain(text: string): string {
  let out = text;
  for (const [re, to] of RULES) out = typeof to === 'string' ? out.replace(re, to) : out.replace(re, to);
  // "설정 파일 설정 파일" after two adjacent replacements, stray separators, doubled spaces
  return out.replace(/(설정 파일|스크립트|기록 파일|자동 실행 작업)(?:\s*[·,]\s*\1)+/g, '$1').replace(/\s{2,}/g, ' ').replace(/(설정 파일|스크립트|기록 파일|음성 파일) (에|을|를|이|가|은|는|로|의)(?=[\s,.)]|$)/g, '$1$2').replace(/\s+([,)])/g, '$1').replace(/^[\s·,—-]+|[\s·,—-]+$/g, '').trim();
}

const HANGUL = /[가-힯]/;

/**
 * A line that is machine output rather than a sentence: a URL, a stack/trace fragment, a list of identifiers, an English
 * error. Hangul-bearing lines count only when they are mostly identifiers (`flash_crash, dwf_setup … 외 11`).
 */
export function isTechnical(text: string | undefined | null): boolean {
  if (!text) return false;
  const t = text.trim();
  if (/https?:\/\//.test(t)) return true;
  if (/\b\w+(?:\.\w+)+:\s|Error\b|Traceback|\[['"]/.test(t)) return true;
  const ids = t.match(/\b[a-z0-9]+(?:[_-][a-z0-9]+)+\b/g) ?? [];
  if (ids.length >= 3) return true;
  if (!HANGUL.test(t) && /[a-z]{3,}/i.test(t) && t.split(/\s+/).length >= 4) return true;
  return false;
}

/** For one alert/hint: what to show, and the raw text to fold under 자세히 when something was rewritten or hidden. */
export function plainLine(text: string, hint?: string | null): { text: string; hint: string | null; detail: string | null } {
  const shown = plain(text);
  const techHint = isTechnical(hint);
  const shownHint = hint && !techHint ? plain(hint) : null;
  const changed = shown !== text || (hint ? techHint || shownHint !== hint : false);
  const detail = changed ? [text, hint].filter(Boolean).join('\n') : null;
  return { text: shown || text, hint: shownHint || null, detail };
}

/** An upstream error as the owner should read it: a Korean phrase stays, a timeout says so, anything else is 응답 없음. */
export function saidError(err: string | null | undefined): string {
  if (!err) return '응답 없음';
  if (/time ?out|timed out|abort|시간 초과/i.test(err)) return '시간 초과';
  const p = plain(err);
  return /[가-힯]/.test(p) && !isTechnical(p) && !/[:/{}[\]]/.test(p) ? p : '응답 없음';
}

/** A failed panel load in the owner's words: the panel's own Korean sentence stays, the browser's ("signal timed out", "Failed to fetch") does not. */
export function loadErrorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const name = e instanceof Error ? e.name : '';
  if (name === 'TimeoutError' || name === 'AbortError' || /time ?out|timed out|abort/i.test(msg)) return '상태를 늦게 받아 다시 시도해요. 잠시 뒤 새로고침해 보세요.';
  if (/[가-힯]/.test(msg)) return msg;
  return '서버에 연결하지 못했어요. 잠시 뒤 다시 불러와 보세요.';
}

/**
 * OPS 가 자기 자료를 못 받았을 때의 주의: 경로(/api/ops)·API·오류 같은 말 없이 쉬운 말로. 원문은 raw 로 돌려줘 툴팁·aria 에만 둔다.
 * 해당 없으면 null (그대로 plainLine 을 쓴다).
 */
export function easyAlert(text: string): { text: string; raw: string } | null {
  const costs = /^\/api\/ops 응답 없음/.test(text);
  const printers = /^프린터 상태 응답 없음.*미러 파일 값 표시/.test(text);
  if (!costs && !printers) return null;
  if (costs) return { text: 'OPS 자료를 못 받았어요 · 7일 비용을 계산 못 해요', raw: text };
  return { text: '프린터 상태를 못 받았어요 · 저장해 둔 값을 보여줘요', raw: text };
}
