// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { LabBacktest, LabGate, LabGateFamily, TradingMerged, Ver2Book } from '../../shared/hub-types';
import { BOT_NOW, LEDGER_HEALTH, LEDGER_RECORDS, LEDGER_STATS, LEDGER_VERIFY, PAPER_EQUITY, PAPER_EVENTS, PAPER_STATE, PAPER_TRADES, STATUS_8830 } from '../../server/hub/__fixtures__/trading-bots';
import { buildLedger, buildPaper, parseEquity } from '../../server/hub/cblabx';
import { FAMILIES, buildZones, gateSteps, joinBooks } from '../../server/hub/labDesk';
import { EXAMPLE_EVIDENCE_ID, EXAMPLE_REGISTRY, exampleZoneRow } from '../../server/hub/__fixtures__/strategy-evidence';
import { buildRoom } from '../../server/hub/tradingRoom';
import { DENY_KO, NO_REC, RAW_NUMS, RAW_WORD, REC_WORD, TradingLab, bookKind, kstShort, leftText, price } from './TradingLab';

const H = 3_600_000;
const kst = (ms: number): string => new Date(ms + 9 * H).toISOString().slice(0, 19).replace('T', ' ') + ' KST';
const bt = (variants: number, pass: number, ci: [number, number], n = 40, proxy = false): LabBacktest => ({ at: new Date(BOT_NOW - 2 * H).toISOString(), variants, pass, proxy, base: { variant: 'x.base', n, meanR: (ci[0] + ci[1]) / 2, ci, winRate: 0.5 } });

/** The four families the lab reports: H1 registered with a failing run + shadow, H3 a stub with only a liq-proxy run. */
function gate(): LabGate {
  const families = FAMILIES.map((f): LabGateFamily => {
    const base = { id: f.id, short: f.short, title: f.title, side: f.side, book: null } as const;
    const fam = f.short === 'H1'
      ? { ...base, prereg: 'registered' as const, backtest: bt(6, 0, [-0.12, 0.2]), proxy: null, shadow: { ok: true, at: null, open: 1, entries: 3 } }
      : f.short === 'H3'
        ? { ...base, prereg: 'stub' as const, backtest: null, proxy: bt(3, 1, [0.05, 0.4], 22, true), shadow: null }
        : { ...base, prereg: 'missing' as const, backtest: null, proxy: null, shadow: null };
    return { ...fam, steps: gateSteps(fam) };
  });
  return { ok: true, families, pass: 0, variants: 6, at: null };
}
const zone = (id: string, o: Record<string, unknown> = {}) => ({ id, mode: 'paper', symbol: `${id.toUpperCase()}USDT`, side: 'long', entry_zone: [100, 98], stop: 95, tp1: 106, tp2: 110, valid_until_kst: kst(BOT_NOW + 5 * H), ts_kst: kst(BOT_NOW - H), source: 'h1_shadow', rationale: '지지 재시험', ...o });

