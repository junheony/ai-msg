import { describe, expect, it } from 'vitest';
import { BOOK_STALE_MS, bookCiText, bookClusterWarning, bookLargestClusterText, buildEventsView, eventWarnings, idMatchRate, parseBooks, parseEventProposal, parseEventsFile, rankEvents } from './event-proposals';

const T = Date.parse('2026-12-07T16:00:00+09:00');
const NOW = T + 40 * 60_000;
// 계약 02c8938 의 EventProposal 모양 그대로 (테스트용 값)
const ev = (o: Record<string, unknown> = {}) => ({
  id: 'LDOUSDT:LONG:1796626800000', family: 'ev_e1a_btc_down_v1', familyVer: 1, kind: 'liq_flush', trigger: 'event', sym: 'LDOUSDT', dir: 'LONG', tf: '1h',
  prereg: { id: 'ev_e1a_btc_down_v1', sha256: 'aa11' }, createdAt: T, entry: 0.842, holdH: 72, exitRule: 'T+72h 5분 봉 시가', exitAt: T + 72 * 3_600_000, stop: null, status: 'triggered',
  triggerCtx: { trend: 'down', btcR4: -0.012, z1: -3.4, z4: -2.1, oi1: -0.03, oi4: -0.05, atrPct: 4.2 },
  score: { expNetPct: 3.58, lo95Pct: 1.89, maePctP80: -11.44, rr: 0.31, nHist: 1722, bucket: 'ev_e1a_btc_down_v1' }, reasons: ['하나', '둘', '셋'], verify: 'shadow', ...o,
});
const book = (id: string, o: Record<string, unknown> = {}) => ({ id, label: id, paperOnly: true, sha256: 'aa11', frozenKst: '2026-12-07 17:00 KST', state: 'collecting', stateText: '표본 수집 중', closed: 0, open: 0, meanNetPct: null, lo95Pct: null, hi95Pct: null, winRate: null, pnlUsd: null, gate: { rule: '규칙', checks: {} }, ok: true, lastRun: '2026-12-07 16:39 KST', lastRunMs: NOW - 60_000, error: null, universe: 375, histStats: { nHist: 1722, meanNetPct: 3.58, lo95Pct: 1.89, maeP80Pct: -11.44, winPct: 67, worstPct: -91.8, period: '2025-08~2026-11' }, ...o });
const statusFile = (o: Record<string, unknown> = {}) => ({ liqDip: book('liq_dip_buy_v1'), eventBooks: { books: { ev_e1a_btc_down_v1: book('ev_e1a_btc_down_v1'), ev_e2_cascade4h_v1: book('ev_e2_cascade4h_v1') }, errors: {}, updated: 'x' }, ...o });
const view = (events: unknown, status: unknown = statusFile(), preregSha: Record<string, string> = { ev_e1a_btc_down_v1: 'aa11' }) => buildEventsView({ events, fileAt: NOW - 60_000, status: [{ from: 'fusion/status.json', raw: status }], preregSha, now: NOW });

describe('수용 시험 1 — events.json 의 모든 이벤트가 타입에 맞게 파싱됨 (빈 목록도 정상)', () => {
  it('reads the contract shape field by field and keeps reasons verbatim', () => {
    const p = parseEventProposal(ev())!;
    expect(p).toMatchObject({ sym: 'LDOUSDT', dir: 'LONG', family: 'ev_e1a_btc_down_v1', entry: 0.842, holdH: 72, stopNone: true, status: 'triggered', verify: 'shadow', exitAt: T + 72 * 3_600_000 });
    expect(p.score).toEqual({ expNetPct: 3.58, lo95Pct: 1.89, maePctP80: -11.44, rr: 0.31, nHist: 1722, bucket: 'ev_e1a_btc_down_v1' });
    expect(p.triggerCtx).toMatchObject({ trend: 'down', btcR4: -0.012, z1: -3.4, oi4: -0.05, atrPct: 4.2 });
    expect(p.reasons).toEqual(['하나', '둘', '셋']);
  });
  it('an empty list is fine (ready, no events); a missing or wrong-shaped file is "missing" and is never made up', () => {
    expect(parseEventsFile({ updated: '2026-12-07 16:39 KST', schema: 's', events: [] })).toEqual({ updated: '2026-12-07 16:39 KST', schema: 's', events: [] });
    expect(view({ updated: 'u', schema: 's', events: [] }).state).toBe('ready');
    expect(view(null).state).toBe('missing'); expect(view('x').state).toBe('missing'); expect(view({ events: 'no' }).state).toBe('missing');
    expect(view(null).events).toEqual([]); expect(view(null).fileAt).toBeNull();
  });
  it('null score, missing result, unknown fields, bad types: parsed without throwing, nothing invented', () => {
    const p = parseEventProposal(ev({ score: null, triggerCtx: null, reasons: 'x', extra: { a: 1 }, entry: '1', status: 'weird' }))!;
    expect(p.score).toBeNull(); expect(p.triggerCtx).toBeNull(); expect(p.reasons).toEqual([]); expect(p.entry).toBeNull(); expect(p.status).toBe('unknown'); expect(p.result).toBeNull();
    expect(parseEventProposal(ev({ score: { rr: null, expNetPct: 1 } }))!.score!.rr).toBeNull();
    expect(parseEventProposal({ sym: 'X', dir: 'UP', family: 'f' })).toBeNull(); expect(parseEventProposal(null)).toBeNull();
  });
  it('closed trades carry result.netPct / fundingPct / btcPct as the file says', () => {
    const p = parseEventProposal(ev({ status: 'closed', result: { exit: 0.9, grossPct: 7, netPct: 6.84, fundingPct: -0.1, btcPct: 1.2, closedAt: T + 1 } }))!;
    expect(p.result).toEqual({ exit: 0.9, grossPct: 7, netPct: 6.84, fundingPct: -0.1, btcPct: 1.2, closedAt: T + 1 });
  });
  it('book summaries: liqDip first, then eventBooks.books; checks become booleans; histStats kept', () => {
    const b = parseBooks(statusFile({ liqDip: book('liq_dip_buy_v1', { gate: { rule: 'r', checks: { mean: true, boot: false } } }) }));
    expect(b.map((x) => x.id)).toEqual(['liq_dip_buy_v1', 'ev_e1a_btc_down_v1', 'ev_e2_cascade4h_v1']);
    expect(b[0]!.checks).toEqual([{ key: 'mean', ok: true }, { key: 'boot', ok: false }]); expect(b[1]!.hist!.worstPct).toBe(-91.8); expect(b[1]!.state).toBe('collecting');
    expect(parseBooks(null)).toEqual([]);
  });
});

