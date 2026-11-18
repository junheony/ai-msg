/**
 * `GET /api/hub/bithumb-prepump` — 빗썸 펌핑 전조 워처의 feed.json 을 NEXUS 홈 「빗썸 펌핑 전조」 카드에 붙이는 읽기 전용 어댑터.
 *
 * 하는 일: ~/.local/state/bithumb_prepump/feed.json(워처가 60초마다 원자적으로 덮어씀, FEED_SPEC v1)을 읽어
 * 숫자는 유한수만, 글은 길이 제한 · 홈 경로 가림 후, 비밀 이름 필드는 한 번 더 걷어 돌려준다. `top` 은 점수 내림차순 최대 20개.
 * 하지 않는 일: 쓰기 · 텔레그램 · 주문. 디렉터리는 생성 때 고정, 요청으로 바꿀 수 없다.
 * 파일이 없으면 {ready:false, feed:null} — 지어내지 않는다. 파일 크기·수정 시각이 그대로면 다시 읽지 않는다.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { emptyPrepumpView, isPrepumpState, stateOf, type PrepumpClosed, type PrepumpFeed, type PrepumpOpen, type PrepumpRow, type PrepumpView } from '../../shared/bithumb-prepump';
import { errorText, isObj, num, objs, scrub, stripSecrets } from './shared';

export const BITHUMB_PREPUMP_PREFIX = '/api/hub/bithumb-prepump';
/** 20행 + 원장 수백 건이면 수십 KB — 넘으면 우리 파일이 아니다. */
export const PREPUMP_MAX_BYTES = 1024 * 1024;
export const PREPUMP_LIMITS = { top: 20, reasons: 5, reason: 100, name: 40, sym: 16, open: 50, closed: 200, why: 40, label: 60, note: 200 } as const;
export const DEFAULT_PREPUMP_DIR = (home: string): string => path.join(home, '.local', 'state', 'bithumb_prepump');

const one = (v: unknown, max: number): string => scrub(typeof v === 'string' ? v.split(/\s+/).join(' ').trim() : '', max);
const sym = (v: unknown): string => (typeof v === 'string' ? v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, PREPUMP_LIMITS.sym) : '');
const iso = (v: unknown): string | null => (typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v)) ? v : null);
const int = (v: unknown): number | null => { const n = num(v); return n === null ? null : Math.round(n); };

export function cleanRow(r: unknown, signalAt: number | null, watchAt: number | null): PrepumpRow | null {
  if (!isObj(r)) return null;
  const s = sym(r.sym), score = num(r.score);
  if (!s || score === null) return null;
  return {
    sym: s, name: one(r.name, PREPUMP_LIMITS.name), score: Math.round(score * 10) / 10,
    state: isPrepumpState(r.state) ? r.state : stateOf(score, signalAt, watchAt),
    price: num(r.price), ret15_pct: num(r.ret15_pct), ret60_pct: num(r.ret60_pct),
    bid_krw: int(r.bid_krw), bid_x: num(r.bid_x), ask_krw: int(r.ask_krw), imb: num(r.imb),
    krw60: int(r.krw60), vr60: num(r.vr60), buy15_pct: num(r.buy15_pct),
    reasons: (Array.isArray(r.reasons) ? r.reasons : []).map((x) => one(x, PREPUMP_LIMITS.reason)).filter(Boolean).slice(0, PREPUMP_LIMITS.reasons),
  };
}

const cleanOpen = (o: Record<string, unknown>): PrepumpOpen | null => {
  const s = sym(o.sym);
  return s ? { sym: s, entry_at: iso(o.entry_at), entry_px: num(o.entry_px), size_krw: int(o.size_krw), tp_px: num(o.tp_px), sl_px: num(o.sl_px), last_px: num(o.last_px), upnl_pct: num(o.upnl_pct), wall_ref_krw: int(o.wall_ref_krw) } : null;
};
const cleanClosed = (o: Record<string, unknown>): PrepumpClosed | null => {
  const s = sym(o.sym);
  return s ? { sym: s, entry_at: iso(o.entry_at), exit_at: iso(o.exit_at), entry_px: num(o.entry_px), exit_px: num(o.exit_px), size_krw: int(o.size_krw), pnl_krw: int(o.pnl_krw), pnl_pct: num(o.pnl_pct), why: one(o.why, PREPUMP_LIMITS.why) } : null;
};
const notNull = <T>(x: T | null): x is T => x !== null;

