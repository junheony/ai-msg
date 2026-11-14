/**
 * 가격 구조 — pure. 손절·목표를 퍼센트·R 배수가 아니라 차트에 실제로 있는 자리에서 고르기 위한 후보 레벨:
 * 5m·1h 스윙 고저점(양옆 k개 봉보다 높/낮은 봉), 3시간 박스 위·아래 끝, 거래량 매물대(가격대별 거래대금 상위 마디).
 * 각 레벨은 사람이 읽는 출처(「1h 스윙 저점」)를 달고 나간다. 네트워크·시계를 읽지 않는다.
 */
import type { Bar5 } from '../../../shared/proposal-types';

export interface Level { price: number; src: string }

/** 5m 봉 n개씩 묶은 봉(1h = 12개). 끝이 덜 찬 묶음은 버린다. */
export function aggregate(bars: readonly Bar5[], to: number, n: number): Bar5[] {
  const out: Bar5[] = [];
  const first = (to + 1) % n;
  for (let s = first; s + n - 1 <= to; s += n) {
    let h = -Infinity, l = Infinity, v = 0;
    for (let j = s; j < s + n; j++) { const b = bars[j]!; h = Math.max(h, b.h); l = Math.min(l, b.l); v += (b.buy ?? 0) + (b.sell ?? 0); }
    out.push({ t: bars[s]!.t, o: bars[s]!.o, h, l, c: bars[s + n - 1]!.c, buy: v, sell: 0, oi: null });
  }
  return out;
}

/** 스윙 고저점: 양옆 k개 봉보다 높은 고가 / 낮은 저가. 오른쪽 k개가 아직 없는 최근 봉은 확정이 아니라 뺀다. */
export function swings(bars: readonly Bar5[], from: number, to: number, k: number): { highs: number[]; lows: number[] } {
  const highs: number[] = [], lows: number[] = [];
  for (let j = Math.max(from, k); j <= to - k; j++) {
    const b = bars[j]!;
    let hi = true, lo = true;
    for (let d = 1; d <= k && (hi || lo); d++) {
      const a = bars[j - d]!, c = bars[j + d]!;
      if (!(b.h > a.h && b.h >= c.h)) hi = false;
      if (!(b.l < a.l && b.l <= c.l)) lo = false;
    }
    if (hi) highs.push(b.h);
    if (lo) lows.push(b.l);
  }
  return { highs, lows };
}

/** 거래량 매물대: 구간을 bins 칸으로 나눠 봉마다 거래대금을 고가~저가에 고르게 나눈 뒤, 평균의 1.5배 넘는 마디의 가운데. */
export function volumeNodes(bars: readonly Bar5[], from: number, to: number, bins = 30): number[] {
  let hi = -Infinity, lo = Infinity;
  for (let j = from; j <= to; j++) { hi = Math.max(hi, bars[j]!.h); lo = Math.min(lo, bars[j]!.l); }
  if (!(hi > lo)) return [];
  const w = (hi - lo) / bins, vol = new Array<number>(bins).fill(0);
  for (let j = from; j <= to; j++) {
    const b = bars[j]!, v = (b.buy ?? 0) + (b.sell ?? 0);
    if (!(v > 0)) continue;
    const a = Math.min(bins - 1, Math.floor((b.l - lo) / w)), z = Math.min(bins - 1, Math.floor((b.h - lo) / w));
    for (let k = a; k <= z; k++) vol[k]! += v / (z - a + 1);
  }
  const mean = vol.reduce((s, x) => s + x, 0) / bins;
  const out: number[] = [];
  for (let k = 0; k < bins; k++) {
    const v = vol[k]!;
    if (v > 1.5 * mean && v >= (vol[k - 1] ?? 0) && v >= (vol[k + 1] ?? 0)) out.push(lo + (k + 0.5) * w);
  }
  return out;
}

/**
 * 신호 봉 i 까지의 후보 레벨 전부(가까운 것 정렬은 쓰는 쪽에서). 같은 값이면 더 굵은 출처(1h > 박스 > 매물대 > 5m)를 남긴다.
 * box = 3시간 박스(rules.ts 의 lookback 구간) 위·아래 끝.
 */
export function structureLevels(bars: readonly Bar5[], i: number, box: { hi: number; lo: number; hours: number }): Level[] {
  const from5 = Math.max(1, i - 287);
  const s5 = swings(bars, from5, i, 3);
  const h1 = aggregate(bars, i, 12);
  const s1 = swings(h1, 0, h1.length - 1, 2);
  const nodes = volumeNodes(bars, from5, i);
  const all: Level[] = [
    ...s1.lows.map((price) => ({ price, src: '1h 스윙 저점' })), ...s1.highs.map((price) => ({ price, src: '1h 스윙 고점' })),
    { price: box.lo, src: `${box.hours}시간 박스 하단` }, { price: box.hi, src: `${box.hours}시간 박스 상단` },
    ...nodes.map((price) => ({ price, src: '거래량 매물대' })),
    ...s5.lows.map((price) => ({ price, src: '5m 스윙 저점' })), ...s5.highs.map((price) => ({ price, src: '5m 스윙 고점' })),
  ];
  const seen: Level[] = [];
  for (const l of all) if (Number.isFinite(l.price) && l.price > 0 && !seen.some((x) => Math.abs(x.price - l.price) <= l.price * 1e-4)) seen.push(l);
  return seen;
}
