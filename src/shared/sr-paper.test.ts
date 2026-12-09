import { describe, expect, it } from 'vitest';
import { buildBook, cleanLoopBooks, cleanLoopStatus, cleanResearch, cleanRunNote, dayOfKst, groupProposals, kstDay, loopBackupLine, loopStageMap, newestSnapshot, snapshotAgeH, SR_LOOP_BACKUP_AFTER_H, type RawProposal, type RawResult } from './sr-paper';

const NOW = Date.parse('2026-12-04T12:00:00Z'); // 12/04 21:00 KST
const meta = { label: '기준 북', rule: '규칙' };
const prop = (id: string, symbol: string, side: string, ts: string, ms: number): RawProposal => ({ id, symbol, side, entry: 1, sl: 0.9, tp: 1.2, rr: 2, ts_kst: ts, ts_ms: ms });

describe('buildBook', () => {
  const props = [
    prop('a', 'AAAUSDT', 'long', '2026-12-02 01:24 KST', 1), prop('b', 'BBBUSDT', 'short', '2026-12-02 01:24 KST', 2),
    prop('c', 'CCCUSDT', 'long', '2026-12-03 09:18 KST', 3), prop('d', 'DDDUSDT', 'short', '2026-12-04 09:00 KST', 4),
  ];
  const results: RawResult[] = [
    { id: 'a', status: 'sl', net_R: -1.02, exit_ts: 10, resolved_kst: '2026-12-03 09:18 KST' },
    { id: 'b', status: 'expired' },
    { id: 'c', status: 'tp', net_R: 1.5, exit_ts: 20, resolved_kst: '2026-12-04 09:14 KST' },
  ];
  it('counts only filled trades in the stats, keeps expired and open apart', () => {
    const b = buildBook('v1', meta, props, results, NOW);
    expect(b).toMatchObject({ book: 'v1', journal: true, proposals: 4, filled: 2, expired: 1, pending: 1, wins: 1, losses: 1, winPct: 50, sumR: 0.48, meanR: 0.24, bestR: 1.5, worstR: -1.02, target: 100 });
    expect(b.last).toMatchObject({ symbol: 'CCCUSDT', state: 'tp', netR: 1.5 });
  });
  it('shows today\'s proposals when there are some, else the latest day', () => {
    const today = buildBook('v1', meta, props, results, NOW);
    expect(today).toMatchObject({ shownDay: '2026-12-04', shownIsToday: true });
    expect(today.shown.map((p) => p.symbol)).toEqual(['DDDUSDT']);
    const later = buildBook('v1', meta, props.slice(0, 3), results, NOW);
    expect(later).toMatchObject({ shownDay: '2026-12-03', shownIsToday: false });
  });
  it('a book with no journal is empty, not zero-percent', () => {
    const b = buildBook('v3a', meta, null, null, NOW);
    expect(b).toMatchObject({ journal: false, proposals: 0, filled: 0, winPct: null, meanR: null, sumR: null, shownDay: null, shown: [] });
  });
  it('ignores rows without id, symbol or side, and a net_R that is not a number', () => {
    const b = buildBook('v1', meta, [{ id: 'x', symbol: 'XUSDT', side: 'sideways' }, { symbol: 'YUSDT', side: 'long' }, prop('z', 'ZUSDT', 'long', '2026-12-04 09:00 KST', 5)], [{ id: 'z', status: 'sl', net_R: 'bad' }], NOW);
    expect(b.proposals).toBe(1);
    expect(b.filled).toBe(0);
  });
});

