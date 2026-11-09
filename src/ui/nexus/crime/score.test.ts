/** 크라임 활동 점수 — 순수 함수 검사. 값은 전부 ★예시★ (라이브 증거는 crime-score/validation.json). */
import { describe, expect, it } from 'vitest';
import { CONF_LABEL, SCORE_W, fmtScore, rankByScore, scoreRow, strengthOf, topCount, type ScoreRow } from './score';

const base: ScoreRow = { px: 1, ret_15m: 0.3, ret_1h: 1.5, ret_4h: 2, vol_x: 1.0, qv_1h: 500_000, oi_1h: 1, oi_4h: 2, taker_1h: 0.55, funding: 0.0001, src_venue: 'bn', act_code: 'quiet', act_thin: false, act_measured: true, in_small: true, row_kst: '2026-11-09 23:33' };
const O = { stale: false, boardAsof: '2026-11-10 00:06:02' };
const comp = (s: ReturnType<typeof scoreRow>, k: string) => s.comps.find((c) => c.key === k)!;

describe('요소 세기', () => {
  it('임계값 1배=33% · 3배=67% · 7배 이상=100% 에서 멈춤(39배도 100)', () => {
    expect(strengthOf(1)).toBeCloseTo(1 / 3, 5);
    expect(strengthOf(3)).toBeCloseTo(2 / 3, 5);
    expect(strengthOf(7)).toBe(1);
    expect(strengthOf(39)).toBe(1);
    expect(strengthOf(0)).toBe(0);
  });
  it('무게 합 100', () => { expect(Object.values(SCORE_W).reduce((a, b) => a + b, 0)).toBe(100); });
});

describe('점수', () => {
  it('전 요소 측정: 점수 = Σ무게×세기, 기여점 합 = 점수, 신뢰 높음, 자료 시각 KST', () => {
    const s = scoreRow(base, O);
    expect(s.score).not.toBeNull();
    const sum = s.comps.reduce((a, c) => a + (c.contrib ?? 0), 0);
    expect(sum).toBeCloseTo(s.score as number, 6);
    expect(s.coverage).toBe(100);
    expect(s.conf).toBe('high');
    expect(s.missing).toEqual([]);
    // 가격: max(1.5/3, 0.3/1.5, 2/8)=0.5 → s=log2(1.5)/3
    expect(comp(s, 'price').ratio).toBeCloseTo(0.5, 6);
    expect(comp(s, 'price').strength).toBeCloseTo(Math.log2(1.5) / 3, 6);
    expect(comp(s, 'price').contrib).toBeCloseTo(45 * (Math.log2(1.5) / 3), 6);
    expect(comp(s, 'price').asof).toBe('2026-11-10 00:06:02 KST');
    expect(comp(s, 'fund').asof).toContain('2026-11-09 23:33 KST');
    expect(s.reason).toMatch(/기준 \d+(\.\d)?배/);
  });
  it('모든 요소가 임계값 정확히 1배면 33점', () => {
    const s = scoreRow({ ...base, ret_15m: 0, ret_1h: 3, ret_4h: 0, vol_x: 2.5, oi_1h: 2, oi_4h: 0, taker_1h: 0.6, funding: 0.0005 }, O);
    expect(s.score).toBeCloseTo(100 / 3, 5);
  });
  it('한 요소 39배여도 그 요소 기여는 무게만큼(가격 45점)에서 멈춘다', () => {
    const s = scoreRow({ ...base, ret_1h: 117, ret_15m: 0, ret_4h: 0, vol_x: 0, oi_1h: 0, oi_4h: 0, taker_1h: 0.5, funding: 0 }, O);
    expect(s.score).toBeCloseTo(45, 5);
    expect(comp(s, 'price').contrib).toBeCloseTo(45, 5);
  });
  it('OI·펀딩 없음(현물) → 분모에서 빠진다(널→0 아님), 빠진 요소 이름, 신뢰 보통', () => {
    const s = scoreRow({ ...base, oi_1h: null, oi_4h: null, funding: null }, O);
    expect(s.coverage).toBe(75);
    expect(s.conf).toBe('mid');
    expect(s.missing).toEqual(['미결제약정 변화', '펀딩']);
    expect(comp(s, 'oi').measured).toBe(false);
    expect(comp(s, 'oi').why).toContain('OI 없음');
    expect(comp(s, 'oi').contrib).toBeNull();
    // 같은 가격·대금·체결이면 전 요소 측정 행과 점수가 다르다(빠진 요소는 0 이 아니다)
    const full = scoreRow({ ...base, oi_1h: 0, oi_4h: 0, funding: 0 }, O);
    expect(s.score as number).toBeGreaterThan(full.score as number);
    expect(s.reason).toContain('미측정 2개');
  });
  it('OI 4h 만 있어도 OI 요소는 측정됨(있는 창만)', () => {
    const s = scoreRow({ ...base, oi_1h: null, oi_4h: 10 }, O);
    expect(comp(s, 'oi').measured).toBe(true);
    expect(comp(s, 'oi').ratio).toBeCloseTo(2, 6);
  });
  it('업비트·빗썸은 체결 쏠림 제외(구분 자료 없음)', () => {
    const s = scoreRow({ ...base, src_venue: 'upbit', taker_1h: 0, oi_1h: null, oi_4h: null, funding: null }, O);
    expect(comp(s, 'flow').measured).toBe(false);
    expect(comp(s, 'flow').why).toContain('upbit');
    expect(s.coverage).toBe(65);
    expect(s.conf).toBe('mid');
  });
  it('얇은 거래(1h < $25K): 체결 제외 + 신뢰 낮음, 점수는 있다', () => {
    const s = scoreRow({ ...base, qv_1h: 20_000, act_thin: true }, O);
    expect(s.score).not.toBeNull();
    expect(s.conf).toBe('low');
    expect(comp(s, 'flow').measured).toBe(false);
    expect(comp(s, 'flow').why).toContain('얇은 거래');
    expect(s.reason).toContain('얇은 거래');
  });
  it('가격+대금만 측정(무게 65 미만 아님=65 → 보통; 체결까지 빠지면 낮음)', () => {
    const s = scoreRow({ ...base, oi_1h: null, oi_4h: null, funding: null, taker_1h: null }, O);
    expect(s.coverage).toBe(65);
    expect(s.conf).toBe('mid');
    const s2 = scoreRow({ ...base, oi_1h: null, oi_4h: null, funding: null, taker_1h: null, src_venue: 'bithumb' }, O);
    expect(s2.coverage).toBe(65);
    // 65 는 경계 포함 → 보통. 60 아래는 없음(가격 45 + 대금 20 이 최소)
    expect(s2.conf).toBe('mid');
  });
  it('방향은 점수에 없다: +7.8% 와 −7.8% 가 같은 점수', () => {
    const up = scoreRow({ ...base, ret_1h: 7.8 }, O), dn = scoreRow({ ...base, ret_1h: -7.8 }, O);
    expect(up.score).toBeCloseTo(dn.score as number, 9);
  });
});

