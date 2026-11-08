/**
 * `GET /api/hub/binance/coach` — 내 바이낸스 · 포지션 코칭: one descriptive card per open futures position.
 *
 * Positions come from the account service's OWN cached view (binanceAccount.ts) — no second signed call, no new key use.
 * FDV / mcap come from coinMeta.ts (public CoinGecko, allowlisted ids, batched, cached), levels from coachLevels.ts
 * (public closed 4h candles, 5-minute cache) and the 트레이딩룸 SR snapshot MSG already reads (hub/sr.ts). The response
 * math is shared/binance-coach-math.ts. Built at most once a minute, one build in flight.
 *
 * The route sits under /api/ like every hub answer, so the login cookie is required (http.ts checks it before dispatch);
 * GET only; `stripSecrets` on the way out. Nothing here can act on the account.
 */
import type { ServerResponse } from 'node:http';
import { COACH_DISCLAIMER, type BinanceCoachView, type CoachPosition } from '../../shared/binance-coach-types';
import { buildResponse, sharePct } from '../../shared/binance-coach-math';
import { grossPositionNotionalUsdt, positionNotionalUsdt } from '../../shared/binance-notional';
import type { BinanceAccountView, BinancePosition } from '../../shared/binance-types';
import type { SrSnapshot } from '../../shared/sr-types';
import type { BinanceAccountService } from './binanceAccount';
import { loadLevels, type CandleSource, type SrInput } from './coachLevels';
import type { CoinMetaService } from './coinMeta';
import { errorText, stripSecrets } from './shared';
import type { SrService } from './sr';

export const BINANCE_COACH_PREFIX = '/api/hub/binance/coach';
export const COACH_CACHE_MS = 60_000;
/** Cards are built for at most this many positions a round (the riskiest first — the account view is sorted that way). */
export const COACH_POSITIONS_MAX = 12;

export interface BinanceCoachService { get(): Promise<BinanceCoachView> }

export interface BinanceCoachDeps {
  account: BinanceAccountService;
  coins: CoinMetaService;
  candles: CandleSource;
  /** The 트레이딩룸 SR snapshot; absent or failing → no zones (never an error). */
  sr?: SrService | null;
  now?: () => number;
  /** Synthetic data (tests / previews): the card labels everything 예시. */
  example?: boolean;
}

async function srFor(sr: SrService | null | undefined): Promise<SrSnapshot | null> {
  if (!sr) return null;
  try { return await sr.get(null); } catch { return null; }
}

/** The equity the sizing assumption may use, with its basis / the reason it may not. */
export interface CoachEquity { usdt: number | null; basis: string | null; reason: string | null }
export const EQUITY_BASIS_KO = '선물 증거금 잔고 (지갑 + 미실현, USDT)';

/**
 * Real usable equity from the account view, or the reason there is none: the figure must be the account's own reported
 * `totalMarginBalance` (never derived, never a default), from a non-stale read.
 */
export function equityOf(acct: Pick<BinanceAccountView, 'data' | 'stale'>): CoachEquity {
  const mb = acct.data?.futures?.marginBalance ?? null;
  if (!acct.data) return { usdt: null, basis: null, reason: '계정 정보 없음 · 사이징 생략' };
  if (mb === null || !Number.isFinite(mb)) return { usdt: null, basis: null, reason: '계정 화면이 선물 증거금 잔고를 보고하지 않음 · 사이징 생략' };
  if (mb <= 0) return { usdt: null, basis: null, reason: '선물 증거금 잔고 0 이하 · 사이징 생략' };
  if (acct.stale) return { usdt: null, basis: null, reason: '계정 정보가 오래된 라운드 값 · 현재 자산을 모르므로 사이징 생략' };
  return { usdt: mb, basis: EQUITY_BASIS_KO, reason: null };
}