describe('time helpers', () => {
  it('reads the KST day from a KST stamp and from epoch ms', () => {
    expect(dayOfKst('2026-12-04 09:14 KST')).toBe('2026-12-04');
    expect(dayOfKst('garbage')).toBeNull();
    expect(kstDay(Date.parse('2026-12-03T16:00:00Z'))).toBe('2026-12-04');
  });
  it('snapshot age and the newest of two snapshots', () => {
    const ops = { name: 'o', createdAt: '2026-12-02T13:07:00Z', fromFile: true };
    const loop = { name: 'l', createdAt: '2026-12-04T11:44:00Z', fromFile: true };
    expect(snapshotAgeH(ops, NOW)).toBeCloseTo(46.9, 0);
    expect(snapshotAgeH(null, NOW)).toBeNull();
    expect(newestSnapshot({ snapshots: { ops, loop } })).toMatchObject({ from: 'loop' });
    expect(newestSnapshot({ snapshots: { ops, loop: null } })).toMatchObject({ from: 'ops' });
    expect(newestSnapshot({ snapshots: { ops: null, loop: null } })).toBeNull();
    expect(newestSnapshot({ snapshots: { ops: { name: 'o', createdAt: 'nope', fromFile: false }, loop } })).toMatchObject({ from: 'loop' });
  });
});

describe('cleanResearch', () => {
  it('keeps the verdict and the variants, drops what is not a shape', () => {
    const r = cleanResearch({ verdict: '통과한 전략 없음', test_opens: 10, variants: [{ name: 'v4', mean_r: 0.12, n: 406, ci_low: -0.01, ci_high: 0.238, passed: false }, { nope: 1 }, 'x'], extra: 'dropped' });
    expect(r).toMatchObject({ verdict: '통과한 전략 없음', testOpens: 10, variants: [{ name: 'v4', meanR: 0.12, n: 406, ciLow: -0.01, ciHigh: 0.238, passed: false }] });
    expect(r!.variants).toHaveLength(1);
    expect(cleanResearch({ no: 'verdict' })).toBeNull();
    expect(cleanResearch('x')).toBeNull();
  });
});

describe('v4 / crime proposals: score, eta, expiry, 2-split group', () => {
  const te = (entry: number | null, tp: number | null, sl: number | null) => ({ model: 'x', entry: { med_h: entry, n: 498 }, tp: { med_h: tp }, sl: { med_h: sl } });
  const leg = (n: number, entry: number): RawProposal => ({
    id: `g1-${n}`, symbol: 'FIGHTUSDT', side: 'short', entry, sl: 0.0289, tp: 0.0209, rr: 0.66 * n, ts_kst: '2026-12-04 09:27 KST', ts_ms: 10 - n,
    zone_score: 61.2, time_est: te(n === 1 ? 2 : 8, 25, 35), fill_expiry_kst: '12/05 09:27 KST', hold_expiry_max_kst: '12/11 09:27 KST', group: 'g1', leg: n, n_legs: 2,
  });
  const single: RawProposal = { id: 's1', symbol: 'FETUSDT', side: 'short', entry: 0.0999, sl: 0.11, tp: 0.0799, rr: 2, ts_kst: '2026-12-04 09:00 KST', ts_ms: 20, zone_score: 55.5, time_est: te(72, null, null) };
  const b = buildBook('crime', { label: '크라임×SR 북', rule: 'r' }, [leg(2, 0.0252), leg(1, 0.0241), single], null, NOW);
  it('reads the zone score, the three expected times (null stays null), expiry and group fields', () => {
    const s1 = b.shown.find((p) => p.id === 's1')!;
    expect(s1).toMatchObject({ score: 55.5, eta: { entryMedH: 72, tpMedH: null, slMedH: null }, group: null, leg: null, fillExpiryKst: null });
    const l1 = b.shown.find((p) => p.id === 'g1-1')!;
    expect(l1).toMatchObject({ score: 61.2, eta: { entryMedH: 2, tpMedH: 25, slMedH: 35 }, fillExpiryKst: '12/05 09:27 KST', holdExpiryKst: '12/11 09:27 KST', group: 'g1', leg: 1, nLegs: 2 });
  });
  it('v1-style rows with no score or time estimate stay null (no crash)', () => {
    const v1 = buildBook('v1', meta, [prop('a', 'AAAUSDT', 'long', '2026-12-04 09:00 KST', 1)], null, NOW);
    expect(v1.shown[0]).toMatchObject({ score: null, eta: null, group: null, fillExpiryKst: null });
  });
  it('statistics count each leg; the group count is how many 2-splits there are', () => {
    const done = buildBook('crime', meta, [leg(1, 0.0241), leg(2, 0.0252)], [{ id: 'g1-1', status: 'tp', net_R: 0.6, exit_ts: 1, resolved_kst: 'x' }, { id: 'g1-2', status: 'sl', net_R: -1, exit_ts: 2, resolved_kst: 'y' }], NOW);
    expect(done).toMatchObject({ proposals: 2, filled: 2, groups: 1, sumR: -0.4 });
  });
  it('groupProposals puts the legs of one group on one row, ordered by leg, singles on their own row', () => {
    const rows = groupProposals(b.shown);
    expect(rows.map((r) => r.legs.length).sort()).toEqual([1, 2]);
    expect(rows.find((r) => r.legs.length === 2)!.legs.map((l) => l.leg)).toEqual([1, 2]);
  });
});

