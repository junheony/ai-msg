// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { StableResponse } from '../../shared/stable-types';
import { codeLine, eventWhen, normalizeStable, StablePage } from './StablePanel';

afterEach(cleanup);

const data = (over: Partial<StableResponse> = {}): StableResponse => ({
  name: '스테이블 후원', oneLine: '스테이블코인 후원', stage: 'idea', status: '아직 코드는 없어요.',
  design: ['후원 한 번이 컨트랙트 한 번'], recent: [{ when: '2026-11-09 19:38', text: '오너가 처음 제안' }],
  blocked: ['법 검토 전'], decisions: ['법인 국가', '수수료율'], similar: [{ name: 'Tonation', url: 'https://tonation.me/', note: 'TON' }],
  code: null, goals: ['상용화 퀄리티로 실제 출시'],
  launch: { items: [{ group: '법', text: '구조', note: null, done: true }, { group: '법', text: '법률 검토', note: '의견서', done: false }], done: 1, total: 2 },
  loop: null, productState: 'ok', updatedAt: '2026-11-10T11:30:00Z', ...over,
});
const page = async (r: StableResponse = data()) => { render(<StablePage api={{ get: async () => r }} />); return screen.findByTestId('stable-stages'); };

describe('stable helpers', () => {
  it('a note time is KST; code is counted, never named', () => {
    expect(eventWhen('2026-11-09 19:38')).toBe('2026.11.09 19:38');
    expect(codeLine(null)).toBe('아직 코드가 없어요');
    expect(codeLine({ commits: 12, lastAt: '2026-11-10T02:00:00Z' })).toBe('커밋 12개 · 마지막 2026.11.10 11:00');
  });
  it('a half-written response still renders', () => {
    const r = normalizeStable({ stage: 'weird', launch: { items: 'x', total: 0 } });
    expect(r).toMatchObject({ stage: null, launch: null, decisions: [], productState: 'missing' });
    expect(() => normalizeStable(null)).toThrow();
  });
});

describe('StablePage', () => {
  it('puts the decisions right under the headline, as one card', async () => {
    await page();
    const hero = screen.getByTestId('stable-headline').parentElement!;
    expect(hero.children[1]).toBe(screen.getByTestId('stable-headline'));
    expect(hero.children[2]).toBe(screen.getByTestId('stable-decision'));
    expect(within(screen.getByTestId('stable-decision')).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['법인 국가', '수수료율']);
  });
  it('marks the item the loop takes next and says the loop has not checked yet', async () => {
    await page();
    const launch = screen.getByTestId('stable-launch');
    expect(within(launch).getByText('1 / 2 완료')).toBeTruthy();
    expect(within(launch).getByText('루프가 다음에 집을 항목').closest('li')!.textContent).toContain('법률 검토');
    expect(screen.getByTestId('stable-loop').textContent).toContain('아직 점검 전');
  });
  it('shows the loop report once there is one, and no paths anywhere', async () => {
    await page(data({ loop: { at: '2026-11-11T01:00:00Z', now: '체크리스트 1/2', next: '법률 검토 질문지' } }));
    expect(screen.getByTestId('stable-loop').textContent).toContain('법률 검토 질문지');
    expect(document.body.textContent).not.toMatch(/~\/|\/home\/|\.md\b|stable-donation/);
  });
  it('a missing note says so', async () => {
    await page(data({ productState: 'missing', status: null, decisions: [] }));
    expect(screen.getByTestId('stable-headline').textContent).toBe('이 제품의 기록을 아직 찾지 못했어요.');
    expect(screen.queryByTestId('stable-decision')).toBeNull();
  });
});
