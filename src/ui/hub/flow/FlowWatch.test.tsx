// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { FlowConfig, FlowSnapshot, FlowSymbolView } from '../../../shared/flow-types';
import type { FlowApi } from './api';
import { FlowWatch } from './FlowWatch';

// jsdom has no canvas / matchMedia: the chart module is stubbed, the bands logic is covered in TargetChart.test.tsx
vi.mock('lightweight-charts', () => { throw new Error('stubbed'); });

const T = 1_700_000_000_000;
const CFG = { symbol: 'ARIAUSDT', up: [0.29, 0.3], down: [0.27], flowThreshold: 1_000_000 };
const win = (buy: number, sell: number) => ({ buy, sell, net: buy - sell });
const view = (over: Partial<FlowSymbolView> = {}): FlowSymbolView => ({
  symbol: 'ARIAUSDT', cfg: CFG, price: 0.2843, priceAt: T, mark: 0.2841,
  windows: { m1: win(200_000, 100_000), m5: win(2_000_000, 500_000), h1: win(9_000_000, 8_000_000) }, liveSince: T - 3_600_000,
  oi: { value: 12_300_000, change1h: 0.06, change24h: -0.1 }, funding: { rate: 0.0006, nextAt: T + 72 * 60_000 },
  depth: [{ pct: 0.01, bid: 120_000, ask: 90_000, bidQty: 1, askQty: 1, truncated: false }, { pct: 0.02, bid: 300_000, ask: 250_000, bidQty: 1, askQty: 1, truncated: false }, { pct: 0.05, bid: 700_000, ask: 650_000, bidQty: 1, askQty: 1, truncated: true }],
  depthAt: T, spark: [0.27, 0.28, 0.2843], heat: [{ key: 'funding', label: '펀딩 높음' }],
  events: [{ at: T, kind: 'breakout', symbol: 'ARIAUSDT', level: 0.28, price: 0.2812, net: null }],
  feed: 'ws', feedNote: null,
  oiPrice: [
    { window: '5m', spanMin: 5, price: 0.004, oi: 0.012, kind: 'new-long' }, { window: '15m', spanMin: 15, price: -0.01, oi: -0.02, kind: 'long-liq' },
    { window: '1h', spanMin: 60, price: null, oi: null, kind: null },
  ],
  spotFlow: { state: 'ok', spotSymbol: 'ARIAUSDT', fut: { m5: win(2_000_000, 500_000), m15: win(3_000_000, 2_000_000) }, spot: { m5: win(900_000, 100_000), m15: win(1_000_000, 900_000) }, flag: 'spot-led', alpha: 'n/a' },
  walls: [{ side: 'ask', price: 0.2900, notional: 450_000, dist: 0.02, ageMs: 125_000, refills: 1, state: 'refilled' }],
  wallEvents: [{ at: T, kind: 'pull', side: 'bid', price: 0.28, notional: 300_000, spoof: true, refills: 0 }],
  large: {
    threshold: 25_000, sample: 400,
    m5: { buy: 300_000, sell: 700_000, buyCount: 3, sellCount: 5, sellNearHigh: 500_000, buyNearLow: 0 },
    m15: { buy: 900_000, sell: 1_100_000, buyCount: 8, sellCount: 9, sellNearHigh: 500_000, buyNearLow: 0 },
    recent: [{ at: T, price: 0.2843, quote: 80_000, side: 'sell', nearHigh: true, nearLow: false }],
  },
  fundingView: { rate: 0.0006, premium: 0.0004, side: 'long', stalled: true, priceChg1h: 0.001 },
  targets: {
    candles: [[T - 7_200_000, 0.27, 0.285, 0.269, 0.28], [T - 3_600_000, 0.28, 0.29, 0.278, 0.2843]],
    levels: [{ id: 'sw1', price: 0.29, lo: 0.2895, hi: 0.2905, kind: 'swing', side: 'up', label: '이전 고점' }],
    plan: { dir: 'long', entry: 0.27, stop: 0.26, risk: 0.01, r: [{ mult: 1.5, price: 0.285 }, { mult: 2, price: 0.29 }, { mult: 3, price: 0.3 }] },
    weakness: { dir: 'long', score: 2, active: true, signals: [{ key: 'net', label: '순매수 감소', on: true }, { key: 'oi', label: 'OI 감소', on: false }, { key: 'large', label: '고점 부근 큰 매도', on: true }] },
    zone: { lo: 0.289, hi: 0.292 }, asOf: T,
  },
  driver: {
    label: '추정',
    sweep: {
      up: { side: 'buy', pace: { m5: 400_000, m15: 100_000 }, steps: [
        { key: 'p2', label: '+2%', price: 0.29, dist: 0.02, cost: 800_000, truncated: false, minutes: { m5: 2, m15: 8 } },
        { key: 'level', label: '저항 0.2895', price: 0.2895, dist: 0.0183, cost: 700_000, truncated: false, minutes: { m5: 1.75, m15: 7 } },
        { key: 'p5', label: '+5%', price: 0.2985, dist: 0.05, cost: 2_500_000, truncated: true, minutes: { m5: 6.25, m15: 25 } },
      ] },
      down: { side: 'sell', pace: { m5: 0, m15: 0 }, steps: [{ key: 'p2', label: '-2%', price: 0.2786, dist: -0.02, cost: 600_000, truncated: false, minutes: { m5: null, m15: null } }] },
    },
    liq: { shorts: [{ side: 'short', price: 0.3, lo: 0.2985, hi: 0.3015, dist: 0.055, notional: 1_200_000 }], longs: [{ side: 'long', price: 0.26, lo: 0.2585, hi: 0.2615, dist: -0.085, notional: 900_000 }], basis: '추정 근거' },
    distribution: { score: 72, level: 'high', parts: { largeSell: 0.9, oiDrop: 0.5 } },
  },
  ...over,
});
const snap = (symbols: FlowSymbolView[]): FlowSnapshot => ({ at: T, csrf: 'tok', config: { v: 1, symbols: symbols.map((s) => s.cfg) }, symbols, egress: 'AWS' });
const apiOf = (s: FlowSnapshot): FlowApi & { save: ReturnType<typeof vi.fn> } => ({ snapshot: vi.fn(async () => s), save: vi.fn(async (_c: string, c: FlowConfig) => c) });

