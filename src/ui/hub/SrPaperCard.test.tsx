// @vitest-environment jsdom
/** 트레이딩 요약 「SR · 켈리 페이퍼」: 낡은 데이터는 말로 경고하고, 북은 체결 건 기준으로만 말하고, 읽기 전용이다. */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { SrPaperCard, etaLine, fmtAge, fmtEtaH, fmtPct, fmtPx, fmtR, fmtStamp, snapVerdict, srPaperHealth } from './SrPaperCard';
import { buildBook, type RawProposal, type SrLoopStatus, type SrPaperView } from '../../shared/sr-paper';

afterEach(cleanup);
const NOW = Date.parse('2026-12-04T12:00:00Z'); // 12/04 21:00 KST
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const P = (id: string, sym: string, ts: string, ms: number) => ({ id, symbol: sym, side: 'long', entry: 0.02257, sl: 0.0193, tp: 0.028965, rr: 1.957, ts_kst: ts, ts_ms: ms });
const v1 = () => buildBook('v1', { label: '기준 북 v1 (비교용)', rule: '손절 0.5ATR' }, [P('a', 'AAAUSDT', '2026-12-03 09:18 KST', 1), P('b', 'BBBUSDT', '2026-12-04 09:14 KST', 2)], [{ id: 'a', status: 'sl', net_R: -1.0115, exit_ts: 3, resolved_kst: '2026-12-04 09:14 KST' }], NOW);
const v3 = () => ({ ...buildBook('v3a', { label: '병렬 북 v3a (전진만)', rule: '손절 1.5ATR' }, null, null, NOW), runNote: 'BTC 일봉이 200일선 아래 → 관망' });
const view = (o: Partial<SrPaperView> = {}): SrPaperView => ({
  generatedAt: new Date(NOW).toISOString(),
  snapshots: { ops: { name: 'o', createdAt: hoursAgo(0.6), fromFile: true }, loop: { name: 'l', createdAt: hoursAgo(2), fromFile: true } },
  maxAgeH: 30, books: [v1(), v3()], notes: [], loop: null,
  research: { updated: '2026-12-04 21:00', testOpens: 10, verdict: '통과한 SR 전략은 아직 없어요', nextStep: 'v3a 100건 대기', variants: [{ name: 'v4 겹침 존', meanR: 0.12, n: 406, ciLow: -0.01, ciHigh: 0.238, passed: false, note: null }] },
  ...o,
});

describe('number and time shapes', () => {
  it('R, percent, price, age and stamp each have one shape', () => {
    expect(fmtR(0.1204)).toBe('+0.12R'); expect(fmtR(-1.0115)).toBe('−1.01R'); expect(fmtR(0)).toBe('0.00R'); expect(fmtR(null)).toBe('—');
    expect(fmtPct(47.4)).toBe('47%'); expect(fmtPct(null)).toBe('—');
    expect(fmtPx(77257.64)).toBe('77,257.6'); expect(fmtPx(2.8909)).toBe('2.8909'); expect(fmtPx(0.006623)).toBe('0.006623'); expect(fmtPx(null)).toBe('—');
    expect(fmtAge(0.2)).toBe('12분 전'); expect(fmtAge(5)).toBe('5시간 전'); expect(fmtAge(47.9)).toBe('2일 전'); expect(fmtAge(null)).toBe('나이 모름');
    expect(fmtStamp('2026-12-04T11:44:08Z')).toBe('12/04 20:44');
  });
  it('snapshot verdict: 3h fine, under the limit 오래됨, past it 낡음', () => {
    expect(snapVerdict(1, 30)).toEqual({ tone: 'ok', word: '정상' });
    expect(snapVerdict(10, 30)).toEqual({ tone: 'warn', word: '오래됨' });
    expect(snapVerdict(35, 30)).toEqual({ tone: 'bad', word: '낡음' });
    expect(snapVerdict(null, 30)).toEqual({ tone: 'off', word: '없음' });
  });
});

describe('srPaperHealth', () => {
  it('fresh → 정상, no warnings', () => { expect(srPaperHealth(view(), NOW)).toMatchObject({ state: '정상', tone: 'ok', warnings: [] }); });
  it('ops stale but the loop\'s own snapshot fresh → 운영 SR 낡음 (bad), and says the loop keeps going', () => {
    const h = srPaperHealth(view({ snapshots: { ops: { name: 'o', createdAt: hoursAgo(35), fromFile: true }, loop: { name: 'l', createdAt: hoursAgo(1), fromFile: true } } }), NOW);
    expect(h).toMatchObject({ state: '운영 SR 낡음', tone: 'bad' });
    expect(h.warnings.map((w) => w.text).join(' ')).toMatch(/운영 SR은 35시간 전 값/);
    expect(h.warnings.map((w) => w.text).join(' ')).toMatch(/자체 스냅샷/);
  });
  it('every snapshot past the limit → 제안 멈춤', () => {
    const old = { name: 'o', createdAt: hoursAgo(35), fromFile: true };
    const h = srPaperHealth(view({ snapshots: { ops: old, loop: null } }), NOW);
    expect(h.state).toBe('제안 멈춤');
    expect(h.warnings[0]!.text).toMatch(/새 제안이 멈춰/);
  });
  it('no snapshot at all → 제안 멈춤', () => { expect(srPaperHealth(view({ snapshots: { ops: null, loop: null } }), NOW).state).toBe('제안 멈춤'); });
});

