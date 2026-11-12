// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { HubSection } from '../../shared/hub-types';
import { SectionView, sectionCount } from './HubPage';
import { axis, tick } from './HubSections';

afterEach(cleanup);

const sec = (s: HubSection) => render(<SectionView s={s} name="테스트" />);

describe('cards', () => {
  it('a badge tone colours the badge and stacked rows put the label above a wrapping value (작업 카드)', () => {
    sec({ kind: 'cards', title: 'Claude — 진행중 1 · 완료 0 · 실패 1', open: true, cols: 3, items: [
      { title: '작업 A', badge: '진행중', badgeTone: 'info', stack: true, rows: [{ label: '무엇을 했나', value: '긴 문장' }] },
      { title: '작업 B', badge: '실패', badgeTone: 'bad', rows: [{ label: '결과', value: '없음' }] },
      { title: '작업 C', badge: '빗썸 현물', rows: [] },
    ] });
    const items = screen.getByTestId('hub-sec-cards').querySelectorAll('.hs-card');
    expect(items[0]!.querySelector('.hs-badge')!.className).toBe('hs-badge info');
    expect(items[0]!.querySelector('.hs-rows')!.className).toBe('hs-rows stack');
    expect(items[0]!.querySelector('.hub-st')).toBeNull();
    expect(items[1]!.querySelector('.hs-badge')!.className).toBe('hs-badge bad');
    expect(items[1]!.querySelector('.hs-rows')!.className).toBe('hs-rows');
    expect(items[2]!.querySelector('.hs-badge')!.className).toBe('hs-badge');
  });

  it('renders a card per item: title, badge, state pill, rows with status colours, spark, note and links', () => {
    sec({ kind: 'cards', title: '계정', open: true, cols: 3, items: [
      { title: '빗썸1', badge: '빗썸 현물', state: 'ok', sub: 'SEED 15.5억 → 21.5억', rows: [{ label: '7일 순익', value: '+6.16M', status: 'ok' }, { label: '어제', value: '−0.2M', status: 'bad' }], spark: { values: [1, 2, null, 4], label: '자본', unit: '억' }, note: '원가 기준', links: [{ label: '원본', href: 'http://x/' }] },
      { title: '빗썸2', rows: [] },
    ] });
    const cards = screen.getByTestId('hub-sec-cards');
    expect(cards.querySelector('.cnt')!.textContent).toBe('2');
    const items = cards.querySelectorAll('.hs-card');
    expect(items.length).toBe(2);
    expect(items[0]!.className).toContain('ok');
    expect(items[0]!.querySelector('.hs-badge')!.textContent).toBe('빗썸 현물');
    expect(items[0]!.querySelector('.hub-st')!.textContent).toBe('정상');
    expect(items[0]!.querySelectorAll('dd')[1]!.className).toBe('bad');
    expect(items[0]!.querySelector('.hs-spark path')!.getAttribute('d')).toMatch(/^M/);
    expect(items[0]!.querySelector('.hs-spark-l b')!.textContent).toBe('4억');
    expect(items[0]!.querySelector('.hs-card-note')!.textContent).toBe('원가 기준');
    const a = items[0]!.querySelector('.hs-card-links a') as HTMLAnchorElement;
    expect(a.target).toBe('_blank');
    expect(a.rel).toContain('noopener');
    expect(items[1]!.querySelector('.hub-st')).toBeNull();
    expect(cards.querySelector('.hs-cards')!.className).toContain('cols3');
  });
  it('says so when empty', () => {
    sec({ kind: 'cards', title: '계정', open: true, items: [] });
    expect(screen.getByText('항목 없음')).toBeTruthy();
  });
});

