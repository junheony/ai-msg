/**
 * `GET /api/hub/verify-feed` — X 포스트 주장 검증 판정(검증 피드)을 NEXUS 홈 「주장 검증」 카드에 붙이는 읽기 전용 어댑터.
 *
 * 하는 일: ~/.local/state/verify_feed/ 의 verdicts.jsonl(한 줄 = 판정 하나, 같은 id 는 뒤의 줄이 이긴다)과
 * pending.json(REPORT 는 있는데 판정이 안 올라온 검증 잡)을 읽어 길이 제한 · 홈 경로 가림 · 링크 확인 후 돌려준다.
 * 생산자는 arbitrage-nexus/scripts/verify_feed.py(바꾸지 않는다). 정렬 · 적중률은 그 스크립트의 load() · stats() 와 같다.
 * 하지 않는 일: 쓰기 · 텔레그램 · published.json/topic.json 읽기. 디렉터리는 생성 때 고정, 요청으로 바꿀 수 없다.
 * 파일이 없으면 빈 목록(ready=false) — 지어내지 않는다. 파일 크기·수정 시각이 그대로면 다시 읽지 않는다.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { isVerdict, recentDays, verifyStats, type VerifyFeedView, type VerifyPending, type VerifyRecord } from '../../shared/verify-feed';
import { errorText, isObj, scrub, stripSecrets } from './shared';

export const VERIFY_FEED_PREFIX = '/api/hub/verify-feed';
/** 판정 하나가 ~600 B — 수천 건이 쌓여도 이 안이다. 넘으면 우리 파일이 아니다. */
export const VERIFY_FEED_MAX_BYTES = 4 * 1024 * 1024;
/** 화면이 펼칠 수 있는 최대 건수(헤드라인 셈도 같은 배열이라 같이 잘린다 — 넘을 일은 없지만 한도는 둔다). */
export const VERIFY_FEED_MAX_RECORDS = 2000;
export const VERIFY_FEED_LIMITS = { claim: 240, reason: 320, note: 200, coin: 24, author: 60, url: 300, job: 120, why: 160, pending: 50 } as const;
export const DEFAULT_VERIFY_FEED_DIR = (home: string): string => path.join(home, '.local', 'state', 'verify_feed');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: unknown, max: number): string => scrub(typeof v === 'string' ? v.split(/\s+/).join(' ').trim() : '', max);
const isoOrNull = (v: unknown): string | null => (typeof v === 'string' && v && Number.isFinite(Date.parse(v)) ? v.slice(0, 40) : null);
const httpUrl = (v: unknown): string | null => {
  if (typeof v !== 'string' || v.length > VERIFY_FEED_LIMITS.url) return null;
  try { const u = new URL(v); return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null; } catch { return null; }
};
const jobName = (v: unknown): string => one(typeof v === 'string' ? path.basename(v.replace(/\/+$/, '')) : '', VERIFY_FEED_LIMITS.job);

/** 한 줄의 JSON → 화면용 레코드, 또는 null(id 없음 · 판정 값 밖 · 날짜 꼴 아님). */
export function cleanRecord(r: unknown): VerifyRecord | null {
  if (!isObj(r) || typeof r.id !== 'string' || !r.id || !isVerdict(r.verdict)) return null;
  const date = typeof r.date === 'string' && DATE_RE.test(r.date) ? r.date : null;
  if (!date) return null;
  const src = isObj(r.source) ? r.source : typeof r.source === 'string' ? { url: r.source } : {};
  const note = one(r.action_note, VERIFY_FEED_LIMITS.note);
  return {
    id: one(r.id, 120), date, verified_at: isoOrNull(r.verified_at),
    source: { author: one(src.author, VERIFY_FEED_LIMITS.author) || null, url: httpUrl(src.url), posted_at: isoOrNull(src.posted_at) },
    coin: one(r.coin, VERIFY_FEED_LIMITS.coin).replace(/^\$/, '').toUpperCase(),
    claim: one(r.claim, VERIFY_FEED_LIMITS.claim),
    verdict: r.verdict,
    reason: one(r.reason, VERIFY_FEED_LIMITS.reason),
    action: r.action === true || !!note, action_note: note,
    job: jobName(r.job), added_at: isoOrNull(r.added_at),
  };
}

/**
 * verdicts.jsonl 글 → 최근 순 레코드. verify_feed.py load() 와 같다: 같은 id 는 마지막 줄, 빈 줄 · 깨진 줄은 건너뜀,
 * (date, verified_at, added_at) 내림차순(같으면 처음 나온 id 순서 유지 — 파이썬 sorted(reverse=True) 도 안정 정렬).
 * 판정 값 밖 · 날짜 꼴 아닌 줄은 add 가 애초에 안 쓰는 줄이라 셈에서도 뺀다(skipped 에 센다).
 */
export function parseVerdicts(text: string): { records: VerifyRecord[]; skipped: number } {
  // 먼저 날 JSON 으로 id 마다 마지막 줄(파이썬 load() 와 같은 단계), 그 다음에 화면용으로 고른다.
  // Map.set 은 이미 있는 키의 자리를 지킨다 — 파이썬 dict 덮어쓰기와 같은 순서.
  const by = new Map<string, unknown>();
  let skipped = 0;
  for (const raw of text.split('\n')) {
    const ln = raw.trim();
    if (!ln) continue;
    let j: unknown;
    try { j = JSON.parse(ln); } catch { skipped++; continue; }
    if (!isObj(j) || typeof j.id !== 'string' || !j.id) { skipped++; continue; }
    by.set(j.id, j);
  }
  const recs: VerifyRecord[] = [];
  for (const j of by.values()) { const r = cleanRecord(j); if (r) recs.push(r); else skipped++; }
  const key = (r: VerifyRecord): [string, string, string] => [r.date, r.verified_at ?? '', r.added_at ?? ''];
  const cmp = (a: VerifyRecord, b: VerifyRecord): number => {
    const ka = key(a), kb = key(b);
    for (let i = 0; i < 3; i++) if (ka[i] !== kb[i]) return ka[i]! < kb[i]! ? 1 : -1;
    return 0;
  };
  return { records: recs.sort(cmp).slice(0, VERIFY_FEED_MAX_RECORDS), skipped };
}

