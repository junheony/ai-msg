/**
 * 리스크 바의 서버 쪽: 내 바이낸스 읽기 결과(기존 `binanceAccount` 캐시)에서 총 자산을 받아 자산 시계열을 `risk-equity.json`
 * (0600, 키·시크릿 없음)에 쌓고, 일/주/고점 한도 상태·상관 묶음·권장 크기를 계산해 낸다. 읽기 전용: 새 서명 경로·주문·이체 없음.
 *
 * 시계열은 트레이딩룸이 열려 있어 이 보기가 요청될 때만 쌓인다(새 타이머 없음). 그래서 일/주/고점은 「기록 시작 이후」 값이며
 * 기록이 없는 구간의 한도는 비활성으로 보인다. 입출금이 있으면 자산이 변해 손익처럼 보일 수 있다(서명 income API 는 열지 않음).
 */
import fs from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import type { BinanceAccountService } from './binanceAccount';
import type { EntryPlanService } from './entryPlan';
import { grossPositionNotionalUsdt } from '../../shared/binance-notional';
import type { RiskSizedSetup, RiskView } from '../../shared/risk-types';
import { RISK_PCT_MAX, RISK_PCT_MIN, baselines, cleanEquity, isOutlierNow, groupExposure, groupUsedFor, limitStates, sizePosition, sleeveOf, type EquityPoint } from '../../shared/risk-sizing';

export const RISK_PREFIX = '/api/hub/risk';
export const RISK_FILE = 'risk-equity.json';
export const SAMPLE_GAP_MS = 5 * 60_000;
export const KEEP_MS = 35 * 86_400_000;
const POINTS_MAX = 12_000;
const KST_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;
const SETUPS_MAX = 6;
const SPARK_DAYS = 7;
const SPARK_MAX = 400;

/** 스파크라인 점: 기록 그대로(지어 넣지 않음), 최근 7일만, 많으면 고르게 솎되 첫·끝 점은 남긴다. 기록 방식은 건드리지 않는다. */
export function sparkOf(points: readonly EquityPoint[], nowMs: number): Array<{ t: number; v: number }> {
  const r = points.filter((p) => nowMs - p.t <= SPARK_DAYS * DAY_MS);
  const pick = r.length <= SPARK_MAX ? r : Array.from({ length: SPARK_MAX }, (_, i) => r[Math.round((i / (SPARK_MAX - 1)) * (r.length - 1))]!);
  return pick.map((p) => ({ t: p.t, v: Math.round(p.equity * 100) / 100 }));
}

interface Saved { v: 1; peak: number | null; peakAt: number | null; points: EquityPoint[] }

/** KST 0시(오늘)과 월요일 0시(이번 주)의 epoch ms. */
export function kstBounds(nowMs: number): { dayStart: number; weekStart: number } {
  const k = nowMs + KST_MS;
  const dayK = Math.floor(k / DAY_MS) * DAY_MS;
  const dow = new Date(dayK).getUTCDay(); // 0=일
  const sinceMon = (dow + 6) % 7;
  return { dayStart: dayK - KST_MS, weekStart: dayK - sinceMon * DAY_MS - KST_MS };
}

export interface RiskDeps { account: BinanceAccountService; entry?: Pick<EntryPlanService, 'snapshot'>; stateDir: string; now?: () => number }
export interface RiskService { get(): Promise<RiskView> }

const POLICY = '정책(추정): 거래 슬리브 = 총 자산 40% · 제안마다 슬리브의 0.5–1% 위험 · 일 −3% / 주 −8% / 고점 대비 −20% 면 슬리브 절반 · 주문은 나가지 않음';

