/** 전 북 기록 시험용 가짜 데이터 (실제 파일과 같은 모양). */
export const BOOKS_NOW = Date.parse('2026-12-10T00:00:00Z');
const open = (sym: string, side: string) => ({ id: 'x', symbol: sym, side, entry: 61.32, sl: 64.565, tp: 54.83, rr: 2.0, proposed_kst: '2026-12-07 09:20 KST', fill_expiry_kst: '12/08 09:20 KST', state: '미결(다음 일일 판정)' });
export const BOOKS_DOC = (over: Record<string, unknown> = {}) => ({
  schema: 'sr_paper_books_v1', schema_version: 1, paper_only: true, badge: 'PAPER ONLY',
  generated_ms: BOOKS_NOW - 3_600_000, generated_kst: '2026-12-10 08:00 KST', stale_after_h: 26,
  btc: { close_1d: 47306.5, sma200: 70438.5405, regime: -1, label: '하락(200일선 아래)', gates: { v1: 'x' } },
  files: { spec: 'reviews/paper_books_spec.md' },
  books: [
    { book: 'v1', label_ko: 'v1 컨트롤', kind: 'sr', stage: 'control', desc_ko: '손절 0.5ATR', proposals: 14, filled: 8, wins: 3, losses: 5, win_rate: 0.375, sum_R: 1.365, mean_R: 0.1706, expired: 2, open_n: 4, thin_sample: true,
      open: [open('SOLUSDT', 'short'), open('BAD', 'sideways')], last_closed: [{ symbol: 'LITUSDT', side: 'short', status: 'time', net_R: 0.784, exit_kst: '2026-12-07 14:14 KST' }, { symbol: 'X', status: 'weird' }],
      causes: [{ cause: 'counter_trend', cause_ko: '추세·국면 역행', n: 3, sum_R: -3.047 }, { cause: 'a', cause_ko: '손절 너무 좁음', n: 1, sum_R: -1.02 }, { cause: 'b', cause_ko: '보유기간 만료(손실)', n: 1, sum_R: -0.132 }, { cause: 'c', cause_ko: '넷째', n: 1, sum_R: 1 }] },
    { book: 'v3a', label_ko: 'v3a (BTC 200일선 아래 관망)', proposals: 0, filled: 0, wins: 0, losses: 0, win_rate: null, sum_R: null, mean_R: null, expired: 0, open_n: 0, thin_sample: true, open: [], last_closed: [], causes: [] },
    { book: 'v4', label_ko: 'v4 (하락장 롱 금지·손절 1.5ATR)', proposals: 3, filled: 0, wins: 0, losses: 0, win_rate: null, sum_R: null, mean_R: null, expired: 1, open_n: 2, thin_sample: true, open: [], last_closed: [], causes: [{ cause: 'no_fill', cause_ko: '미체결 만료', n: 1, sum_R: 0 }] },
    { book: 'crime', label_ko: '크라임 숏 (🔴/🟠 분할 숏)', proposals: 8, filled: 3, wins: 1, losses: 2, win_rate: 0.3333, sum_R: -1.684, mean_R: -0.5613, expired: 0, open_n: 5, thin_sample: true, open: [], last_closed: [], causes: [] },
    { book: 'v9', label_ko: '루프 북 v9 (전진 시험)', proposals: 40, filled: 31, wins: 20, losses: 11, win_rate: 0.645, sum_R: 4.2, mean_R: 0.135, expired: 1, open_n: 0, thin_sample: false, open: [], last_closed: [], causes: [] },
    { nope: 1 },
  ],
  watcher: { generated_kst: '2026-12-10 05:15 KST', summary: { active: 23, open: 6, pending: 17, closed_filled: 1, expired: 0, wins: 0, total_R: -0.017 }, win_rate: 0.0, mean_R: -0.0171, open: [{ symbol: 'SOMIUSDT' }], closed: [] },
  loop: { top_cause: { cause_ko: 'x' }, next_step: 'telegram chat 123' },
  changelog: [
    { date_kst: '2026-12-10', book: 'watch', kind: 'book', change_ko: '시간별 감시기 + 가상 지정가 추적 시작 (1틱 체결, TP1 절반 익절→본절, 만료)', why_ko: '오너 OK 12/10 02:04', commit: '6fda40b' },
    { date_kst: '2026-12-09', book: 'v4', kind: 'rule', change_ko: 'v4 손절 1.5ATR', why_ko: '' },
    ...Array.from({ length: 6 }, (_, i) => ({ date_kst: `2026-12-0${i + 1}`, book: 'v1', change_ko: `변경 ${i}`, why_ko: '이유' })),
  ],
  ...over,
});
