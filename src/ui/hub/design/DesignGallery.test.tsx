// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { DesignRef, DesignRefsResponse } from '../../../shared/design-types';
import { DesignPage, categoryCounts, filterRefs } from './DesignGallery';

afterEach(cleanup);

const ref = (name: string, over: Partial<DesignRef> = {}): DesignRef => ({ name, url: `https://example.com/${name}`, stars: 1500, license: 'MIT', category: '모션', descKo: `${name} 설명`, useKo: `${name} 쓸모`, source: 'test', ...over });
const res = (items: DesignRef[], over: Partial<DesignRefsResponse> = {}): DesignRefsResponse => ({ items, file: 'ok', skipped: 0, ...over });
const api = (r: DesignRefsResponse) => ({ get: async () => r });
const LIST = [ref('alpha', { category: '안티슬롭', stars: 14466 }), ref('beta'), ref('gamma', { category: '영감 사이트', stars: null, license: null, descKo: '대시보드 모음' })];

describe('filterRefs / categoryCounts', () => {
  it('filters by category, and every typed word must match what a card shows', () => {
    expect(filterRefs(LIST, '모션', '').map((r) => r.name)).toEqual(['beta']);
    expect(filterRefs(LIST, '전체', '대시보드').map((r) => r.name)).toEqual(['gamma']);
    expect(filterRefs(LIST, '전체', 'ALPHA 설명').map((r) => r.name)).toEqual(['alpha']);
    expect(filterRefs(LIST, '모션', 'alpha')).toEqual([]);
  });
  it('counts per category, biggest first', () => {
    expect(categoryCounts([...LIST, ref('delta')])[0]).toEqual(['모션', 2]);
  });
});

describe('DesignPage', () => {
  it('shows one card per reference, the head count, and opens links in a new tab', async () => {
    render(<DesignPage api={api(res(LIST))} />);
    const cards = await screen.findAllByTestId('design-card');
    expect(cards).toHaveLength(3);
    expect(screen.getByText('3곳')).toBeTruthy();
    const open = within(cards[0]!).getByRole('link', { name: 'alpha 열기' });
    expect(open.getAttribute('target')).toBe('_blank');
    expect(open.getAttribute('rel')).toContain('noopener');
    expect(within(cards[0]!).getByText('별 1.4만')).toBeTruthy();
    expect(within(cards[2]!).queryByText(/^별/)).toBeNull();
  });

  it('filters by chip and search, keeping the headline count equal to the cards shown', async () => {
    render(<DesignPage api={api(res(LIST))} />);
    await screen.findAllByTestId('design-card');
    fireEvent.click(screen.getByRole('button', { name: /^모션/ }));
    expect(screen.getAllByTestId('design-card')).toHaveLength(1);
    expect(screen.getByText('3곳 중 1곳')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '없는말' } });
    expect(screen.queryAllByTestId('design-card')).toHaveLength(0);
    expect(screen.getByText(/맞는 레퍼런스가 없어요/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^전체/ }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    expect(screen.getAllByTestId('design-card')).toHaveLength(3);
  });

  it('shows plain-language messages for a missing file, a broken file and a failed load', async () => {
    const { unmount } = render(<DesignPage api={api(res([], { file: 'missing' }))} />);
    expect(await screen.findByText(/아직 모아 둔 레퍼런스가 없어요/)).toBeTruthy();
    unmount();
    const u2 = render(<DesignPage api={api(res([], { file: 'invalid' }))} />);
    expect(await screen.findByText(/읽을 수 없어요/)).toBeTruthy();
    u2.unmount();
    render(<DesignPage api={{ get: async () => { throw new Error('서버가 응답하지 않았어요 (500). 잠시 뒤 다시 불러와 보세요.'); } }} />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('서버가 응답하지 않았어요'));
    expect(screen.getByRole('button', { name: /다시 불러오기/ })).toBeTruthy();
  });

  it('puts no ids, paths or addresses on a card', async () => {
    render(<DesignPage api={api(res(LIST))} />);
    const cards = await screen.findAllByTestId('design-card');
    for (const c of cards) expect(c.textContent).not.toMatch(/https?:|\/home\/|\.json|example\.com/);
  });
});
