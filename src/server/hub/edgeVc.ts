/**
 * `GET /api/hub/edge-vc[?symbols=A,B]` — VC / 토큰 레이어, 읽기 전용.
 *  · 코어 홀드(ARIA·YGG·ELSA) 출구 사다리: 계획 카드일 뿐 매도 주문은 나가지 않는다. 가격·호가·최근 고저는 공개 시세(기존 풀),
 *    보유 수량은 기존 내 바이낸스 읽기 결과(실측)만 쓴다.
 *  · 유통 시총 / FDV: 기존 coinMeta(CoinGecko 공개 API, 키 없음) 재사용.
 *  · 락업 해제 일정: 무료 공개 소스를 못 찾았다(DefiLlama 방출 API 는 유료 402 → 쓰지 않음). `<stateDir>/unlock-calendar.json`
 *    (사람이 또는 다른 수집기가 넣은 공개 자료, 배열) 이 있을 때만 읽고, 없으면 「데이터 없음」 — 가짜 일정 없음.
 * 새 서명 경로·주문·이체·키 없음. 네트워크는 호출자가 넘긴 fetchJson(풀 경유) 뿐.
 */
import fs from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import type { BinanceAccountService } from './binanceAccount';
import type { CoinMetaService } from './coinMeta';
import { buildExitLadder, type BookLevel, type LadderPlan } from '../../shared/otc-exit-ladder';
import { coverage, fdvInputFrom, fdvView, normalizeUnlockRows, unlockLine, type FdvView, type UnlockEvent } from '../../shared/token-vc';

export const EDGE_VC_PREFIX = '/api/hub/edge-vc';
export const CORE_SYMBOLS = ['ARIA', 'YGG', 'ELSA'] as const;
export const EDGE_VC_CACHE_MS = 60_000;
export const UNLOCK_FILE = 'unlock-calendar.json';
const SYMBOLS_MAX = 30;
const SYM_RE = /^[A-Z0-9]{1,15}$/;
const FAPI = 'https://fapi.binance.com';

export interface TokenVcRow { symbol: string; fdv: FdvView | null; fdvNote: string | null; unlock: string | null }
export interface CoreExitCard extends TokenVcRow { ladder: LadderPlan | null; ladderNote: string | null; holdingQty: number | null; price: number | null }
export interface EdgeVcView {
  generatedAt: string;
  core: CoreExitCard[];
  tokens: TokenVcRow[];
  unlock: { source: string; events: number; covered: string[]; missing: string[]; note: string };
  policyNote: string;
}

export interface EdgeVcDeps {
  account: BinanceAccountService;
  coins: CoinMetaService;
  fetchJson: (url: string, timeoutMs: number) => Promise<unknown>;
  stateDir: string;
  now?: () => number;
}
export interface EdgeVcService { get(symbols?: readonly string[]): Promise<EdgeVcView> }

const num = (v: unknown): number | null => { const x = typeof v === 'string' ? Number(v) : v; return typeof x === 'number' && Number.isFinite(x) ? x : null; };
const book = (rows: unknown): BookLevel[] | null => {
  if (!Array.isArray(rows)) return null;
  const out: BookLevel[] = [];
  for (const r of rows) { if (Array.isArray(r)) { const p = num(r[0]), q = num(r[1]); if (p !== null && q !== null && p > 0 && q > 0) out.push([p, p * q]); } }
  return out.length ? out : null;
};