describe('SrPaperCard', () => {
  it('first load keeps the place, a failed read says so in one line', () => {
    render(<SrPaperCard view={undefined} now={NOW} />);
    expect(screen.getByTestId('sr-paper').getAttribute('aria-busy')).toBe('true');
    cleanup();
    render(<SrPaperCard view={null} now={NOW} />);
    expect(screen.getByText('페이퍼 기록을 읽지 못했어요. 잠시 뒤 다시 확인해요.')).toBeTruthy();
    expect(screen.getByTestId('sr-paper').textContent).toContain('모의 거래만');
  });
  it('fresh data: PAPER 배지, 두 스냅샷 줄, 두 북, 제안, 연구 상태', () => {
    render(<SrPaperCard view={view()} now={NOW} />);
    const card = screen.getByTestId('sr-paper');
    expect(within(card).getByTestId('sp-paper-only').textContent).toBe('모의 거래만');
    expect(within(card).queryByTestId('sp-warn')).toBeNull();
    expect(within(card).getByTestId('sp-snap-운영 SR').textContent).toContain('36분 전');
    expect(within(card).getByTestId('sp-snap-루프 자체').textContent).toContain('예비 파일 · 지금은 안 씀');
    const b1 = within(card).getByTestId('sp-book-v1');
    expect(b1.textContent).toContain('체결 건 / 목표 100건');
    expect(b1.textContent).toContain('−1.01R');
    expect(within(card).getByTestId('sp-book-v1-few').textContent).toContain('표본 부족');
    expect(within(card).getByTestId('sp-book-v3a-empty').textContent).toContain('200일선');
    expect(within(card).getByTestId('sp-props-v1').textContent).toContain('오늘 제안 (12/04)');
    expect(within(card).getByTestId('sp-research').textContent).toContain('열람 10회');
  });
  it('stale ops: a visible warning (role=alert) and the 낡음 word on that row only', () => {
    render(<SrPaperCard view={view({ snapshots: { ops: { name: 'o', createdAt: hoursAgo(50), fromFile: true }, loop: { name: 'l', createdAt: hoursAgo(1), fromFile: true } } })} now={NOW} />);
    const warns = screen.getAllByTestId('sp-warn');
    expect(warns[0]!.getAttribute('role')).toBe('alert');
    expect(warns[0]!.textContent).toMatch(/2일 전 값/);
    expect(screen.getByTestId('sp-snap-운영 SR').textContent).toContain('낡음');
    expect(screen.getByTestId('sp-snap-루프 자체').textContent).toContain('예비 파일(12/04)로 제안 중');
  });
  it('a read note from the server is shown, not hidden', () => {
    render(<SrPaperCard view={view({ notes: ['v1 결과 기록을 읽지 못했어요'] })} now={NOW} />);
    expect(screen.getByTestId('sp-notes').textContent).toContain('v1 결과 기록을 읽지 못했어요');
  });
  it('read-only: no button, form, input or link; and no English state words', () => {
    const { container } = render(<SrPaperCard view={view()} now={NOW} />);
    expect(container.querySelectorAll('button, form, input, select, textarea, a[href]').length).toBe(0);
    expect(container.textContent).not.toMatch(/stale|forward|pending|expired|PAPER ONLY|LIVE/);
  });
});

