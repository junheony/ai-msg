import { describe, expect, it } from 'vitest';
import { WATCH_DOC, WATCH_NOW as NOW } from './sr-watch.fixture';
import { SR_WATCH_STALE_H, cleanWatch, plainWatchText, vposCounts, watchAgeH, watchIsStale } from './sr-watch';

describe('plainWatchText', () => {
  it('turns book names, SL/TP and R:R into plain Korean', () => {
    expect(plainWatchText('[PAPER] SOMI 롱 진입자리 · v1/v4 · 0.1501 / SL 0.14 / TP 0.185 · R:R 3.59 · 진입 ~9h')).toBe('SOMI 롱 진입자리 · 기준/하락장 · 0.1501 / 손절 0.14 / 목표 0.185 · 손익비 3.59 · 진입 ~9시간');
    expect(plainWatchText('4H 하락 · 롱: 추세 불일치')).toBe('4시간 하락 · 롱: 추세 불일치');
    expect(plainWatchText('EDEN 숏 · 목표 168h내 94% · 🔴')).toBe('EDEN 숏 · 목표 168시간내 94% ·');
    expect(plainWatchText(5)).toBe('');
  });
});

describe('cleanWatch', () => {
  it('keeps what the card shows, in plain Korean, and drops file names and schema', () => {
    const w = cleanWatch(WATCH_DOC())!;
    expect(w.rows.map((r) => r.base)).toEqual(['SOMI', 'POWER', 'DOGE', 'ARIA']);
    expect(w.rows[0]).toMatchObject({ watched: true, state: '진입자리', reason: '기준 롱 손익비 3.59' });
    expect(w.rows[0]!.setup).toMatchObject({ books: ['기준', '하락장'], side: 'long', entries: [0.1501], sl: 0.140357, tp: 0.185051, rr: 3.587, score: 60.4, entryEtaH: 9 });
    expect(w.rows[3]).toMatchObject({ symbol: 'ARIAUSDT', trend: 'down', zoneAtr: 0.6, crimePhase: '블리드(출혈)' });
    expect(w.rows[1]).toMatchObject({ crimeFlag: true, crimePhase: '마크업 진행' });
    expect(w.rows[1]!.setup!.entries).toEqual([0.08748, 0.102674]);
    expect(w.btc).toMatchObject({ regime: 'down', label: '하락(200일선 아래)', distPct: -32.84 });
    expect(w.btc.gates.map((g) => g.book)).toEqual(['기준', '병렬', '하락장', '크라임']);
    expect(w.counts).toEqual({ entry: 2, near: 1, wait: 1 });
    const text = JSON.stringify(w);
    expect(text).not.toMatch(/sr_ranges|operation_tracker|sr_watch_status|\.json|\.md|\bv1\b|\bv4\b|\bSL\b|\bTP\b|PAPER/);
  });
  it('virtual positions: drops malformed rows, counts legs, maps exits', () => {
    const w = cleanWatch(WATCH_DOC())!;
    expect(w.virtual.open.map((p) => p.base)).toEqual(['SOMI', 'POWER']);
    expect(w.virtual.open[1]).toMatchObject({ status: 'pending', legsTotal: 2, legsFilled: 0, tp1: 0.0857 });
    expect(w.virtual.closed).toEqual([{ base: 'AAA', side: 'long', books: ['하락장'], status: 'tp', r: 1.35, netR: null, dup: false, atKst: '2026-12-09 20:00 KST', avgFill: 1, px: 1.2 }]);
    expect(w.virtual.summary).toMatchObject({ active: 2, wins: 1, totalR: 1.35 });
  });
  it('alerts: plain text, undelivered kept, junk dropped', () => {
    const w = cleanWatch(WATCH_DOC())!;
    expect(w.alerts).toHaveLength(2);
    expect(w.alerts[0]!.text).toContain('기준/하락장');
    expect(w.alerts[1]).toMatchObject({ text: 'APE 목표1 도달', delivered: false });
  });
  it('returns null for anything it does not recognize', () => {
    expect(cleanWatch(null)).toBeNull();
    expect(cleanWatch({ schema: 'other', rows: [] })).toBeNull();
    expect(cleanWatch({ schema: 'sr_watch_status_v1' })).toBeNull();
    expect(cleanWatch('x')).toBeNull();
  });
  it('stale after 2 hours (or when the time is unknown)', () => {
    const w = cleanWatch(WATCH_DOC())!;
    expect(SR_WATCH_STALE_H).toBe(2);
    expect(watchAgeH(w, NOW)).toBeCloseTo(1, 5);
    expect(watchIsStale(w, NOW)).toBe(false);
    expect(watchIsStale(w, NOW + 1.5 * 3_600_000)).toBe(true);
    expect(watchIsStale({ generatedAtMs: null }, NOW)).toBe(true);
  });
});

describe('수수료 뺀 R · 중복 제외 (2026-12-10)', () => {
  const pos = (over: Record<string, unknown>) => ({ symbol: 'EDENUSDT', base: 'EDEN', side: 'long', books: ['v1'], status: 'open', entries: [1], legs: ['filled'], avg_fill: 1, sl: 0.9, tp: 1.2, realized_R: 0, ...over });
  const doc = () => WATCH_DOC({
    virtual: {
      summary: { active: 3, open: 2, pending: 1, closed_filled: 1, expired: 0, wins: 0, total_R: -1.017, total_net_R: -1.2, dups_active: 2, dups_closed: 0 },
      open: [pos({ net_R: -0.18 }), pos({ dup_of: 'abc', net_R: -0.18 }), pos({ status: 'pending', legs: ['pending'], avg_fill: null, dup_of: 'abc' })],
      closed: [{ symbol: 'AAAUSDT', base: 'AAA', side: 'long', books: ['v4'], status: 'sl', net_R: -1.1, dup_of: 'zz', avg_fill: 1, exit: { status: 'sl', ts_kst: '2026-12-09 20:00 KST', px: 0.9, R: -1.0 } }],
    },
  });
  it('reads net R, the net total and the duplicate flag; ids never reach the view', () => {
    const v = cleanWatch(doc())!.virtual;
    expect(v.summary).toMatchObject({ totalR: -1.017, totalNetR: -1.2, dupsActive: 2 });
    expect(v.open.map((p) => [p.netR, p.dup])).toEqual([[-0.18, false], [-0.18, true], [null, true]]);
    expect(v.closed[0]).toMatchObject({ r: -1, netR: -1.1, dup: true });
    expect(JSON.stringify(v)).not.toContain('abc');
  });
  it('active count leaves out duplicates (summary value first, then the flagged rows)', () => {
    expect(vposCounts(cleanWatch(doc())!.virtual)).toEqual({ active: 1, open: 1, pending: 0, dups: 2 });
    const noSummaryDups = cleanWatch(WATCH_DOC({ virtual: { ...doc().virtual, summary: { active: 3, open: 2, pending: 1, closed_filled: 0, expired: 0, wins: 0, total_R: 0 } } }))!.virtual;
    expect(noSummaryDups.summary.dupsActive).toBeNull();
    expect(vposCounts(noSummaryDups)).toEqual({ active: 1, open: 1, pending: 0, dups: 2 });
  });
  it('old files without the new fields give the same counts as before', () => {
    const v = cleanWatch(WATCH_DOC())!.virtual;
    expect(v.summary).toMatchObject({ totalNetR: null, dupsActive: null });
    expect(v.open.every((p) => p.netR === null && !p.dup)).toBe(true);
    expect(vposCounts(v)).toEqual({ active: 2, open: 1, pending: 1, dups: 0 });
  });
});