describe('cleanRunNote', () => {
  it('keeps the reason, drops pieces that name data files or paths', () => {
    expect(cleanRunNote('SR sr_ranges_vpvr_mtf_20261208h.json (1.3h 전 생성) · BTC 일봉 종가 47,394 < 200일 이평 70,580 → 관망 (v3a, 하락 국면)')).toBe('BTC 일봉 종가 47,394 < 200일 이평 70,580 → 관망 (v3a, 하락 국면)');
    expect(cleanRunNote('레이더 operation_tracker.json 2026-12-08 · 추적 31종 · 열린 아이디어 0/4 · 보드 crime_board.json 08:25')).toBe('추적 31종 · 열린 아이디어 0/4');
    expect(cleanRunNote('/home/x/y.txt')).toBeNull();
    expect(cleanRunNote(undefined)).toBeNull();
  });
});

describe('loop status and loop books', () => {
  const doc = {
    schema: 'sr_loop_status_v1', generated_ms: Date.parse('2026-12-08T07:26:00Z'), paper_only: true,
    books: [{ book: 'v1', stage: 'control' }, { book: 'v4', stage: 'parallel' }, { book: 'v9', stage: 'bogus' }, { book: '../x', stage: 'control' }],
    cause_labels: { counter_trend: '추세·국면 역행' },
    top_cause: { book: 'v1', cause: 'counter_trend', cause_ko: '추세·국면 역행', n: 3, sum_R: -3.0462 },
    candidate: { candidate_id: 'abc', week: '2026-W50', base_book: 'v1', cause: 'counter_trend', change: { from: null, path: 'trend.btc_sma200', value: 'block_longs_below' }, prereg: 'loop/prereg/abc.json', verdict: 'fail', reason: '학습 게이트 탈락', new_book: null, tested_kst: '2026-12-08 16:28 KST' },
    gate: { train_base: { mean_R: 0.461, n: 36 }, train_cand: { mean_R: 0.547, n: 21 }, train_gate: false, eval_base: null, eval_cand: null, eval_ci: null, ci_unit: null, alpha: null },
    active_loop_books: ['v5', '../bad'], history: [{ week: '2026-W50', base_book: 'v1', change: { path: 'a.b', from: 1, value: 2 }, verdict: 'fail', reason: 'r' }],
    next_step: '다음 주 월요일: 다음 원인/옵션으로 사전등록 → 검증',
  };
  it('cleans the loop status to the screen shape without file names or ids', () => {
    const s = cleanLoopStatus(doc)!;
    expect(s.generatedAt).toBe('2026-12-08T07:26:00.000Z');
    expect(s.topCause).toEqual({ book: 'v1', cause: '추세·국면 역행', n: 3, sumR: -3.0462 });
    expect(s.candidate).toMatchObject({ week: '2026-W50', baseBook: 'v1', cause: '추세·국면 역행', change: 'trend.btc_sma200: 없음 → block_longs_below', verdict: 'fail', newBook: null });
    expect(s.gate).toMatchObject({ trainBase: { n: 36, meanR: 0.461 }, trainCand: { n: 21, meanR: 0.547 }, trainPassed: false, evalBase: null, evalCiLow: null });
    expect(s.activeBooks).toEqual(['v5']);
    expect(s.history[0]).toMatchObject({ change: 'a.b: 1 → 2', verdict: 'fail' });
    expect(JSON.stringify(s)).not.toMatch(/prereg|candidate_id|abc\.json/);
  });
  it('reads the eval interval when the eval window was opened', () => {
    const s = cleanLoopStatus({ ...doc, gate: { ...doc.gate, train_gate: true, eval_base: { mean_R: 0.1, n: 40 }, eval_cand: { mean_R: 0.3, n: 31 }, eval_ci: [-0.05, 0.4], ci_unit: '주', alpha: 0.05 } })!;
    expect(s.gate).toMatchObject({ trainPassed: true, evalCiLow: -0.05, evalCiHigh: 0.4, ciUnit: '주', alpha: 0.05 });
  });
  it('a different schema, a non-object or garbage gives null — never throws', () => {
    expect(cleanLoopStatus({ schema: 'other' })).toBeNull(); expect(cleanLoopStatus(null)).toBeNull(); expect(cleanLoopStatus('x')).toBeNull(); expect(cleanLoopStatus([])).toBeNull();
    expect(cleanLoopStatus({ schema: 'sr_loop_status_v1', candidate: 5, gate: 'x', history: 'y', books: 3 })).toMatchObject({ candidate: null, gate: null, history: [], topCause: null, activeBooks: [] });
  });
  it('stage map keeps only valid names and stages', () => { expect(loopStageMap(doc)).toEqual({ v1: 'control', v4: 'parallel' }); expect(loopStageMap(null)).toEqual({}); });
  it('loop books: only forward_trial / forward_pass, valid names, fixed books never overridden', () => {
    const reg = { books: {
      v5: { kind: 'sr', stage: 'forward_trial', base: 'v1', change: { path: 'trend.x', from: 'a', value: 'b' } },
      crime2: { kind: 'crime', stage: 'forward_pass', base: 'crime' },
      v6: { kind: 'sr', stage: 'retired' }, v4: { kind: 'sr', stage: 'forward_trial' }, '../evil': { kind: 'sr', stage: 'forward_trial' }, 'V7': { stage: 'forward_trial' },
    } };
    expect(cleanLoopBooks(reg)).toEqual([
      { id: 'crime2', kind: 'crime', stage: 'forward_pass', base: 'crime', change: null },
      { id: 'v5', kind: 'sr', stage: 'forward_trial', base: 'v1', change: 'trend.x: a → b' },
    ]);
    expect(cleanLoopBooks({ books: {} })).toEqual([]); expect(cleanLoopBooks(null)).toEqual([]);
  });
});

describe('loopBackupLine', () => {
  it('says the backup is idle while the live SR is fresh, and in use once the live SR is stale past 26 h', () => {
    expect(SR_LOOP_BACKUP_AFTER_H).toBe(26);
    expect(loopBackupLine(2, '12/04')).toMatchObject({ kind: 'idle', tone: 'neutral' });
    expect(loopBackupLine(26, '12/04').kind).toBe('idle');
    expect(loopBackupLine(27, '12/04')).toMatchObject({ kind: 'using', tone: 'bad', text: '운영 SR이 27시간째 끊겨서 예비 파일(12/04)로 제안 중' });
    expect(loopBackupLine(null, '12/04').tone).toBe('bad');
    expect(loopBackupLine(2, null)).toMatchObject({ kind: 'none', tone: 'neutral' });
    expect(loopBackupLine(40, null).tone).toBe('bad');
  });
});
