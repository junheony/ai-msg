import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BinanceAccountView } from '../../shared/binance-types';
import { cleanEquity, isOutlierNow } from '../../shared/risk-sizing';
import { createRiskService, kstBounds, startRiskSampler } from './riskView';

const acct = (total: number | null, positions: Array<{ symbol: string; notional: number }> = []): BinanceAccountView => ({
  state: 'ok', reason: null, credsPath: '~/x', ipRestricted: true, permsCheckedAt: null, fetchedAt: null, stale: false,
  data: { futures: null, spot: null, fills: [], orders: [], partial: [], positions: positions.map((p) => ({ symbol: p.symbol, side: 'long', qty: 1, entry: 1, mark: 1, liq: null, liqDistPct: null, leverage: 5, leverageDerived: false, upnl: 0, roePct: 0, notional: p.notional, marginType: 'cross', updatedAt: null })), summary: { totalUsdt: total, unrealized: 0, marginUsedPct: 0, positions: positions.length, openOrders: 0, riskiest: null, otherCoins: 0 } },
} as unknown as BinanceAccountView);

describe('kstBounds', () => {
  it('KST 0시와 월요일 0시', () => {
    const t = Date.UTC(2026, 10, 11, 14, 33); // 2026-11-11 수 23:33 KST
    const b = kstBounds(t);
    expect(new Date(b.dayStart + 9 * 3_600_000).toISOString()).toBe('2026-11-11T00:00:00.000Z');
    expect(new Date(b.weekStart + 9 * 3_600_000).toISOString()).toBe('2026-11-09T00:00:00.000Z');
  });
});

describe('리스크 서비스', () => {
  it('첫 읽기는 기록 시작 — 한도 비활성, 슬리브 40%, 코어 묶음 합산', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'risk-'));
    let total = 10_000, t = Date.UTC(2026, 10, 11, 1, 0);
    const svc = createRiskService({ account: { get: async () => acct(total, [{ symbol: 'ARIAUSDT', notional: 500 }, { symbol: 'YGGUSDT', notional: 300 }]) }, stateDir: dir, now: () => t });
    const v1 = await svc.get();
    expect(v1.sleeveUsdt).toBe(4000);
    expect(v1.groups[0]).toMatchObject({ members: ['ARIA', 'YGG'], notional: 800, measured: false });
    expect(v1.since).not.toBeNull();
    expect(v1.limits.sleeveMultiplier).toBe(1);
    // 같은 날 3% 넘게 하락 → 일 한도 도달, 크기 0
    t += 10 * 60_000; total = 9_600;
    const v2 = await svc.get();
    expect(v2.limits.rows[0]!.state).toBe('hit'); expect(v2.limits.halted).toBe(true);
    expect(v2.limits.rows[2]!.value).toBeCloseTo(-0.04);
    const saved = JSON.parse(await fs.readFile(path.join(dir, 'risk-equity.json'), 'utf8')) as { peak: number };
    expect(saved.peak).toBe(10_000);
    expect(((await fs.stat(path.join(dir, 'risk-equity.json'))).mode & 0o777)).toBe(0o600);
    // 새 서비스(재시작)도 같은 기록을 읽는다
    const again = await createRiskService({ account: { get: async () => acct(9_600) }, stateDir: dir, now: () => t + 60_000 }).get();
    expect(again.samples).toBe(2);
  });
  it('계정을 못 읽으면 no_account 이고 한도는 비활성', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'risk-'));
    const v = await createRiskService({ account: { get: async () => acct(null) }, stateDir: dir }).get();
    expect(v.state).toBe('no_account'); expect(v.limits.worst).toBe('off'); expect(v.sleeveUsdt).toBeNull();
  });
  it('타점 제안에 권장 크기를 붙이고, 손절 없으면 이유', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'risk-'));
    const entry = { snapshot: async () => ({ data: [
      { sym: 'AKEUSDT', best: { ok: true, dir: 'LONG', entry: 1, sl: 0.95, Rbest: 3 } },
      { sym: 'XYZUSDT', best: { ok: true, dir: 'LONG', entry: 1, sl: 0, Rbest: 2 } },
    ] }) } as never;
    const v = await createRiskService({ account: { get: async () => acct(10_000) }, entry, stateDir: dir }).get();
    expect(v.setups).toHaveLength(2);
    const a = v.setups.find((s) => s.symbol === 'AKE')!;
    expect(a.size.ok && Math.round(a.size.notional)).toBe(400);
    expect(a.sizeHigh.ok && Math.round(a.sizeHigh.notional)).toBe(800);
    expect(v.setups.find((s) => s.symbol === 'XYZ')!.size).toMatchObject({ ok: false, reason: expect.stringContaining('손절') });
  });
});