/** pending.json `{"jobs":[{job, why}]}` → 잡 이름 · 이유(경로 없음). 모양이 다르면 빈 목록. */
export function parsePending(raw: unknown): VerifyPending[] {
  const jobs = isObj(raw) && Array.isArray(raw.jobs) ? raw.jobs : [];
  return jobs.filter(isObj).map((j) => ({ job: jobName(j.job), why: one(j.why, VERIFY_FEED_LIMITS.why) })).filter((j) => j.job).slice(0, VERIFY_FEED_LIMITS.pending);
}

/** 화면 봉투 — 헤드라인 셈(stats · week)은 목록과 같은 records 에서. */
export function feedView(o: { records: VerifyRecord[]; skipped: number; pending: VerifyPending[]; now: number; file_mtime: string | null; ready: boolean; error: string | null }): VerifyFeedView {
  return {
    ready: o.ready, records: o.records, stats: verifyStats(o.records), week: verifyStats(recentDays(o.records, o.now)),
    pending: o.pending, file_mtime: o.file_mtime, skipped: o.skipped, error: o.error,
  };
}

export interface VerifyFeedService { get(): Promise<VerifyFeedView> }
export interface VerifyFeedDeps {
  dir: string;
  readFile?: (p: string) => Promise<string>;
  stat?: (p: string) => Promise<{ size: number; mtimeMs: number }>;
  now?: () => number;
}

const isMissing = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'ENOENT';

export function createVerifyFeedService(deps: VerifyFeedDeps): VerifyFeedService {
  const now = deps.now ?? Date.now;
  const readFile = deps.readFile ?? ((p: string) => fs.readFile(p, 'utf8'));
  const stat = deps.stat ?? (async (p: string) => { const s = await fs.stat(p); return { size: s.size, mtimeMs: s.mtimeMs }; });
  const verdictsFile = path.join(deps.dir, 'verdicts.jsonl'); // fixed at construction — nothing in a request can change which file is read
  const pendingFile = path.join(deps.dir, 'pending.json');
  // 같은 크기·수정 시각이면 지난번 해석을 그대로(파일 둘 다 작지만 홈은 15초마다 부른다).
  let seen: { sig: string; records: VerifyRecord[]; skipped: number } | null = null;
  let seenPending: { sig: string; v: VerifyPending[] } | null = null;
  const loadVerdicts = async (): Promise<{ records: VerifyRecord[]; skipped: number; mtime: string | null; ready: boolean }> => {
    let st: { size: number; mtimeMs: number };
    try { st = await stat(verdictsFile); } catch (err) { if (isMissing(err)) return { records: [], skipped: 0, mtime: null, ready: false }; throw err; }
    if (st.size > VERIFY_FEED_MAX_BYTES) throw new Error(`판정 파일이 너무 큼 (${st.size} B)`);
    const sig = `${st.size}:${st.mtimeMs}`;
    if (seen?.sig !== sig) seen = { sig, ...parseVerdicts(await readFile(verdictsFile)) };
    return { records: seen.records, skipped: seen.skipped, mtime: Number.isFinite(st.mtimeMs) ? new Date(st.mtimeMs).toISOString() : null, ready: true };
  };
  const loadPending = async (): Promise<VerifyPending[]> => {
    try {
      const st = await stat(pendingFile);
      if (st.size > VERIFY_FEED_MAX_BYTES) return [];
      const sig = `${st.size}:${st.mtimeMs}`;
      if (seenPending?.sig !== sig) { let j: unknown = null; try { j = JSON.parse(await readFile(pendingFile)); } catch { j = null; } seenPending = { sig, v: parsePending(j) }; }
      return seenPending.v;
    } catch { return []; }
  };
  return {
    async get() {
      const t = now();
      const pending = await loadPending();
      try {
        const v = await loadVerdicts();
        return feedView({ records: v.records, skipped: v.skipped, pending, now: t, file_mtime: v.mtime, ready: v.ready, error: null });
      } catch (err) {
        return feedView({ records: [], skipped: 0, pending, now: t, file_mtime: null, ready: false, error: verifyFeedErrorText(err) });
      }
    },
  };
}

/** 읽기 오류를 화면 말로 — 경로는 안 보인다. */
export function verifyFeedErrorText(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'EACCES' || code === 'EPERM') return '판정 파일 읽기 권한 없음';
  if (err instanceof Error && err.message.startsWith('판정 파일')) return err.message;
  return errorText(err);
}

/** GET only; the body is the view (secret-named fields stripped once more), cached by the browser 15 s. */
export async function serveVerifyFeed(service: VerifyFeedService, method: string | undefined, res: ServerResponse): Promise<void> {
  const send = (status: number, body: unknown, maxAge = 0) => {
    const text = JSON.stringify(stripSecrets(body));
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'cache-control': maxAge > 0 ? `private, max-age=${maxAge}` : 'no-store' });
    res.end(text);
  };
  if (method !== 'GET' && method !== 'HEAD') { res.setHeader('allow', 'GET'); send(405, { error: 'method not allowed' }); return; }
  try { send(200, await service.get(), 15); }
  catch (err) { send(503, { error: verifyFeedErrorText(err) }); }
}