describe('랭킹 §3 — verify → lo95Pct → rr → createdAt, 같은 id 는 한 번만', () => {
  it('orders by the contract and drops the duplicate id+family', () => {
    const mk = (id: string, verify: string, lo: number | null, rr: number | null, createdAt = T) => parseEventProposal(ev({ id, sym: id, verify, createdAt, score: { lo95Pct: lo, rr } }))!;
    const out = rankEvents([mk('B', 'shadow', 1, 1), mk('A', 'validated', -1, 0), mk('C', 'shadow', 2, 0), mk('D', 'failed', 9, 9), mk('E', 'shadow', 2, 3), mk('F', 'prereg', 5, 5), mk('G', 'shadow', 2, 3, T + 5), mk('B', 'shadow', 1, 1)]).map((r) => r.id);
    expect(out).toEqual(['A', 'G', 'E', 'C', 'B', 'F', 'D']);
  });
  it('the same id under two families (two books at once) shows once per book', () => {
    expect(rankEvents([parseEventProposal(ev())!, parseEventProposal(ev({ family: 'ev_e2_cascade4h_v1' }))!])).toHaveLength(2);
  });
});

describe('수용 시험 2 — id 일치율 ≥ 95% (MSG 자체 계산분이 있을 때)', () => {
  it('computes the match rate; nothing to compare = null (해당 없음)', () => {
    expect(idMatchRate([], [])).toBeNull();
    expect(idMatchRate(['a'], [])).toBe(0);
    const ids = Array.from({ length: 40 }, (_, i) => `S${i}:LONG:${i}`);
    expect(idMatchRate(ids, ids)).toBe(1);
    expect(idMatchRate(ids.slice(0, 39), ids)).toBeCloseTo(39 / 40);
    expect(idMatchRate(ids.slice(0, 39), ids)!).toBeGreaterThanOrEqual(0.95);
  });
});