export function createEdgeVc(deps: EdgeVcDeps): EdgeVcService {
  const now = deps.now ?? Date.now;
  let cache: { at: number; key: string; view: EdgeVcView } | null = null;

  const unlocks = async (): Promise<UnlockEvent[]> => {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(deps.stateDir, UNLOCK_FILE), 'utf8')) as unknown;
      return normalizeUnlockRows(Array.isArray(raw) ? raw : [], '로컬 공개 자료');
    } catch { return []; }
  };

  async function ladderFor(symbol: string, holding: number | null): Promise<{ ladder: LadderPlan | null; note: string | null; price: number | null }> {
    const pair = `${symbol}USDT`;
    try {
      const [depth, kl] = await Promise.all([
        deps.fetchJson(`${FAPI}/fapi/v1/depth?symbol=${pair}&limit=500`, 10_000),
        deps.fetchJson(`${FAPI}/fapi/v1/klines?symbol=${pair}&interval=4h&limit=180`, 10_000),
      ]);
      const d = depth as { bids?: unknown; asks?: unknown } | null;
      const bids = book(d?.bids), asks = book(d?.asks);
      const ks = (Array.isArray(kl) ? kl : []).filter((k): k is unknown[] => Array.isArray(k));
      const highs = ks.map((k) => num(k[2])).filter((x): x is number => x !== null), lows = ks.map((k) => num(k[3])).filter((x): x is number => x !== null);
      const mid = bids && asks ? (bids[0]![0] + asks[0]![0]) / 2 : num(ks[ks.length - 1]?.[4]);
      if (!mid || !highs.length || !lows.length) return { ladder: null, note: '시세를 못 읽어 사다리를 못 만듦', price: mid ?? null };
      const ladder = buildExitLadder({ symbol, price: mid, holdingQty: holding, recentHigh: Math.max(...highs), recentLow: Math.min(...lows), bookAsks: asks });
      return { ladder, note: null, price: mid };
    } catch { return { ladder: null, note: '선물 시세를 못 읽음 (선물에 없거나 일시 오류)', price: null }; }
  }

  return {
    async get(symbols = []): Promise<EdgeVcView> {
      const extra = [...new Set(symbols.map((s) => s.toUpperCase()).filter((s) => SYM_RE.test(s)))].slice(0, SYMBOLS_MAX);
      const key = extra.join(',');
      const t = now();
      if (cache && cache.key === key && t - cache.at < EDGE_VC_CACHE_MS) return cache.view;
      const acct = deps.account.peek?.() ?? await deps.account.get().catch(() => null);
      const spot = acct?.data?.spot?.others ?? [];
      const pos = acct?.data?.positions ?? [];
      const holding = (s: string): number | null => (acct?.data ? (spot.filter((c) => c.asset === s).reduce((a, c) => a + c.total, 0) + pos.filter((p) => p.symbol === `${s}USDT` && p.side === 'long').reduce((a, p) => a + p.qty, 0)) || null : null);
      const all = [...new Set([...CORE_SYMBOLS, ...extra])];
      const meta = await deps.coins.get(all.map((s) => ({ symbol: s, mark: null }))).catch(() => new Map());
      const events = await unlocks();
      const row = (s: string): TokenVcRow => {
        const f = meta.get(s);
        const view = f && f.state === 'ok' ? fdvView(fdvInputFrom(f)) : null;
        return { symbol: s, fdv: view && (view.fdvUsd !== null || view.mcapUsd !== null) ? view : null, fdvNote: f && f.state !== 'ok' ? (f.reason ?? '확인 불가') : null, unlock: unlockLine(s, events, t) };
      };
      const core: CoreExitCard[] = await Promise.all(CORE_SYMBOLS.map(async (s) => {
        const h = holding(s);
        const l = await ladderFor(s, h);
        return { ...row(s), ladder: l.ladder, ladderNote: l.note, holdingQty: h, price: l.price };
      }));
      const cov = coverage(all, events);
      const view: EdgeVcView = {
        generatedAt: new Date(t).toISOString(), core, tokens: extra.map(row),
        unlock: { source: events.length ? '로컬 공개 자료(unlock-calendar.json)' : '없음', events: events.length, covered: cov.covered, missing: cov.missing,
          note: events.length ? `일정이 있는 ${cov.covered.length}종만 표시` : '무료 공개 소스로 언락 일정을 못 구함 — 일정은 숨김 (유료 구독 안 씀)' },
        policyNote: '출구 사다리는 계획 카드 · 수량은 제안(오너 미확정) · 가격 단계는 기본 규칙(추정) · 실제 매도 주문은 나가지 않음',
      };
      cache = { at: t, key, view };
      return view;
    },
  };
}

export async function serveEdgeVc(svc: EdgeVcService, url: URL, method: string | undefined, res: ServerResponse): Promise<void> {
  const head = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
  if (method !== 'GET') { res.writeHead(405, { ...head, allow: 'GET' }); res.end(JSON.stringify({ error: 'method not allowed' })); return; }
  const symbols = (url.searchParams.get('symbols') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  try { const v = await svc.get(symbols); res.writeHead(200, head); res.end(JSON.stringify(v)); }
  catch { res.writeHead(200, head); res.end(JSON.stringify({ error: 'VC 자료 실패' })); }
}