/** feed.json 의 JSON → 화면용 피드. 모양이 아니면(객체 아님 · version 없음) null. */
export function parseFeed(raw: unknown): PrepumpFeed | null {
  if (!isObj(raw) || num(raw.version) === null) return null;
  const rule = isObj(raw.rule) ? raw.rule : {};
  const signalAt = num(rule.signal_at), watchAt = num(rule.watch_at);
  const scan = isObj(raw.scan) ? raw.scan : {};
  // 점수 내림차순(같으면 원래 순서) — 헤드라인이 top[0] 이라 순서가 곧 뜻이다. 같은 종목은 첫 줄만.
  const seen = new Set<string>();
  const top = objs(raw.top).map((r) => cleanRow(r, signalAt, watchAt)).filter(notNull)
    .filter((r) => (seen.has(r.sym) ? false : (seen.add(r.sym), true)))
    .sort((a, b) => b.score - a.score).slice(0, PREPUMP_LIMITS.top);
  const p = isObj(raw.paper) ? raw.paper : null;
  const st = p && isObj(p.stats) ? p.stats : {};
  const bt = isObj(raw.backtest) ? raw.backtest : null;
  const tg = raw.telegram;
  return {
    version: num(raw.version)!,
    generated_at: iso(raw.generated_at),
    scan: { symbols: int(scan.symbols), with_book: int(scan.with_book), took_s: num(scan.took_s), data_lag_s: num(scan.data_lag_s) },
    rule: { name: one(rule.name, PREPUMP_LIMITS.label), signal_at: signalAt, watch_at: watchAt, trained: one(rule.trained, PREPUMP_LIMITS.label), holdout: one(rule.holdout, PREPUMP_LIMITS.label) },
    top,
    paper: p ? {
      lane: one(p.lane, PREPUMP_LIMITS.label),
      open: objs(p.open).map(cleanOpen).filter(notNull).slice(0, PREPUMP_LIMITS.open),
      // 원장은 오래된 것 → 최근 순으로 쌓인다고 보고 최근 것만 남긴다.
      closed: objs(p.closed).map(cleanClosed).filter(notNull).slice(-PREPUMP_LIMITS.closed),
      stats: { since: one(st.since, 20) || null, trades: int(st.trades), wins: int(st.wins), pnl_krw: int(st.pnl_krw), open: int(st.open) },
    } : null,
    backtest: bt ? { period: one(bt.period, PREPUMP_LIMITS.label), trades: int(bt.trades), win_rate_pct: num(bt.win_rate_pct), pnl_krw: int(bt.pnl_krw), avg_pct: num(bt.avg_pct), fp_per_day: num(bt.fp_per_day), note: one(bt.note, PREPUMP_LIMITS.note) } : null,
    alerts_expected_per_day: num(raw.alerts_expected_per_day),
    telegram: tg === 'on' || tg === 'off' ? tg : null,
  };
}

export interface PrepumpService { get(): Promise<PrepumpView> }
export interface PrepumpDeps {
  dir: string;
  readFile?: (p: string) => Promise<string>;
  stat?: (p: string) => Promise<{ size: number; mtimeMs: number }>;
}

const isMissing = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'ENOENT';

export function createPrepumpService(deps: PrepumpDeps): PrepumpService {
  const readFile = deps.readFile ?? ((p: string) => fs.readFile(p, 'utf8'));
  const stat = deps.stat ?? (async (p: string) => { const s = await fs.stat(p); return { size: s.size, mtimeMs: s.mtimeMs }; });
  const file = path.join(deps.dir, 'feed.json'); // fixed at construction — nothing in a request can change which file is read
  // 같은 크기·수정 시각이면 지난번 해석을 그대로(워처는 60초마다, 홈은 더 자주 부른다).
  let seen: { sig: string; view: PrepumpView } | null = null;
  return {
    async get() {
      let st: { size: number; mtimeMs: number };
      try { st = await stat(file); } catch (err) { seen = null; return isMissing(err) ? emptyPrepumpView() : emptyPrepumpView(prepumpErrorText(err)); }
      if (st.size > PREPUMP_MAX_BYTES) return emptyPrepumpView(`피드 파일이 너무 큼 (${st.size} B)`);
      const sig = `${st.size}:${st.mtimeMs}`;
      if (seen?.sig === sig) return seen.view;
      let view: PrepumpView;
      try {
        const text = await readFile(file);
        let j: unknown;
        try { j = JSON.parse(text); } catch { j = null; }
        const feed = parseFeed(j);
        view = feed
          ? { ready: true, feed, file_mtime: Number.isFinite(st.mtimeMs) ? new Date(st.mtimeMs).toISOString() : null, error: null }
          : emptyPrepumpView('피드 형식이 아님');
      } catch (err) {
        return emptyPrepumpView(isMissing(err) ? null : prepumpErrorText(err));
      }
      seen = { sig, view };
      return view;
    },
  };
}

/** 읽기 오류를 화면 말로 — 경로는 안 보인다. */
export function prepumpErrorText(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'EACCES' || code === 'EPERM') return '피드 파일 읽기 권한 없음';
  return errorText(err);
}

/** GET only; the body is the view (secret-named fields stripped once more), cached by the browser 15 s. */
export async function serveBithumbPrepump(service: PrepumpService, method: string | undefined, res: ServerResponse): Promise<void> {
  const send = (status: number, body: unknown, maxAge = 0) => {
    const text = JSON.stringify(stripSecrets(body));
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'cache-control': maxAge > 0 ? `private, max-age=${maxAge}` : 'no-store' });
    res.end(text);
  };
  if (method !== 'GET' && method !== 'HEAD') { res.setHeader('allow', 'GET'); send(405, { error: 'method not allowed' }); return; }
  try { send(200, await service.get(), 15); }
  catch (err) { send(503, { error: prepumpErrorText(err) }); }
}