function merged(o: { books?: Ver2Book[]; zones?: Record<string, unknown>[]; lab?: false; registry?: Parameters<typeof buildZones>[3] } = {}): TradingMerged {
  const paper = buildPaper(PAPER_STATE, null, PAPER_TRADES, parseEquity(PAPER_EQUITY), PAPER_EVENTS);
  const books = o.books ?? paper.books;
  return {
    room: buildRoom({ status: STATUS_8830, snapshot: null, statusError: null }, BOT_NOW),
    ver2: { paper: { ...paper, books }, ledger: buildLedger(LEDGER_HEALTH, null, LEDGER_RECORDS, LEDGER_STATS, LEDGER_VERIFY) },
    ...(o.lab === false ? {} : { lab: { gate: joinBooks(gate(), books), zones: buildZones(o.zones ?? [zone('sol'), zone('eth', { side: 'short', entry_zone: [2000, 2010], stop: 2050, tp1: 1950, tp2: null })], 'state', BOT_NOW, o.registry) } }),
  };
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('TradingLab', () => {
  it('reads gate → books → zones with zero controls, no ports or paths, and never says 검증됨', () => {
    const { container } = render(<TradingLab t={merged()} now={BOT_NOW} />);
    const ids = [...container.querySelectorAll('section')].map((s) => s.id);
    expect(ids).toEqual(['hub-gate', 'hub-books', 'hub-zones']);
    expect(container.querySelectorAll('button, input, select, textarea, form, a, [onclick], [role="button"]')).toHaveLength(0);
    // the raw-feed fold is the only disclosure on the desktop, and it starts closed
    expect([...container.querySelectorAll('details')].map((d) => d.className)).toEqual(['tl-raw']);
    expect((container.querySelector('details.tl-raw') as HTMLDetailsElement).open).toBe(false);
    const text = container.textContent ?? '';
    expect(text).not.toContain('검증됨'); expect(text).not.toContain('유효');
    expect(text).not.toMatch(/8771|8783|8792|8793|8830|9320|\/api\/|\.service|\.jsonl?|cblabx-|\/home\/|\/Users\//);
  });

  it('says no hypothesis has passed, keeps the stub off the verdict, and marks the proxy row as excluded', () => {
    render(<TradingLab t={merged()} now={BOT_NOW} />);
    expect(screen.getByTestId('tl-gate-head').textContent).toContain('통과한 가설 없음 · 변형 6개 모두 기준 미달');
    const h3 = screen.getByTestId('tl-fam-H3');
    expect(h3.textContent).toContain('사전등록 초안'); expect(h3.textContent).toContain('백테스트 결과 없음');
    expect(within(screen.getByTestId('tl-proxy-H3')).getByText('프록시 · 판정 제외')).toBeTruthy();
    expect(screen.getByTestId('tl-fam-H1').querySelector('[aria-current="step"]')?.textContent).toContain('통과');
    // the step a family is stuck at is never said as 「지금 통과」
    expect(screen.getByTestId('tl-fam-H1').querySelector('.tl-at')?.textContent).toBe('멈춘 곳 통과 · 0/6 기준 미달');
    expect(screen.getByTestId('tl-fam-H3').querySelector('.tl-at')?.textContent).toBe('멈춘 곳 사전등록 · 초안 · 확정 전');
  });

  it('badges every book PAPER, legacy books 레거시, hyp_ books 후보 · 섀도우 with their gate; sorts by return; 없음 for gaps', () => {
    const paper = buildPaper(PAPER_STATE, null, PAPER_TRADES, parseEquity(PAPER_EQUITY), PAPER_EVENTS);
    const hyp: Ver2Book = { ...paper.books[3]!, id: 'hyp_H1_crime_fade', label: 'H1 섀도우 북', equity: 60600, maxDdPct: null, avgR: null, nTrades: null };
    render(<TradingLab t={merged({ books: [...paper.books, hyp] })} now={BOT_NOW} />);
    const rows = [...screen.getByTestId('tl-books').querySelectorAll('li.tl-book')];
    expect(rows[0]!.getAttribute('data-testid')).toBe('tl-book-hyp_H1_crime_fade'); // +1.00% leads
    for (const r of rows) expect(r.textContent).toContain('PAPER');
    const h = screen.getByTestId('tl-book-hyp_H1_crime_fade');
    expect(h.textContent).toContain('후보 · 섀도우'); expect(h.textContent).toContain('H1 · 통과 막힘'); expect(h.textContent).not.toContain('레거시');
    expect(within(h).getByLabelText('최대 낙폭 없음')).toBeTruthy();
    expect(within(h).getAllByText('없음').length).toBeGreaterThanOrEqual(3);
    const k = screen.getByTestId('tl-book-kpb_15m');
    expect(k.textContent).toContain('레거시'); expect(k.textContent).not.toContain('후보 · 섀도우');
    expect(screen.queryByText(/가설 전용 페이퍼 북이 아직 없습니다/)).toBeNull();
  });

  it('says no hypothesis book exists yet when only legacy books run', () => {
    render(<TradingLab t={merged()} now={BOT_NOW} />);
    expect(screen.getByText('가설 전용 페이퍼 북이 아직 없습니다 · 레거시 북은 가설에 연결하지 않습니다')).toBeTruthy();
    expect(screen.getByTestId('tl-books-head').textContent).toContain('시작 자금 모두 $60,000');
  });

  it('by default recommends nothing: the empty-state line, the denial counts, and the raw feed behind a closed fold', () => {
    const many = Array.from({ length: 12 }, (_, i) => zone(`z${i}`, { ts_kst: kst(BOT_NOW - (i + 1) * 60_000) }));
    render(<TradingLab t={merged({ zones: many })} now={BOT_NOW} />);
    const head = screen.getByTestId('tl-zones-head');
    expect(head.textContent).toContain(NO_REC); expect(head.textContent).toContain('근거 파일 없음 (미제공)'); expect(head.textContent).toContain('미추천 사유 · 근거 파일 없음 12');
    expect(head.textContent).not.toMatch(/추천 \d+곳/); expect(screen.queryByTestId('tl-zones-rec')).toBeNull();
    // the missing-evidence map: what would have to exist for a recommendation, in four short rows, no level, no order
    const miss = screen.getByTestId('tl-missing');
    expect(miss.tagName).toBe('DL');
    const rows = [...miss.querySelectorAll('div')].map((d) => `${d.querySelector('dt')!.textContent}: ${d.querySelector('dd')!.textContent}`);
    expect(rows.length).toBe(4);
    expect(rows[0]).toContain('검증 근거: 근거 파일 없음 (미제공)');
    expect(rows[1]).toContain('미추천 사유: 근거 파일 없음 12');
    expect(rows[2]).toContain('원시 탐지: 12곳 · 모두 미검증 · 추천 수에 포함 안 됨');
    expect(rows[3]).toContain('주문: 없음');
    expect(miss.querySelectorAll('a, button').length).toBe(0);
    const fold = screen.getByTestId('tl-zones-raw') as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(fold.querySelector('summary')!.textContent).toContain(`${RAW_WORD} (12)`); expect(fold.querySelector('summary')!.textContent).toContain('만료 전 12곳');
    expect(screen.getByTestId('tl-zones-raw-note').textContent).toContain('추천 수에 포함 안 됨');
    // inside the fold: the existing cards, badged raw, countdown and prices high to low, then a static list past nine
    const cards = fold.querySelectorAll('li.tl-zone');
    expect(cards).toHaveLength(9);
    const c = screen.getByTestId('tl-zone-z0');
    expect(c.textContent).toContain(RAW_WORD); expect(c.textContent).not.toContain('후보 · 섀도우'); expect(c.textContent).toContain('5시간 남음 · 10-31 20:16 까지'); expect(c.textContent).toContain('H1 섀도우');
    expect([...c.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['목표 2', '목표 1', '진입', '손절']);
    expect(screen.getByTestId('tl-zone-nums-z0').textContent).toBe(RAW_NUMS);
    const rest = screen.getByTestId('tl-zones-rest');
    expect(rest.textContent).toContain('나머지 3곳'); expect(within(rest).getAllByRole('listitem')).toHaveLength(3);
  });

  it('recommends only the zone whose evidence record validates, keeps the same raw row in the raw fold too, and never says 검증됨', () => {
    const rows = [exampleZoneRow(BOT_NOW), zone('forged', { pass: true, grade: 'A', verified: true, accounting_valid: true })];
    const { container } = render(<TradingLab t={merged({ zones: rows, registry: EXAMPLE_REGISTRY(BOT_NOW) })} now={BOT_NOW} />);
    const head = screen.getByTestId('tl-zones-head');
    expect(head.textContent).toContain('추천 1곳'); expect(head.textContent).toContain('근거 기록 1건'); expect(head.textContent).toContain('미추천 사유 · 근거 참조 없음 1');
    expect(screen.queryByTestId('tl-missing')).toBeNull();
    const rec = screen.getByTestId('tl-zones-rec');
    expect(rec.querySelectorAll('li.tl-zone')).toHaveLength(1);
    expect(rec.textContent).toContain(REC_WORD); expect(rec.textContent).toContain('EXAMPLE'); expect(within(rec).getByTestId(`tl-zone-ev-${EXAMPLE_EVIDENCE_ID}`).textContent).toContain('표본 240');
    expect(within(rec).getByTestId(`tl-zone-ev-${EXAMPLE_EVIDENCE_ID}`).textContent).toContain('기준 4개 충족');
    expect(rec.querySelector('.tl-zone-nums-h')).toBeNull();
    expect(REC_WORD).toBe('근거 기록 · 판정 기준 충족 (연구 기록)'); expect(DENY_KO['policy-or-results-missing']).toBe('판정 기준/검증 결과 미제공');
    for (const w of ['검증 완료', '투자']) expect(container.textContent).not.toContain(w);
    const fold = screen.getByTestId('tl-zones-raw');
    expect(fold.querySelector('summary')!.textContent).toContain(`${RAW_WORD} (2)`); expect(fold.querySelectorAll('li.tl-zone')).toHaveLength(2);
    expect(container.textContent).not.toContain('검증됨');
  });

  it('opens the nine soonest-expiring zones as cards; a later-listed zone about to expire is not buried in the list', () => {
    const many = Array.from({ length: 12 }, (_, i) => zone(`z${i}`, { ts_kst: kst(BOT_NOW - (i + 1) * 60_000), valid_until_kst: kst(BOT_NOW + (i < 9 ? 6 : 1) * H + i * 60_000) }));
    render(<TradingLab t={merged({ zones: many })} now={BOT_NOW} />);
    const cards = [...screen.getByTestId('tl-zones').querySelectorAll('li.tl-zone')].map((c) => c.getAttribute('data-testid'));
    expect(cards.slice(0, 3)).toEqual(['tl-zone-z9', 'tl-zone-z10', 'tl-zone-z11']);
    expect(within(screen.getByTestId('tl-zones-rest')).getAllByRole('listitem').map((li) => li.getAttribute('data-testid'))).toEqual(['tl-zone-z6', 'tl-zone-z7', 'tl-zone-z8']);
  });

  it('on the phone a zone card keeps symbol, side, badge, entry band and time left in view and folds the rest, closed', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(max-width: 720px)', media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    const { container } = render(<TradingLab t={merged()} now={BOT_NOW} />);
    const c = screen.getByTestId('tl-zone-sol');
    const more = screen.getByTestId('tl-zone-more-sol') as HTMLDetailsElement;
    expect(more.open).toBe(false);
    const shown = [...c.children].filter((e) => e !== more).map((e) => e.textContent).join(' ');
    for (const w of ['SOLUSDT', '롱', RAW_WORD, '진입 98.00 – 100.00', '5시간 남음']) expect(shown).toContain(w);
    expect(shown).not.toContain('손절'); expect(shown).not.toContain('지지 재시험');
    // the ruler, prices, 무효 조건 and rationale are all still there, behind the fold
    expect(more.querySelector('.tl-ruler')).toBeTruthy(); expect(more.textContent).toContain('지지 재시험'); expect(more.querySelectorAll('dt')).toHaveLength(4);
    // the fold is the only control: no button, link, form or request
    expect(container.querySelectorAll('button, input, select, textarea, form, a, [onclick], [role="button"]')).toHaveLength(0);
    expect(container.querySelectorAll('details').length).toBe(container.querySelectorAll('details.tl-zone-more').length + 1); // + the raw fold
  });

  it('shows a calm empty zone state and renders without a lab desk from an older server', () => {
    render(<TradingLab t={merged({ zones: [zone('old', { valid_until_kst: kst(BOT_NOW - H) })] })} now={BOT_NOW} />);
    expect(screen.getByTestId('tl-zones-head').textContent).toContain(NO_REC);
    const fold = screen.getByTestId('tl-zones-raw');
    expect(fold.querySelector('summary')!.textContent).toContain('만료 전 자리 없음'); expect(fold.textContent).toContain('만료 1 숨김');
    cleanup();
    const { container } = render(<TradingLab t={merged({ lab: false })} now={BOT_NOW} />);
    expect([...container.querySelectorAll('section')].map((s) => s.id)).toEqual(['hub-books']);
  });

  it('formats prices and time left, and classifies book ids', () => {
    expect(price(null)).toBe('없음'); expect(price(65432.1)).toBe('65,432.1'); expect(price(0.012345)).toBe('0.01235');
    expect(leftText(new Date(BOT_NOW + 90 * 60_000).toISOString(), BOT_NOW)).toBe('1시간 30분 남음');
    expect(kstShort('2026-11-06T12:05:00Z')).toBe('11-06 21:05'); expect(kstShort(null)).toBe('없음');
    expect(leftText(new Date(BOT_NOW - 1).toISOString(), BOT_NOW)).toBeNull();
    expect(bookKind('hyp_H2_norm_gap')).toBe('hyp'); expect(bookKind('zoo3_x')).toBe('legacy'); expect(bookKind('fcv_1h')).toBe('legacy'); expect(bookKind('demo')).toBe('other');
  });
});
