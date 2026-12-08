// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CtlProvider, type CtlContext } from './controls/context';
import type { Product, ProductsResponse, ProductTodo } from '../../shared/products-types';
import { rawBits } from '../../shared/products-types';
import { TabTopProvider } from './controls/TabNext';
import { accentOf, boardOrder, commonAsOf, kstText, metricLine, latencyTone, productCounts, productsFacts, productsHeadline, ProductsHero, ProductsPage, shownMetrics, wallText } from './ProductsPanel';

afterEach(cleanup);

const todo = (text: string, over: Partial<ProductTodo> = {}): ProductTodo => ({ text, owner: false, done: false, source: null, raw: null, uncertain: false, ...over });
const product = (slug: string, over: Partial<Product> = {}): Product => ({
  slug, name: slug.toUpperCase(), ownerBot: null, declared: 'live', life: 'live', lifeReason: null,
  url: `https://${slug}.example`, extraUrls: [], lastDeploy: null, lastDeploySource: null, lastDeployNote: null,
  metrics: [], todos: [], blockers: [], health: { state: 'up', code: 200, ms: 40, reason: null, at: '2026-11-20T22:07:00Z' },
  updated: '2026-11-20T22:05:00Z', file: `${slug}.md`, accent: null, logo: null, thumb: null, ...over,
});
const res = (products: Product[], over: Partial<ProductsResponse> = {}): ProductsResponse => ({ products, dir: 'ok', skipped: [], checkedAt: '2026-11-20T22:07:00Z', ...over });
const NOW = Date.parse('2026-11-21T00:00:00Z');

const sample = () => res([
  product('bbai', {
    lastDeploy: '2026-11-10 12:37', lastDeploySource: 'PROD_DEPLOYED.log',
    todos: [todo('출시 승인', { owner: true, source: '카드 20261120T194823Z', raw: 'release 승인: 765320e' }), todo('시즌 리셋', { owner: true }), todo('예전 메모 정리', { owner: true, uncertain: true }), todo('봇 PR'), todo('끝난 일', { done: true }), todo('예전 결정', { owner: true, done: true })],
    blockers: ['오너 승인 대기'],
  }),
  product('soh', { life: 'down', lifeReason: 'HTTP 503', health: { state: 'down', code: 503, ms: 12, reason: 'HTTP 503', at: '2026-11-20T22:07:00Z' }, metrics: [{ label: '패널', value: '17,424', unit: '명', asOf: '2026-10-31' }], todos: [todo('봇 일')] }),
]);

