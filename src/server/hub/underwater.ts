/**
 * `GET /api/hub/underwater` — 손실 큰손 입금 감지기의 상태 파일을 NEXUS 「손실 큰손 입금」 화면에 붙이는 읽기 전용 어댑터.
 *
 * 하는 일: status.json(감지기가 통째로 다시 쓰는 한 장)을 읽어 모양 확인 · 길이 제한 · 홈 경로 가림 후 돌려준다.
 * 생산자는 별도 저장소의 감지기(바꾸지 않는다). 기본 경로 ~/.local/state/underwater_deposit/status.json, UW_STATUS_PATH 로 바꿈.
 * 하지 않는 일: 쓰기 · 주문 · 텔레그램. 경로는 생성 때 고정, 요청으로 바꿀 수 없다.
 * 파일이 없으면 ready=false, status=null — 지어내지 않는다. 크기·수정 시각이 그대로면 다시 읽지 않는다.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import {
  UW_STAGES, UW_TIERS, UW_VERDICTS,
  type UwBacktest, type UwCard, type UwChain, type UwEvent, type UwStage, type UwStatus, type UwThresholds, type UwTier, type UwTrade, type UwVenue, type UwVerdict, type UwView,
} from '../../shared/underwater';
import { errorText, isObj, scrub, stripSecrets } from './shared';

export const UNDERWATER_PREFIX = '/api/hub/underwater';
/** 이벤트 60건 + 카드 — 수백 KB 안. 넘으면 우리 파일이 아니다. */
export const UNDERWATER_MAX_BYTES = 4 * 1024 * 1024;
export const UNDERWATER_MAX_EVENTS = 60;
export const UNDERWATER_LIMITS = { id: 120, sym: 24, chain: 24, venue: 60, addr: 80, tx: 100, line: 400, alert: 900, list: 12, venues: 12, top: 30 } as const;
export const DEFAULT_UNDERWATER_FILE = (home: string): string => path.join(home, '.local', 'state', 'underwater_deposit', 'status.json');

const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const s = (v: unknown, max: number): string => scrub(typeof v === 'string' ? v.trim() : '', max);
const sOrNull = (v: unknown, max: number): string | null => s(v, max) || null;
const oneLine = (v: unknown, max: number): string => s(typeof v === 'string' ? v.split(/\s+/).join(' ') : '', max);
const lines = (v: unknown, max = UNDERWATER_LIMITS.line): string[] => (Array.isArray(v) ? v.map((x) => oneLine(x, max)).filter(Boolean).slice(0, UNDERWATER_LIMITS.list) : []);
const pick = <T extends string>(v: unknown, of: readonly T[]): T | null => (typeof v === 'string' && (of as readonly string[]).includes(v) ? (v as T) : null);
/** 0x 주소 · 거래 해시: hex 만, 아니면 빈 글자. */
const hex = (v: unknown, max: number): string => (typeof v === 'string' && /^0x[0-9a-fA-F]+$/.test(v.trim()) ? v.trim().slice(0, max) : '');

function cleanVenue(v: unknown): UwVenue | null {
  if (!isObj(v)) return null;
  const venue = oneLine(v.venue, UNDERWATER_LIMITS.venue);
  if (!venue) return null;
  return {
    venue, perp: sOrNull(v.perp, UNDERWATER_LIMITS.sym * 2), funding_rate: n(v.funding_rate), funding_interval_h: n(v.funding_interval_h),
    oi_usd: n(v.oi_usd), oi_change_6h: n(v.oi_change_6h), depth_bid_2pct_usd: n(v.depth_bid_2pct_usd),
  };
}

export function cleanCard(c: unknown): UwCard | undefined {
  if (!isObj(c)) return undefined;
  const verdict = pick<UwVerdict>(c.verdict, UW_VERDICTS);
  if (!verdict) return undefined;
  const lv = isObj(c.levels) ? c.levels : {};
  const ez = Array.isArray(c.entry_zone) && c.entry_zone.length === 2 && n(c.entry_zone[0]) !== null && n(c.entry_zone[1]) !== null ? [c.entry_zone[0] as number, c.entry_zone[1] as number] as [number, number] : null;
  const borrow: Record<string, boolean> = {};
  if (isObj(c.borrow)) for (const [k, b] of Object.entries(c.borrow).slice(0, UNDERWATER_LIMITS.venues)) if (typeof b === 'boolean') borrow[oneLine(k, UNDERWATER_LIMITS.venue)] = b;
  return {
    verdict, why: lines(c.why), hedge: lines(c.hedge),
    levels: { entry: n(lv.entry), target: n(lv.target), stop: n(lv.stop), target_pct: n(lv.target_pct), stop_pct: n(lv.stop_pct), rr: n(lv.rr) },
    entry_zone: ez, best_venue: sOrNull(oneLine(c.best_venue, UNDERWATER_LIMITS.venue), UNDERWATER_LIMITS.venue),
    funding_8h: n(c.funding_8h), funding_raw: n(c.funding_raw), funding_interval_h: n(c.funding_interval_h),
    slippage_pct: n(c.slippage_pct), size_usd: n(c.size_usd),
    venues: Array.isArray(c.venues) ? c.venues.map(cleanVenue).filter((x): x is UwVenue => !!x).slice(0, UNDERWATER_LIMITS.venues) : [],
    borrow, spot_depth_bid_2pct_usd: n(c.spot_depth_bid_2pct_usd),
  };
}