describe('sparkOf (스파크라인 점: 읽기만)', () => {
  it('keeps the last 7 days as recorded, oldest first, values rounded to cents', async () => {
    const { sparkOf } = await import('./riskView');
    const D = 86_400_000, now = 10 * D;
    const pts = [{ t: 1 * D, equity: 1 }, { t: 4 * D, equity: 100.123 }, { t: 9 * D, equity: 101 }];
    expect(sparkOf(pts, now)).toEqual([{ t: 4 * D, v: 100.12 }, { t: 9 * D, v: 101 }]);
  });
  it('thins long records evenly but keeps the first and last point', async () => {
    const { sparkOf } = await import('./riskView');
    const pts = Array.from({ length: 1000 }, (_, i) => ({ t: i * 60_000, equity: 100 + i }));
    const s = sparkOf(pts, 1000 * 60_000);
    expect(s).toHaveLength(400);
    expect(s[0]!.v).toBe(100); expect(s[399]!.v).toBe(1099);
  });
});

describe('이상치 (11/18 $0.02, 2026-11-22)', () => {
  const K = (d: number, h: number, m = 0) => Date.UTC(2026, 10, d, h - 9, m); // KST
  // 스펙의 경로: 11/17 05:34 고점 → 11/18 14:13 $0.02 → 기록 공백 → 11/21 03:18 $19,474.39 → 11/22 04:27 $18,951.41
  const PTS = [
    { t: K(16, 9), equity: 48_429.89 }, { t: K(17, 5, 34), equity: 53_702.61 }, { t: K(18, 13, 13), equity: 49_057.72 },
    { t: K(18, 14, 13), equity: 0.02 }, { t: K(21, 3, 18), equity: 19_474.39 }, { t: K(21, 7, 30), equity: 19_185.43 }, { t: K(22, 4, 27), equity: 18_951.41 },
  ];
  it('cleanEquity: 1 USDT 밑만 이상치, 수준이 바뀐 점프는 그 점부터 새 구간 · 한 점만 튀면 그 점만 빠짐', () => {
    const c = cleanEquity(PTS);
    expect(c.outliers).toEqual([{ t: K(18, 14, 13), v: 0.02, why: 'low' }]);
    expect(c.current.map((p) => p.equity)).toEqual([19_474.39, 19_185.43, 18_951.41]);
    expect(c.shiftAt).toBe(K(21, 3, 18));
    const spike = cleanEquity([{ t: 1, equity: 100 }, { t: 2, equity: 250 }, { t: 3, equity: 101 }]);
    expect(spike.outliers).toEqual([{ t: 2, v: 250, why: 'jump' }]);
    expect(spike.current.map((p) => p.equity)).toEqual([100, 101]);
    expect(spike.shiftAt).toBeNull();
    expect(isOutlierNow(0.5, spike)).toBe(true); expect(isOutlierNow(49, spike)).toBe(true); expect(isOutlierNow(60, spike)).toBe(false);
  });

  it('한도·스파크에서만 빼고 기록 파일의 점은 그대로 — 주/고점이 −61%·−65% 로 보이지 않는다', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'risk-'));
    const file = path.join(dir, 'risk-equity.json');
    // 2026-11-25: 60분 넘는 공백이 창 안에 있으면 게이지는 기록 공백으로 꺼진다 — 이 시나리오는 21일 07:30 뒤를 30분마다 채워 공백 없이 만든다
    const fill = Array.from({ length: 40 }, (_, i) => ({ t: K(21, 7, 30) + (i + 1) * 30 * 60_000, equity: 19_185.43 }));
    const fill0 = Array.from({ length: 8 }, (_, i) => ({ t: K(21, 3, 18) + (i + 1) * 30 * 60_000, equity: 19_300 }));
    const FULL = [...PTS.slice(0, 5), ...fill0, PTS[5]!, ...fill, PTS[6]!].sort((a, b) => a.t - b.t);
    const body = JSON.stringify({ v: 1, peak: 53_702.61, peakAt: K(17, 5, 34), points: FULL });
    await fs.writeFile(file, body);
    const t = K(22, 4, 30); // 마지막 점과 5분 안: 새 점을 쌓지 않는다
    const svc = createRiskService({ account: { get: async () => acct(18_951.41) }, stateDir: dir, now: () => t });
    const v = await svc.get();
    const by = (k: string) => v.limits.rows.find((r) => r.key === k)!;
    // 브리프 4 보완: 새 구간의 첫 유효점 $19,474.39 기준 ≈ −2.7%
    expect(by('week').value).toBeCloseTo(18_951.41 / 19_474.39 - 1, 6);
    expect(by('drawdown').value).toBeCloseTo(18_951.41 / 19_474.39 - 1, 6);
    expect(v.limits.rows.every((r) => (r.value ?? 0) > -0.05)).toBe(true);
    expect([v.spark![0]!.v, v.spark![v.spark!.length - 1]!.v]).toEqual([19_474.39, 18_951.41]);
    expect(v.outliers!.map((o) => o.why)).toEqual(['low']);
    expect(v.shiftAt).toBe(K(21, 3, 18));
    expect(v.outlierNow).toBe(false);
    expect(v.totalUsdt).toBe(18_951.41);
    const saved = JSON.parse(await fs.readFile(file, 'utf8')) as { points: unknown[] };
    expect(saved.points).toEqual(FULL); // 원본 점은 남는다 (0.02 포함)
  });

  it('지금 잔고가 이상치(읽기 오류 0.02)면 한도는 끄고, 그 점은 기록엔 쌓되 계산엔 넣지 않는다', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'risk-'));
    await fs.writeFile(path.join(dir, 'risk-equity.json'), JSON.stringify({ v: 1, peak: 50_000, peakAt: K(18, 1), points: [{ t: K(18, 1), equity: 50_000 }, { t: K(18, 2), equity: 49_900 }] }));
    const svc = createRiskService({ account: { get: async () => acct(0.02) }, stateDir: dir, now: () => K(18, 3) });
    const v = await svc.get();
    expect(v.outlierNow).toBe(true);
    expect(v.limits.rows.every((r) => r.state === 'off')).toBe(true);
    expect(v.limits.banner).toBeNull();
    expect(v.spark!.map((p) => p.v)).toEqual([50_000, 49_900]);
    const saved = JSON.parse(await fs.readFile(path.join(dir, 'risk-equity.json'), 'utf8')) as { points: { equity: number }[] };
    expect(saved.points.map((p) => p.equity)).toEqual([50_000, 49_900, 0.02]);
  });
});