describe('products helpers', () => {
  it('times read in KST, wall times are only reshaped', () => {
    expect(kstText('2026-11-20T22:07:00Z', NOW)).toBe('11.21 07:07');
    expect(wallText('2026-11-10 12:37', NOW)).toBe('11.10 12:37');
    expect(wallText('2025-10-31', NOW)).toBe('2025.10.31');
  });
  it('a product not answering comes first, file order otherwise', () => {
    expect(boardOrder(sample().products).map((p) => p.slug)).toEqual(['soh', 'bbai']);
    expect(boardOrder([product('a'), product('b', { life: 'unknown' }), product('c')]).map((p) => p.slug)).toEqual(['b', 'a', 'c']);
  });
  it('the headline numbers come from the same open to-dos the rows show', () => {
    const c = productCounts(sample().products);
    expect(c).toMatchObject({ total: 2, live: 1, owner: 3, ownerSure: 2, other: 2, ownerTotal: 4, ownerDone: 1 });
    expect(productsHeadline(sample().products)).toBe('오너가 정할 일 3건 · SOH 응답 없음');
    const f = productsFacts(sample(), null);
    expect(f.say).toBe(productsHeadline(sample().products));
    expect(f.nums).toBeUndefined();
    expect(f.decide).toBeUndefined();
    expect(f.meta).toMatch(/^헬스 .* 확인/);
  });
  it('the headline counts, never a fixed string', () => {
    const three = [product('a', { todos: [todo('x', { owner: true })] }), product('b'), product('c')];
    expect(productsHeadline(three)).toBe('오너가 정할 일 1건 · 3개 모두 정상 응답');
    expect(productsHeadline([product('a')])).toBe('오너가 정할 일 없음 · 정상 응답');
    expect(productsHeadline([product('a', { life: 'unknown' })])).toBe('오너가 정할 일 없음 · A 상태 확인 못 함');
  });
  it('latency colour: 1s slow, 3s bad', () => {
    expect([latencyTone(null), latencyTone(999), latencyTone(1000), latencyTone(2999), latencyTone(3000)]).toEqual([null, null, 'slow', 'slow', 'bad']);
  });
  it('empty metrics are not shown; accent falls back to a fixed palette', () => {
    expect(shownMetrics(product('a', { metrics: [{ label: 'DAU', value: '미수집', unit: null, asOf: null }, { label: 'x', value: '-', unit: null, asOf: null }, { label: '패널', value: '3', unit: '명', asOf: null }] })).map((m) => m.label)).toEqual(['패널']);
    expect(accentOf({ slug: 'a', accent: '#123456' })).toBe('#123456');
    expect(accentOf({ slug: 'a', accent: null })).toMatch(/^#[0-9a-f]{6}$/);
    expect(accentOf({ slug: 'a', accent: null })).toBe(accentOf({ slug: 'a', accent: null }));
  });
  it('an empty or missing folder says so without numbers', () => {
    expect(productsFacts(res([], { dir: 'missing' }), null)).toEqual({ say: '제품 상태 파일 폴더가 아직 없어요.' });
    expect(productsFacts(res([], { dir: 'empty' }), null).nums).toBeUndefined();
    expect(productsFacts(null, '서버가 응답하지 않았어요').say).toBe('서버가 응답하지 않았어요');
  });
});

describe('ProductsPage', () => {
  it('shows one row per product with state, links, one 지표 chip and the owner items first', async () => {
    render(<TabTopProvider value={{ mode: 'products', now: NOW }}><ProductsPage api={{ get: async () => sample() }} /></TabTopProvider>);
    const bbai = await screen.findByTestId('product-row-bbai');
    expect(screen.getByTestId('hub-mode-products')).toBeTruthy();
    expect(within(bbai).getByText('운영 중')).toBeTruthy();
    const link = within(bbai).getByRole('link', { name: /bbai\.example/ });
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.textContent).toContain('↗');
    expect(within(bbai).getAllByTestId('product-no-metrics-bbai')).toHaveLength(1);
    expect(within(bbai).queryByText('미수집')).toBeNull();
    const shown = within(bbai).getAllByRole('listitem').map((li) => li.textContent);
    expect(shown).toEqual(['오너출시 승인', '오너시즌 리셋', '오너예전 메모 정리 해소 여부 모름']);
    // no raw id in the collapsed row
    expect(rawBits(bbai.textContent ?? '').filter((b) => !b.includes('example'))).toEqual([]);
    const soh = screen.getByTestId('product-row-soh');
    expect(within(soh).queryByTestId('product-no-metrics-soh')).toBeNull();
    expect(within(soh).getByText('응답 없음')).toBeTruthy();
    expect(within(soh).getByText(/17,424명/)).toBeTruthy();
    expect(within(soh).getByText(/10\.31 기준|2026\.10\.31 기준/)).toBeTruthy();
    // the rows' open to-dos add up to the headline's 오너 결정 + 그 밖의 할 일
    const rows = screen.getAllByTestId(/^product-row-/).map((r) => r.getAttribute('data-testid'));
    expect(rows).toEqual(['product-row-soh', 'product-row-bbai']);
    // the gold number = the headline's count = the open owner items the rows hold
    const ownerRows = screen.getAllByTestId(/^product-row-/).flatMap((r) => Array.from(r.querySelectorAll('.pr-todo[data-owner]:not([data-done])')));
    expect(screen.getByTestId('products-owner-open').textContent).toBe('3');
    expect(ownerRows).toHaveLength(3);
    expect(screen.getByText(/오너가 정할 일 3건/)).toBeTruthy();
  });
  it('the hero: gold open count, settled share, side chips', () => {
    render(<ProductsHero products={sample().products} />);
    const h = screen.getByTestId('products-hero');
    expect(within(h).getByTestId('products-owner-open').textContent).toBe('3');
    expect(within(h).getByText('해소 1/4')).toBeTruthy();
    expect(within(h).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('1');
    expect(within(h).getByText('헬스 1/2')).toBeTruthy();
    expect(within(h).getByText('그 밖의 할 일 2건')).toBeTruthy();
  });
  it('latency over 1s is marked on the row', async () => {
    render(<ProductsPage api={{ get: async () => res([product('a', { health: { state: 'up', code: 200, ms: 3200, reason: null, at: '2026-11-20T22:07:00Z' } })]) }} />);
    expect((await screen.findAllByTestId('product-ms-a'))[0]!.getAttribute('data-tone')).toBe('bad');
  });
  it('opens a product in place: every to-do, blockers, health time and sources', async () => {
    render(<ProductsPage api={{ get: async () => sample() }} />);
    const bbai = await screen.findByTestId('product-row-bbai');
    expect(screen.queryByTestId('product-detail-bbai')).toBeNull();
    const toggle = within(bbai).getByRole('button', { name: '할 일 4건 전체와 출처 보기' });
    fireEvent.click(toggle);
    const d = screen.getByTestId('product-detail-bbai');
    expect(within(d).getByTestId('product-toggle-bbai').getAttribute('aria-expanded')).toBe('true');
    expect(within(d).getByText('4건 열림 · 끝남 2건')).toBeTruthy();
    // each to-do shows once: the row's first three fold away while the full list is open
    expect(Array.from(bbai.querySelectorAll('.pr-todos .pr-todo-text')).filter((x) => x.textContent === '출시 승인')).toHaveLength(1);
    expect(within(d).getByText('봇 PR')).toBeTruthy();
    expect(within(d).getByText('끝난 일')).toBeTruthy();
    expect(within(d).getByText('오너 승인 대기')).toBeTruthy();
    expect(d.querySelector('.pr-kv .pr-health')!.textContent).toMatch(/^HTTP 200 · 40ms · 11\.21 07:07$/);
    const src = screen.getByTestId('product-sources-bbai');
    expect(src.tagName).toBe('DETAILS');
    expect(within(src).getByText('PROD_DEPLOYED.log')).toBeTruthy();
    expect(within(src).getByText('release 승인: 765320e · 카드 20261120T194823Z')).toBeTruthy();
    // the ids live only under 출처 보기
    const outside = (d.textContent ?? '').replace(src.textContent ?? '', '');
    expect(outside).not.toContain('765320e');
    // 접기 sits in the 할 일 전체 header row
    const close = within(d).getByRole('button', { name: '접기' });
    expect(close.closest('.pr-h-row')).toBeTruthy();
    fireEvent.click(close);
    expect(screen.queryByTestId('product-detail-bbai')).toBeNull();
  });
  it('an empty folder and a failed load each say so', async () => {
    render(<ProductsPage api={{ get: async () => res([], { dir: 'missing' }) }} />);
    expect(await screen.findByText(/products 폴더가 생기면/)).toBeTruthy();
    cleanup();
    render(<ProductsPage api={{ get: async () => { throw new Error('서버가 응답하지 않았어요 (500).'); } }} />);
    expect((await screen.findByRole('status')).textContent).toBe('서버가 응답하지 않았어요 (500).');
  });
});

describe('products r3: 기준 시각 once, short Season Pass lines, logo, thumb, the decision card', () => {
  const AIPET = [
    { label: '지갑 사용자', value: '105,418', asOf: '2026-11-21 08:30 KST', unit: '명' },
    { label: '최근 활성 (7일)', value: '2,172', asOf: '2026-11-21 08:30 KST', unit: '명' },
    { label: 'Season Pass 판매 (누적, USDT)', value: '1건 / 9.99 USDT', asOf: '2026-11-21 08:30 KST', unit: null },
    { label: 'Season Pass 판매 (11/16~)', value: '0건 / 0 USDT', asOf: '2026-11-21 08:30 KST', unit: null },
    { label: '시빌 플래그', value: '56,180', asOf: '2026-11-20', unit: '명' },
    { label: '환불', value: '2', asOf: null, unit: '건' },
  ];
  it('the common asOf is the one most lines share; a tie keeps the first; none → null', () => {
    expect(commonAsOf(AIPET)).toBe('2026-11-21 08:30 KST');
    expect(commonAsOf([{ ...AIPET[0]!, asOf: 'b' }, { ...AIPET[0]!, asOf: 'a' }])).toBe('b');
    expect(commonAsOf([{ ...AIPET[0]!, asOf: null }])).toBeNull();
  });
  it('Season Pass: label then the numbers as written, 누적 and the repeated unit dropped, 11/16~ kept', () => {
    expect(metricLine(AIPET[2]!)).toEqual({ label: 'Season Pass 판매', value: '1건 · 9.99\u00a0USDT', labelFirst: true });
    expect(metricLine(AIPET[3]!)).toEqual({ label: 'Season Pass 판매 (11/16~)', value: '0건 · 0\u00a0USDT', labelFirst: true });
    // a new value in the file keeps the same shape
    expect(metricLine({ ...AIPET[2]!, value: '7건 / 69.93 USDT' })).toMatchObject({ label: 'Season Pass 판매', value: '7건 · 69.93\u00a0USDT' });
    expect(metricLine(AIPET[1]!)).toEqual({ label: '최근 활성 (7일)', value: '2,172명', labelFirst: false });
  });
  it('the row: one 기준 line under 「지표」 (12px #8FAEF2), a line keeps its own time only when it differs', async () => {
    render(<ProductsPage api={{ get: async () => res([product('aipet', { metrics: AIPET })]) }} />);
    const row = await screen.findByTestId('product-row-aipet');
    const all = within(row).getByTestId('product-asof-aipet');
    expect(all.textContent).toMatch(/^(2026\.)?11\.21 08:30 기준$/);
    expect(all.closest('dt')?.textContent).toBe(`지표${all.textContent}`);
    const lines = Array.from(row.querySelectorAll('.pr-metric')).map((x) => x.textContent?.replace(/\u00a0/g, ' '));
    expect(lines).toEqual([
      '105,418명 지갑 사용자', '2,172명 최근 활성 (7일)', 'Season Pass 판매 1건 · 9.99 USDT', 'Season Pass 판매 (11/16~) 0건 · 0 USDT',
      '56,180명 시빌 플래그 · 11.20 기준', '2건 환불 · 날짜 모름',
    ].map((t) => (new Date().getFullYear() === 2026 ? t : t.replace('11.20', '2026.11.20'))));
    expect((row.textContent ?? '').match(/08:30 기준/g)).toHaveLength(1);
    const css = readFileSync('src/ui/hub/products.css', 'utf8');
    expect(css).toMatch(/\.pr-asof \{ color: #8FAEF2; font.size: 12px; \}/);
  });
  it('no metric → only the 지표 연결 안 됨 chip, no 기준 line', async () => {
    render(<ProductsPage api={{ get: async () => res([product('bbai')]) }} />);
    const row = await screen.findByTestId('product-row-bbai');
    expect(within(row).getByTestId('product-no-metrics-bbai')).toBeTruthy();
    expect(within(row).queryByTestId('product-asof-bbai')).toBeNull();
  });
  it('a 16/32px logo sits inside the round with 4px padding; a 192px one covers', async () => {
    render(<ProductsPage api={{ get: async () => res([product('a', { logo: '/l/a' }), product('b', { logo: '/l/b' })]) }} />);
    const a = await screen.findByTestId('product-logo-a');
    const b = screen.getByTestId('product-logo-b');
    Object.defineProperty(a, 'naturalWidth', { value: 32 });
    Object.defineProperty(b, 'naturalWidth', { value: 192 });
    fireEvent.load(a); fireEvent.load(b);
    expect(a.getAttribute('data-small')).toBe('true');
    expect(b.getAttribute('data-small')).toBeNull();
    expect(readFileSync('src/ui/hub/products.css', 'utf8')).toMatch(/\.pr-logo\[data-small\] \{[^}]*padding: 4px; object-fit: contain;/);
  });
  it('the first-screen picture shows from a 1100px viewport (not 1360), 160×100', () => {
    const css = readFileSync('src/ui/hub/products.css', 'utf8');
    expect(css).toContain('@media (min-width: 1100px) { .pr-thumb { display: block; } }');
    expect(css).not.toMatch(/1360px/);
    expect(css).toMatch(/\.pr-thumb \{ display: none; width: 160px; height: 100px;/);
  });
  it('the decision card: this tab never hides the pin or its loading band, at any width', () => {
    const css = readFileSync('src/ui/hub/products.css', 'utf8');
    expect(css).not.toMatch(/\.tf-(pin|wait)[^{]*\{[^}]*display:\s*none/);
  });
  it('the decision card sits right under the headline block once the tab API answers', async () => {
    const rec = { id: 'r1', title: 'BBai 빌드 기록이 어긋난 이유를 찾아요', why: '기록이 달라요', lane: 'owner', eta: '40분' };
    const value = { feed: { api: { tab: async () => ({ mode: 'products', now: '', recs: [rec], auto: [], timeline: [], score: null, acts: [], decisions: {}, held: [], by: 'rule', locked: false }) }, runs: [], refresh: () => {} }, compose: () => {} } as unknown as CtlContext;
    render(<CtlProvider value={value}><TabTopProvider value={{ mode: 'products', now: NOW }}><ProductsPage api={{ get: async () => sample() }} /></TabTopProvider></CtlProvider>);
    const pin = await screen.findByTestId('owner-decision');
    expect(pin.className).toBe('tf-pin decide');
    expect(within(pin).getByText('정하실 일')).toBeTruthy();
    expect(within(pin).getByText(/예상 40분/)).toBeTruthy();
    // order inside the block: headline → hero → meta → the card
    const main = pin.parentElement!;
    const kids = Array.from(main.children).map((c) => c.getAttribute('data-testid') ?? c.className);
    expect(kids).toEqual(['tab-say', 'products-hero', 'tf-meta', 'owner-decision']);
  });
});