describe('chart', () => {
  it('draws one path per line series, bars for bar series, the zero line, and reads the newest value in the legend', () => {
    sec({ kind: 'chart', title: '일별', open: true, x: ['10-01', '10-02', '10-03'], unit: 'bp', zero: true, series: [
      { name: 'BNB', values: [10, -5, 20], style: 'bar', color: 'ok' },
      { name: '누적', values: [10, 5, 25] },
    ] });
    const c = screen.getByTestId('hub-chart');
    expect(c.querySelectorAll('rect').length).toBe(3);
    expect(c.querySelectorAll('path').length).toBe(1);
    expect(c.querySelectorAll('.hs-zero').length).toBe(1);
    const legs = c.querySelectorAll('.hs-leg b');
    expect(legs[0]!.textContent).toBe('20bp');
    expect(legs[1]!.textContent).toBe('25bp');
    expect(c.querySelector('.hs-leg.at')!.textContent).toBe('10-03');
    // The x labels include the newest one; the y ticks are nice numbers.
    const xs = Array.from(c.querySelectorAll('text.x')).map((t) => t.textContent);
    expect(xs).toContain('10-03');
  });
  it('keeps bars inside the plot from a zero baseline, x labels apart, and legend values rounded', () => {
    const x = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:00`);
    sec({ kind: 'chart', title: 'b', open: true, x, unit: 's', series: [{ name: 'p', values: x.map((_, i) => 200 + i + 0.68), style: 'bar' }] });
    const c = screen.getByTestId('hub-chart');
    const W = Number(c.querySelector('svg')!.getAttribute('viewBox')!.split(' ')[2]);
    for (const r of Array.from(c.querySelectorAll('rect'))) {
      const x0 = Number(r.getAttribute('x'));
      expect(x0).toBeGreaterThanOrEqual(44);
      expect(x0 + Number(r.getAttribute('width'))).toBeLessThanOrEqual(W - 12);
    }
    expect(Array.from(c.querySelectorAll('text:not(.x)')).map((t) => t.textContent)).toContain('0');
    const xs = Array.from(c.querySelectorAll('text.x')).map((t) => Number(t.getAttribute('x')));
    expect(xs.length).toBeGreaterThan(1);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThanOrEqual(5 * 7);
    expect(c.querySelector('.hs-leg b')!.textContent).toBe('224s');
  });
  it('puts a dollar sign before the number, after the minus', () => {
    sec({ kind: 'chart', title: 'd', open: true, x: ['a', 'b'], unit: '$', series: [{ name: 'pnl', values: [60_200, -60_200] }] });
    expect(screen.getByTestId('hub-chart').querySelector('.hs-leg b')!.textContent).toBe('−$60.2K');
  });
  it('rounds before picking the number of decimals', () => {
    sec({ kind: 'chart', title: 'r', open: true, x: ['a'], unit: 's', series: [{ name: 'p', values: [99.96] }, { name: 'q', values: [9.996] }, { name: 'w', values: [999.7] }] });
    expect(Array.from(screen.getByTestId('hub-chart').querySelectorAll('.hs-leg b')).map((b) => b.textContent)).toEqual(['100s', '10s', '1Ks']);
  });
  it('measures its width even when the data arrives after a first empty render', () => {
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 320 } as DOMRect);
    try {
      const empty: HubSection = { kind: 'chart', title: 'late', open: true, x: [], series: [] };
      const r = render(<SectionView s={empty} name="테스트" />);
      expect(screen.getByText('자료 없음')).toBeTruthy();
      r.rerender(<SectionView s={{ ...empty, x: ['a', 'b'], series: [{ name: 's', values: [1, 2] }] }} name="테스트" />);
      expect(screen.getByTestId('hub-chart').querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 320 220');
    } finally { spy.mockRestore(); }
  });
  it('a null gap breaks the line and an all-empty chart says 자료 없음; a collapsed chart is not drawn', () => {
    sec({ kind: 'chart', title: 'g', open: true, x: ['a', 'b', 'c'], series: [{ name: 's', values: [1, null, 3] }] });
    expect(screen.getByTestId('hub-chart').querySelector('path')!.getAttribute('d')!.split('M').length - 1).toBe(2);
    cleanup();
    sec({ kind: 'chart', title: 'g', open: true, x: [], series: [] });
    expect(screen.getByText('자료 없음')).toBeTruthy();
    cleanup();
    sec({ kind: 'chart', title: 'g', x: ['a'], series: [{ name: 's', values: [1] }] });
    expect(screen.queryByTestId('hub-chart')).toBeNull();
    fireEvent.click(screen.getByText('g'));
    expect(screen.queryByTestId('hub-chart')).not.toBeNull();
  });
  it('axis and tick helpers', () => {
    expect(axis(0, 100, false).ticks).toEqual([0, 25, 50, 75, 100]);
    expect(axis(5, 12, true).lo).toBe(0);
    expect(axis(7, 7, false).hi).toBeGreaterThan(7);
    expect(tick(1_550_776_466)).toBe('1.55B');
    expect(tick(-6_160_000)).toBe('−6.16M');
    expect(tick(3.456)).toBe('3.46');
    expect(tick(0)).toBe('0');
  });
});

describe('steps', () => {
  it('counts done/total in the header and marks each state in Korean', () => {
    sec({ kind: 'steps', title: '파이프라인', open: true, items: [
      { label: '대본', state: 'done' }, { label: '콘티', state: 'done' }, { label: '나레이션', state: 'blocked', hint: 'Typecast 키 필요' }, { label: '업로드', state: 'todo' },
    ] });
    const s = screen.getByTestId('hub-sec-steps');
    expect(s.querySelector('.cnt')!.textContent).toBe('2/4');
    const li = s.querySelectorAll('li');
    expect(li[0]!.className).toBe('done');
    expect(li[0]!.querySelector('.hs-step-s')!.textContent).toBe('완료');
    expect(li[2]!.querySelector('.hs-step-s')!.textContent).toBe('차단');
    expect(li[2]!.querySelector('.hs-step-h')!.textContent).toBe('Typecast 키 필요');
    expect(li[3]!.querySelector('.hs-step-s')!.textContent).toBe('대기');
    expect(sectionCount({ kind: 'steps', title: 'x', items: [] })).toBe('0/0');
  });
});

describe('images', () => {
  it('thumbnails link out in a new tab, an mp4 becomes an inline video, a playable build a link; nothing loads while collapsed', () => {
    sec({ kind: 'images', title: '렌더', open: true, items: [
      { src: '/api/hub/file/video/episodes/e1/renders/poster.png', label: '포스터' },
      { src: '/api/hub/file/video/episodes/e1/renders/draft.mp4', label: '초안 90초' },
      { src: '/api/hub/file/game/neon-apex/dist/index.html', label: '플레이', kind: 'html' },
    ] });
    const im = screen.getByTestId('hub-sec-images');
    expect(im.querySelector('.cnt')!.textContent).toBe('3');
    const img = im.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toContain('poster.png');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect((img.closest('a') as HTMLAnchorElement).target).toBe('_blank');
    const video = im.querySelector('video') as HTMLVideoElement;
    expect(video.getAttribute('src')).toContain('draft.mp4');
    expect(video.getAttribute('preload')).toBe('metadata');
    const play = im.querySelector('.hs-play') as HTMLAnchorElement;
    expect(play.getAttribute('href')).toContain('index.html');
    expect(play.rel).toContain('noopener');
    cleanup();
    sec({ kind: 'images', title: '렌더', items: [{ src: '/x.png', label: 'x' }] });
    expect(screen.getByTestId('hub-sec-images').querySelector('img')).toBeNull();
  });
});

describe('kvgrid and wrapped tables', () => {
  it('kvgrid keeps label, meaning, number and sub in four cells; status colours the row', () => {
    sec({ kind: 'kvgrid', title: '비용 버킷', open: true, rows: [
      { label: '거래소 수수료', desc: '체결 수수료 합계', value: '$12.30', sub: '1.2 bp', status: 'bad' },
      { label: '펀딩', value: '$0.00' },
    ] });
    const g = screen.getByTestId('hub-sec-kvgrid');
    expect(g.querySelector('.cnt')!.textContent).toBe('2');
    const rows = g.querySelectorAll('.hs-kvrow');
    expect(rows[0]!.className).toContain('bad');
    expect(rows[0]!.querySelector('.hs-kv-l')!.textContent).toBe('거래소 수수료');
    expect(rows[0]!.querySelector('.hs-kv-d')!.textContent).toBe('체결 수수료 합계');
    expect(rows[0]!.querySelector('.hs-kv-v')!.textContent).toBe('$12.30');
    expect(rows[0]!.querySelector('.hs-kv-s')!.textContent).toBe('1.2 bp');
    expect(rows[1]!.querySelector('.hs-kv-d')!.textContent).toBe('');
  });
  it('a table marks wrap columns so long reasons wrap instead of scrolling', () => {
    sec({ kind: 'table', title: '레인', open: true, columns: ['마켓', '이유'], wrap: [1], rows: [['XAU', '긴 이유 '.repeat(20)]] });
    const t = screen.getByTestId('hub-sec-table');
    expect(t.querySelectorAll('th')[1]!.className).toBe('w');
    expect(t.querySelectorAll('td')[1]!.className).toBe('w');
    expect(t.querySelectorAll('td')[0]!.className).toBe('');
  });
});

describe('foldable table (phone row expand)', () => {
  const fold = () => sec({ kind: 'table', title: '계정', open: true, columns: ['계정', '갈래', '상태', '손익'], fold: [0, 2, 3], rows: [['A1', '신규 API', '정상', '+1만원'], ['A2', '—', '정지', '−2만원']] });
  it('fold 가 있으면 숨길 열은 fold-h, 행마다 상세 줄이 있고 누르면 열림', () => {
    fold();
    const t = screen.getByTestId('hub-sec-table');
    expect(t.querySelectorAll('th.fold-h').length).toBe(1);
    expect(t.querySelectorAll('tr.fold-more').length).toBe(2);
    expect(t.querySelector('tr.fold-more dt')!.textContent).toBe('갈래');
    expect(t.querySelector('tr.fold-more dd')!.textContent).toBe('신규 API');
    const btn = t.querySelectorAll('button.fold-btn');
    expect(btn[0]!.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(btn[0]!);
    expect(t.querySelectorAll('tbody')[0]!.className).toContain('fold-open');
    expect(t.querySelectorAll('tbody')[1]!.className).not.toContain('fold-open');
    expect(btn[0]!.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(btn[0]!);
    expect(t.querySelectorAll('tbody')[0]!.className).not.toContain('fold-open');
  });
  it('합계 줄(sum)은 접힘 없이 그대로, 펼침은 그 앞뒤 계정 행에서만 동작', () => {
    sec({ kind: 'table', title: '계정', open: true, columns: ['계정', '갈래', '상태', '손익'], fold: [0, 2, 3], sum: [1, 3], rows: [['A1', '신규 API', '정상', '+1만원'], ['신규 API 합계', '', '계정 1개', '+1만원'], ['A2', '본인 HFT', '정지', '−2만원'], ['전체 합계', '', '계정 2개', '−1만원']] });
    const t = screen.getByTestId('hub-sec-table');
    expect(t.querySelectorAll('tbody').length).toBe(4);
    expect(t.querySelectorAll('tr.sum-row').length).toBe(2);
    expect(t.querySelectorAll('tr.fold-more').length).toBe(2); // only the two account rows
    expect(t.querySelectorAll('button.fold-btn').length).toBe(2);
    const btn = t.querySelectorAll('button.fold-btn');
    fireEvent.click(btn[1]!); // 2nd account row, which sits after a 합계 row
    const bodies = t.querySelectorAll('tbody');
    expect(bodies[2]!.className).toContain('fold-open');
    expect(bodies[0]!.className).not.toContain('fold-open');
    expect(bodies[2]!.querySelector('tr.fold-more dd')!.textContent).toBe('본인 HFT');
    fireEvent.click(t.querySelectorAll('tr.fold-row')[0]!); // tapping the row (not only the name) opens it too
    expect(bodies[0]!.className).toContain('fold-open');
  });
  it('strong 열은 핵심 숫자 클래스(k)를 받고 접힌 상세 줄에서도 값이 남는다', () => {
    sec({ kind: 'table', title: '계정', open: true, columns: ['계정', '갈래', '거래대금'], fold: [0, 2], strong: [2], num: [2], rows: [['A1', '신규 API', '1억']] });
    const t = screen.getByTestId('hub-sec-table');
    expect(t.querySelectorAll('td.k').length).toBe(1);
    expect(t.querySelector('td.k')!.textContent).toBe('1억');
    expect(t.querySelector('th.k')).toBeNull();
  });
  it('fold 가 없으면 예전 표 그대로 (접힘 요소 없음)', () => {
    sec({ kind: 'table', title: '레인', open: true, columns: ['마켓', '이유'], rows: [['XAU', 'x']] });
    const t = screen.getByTestId('hub-sec-table');
    expect(t.querySelector('.fold-h, .fold-more, .fold-btn, table.foldable')).toBeNull();
    expect(t.querySelectorAll('tbody').length).toBe(1);
  });
});

describe('board decideFirst', () => {
  const row = { name: '전략', stage: '단계', tone: 'info' as const, conclusion: '결론 문장', numbers: [{ text: '숫자 1' }], next: '다음 일', decide: '첫째\n둘째' };
  const order = () => [...screen.getByTestId('board-row').children].map((c) => c.textContent ?? '');
  it('정하실 일이 결론 바로 아래, 비어 있으면 줄이 없다', () => {
    sec({ kind: 'board', title: 't', open: true, decideFirst: true, rows: [row] });
    expect(order().map((t) => t.slice(0, 4))).toEqual(['전략단계', '결론 문', '정하실 ', '숫자 1', '다음 할']);
    cleanup();
    sec({ kind: 'board', title: 't', open: true, decideFirst: true, rows: [{ ...row, decide: '' }] });
    expect(screen.queryByText('정하실 일')).toBeNull();
  });
  it('옵션이 없으면 예전처럼 맨 아래', () => {
    sec({ kind: 'board', title: 't', open: true, rows: [row] });
    expect(screen.getByText('정하실 일').closest('dl')!.textContent).toContain('다음 할 일');
  });
});
