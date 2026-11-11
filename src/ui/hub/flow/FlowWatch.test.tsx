// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { FlowConfig, FlowSnapshot, FlowSymbolView } from '../../../shared/flow-types';
import type { FlowApi } from './api';
import { FlowWatch } from './FlowWatch';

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
  feed: 'ws', feedNote: null, ...over,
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

  it('lists each event once and shows an empty state', async () => {
    render(<FlowWatch api={apiOf(snap([view({ events: [] })]))} />);
    await screen.findByTestId('fw-panel-ARIAUSDT');
    expect(screen.queryByTestId('fw-events-ARIAUSDT')).toBeNull();
    expect(screen.getByText(/아직 없어요/)).toBeTruthy();
  });

  it('adds a symbol (suffix + csrf) and rejects a duplicate without calling save', async () => {
    const api = apiOf(snap([view()]));
    render(<FlowWatch api={api} />);
    await screen.findByTestId('fw-panel-ARIAUSDT');
    const input = screen.getByLabelText('추가할 심볼');
    fireEvent.change(input, { target: { value: 'ariausdt' } });
    fireEvent.click(screen.getByRole('button', { name: '추가' }));
    expect((await screen.findByRole('alert')).textContent).toContain('이미');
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
    await screen.findByTestId('fw-panel-ETHUSDT');
    fireEvent.click(screen.getByRole('button', { name: 'ETHUSDT 빼기' }));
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

  it('reports a failed first read', async () => {
    render(<FlowWatch api={{ snapshot: async () => { throw new Error('boom'); }, save: vi.fn() }} />);
    expect((await screen.findByRole('alert')).textContent).toContain('불러오지 못했어요');
  });
});
