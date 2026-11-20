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
  text: string;
  /** an owner decision or approval (`owner: true` or a leading `[오너]`) */
  owner: boolean;
  done: boolean;
  source: string | null;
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
}

export interface ProductsResponse {
  products: Product[];
  /** the folder: read, not there, or there with no product file */
  dir: 'ok' | 'missing' | 'empty';
  /** files that could not be read as a product, with why */
  skipped: { file: string; why: string }[];
  checkedAt: string;
}