describe('v4 · crime · loop books and the 자가개선 루프 section', () => {
  const te = (e: number | null, t: number | null, s: number | null) => ({ entry: { med_h: e }, tp: { med_h: t }, sl: { med_h: s } });
  const raw = (id: string, sym: string, extra: Partial<RawProposal> = {}): RawProposal => ({ id, symbol: sym, side: 'short', entry: 0.0999, sl: 0.11, tp: 0.0799, rr: 2, ts_kst: '2026-12-04 09:27 KST', ts_ms: 5, ...extra });
  const v4 = () => ({ ...buildBook('v4', { label: '병렬 북 v4 (하락장 롱 금지)', rule: '손절 1.5ATR' }, [raw('x', 'FETUSDT', { zone_score: 44.4, time_est: te(0, 30, 5), fill_expiry_kst: '12/05 09:25 KST' })], null, NOW), stage: 'parallel' as const });
  const crime = () => ({ ...buildBook('crime', { label: '크라임×SR 북', rule: '2분할 숏' }, [raw('c-1', 'FIGHTUSDT', { entry: 0.0241, rr: 0.66, group: 'c', leg: 1, n_legs: 2, zone_score: 61.2 }), raw('c-2', 'FIGHTUSDT', { entry: 0.0252, rr: 1.2, group: 'c', leg: 2, n_legs: 2, zone_score: 61.2 })], null, NOW), stage: 'parallel' as const });
  const loop: SrLoopStatus = {
    generatedAt: hoursAgo(1), topCause: { book: 'v1', cause: '추세·국면 역행', n: 3, sumR: -3.0462 },
    candidate: { week: '2026-W50', baseBook: 'v1', cause: '추세·국면 역행', change: 'trend.btc_sma200: 없음 → block_longs_below', verdict: 'fail', reason: '학습 게이트 탈락', newBook: null, testedKst: null },
    gate: { trainBase: { n: 36, meanR: 0.461 }, trainCand: { n: 21, meanR: 0.547 }, trainPassed: false, evalBase: null, evalCand: null, evalCiLow: null, evalCiHigh: null, ciUnit: null, alpha: null },
    activeBooks: [], history: [], nextStep: '다음 주 월요일: 다음 원인/옵션으로 사전등록 → 검증',
  };
  const four = () => view({ books: [{ ...v1(), stage: 'control' }, { ...v3(), stage: 'parallel', runNote: 'BTC 일봉 종가가 200일 이평 아래 → 관망' }, v4(), crime()], loop });

  it('renders four books with their own labels (no v1/v3a hardcoding) and stage words', () => {
    render(<SrPaperCard view={four()} now={NOW} />);
    for (const k of ['v1', 'v3a', 'v4', 'crime']) expect(screen.getByTestId(`sp-book-${k}`)).toBeTruthy();
    expect(screen.getByTestId('sp-book-v4').textContent).toContain('병렬 북 v4');
    expect(screen.getByTestId('sp-book-crime').textContent).toContain('크라임×SR 북');
    expect(screen.getByTestId('sp-stage-v1').textContent).toBe('기준');
    expect(screen.getByTestId('sp-props-v4').querySelector('h4')!.textContent).toContain('병렬 북 v4');
    expect(screen.getByTestId('sp-book-v3a-empty').textContent).toContain('관망');
  });
  it('a proposal line shows score, the three expected times and the expiry', () => {
    render(<SrPaperCard view={four()} now={NOW} />);
    const t = within(screen.getByTestId('sp-props-v4')).getByTestId('sp-eta').textContent!;
    expect(t).toContain('점수 44'); expect(t).toContain('진입 즉시 / 목표 ~30시간 / 손절 ~5시간'); expect(t).toContain('만료 12/05 09:25');
  });
  it('the crime 2-split is one row: both entries, both ratios, a 2분할 chip; stats stay per leg', () => {
    render(<SrPaperCard view={four()} now={NOW} />);
    const rows = within(screen.getByTestId('sp-props-crime')).getAllByTestId('sp-prop');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('0.024100 / 0.025200'); expect(rows[0]!.textContent).toContain('0.66 / 1.20'); expect(rows[0]!.textContent).toContain('2분할');
    expect(screen.getByTestId('sp-book-crime').textContent).toContain('2분할 1묶음');
  });
  it('a book that is resting says why (오늘 관망 사유) when it has only older proposals', () => {
    const b = { ...v4(), runNote: '롱 금지 (숏만)', shownIsToday: false, shownDay: '2026-12-03' };
    render(<SrPaperCard view={view({ books: [b] })} now={NOW} />);
    expect(screen.getByTestId('sp-why-v4').textContent).toContain('롱 금지 (숏만)');
  });
  it('the loop section: top cause, this week\'s candidate with its change line and verdict, gate, active books, next step', () => {
    render(<SrPaperCard view={four()} now={NOW} />);
    const s = screen.getByTestId('sp-loop');
    expect(screen.getByTestId('sp-loop-sec').textContent).toContain('자가개선 루프');
    expect(within(s).getByTestId('sp-loop-top').textContent).toContain('추세·국면 역행');
    expect(within(s).getByTestId('sp-loop-top').textContent).toContain('−3.05R');
    expect(within(s).getByTestId('sp-loop-cand').textContent).toContain('trend.btc_sma200: 없음 → block_longs_below');
    expect(within(s).getByTestId('sp-loop-cand').textContent).toContain('탈락');
    expect(within(s).getByTestId('sp-loop-gate').textContent).toContain('36건'); expect(within(s).getByTestId('sp-loop-gate').textContent).toContain('+0.55R');
    expect(within(s).getByTestId('sp-loop-gate').textContent).toContain('아직 안 열림');
    expect(within(s).getByTestId('sp-loop-active').textContent).toContain('없음');
    expect(within(s).getByTestId('sp-loop-next').textContent).toContain('다음 주 월요일');
    expect(screen.getByTestId('sp-loop-paper').textContent).toBe('모의 거래만');
  });
  it('an opened eval window shows its interval; a passed loop book shows up as active', () => {
    const lb = { ...v4(), book: 'v5', label: '루프 북 v5 (전진 시험)', stage: 'forward_trial' as const };
    const l2: SrLoopStatus = { ...loop, gate: { ...loop.gate!, trainPassed: true, evalBase: { n: 40, meanR: 0.1 }, evalCand: { n: 31, meanR: 0.3 }, evalCiLow: -0.05, evalCiHigh: 0.4, ciUnit: '주', alpha: 0.05 }, activeBooks: ['v5'] };
    render(<SrPaperCard view={view({ books: [v1(), lb], loop: l2 })} now={NOW} />);
    expect(screen.getByTestId('sp-loop-gate').textContent).toContain('구간 −0.05R ~ +0.40R');
    expect(screen.getByTestId('sp-loop-active').textContent).toContain('v5');
    expect(screen.getByTestId('sp-stage-v5').textContent).toBe('전진 시험');
  });
  it('no loop file → a plain line, not a crash; a loop status older than 36 h says so', () => {
    const { unmount } = render(<SrPaperCard view={view({ loop: null })} now={NOW} />);
    expect(screen.getByTestId('sp-loop-empty').textContent).toContain('아직 없어요');
    unmount();
    render(<SrPaperCard view={view({ loop: { ...loop, generatedAt: hoursAgo(50) } })} now={NOW} />);
    expect(screen.getByTestId('sp-loop-stale').textContent).toContain('2일 전');
  });
  it('eta text helpers: 즉시 / hours / days / 미정, and expiry marked 지남 once past', () => {
    expect(fmtEtaH(0)).toBe('즉시'); expect(fmtEtaH(30)).toBe('~30시간'); expect(fmtEtaH(72)).toBe('~3일'); expect(fmtEtaH(null)).toBe('미정');
    const p = { score: null, eta: null, fillExpiryKst: '12/04 09:00 KST', state: 'pending' as const };
    expect(etaLine(p, NOW)).toBe('만료 12/04 09:00 (지남)');
    expect(etaLine({ ...p, fillExpiryKst: '12/05 09:00 KST' }, NOW)).toBe('만료 12/05 09:00');
    expect(etaLine({ ...p, state: 'sl' as const }, NOW)).toBeNull();
  });
  it('still read-only with every new part on screen', () => {
    const { container } = render(<SrPaperCard view={four()} now={NOW} />);
    expect(container.querySelectorAll('button, form, input, select, textarea, a[href]').length).toBe(0);
    expect(container.textContent).not.toMatch(/PAPER ONLY|forward_trial|forward_pass|pending/);
  });
});