function cleanTrade(t: unknown): UwTrade | undefined {
  if (!isObj(t)) return undefined;
  const p: Record<string, number | null> = {};
  if (isObj(t.path)) for (const k of ['1h', '4h', '24h', '72h']) if (k in t.path) p[k] = n(t.path[k]);
  return { entry: n(t.entry), exit: n(t.exit), pnl_pct: n(t.pnl_pct), path: p, vetoed: t.vetoed === true };
}

/** 이벤트 하나 → 화면용, 또는 null(id · 감지 시각 · 단계 · 등급 중 하나라도 없음). */
export function cleanEvent(e: unknown): UwEvent | null {
  if (!isObj(e)) return null;
  const id = s(e.id, UNDERWATER_LIMITS.id);
  const detect = n(e.detect_ts);
  const stage = pick<UwStage>(e.stage, UW_STAGES);
  const tier = pick<UwTier>(e.tier, UW_TIERS);
  if (!id || detect === null || !stage || !tier) return null;
  const card = cleanCard(e.card);
  const trade = cleanTrade(e.trade);
  return {
    id, chain: oneLine(e.chain, UNDERWATER_LIMITS.chain), sym: oneLine(e.sym, UNDERWATER_LIMITS.sym).replace(/^\$/, '').toUpperCase(),
    perp: sOrNull(e.perp, UNDERWATER_LIMITS.sym * 2), sender: hex(e.sender, UNDERWATER_LIMITS.addr), deposit_addr: hex(e.deposit_addr, UNDERWATER_LIMITS.addr),
    venue: oneLine(e.venue, UNDERWATER_LIMITS.venue),
    amount: n(e.amount), px: n(e.px), usd: n(e.usd), supply_pct: n(e.supply_pct), circ_pct: n(e.circ_pct), vol_mult: n(e.vol_mult), daily_vol_usd: n(e.daily_vol_usd),
    deposit_ts: n(e.deposit_ts), detect_ts: detect, delay_s: n(e.delay_s), stage, tier, score: n(e.score),
    infra: sOrNull(oneLine(e.infra, UNDERWATER_LIMITS.line), UNDERWATER_LIMITS.line), avg_px: n(e.avg_px), loss_pct: n(e.loss_pct), hold_days: n(e.hold_days),
    basis_kind: sOrNull(e.basis_kind, 40), remaining: n(e.remaining), remaining_usd: n(e.remaining_usd),
    tx: hex(e.tx, UNDERWATER_LIMITS.tx), size_reasons: lines(e.size_reasons), alert_text: s(e.alert_text, UNDERWATER_LIMITS.alert),
    poison: Array.isArray(e.poison) ? lines(e.poison) : null,
    ...(card ? { card } : {}), ...(trade ? { trade } : {}),
  };
}

function cleanBacktest(b: unknown): UwBacktest | null {
  if (!isObj(b)) return null;
  const al = isObj(b.alarm) ? b.alarm : {};
  const d = isObj(b.delay_s) ? b.delay_s : {};
  const sy = isObj(b.syrup) ? b.syrup : null;
  return {
    days: n(b.days), n_events: n(b.n_events), alarms_per_day: n(b.alarms_per_day), watch_per_day: n(b.watch_per_day),
    false_positive_rate_infra: n(b.false_positive_rate_infra),
    alarm: { n_taken: n(al.n_taken), win_rate: n(al.win_rate), avg_pnl_pct: n(al.avg_pnl_pct), control_avg_pct: n(al.control_avg_pct), edge_vs_control_pct: n(al.edge_vs_control_pct) },
    delay_s: { median_detect: n(d.median_detect) },
    top: Array.isArray(b.top) ? b.top.map(cleanEvent).filter((x): x is UwEvent => !!x).slice(0, UNDERWATER_LIMITS.top) : [],
    syrup: sy ? { caught: sy.caught === true, stage: pick<UwStage>(sy.stage, UW_STAGES), delay_s: n(sy.delay_s), detect_ts: n(sy.detect_ts) } : null,
  };
}

