// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { CrimeCaseDetail, CrimeCaseRow, CrimeView } from '../../../shared/crime-types';
import { CrimeDriver } from './CrimeDriver';

const row = (id: string, coin: string, k: CrimeCaseRow['displayKind'], inPeriod = true): CrimeCaseRow => ({ id, symbol: `${coin}USDT`, coin, displayKind: k, strategyLabel: k === '급락' ? '급락(펌프 없음)' : '윅 스파이크', strategyWhy: '이유', lowKst: '2026-11-08T05:00:00+09:00', ignitionKst: null, peakKst: '2026-11-08T13:15:00+09:00', peakGainPct: 219, hoursToPeak: 15.8, retracePct: 90, spark: [1, 3, 2, 5], source: 'detector', inPeriod, chartNames: [] });
const CASES = [row('DOS_fail', 'DOS', '단발 스파이크'), row('AGT_main', 'AGT', '지속 펌핑'), row('LUNA_x', 'LUNA', '급락'), row('OLD_one', 'OLD', '지속 펌핑', false)];
const rule = (id: 'watch' | 'ignite' | 'exhaust', badge: '검증전' | '통과' | '실패') => ({ id, name: `규칙 ${id}`, condition: '조건 글', badge, badgeWhy: '이유', n: 97, hits: 12, hitPct: 0.124, basePct: 0.013, condBasePct: 0.2, netEvPct: -0.0213, caption: '신호 후 24시간' });
const view = (over: Partial<CrimeView> = {}): CrimeView => ({
  state: 'ready', note: null, generatedKst: null, periodText: '10-29 ~ 11-11 (KST)', universeText: '전 종목', definitions: { sustained: '지속 펌핑 = 정의 하나', spike: '단발 스파이크 = 정의 둘 DOS +219%' },
  conclusion: ['한 줄', '두 줄', '세 줄'], rules: [rule('watch', '실패'), rule('ignite', '실패'), rule('exhaust', '검증전')],
  predictions: { state: 'empty', note: '아직 얼려 둔 예측이 없어요', total: 0, open: 0, hit24: { n: 0, hits: 0, pct: null }, hit72: { n: 0, hits: 0, pct: null }, latestKst: null, byRule: [] },
  counts: { total: 4, inPeriod: 3, sustained: 1, spike: 1, dump: 1, byStrategy: [] }, cases: CASES, report: [{ title: '1. 요약', body: '본문 **굵게**' }], ...over,
});
const detail: CrimeCaseDetail = { ...CASES[0]!, phases: [
  { key: 'setup', label: '준비', startKst: '2026-11-08T00:00:00+09:00', endKst: '2026-11-08T03:00:00+09:00', facts: [{ label: '값', text: '12', tag: '실측' }] },
  { key: 'markup', label: '끌어올리기', startKst: '2026-11-08T03:00:00+09:00', endKst: '2026-11-08T06:00:00+09:00', facts: [{ label: '추정값', text: '3', tag: '추정' }] },
], side: [{ label: '고점 직전 1시간 요약', startKst: null, endKst: null, facts: [] }], note: '' };
const apiOf = (v: CrimeView) => ({ view: vi.fn(async () => v), detail: vi.fn(async () => detail) });
afterEach(cleanup);

describe('CrimeDriver', () => {
  it('first screen: definitions, three lines, three rule cards with badges and the prediction card', async () => {
    render(<CrimeDriver api={apiOf(view())} />);
    expect((await screen.findByTestId('crime-defs')).textContent).toContain('+219%');
    expect(within(screen.getByTestId('crime-conclusion')).getAllByRole('listitem')).toHaveLength(3);
    const cards = screen.getByTestId('crime-cards');
    expect(within(cards).getAllByRole('article')).toHaveLength(4);
    expect(screen.getByTestId('crime-rule-exhaust').textContent).toContain('검증전'); expect(screen.getByTestId('crime-rule-ignite').textContent).toContain('실패');
    expect(screen.getByTestId('crime-pred').textContent).toMatch(/아직 비어 있음.*채점 전/s);
  });
  it('tab counts equal the rows shown; old cases are opt-in', async () => {
    render(<CrimeDriver api={apiOf(view())} />);
    await screen.findByTestId('crime-grid');
    const rows = () => screen.getByTestId('crime-grid').querySelectorAll('.cr-item').length;
    expect(rows()).toBe(3); expect(screen.getByRole('tab', { name: '전체 3' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '지속 펌핑 1' })); expect(rows()).toBe(1);
    fireEvent.click(screen.getByRole('tab', { name: '전체 3' }));
    fireEvent.click(screen.getByRole('checkbox')); expect(rows()).toBe(4); expect(screen.getByRole('tab', { name: '전체 4' })).toBeTruthy();
  });
  it('a click opens the timeline with 실측/추정 tags and the side summary apart from the phases', async () => {
    render(<CrimeDriver api={apiOf(view())} />);
    fireEvent.click((await screen.findByTestId('crime-case-DOS_fail')).querySelector('button')!);
    const ph = await screen.findByTestId('crime-phases');
    expect(within(ph).getAllByRole('heading', { level: 4 }).map((h) => h.textContent?.slice(0, 2))).toEqual(['준비', '끌어']);
    expect(ph.textContent).toContain('실측'); expect(ph.textContent).toContain('추정');
    expect(screen.getByTestId('crime-side').textContent).toContain('국면이 아니라');
  });
  it('shows no 성공/실패 class words, no code names, and no raw markdown outside the folded report', async () => {
    const { container } = render(<CrimeDriver api={apiOf(view())} />);
    await screen.findByTestId('crime-grid');
    const clone = container.cloneNode(true) as HTMLElement; clone.querySelector('[data-testid="crime-report"]')?.remove();
    clone.querySelectorAll('.cr-badge').forEach((b) => b.remove());   // the 검증 badge 「실패」 is a test verdict, not a class
    const t = clone.textContent ?? '';
    expect(t).not.toMatch(/성공|failed_pump|success|\*\*|[a-z]+_[a-z]+|\.json|\.py|\/home/);
    expect((container.querySelector('[data-testid="crime-report"]') as HTMLDetailsElement).open).toBe(false);
  });
  it('says so when the ledger is not there yet, and on a load error', async () => {
    render(<CrimeDriver api={apiOf(view({ state: 'missing', note: '분석 진행 중' }))} />);
    expect((await screen.findByTestId('pump-pending')).textContent).toContain('분석 진행 중'); cleanup();
    render(<CrimeDriver api={{ view: vi.fn(async () => { throw new Error('요청 실패 (500)'); }), detail: vi.fn() }} />);
    expect((await screen.findByRole('alert')).textContent).toContain('불러오지 못했어요');
  });
});
