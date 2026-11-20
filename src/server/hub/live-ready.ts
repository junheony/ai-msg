/**
 * `GET /api/hub/live-ready` — 실거래 준비 점검표 · 거래소 입출금 상태 · 모의 손실 재실행 요약을 NEXUS 「실거래 준비」 화면에 붙이는 읽기 전용 어댑터.
 *
 * 하는 일: arbitrage-nexus 가 통째로 다시 쓰는 상태 파일 세 장을 읽어 모양 확인 · 길이 제한 · 홈 경로 가림 후 돌려준다.
 * 기본 경로 ~/.local/state/{live_prep_checklist,wallet_status_summary,paper_rootcause_summary}.json,
 * LIVE_READY_CHECKLIST / LIVE_READY_VENUES / LIVE_READY_PAPER 로 바꿈.
 * 하지 않는 일: 쓰기 · 주문 · 거래소 호출 · 텔레그램. 경로는 생성 때 고정, 요청으로 바꿀 수 없다.
 * 파일이 없으면 그 칸만 data=null — 지어내지 않는다. 크기·수정 시각이 그대로면 다시 읽지 않는다.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import {
  LR_RECON_STATUSES, LR_STATUSES, LR_VENUE_ORDER,
  type LrCause, type LrLatency, type LrLatencyRow, type LrRecon, type LrReconRow, type LrReconStatus, type LrRouteSide, type LrChange, type LrChecklist, type LrItem, type LrPaper, type LrPaperSide, type LrPart, type LrStatus, type LrVenue, type LrVenues, type LrView,
} from '../../shared/live-ready';
import { errorText, isObj, scrub, stripSecrets } from './shared';

export const LIVE_READY_PREFIX = '/api/hub/live-ready';
export const LIVE_READY_MAX_BYTES = 2 * 1024 * 1024;
export const LIVE_READY_LIMITS = { id: 80, group: 30, title: 160, evidence: 600, action: 400, items: 120, sym: 24, net: 40, venue: 24, err: 200, recent: 8, causes: 8 } as const;
const STATE = (home: string, f: string): string => path.join(home, '.local', 'state', f);
export const DEFAULT_LIVE_READY_FILES = (home: string) => ({
  checklist: STATE(home, 'live_prep_checklist.json'),
  venues: STATE(home, 'wallet_status_summary.json'),
  paper: STATE(home, 'paper_rootcause_summary.json'),
  recon: STATE(home, 'ledger_recon.json'),
  latency: STATE(home, 'transfer_latency_measured.json'),
});

const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const int = (v: unknown): number => Math.max(0, Math.round(n(v) ?? 0));
const oneLine = (v: unknown, max: number): string => scrub(typeof v === 'string' ? v.split(/\s+/).join(' ').trim() : '', max);
const orNull = (v: unknown, max: number): string | null => oneLine(v, max) || null;
const pick = <T extends string>(v: unknown, of: readonly T[]): T | null => (typeof v === 'string' && (of as readonly string[]).includes(v) ? (v as T) : null);

/** 점검표 JSON → 화면용. items 가 배열이 아니면 우리 파일이 아니다(null). 같은 id 두 번은 앞만. */
export function parseChecklist(raw: unknown): LrChecklist | null {
  if (!isObj(raw) || !Array.isArray(raw.items)) return null;
  const seen = new Set<string>();
  const items: LrItem[] = [];
  for (const r of raw.items) {
    if (!isObj(r)) continue;
    const id = oneLine(r.id, LIVE_READY_LIMITS.id);
    const status = pick<LrStatus>(r.status, LR_STATUSES);
    const title = oneLine(r.title_ko, LIVE_READY_LIMITS.title);
    if (!id || !status || !title || seen.has(id)) continue;
    seen.add(id);
    items.push({
      id, status, title, group: oneLine(r.group, LIVE_READY_LIMITS.group) || '기타',
      evidence: oneLine(r.evidence, LIVE_READY_LIMITS.evidence), action: orNull(r.owner_action_ko, LIVE_READY_LIMITS.action),
    });
    if (items.length >= LIVE_READY_LIMITS.items) break;
  }
  return { ts: orNull(raw.ts, 40), commit: orNull(raw.commit, 40), scenario: orNull(raw.scenario, LIVE_READY_LIMITS.title), items };
}

function cleanChange(r: unknown): LrChange | null {
  if (!isObj(r)) return null;
  const ts = n(r.ts);
  const field = r.field === 'dep' || r.field === 'wd' ? r.field : null;
  const coin = oneLine(r.coin, LIVE_READY_LIMITS.sym);
  if (ts === null || !field || !coin) return null;
  const v = (x: unknown) => (x === '0' || x === '1' ? x : null);
  return { ts, coin, net: oneLine(r.net, LIVE_READY_LIMITS.net), field, old: v(r.old), new: v(r.new) };
}

