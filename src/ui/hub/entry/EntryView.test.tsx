// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import type { NexusPanel } from '../../../shared/hub-types';
import type { SrSnapshot } from '../../../shared/sr-types';
import { ARIA, ENTRY_NOW, LYN, entriesFixture, fcvFixture, wvpFixture } from '../../../test/entryFixture';
import { srSnap, srZone } from '../../../test/srFixture';
import type { SrApi } from '../sr/api';
import type { EntryApi } from './api';
import type { EntryChartProps } from './EntryChart';
import { EntryView, NO_NEXUS, RESEARCH_WORD } from './EntryView';

vi.mock('./EntryChart', () => ({
  EntryChart: (p: EntryChartProps) => <div data-testid="en-chart" data-forming={String(p.forming)} data-bands={p.bands.map((b) => `${b.side}:${b.kinds.join('+')}`).join(',')} data-plan={p.plan.map((x) => x.label).join('|')} data-lines={p.lines.map((l) => l.id).join(',')} data-bars={p.bars.length} />,
}));

const T = ENTRY_NOW;
const priceOf = (sym: string): number => (sym === 'ARIA' ? 0.1234 : sym === 'PROM' ? 8.42 : 1);
const entryApi = (): EntryApi & { entries: ReturnType<typeof vi.fn> } => ({
  entries: vi.fn(async (symbols?: readonly string[]) => (symbols?.length ? entriesFixture(symbols.map((s) => ({ ...ARIA, sym: s }))) : entriesFixture())),
  fcv: vi.fn(async (sym: string, tf: '1h' | '4h') => fcvFixture(sym, tf, priceOf(sym))),
  wvp: vi.fn(async (sym: string) => wvpFixture(sym, priceOf(sym))),
  cycle: vi.fn(async (sym: string) => ({ symbol: `${sym}USDT`, cycle: null, reason: '없음' })),
});
/** Three supports and three resistances around ARIA's price: the view must keep two per side. */
const ariaSr = (ageHours = 2): SrSnapshot => ({
  ...srSnap('ARIAUSDT'), symbol: 'ARIAUSDT', ageHours, snapshotAt: new Date(T - ageHours * 3_600_000).toISOString(),
  ranges: [srZone('a1', 'ARIAUSDT', 'support', 0.119, 0.1205, 4), srZone('a2', 'ARIAUSDT', 'support', 0.111, 0.113, 3), srZone('a3', 'ARIAUSDT', 'support', 0.100, 0.102, 2), srZone('a4', 'ARIAUSDT', 'resistance', 0.133, 0.1345, 4), srZone('a5', 'ARIAUSDT', 'resistance', 0.141, 0.143, 3), srZone('a6', 'ARIAUSDT', 'resistance', 0.155, 0.157, 2)],
});
const srApi = (snap: SrSnapshot = ariaSr()): SrApi => ({ sr: vi.fn(async (symbol: string | null) => { if (symbol && symbol !== snap.symbol) throw new Error(`${symbol}: 구간 없음`); return snap; }), klines: vi.fn(async () => []) });
const nexusPanel = (): NexusPanel => ({
  engineMode: 'paper', engineNote: '', scanNote: '', opps: [], oppsAsof: null, lab: [], labN: 0, strategies: [],
  crimeDriving: [{ sym: 'JCT', px: 0.05, ret1h: 4, ret24h: 30, stage: '③', target1: null, target2: null, invalid: null, why: '거래량 급증' }], crimeWaiting: [],
  signalFirst: [{ sym: 'ARIA', label: '우리 신호 먼저', ret1h: 1, ret24h: 3, why: 'OI 급증', firstOnAt: new Date(T - 3_600_000).toISOString(), kinds: ['미결제약정 급증'] }],
  small: [{ sym: 'ARIA', stage: '매매 금지', card: '소형주 점수 71\n…', ret1h: 1, ret24h: 3, score: 71, band: 'B' }],
  asof: { signalFirst: new Date(T - 60_000).toISOString(), board: new Date(T - 60_000).toISOString(), small: new Date(T - 120_000).toISOString(), book: null },
});
const CONTROLS = 'button, select, input, textarea, form, iframe, [contenteditable], [role="button"], [role="switch"], [role="slider"], [role="tab"]';