/** One position → one card. Pure apart from the inputs handed in. */
export function buildCard(p: BinancePosition, gross: number | null, equity: CoachEquity, fdv: CoachPosition['fdv'], levels: CoachPosition['levels']): CoachPosition {
  const notionalUsdt = positionNotionalUsdt(p);
  const far = (p.side === 'long' ? levels.resistances : levels.supports).slice(1);
  const response = buildResponse({
    side: p.side, entry: p.entry, mark: p.mark, qty: p.qty, liq: p.liq, atr: levels.atr,
    support: levels.support, resistance: levels.resistance, farLevels: far, trend: levels.trend,
    notionalUsdt, equityUsdt: equity.usdt, equityBasis: equity.basis, equityReason: equity.reason,
  });
  if (levels.status !== 'ok' && levels.reason) response.warnings.unshift(`${levels.candlesStale ? '캔들 오래됨' : '추세·지지·저항 없음'} · ${levels.reason}`);
  if (levels.srStale && levels.srReference.length) response.warnings.push(`트레이딩룸 SR 스냅샷은 ${levels.srSnapshotAt ? levels.srSnapshotAt.slice(0, 10) : '날짜 없음'} 기준 ${levels.srReference.length}개 구간 · 24시간 넘게 지나 참고만, 무효화·목표·사이징 계산에서 제외`);
  if (fdv.multiplier !== 1) response.warnings.push(`${fdv.multiplier.toLocaleString('en-US')}배 묶음 계약 · 계정의 가격은 ${fdv.base} ${fdv.multiplier.toLocaleString('en-US')}개 기준, FDV·시총은 코인 1개 기준 출처값`);
  return {
    symbol: p.symbol, side: p.side, qty: p.qty, entry: p.entry, mark: p.mark, fdv,
    size: { notionalUsdt, sharePct: sharePct(notionalUsdt, gross), leverage: p.leverage, liq: p.liq, liqDistPct: p.liqDistPct },
    levels, response,
  };
}

export function createBinanceCoach(deps: BinanceCoachDeps): BinanceCoachService {
  const now = deps.now ?? (() => Date.now());
  let last: { at: number; accountAt: string | null; view: BinanceCoachView } | null = null;
  let inflight: Promise<BinanceCoachView> | null = null;

  async function build(): Promise<BinanceCoachView> {
    const acct = await deps.account.get();
    const t = now();
    const data = acct.data;
    const positions = (data?.positions ?? []).slice(0, COACH_POSITIONS_MAX);
    const gross = data ? grossPositionNotionalUsdt(data.positions).total : null;
    const equity = equityOf(acct);
    const [fdvs, sr] = await Promise.all([deps.coins.get(positions.map((p) => ({ symbol: p.symbol, mark: p.mark }))), srFor(deps.sr)]);
    const cards = await Promise.all(positions.map(async (p) => {
      const zones = sr ? sr.ranges.filter((r) => r.symbol === p.symbol) : [];
      const srIn: SrInput | null = zones.length ? { zones, snapshotAt: sr?.snapshotAt ?? null } : null;
      const levels = await loadLevels(deps.candles, p.symbol, t, srIn);
      const fdv = fdvs.get(p.symbol) ?? { status: 'unavailable' as const, state: 'error' as const, identity: null, reason: '조회 안 됨', base: p.symbol, multiplier: 1, coinId: null, coinName: null, priceUsd: null, fdvUsd: null, fdvBasis: null, mcapUsd: null, ratio: null, circulating: null, totalSupply: null, maxSupply: null, sourceName: null, sourceUrl: null, fetchedAt: null, stale: false };
      return buildCard(p, gross, equity, fdv, levels);
    }));
    return { generatedAt: new Date(t).toISOString(), accountFetchedAt: acct.fetchedAt, accountStale: acct.stale, grossNotionalUsdt: gross, positions: cards, disclaimer: COACH_DISCLAIMER, example: deps.example === true };
  }

  return {
    get() {
      if (inflight) return inflight;
      if (last && now() - last.at < COACH_CACHE_MS) return Promise.resolve(last.view);
      inflight = build().then((view) => { last = { at: now(), accountAt: view.accountFetchedAt, view }; return view; }).finally(() => { inflight = null; });
      return inflight;
    },
  };
}

/** Serves one request (the caller has checked the login). GET only. */
export async function serveBinanceCoach(service: BinanceCoachService, method: string | undefined, res: ServerResponse): Promise<void> {
  const head = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
  if (method !== 'GET') { res.writeHead(405, { ...head, allow: 'GET' }); res.end(JSON.stringify({ error: 'method not allowed' })); return; }
  try {
    const body = await service.get();
    res.writeHead(200, head);
    res.end(JSON.stringify(stripSecrets(body)));
  } catch (err) {
    res.writeHead(503, head);
    res.end(JSON.stringify({ error: `코칭 카드를 만들지 못했어요 · ${errorText(err)}` }));
  }
}