describe('수용 시험 4 — 해시 불일치·ok:false·지연 시 경고', () => {
  it('hash differs from the frozen contentSha256 → warning on that card only; same hash → none; unknown truth → none', () => {
    const bad = view({ updated: 'u', schema: 's', events: [ev(), ev({ id: 'X:LONG:2', sym: 'X', prereg: { id: 'ev_e1a_btc_down_v1', sha256: 'ff00' } })] });
    const w = eventWarnings(bad, NOW);
    expect(w.hash['LDOUSDT:LONG:1796626800000|ev_e1a_btc_down_v1']).toBe(false); expect(w.hash['X:LONG:2|ev_e1a_btc_down_v1']).toBe(true);
    expect(eventWarnings(view({ updated: 'u', schema: 's', events: [ev({ prereg: { id: 'zzz', sha256: 'q' }, family: 'zzz' })] }, { }, {}), NOW).hash).toEqual({ 'LDOUSDT:LONG:1796626800000|zzz': false });
  });
  it('ok:false → 수집 중단; lastRunMs older than 15 min → 지연; file older than 15 min → 지연', () => {
    const v = view({ updated: 'u', schema: 's', events: [] }, statusFile({ liqDip: book('liq_dip_buy_v1', { ok: false, error: 'API 오류' }), eventBooks: { books: { ev_e1a_btc_down_v1: book('ev_e1a_btc_down_v1', { lastRunMs: NOW - BOOK_STALE_MS - 1 }), ev_e2_cascade4h_v1: book('ev_e2_cascade4h_v1', { lastRunMs: NOW - BOOK_STALE_MS + 60_000 }) } } }));
    const w = eventWarnings(v, NOW);
    expect(w.books['liq_dip_buy_v1']!.stopped).toBe(true); expect(w.books['ev_e1a_btc_down_v1']).toEqual({ stopped: false, late: true }); expect(w.books['ev_e2_cascade4h_v1']).toEqual({ stopped: false, late: false });
    expect(w.anyStopped).toBe(true); expect(w.anyLate).toBe(true);
    expect(eventWarnings({ ...v, fileAt: NOW - BOOK_STALE_MS - 1 }, NOW).fileStale).toBe(true); expect(eventWarnings(v, NOW).fileStale).toBe(false);
  });
});

describe('청산 급락 북: 한 시간 몰림 경고 · 표본 블록 부족 · 시간대 기준 평균', () => {
  const diag = { nClusters: 7, meanPerClusterPct: -11.2908, meanExLargestClusterPct: -14.5863, largestCluster: { T: 1, kst: '2026-12-05 08:00 KST', n: 276, meanNetPct: 8.482, sharePct: 97.87 } };
  const liq = (o: Record<string, unknown> = {}) => parseBooks(statusFile({ liqDip: book('liq_dip_buy_v1', { closed: 282, open: 13, meanNetPct: 7.9912, ...o }) }))[0]!;
  const f = (v: number) => `${v}%`;
  it('parses the cluster diagnosis and the upper bound; missing → null', () => {
    const b = liq({ hourClusterDiag: diag, lo95Pct: null, hi95Pct: null });
    expect(b.clusters).toEqual({ nClusters: 7, meanPerClusterPct: -11.2908, meanExLargestClusterPct: -14.5863, largest: { kst: '2026-12-05 08:00 KST', n: 276, sharePct: 97.87 } });
    expect(b.hi95Pct).toBeNull();
    expect(liq().clusters).toBeNull();
    expect(liq({ hourClusterDiag: { nClusters: 0, largestCluster: null } }).clusters!.largest).toBeNull();
  });
  it('warning is computed from the data (no fixed numbers), only when one hour holds ≥50%', () => {
    expect(bookClusterWarning(liq({ hourClusterDiag: diag }))).toBe('282건 중 276건이 12/05 08:00 한 시간에 진입해서, 사실상 사건 1개짜리 표본이에요');
    expect(bookClusterWarning(liq({ closed: null, hourClusterDiag: diag }))).toBe('282건 중 276건이 12/05 08:00 한 시간에 진입해서, 사실상 사건 1개짜리 표본이에요');
    const at = (n: number, closed: number) => bookClusterWarning(liq({ closed, hourClusterDiag: { ...diag, largestCluster: { ...diag.largestCluster, n, sharePct: (n / closed) * 100 } } }));
    expect(at(50, 100)).toContain('100건 중 50건'); expect(at(49, 100)).toBeNull(); expect(at(10, 100)).toBeNull();
    expect(bookClusterWarning(liq())).toBeNull(); expect(bookClusterWarning(liq({ hourClusterDiag: { nClusters: 0, largestCluster: null } }))).toBeNull();
  });
  it('largest cluster line: KST time, count and share', () => {
    expect(bookLargestClusterText(liq({ hourClusterDiag: diag }))).toBe('12/05 08:00 KST · 276건 (97.9%)');
    expect(bookLargestClusterText(liq())).toBeNull();
  });
  it('confidence interval: null or degenerate → 표본 블록 부족; a real range or an old file stays as is', () => {
    expect(bookCiText({ meanNetPct: 7.99, lo95Pct: null, hi95Pct: null }, f)).toEqual({ text: '표본 블록 부족', insufficient: true });
    expect(bookCiText({ meanNetPct: 7.99, lo95Pct: 7.99, hi95Pct: 7.99 }, f)).toEqual({ text: '표본 블록 부족', insufficient: true });
    expect(bookCiText({ meanNetPct: 2, lo95Pct: 0.5, hi95Pct: 3.5 }, f)).toEqual({ text: '95% 구간 0.5% ~ 3.5%', insufficient: false });
    expect(bookCiText({ meanNetPct: 2, lo95Pct: 0.5, hi95Pct: null }, f)).toEqual({ text: '하한 0.5%', insufficient: false });
    expect(bookCiText({ meanNetPct: null, lo95Pct: null, hi95Pct: null }, f)).toBeNull();
  });
});