describe('리스크 표본기 (5분)', () => {
  const mk = async (view: () => BinanceAccountView, t0 = Date.UTC(2026, 10, 25, 1, 0)) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'risk-s-'));
    const clock = { t: t0 };
    let reads = 0;
    const svc = createRiskService({ account: { get: async () => { reads++; return view(); } }, stateDir: dir, now: () => clock.t });
    return { svc, clock, dir, reads: () => reads };
  };
  const points = async (dir: string) => (JSON.parse(await fs.readFile(path.join(dir, 'risk-equity.json'), 'utf8')) as { points?: unknown[]; current?: unknown[] });
  it('기록하고, 5분 안에 다시 부르면 읽지도 않고 건너뛴다', async () => {
    const { svc, clock, dir, reads } = await mk(() => acct(10_000));
    expect(await svc.sample()).toBe('recorded');
    const n1 = reads();
    clock.t += 4 * 60_000;
    expect(await svc.sample()).toBe('recent');
    expect(reads()).toBe(n1);
    clock.t += 61_000;
    expect(await svc.sample()).toBe('recorded');
    expect(JSON.stringify(await points(dir))).toContain('10000');
  });
  it('계정이 미설정이거나 백오프(stale)면 건너뛰고 아무것도 쓰지 않는다', async () => {
    const off = { ...acct(10_000), state: 'unconfigured' } as unknown as BinanceAccountView;
    const a = await mk(() => off);
    expect(await a.svc.sample()).toBe('skipped');
    await expect(fs.stat(path.join(a.dir, 'risk-equity.json'))).rejects.toThrow();
    const stale = { ...acct(10_000), stale: true } as BinanceAccountView;
    const b = await mk(() => stale);
    expect(await b.svc.sample()).toBe('skipped');
  });
  it('60분 넘는 공백이면 일·주·고점 게이지가 한도 상태 대신 기록 공백(HH:MM~HH:MM)을 보인다', async () => {
    const { svc, clock } = await mk(() => acct(10_000));
    await svc.sample();
    clock.t += 90 * 60_000; // 90 min with no point: 02:00 KST+... gap
    const v = await svc.get();
    const day = v.limits.rows.find((r) => r.key === 'day')!;
    expect(day.gap?.label).toMatch(/^\d{2}:\d{2}~\d{2}:\d{2}$/);
    expect(day.state).toBe('off');
    expect(v.limits.rows.find((r) => r.key === 'week')!.gap).toBeTruthy();
    expect(v.limits.rows.find((r) => r.key === 'drawdown')!.gap).toBeTruthy();
    expect(v.limits.halted).toBe(false);
  });
  it('공백이 없으면(10분 간격) 게이지는 그대로', async () => {
    const { svc, clock } = await mk(() => acct(10_000));
    await svc.get(); clock.t += 10 * 60_000; await svc.get();
    expect((await svc.get()).limits.rows.every((r) => !r.gap)).toBe(true);
  });
  it('startRiskSampler: 첫 틱 뒤 간격마다 sample 을 부르고 stop 하면 멈춘다', async () => {
    const { vi } = await import('vitest');
    vi.useFakeTimers();
    try {
      const sample = vi.fn(async () => 'recorded' as const);
      const stop = startRiskSampler({ sample }, { intervalMs: 1000, firstMs: 10 } /* 5분 밑으로는 내려가지 않는다 */);
      await vi.advanceTimersByTimeAsync(15); expect(sample).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(2000); expect(sample).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5 * 60_000); expect(sample).toHaveBeenCalledTimes(2);
      stop(); await vi.advanceTimersByTimeAsync(10 * 60_000); expect(sample).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
});