export function createRiskService(deps: RiskDeps): RiskService {
  const now = deps.now ?? Date.now;
  const file = path.join(deps.stateDir, RISK_FILE);
  let saved: Saved | null = null;
  const load = async (): Promise<Saved> => {
    if (saved) return saved;
    try {
      const j = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<Saved>;
      const pts = Array.isArray(j.points) ? j.points.filter((p) => p && Number.isFinite(p.t) && Number.isFinite(p.equity) && p.equity > 0) : [];
      saved = { v: 1, peak: typeof j.peak === 'number' && j.peak > 0 ? j.peak : null, peakAt: typeof j.peakAt === 'number' ? j.peakAt : null, points: pts };
    } catch { saved = { v: 1, peak: null, peakAt: null, points: [] }; }
    return saved;
  };
  const persist = async (s: Saved): Promise<void> => {
    try { const tmp = `${file}.${process.pid}.tmp`; await fs.writeFile(tmp, JSON.stringify(s), { mode: 0o600 }); await fs.rename(tmp, file); } catch { /* 표시용 기록: 못 써도 화면은 간다 */ }
  };

  return {
    async get(): Promise<RiskView> {
      const t = now();
      const view = await deps.account.get().catch(() => null);
      const data = view?.data ?? null;
      const total = data?.summary.totalUsdt ?? null;
      const s = await load();
      if (total !== null && total > 0 && !(view?.stale)) {
        const last = s.points[s.points.length - 1];
        if (!last || t - last.t >= SAMPLE_GAP_MS) {
          s.points.push({ t, equity: total });
          s.points = s.points.filter((p) => t - p.t <= KEEP_MS).slice(-POINTS_MAX);
        }
        if (s.peak === null || total > s.peak) { s.peak = total; s.peakAt = t; }
        await persist(s);
      }
      const { dayStart, weekStart } = kstBounds(t);
      // 이상치(1 USDT 밑 · 한 점만 튄 점프)는 한도·스파크에서만 뺀다. 수준이 바뀐 점프(단절)는 그 점부터 새 구간으로 다시 잰다 — 기록 파일의 점은 그대로 (2026-11-22, 11/18 $0.02).
      // 고점도 정리된 구간에서: 저장된 peak 는 튄 값을 담을 수 있어 한도엔 쓰지 않는다.
      const clean = cleanEquity(s.points);
      const outlierNow = total !== null && isOutlierNow(total, clean);
      const b = baselines(clean.current, dayStart, weekStart);
      const limits = limitStates({ equityNow: outlierNow ? null : total, dayStart: b.dayStart, weekStart: b.weekStart, peak: b.peak });
      const sleeve = sleeveOf(total);
      const positions = data?.positions ?? [];
      const gross = grossPositionNotionalUsdt(positions);
      const groups = groupExposure(positions.map((p) => ({ symbol: p.symbol.replace(/USDT$/, ''), notional: Math.abs(p.notional ?? (p.mark ?? 0) * p.qty) })).filter((e) => e.notional > 0), { sleeve });
      const lev = new Map(positions.map((p) => [p.symbol, p.leverage ?? undefined]));
      let setups: RiskSizedSetup[] = [];
      let setupsNote: string | null = null;
      if (deps.entry) {
        try {
          const snap = await deps.entry.snapshot(null);
          const best = snap.data.filter((r) => r.best?.ok && !r.frozenOnly).sort((a, c) => (c.best?.Rbest ?? 0) - (a.best?.Rbest ?? 0)).slice(0, SETUPS_MAX);
          setups = best.map((r): RiskSizedSetup => {
            const sc = r.best!;
            const side = sc.dir === 'LONG' ? 'long' : 'short';
            const used = groupUsedFor(r.sym, groups);
            const symbol = r.sym.replace(/USDT$/, '');
            const base = { side, entry: sc.entry, stop: Number.isFinite(sc.sl) ? sc.sl : null, sleeve, sleeveMultiplier: limits.sleeveMultiplier, groupUsedNotional: used, leverage: lev.get(`${symbol}USDT`) } as const;
            return { symbol, side, entry: sc.entry, stop: Number.isFinite(sc.sl) && sc.sl > 0 ? sc.sl : null, size: sizePosition({ ...base, riskPct: RISK_PCT_MIN }), sizeHigh: sizePosition({ ...base, riskPct: RISK_PCT_MAX }), groupUsed: used };
          });
          if (!setups.length) setupsNote = '지금 크기를 계산할 타점 제안이 없음';
        } catch { setupsNote = '타점 제안을 못 읽어 크기를 못 정함'; }
      }
      return {
        generatedAt: new Date(t).toISOString(), state: total === null ? 'no_account' : 'ok', accountStale: view?.stale ?? false,
        totalUsdt: total, sleeveUsdt: sleeve, grossUsdt: gross.total, limits,
        since: b.since === null ? null : new Date(b.since).toISOString(), samples: s.points.length, spark: sparkOf(clean.current, t), outliers: clean.outliers, shiftAt: clean.shiftAt, outlierNow, groups, setups, setupsNote, policyNote: POLICY,
      };
    },
  };
}

export async function serveRisk(svc: RiskService, method: string | undefined, res: ServerResponse): Promise<void> {
  const head = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
  if (method !== 'GET') { res.writeHead(405, { ...head, allow: 'GET' }); res.end(JSON.stringify({ error: 'method not allowed' })); return; }
  try { const v = await svc.get(); res.writeHead(200, head); res.end(JSON.stringify(v)); }
  catch { res.writeHead(200, head); res.end(JSON.stringify({ error: '리스크 계산 실패' })); }
}