afterEach(cleanup);

describe('타점 view', () => {
  it('cards in net-R order with the chosen coin current, the plan with cost-applied R, research badges and no control anywhere', async () => {
    const api = entryApi();
    const { container } = render(<EntryView api={api} srApi={srApi()} nexus={nexusPanel()} now={T} hash="#entry=ARIA" />);
    const list = await screen.findByTestId('en-list');
    await waitFor(() => expect(within(list).getAllByRole('listitem').length).toBe(5));
    expect([...list.querySelectorAll('.en-sym')].map((e) => e.textContent)).toEqual(['ARIA', 'PROM', 'AKE', 'LYN', 'XAN']);
    const aria = screen.getByTestId('en-card-ARIA').querySelector('a')!;
    expect(aria.getAttribute('aria-current')).toBe('true');
    expect(aria.getAttribute('href')).toBe('#entry=ARIA');
    expect(aria.querySelector('.en-r')!.textContent).toMatch(/^2\.12R/);
    expect(screen.getByTestId('en-card-AKE').textContent).toContain('조건 미충족');
    expect(screen.getByTestId('en-card-LYN').textContent).toContain('현재가 1 ATR 안에 레벨 없음');
    expect(screen.getByTestId('en-card-XAN').textContent).toContain('오류');
    // plan: both scenarios, the chosen one marked, gross → net R per target
    const plan = await screen.findByTestId('en-plan');
    expect(within(plan).getByTestId('en-plan-long').textContent).toContain('계획 2.12R');
    expect(within(plan).getByTestId('en-plan-long').textContent).not.toContain('→');
    expect((screen.getByTestId('en-plan-other') as HTMLDetailsElement).open).toBe(false);
    expect(within(plan).getByTestId('en-plan-short').textContent).toContain('추세 역행');
    expect(screen.getByTestId('en-research').textContent).toBe(RESEARCH_WORD);
    expect(screen.getByTestId('en-rec0').textContent).toContain('추천 0');
    expect(screen.getByTestId('en-state').textContent).toContain('2026-11-09 06:29:40 KST');
    expect(container.querySelectorAll(CONTROLS).length).toBe(0);
    for (const d of container.querySelectorAll('details')) { expect(d.className).toContain('sr-fold'); expect((d as HTMLDetailsElement).open).toBe(false); }
    expect(screen.getByTestId('hub-entry').textContent).not.toMatch(/비용 전|연구소 entry_finder/);
    expect(screen.getByTestId('en-fold').textContent).toContain('계획 없음·오류 2');
    for (const a of container.querySelectorAll('a[href]')) { const h = a.getAttribute('href')!; expect(h.startsWith('#') || a.getAttribute('target') === '_blank').toBe(true); }
    expect(api.entries).toHaveBeenCalledTimes(1);
  });
  it('the 모의장부 re-check: a close-type card shows its real fill and net R and reads 탈락 under 2; a backfilled limit gets 「소급 의심」', async () => {
    const api = entryApi();
    const b0 = ARIA.best!, fill = b0.entry + (b0.t1 - b0.entry) * 0.4;
    const frozen = { key: 'ARIA:LONG:R0.12', zoneId: 'R0.12', tf: '4h' as const, createdAt: T - 3_600_000, signalBarClose: T - 7_200_000, triggerType: 'close_reclaim' as const, triggerPrice: b0.entry, expiryBars: 6, expiresAt: T + 80_000_000, invalidation: { side: 'close_below' as const, level: b0.sl }, status: 'triggered' as const, statusAt: T - 3_600_000, t1Hit: false, audit: { outcome: 'dropped' as const, fillPx: fill, netR: 1.8, pass: false, backfill: true } };
    const best = { ...b0, ok: false, frozen };
    api.entries.mockResolvedValue(entriesFixture([{ ...ARIA, best, scenarios: ARIA.scenarios.map((s) => (s.dir === best.dir ? best : s)) }]));
    render(<EntryView api={api} srApi={srApi()} nexus={null} now={T} hash="#entry=ARIA" />);
    const card = await screen.findByTestId('en-card-ARIA');
    expect(card.querySelector('.en-r')!.textContent).toMatch(/^1\.80R/);
    // 탈락 is said once above the list, not on the card
    expect(card.textContent).not.toContain('실제 진입가 기준 탈락');
    expect(screen.getByTestId('en-audit-line').textContent).toBe('1개 모두 실제 진입가 기준 탈락');
    expect(card.textContent).toContain('실제 ');
    expect(within(card).getByTestId('en-backfill').textContent).toBe('소급 의심');
    const plan = screen.getByTestId(`en-plan-${b0.dir.toLowerCase()}`);
    expect(plan.textContent).toContain('실제 진입'); expect(plan.textContent).toContain('확인한 4H 종가로 체결'); expect(plan.textContent).toContain('탈락');
    // only the entry is the big number; 손절·1차·2차 sit a step below
    expect(plan.querySelectorAll('.en-pc-num.main')).toHaveLength(1);
    expect(plan.querySelector('.en-pc-num.main dt')!.textContent).toBe('실제 진입');
  });
  it('a frozen setup leads with plan R and its meta strip, live R stays labelled secondary', async () => {
    const api = entryApi();
    const frozen = { key: 'ARIA:LONG:S0.12', zoneId: 'S0.12', tf: '4h' as const, createdAt: T - 3_600_000, signalBarClose: T - 7_200_000, triggerType: 'zone_touch' as const, triggerPrice: ARIA.best!.entry, expiryBars: 6, expiresAt: T + 80_000_000, invalidation: { side: 'close_below' as const, level: ARIA.best!.sl }, status: 'pending' as const, statusAt: T - 3_600_000, t1Hit: false };
    const best = { ...ARIA.best!, frozen };
    api.entries.mockResolvedValue(entriesFixture([{ ...ARIA, best, scenarios: ARIA.scenarios.map((s) => (s.dir === best.dir ? best : s)) }]));
    render(<EntryView api={api} srApi={srApi()} nexus={null} now={T} hash="#entry=ARIA" />);
    const strip = await screen.findByTestId('en-freeze');
    for (const w of ['4H', '생성', '신호봉', '구간 터치 지정가', '만료', '무효 ']) expect(strip.textContent).toContain(w);
    expect(screen.getAllByTestId('en-live-r')[0]!.textContent).toContain('참고');
    expect(screen.getByTestId('en-card-ARIA').querySelector('.en-r')!.textContent).toContain('1차 · 고정');
  });
  it('every option is a hash link: filter, timeframe, layer toggles, mobile list/chart', async () => {
    render(<EntryView api={entryApi()} srApi={srApi()} nexus={null} now={T} hash="#entry=ARIA" />);
    await screen.findByTestId('en-plan');
    const nav = screen.getByRole('navigation', { name: '타점 필터' });
    expect([...nav.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['#entry=ARIA', '#entry=ARIA&f=ok', '#entry=ARIA&f=long', '#entry=ARIA&f=short']);
    expect(nav.textContent).toContain('조건 충족 2');
    expect([...screen.getByRole('navigation', { name: '봉 간격' }).querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['#entry=ARIA&tf=1h', '#entry=ARIA']);
    const layers = screen.getByTestId('en-layers');
    expect(layers.querySelector('[data-layer="wv"]')!.getAttribute('href')).toBe('#entry=ARIA&l=ema,vwma,sr,vp,plan,wv,pc');
    expect(layers.querySelector('[data-layer="plan"]')!.getAttribute('href')).toBe('#entry=ARIA&l=ema,vwma,sr,vp,pc');
    expect(layers.querySelector('[data-layer="plan"]')!.getAttribute('aria-pressed')).toBe('true');
    expect([...screen.getByRole('navigation', { name: '목록·차트' }).querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['#entry=ARIA', '#entry=ARIA&m=chart']);
  });
  it('the chart gets SR + 매물대 merged into at most two bands above and two below, the four plan labels and the three lines; no chart caption', async () => {
    render(<EntryView api={entryApi()} srApi={srApi()} nexus={null} now={T} hash="#entry=ARIA" />);
    const chart = await screen.findByTestId('en-chart');
    await waitFor(() => expect(chart.dataset.bands).toContain('sr-support'));
    const bands = chart.dataset.bands!.split(',');
    expect(bands.filter((b) => b.startsWith('above:')).length).toBeLessThanOrEqual(2);
    expect(bands.filter((b) => b.startsWith('below:')).length).toBeLessThanOrEqual(2);
    expect(bands.length).toBeGreaterThanOrEqual(2);
    expect(bands.some((b) => b.includes('sr-resistance'))).toBe(true);
    expect(bands.some((b) => /vp-|poc/.test(b))).toBe(true);
    expect(bands.join()).not.toContain('wv');
    expect(document.querySelector('.en-chart-foot')).toBeNull();
    expect(chart.dataset.plan!.split('|').map((s) => s.split(' ')[0])).toEqual(['진입', '손절', '1차', '2차']);
    expect(chart.dataset.plan).toContain('1차 0.13350 · 2.12R');
    expect(chart.dataset.lines).toBe('ema50,ema200,vwma');
    expect(chart.dataset.forming).toBe('true');
    expect(screen.getByTestId('en-sr').textContent).toContain('지지 2 · 저항 2');
  });
  it('layers off: only the plan; the weekly layer on asks the wvp feed', async () => {
    const api = entryApi();
    const { rerender } = render(<EntryView api={api} srApi={srApi()} nexus={null} now={T} hash="#entry=ARIA&l=plan" />);
    const chart = await screen.findByTestId('en-chart');
    await waitFor(() => expect(chart.dataset.plan).toContain('진입'));
    expect(chart.dataset.bands).toBe(''); expect(chart.dataset.lines).toBe('');
    expect(api.wvp).not.toHaveBeenCalled();
    rerender(<EntryView api={api} srApi={srApi()} nexus={null} now={T} hash="#entry=ARIA&l=wv" />);
    await waitFor(() => expect(screen.getByTestId('en-chart').dataset.bands).toMatch(/^(above|below):wv(,(above|below):wv)*$/));
    expect(api.wvp).toHaveBeenCalledWith('ARIA');
    expect(screen.getByTestId('en-chart').dataset.plan).toBe('');
  });
  it('a stale SR snapshot leaves the chart and says so; a symbol the snapshot lacks says 구간 없음', async () => {
    render(<EntryView api={entryApi()} srApi={srApi(ariaSr(30))} nexus={null} now={T} hash="#entry=ARIA" />);
    await screen.findByTestId('en-sr');
    // 읽는 중에는 참고 줄이던 SR 항목이, 오래됨으로 판정되면 「걸리는 것」으로 옮겨 가므로 다시 찾는다
    await waitFor(() => expect(screen.getByTestId('en-sr').textContent).toContain('오래됨'));
    expect(screen.getByTestId('en-chart').dataset.bands).not.toContain('sr-');
    cleanup();
    render(<EntryView api={entryApi()} srApi={srApi()} nexus={null} now={T} hash="#entry=PROM" />);
    await waitFor(() => expect(screen.getByTestId('en-sr').textContent).toContain('PROMUSDT 구간 없음'));
  });
  it('NEXUS context: the coin\'s own lines with their quality words, never a verdict; none → 관측 없음; no panel → 상태 없음', async () => {
    render(<EntryView api={entryApi()} srApi={srApi()} nexus={nexusPanel()} now={T} hash="#entry=ARIA" />);
    const nx = await screen.findByTestId('en-nexus');
    expect(nx.textContent).toContain('우리 신호 먼저');
    expect(nx.textContent).toContain('미결제약정 급증');
    expect(nx.textContent).toContain('소형주 감시 단계 매매 금지');
    expect(nx.textContent).toContain('미검증');
    expect(nx.textContent).not.toMatch(/입증됨|확정/);
    cleanup();
    render(<EntryView api={entryApi()} srApi={srApi()} nexus={nexusPanel()} now={T} hash="#entry=PROM" />);
    expect((await screen.findByTestId('en-nexus-none')).textContent).toBe(NO_NEXUS);
    cleanup();
    render(<EntryView api={entryApi()} srApi={srApi()} nexus={null} now={T} hash="#entry=PROM" />);
    expect((await screen.findByTestId('en-nexus-none')).textContent).toContain('NEXUS 상태 없음');
  });
  it('a coin off the finder\'s watchlist (from SR / NEXUS) is fetched alone and shown as one more card', async () => {
    const api = entryApi();
    render(<EntryView api={api} srApi={srApi()} nexus={nexusPanel()} now={T} hash="#entry=JCT" />);
    const card = await screen.findByTestId('en-card-JCT');
    expect(card.querySelector('a')!.getAttribute('aria-current')).toBe('true');
    expect(api.entries).toHaveBeenCalledWith(['JCT']);
    expect((await screen.findByTestId('en-nexus')).textContent).toContain('운전 추정');
    expect(api.fcv).toHaveBeenCalledWith('JCT', '4h');
  });
  it('no setup, a failed coin and a dead feed each say so plainly', async () => {
    render(<EntryView api={entryApi()} srApi={srApi()} nexus={null} now={T} hash="#entry=LYN" />);
    expect((await screen.findByTestId('en-plan-none')).textContent).toContain('현재가 1 ATR 안에 레벨 없음 (지지 1.7 · 저항 1.3 ATR)');
    cleanup();
    render(<EntryView api={entryApi()} srApi={srApi()} nexus={null} now={T} hash="#entry=XAN" />);
    await waitFor(() => expect(screen.getByTestId('hub-entry').textContent).toContain('XAN 계산 실패'));
    cleanup();
    const dead: EntryApi = { entries: vi.fn(async () => { throw new Error('ECONNREFUSED'); }), fcv: vi.fn(async () => { throw new Error('x'); }), wvp: vi.fn(async () => { throw new Error('x'); }), cycle: vi.fn(async () => { throw new Error('x'); }) };
    render(<EntryView api={dead} srApi={srApi()} nexus={null} now={T} hash="#entry" />);
    await waitFor(() => expect(screen.getByTestId('en-state').textContent).toContain('타점 자료 응답 없음'));
    expect(screen.getByTestId('hub-entry').querySelectorAll('[data-testid^="en-card-"]').length).toBe(0);
  });
  it('audit X3/X4/X8/X9: R-gate fail and one-sided levels say why, the note says 1.0 ATR, the MA chip names SMA200', async () => {
    const api = entryApi();
    const failing = { ...ARIA.scenarios[0]!, t1: 0.126, R1: 1.0, ok: false }; // 2차 R 3.46 alone made the finder say ok
    api.entries.mockResolvedValue(entriesFixture([{ ...ARIA, sym: 'IDOL', best: null, no_setup: true, scenarios: [failing] }, { ...LYN, sym: 'SWARMS', res: [] }]));
    const { container } = render(<EntryView api={api} srApi={srApi()} nexus={null} now={T} hash="#entry=IDOL" />);
    const none = await screen.findByTestId('en-plan-none');
    expect(none.textContent).toContain('1차 순 R 0.97 < 2 · 조건 미충족');
    expect(none.textContent).not.toContain('ATR 안에 레벨');
    expect(screen.getByTestId('en-card-SWARMS').textContent).toContain('지지만 있음 · 위 저항(목표) 없어 계획 불가');
    const notes = screen.getByTestId('en-notes').textContent!;
    expect(notes).toContain('손절 = 진입 − 1.0 ATR');
    expect(notes).not.toContain('1.5 ATR');
    expect(notes).toContain('1차 목표 순 R');
    expect(container.querySelector('[data-layer="ema"]')!.textContent).toBe('EMA50 · SMA200(4H)');
  });
});
