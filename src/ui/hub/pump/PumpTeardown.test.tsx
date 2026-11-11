// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { PumpCase, PumpView } from '../../../shared/pump-types';
import { PumpTeardown } from './PumpTeardown';

const phase = (name: string, oi: number) => ({ name, label: name, startKst: '2026-11-08T05:15:00+09:00', endKst: '2026-11-08T17:15:00+09:00', priceStart: 1, priceEnd: 2, priceHigh: 2, priceLow: 1, oiChgPct: oi, oiVsPrice: 'new_longs', futTakerNetUsd: -785_490, lead: 'unknown' });
const mk = (id: string, symbol: string, kind: PumpCase['kind'], required = false): PumpCase => ({
  id, symbol, kind, required, note: '',
  peak: { price: 2, timeKst: '2026-11-09T05:05:00+09:00', gainFromLow: 7.4968, lowPrice: 0.25, hoursLowToPeak: 15.8, ignitionKst: '2026-11-08T17:15:00+09:00' },
  phases: [phase('accumulation', 0.4), phase('markup', 12)], targets: { priorSwingHigh: null, reachedVsPriorHigh: null, costToSweepUsd: null, costToSweepNote: null, actualTakerBuyUsd: null },
  lessons: [`${symbol} 교훈`], charts: [`${symbol}_20261111_flow.png`, `${symbol}_20261111_price_oi_fund.png`], missing: [],
});
const CASES = [mk('JCT_main', 'JCTUSDT', 'success', true), mk('JCT_fail1023', 'JCTUSDT', 'failed_pump', true), mk('AGT_main', 'AGTUSDT', 'success', true), mk('ELSA_main', 'ELSAUSDT', 'success', true), mk('ARIA_main', 'ARIAUSDT', 'success', true), mk('TINY_main', 'TINYUSDT', 'success'), mk('DOS_f', 'DOSUSDT', 'failed_pump')];
const ready = (over: Partial<PumpView> = {}): PumpView => ({
  state: 'ready', note: null, updatedAtKst: null, nTotal: CASES.length, nDone: CASES.length, selection: { criteria: '기준 글', universeN: 314, window: '09-12 ~ 11-11', nSuccess: 5, nControl: 2 },
  cases: CASES, findings: [{ id: 1, title: '소견 하나', summary: '요약', n: 5, hitRatePumps: 0.4, hitRateControls: 0.1, leadTime: '4h' }],
  rules: [{ id: 'r1', name: '룰 W', definition: '정의', leadTime: null, limits: '한계 글', hitRatePumps: 0.1, populationPrecision: 0.05, baseRate: 0.02 }],
  report: [{ title: '0. 요약', body: '본문' }, { title: '1. 선정', body: '둘째' }], ...over,
});
const apiOf = (v: PumpView) => ({ view: vi.fn(async () => v) });
afterEach(cleanup);

describe('PumpTeardown', () => {
  it('lists every case, with a header count that equals the list and the required four present', async () => {
    render(<PumpTeardown api={apiOf(ready())} />);
    const sum = await screen.findByTestId('pump-summary');
    const items = within(screen.getByTestId('pump-cases')).getAllByRole('listitem');
    expect(sum.textContent).toContain(`${items.length}건`); expect(items).toHaveLength(7);
    for (const s of ['JCT', 'AGT', 'ELSA', 'ARIA']) expect(sum.textContent).toContain(s);
    expect(screen.getByTestId('pump-case-TINY_main')).toBeTruthy(); // small cap sits in the same list
    expect(screen.getByTestId('pump-case-JCT_fail1023').textContent).toContain('실패 시도');
  });
  it('splits success from failed with filters that add up to the total', async () => {
    render(<PumpTeardown api={apiOf(ready())} />);
    await screen.findByTestId('pump-summary');
    fireEvent.click(screen.getByRole('tab', { name: '실패 2' }));
    expect(within(screen.getByTestId('pump-cases')).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(screen.getByRole('tab', { name: '성공 5' }));
    expect(within(screen.getByTestId('pump-cases')).getAllByRole('listitem')).toHaveLength(5);
  });
  it('shows phases, lessons and both charts of the picked case through the hub path', async () => {
    render(<PumpTeardown api={apiOf(ready())} />);
    await screen.findByTestId('pump-summary');
    fireEvent.click(screen.getByTestId('pump-case-ARIA_main'));
    expect(within(screen.getByTestId('pump-phases')).getAllByRole('row')).toHaveLength(3);
    expect(screen.getByTestId('pump-lessons').textContent).toContain('ARIAUSDT 교훈');
    const imgs = within(screen.getByTestId('pump-charts')).getAllByRole('img') as HTMLImageElement[];
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual(['/api/hub/pump/chart/ARIAUSDT_20261111_flow.png', '/api/hub/pump/chart/ARIAUSDT_20261111_price_oi_fund.png']);
    expect(screen.getByTestId('pump-detail').textContent).toContain('+750%');
  });
  it('shows findings, rules and a folded report (only the first section open)', async () => {
    render(<PumpTeardown api={apiOf(ready())} />);
    await screen.findByTestId('pump-summary');
    expect(screen.getByTestId('pump-findings').textContent).toContain('소견 하나');
    expect(screen.getByTestId('pump-rules').textContent).toContain('룰 W');
    const d = screen.getByTestId('pump-report').querySelectorAll('details');
    expect([...d].map((x) => x.open)).toEqual([true, false]);
  });
  it('opens the case named in the hash', async () => {
    render(<PumpTeardown api={apiOf(ready())} hash="#teardown=ELSA_main" />);
    await screen.findByTestId('pump-summary');
    expect(screen.getByTestId('pump-case-ELSA_main').getAttribute('aria-current')).toBe('true');
  });
  it('shows 분석 진행 중 with partial cases, and an empty state with none', async () => {
    const { unmount } = render(<PumpTeardown api={apiOf(ready({ state: 'pending', note: '분석 진행 중 — 3/7건', cases: CASES.slice(0, 3), findings: [], rules: [], report: [] }))} />);
    expect((await screen.findByTestId('pump-pending')).textContent).toContain('분석 진행 중');
    expect(within(screen.getByTestId('pump-cases')).getAllByRole('listitem')).toHaveLength(3);
    unmount();
    render(<PumpTeardown api={apiOf(ready({ state: 'missing', note: '분석 진행 중 — 아직 케이스 파일이 없어요', cases: [], findings: [], rules: [], report: [], selection: null }))} />);
    expect((await screen.findByTestId('pump-pending')).textContent).toContain('분석 진행 중');
    expect(screen.getByTestId('pump-empty')).toBeTruthy(); expect(screen.queryByTestId('pump-cases')).toBeNull();
  });
  it('reports a fetch failure without crashing', async () => {
    render(<PumpTeardown api={{ view: vi.fn(async () => { throw new Error('요청 실패 (500)'); }) }} />);
    expect((await screen.findByRole('alert')).textContent).toContain('요청 실패');
  });
});
