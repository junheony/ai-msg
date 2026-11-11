import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BinanceAccountView } from '../../shared/binance-types';
import { createRiskService, kstBounds } from './riskView';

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