/** 입출금 상태 요약 JSON → 화면용. ex 가 객체가 아니면 null. 알려진 거래소 순서로. */
export function parseVenues(raw: unknown): LrVenues | null {
  if (!isObj(raw) || !isObj(raw.ex) || n(raw.ts) === null) return null;
  const ex = raw.ex;
  const keys = [...LR_VENUE_ORDER.filter((k) => k in ex), ...Object.keys(ex).filter((k) => !(LR_VENUE_ORDER as readonly string[]).includes(k))].slice(0, 12);
  const venues: LrVenue[] = [];
  for (const k of keys) {
    const r = ex[k];
    if (!isObj(r)) continue;
    venues.push({
      ex: oneLine(k, LIVE_READY_LIMITS.venue), name: oneLine(r.ko, LIVE_READY_LIMITS.venue) || oneLine(k, LIVE_READY_LIMITS.venue),
      ok: r.ok === true, age_s: n(r.age_s), first_ok_ts: n(r.first_ok_ts),
      n: int(r.n), dep: int(r.dep), wd: int(r.wd), src: orNull(r.src, 30), err: orNull(r.err, LIVE_READY_LIMITS.err),
      xcheck_n: n(r.xcheck_n), xcheck_dis: n(r.xcheck_dis),
      polls_24h: int(r.polls_24h), ok_24h: int(r.ok_24h), changes_24h: int(r.changes_24h),
      recent: Array.isArray(r.recent) ? r.recent.map(cleanChange).filter((x): x is LrChange => !!x).slice(0, LIVE_READY_LIMITS.recent) : [],
    });
  }
  const bf = isObj(raw.backfill) ? { rows: int(raw.backfill.rows), from: n(raw.backfill.from), to: n(raw.backfill.to) } : null;
  return { ts: raw.ts as number, venues, backfill: bf };
}

function cleanSide(v: unknown): LrPaperSide | null {
  if (!isObj(v) || n(v.n) === null || n(v.pnl_usd) === null) return null;
  return { n: int(v.n), hits: int(v.hits), pnl_usd: v.pnl_usd as number, pct: n(v.pct) };
}

/** 모의 재실행 summary.json → headline 만. headline 이 없으면 null. */
export function parsePaper(raw: unknown): LrPaper | null {
  const h = isObj(raw) && isObj(raw.headline) ? raw.headline : null;
  if (!h) return null;
  const causes: LrCause[] = Array.isArray(h.causes)
    ? h.causes.filter(isObj).map((c) => ({ title: oneLine(c.title_ko, LIVE_READY_LIMITS.title), usd: n(c.usd), fixed: c.fixed === true })).filter((c) => c.title).slice(0, LIVE_READY_LIMITS.causes)
    : [];
  return { window: orNull(h.window, 60), before: cleanSide(h.before), after: cleanSide(h.after), live_like: cleanSide(h.live_like), causes };
}

/** 장부 대조 JSON → 화면용. rows 가 배열이 아니면 null. 거래소·자산 이름은 짧게, 상태는 셋 중 하나만. */
export function parseRecon(raw: unknown): LrRecon | null {
  if (!isObj(raw) || !Array.isArray(raw.rows) || n(raw.ts) === null) return null;
  const rows: LrReconRow[] = [];
  for (const r of raw.rows) {
    if (!isObj(r)) continue;
    const status = pick<LrReconStatus>(r.status, LR_RECON_STATUSES);
    const venue = oneLine(r.venue, LIVE_READY_LIMITS.venue);
    const coin = oneLine(r.coin, LIVE_READY_LIMITS.sym);
    const expected = n(r.expected);
    if (!status || !venue || !coin || expected === null) continue;
    rows.push({ venue, coin, expected, exchange: n(r.exchange), status });
    if (rows.length >= LIVE_READY_LIMITS.items) break;
  }
  return { ts: raw.ts as number, source: oneLine(raw.exchange_source, 12) || 'sim', mode: orNull(raw.mode, 12), rows };
}

const side = (v: unknown): LrRouteSide => (isObj(v) ? { seen: v.seen === true, dep: n(v.dep), wd: n(v.wd) } : { seen: false, dep: null, wd: null });

