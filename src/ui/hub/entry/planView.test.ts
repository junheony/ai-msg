import { describe, expect, it } from 'vitest';
import { buildEvidence, expiryLeft, extraEvidence, ladder, nexusDigest, readExtras, readScore, type SrView } from './planView';

const base = { entry: 0.07242, sl: 0.07034, t1: 0.07681, t2: 0.08167 };
const sr = (over: Partial<SrView> = {}): SrView => ({ state: 'ok', support: 1, resistance: 1, text: '지지 1 · 저항 1', ...over });
const coin = { price: 0.0731, atr: 0.0027, trend: 'down', poc: 0.08167, val: 0.07242, vah: 0.09774, rsi4h: 42, rsi1h: 39, funding: 0.005, oi_chg_24h: -4.9, hot: false };
const fmt = (v: number) => v.toFixed(5);

describe('ladder', () => {
  it('places stop < entry < targets in price order, inside 0–100, risk and reward segments meet at the entry', () => {
    const l = ladder(base, 0.0731)!;
    const at = (id: string) => l.marks.find((m) => m.id === id)!.at;
    expect(at('sl')).toBeLessThan(at('entry')); expect(at('entry')).toBeLessThan(at('t1')); expect(at('t1')).toBeLessThan(at('t2'));
    for (const m of l.marks) { expect(m.at).toBeGreaterThan(0); expect(m.at).toBeLessThan(100); }
    expect(l.risk!.to).toBeCloseTo(at('entry'), 5); expect(l.reward!.from).toBeCloseTo(at('entry'), 5);
    expect(l.reward!.to).toBeCloseTo(at('t2'), 5);
  });
  it('a short mirrors it: the stop sits to the right of the entry', () => {
    const l = ladder({ entry: 10, sl: 11, t1: 9, t2: 8 })!;
    expect(l.marks.find((m) => m.id === 'sl')!.at).toBeGreaterThan(l.marks.find((m) => m.id === 'entry')!.at);
  });
  it('labels that would collide go to the second row', () => {
    const l = ladder({ entry: 100, sl: 99, t1: 100.2, t2: 100.4 })!;
    expect(l.marks.some((m) => m.row === 1)).toBe(true);
  });
  it('is tolerant: no t2, no price, a null stop or a flat range', () => {
    expect(ladder({ ...base, t2: null })!.marks.map((m) => m.id)).toEqual(['sl', 'entry', 't1']);
    expect(ladder(base, null)!.marks.some((m) => m.id === 'now')).toBe(false);
    const noStop = ladder({ entry: 1, sl: null as unknown as number, t1: 1.1, t2: null })!;
    expect(noStop.risk).toBeNull();
    expect(ladder({ entry: 1, sl: 1, t1: 1, t2: null })).toBeNull();
    expect(ladder({ entry: NaN, sl: NaN, t1: 1, t2: null })).toBeNull();
  });
});

describe('expiryLeft', () => {
  it('says how long is left, and 만료됨 once past; junk is null', () => {
    expect(expiryLeft(1_000 + 5 * 3_600_000 + 40 * 60_000, 1_000)).toBe('5시간 40분 남음');
    expect(expiryLeft(1_000 + 20 * 60_000, 1_000)).toBe('20분 남음');
    expect(expiryLeft(500, 1_000)).toBe('만료됨');
    expect(expiryLeft(undefined, 1_000)).toBeNull();
  });
});

