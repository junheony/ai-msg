// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Product, ProductsResponse, ProductTodo } from '../../shared/products-types';
import { boardOrder, kstText, productCounts, productsFacts, ProductsPage, wallText } from './ProductsPanel';

afterEach(cleanup);

const todo = (text: string, over: Partial<ProductTodo> = {}): ProductTodo => ({ text, owner: false, done: false, source: null, uncertain: false, ...over });
const product = (slug: string, over: Partial<Product> = {}): Product => ({
  slug, name: slug.toUpperCase(), ownerBot: null, declared: 'live', life: 'live', lifeReason: null,
  url: `https://${slug}.example`, extraUrls: [], lastDeploy: null, lastDeploySource: null, lastDeployNote: null,
  metrics: [], todos: [], blockers: [], health: { state: 'up', code: 200, ms: 40, reason: null, at: '2026-11-20T22:07:00Z' },
  updated: '2026-11-20T22:05:00Z', file: `${slug}.md`, ...over,
});
const res = (products: Product[], over: Partial<ProductsResponse> = {}): ProductsResponse => ({ products, dir: 'ok', skipped: [], checkedAt: '2026-11-20T22:07:00Z', ...over });
const NOW = Date.parse('2026-11-21T00:00:00Z');

const sample = () => res([
  product('bbai', {
    lastDeploy: '2026-11-10 12:37', lastDeploySource: 'PROD_DEPLOYED.log',
    todos: [todo('출시 승인', { owner: true, source: 'card-1' }), todo('시즌 리셋', { owner: true }), todo('예전 메모 정리', { owner: true, uncertain: true }), todo('봇 PR'), todo('끝난 일', { done: true })],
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
    const f = productsFacts(sample(), null);
    const c = productCounts(sample().products);
    expect(c).toMatchObject({ total: 2, live: 1, owner: 3, ownerSure: 2, other: 2 });
    expect(f.nums).toEqual([
      { label: '헬스 정상', value: '1/2', accent: true },
      { label: '오너 결정', value: '3건', accent: true },
      { label: '그 밖의 할 일', value: '2건' },
    ]);
    expect(f.say).toBe('SOH 응답 없음.');
    expect(f.decide).toBe('오너 결정 중 확인된 것 2건 · 옛 문서 기준이라 해소 여부 미확인 1건');
  });
  it('an empty or missing folder says so without numbers', () => {
    expect(productsFacts(res([], { dir: 'missing' }), null)).toEqual({ say: '제품 상태 파일 폴더가 아직 없어요.' });
    expect(productsFacts(res([], { dir: 'empty' }), null).nums).toBeUndefined();
    expect(productsFacts(null, '서버가 응답하지 않았어요').say).toBe('서버가 응답하지 않았어요');
  });
});

describe('ProductsPage', () => {
  it('shows one row per product with state, links, 미수집 and the owner items first', async () => {
    render(<ProductsPage api={{ get: async () => sample() }} />);
    const bbai = await screen.findByTestId('product-row-bbai');
    expect(screen.getByTestId('hub-mode-products')).toBeTruthy();
    expect(within(bbai).getByText('운영 중')).toBeTruthy();
    expect(within(bbai).getByRole('link', { name: /bbai\.example/ }).getAttribute('target')).toBe('_blank');
    expect(within(bbai).getByText('미수집')).toBeTruthy(); // 지표
    const shown = within(bbai).getAllByRole('listitem').map((li) => li.textContent);
    expect(shown).toEqual(['오너출시 승인', '오너시즌 리셋', '오너예전 메모 정리 해소 여부 미확인']);
    const soh = screen.getByTestId('product-row-soh');
    expect(within(soh).getByText('응답 없음')).toBeTruthy();
    expect(within(soh).getByText(/17,424명/)).toBeTruthy();
    expect(within(soh).getByText(/10\.31 기준|2026\.10\.31 기준/)).toBeTruthy();
    // the rows' open to-dos add up to the headline's 오너 결정 + 그 밖의 할 일
    const rows = screen.getAllByTestId(/^product-row-/).map((r) => r.getAttribute('data-testid'));
    expect(rows).toEqual(['product-row-soh', 'product-row-bbai']);
  });
  it('opens a product in place: every to-do, blockers, health time and sources', async () => {
    render(<ProductsPage api={{ get: async () => sample() }} />);
    const bbai = await screen.findByTestId('product-row-bbai');
    expect(screen.queryByTestId('product-detail-bbai')).toBeNull();
    const toggle = within(bbai).getByRole('button', { name: '할 일 4건 전체와 출처 보기' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const d = screen.getByTestId('product-detail-bbai');
    expect(within(d).getByText('4건 열림 · 끝남 1건')).toBeTruthy();
    // each to-do shows once: the row's first three fold away while the full list is open
    expect(within(bbai).getAllByText('출시 승인')).toHaveLength(1);
    expect(within(d).getByText('봇 PR')).toBeTruthy();
    expect(within(d).getByText('끝난 일')).toBeTruthy();
    expect(within(d).getByText('오너 승인 대기')).toBeTruthy();
    expect(within(d).getByText(/HTTP 200 · 40ms · /)).toBeTruthy();
    expect(within(d).getByText('PROD_DEPLOYED.log')).toBeTruthy();
    expect(within(d).getByText('출처 card-1')).toBeTruthy();
    fireEvent.click(within(bbai).getByRole('button', { name: '접기' }));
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
