import { describe, expect, it } from 'vitest';
import { bucketIndex, candleCoverage, collectMarks, kst, placeMarks, segments, seriesPoints, tailWindow, timeTicks, toSec, valueTicks } from './align';

const C = (ts: number[]) => ts.map((t, i) => ({ t, o: 1 + i, h: 2 + i, l: 0.5 + i, c: 1.5 + i, v: 10 }));

describe('toSec — ms/초/문자열(KST)', () => {
  it('초는 그대로, ms 는 /1000', () => {
    expect(toSec(1794168900)).toBe(1794168900);
    expect(toSec(1794168900123)).toBe(1794168900);
    expect(toSec('1794168900')).toBe(1794168900);
  });
  it('시간대 없는 문자열은 한국시간', () => {
    // 2026-11-09 05:00 KST = 2026-11-08T20:00:00Z
    expect(toSec('2026-11-09 05:00')).toBe(Date.UTC(2026, 10, 8, 20, 0) / 1000);
    expect(toSec('2026-11-09T05:01:00+09:00')).toBe(Date.UTC(2026, 10, 8, 20, 1) / 1000);
    expect(toSec('2026-11-08T20:00:00Z')).toBe(Date.UTC(2026, 10, 8, 20, 0) / 1000);
  });
  it('못 읽으면 null (0 으로 만들지 않음)', () => {
    expect(toSec(null)).toBeNull(); expect(toSec(undefined)).toBeNull(); expect(toSec('')).toBeNull();
    expect(toSec('모름')).toBeNull(); expect(toSec(0)).toBeNull(); expect(toSec(NaN)).toBeNull();
  });
  it('kst 표기 왕복', () => {
    expect(kst(toSec('2026-11-09 05:25'))).toBe('11-09 05:25');
    expect(kst(toSec('2026-11-09 05:25'), true)).toBe('2026-11-09 05:25');
    expect(kst(null)).toBe('—');
  });
});

describe('bucketIndex — 사건 ↔ 봉 간격', () => {
  const tf = 900; const c = C([1000, 1900, 2800, 4600]); // 3700 봉 빠짐
  it('봉 시작 포함, 끝 배타', () => {
    expect(bucketIndex(1000, c, tf)).toBe(0);
    expect(bucketIndex(1899, c, tf)).toBe(0);
    expect(bucketIndex(1900, c, tf)).toBe(1);
    expect(bucketIndex(2800 + 899, c, tf)).toBe(2);
  });
  it('첫 봉 전·마지막 봉 끝 이후·빠진 봉 자리는 null (가장자리로 당기지 않음)', () => {
    expect(bucketIndex(999, c, tf)).toBeNull();
    expect(bucketIndex(4600 + 900, c, tf)).toBeNull();
    expect(bucketIndex(3700 + 100, c, tf)).toBeNull();
    expect(bucketIndex(4599, c, tf)).toBeNull();
  });
  it('ms 사건도 초 봉에 맞는다 (실제 epoch 크기 — ms 판정은 >1e11)', () => {
    const base = 1_762_000_000; // 2025-11 KST 즈음, 초
    const rc = C([base, base + 900, base + 1800]);
    expect(bucketIndex(toSec((base + 900) * 1000 + 500), rc, tf)).toBe(1); // ms + 500ms
    expect(bucketIndex(toSec(base + 1799), rc, tf)).toBe(1);
    expect(bucketIndex(toSec(base + 1800), rc, tf)).toBe(2);
  });
  it('빈 봉·잘못된 tf', () => {
    expect(bucketIndex(1000, [], tf)).toBeNull();
    expect(bucketIndex(1000, c, 0)).toBeNull();
  });
});

describe('candleCoverage — 빠진 봉을 세되 채우지 않음', () => {
  it('연속 봉', () => {
    const r = candleCoverage(C([0, 900, 1800, 2700]), 900);
    expect(r).toMatchObject({ n: 4, expected: 4, missing: 0, spanS: 3600, maxGapS: 900 });
  });
  it('공백 1', () => {
    const r = candleCoverage(C([0, 900, 2700]), 900);
    expect(r).toMatchObject({ n: 3, expected: 4, missing: 1, maxGapS: 1800 });
  });
  it('빈 배열', () => { expect(candleCoverage([], 900).n).toBe(0); });
});

