import { describe, expect, it } from 'vitest';
import { coverage, fdvInputFrom, fdvView, normalizeUnlockRows, parseWhen, unlockLine, upcomingUnlocks } from './token-vc';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 11);

describe('fdvView', () => {
  it('유통 18% → 낮은 유통, 경고 문구', () => {
    const v = fdvView({ mcapUsd: 18e6, fdvUsd: 100e6 });
    expect(v.circRatio).toBe(0.18);
    expect(v.unlockedPct).toBe(18);
    expect(v.lowFloat).toBe(true);
    expect(v.label).toBe('유통 18% · FDV 대비 시총 낮음 — 물량 부담 가능');
  });
  it('공급량 기반 유통 % 와 FDV 대체 계산', () => {
    const v = fdvView({ priceUsd: 2, circulating: 50, totalSupply: 100, mcapUsd: null, fdvUsd: null });
    expect(v.mcapUsd).toBe(100);
    expect(v.fdvUsd).toBe(200);
    expect(v.unlockedPct).toBe(50);
    expect(v.lowFloat).toBe(false);
  });
  it('값이 없으면 null, 가짜 숫자 없음', () => {
    const v = fdvView({});
    expect(v).toMatchObject({ mcapUsd: null, fdvUsd: null, circRatio: null, unlockedPct: null, lowFloat: false, label: null });
    expect(fdvView(null).label).toBeNull();
  });
  it('시총만 있으면 비율 확인 불가', () => {
    const v = fdvView({ mcapUsd: 5e6 });
    expect(v.circRatio).toBeNull();
    expect(v.label).toContain('확인 불가');
  });
  it('fdvInputFrom 은 CoinMarketRow/CoachFdv 의 같은 이름 필드를 옮긴다', () => {
    const row = { id: 'x', name: 'X', priceUsd: 1, mcapUsd: 10, fdvUsd: 100, circulating: 10, totalSupply: 100, maxSupply: null, lastUpdated: null };
    expect(fdvInputFrom(row)).toEqual({ priceUsd: 1, mcapUsd: 10, fdvUsd: 100, circulating: 10, totalSupply: 100, maxSupply: null });
    expect(fdvView(fdvInputFrom(row)).lowFloat).toBe(true);
  });
});

describe('언락', () => {
  const raw = [
    { symbol: 'aria', unlock_date: '2026-11-20T00:00:00Z', amount: '1,000,000', percent: '3.5%', type: '팀' },
    { ticker: 'YGG', timestamp: Math.floor((NOW + 5 * DAY) / 1000), tokens: 500, value: 200000 },
    { symbol: 'ELSA', date: NOW + 90 * DAY, percent: 1 },
    { symbol: 'BAD' },
    'junk',
    { symbol: 'ZZZ', date: 'not a date' },
  ];
  const ev = normalizeUnlockRows(raw, 'fixture');
  it('너그럽게 파싱하고 불량 행은 버린다', () => {
    expect(ev.map((e) => e.symbol)).toEqual(['ARIA', 'YGG', 'ELSA']);
    expect(ev[0]).toMatchObject({ amountTokens: 1_000_000, pctOfCirculating: 3.5, kind: '팀', source: 'fixture' });
    expect(ev[1]!.atMs).toBe(NOW + 5 * DAY);
    expect(parseWhen('abc')).toBeUndefined();
  });
  it('upcoming: 기간 필터·정렬·big 표시', () => {
    const up = upcomingUnlocks(ev, NOW, 30);
    expect(up.map((e) => e.symbol)).toEqual(['YGG', 'ARIA']);
    expect(up[0]).toMatchObject({ daysLeft: 5, big: false });
    expect(up[1]).toMatchObject({ daysLeft: 9, big: true });
    expect(up[1]!.label).toContain('큰 물량');
  });
  it('usd >= 1M 도 big', () => {
    const e = normalizeUnlockRows([{ symbol: 'A', date: NOW + DAY, usd: 2_500_000 }], 's');
    expect(upcomingUnlocks(e, NOW)[0]!.big).toBe(true);
    expect(upcomingUnlocks(e, NOW)[0]!.label).toContain('$2.5M');
  });
  it('이벤트 없는 심볼은 [] / null', () => {
    expect(upcomingUnlocks([], NOW)).toEqual([]);
    expect(unlockLine('ELSA', ev, NOW)).toBeNull();
    expect(unlockLine('YGG', ev, NOW)).toContain('5일 뒤');
  });
  it('coverage', () => {
    expect(coverage(['ARIA', 'YGG', 'FOO'], ev)).toEqual({ covered: ['ARIA', 'YGG'], missing: ['FOO'] });
  });
});