/** 도착 지연 실측 JSON → 화면용. 원본의 지갑 이력 칸 이름(wallet_*)은 응답에 싣지 않는다(from·to 로). */
export function parseLatency(raw: unknown): LrLatency | null {
  if (!isObj(raw) || !Array.isArray(raw.rows) || n(raw.ts) === null) return null;
  const rows: LrLatencyRow[] = [];
  for (const r of raw.rows) {
    if (!isObj(r)) continue;
    const route = oneLine(r.route, 30);
    const net = oneLine(r.net, LIVE_READY_LIMITS.net);
    if (!route || !net) continue;
    rows.push({
      route, net, coin: oneLine(r.coin, LIVE_READY_LIMITS.sym) || 'USDT',
      p50: n(r.chain_p50_sec), p90: n(r.chain_p90_sec), block_s: n(r.block_avg_sec), chain_ok: r.chain_ok === true,
      from: side(r.wallet_from), to: side(r.wallet_to), observed_30d: n(r.observed_okx_to_bithumb_30d),
      safe_p50: n(r.safe_p50_sec), confirms: n(r.dest_confirms), expected_s: n(r.expected_chain_sec),
      expected_state: oneLine(r.expected_state, 20) || 'no_notice',
    });
    if (rows.length >= 24) break;
  }
  return { ts: raw.ts as number, own_arrived: int(raw.own_transfers_arrived), rows };
}

export interface LiveReadyService { get(): Promise<LrView> }
export interface LiveReadyDeps {
  files: { checklist: string; venues: string; paper: string; recon?: string; latency?: string };
  readFile?: (p: string) => Promise<string>;
  stat?: (p: string) => Promise<{ size: number; mtimeMs: number }>;
}

const isMissing = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'ENOENT';

function reader<T>(file: string, parse: (raw: unknown) => T | null, readFile: (p: string) => Promise<string>, stat: (p: string) => Promise<{ size: number; mtimeMs: number }>): () => Promise<LrPart<T>> {
  let seen: { sig: string; part: LrPart<T> } | null = null;
  return async () => {
    let st: { size: number; mtimeMs: number };
    try { st = await stat(file); } catch (err) {
      return { data: null, file_mtime: null, error: isMissing(err) ? null : liveReadyErrorText(err) };
    }
    if (st.size > LIVE_READY_MAX_BYTES) return { data: null, file_mtime: null, error: `상태 파일이 너무 큼 (${st.size} B)` };
    const sig = `${st.size}:${st.mtimeMs}`;
    if (seen?.sig === sig) return seen.part;
    const mtime = Number.isFinite(st.mtimeMs) ? new Date(st.mtimeMs).toISOString() : null;
    let part: LrPart<T>;
    try {
      const data = parse(JSON.parse(await readFile(file)));
      part = data ? { data, file_mtime: mtime, error: null } : { data: null, file_mtime: mtime, error: '상태 파일 모양이 다름' };
    } catch (err) {
      // 쓰는 도중의 반쪽 JSON — 기억하지 않고 다음 요청에 다시 읽는다.
      return { data: null, file_mtime: mtime, error: liveReadyErrorText(err) };
    }
    seen = { sig, part };
    return part;
  };
}

export function createLiveReadyService(deps: LiveReadyDeps): LiveReadyService {
  const readFile = deps.readFile ?? ((p: string) => fs.readFile(p, 'utf8'));
  const stat = deps.stat ?? (async (p: string) => { const st = await fs.stat(p); return { size: st.size, mtimeMs: st.mtimeMs }; });
  const { checklist, venues, paper } = deps.files; // fixed at construction
  const rc = reader(checklist, parseChecklist, readFile, stat);
  const rv = reader(venues, parseVenues, readFile, stat);
  const rp = reader(paper, parsePaper, readFile, stat);
  const none = async () => ({ data: null, file_mtime: null, error: null });
  const rr = deps.files.recon ? reader(deps.files.recon, parseRecon, readFile, stat) : none;
  const rl = deps.files.latency ? reader(deps.files.latency, parseLatency, readFile, stat) : none;
  return {
    async get() {
      const [c, v, p, r, l] = await Promise.all([rc(), rv(), rp(), rr(), rl()]);
      return { checklist: c, venues: v, paper: p, recon: r as LrPart<LrRecon>, latency: l as LrPart<LrLatency> };
    },
  };
}

/** 읽기 오류를 화면 말로 — 경로는 안 보인다. */
export function liveReadyErrorText(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'EACCES' || code === 'EPERM') return '상태 파일 읽기 권한 없음';
  if (err instanceof SyntaxError) return '상태 파일을 읽는 중(쓰는 도중일 수 있음)';
  return errorText(err);
}

/** GET only; the body is the view (secret-named fields stripped once more), cached by the browser 15 s. */
export async function serveLiveReady(service: LiveReadyService, method: string | undefined, res: ServerResponse): Promise<void> {
  const send = (status: number, body: unknown, maxAge = 0) => {
    const text = JSON.stringify(stripSecrets(body));
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'cache-control': maxAge > 0 ? `private, max-age=${maxAge}` : 'no-store' });
    res.end(text);
  };
  if (method !== 'GET' && method !== 'HEAD') { res.setHeader('allow', 'GET'); send(405, { error: 'method not allowed' }); return; }
  try { send(200, await service.get(), 15); }
  catch (err) { send(503, { error: liveReadyErrorText(err) }); }
}
