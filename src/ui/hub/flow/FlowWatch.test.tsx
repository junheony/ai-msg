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

/** L3 is closed by default: open one tab (the panel shows one at a time). */
const openTab = (p: HTMLElement, key: string) => { fireEvent.click(within(p).getByTestId(`fw-tab-${key}`)); return within(p).getByTestId(`fw-tabpanel-${key}`); };

describe('FlowWatch', () => {
  it('draws price and, in the closed-by-default details, flow cards, OI, funding, depth and events from one snapshot', async () => {
    render(<FlowWatch api={apiOf(snap([view()]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    expect(within(p).getByTestId('fw-price-ARIAUSDT').textContent).toContain('0.2843');
    // L3 is closed: none of the detail blocks is in the page yet
    for (const id of ['fw-net-5분', 'fw-oi', 'fw-funding', 'fw-depth-5', 'fw-events-ARIAUSDT', 'fw-driver']) expect(within(p).queryByTestId(id)).toBeNull();
    const flow = openTab(p, 'flow');
    // headline net == buy - sell shown next to it
    const m5 = within(flow).getByTestId('fw-net-5분');
    expect(m5.textContent).toContain('+1.50M');
    expect(m5.textContent).toContain('매수 2.00M');
    expect(m5.textContent).toContain('매도 500K');
    expect(within(flow).getByTestId('fw-net-1분').textContent).toContain('+100K');
    expect(within(flow).getByTestId('fw-oi').textContent).toMatch(/\$12\.30M.*1시간 \+6\.0%.*24시간 -10\.0%/);
    expect(within(flow).getByTestId('fw-funding').textContent).toContain('+0.0600%');
    expect(within(flow).getByText('펀딩 높음')).toBeTruthy();
    const depth = openTab(p, 'depth');
    expect(within(depth).getByTestId('fw-depth-5').textContent).toContain('≥ 700K');
    expect(within(depth).getByTestId('fw-depth-1').textContent).not.toContain('≥');
    expect(within(openTab(p, 'events')).getByTestId('fw-events-ARIAUSDT').textContent).toContain('0.2800 돌파');
    expect(within(p).queryByTestId('fw-depth-5')).toBeNull(); // one tab at a time
  });

  /** Five-minute bars for a box 0.255~0.28 around a 0.27 pivot (last 3 h before T). */
  const box5 = (): FlowSymbolView['targets']['candles'] => {
    const turns = [0.262, 0.255, 0.27, 0.262, 0.27, 0.26, 0.28, 0.27, 0.2706, 0.2694, 0.2704, 0.2696, 0.2705], closes: number[] = [];
    for (let i = 1; i < turns.length; i++) for (let j = 1; j <= 3; j++) closes.push(turns[i - 1]! + ((turns[i]! - turns[i - 1]!) * j) / 3);
    return closes.map((c, i) => { const o = i === 0 ? turns[0]! : closes[i - 1]!; return [T - (closes.length - 1 - i) * 300_000, o, Math.max(o, c), Math.min(o, c), c]; });
  };
  const nearView = (over: Partial<FlowSymbolView> = {}) => { const b = view(); return view({ price: 0.2705, targets: { ...b.targets, candles5: box5() }, ...over }); };

  it('L1 hero: status chip + one big conclusion line, one action line, then 박스 · 저항 · 지지 chips — no 추정 badge in the hero', async () => {
    render(<FlowWatch api={apiOf(snap([nearView()]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    const h = within(p).getByTestId('fw-hero');
    const main = h.querySelector('.fw-hero-main')!;
    // the status chip comes before the conclusion
    expect([...main.children].map((e) => e.getAttribute('data-testid'))).toEqual(['fw-bias', 'fw-verdict']);
    expect(within(h).getByTestId('fw-bias').textContent).toBe('중립');
    expect(within(h).getByTestId('fw-verdict').textContent).toBe('0.27 지키는지 확인');
    expect(within(h).getByTestId('fw-action').textContent).toContain('관망');
    expect(h.textContent).not.toContain('추정');
    expect(h.textContent).not.toMatch(/0\.1783|0\.3543|롱 우세/);
    const keys = within(h).getByTestId('fw-keys');
    expect(within(keys).getByTestId('fw-box').textContent).toBe('박스0.255~0.28');
    expect(within(keys).getByTestId('fw-res').querySelector('b')!.textContent).toBe('0.28');
    expect(within(keys).getByTestId('fw-sup').querySelector('b')!.textContent).toBe('0.255');
    // the folded 근거 only adds what the chips do not say (cost / time) — never the price again
    const why = within(h).queryByTestId('fw-why');
    if (why) { expect(why.hasAttribute('open')).toBe(false); expect(why.textContent).not.toMatch(/0\.28\b|0\.255/); }
  });

  const VALID = Date.UTC(2026, 10, 11, 17, 40); // 2026-11-12 02:40 KST
  it('L1 proposal cards: active frozen ones only; an expired one is gone', async () => {
    const P = (id: string, over: Partial<NonNullable<FlowSnapshot['proposals']>[number]>) => ({ id, symbol: 'ARIAUSDT', side: 'short' as const, type: 'reject', entry: 0.28, stop: 0.2885, t1: 0.27, t2: 0.255, box: null, validUntil: VALID, status: '대기', created: null, ...over });
    const s = snap([nearView()]);
    s.at = VALID - 3 * 3_600_000; s.proposals = [P('P2', {}), P('P1', { side: 'range', type: 'range', entry: null, stop: null, t1: null, t2: null, validUntil: null, box: { lo: 0.255, hi: 0.28, pivot: 0.27 } }), P('P9', { validUntil: VALID - 3 * 3_600_000 - 1 })];
    render(<FlowWatch api={apiOf(s)} />);
    const cards = await screen.findAllByTestId('fw-prop');
    expect(cards.map((c) => c.textContent).join('|')).not.toContain('진입');
    expect(cards.map((c) => c.querySelector('span')!.textContent)).toEqual([
      '0.28 숏 추천 · 조건 충족 0.28 · 손절 0.2885 · 목표 0.27/0.255 · 대기 · 유효 02:40',
      'P1 박스권 콜 · 박스 0.255~0.28 · 피벗 0.27 · 대기',
    ]);
  });

  it('차트 주기 스위치: 1m 5m 15m 1h 4h, 기본 5m, 선택은 심볼별로 기억', async () => {
    localStorage.clear();
    render(<FlowWatch api={apiOf(snap([nearView()]))} />);
    const sw = await screen.findByTestId('fw-tfs');
    expect([...sw.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['1m', '5m', '15m', '1h', '4h']);
    expect(within(sw).getByTestId('fw-tf-5m').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(sw).getByTestId('fw-tf-1h'));
    expect(within(sw).getByTestId('fw-tf-1h').getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem('flow.tf.ARIAUSDT')).toBe('1h');
    cleanup();
    render(<FlowWatch api={apiOf(snap([nearView()]))} />);
    expect((await screen.findByTestId('fw-tf-1h')).getAttribute('aria-pressed')).toBe('true');
    localStorage.clear();
  });

  it('L2 core rail: always drawn beside the chart (not in a folded tab) with every number of the brief, n/a as —', async () => {
    render(<FlowWatch api={apiOf(snap([view()]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    const rail = within(p).getByTestId('fw-rail');
    expect(rail.closest('[role=tabpanel]')).toBeNull();
    // two tiers per row (design re-review 2026-11-17): label · figure (strong) · one quiet line (small) · a reading as its own chip
    const part = (id: string) => { const li = within(rail).getByTestId(id); return { label: li.querySelector(':scope > b')!.textContent, value: li.querySelector('.fw-rv > strong')!.textContent, sub: li.querySelector('.fw-rv > small')?.textContent ?? null, chip: li.querySelector('.fw-rchip')?.textContent ?? null }; };
    expect(part('fw-rb-net')).toEqual({ label: '순매수', value: '+1.50M', sub: expect.stringMatching(/^5분 · 1시간 /), chip: null });
    expect(part('fw-rb-oi')).toEqual({ label: 'OI', value: '+1.20%', sub: '5분 · 1시간 —', chip: '신규롱' }); // 1h not readable yet
    expect(part('fw-rb-funding')).toMatchObject({ label: '펀딩', value: '+0.0600%', sub: '프리미엄 +0.040%' });
    expect(part('fw-rb-wall')).toMatchObject({ label: '가까운 벽', value: expect.stringContaining('0.29') });
    expect(part('fw-rb-wall').sub).toContain('450K'); expect(part('fw-rb-wall').sub).toContain('아래 없음');
    expect(part('fw-rb-sweep')).toEqual({ label: '스윕', value: '위 $800.0K', sub: '±2% · 아래 $600.0K', chip: null });
    // the reading never rides inside the figure line (that is what wrapped 「OI 5분 -1.84% · 1시간 -2.13% · 롱청산」 onto two lines)
    for (const li of within(rail).getByTestId('fw-rail-core').querySelectorAll('li')) expect(li.querySelector('.fw-rv > strong')!.textContent).not.toMatch(/·/);
    expect(within(rail).getByTestId('fw-rb-oi').querySelector('.fw-rchip')!.className).toContain('pos'); // 신규롱 keeps its tone on the chip
    // 모든 핵심 행은 접는 칸 없이 레일에 바로 보인다
    const core = within(p).getByTestId('fw-rail-core');
    for (const id of ['fw-rb-net', 'fw-rb-oi', 'fw-rb-sweep', 'fw-rb-funding', 'fw-rb-wall']) expect(within(core).getByTestId(id)).toBeTruthy();
    expect(within(rail).queryByTestId('fw-rail-more')).toBeNull();
    // 분산 점수는 청산 · 스윕 탭에 한 번만 — 엣지 · 레일에는 없다
    expect(within(p).getByTestId('fw-edge').textContent).not.toContain('분산');
    expect(within(rail).queryByTestId('fw-rb-dist')).toBeNull();
    expect(within(rail).getAllByTestId('fw-rb-event').length).toBeLessThanOrEqual(5);
    expect(within(rail).getAllByTestId('fw-rb-event').map((x) => x.textContent).join('|')).toContain('0.2800 돌파');
    expect(within(p).getByTestId('fw-casestudy').getAttribute('href')).toBe('#teardown');
    cleanup();
    // nothing read yet (no windows, no book, no OI): the rail is still there, every figure a dash
    const empty = view({ windows: null, depth: null, walls: [], wallEvents: [], events: [], oiPrice: [], oi: { value: null, change1h: null, change24h: null }, funding: { rate: null, nextAt: null }, fundingView: { rate: null, premium: null, side: null, stalled: false, priceChg1h: null } });
    empty.driver = { label: '추정', sweep: null, liq: null, distribution: { score: null, level: 'unknown', parts: { largeSell: null, oiDrop: null } } };
    render(<FlowWatch api={apiOf(snap([empty]))} />);
    const r2 = within(await screen.findByTestId('fw-panel-ARIAUSDT')).getByTestId('fw-rail');
    expect(within(r2).getByTestId('fw-rb-net').textContent).toBe('순매수—5분 · 1시간 —');
    expect(within(r2).getByTestId('fw-rb-sweep').textContent).toBe('스윕위 —±2% · 아래 —');
    expect(within(r2).queryByTestId('fw-rb-dist')).toBeNull();
  });

  it('MM 신호: 펀딩 쏠림·호가 쏠림이 엣지 칸에 오고 변수명은 없다', async () => {
    const q = view();
    const v = view({
      wallEvents: [], depth: [{ pct: 0.01, bid: 300_000, ask: 100_000, bidQty: 1, askQty: 1, truncated: false }],
      oiPrice: [{ window: '15m', spanMin: 15, price: 0, oi: 0, kind: 'flat' }], large: { ...q.large, m15: { ...q.large.m15, sellNearHigh: 0, buyNearLow: 0 } },
      driver: { ...q.driver, distribution: { score: 10, level: 'low', parts: { largeSell: 0, oiDrop: 0 } } }, targets: { ...q.targets, weakness: { dir: 'long', score: 0, active: false, signals: [] } },
    }); // 조용한 장 — 엣지 칸이 6줄 상한에 걸리지 않게
    render(<FlowWatch api={apiOf(snap([v]))} />);
    await screen.findByTestId('fw-panel-ARIAUSDT');
    const txt = screen.getAllByTestId('fw-rb-mm').map((e) => e.textContent).join(' ');
    expect(txt).toContain('롱 쏠림 — 아래쪽(하락) 압력');
    expect(txt).toContain('아래 호가가 두꺼움');
    expect(txt).toContain('체결 뒤');
    expect(txt).not.toMatch(/markout|skew|informed/i);
  });

  it('rail: no walls on either side → one line 「근처 벽 없음」; no events → no empty events block', async () => {
    render(<FlowWatch api={apiOf(snap([view({ walls: [], wallEvents: [], events: [] })]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    expect(within(p).getByTestId('fw-rb-wall').textContent).toContain('근처 벽 없음');
    expect(within(p).getByTestId('fw-rb-wall').textContent).not.toContain('—');
    expect(within(p).queryByTestId('fw-rb-events')).toBeNull();
  });

  it('L2 edge column lists only what differs and highlights nothing on the first look; nothing differs → no column', async () => {
    render(<FlowWatch api={apiOf(snap([view()]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    const e = within(p).getByTestId('fw-edge'); // always visible (not a 상세 tab)
    expect(within(p).queryByTestId('fw-tab-edge')).toBeNull(); expect(e.closest('[role=tabpanel]')).toBeNull();
    const labels = within(e).getAllByTestId('fw-edge-item').map((x) => x.querySelector('b')!.textContent);
    expect(labels).toEqual(expect.arrayContaining(['벽 취소', 'OI 15분', '큰 체결', '플로우 약화']));
    expect(labels).not.toContain('분산 점수'); // drawn once, in the 청산 · 스윕 tab
    expect(e.querySelector('.fresh')).toBeNull();
    cleanup();
    const quietView = view({
      wallEvents: [], walls: [], oiPrice: [{ window: '15m', spanMin: 15, price: 0, oi: 0, kind: 'flat' }],
      large: { threshold: 20_000, sample: 10, m5: { buy: 0, sell: 0, buyCount: 0, sellCount: 0, sellNearHigh: 0, buyNearLow: 0 }, m15: { buy: 0, sell: 0, buyCount: 0, sellCount: 0, sellNearHigh: 0, buyNearLow: 0 }, recent: [] },
    });
    quietView.fundingView = { ...quietView.fundingView, rate: 0.0001 }; // 펀딩 쏠림(MM 엣지)도 조용하게
    quietView.driver.distribution = { score: 10, level: 'low', parts: { largeSell: 0, oiDrop: 0 } };
    quietView.targets = { ...quietView.targets, weakness: { dir: 'long', score: 0, active: false, signals: [] } };
    render(<FlowWatch api={apiOf(snap([quietView]))} />);
    await screen.findByTestId('fw-panel-ARIAUSDT');
    expect(screen.queryByTestId('fw-tab-edge')).toBeNull(); expect(screen.queryByTestId('fw-edge')).toBeNull();
  });

  it('driver view: estimates carry ≈ (추정 once, beside the tabs), sweep cost + minutes, liquidation clusters and the distribution score', async () => {
    render(<FlowWatch api={apiOf(snap([view()]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    const d = within(openTab(p, 'driver')).getByTestId('fw-driver');
    const shown = d.cloneNode(true) as HTMLElement; shown.querySelector('[data-testid="fw-dnote"]')!.remove(); // the closed note quotes the server's basis
    expect(shown.textContent).not.toContain('추정'); // said once, beside the tab row
    expect(within(p).getByTestId('fw-est-note').textContent).toBe('추정치 포함 ⓘ');
    const buy = within(d).getByTestId('fw-sweep-buy').textContent!;
    expect(buy).toContain('+2%'); expect(buy).toContain('≈ $800.0K'); expect(buy).toContain('2분'); expect(buy).toContain('8분'); expect(buy).toContain('≥ $2.50M');
    expect(buy).not.toContain('≈ ≥'); // a cost past the visible book is `≥`, not `≈ ≥`
    const sell = within(d).getByTestId('fw-sweep-sell'); // flow not selling: no pace → its rows show — in the shared time column
    expect(sell.textContent).not.toContain('— · —');
    expect(within(d).getByTestId('fw-sweep').textContent).toContain('걸리는 시간');
    expect(buy).not.toContain('+2.0%'); // `+2%` is its own distance: no `+2% +2.0%`
    expect(within(d).getByTestId('fw-liq').textContent).toMatch(/≈ \$1\.20M/);
    const dist = within(d).getByTestId('fw-dist').textContent!;
    expect(dist).toContain('72'); expect(dist).toContain('90%');
    expect(d.textContent).not.toMatch(/RSI|이동평균|MA\s?크로스/);
    // how it was estimated is folded, closed by default
    expect(within(d).getByTestId('fw-dnote').hasAttribute('open')).toBe(false);
  });

  it('no events → no events tab and no empty-state text', async () => {
    render(<FlowWatch api={apiOf(snap([view({ events: [] })]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    expect(within(p).queryByTestId('fw-tab-events')).toBeNull();
    expect(screen.queryByText(/아직 없어요/)).toBeNull();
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

  it('shows the v2 sections from the same snapshot, each in its own closed-by-default tab', async () => {
    render(<FlowWatch api={apiOf(snap([view()]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    const oi = openTab(p, 'oi');
    expect(within(oi).getByTestId('fw-oiprice-5m').textContent).toContain('신규 롱');
    expect(within(oi).getByTestId('fw-oiprice-15m').textContent).toContain('롱 청산');
    expect(within(oi).getByTestId('fw-oiprice-1h').textContent).toContain('모으는 중');
    expect(within(oi).getByTestId('fw-spot-flag').textContent).toBe('현물 선행');
    expect(within(oi).getByTestId('fw-spot').textContent).toContain('+800K');
    expect(p.textContent).not.toContain('Alpha');
    const depth = openTab(p, 'depth');
    expect(within(depth).getByTestId('fw-walls').textContent).toContain('매도벽');
    expect(within(depth).getByTestId('fw-wall-events').textContent).toContain('스푸핑 의심');
    const large = openTab(p, 'large');
    expect(within(large).getByTestId('fw-large-recent').textContent).toContain('고점 부근');
    expect(within(large).getByTestId('fw-large-recent').textContent).toContain('$80.0K');
    expect(within(large).getByTestId('fw-large-recent').textContent).toContain('281K개 @ 0.2843');
    expect(within(large).getByTestId('fw-large').textContent).toContain('$700.0K');
    expect(large.textContent).toContain('기준 ≥ $25.0K');
    expect(within(p).getByTestId('fw-edge').textContent).toContain('부분 익절 0.2890–0.2920');
    expect(within(openTab(p, 'flow')).getByTestId('fw-crowd').textContent).toContain('롱 쏠림');
  });

  it('headline taker net equals buy minus sell in the cards and the spot table', async () => {
    const v = view();
    render(<FlowWatch api={apiOf(snap([v]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    const m5 = v.windows!.m5;
    expect(m5.net).toBe(m5.buy - m5.sell);
    expect(within(openTab(p, 'flow')).getByTestId('fw-net-5분').textContent).toContain('+1.50M');
    // the futures 5m row of the spot table is the same window
    expect(v.spotFlow.fut.m5.net).toBe(m5.net);
    expect(within(openTab(p, 'oi')).getByTestId('fw-spot').textContent).toContain('+1.50M');
  });

  it('hides what is n/a or empty: no spot block, no wall / large / events tab, no "n/a" or "$0" anywhere', async () => {
    const zero = { buy: 0, sell: 0, buyCount: 0, sellCount: 0, sellNearHigh: 0, buyNearLow: 0 };
    render(<FlowWatch api={apiOf(snap([view({ walls: [], wallEvents: [], events: [], depth: null, large: { threshold: 20_000, sample: 10, m5: zero, m15: zero, recent: [] }, spotFlow: { state: 'none', spotSymbol: null, fut: { m5: win(1, 1), m15: win(1, 1) }, spot: null, flag: 'n/a', alpha: 'n/a' } })]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    for (const k of ['depth', 'large', 'events']) expect(within(p).queryByTestId(`fw-tab-${k}`)).toBeNull();
    expect(within(openTab(p, 'oi')).queryByTestId('fw-spot')).toBeNull();
    expect(p.textContent).not.toMatch(/n\/a|눈에 띄는 벽|\$0\b|불러오는 중/);
  });
  it('L3 is closed by default, opens one tab at a time and closes again', async () => {
    render(<FlowWatch api={apiOf(snap([view()]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    expect(within(p).queryByRole('tabpanel')).toBeNull();
    openTab(p, 'depth');
    expect(within(p).getAllByRole('tabpanel')).toHaveLength(1);
    openTab(p, 'large');
    expect(within(p).getAllByRole('tabpanel')).toHaveLength(1);
    expect(within(p).queryByTestId('fw-tabpanel-depth')).toBeNull();
    fireEvent.click(within(p).getByTestId('fw-tab-large'));
    expect(within(p).queryByRole('tabpanel')).toBeNull();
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

// legibility 20261117 (오너 「가독성이 쓰레기」): 표 숫자 겹침 · 추정 남발 · 개발자 글자 — the parts jsdom can check.
// (jsdom has no layout: the pixel check runs in the job's shot script at 1440 / 390; these pin the structure that makes it hold.)
describe('FlowWatch legibility', () => {
  const longView = () => {
    const b = view();
    return view({ price: 0.003581, driver: { ...b.driver,
      sweep: {
        up: { side: 'buy', pace: { m5: 1, m15: 1 }, steps: [
          { key: 'level', label: '저항 0.003608', price: 0.003608, dist: 0.0075, cost: 38_600, truncated: false, minutes: { m5: 19, m15: 51 } },
          { key: 'p2', label: '+2%', price: 0.00365, dist: 0.02, cost: 102_800, truncated: false, minutes: { m5: 50, m15: 135 } },
          { key: 'p5', label: '+5%', price: 0.00376, dist: 0.05, cost: 228_300, truncated: true, minutes: { m5: 112, m15: 302 } },
        ] },
        down: { side: 'sell', pace: { m5: 0, m15: 0 }, steps: [{ key: 'level', label: '지지 0.003540', price: 0.00354, dist: -0.009, cost: 64_600, truncated: false, minutes: { m5: null, m15: null } }] },
      },
      liq: { basis: '최근 24시간 OI 증가분으로 어림',
        shorts: [0.003958, 0.004083, 0.004637].map((p, i) => ({ side: 'short' as const, price: p, lo: p * 0.99, hi: p * 1.01, dist: p / 0.003581 - 1, notional: [6_810_000, 8_800_000, 6_850_000][i]! })),
        longs: [0.003389, 0.003179, 0.003050, 0.002953].map((p, i) => ({ side: 'long' as const, price: p, lo: p * 0.99, hi: p * 1.01, dist: p / 0.003581 - 1, notional: [12_540_000, 29_460_000, 4_100_000, 20_870_000][i]! })) },
    } });
  };

  it('driver tables are real tables: every money / price / % cell is its own right-aligned cell, never two numbers in one', async () => {
    render(<FlowWatch api={apiOf(snap([longView()]))} />);
    const d = within(openTab(await screen.findByTestId('fw-panel-ARIAUSDT'), 'driver')).getByTestId('fw-driver');
    const tables = d.querySelectorAll('table.fw-dt');
    expect(tables).toHaveLength(2); // 스윕 사다리 (↑ · ↓) · 청산 사다리 — two columns, side by side when wide
    for (const td of d.querySelectorAll('td')) {
      if (td.classList.contains('lb')) continue; // the 구간 label (`저항 0.003608 +0.8%`) may wrap; it has no neighbour on its left
      expect(td.classList.contains('n')).toBe(true);
      // one figure per cell: money, a percentage or a price — the old `0.003958 +10.7%` + `$6.81M` packing is what overlapped
      expect((td.textContent!.match(/\$[\d.,]+[KM]?|[+-]?\d[\d.,]*%|\d\.\d{4,}/g) ?? []).length).toBeLessThanOrEqual(1);
    }
    // the liquidation ladder: one row per cluster, shorts (above) then longs (below), each with price · distance · size
    const liq = within(d).getByTestId('fw-liq');
    const rows = () => [...liq.querySelectorAll('tbody tr:not(.grp)')];
    expect(rows()).toHaveLength(6); // the 3 biggest per side; the 4th long (≈ $4.10M) waits behind 「전체 보기」
    for (const r of rows()) expect(r.querySelectorAll('td.n')).toHaveLength(3);
    expect([...rows()[0]!.querySelectorAll('td')].map((c) => c.className)).toEqual(['n px', 'n strong', 'n sub']); // 가격 · 규모 · 거리
    expect(liq.textContent).toContain('≈ $29.46M'); expect(liq.textContent).not.toContain('$4.10M');
    expect([...liq.querySelectorAll('.grp th')].map((x) => x.textContent)).toEqual(['숏 청산 · 위', '롱 청산 · 아래']);
    const more = within(liq).getByTestId('fw-liq-more');
    expect(more.textContent).toBe('전체 보기 · 1개 더');
    fireEvent.click(more);
    expect(rows()).toHaveLength(7); expect(liq.textContent).toContain('≈ $4.10M');
    // still a price ladder after unfolding: highest first within each side
    const longPx = rows().slice(3).map((r) => Number(r.querySelector('td')!.textContent));
    expect(longPx).toEqual([...longPx].sort((a, b) => b - a));
    expect(more.textContent).toBe('접기');
  });

  it('추정 is said once on the whole panel (「추정치 포함」 beside the tabs), never per section, column or row', async () => {
    render(<FlowWatch api={apiOf(snap([longView()]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    openTab(p, 'driver');
    const shown = p.cloneNode(true) as HTMLElement; shown.querySelector('[data-testid="fw-dnote"]')?.remove(); // closed by default
    expect(shown.textContent!.match(/추정/g)).toHaveLength(1);
    expect(within(p).getByTestId('fw-est-note').getAttribute('title')).toContain('확정 아님');
    expect(within(p).queryAllByRole('tab').map((t) => t.textContent).join(' ')).not.toContain('추정');
  });

  it('390 sweep cells (re-review 2026-11-17): a level reads 「저항 +0.8%」 with its price as its own quiet part; the time cell carries one figure, never 「1분 · —」', async () => {
    const v = longView();
    v.driver.sweep!.up.steps[1]!.minutes = { m5: null, m15: 40 }; // only the 15분 pace reads
    render(<FlowWatch api={apiOf(snap([v]))} />);
    const d = within(openTab(await screen.findByTestId('fw-panel-ARIAUSDT'), 'driver')).getByTestId('fw-driver');
    const lv = within(d).getByTestId('fw-sweep-buy').querySelector('tr:not(.grp) td.lb .lbw')!;
    expect([...lv.children].map((c) => [c.className, c.textContent])).toEqual([['lb-k', '저항'], ['lb-px', '0.003608'], ['', '+0.8%']]);
    const one = [...d.querySelectorAll('.fw-sweep td.sub .t-one')].map((x) => x.textContent);
    expect(one).toEqual(['19분', '40분', '1시간 52분']); // m5, else m15 — one figure each
    for (const x of one) expect(x).not.toContain('·');
    expect(within(d).getByTestId('fw-sweep-sell').querySelector('td.sub')!.textContent).toBe('—'); // no pace at all: a single dash
    // the wide form keeps both paces
    expect(d.querySelector('.fw-sweep td.sub .t-two')!.textContent).toBe('19분 · 51분');
  });

  it('390 time cell with neither pace (5분·15분 both null) shows a single 「—」 — no two-value or one-value parts, no tooltip', async () => {
    const v = longView();
    v.driver.sweep!.up.steps[1]!.minutes = { m5: null, m15: null };
    render(<FlowWatch api={apiOf(snap([v]))} />);
    const d = within(openTab(await screen.findByTestId('fw-panel-ARIAUSDT'), 'driver')).getByTestId('fw-driver');
    const cell = within(d).getByTestId('fw-sweep-buy').querySelectorAll('tr:not(.grp) td.sub')[1]!;
    expect(cell.textContent).toBe('—');
    expect(cell.querySelector('.t-one, .t-two')).toBeNull();
    expect(cell.hasAttribute('title')).toBe(false);
  });

  it('390 first screen: the search folds into a 40×40 button beside one scrolling chip row; detail tabs sit in their own one-line scroller', async () => {
    render(<FlowWatch api={apiOf(snap([longView()]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    const fw = screen.getByTestId('flow-watch'), find = screen.getByTestId('fw-find');
    expect(find.closest('.fw-chipbar')!.querySelector('.fw-chips[role="tablist"]')).toBeTruthy();
    expect(fw.className).not.toContain('fw-find-on'); expect(find.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(find);
    expect(fw.className).toContain('fw-find-on'); expect(find.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByLabelText('추가할 심볼')).toBeTruthy(); // same form, unfolded
    // tabs: their own scroller (role tablist), 추정치 · 케이스 스터디 outside it
    const tabs = p.querySelector('.fw-l3-tabs[role="tablist"]')!;
    expect(tabs.querySelectorAll('[role="tab"]').length).toBe(within(p).getAllByRole('tab').length);
    expect(tabs.contains(within(p).getByTestId('fw-est-note'))).toBe(false);
    // 「추정치 포함 ⓘ」 is a button: tapping it unfolds the note (a touch screen has no tooltip)
    const est = within(p).getByTestId('fw-est-note');
    expect(est.tagName).toBe('BUTTON'); expect(within(p).queryByTestId('fw-est-pop')).toBeNull();
    fireEvent.click(est);
    expect(within(p).getByTestId('fw-est-pop').textContent).toContain('확정 아님');
    // the mark price stays in the head (not a hover-only tooltip)
    expect(within(p).getByTestId('fw-price-ARIAUSDT').textContent).toContain('마크');
  });

  it('no developer text anywhere on the panel, with every detail tab opened in turn', async () => {
    const { findDevText } = await import('../../../shared/devtext');
    render(<FlowWatch api={apiOf(snap([longView()]))} />);
    const p = await screen.findByTestId('fw-panel-ARIAUSDT');
    const keys = within(p).getAllByRole('tab').map((t) => t.getAttribute('data-testid')!.replace('fw-tab-', ''));
    expect(keys.length).toBeGreaterThan(3);
    for (const k of keys) {
      const text = openTab(p, k).textContent!;
      expect(findDevText(text).map((h) => h.text)).toEqual([]);
      expect(text).not.toMatch(/\b(?:null|undefined|NaN|n\/a)\b|\b\d+m\b|\b1h\b/);
      fireEvent.click(within(p).getByTestId(`fw-tab-${k}`));
    }
    expect(within(p).getByTestId('fw-edge').textContent).not.toMatch(/OI \d+m/);
  });
});
