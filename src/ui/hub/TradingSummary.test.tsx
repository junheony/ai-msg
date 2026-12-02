// @vitest-environment jsdom
/**
 * The 요약's research block: status words come only from the data at hand (never 검증 완료), the shortlist is short and
 * ranked by what matters now, realized and unrealized stay apart, and the engine verdict is read from its own flag.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { LabGateFamily, LabGateStep, TradingMerged, Ver2Book, Ver2LedgerStat } from '../../shared/hub-types';
import { BOT_NOW, LEDGER_HEALTH, LEDGER_RECORDS, LEDGER_STATS, LEDGER_VERIFY, PAPER_EQUITY, PAPER_EVENTS, PAPER_STATE, PAPER_TRADES, STATUS_8830 } from '../../server/hub/__fixtures__/trading-bots';
import { buildLedger, buildPaper, parseEquity } from '../../server/hub/cblabx';
import { buildRoom } from '../../server/hub/tradingRoom';
import { ageWords, bookStatus, engineVerdict, PaperOnly, ResearchFresh, shortlist, TradingSummary, tradingSay, ver2Totals, FORBIDDEN_STATUS_WORDS, SHORTLIST } from './TradingSummary';

const book = (id: string, o: Partial<Ver2Book> = {}): Ver2Book => ({ id, label: id, strategy: id, tf: '1h', symbols: ['BTCUSDT'], cashStart: 60_000, equity: 60_000, realized: 0, unrealized: 0, nTrades: 0, wins: 0, netPnl: 0, avgR: null, maxDdPct: 0, openN: 0, lastBarKst: null, signalsSeen: null, spark: [], ...o });
const stat = (book: string, progress: string | null): Ver2LedgerStat => ({ book, signals: null, signalsCert: null, exits: null, exitsCert: null, rCertSum: null, latencyMedianS: null, progress });
const steps = (pass: LabGateStep['state'], shadow: LabGateStep['state'] = 'todo'): LabGateStep[] => [
  { id: 'prereg', label: '사전등록', state: 'done', hint: '' }, { id: 'backtest', label: '백테스트', state: 'done', hint: '' }, { id: 'pass', label: '통과', state: pass, hint: '' }, { id: 'shadow', label: '섀도우', state: shadow, hint: '' }, { id: 'book', label: '페이퍼 북', state: 'todo', hint: '' },
];
const fam = (o: Partial<LabGateFamily>): LabGateFamily => ({ id: 'h1', short: 'H1', title: 'H1', side: 'short', prereg: 'registered', backtest: { at: null, variants: 12, pass: 0, base: null, proxy: false }, proxy: null, shadow: null, book: 'hyp_h1', steps: steps('blocked'), ...o });

function merged(books: Ver2Book[], families: LabGateFamily[] = []): TradingMerged {
  const paper = buildPaper(PAPER_STATE, null, PAPER_TRADES, parseEquity(PAPER_EQUITY), PAPER_EVENTS);
  return {
    room: buildRoom({ status: STATUS_8830, snapshot: null, statusError: null }, BOT_NOW),
    ver2: { paper: { ...paper, books }, ledger: buildLedger(LEDGER_HEALTH, null, LEDGER_RECORDS, LEDGER_STATS, LEDGER_VERIFY) },
    lab: { gate: { ok: true, families, pass: 0, variants: 12, at: null }, zones: { via: 'state', recommended: [], raw: [], denied: {}, evidence: { status: 'absent', records: 0 }, valid: 0, soonest: null, read: 0, expired: 0, dupes: 0, dropped: 0, at: null } },
  };
}
afterEach(cleanup);

describe('bookStatus', () => {
  it('under 30 trades is 표본부족 whatever the return; enough trades with a short ledger run is 검증 보류 (원장 인증 a/b); complete is 검증 보류 (페이퍼 진행) — never 인증', () => {
    expect(bookStatus(book('kpb_15m', { nTrades: 25, equity: 70_000 }), stat('kpb_15m', '15/100'), undefined)).toMatchObject({ kind: 'sample', label: '표본부족 (거래 25건)' });
    expect(bookStatus(book('zoo3_carry', { nTrades: null }), undefined, undefined).label).toBe('표본부족 (거래 0건)');
    expect(bookStatus(book('zoo3_x', { nTrades: 40 }), stat('zoo3_x', '15/100'), undefined)).toMatchObject({ kind: 'more', label: '검증 보류 (원장 인증 15/100)' });
    expect(bookStatus(book('zoo3_y', { nTrades: 40 }), stat('zoo3_y', '100/100'), undefined)).toMatchObject({ kind: 'paper', label: '검증 보류 (페이퍼 진행 · 인증 아님)' });
    expect(bookStatus(book('zoo3_z', { nTrades: 40 }), undefined, undefined).kind).toBe('paper');
  });
  it('a hypothesis book follows its gate: a blocked gate = 실패 with the count, active shadow = 검증 보류 (섀도우), a passed backtest is only 검증 보류 (백테스트만) — no label ever says PASS / 통과 / 검증 완료', () => {
    expect(bookStatus(book('hyp_h1'), undefined, fam({}))).toMatchObject({ kind: 'failed', label: '실패 (백테스트 기준 미달 0/12)', tone: 'bad' });
    expect(bookStatus(book('hyp_h1'), undefined, fam({ steps: steps('todo', 'active'), shadow: { ok: true, at: null, open: 1, entries: 3 } }))).toMatchObject({ kind: 'more', label: '검증 보류 (섀도우)' });
    const passed = bookStatus(book('hyp_h1'), undefined, fam({ steps: steps('done'), backtest: { at: null, variants: 12, pass: 4, base: null, proxy: false } }));
    expect(passed).toMatchObject({ kind: 'pass-bt', label: '검증 보류 (백테스트만 · 실거래 인증 아님)', tone: 'warn' });
    expect(passed.tone).not.toBe('ok');
    expect(bookStatus(book('hyp_h1'), undefined, fam({ steps: steps('todo'), backtest: null })).label).toBe('검증 보류 (후보 · 섀도우 전)');
    const all = [
      bookStatus(book('a', { nTrades: 25 }), undefined, undefined), bookStatus(book('b', { nTrades: 40 }), stat('b', '15/100'), undefined), bookStatus(book('c', { nTrades: 40 }), stat('c', '100/100'), undefined),
      bookStatus(book('d'), undefined, fam({})), bookStatus(book('e'), undefined, fam({ steps: steps('todo', 'active'), shadow: { ok: true, at: null, open: 1, entries: 3 } })), passed, bookStatus(book('f'), undefined, fam({ steps: steps('todo'), backtest: null })),
    ];
    for (const s of all) { expect(s.label).not.toMatch(FORBIDDEN_STATUS_WORDS); expect(s.label).toMatch(/^(검증 보류|표본부족|실패)/); }
  });
});

describe('shortlist / ver2Totals / engineVerdict', () => {
  it('ranks open positions first, then trade count, then the size of the move, and caps at five', () => {
    const books = [book('a', { nTrades: 50 }), book('b', { openN: 2, nTrades: 1 }), book('c', { nTrades: 50, equity: 58_000 }), book('d'), book('e', { openN: 1 }), book('f', { nTrades: 5 }), book('g')];
    const { shown, rest } = shortlist(books);
    expect(shown.map((b) => b.id)).toEqual(['b', 'e', 'c', 'a', 'f']);
    expect(shown.length).toBe(SHORTLIST);
    expect(rest).toBe(2);
  });
  it('sums realized and unrealized separately over ver2 books only, and says null when none reports', () => {
    expect(ver2Totals([book('a', { realized: 100, unrealized: -30 }), book('b', { realized: -20, unrealized: null })])).toEqual({ realized: 80, unrealized: -30, counted: 2 });
    expect(ver2Totals([book('a', { realized: null, unrealized: null })])).toEqual({ realized: null, unrealized: null, counted: 0 });
  });
  it('the verdict is the engine\'s own live flag: false → PAPER ONLY · LIVE OFF, true → red, unknown → 모드 미보고, down → 응답 없음', () => {
    const paper = buildPaper(PAPER_STATE, null, PAPER_TRADES, parseEquity(PAPER_EQUITY), PAPER_EVENTS);
    expect(engineVerdict({ ...paper, live: false })).toEqual({ text: '모의 거래만 · 실전 꺼짐', tone: 'ok' });
    expect(engineVerdict({ ...paper, live: true }).tone).toBe('bad');
    expect(engineVerdict({ ...paper, live: null })).toEqual({ text: 'PAPER · 모드 미보고', tone: 'warn' });
    expect(engineVerdict({ ...paper, ok: false, error: '연결 실패' }).tone).toBe('bad');
  });
});

describe('tradingSay (요약 결론 줄)', () => {
  const paper = buildPaper(PAPER_STATE, null, PAPER_TRADES, parseEquity(PAPER_EQUITY), PAPER_EVENTS);
  it('실전 꺼짐 · 정할 일 — 목업 2차 문구 그대로, 쉬운 한국어만', () => {
    const say = tradingSay({ ...paper, live: false }, '조치 없음');
    expect(say).toBe('모의 거래만 돌아요 · 정하실 일 없어요');
    expect(say).not.toMatch(/ver2|PAPER|LIVE|[A-Za-z_]{4,}/);
  });
  it('live 플래그가 켜지면 그것부터, 엔진이 죽으면 응답 없음, 정할 일이 있으면 그 말', () => {
    expect(tradingSay({ ...paper, live: true }, '조치 없음')).toContain('실전 거래 표시가 켜져');
    expect(tradingSay({ ...paper, ok: false }, '조치 없음')).toContain('응답하지 않아요');
    expect(tradingSay({ ...paper, live: false }, '주의 항목 확인')).toMatch(/ · 주의 항목 확인$/);
  });
});

describe('TradingSummary', () => {
  it('원장 · 연구 증빙 상세는 닫힌 접힘 하나 안 — 「↓」 링크를 누르면 열리고, 접혀도 내용은 그대로', () => {
    const t = merged([book('kpb_15m', { nTrades: 25 })], [fam({})]);
    render(<TradingSummary t={t} lab={null} />);
    const fold = screen.getByTestId<HTMLDetailsElement>('tr-parts-fold');
    expect(fold.open).toBe(false);
    expect(fold.contains(screen.getByTestId('hub-ledger'))).toBe(true);
    const links = [...screen.getByTestId('tr-summary').querySelectorAll<HTMLAnchorElement>('a[href="#hub-lab"]')].filter((a) => a.textContent!.includes('↓'));
    expect(links.length).toBeGreaterThan(0);
    links[0]!.click();
    expect(fold.open).toBe(true);
  });
  it('renders one status row and a shortlist of at most five with honest labels, keeps failure and thin-sample counts visible, links the 연구소 tabs, never says 검증 완료', () => {
    const books = [book('hyp_h1', { openN: 3, nTrades: 2 }), book('kpb_15m', { nTrades: 25, openN: 6, realized: 341.5, unrealized: -726.43 }), book('zoo3_a', { nTrades: 40 }), book('zoo3_b'), book('zoo3_c'), book('zoo3_d'), book('fcv_1h', { nTrades: 11, equity: 59_970 })];
    const t = merged(books, [fam({})]);
    t.ver2.ledger.stats = [stat('zoo3_a', '15/100')];
    const { container } = render(<TradingSummary t={t} lab={null} />);
    expect(screen.getAllByTestId('tr-research-status').length).toBe(1);
    // 모의 거래만 배지는 화면 맨 위 한 곳(PaperOnly)에만 — 엔진 · 원장 카드 안에서 다시 붙이지 않는다 (2026-12-03)
    expect(container.querySelector('[data-testid="lab-paper"], [data-testid="tr-rs-verdict"]')).toBeNull();
    // 실현·평가 합계는 첫 화면 ver2 페이퍼 북 카드 한 곳에서만 (같은 숫자를 두 번 쓰지 않는다)
    expect(screen.queryByTestId('tr-rs-realized')).toBeNull();
    expect(screen.queryByTestId('tr-rs-unrealized')).toBeNull();
    const rows = [...container.querySelectorAll('.tr-sl-row')];
    expect(rows.length).toBe(5);
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(['tr-sl-kpb_15m', 'tr-sl-hyp_h1', 'tr-sl-zoo3_a', 'tr-sl-fcv_1h', 'tr-sl-zoo3_b']);
    expect(rows.map((r) => r.getAttribute('data-status'))).toEqual(['sample', 'failed', 'more', 'sample', 'sample']);
    expect(rows[1]!.textContent).toContain('실패 (백테스트 기준 미달 0/12)');
    expect(rows[2]!.textContent).toContain('검증 보류 (원장 인증 15/100)');
    expect(screen.getByTestId('tr-shortlist').textContent).toContain('실패 1 · 표본부족 5');
    for (const r of rows) expect(r.querySelector('.tr-sl-st')!.textContent).not.toMatch(FORBIDDEN_STATUS_WORDS);
    expect(screen.getByTestId('tr-shortlist').textContent).not.toMatch(/PASS|검증 실패|추가검증/);
    expect(screen.getByTestId('tr-shortlist').textContent).toContain('나머지 2개 북');
    expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['#hub-lab', '#lab=ledger', '#lab=live', '#lab=verify', '#hub-lab']);
    expect(container.textContent).not.toContain('검증 완료');
    expect(container.textContent).not.toMatch(/인증 완료|검증됨/);
    expect(container.querySelectorAll('button, input, select, form').length).toBe(0);
    // 접힘(<details>)은 설명·긴 표를 옮겨 둔 것뿐 — 닫힌 채로 시작하고, 요약 줄 말고는 누를 것이 없다
    for (const d of container.querySelectorAll('details')) { expect((d as HTMLDetailsElement).open).toBe(false); expect(d.querySelector(':scope > summary')).not.toBeNull(); }
    expect(container.querySelectorAll('svg, canvas').length).toBe(0); // no sparkline on the 요약
    // 머리 설명 · 합계 규칙은 지우지 않고 카드 맨 아래 접힘으로
    expect(screen.getByTestId('tr-summary-notes').textContent).toContain('페이퍼 엔진 신선도 · 원장 검증 · 북 목록(은퇴 포함) · 연구 증빙 · 읽기 전용');
    expect(screen.getByTestId('tr-summary-notes').textContent).toContain('실현·평가 합계는 위 ver2 페이퍼 북 카드 한 곳에서만');
  });
  it('PaperOnly: 화면에 한 번 · 페이퍼 엔진의 live 플래그에서만 읽고, 모르면 모른다고', () => {
    const t = merged([]);
    const { unmount } = render(<PaperOnly p={t.ver2.paper} />);
    expect(screen.getByTestId('lab-paper').textContent).toBe('모의 거래만 · 실전 꺼짐');
    expect(screen.getByTestId('tr-paper-only').textContent).toContain('실제 주문 없음');
    unmount();
    const r2 = render(<PaperOnly p={{ ...t.ver2.paper, ok: false }} />);
    expect(screen.getByTestId('lab-paper').textContent).toBe('페이퍼 엔진 응답 없음');
    expect(screen.getByTestId('tr-paper-only').textContent).not.toContain('실제 주문 없음');
    r2.unmount();
    render(<PaperOnly p={{ ...t.ver2.paper, live: true }} />);
    expect(screen.getByTestId('lab-paper').textContent).toBe('LIVE 플래그 감지 · 확인 필요');
    expect(screen.getByTestId('tr-paper-only').className).toContain('bad');
  });
  it('a down engine says so in the row and shows no strategy list but keeps the ledger reading', () => {
    const t = merged([]);
    t.ver2.paper = { ...t.ver2.paper, ok: false, error: '연결 실패', books: [] };
    render(<TradingSummary t={t} lab={{ response: null, clientError: '시간 초과', clientFailures: 1 }} />);
    expect(screen.queryByTestId('tr-rs-verdict')).toBeNull(); // 엔진 판정은 화면 맨 위 PaperOnly 한 곳 (아래 PaperOnly 테스트)
    expect(screen.getByTestId('tr-shortlist').textContent).toContain('전략 목록 없음');
    expect(screen.getByTestId('tr-rs-lab').textContent).toContain('시간 초과');
    expect(screen.getByTestId('tr-rs-ledger').textContent).toContain('검증');
    expect(screen.getByTestId('tr-rs-ledger').textContent).not.toMatch(/\d건/); // the count lives once, in the 원장 section below
  });
});

describe('엔진 확인 · 지난 오류', () => {
  const dns = 'BTC 15m: OKX GET failed /api/v5/market/candles: <urlopen error [Errno -3] Temporary failure in name resolution>';
  it('a responding engine shows its old error as 지난 오류 N건 · 시각, never 응답 없음; the engine sentence stays on hover in plain words', () => {
    const t = merged([]);
    t.ver2.paper = { ...t.ver2.paper, ok: true, lastPollKst: '2026-11-17 18:31', errors: 1, lastError: dns, lastErrorKst: '2026-11-16 20:11' };
    render(<TradingSummary t={t} lab={null} />);
    const row = screen.getByTestId('tr-rs-fresh');
    expect(row.textContent).toBe('2026-11-17 18:31 · 지난 오류 1건 · 2026-11-16 20:11');
    expect(row.textContent).not.toContain('응답 없음');
    // 2026-11-18 디자인 린트 no-devtext: the hover says it in words, the route and urlopen text are not shown
    expect(screen.getByTestId('tr-rs-past-error').getAttribute('title')).toBe('BTC 15m: OKX 요청 실패');
  });
  it('an older engine without the time says 시각 미기록; a cleared error keeps the count; no errors shows nothing', () => {
    const t = merged([]);
    t.ver2.paper = { ...t.ver2.paper, ok: true, lastPollKst: '2026-11-17 18:31', errors: 1, lastError: dns };
    const { unmount } = render(<TradingSummary t={t} lab={null} />);
    expect(screen.getByTestId('tr-rs-fresh').textContent).toBe('2026-11-17 18:31 · 지난 오류 1건 · 시각 미기록');
    unmount();
    t.ver2.paper = { ...t.ver2.paper, errors: 2, lastError: null, lastErrorKst: '2026-11-18 03:00' };
    const r2 = render(<TradingSummary t={t} lab={null} />);
    expect(screen.getByTestId('tr-rs-fresh').textContent).toBe('2026-11-17 18:31 · 지난 오류 2건 · 2026-11-18 03:00');
    r2.unmount();
    t.ver2.paper = { ...t.ver2.paper, errors: 0, lastError: null };
    render(<TradingSummary t={t} lab={null} />);
    expect(screen.getByTestId('tr-rs-fresh').textContent).toBe('2026-11-17 18:31');
  });
  it('a down engine still says 응답 없음', () => {
    const t = merged([]);
    t.ver2.paper = { ...t.ver2.paper, ok: false, error: dns, books: [] };
    render(<TradingSummary t={t} lab={null} />);
    expect(screen.getByTestId('tr-rs-fresh').textContent).toBe('응답 없음');
  });
});

describe('ResearchFresh', () => {
  const now = Date.parse('2026-11-10T02:00:00Z');
  const at = (h: number) => new Date(now - h * 3_600_000).toISOString();
  it('shows each source with its KST time and age, flags stale ones with the threshold, documents the thresholds', () => {
    render(<ResearchFresh now={now} rows={[
      { id: 'entry', label: 'entry_finder_v1 OOS', verdict: '검증 실패.', at: at(8), ageH: 8, staleAfterH: 168, stale: false },
      { id: 'oi', label: 'OI 급감', verdict: '근거 없음', at: at(9 * 24), ageH: 216, staleAfterH: 168, stale: true },
      { id: 'v4', label: '연구 4판', verdict: '추천 0건', at: at(8 * 24), ageH: 192, staleAfterH: 168, stale: false, oneShot: true },
      { id: 'tune', label: '페이퍼 튜닝', verdict: null, at: null, ageH: null, staleAfterH: 168, stale: true },
    ]} />);
    const box = screen.getByTestId('tr-research-fresh');
    expect(box.textContent).toContain('오래됨 2');
    expect(screen.getByTestId('tr-rf-entry').textContent).toContain('2026-11-10');
    expect(screen.getByTestId('tr-rf-entry').textContent).toContain('8시간 전');
    expect(screen.getByTestId('tr-rf-entry').textContent).not.toContain('오래됨');
    expect(screen.getByTestId('tr-rf-oi').textContent).toContain('9일 전');
    expect(screen.getByTestId('tr-rf-oi').textContent).toContain('오래됨 (7일 넘음)');
    expect(screen.getByTestId('tr-rf-tune').textContent).toContain('파일 없음');
    expect(screen.getByTestId('tr-rf-v4').textContent).toContain('1회 실행 결과 · 2026-11-02');
    expect(screen.getByTestId('tr-rf-v4').textContent).not.toContain('오래됨');
    // the headline count and the flagged rows come from the same set
    expect(screen.getByTestId('tr-rf-stale-n').textContent).toBe(` · 오래됨 ${box.querySelectorAll('[data-stale="1"]').length}`);
    expect(box.textContent).toContain('게이트·좋은자리 피드 24시간 · 시도 기록 7일 · 연구 보고서는 타이머 없이 1회 돈 결과');
    expect(box.textContent).toContain('증거가 없으면 막음');
  });
  it('renders nothing from an older server and words ages', () => {
    const { container } = render(<ResearchFresh now={now} rows={null} />);
    expect(container.textContent).toBe('');
    expect(ageWords(null)).toBe('시각 없음'); expect(ageWords(0.5)).toBe('1시간 안'); expect(ageWords(47.9)).toBe('47시간 전'); expect(ageWords(72)).toBe('3일 전');
  });
});
