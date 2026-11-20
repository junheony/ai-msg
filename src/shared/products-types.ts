/** 라이브 프로덕트 탭 (GET /api/hub/products): the owner's live products, read from ~/wiki/products/*.md on every request,
 * each with this request's own health GET. Read-only. */

/** What the board says about a product: alive, not answering, or not known. The health GET wins over the file. */
export type ProductLife = 'live' | 'down' | 'unknown';

/** One health GET: its HTTP code and time only — the body never leaves the server. */
export interface ProductHealth {
  state: 'up' | 'down' | 'unknown';
  code: number | null;
  ms: number | null;
  /** a short reason when not up: 시간 초과, HTTP 503, 연결 실패, 응답이 JSON 아님 … */
  reason: string | null;
  at: string;
}

export interface ProductLink { label: string; href: string }
export interface ProductMetric { label: string; value: string; asOf: string | null; unit: string | null }
export interface ProductTodo {
  /** the sentence a person reads (Korean, no ids, env names, paths or hashes — those go in `raw`) */
  text: string;
  /** an owner decision or approval (`owner: true` or a leading `[오너]`) */
  owner: boolean;
  done: boolean;
  source: string | null;
  /** the original wording with its ids, env names, paths and hashes; shown only under 「출처 보기」 */
  raw: string | null;
  /** written from an older note; whether it was settled since is not checked */
  uncertain: boolean;
}

export interface Product {
  slug: string;
  name: string;
  ownerBot: string | null;
  /** the file's own word (live | down | unknown), null when it has none */
  declared: ProductLife | null;
  life: ProductLife;
  /** why the board says so, when it is not a plain 200 (or when the file and the GET disagree) */
  lifeReason: string | null;
  url: string | null;
  extraUrls: ProductLink[];
  lastDeploy: string | null;
  lastDeploySource: string | null;
  lastDeployNote: string | null;
  metrics: ProductMetric[];
  /** owner items first, then the other open ones, done last */
  todos: ProductTodo[];
  blockers: string[];
  health: ProductHealth | null;
  /** the file's `updated:` (when its facts were last checked) */
  updated: string | null;
  /** the state file's name, e.g. bbai.md */
  file: string;
  /** the product's own mark on the board (`accent: "#9d8cf0"` in its file), null = the board picks one */
  accent: string | null;
  /** same-origin URLs of the cached logo and first-screen picture taken from the public site; null = none yet */
  logo: string | null;
  thumb: string | null;
}

export interface ProductsResponse {
  products: Product[];
  /** the folder: read, not there, or there with no product file */
  dir: 'ok' | 'missing' | 'empty';
  /** files that could not be read as a product, with why */
  skipped: { file: string; why: string }[];
  checkedAt: string;
}

/** Bits that belong under 「출처 보기」, not in a sentence: commit/hash ids, ENV_NAMES, paths and file names, release and
 * build ids, card ids, `#12` decision numbers. Empty = the text reads as plain words. */
const RAW_RES: readonly RegExp[] = [
  /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g, // a commit or content hash
  /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9*]+)+\b\*?(?:=\S*)?/g, // ENV_NAME (and its =value)
  /(?:~\/|\.{0,2}\/)[\w.-]+\/[\w./*-]*/g, // a path
  /\b[\w.-]+\.(?:md|log|json|ts|tsx|mjs|sql|env|local|yml|yaml|sh)\b/g, // a file name
  /\b[\w-]*\d{8}T\d{4,6}Z?[\w-]*/g, // a release or card id
  /\bopen-decisions\b|(?:^|(?<=\s))#\d+\b/g, // a decision number
  /\b(?=[\w-]*[a-z])[\w-]+\/(?=[\w./-]*[a-z])[\w./-]+/g, // a branch or repo path (feat/x, app/components)
  /\brelease-[\w-]+/g, // a release name
  /\b(?=[\w-]*[a-z])(?=[\w-]*[A-Z])(?=[\w-]*\d)[\w-]{16,}/g, // a build id
  /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g, // a snake_case identifier (debate_stake)
];
export function rawBits(text: string): string[] {
  return RAW_RES.flatMap((re) => [...text.matchAll(re)].map((m) => m[0]));
}

/** A sentence with its raw bits taken out (the safety net for a file that still writes them into `text`; the original
 * goes to `raw`): parentheses that hold one go whole, then the whole clauses before the first one stay (cut at a
 * sentence end or a ` — `, never mid-clause). Only when the very first clause holds one are the bits cut out of it. */
export function plainText(text: string): string {
  const s = text.replace(/\s*[(（][^()（）]*[)）]/g, (g) => (rawBits(g).length ? '' : g)).replace(/\s{2,}/g, ' ').trim();
  const clauses = s.split(/(?<=[.!?。])\s+|(?=\s+—\s+)/);
  const kept: string[] = [];
  for (const c of clauses) { if (rawBits(c).length) break; kept.push(c); }
  const head = kept.join(' ').replace(/\s+—\s*$/, '').replace(/\s{2,}/g, ' ').trim();
  if (head.replace(/[\s.,·—-]/g, '').length >= 4) return head;
  let cut = clauses[0] ?? s;
  for (const re of RAW_RES) cut = cut.replace(re, '');
  const out = cut.replace(/(^|\s)[·,、.:=]+/g, '$1').replace(/\s*[·,、]\s*(?=[.)]|$)/g, '').replace(/\s{2,}/g, ' ').replace(/\s+([,.·)])/g, '$1').trim();
  // what is left must still read as a sentence (a few Korean letters), or there is no sentence to show
  return (out.match(/[가-힣]/g) ?? []).length >= 4 ? out : '';
}