describe('buildEvidence', () => {
  const s = { dir: 'LONG' as const, ...base, warn: ['추세 역행'] };
  it('splits what supports from what weighs against, from visible values only', () => {
    const g = buildEvidence({ coin, s, sr: sr({ state: 'missing', support: 0, resistance: 0, text: 'X 구간 없음' }), flow: '역배열 ↓', fmt });
    expect(g.pro.map((x) => x.label)).toEqual(['진입 자리', '목표 자리']); // 진입 = VAL, 2차 목표 = POC
    expect(g.con.map((x) => x.label)).toEqual(['추세 역행', 'SR 근거 없음']);
    expect(g.ref.map((x) => x.id)).toEqual(['flow', 'poc', 'vah', 'val', 'funding-ref', 'oi', 'rsi']);
    expect(g.ref.find((x) => x.id === 'poc')!.note).toBe('+11.7%');
  });
  it('trend that agrees is a plus; a crowded funding side is a minus; SR on the entry side is a plus', () => {
    const g = buildEvidence({ coin: { ...coin, trend: 'up', funding: 0.05 }, s: { ...s, warn: [] }, sr: sr({ support: 2 }), flow: null, fmt });
    expect(g.pro.map((x) => x.id)).toContain('trend'); expect(g.pro.map((x) => x.id)).toContain('sr');
    expect(g.con.map((x) => x.label)).toEqual(['롱 쏠림']);
  });
  it('no plan: reference numbers only, no verdict', () => {
    const g = buildEvidence({ coin, s: null, sr: sr({ state: 'stale', text: '오래됨' }), flow: null, fmt });
    expect(g.pro).toEqual([]); expect(g.con).toEqual([]); expect(g.ref[0]!.id).toBe('sr');
  });
  it('is tolerant of missing numbers', () => {
    const g = buildEvidence({ coin: { ...coin, poc: null, val: null, vah: null, rsi4h: null, rsi1h: null, funding: null, oi_chg_24h: null, trend: '' }, s: { ...s, warn: [] }, sr: sr(), flow: null, fmt });
    expect(g.ref.map((x) => x.id)).toEqual(['flow']);
    expect(g.ref[0]!.value).toBe('—');
  });
  it('a generator\'s own evidence rows are appended, bad rows skipped', () => {
    const ev = extraEvidence({ evidence: [{ group: 'pro', label: '청산 급락', value: '1h −4.2 ATR' }, { label: '메모' }, { group: 'con' }, 7, null] });
    expect(ev.map((x) => `${x.tone}:${x.label}`)).toEqual(['pro:청산 급락', 'ref:메모']);
    expect(extraEvidence({})).toEqual([]);
  });
});

describe('reserved slots for the new generator', () => {
  it('reads family, verify state, three reasons and the scores when present; null when none are', () => {
    expect(readExtras({ entry: 1 })).toBeNull();
    const x = readExtras({ family: 'liq_flush', verify: 'shadow', holdH: 72, reasons: ['a', 'b', 'c', 'd', 3], score: { expNetPct: 3.6, lo95Pct: 1.2, maePctP80: 4.1, rr: 1.9, nHist: 1722, rank: 2 } })!;
    expect(x.family).toBe('liq_flush'); expect(x.verify).toBe('shadow'); expect(x.reasons).toEqual(['a', 'b', 'c']);
    expect(x.score).toEqual({ expNetPct: 3.6, lo95Pct: 1.2, maePctP80: 4.1, rr: 1.9, nHist: 1722 });
  });
  it('a wrong-shaped field is skipped, not fatal', () => {
    const x = readExtras({ family: 5, verify: 'bogus', score: { lo95Pct: 'x', rr: 2 } })!;
    expect(x.family).toBeNull(); expect(x.verify).toBeNull(); expect(x.score!.lo95Pct).toBeNull(); expect(x.score!.rr).toBe(2);
  });
  it('readScore reads the common names', () => {
    expect(readScore({ rrScore: 1.5 })).toBe(1.5); expect(readScore({ rr_score: 2 })).toBe(2); expect(readScore({})).toBeNull();
  });
});

describe('nexusDigest', () => {
  it('names each kind once, at most three', () => {
    expect(nexusDigest([])).toBe('관측 없음');
    expect(nexusDigest([{ label: '운전 추정 · 지금 움직임' }, { label: '우리 신호 먼저' }, { label: '운전 추정 · 지금 움직임' }])).toBe('3건 · 운전 추정 · 우리 신호 먼저');
  });
});