describe('「루프 자체」 예비 파일 줄 (오너 12/09)', () => {
  const row = () => screen.getByTestId('sp-snap-루프 자체');
  it('운영 SR 이 신선하면 중립: 예비 파일 · 지금은 안 씀', () => {
    render(<SrPaperCard view={view({ snapshots: { ops: { name: 'o', createdAt: hoursAgo(1), fromFile: true }, loop: { name: 'l', createdAt: '2026-12-04T01:00:00+09:00', fromFile: true } } })} now={NOW} />);
    expect(row().getAttribute('data-tone')).toBe('neutral');
    expect(row().textContent).toContain('예비 파일 · 지금은 안 씀 (운영 SR이 신선함)');
    expect(row().textContent).not.toContain('낡음');
  });
  it('26시간까지는 아직 중립, 26시간을 넘으면 빨강 문장', () => {
    const { unmount } = render(<SrPaperCard view={view({ snapshots: { ops: { name: 'o', createdAt: hoursAgo(26), fromFile: true }, loop: { name: 'l', createdAt: '2026-12-04T01:00:00+09:00', fromFile: true } } })} now={NOW} />);
    expect(row().getAttribute('data-tone')).toBe('neutral');
    unmount();
    render(<SrPaperCard view={view({ snapshots: { ops: { name: 'o', createdAt: hoursAgo(31), fromFile: true }, loop: { name: 'l', createdAt: '2026-12-04T01:00:00+09:00', fromFile: true } } })} now={NOW} />);
    expect(row().getAttribute('data-tone')).toBe('bad');
    expect(row().textContent).toContain('운영 SR이 31시간째 끊겨서 예비 파일(12/04)로 제안 중');
  });
});
