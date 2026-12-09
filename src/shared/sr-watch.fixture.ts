/** 감시 기록 시험용 가짜 데이터 (실제 파일과 같은 모양). */
export const WATCH_NOW = Date.parse('2026-12-10T00:00:00Z');
const setup = (book: string, side = 'long') => ({ book, side, entries: [0.1501], sl: 0.140357, tp: 0.185051, rr: 3.587, zone_score: 60.4, eta: { entry: { med_h: 9 } }, dist_atr: 0.57 });
export const WATCH_DOC = (over: Record<string, unknown> = {}) => ({
  schema: 'sr_watch_status_v1', paper_only: true, generated_at_ms: WATCH_NOW - 3_600_000, generated_at_kst: '2026-12-10 08:15 KST',
  sr_file: 'sr_ranges_vpvr_mtf_20261210h.json', sr_age_h: 1.2, sr_stale: false, sr_max_age_h: 26,
  btc: { price: 50938.4, regime: -1, dist_pct: -32.84, label: '하락(200일선 아래)', gates: { v1: '필터 없음(롱·숏)', v3a: '관망', v4: '롱 금지·숏만', crime: '국면 필터 없음(숏만)', zzz: 'x' } },
  radar: { file: 'operation_tracker.json', age_h: 1.9, stale: false },
  counts: { 진입자리: 2, 근접: 1, 관망: 1 },
  rows: [
    { symbol: 'SOMIUSDT', base: 'SOMI', watched: true, price: 0.1561, state: '진입자리', reason: 'v1 롱 R:R 3.59', best: setup('v1'), setups: [setup('v1'), setup('v4'), setup('v4', 'short')], crime: { phase: null, flag: false } },
    { symbol: 'POWERUSDT', base: 'POWER', watched: false, price: 0.0872, state: '진입자리', reason: 'crime 숏 R:R 2.1', best: { ...setup('crime', 'short'), entries: [0.08748, 0.102674] }, setups: [], crime: { phase: '🔴 마크업 진행', flag: true } },
    { symbol: 'DOGEUSDT', base: 'DOGE', watched: false, price: 0.1, state: '근접', reason: '4H 하락 · 롱: 추세 불일치 · 숏: 존 1.0ATR, 가격 오면 진입자리', best: null, setups: [], crime: { phase: null, flag: false } },
    { symbol: 'ARIAUSDT', base: 'ARIA', watched: true, price: 0.2, trend: { t4: -1, t1: -1 }, nearest_zone_atr: 0.6, state: '관망', reason: '4H 하락', best: null, setups: [], crime: { phase: '🔵 블리드(출혈)', flag: false } },
    { symbol: 'bad row', base: 'x y', state: '관망' }, { nope: 1 },
  ],
  errors: [],
  virtual: {
    summary: { active: 2, open: 1, pending: 1, closed_filled: 1, expired: 0, wins: 1, total_R: 1.35 },
    open: [
      { symbol: 'SOMIUSDT', base: 'SOMI', side: 'long', books: ['v1'], status: 'open', created_kst: '2026-12-10 02:16 KST', expiry_kst: '2026-12-11 02:16 KST', entries: [0.1501], legs: ['filled'], avg_fill: 0.1501, sl: 0.14, tp1: null, tp: 0.185, tp1_done: false, realized_R: 0, hold_until_kst: '2026-12-12 03:00 KST' },
      { symbol: 'POWERUSDT', base: 'POWER', side: 'short', books: ['crime'], status: 'pending', created_kst: '2026-12-10 02:16 KST', expiry_kst: '2026-12-11 02:16 KST', entries: [0.08748, 0.102674], legs: ['pending', 'pending'], avg_fill: null, sl: 0.117867, tp1: 0.0857, tp: 0.0762, tp1_done: false, realized_R: 0 },
      { symbol: 'WEIRD', base: 'W', side: 'sideways', status: 'open' },
    ],
    closed: [{ symbol: 'AAAUSDT', base: 'AAA', side: 'long', books: ['v4'], status: 'tp', avg_fill: 1, exit: { status: 'tp', ts_kst: '2026-12-09 20:00 KST', px: 1.2, R: 1.35 } }, { base: 'BAD', side: 'long', exit: { status: 'mystery' } }],
  },
  recent_alerts: [{ ts_kst: '2026-12-10 02:16 KST', type: 'setup', delivered: true, text: '[PAPER] SOMI 롱 진입자리 · v1/v4 · 0.1501 / SL 0.14 / TP 0.185 · R:R 3.59 · 점수 60 · 진입 ~9h' }, { ts_kst: '2026-12-10 02:17 KST', delivered: false, text: '[PAPER] APE TP1 도달' }, { text: 5 }],
  ...over,
});