afterEach(cleanup);

describe('FlowWatch', () => {
  it('draws price, flow cards, OI, funding, depth, levels and events from one snapshot', async () => {
    render(<FlowWatch api={apiOf(snap([view()]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    expect(within(p).getByTestId('fw-price-ARIAUSDT').textContent).toContain('0.2843');
    // headline net == buy - sell shown next to it
    const m5 = within(p).getByTestId('fw-net-5분');
    expect(m5.textContent).toContain('+1.50M');
    expect(m5.textContent).toContain('매수 2.00M');
    expect(m5.textContent).toContain('매도 500K');
    expect(within(p).getByTestId('fw-net-1분').textContent).toContain('+100K');
    expect(within(p).getByTestId('fw-oi').textContent).toMatch(/\$12\.30M.*1시간 \+6\.0%.*24시간 -10\.0%/);
    expect(within(p).getByTestId('fw-funding').textContent).toContain('+0.0600%');
    expect(within(p).getByTestId('fw-depth-5').textContent).toContain('≥ 700K');
    expect(within(p).getByTestId('fw-depth-1').textContent).not.toContain('≥');
    expect(within(p).getByText('펀딩 높음')).toBeTruthy();
    expect(within(p).getByTestId('fw-events-ARIAUSDT').textContent).toContain('0.2800 돌파');
  });

  it('driver view: every figure is labelled 추정, sweep cost + minutes, liquidation clusters and the distribution score', async () => {
    render(<FlowWatch api={apiOf(snap([view()]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    const d = within(p).getByTestId('fw-driver');
    expect(within(d).getByTestId('fw-driver-label').textContent).toBe('추정');
    expect(d.querySelectorAll('.fw-est').length).toBeGreaterThanOrEqual(4); // block + 3 column headings
    const buy = within(d).getByTestId('fw-sweep-buy').textContent!;
    expect(buy).toContain('+2%'); expect(buy).toContain('$800.0K'); expect(buy).toContain('2분'); expect(buy).toContain('8분'); expect(buy).toContain('≥ $2.50M');
    expect(within(d).getByTestId('fw-sweep-sell').textContent).toContain('—'); // flow not selling: no minutes
    expect(within(d).getByTestId('fw-liq').textContent).toMatch(/\$1\.20M/);
    const dist = within(d).getByTestId('fw-dist').textContent!;
    expect(dist).toContain('72'); expect(dist).toContain('90%');
    expect(d.textContent).not.toMatch(/RSI|이동평균|MA\s?크로스/);
  });

  it('lists each event once and shows an empty state', async () => {
    render(<FlowWatch api={apiOf(snap([view({ events: [] })]))} />);
    await screen.findByTestId('fw-panel-ARIAUSDT');
    expect(screen.queryByTestId('fw-events-ARIAUSDT')).toBeNull();
    expect(screen.getByText(/아직 없어요/)).toBeTruthy();
  });

  it('adds a symbol (suffix + csrf); a symbol already watched is only selected, nothing is saved', async () => {
    const api = apiOf(snap([view()]));
    render(<FlowWatch api={api} />);
    await screen.findByTestId('fw-panel-ARIAUSDT');
    const input = screen.getByLabelText('추가할 심볼');
    fireEvent.change(input, { target: { value: 'ariausdt' } });
    fireEvent.click(screen.getByRole('button', { name: '추가' }));
    await waitFor(() => expect((input as HTMLInputElement).value).toBe(''));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'btc' } });
    fireEvent.click(screen.getByRole('button', { name: '추가' }));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    const [csrf, cfg] = api.save.mock.calls[0] as [string, FlowConfig];
    expect(csrf).toBe('tok');
    expect(cfg.symbols.map((s) => s.symbol)).toEqual(['ARIAUSDT', 'BTCUSDT']);
    expect(cfg.symbols[1]).toMatchObject({ up: [], down: [], flowThreshold: 1_000_000 });
  });

  it('shows the server error when adding fails', async () => {
    const api = apiOf(snap([view()]));
    api.save.mockRejectedValueOnce(new Error('NOPEUSDT: 없는 심볼'));
    render(<FlowWatch api={api} />);
    await screen.findByTestId('fw-panel-ARIAUSDT');
    fireEvent.change(screen.getByLabelText('추가할 심볼'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: '추가' }));
    expect((await screen.findByRole('alert')).textContent).toContain('없는 심볼');
  });

  it('removes a symbol, but not the last one', async () => {
    const eth = view({ symbol: 'ETHUSDT', cfg: { ...CFG, symbol: 'ETHUSDT' } });
    const api = apiOf(snap([view(), eth]));
    render(<FlowWatch api={api} />);
    await screen.findByTestId('fw-panel-ARIAUSDT');
    fireEvent.click(screen.getByTestId('fw-chip-ETHUSDT'));
    fireEvent.click(await screen.findByRole('button', { name: 'ETHUSDT 빼기' }));
    await waitFor(() => expect(api.save).toHaveBeenCalled());
    expect((api.save.mock.calls[0] as [string, FlowConfig])[1].symbols.map((s) => s.symbol)).toEqual(['ARIAUSDT']);
    cleanup();
    render(<FlowWatch api={apiOf(snap([view()]))} />);
    expect((await screen.findByRole('button', { name: 'ARIAUSDT 빼기' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('edits levels and the threshold; bad text is refused locally', async () => {
    const api = apiOf(snap([view()]));
    render(<FlowWatch api={api} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    fireEvent.click(within(p).getByRole('button', { name: '레벨 · 알림 설정' }));
    const form = within(p).getByRole('form', { name: 'ARIAUSDT 알림 설정' });
    const [up, down, th] = within(form).getAllByRole('textbox') as HTMLInputElement[];
    fireEvent.change(up!, { target: { value: '0.29, abc' } });
    fireEvent.click(within(form).getByRole('button', { name: '저장' }));
    expect((await within(form).findByRole('alert')).textContent).toContain('위 레벨');
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.change(up!, { target: { value: '0.31, 0.29' } });
    fireEvent.change(down!, { target: { value: '0.25' } });
    fireEvent.change(th!, { target: { value: '2m' } });
    fireEvent.click(within(form).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(api.save).toHaveBeenCalled());
    expect((api.save.mock.calls[0] as [string, FlowConfig])[1].symbols[0]).toEqual({ symbol: 'ARIAUSDT', up: [0.29, 0.31], down: [0.25], flowThreshold: 2_000_000 });
  });

  it('shows the v2 sections from the same snapshot', async () => {
    render(<FlowWatch api={apiOf(snap([view()]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    expect(within(p).getByTestId('fw-oiprice-5m').textContent).toContain('신규 롱');
    expect(within(p).getByTestId('fw-oiprice-15m').textContent).toContain('롱 청산');
    expect(within(p).getByTestId('fw-oiprice-1h').textContent).toContain('모으는 중');
    expect(within(p).getByTestId('fw-spot-flag').textContent).toBe('현물 선행');
    expect(within(p).getByTestId('fw-spot').textContent).toContain('+800K');
    expect(p.textContent).toContain('Alpha n/a');
    expect(within(p).getByTestId('fw-walls').textContent).toContain('매도벽');
    expect(within(p).getByTestId('fw-wall-events').textContent).toContain('스푸핑 의심');
    expect(within(p).getByTestId('fw-large-recent').textContent).toContain('고점 부근');
    expect(within(p).getByTestId('fw-large-recent').textContent).toContain('$80.0K');
    expect(within(p).getByTestId('fw-large-recent').textContent).toContain('281K개 @ 0.2843');
    expect(within(p).getByTestId('fw-large').textContent).toContain('$700.0K');
    expect(p.textContent).toContain('기준 ≥ $25.0K');
    expect(within(p).getByTestId('fw-weak').textContent).toContain('플로우 약화');
    expect(within(p).getByTestId('fw-zone').textContent).toContain('0.2890–0.2920');
    expect(within(p).getByTestId('fw-crowd').textContent).toContain('롱 쏠림');
  });

  it('headline taker net equals buy minus sell in the cards and the spot table', async () => {
    const v = view();
    render(<FlowWatch api={apiOf(snap([v]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    const m5 = v.windows!.m5;
    expect(m5.net).toBe(m5.buy - m5.sell);
    expect(within(p).getByTestId('fw-net-5분').textContent).toContain('+1.50M');
    // the futures 5m row of the spot table is the same window
    expect(v.spotFlow.fut.m5.net).toBe(m5.net);
    expect(within(p).getByTestId('fw-spot').textContent).toContain('+1.50M');
  });

  it('shows n/a for a coin with no spot market', async () => {
    render(<FlowWatch api={apiOf(snap([view({ spotFlow: { state: 'none', spotSymbol: null, fut: { m5: win(1, 1), m15: win(1, 1) }, spot: null, flag: 'n/a', alpha: 'n/a' } })]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    expect(within(p).getByTestId('fw-spot-flag').textContent).toBe('n/a');
    expect(p.textContent).toContain('현물 마켓 없음');
  });

  it('empty blocks fold into one line: no walls, $0 large trades, no spot market', async () => {
    const zero = { buy: 0, sell: 0, buyCount: 0, sellCount: 0, sellNearHigh: 0, buyNearLow: 0 };
    render(<FlowWatch api={apiOf(snap([view({ walls: [], wallEvents: [], large: { threshold: 20_000, sample: 10, m5: zero, m15: zero, recent: [] }, spotFlow: { state: 'none', spotSymbol: null, fut: { m5: win(1, 1), m15: win(1, 1) }, spot: null, flag: 'n/a', alpha: 'n/a' } })]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    expect(within(p).getByTestId('fw-walls-fold').textContent).toContain('눈에 띄는 벽 없음');
    expect(within(p).getByTestId('fw-large-fold').textContent).toContain('없음');
    expect(within(p).getByTestId('fw-spot-fold').textContent).toContain('n/a');
    expect(within(p).queryByTestId('fw-walls')).toBeNull();
    expect(within(p).queryByTestId('fw-large')).toBeNull();
    expect(within(p).queryByTestId('fw-spot')).toBeNull();
  });
  it('blocks with content stay open', async () => {
    render(<FlowWatch api={apiOf(snap([view()]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    expect(within(p).queryByTestId('fw-walls-fold')).toBeNull();
    expect(within(p).queryByTestId('fw-large-fold')).toBeNull();
    expect(within(p).queryByTestId('fw-spot-fold')).toBeNull();
    expect(within(p).getByTestId('fw-spot')).toBeTruthy();
  });
  it('shows one panel at a time and switches with the chips', async () => {
    const eth = view({ symbol: 'ETHUSDT', cfg: { ...CFG, symbol: 'ETHUSDT' } });
    render(<FlowWatch api={apiOf(snap([view(), eth]))} />);
    await screen.findByTestId('fw-panel-ARIAUSDT');
    expect(screen.queryByTestId('fw-panel-ETHUSDT')).toBeNull();
    fireEvent.click(screen.getByTestId('fw-chip-ETHUSDT'));
    expect(await screen.findByTestId('fw-panel-ETHUSDT')).toBeTruthy();
    expect(screen.queryByTestId('fw-panel-ARIAUSDT')).toBeNull();
  });

  it('at the live cap a new symbol replaces the least recently viewed one and says so', async () => {
    const names = ['ARIAUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT'];
    const api = apiOf(snap(names.map((n) => view({ symbol: n, cfg: { ...CFG, symbol: n } }))));
    render(<FlowWatch api={api} />);
    await screen.findByTestId('fw-panel-ARIAUSDT');
    fireEvent.click(screen.getByTestId('fw-chip-SOLUSDT'));
    fireEvent.change(screen.getByLabelText('추가할 심볼'), { target: { value: 'pepe' } });
    fireEvent.click(screen.getByRole('button', { name: '추가' }));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    const symbols = (api.save.mock.calls[0] as [string, FlowConfig])[1].symbols.map((x) => x.symbol);
    expect(symbols).toHaveLength(6);
    expect(symbols).toContain('PEPEUSDT');
    expect(symbols).toContain('SOLUSDT');
    expect(symbols).not.toContain('ARIAUSDT');
    expect((await screen.findByText(/가장 오래 안 본/)).textContent).toContain('ARIAUSDT');
  });

  it('saves entry and stop together, and refuses one without the other', async () => {
    const api = apiOf(snap([view()]));
    render(<FlowWatch api={api} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    fireEvent.click(within(p).getByRole('button', { name: '레벨 · 알림 설정' }));
    const form = within(p).getByRole('form', { name: 'ARIAUSDT 알림 설정' });
    const boxes = within(form).getAllByRole('textbox') as HTMLInputElement[];
    fireEvent.change(boxes[3]!, { target: { value: '0.27' } });
    fireEvent.click(within(form).getByRole('button', { name: '저장' }));
    expect((await within(form).findByRole('alert')).textContent).toContain('같이');
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.change(boxes[4]!, { target: { value: '0.26' } });
    fireEvent.click(within(form).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(api.save).toHaveBeenCalled());
    expect((api.save.mock.calls[0] as [string, FlowConfig])[1].symbols[0]).toMatchObject({ entry: 0.27, stop: 0.26 });
  });

  it('reports a failed first read', async () => {
    render(<FlowWatch api={{ snapshot: async () => { throw new Error('boom'); }, save: vi.fn() }} />);
    expect((await screen.findByRole('alert')).textContent).toContain('불러오지 못했어요');
  });
});
