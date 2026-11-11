import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CoachFdv } from '../../shared/binance-coach-types';
import { createEdgeVc, UNLOCK_FILE } from './edgeVc';

const NOW = Date.UTC(2026, 10, 11, 14, 0);
const fdv = (base: string): CoachFdv => ({ status: 'ok', state: 'ok', identity: '수동 매핑', reason: null, base, multiplier: 1, coinId: base.toLowerCase(), coinName: base, priceUsd: 1, fdvUsd: 100e6, mcapUsd: 18e6, circulating: 18e6, totalSupply: 100e6, maxSupply: 100e6 } as unknown as CoachFdv);
const asks = Array.from({ length: 40 }, (_, i) => [String(1 + i * 0.01), '20000']);
const bids = Array.from({ length: 40 }, (_, i) => [String(0.99 - i * 0.01), '20000']);
const klines = Array.from({ length: 50 }, (_, i) => [0, '1', String(1.2 + (i % 5) * 0.02), '0.8', String(1 + (i % 3) * 0.01)]);
const urls: string[] = [];
const fetchJson = async (url: string): Promise<unknown> => { urls.push(url); return url.includes('/depth') ? { bids, asks } : klines; };
const account = { peek: () => null, get: async () => ({ state: 'ok', stale: false, data: { positions: [], spot: { others: [{ asset: 'ARIA', free: 1000, locked: 0, total: 1000 }] } } }) } as never;
const coins = { get: async (items: readonly unknown[]) => new Map(items.map((i) => { const s = (i as { symbol: string }).symbol; return [s, fdv(s)]; })) } as never;

describe('edgeVc', () => {
  it('코어 3종 사다리: 실측 보유는 있는 것만, 호출은 공개 시세 GET 뿐, 주문 문구', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evc-'));
    const v = await createEdgeVc({ account, coins, fetchJson, stateDir: dir, now: () => NOW }).get();
    expect(v.core.map((c) => c.symbol)).toEqual(['ARIA', 'YGG', 'ELSA']);
    const aria = v.core[0]!;
    expect(aria.holdingQty).toBe(1000); expect(aria.ladder?.steps.length).toBeGreaterThan(1); expect(aria.ladder?.noOrderNote).toContain('주문은 나가지 않습니다');
    expect(v.core[1]!.holdingQty).toBeNull();
    expect(v.core[1]!.ladder?.steps.every((s) => s.qty === null)).toBe(true);
    expect(aria.fdv?.circRatio).toBeCloseTo(0.18);
    expect(urls.every((u) => u.startsWith('https://fapi.binance.com/fapi/v1/depth') || u.startsWith('https://fapi.binance.com/fapi/v1/klines'))).toBe(true);
    expect(JSON.stringify(v)).not.toMatch(/apiKey|secret|signature/i);
  });
  it('언락 파일이 없으면 「데이터 없음」, 있으면 있는 심볼만', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evc-'));
    const none = await createEdgeVc({ account, coins, fetchJson, stateDir: dir, now: () => NOW }).get();
    expect(none.unlock.events).toBe(0); expect(none.unlock.note).toContain('못 구함'); expect(none.core.every((c) => c.unlock === null)).toBe(true);
    await fs.writeFile(path.join(dir, UNLOCK_FILE), JSON.stringify([{ symbol: 'YGG', date: new Date(NOW + 5 * 86_400_000).toISOString(), percent: 3 }]));
    const some = await createEdgeVc({ account, coins, fetchJson, stateDir: dir, now: () => NOW + 1 }).get();
    expect(some.unlock.covered).toContain('YGG'); expect(some.core[1]!.unlock).not.toBeNull(); expect(some.core[0]!.unlock).toBeNull();
  });
  it('요청 심볼은 대문자 영숫자만, 최대 30', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evc-'));
    const v = await createEdgeVc({ account, coins, fetchJson, stateDir: dir, now: () => NOW }).get(['ake', 'bad;sym', '../x']);
    expect(v.tokens.map((t) => t.symbol)).toEqual(['AKE']);
  });
});