/** status.json 의 JSON → 화면용 상태 + 버린 이벤트 수. ts 가 없으면 우리 파일이 아니다(null). */
export function parseStatus(raw: unknown): { status: UwStatus; skipped: number } | null {
  if (!isObj(raw) || n(raw.ts) === null) return null;
  const chains: Record<string, UwChain> = {};
  if (isObj(raw.chains)) for (const [k, c] of Object.entries(raw.chains).slice(0, 8)) if (isObj(c)) chains[oneLine(k, UNDERWATER_LIMITS.chain)] = { head: n(c.head), cursor: n(c.cursor), lag_s: n(c.lag_s) };
  const cc = isObj(raw.counts_24h) ? raw.counts_24h : {};
  const th = isObj(raw.thresholds) ? raw.thresholds : {};
  const rawEvents = Array.isArray(raw.events) ? raw.events : [];
  const events = rawEvents.map(cleanEvent).filter((x): x is UwEvent => !!x);
  // 같은 id 가 두 번 오면 앞(최신)만 — 한 화면에 같은 이벤트 두 번 없게.
  const seen = new Set<string>();
  const uniq = events.filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)));
  const thresholds: UwThresholds = { usd_min: n(th.usd_min), circ_pct_min: n(th.circ_pct_min), vol_mult_min: n(th.vol_mult_min), loss_min: n(th.loss_min), hold_days_min: n(th.hold_days_min) };
  return {
    status: {
      ts: raw.ts as number, chains,
      counts_24h: { alarm: n(cc.alarm) ?? 0, watch: n(cc.watch) ?? 0, infra: n(cc.infra) ?? 0 },
      events: uniq.slice(0, UNDERWATER_MAX_EVENTS), backtest: cleanBacktest(raw.backtest), thresholds,
      rule: typeof raw.rule === 'string' && raw.rule.trim() ? raw.rule.trim().slice(0, 400) : null,
    },
    skipped: rawEvents.length - uniq.length,
  };
}

export interface UnderwaterService { get(): Promise<UwView> }
export interface UnderwaterDeps {
  file: string;
  readFile?: (p: string) => Promise<string>;
  stat?: (p: string) => Promise<{ size: number; mtimeMs: number }>;
}

const isMissing = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'ENOENT';

export function createUnderwaterService(deps: UnderwaterDeps): UnderwaterService {
  const readFile = deps.readFile ?? ((p: string) => fs.readFile(p, 'utf8'));
  const stat = deps.stat ?? (async (p: string) => { const st = await fs.stat(p); return { size: st.size, mtimeMs: st.mtimeMs }; });
  const file = deps.file; // fixed at construction — nothing in a request can change which file is read
  let seen: { sig: string; view: UwView } | null = null;
  return {
    async get() {
      let st: { size: number; mtimeMs: number };
      try { st = await stat(file); } catch (err) {
        if (isMissing(err)) return { ready: false, status: null, file_mtime: null, skipped: 0, error: null };
        return { ready: false, status: null, file_mtime: null, skipped: 0, error: underwaterErrorText(err) };
      }
      if (st.size > UNDERWATER_MAX_BYTES) return { ready: false, status: null, file_mtime: null, skipped: 0, error: `상태 파일이 너무 큼 (${st.size} B)` };
      const sig = `${st.size}:${st.mtimeMs}`;
      if (seen?.sig === sig) return seen.view;
      const mtime = Number.isFinite(st.mtimeMs) ? new Date(st.mtimeMs).toISOString() : null;
      let view: UwView;
      try {
        const parsed = parseStatus(JSON.parse(await readFile(file)));
        view = parsed
          ? { ready: true, status: parsed.status, file_mtime: mtime, skipped: parsed.skipped, error: null }
          : { ready: false, status: null, file_mtime: mtime, skipped: 0, error: '상태 파일 모양이 다름' };
      } catch (err) {
        // 감지기가 쓰는 도중에 읽으면 반쪽 JSON — 다음 요청에 다시 읽도록 기억하지 않는다.
        return { ready: false, status: null, file_mtime: mtime, skipped: 0, error: underwaterErrorText(err) };
      }
      seen = { sig, view };
      return view;
    },
  };
}

/** 읽기 오류를 화면 말로 — 경로는 안 보인다. */
export function underwaterErrorText(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'EACCES' || code === 'EPERM') return '상태 파일 읽기 권한 없음';
  if (err instanceof SyntaxError) return '상태 파일을 읽는 중(쓰는 도중일 수 있음)';
  return errorText(err);
}

/** GET only; the body is the view (secret-named fields stripped once more), cached by the browser 15 s. */
export async function serveUnderwater(service: UnderwaterService, method: string | undefined, res: ServerResponse): Promise<void> {
  const send = (status: number, body: unknown, maxAge = 0) => {
    const text = JSON.stringify(stripSecrets(body));
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'cache-control': maxAge > 0 ? `private, max-age=${maxAge}` : 'no-store' });
    res.end(text);
  };
  if (method !== 'GET' && method !== 'HEAD') { res.setHeader('allow', 'GET'); send(405, { error: 'method not allowed' }); return; }
  try { send(200, await service.get(), 15); }
  catch (err) { send(503, { error: underwaterErrorText(err) }); }
}