describe('점수 없음(0 이 아니다)', () => {
  it('보드 오래됨 → 점수 없음 + 사유', () => {
    const s = scoreRow(base, { ...O, stale: true });
    expect(s.score).toBeNull(); expect(s.conf).toBe('none'); expect(s.unscorable).toContain('오래됨'); expect(fmtScore(s)).toBe('—');
    expect(s.missing.length).toBe(5);
  });
  it('측정 행 없음(nodata / in_small=false / 행 자체 없음)', () => {
    expect(scoreRow({ ...base, act_code: 'nodata' }, O).unscorable).toContain('측정 행 없음');
    expect(scoreRow({ ...base, in_small: false }, O).score).toBeNull();
    expect(scoreRow(null, O).unscorable).toBe('측정 행 없음');
  });
  it('1h 대금 0 · 가격 없음 · 대금 배수 없음', () => {
    expect(scoreRow({ ...base, qv_1h: 0 }, O).unscorable).toContain('$0');
    expect(scoreRow({ ...base, ret_1h: null }, O).unscorable).toContain('없음');
    expect(scoreRow({ ...base, vol_x: null }, O).unscorable).toContain('대금 배수');
  });
  it('신뢰 라벨 문구에 승률·확률이 없다', () => {
    for (const v of Object.values(CONF_LABEL)) expect(v).not.toMatch(/승률|확률/);
  });
});

describe('순서·지금 볼 것', () => {
  type X = { id: string; sc: number | null; conf: 'high' | 'mid' | 'low' | 'none' };
  const mkS = (x: X) => ({ score: x.sc, conf: x.conf, coverage: 0, comps: [], missing: [], reason: '', unscorable: null }) as any;
  it('신뢰 낮음 아닌 점수 → 신뢰 낮음 → 점수 없음 순, 같은 그룹은 점수 내림차순, 동점은 원래 순서', () => {
    const items: X[] = [{ id: 'none', sc: null, conf: 'none' }, { id: 'low90', sc: 90, conf: 'low' }, { id: 'a50', sc: 50, conf: 'high' }, { id: 'b70', sc: 70, conf: 'mid' }, { id: 'c50', sc: 50, conf: 'high' }];
    const out = rankByScore(items, mkS, () => 0).map((x) => x.id);
    expect(out).toEqual(['b70', 'a50', 'c50', 'low90', 'none']);
    expect(topCount(rankByScore(items, mkS, () => 0), mkS, 8)).toBe(3);
    expect(topCount(rankByScore(items, mkS, () => 0), mkS, 2)).toBe(2);
  });
  it('전부 점수 없음이면 지금 볼 것 0', () => {
    const items: X[] = [{ id: 'n1', sc: null, conf: 'none' }, { id: 'l', sc: 10, conf: 'low' }];
    expect(topCount(rankByScore(items, mkS, () => 0), mkS)).toBe(0);
  });
});
