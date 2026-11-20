// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Product, ProductsResponse, ProductTodo } from '../../shared/products-types';
import { rawBits } from '../../shared/products-types';
import { TabTopProvider } from './controls/TabNext';
import { accentOf, boardOrder, kstText, latencyTone, productCounts, productsFacts, productsHeadline, ProductsHero, ProductsPage, shownMetrics, wallText } from './ProductsPanel';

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