describe('seriesPoints/segments — 널 공백 유지', () => {
  it('t0+i*step, 널은 그대로', () => {
    const p = seriesPoints(1000, 300, [1, null, 3]);
    expect(p).toEqual([{ t: 1000, v: 1 }, { t: 1300, v: null }, { t: 1600, v: 3 }]);
    expect(segments(p)).toEqual([[{ t: 1000, v: 1 }], [{ t: 1600, v: 3 }]]);
  });
  it('문자열·NaN·undefined 값은 널', () => {
    expect(seriesPoints(1000, 300, ['x', NaN, undefined, 2]).map((p) => p.v)).toEqual([null, null, null, 2]);
  });
  it('t0 ms 도 허용 (>1e11)', () => { expect(seriesPoints(1_762_000_000_000, 300, [1])[0]!.t).toBe(1_762_000_000); expect(seriesPoints(1_762_000_000, 300, [1, 2])[1]!.t).toBe(1_762_000_300); });
  it('잘못된 입력은 빈 배열', () => { expect(seriesPoints(null, 300, [1])).toEqual([]); expect(seriesPoints(1000, 0, [1])).toEqual([]); });
  it('tailWindow 는 마지막 시각 기준', () => {
    const p = seriesPoints(3000, 300, [1, 2, 3, 4]);
    expect(tailWindow(p, 600).map((x) => x.t)).toEqual([3600, 3900]);
    expect(seriesPoints(0, 300, [1])).toEqual([]); // t0=0 은 시각 아님 → 빈 배열(0 채움 없음)
  });
});

describe('ticks', () => {
  it('시간 눈금은 tf 배수', () => {
    const t = timeTicks(1000, 1000 + 3600 * 10, 4, 900);
    expect(t.length).toBeGreaterThan(2);
    for (const x of t) expect(x % 900).toBe(0);
  });
  it('값 눈금은 범위 안', () => {
    const v = valueTicks(0.0123, 0.0221, 4);
    expect(v[0]!).toBeGreaterThanOrEqual(0.0123); expect(v[v.length - 1]!).toBeLessThanOrEqual(0.0221 + 1e-9);
  });
});

describe('collectMarks/placeMarks — 여러 출처 시각 통일', () => {
  const r = collectMarks({
    signal: { first_on_ts: 1794081600, kind_labels: ['가격 급등'], channel_kst: '2026-11-05 01:11', channel_url: 'https://t.me/x/1' },
    smallEvents: [{ ts: 1794164098, stage: '주의', names: ['oi_flat'], px: 0.0298 }, { ts: '모름', stage: 'x' }],
    smallMarkers: [{ t: 1792987200, kind: 'prereg', label: '호가적재 시작' }],
    chartEvents: [{ t: 1792627200, type: '이탈', level: 0.02544, held24h: true }],
    episodes: [{ t0: '2026-11-08 05:00', t1: '2026-11-08 09:00', dir: 'up', ret: 12.3, who: ['a'] }, { t0: null }],
    alerts: [{ ts: 1794160000, src: 'small', head: 'h', sent: true }],
    flows: [{ ts_kst: '2026-11-09 04:24', from_label: 'A', to_label: 'Binance', pct: 0.1 }],
    lab: [{ ts_kst: '2026-11-09T05:01:00+09:00', venue_ko: '바이낸스 선물', side_ko: '사기', entry_lo: 1, entry_hi: 2 }],
  });
  it('시각 못 읽는 항목은 버리고 센다', () => {
    expect(r.dropped).toBe(2);
    expect(r.marks.map((m) => m.kind).sort()).toEqual(['alert', 'channel', 'episode', 'flow', 'lab', 'signal', 'stage', 'stage', 'turn']);
    expect(r.marks.every((m, i, a) => i === 0 || a[i - 1]!.t <= m.t)).toBe(true);
    expect(r.marks.find((m) => m.kind === 'episode')!.t1).toBe(toSec('2026-11-08 09:00'));
  });
  it('창 안/전/후 분류 + 봉 인덱스', () => {
    const c = C([1794160000, 1794160900, 1794161800, 1794164400]); // 15m, 1794162700·1794163600 빠짐
    const p = placeMarks(r.marks, c, 900);
    expect(p.before.map((m) => m.kind)).toContain('signal');
    expect(p.inWin.find((m) => m.kind === 'alert')!.idx).toBe(0);
    const st = p.inWin.find((m) => m.kind === 'stage' && m.t === 1794164098)!;
    expect(st.idx).toBe(-1); // 빠진 봉 자리: 창 안이지만 봉 없음
    expect(p.after.length).toBeGreaterThan(0);
  });
});
