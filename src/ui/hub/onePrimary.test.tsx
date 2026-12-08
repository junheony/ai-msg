// @vitest-environment jsdom
/**
 * 재채점 P0-2/P0-3 (2026-11-15): 영상·게임·X·Telegram·블로그·AI 아티스트·스테이블 — 공통 블록은 고정 카드 1장에 채운 주 버튼
 * 1개, 나머지는 접힘. 한 화면에 채운 실행 버튼이 2개 나오면 실패한다 (예전 공통 블록은 「실행」 3개, 스테이블은 5개였다).
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { TabView } from '../../server/hub/controls/tabnext.types';
import type { HubMode, XtgData } from '../../shared/hub-types';
import { buildSns, type SnsRaw } from '../../shared/sns';
import type { StableResponse } from '../../shared/stable-types';
import type { CtlApi } from './controls/api';
import { CtlProvider } from './controls/context';
import { TabTop, TabTopProvider } from './controls/TabNext';
import { filledButtons, filledLabels, tabView } from './__fixtures__/onePrimary';
import { StablePage } from './StablePanel';
import { TelegramTab, XTab } from './XtgTabs';

afterEach(() => { cleanup(); localStorage.clear(); });
const NOW = Date.parse('2026-11-15T04:00:00Z');

function inHub(mode: string, view: TabView, ui: React.ReactNode) {
  const api = { tab: async () => view, tabAct: async () => ({ say: '' }), tabRun: async () => ({ say: '' }), tabDecide: async () => ({ say: '' }), ask: async () => ({ say: '' }) } as unknown as CtlApi;
  return render(
    <CtlProvider value={{ feed: { api, state: null, runs: [], error: null, refresh: () => {} }, compose: () => {} }}>
      <TabTopProvider value={{ mode, now: NOW }}>{ui}</TabTopProvider>
    </CtlProvider>,
  );
}
const settle = () => waitFor(() => expect(screen.queryByTestId('next-more')).not.toBeNull());

describe('공통 블록 (영상·게임·블로그·AI 아티스트)', () => {
  for (const mode of ['video', 'game', 'blog', 'artist']) {
    it(`${mode}: 추천 3장이면 고정 카드 1장에만 채운 버튼, 나머지 2장은 접힘 안 외곽선`, async () => {
      const { container } = inHub(mode, tabView(mode), <TabTop focus={{ say: '결론 한 줄', nums: [{ label: '숫자', value: 3 }] }} />);
      await settle();
      expect(filledLabels(container)).toEqual(['실행']);
      expect(screen.getByTestId('next-pinned').querySelectorAll('.solid')).toHaveLength(1);
      expect(screen.getByTestId('next-more').hasAttribute('open')).toBe(false);
      // 결론이 맨 위, 그다음 숫자, 그다음 고정 카드
      const order = [...container.querySelectorAll('[data-testid="tab-say"], [data-testid="tab-nums"], [data-testid="next-pinned"]')].map((e) => e.getAttribute('data-testid'));
      expect(order).toEqual(['tab-say', 'tab-nums', 'next-pinned']);
    });
  }
});

const raw: SnsRaw = { xPosts: [{ id: '1', at: new Date(NOW - 2 * 3_600_000).toISOString(), kind: 'post', text: '글', imp: 5, likes: 1, rt: 0, rep: 0 }], replies: [], tgPosts: [], followers: [] };
const sns = buildSns({ raw, subs: [], daily: [], now: NOW });
const xtg = (forwardOn: boolean): XtgData => ({
  ok: true, reason: null, asOf: '2026-11-15T04:00:00Z', scannedAt: '2026-11-15T12:50:00+09:00', news: [], watch: [],
  work: [{ label: '답글 후보', state: '손볼 후보 6개 대기', at: null }], tg: [], forwardOn, lastForwardAt: '2026-11-04T00:45:22+09:00',
});
const ymode = (forwardOn: boolean) => ({ id: 'yapping', name: 'SNS 성과', state: 'ok', lastActivity: null, metrics: {}, alerts: [], links: [], sources: [], sns, xtg: xtg(forwardOn), page: { headline: '', decision: '', kpis: [], sections: [] } }) as unknown as HubMode;

describe('X · Telegram', () => {
  it('X: 머리줄 → 숫자 → 고정 카드 1장, 채운 버튼은 하나', async () => {
    const { container } = inHub('yapping', tabView('yapping'), <XTab mode={ymode(true)} now={NOW} />);
    await settle();
    expect(filledLabels(container)).toEqual(['실행']);
    expect(container.querySelector('[data-testid="tab-say"]')).toBeNull(); // 결론은 페이지 머리줄 하나
  });
  it('Telegram: 포워딩 결정이 고정 카드면 그 「다시 켜기」 하나만 채우고 추천은 모두 접힘', async () => {
    const { container } = inHub('yapping', tabView('yapping'), <TelegramTab mode={ymode(false)} now={NOW} />);
    await settle();
    expect(filledLabels(container)).toEqual(['다시 켜기']);
    expect(screen.getByTestId('tg-channels').nextElementSibling?.querySelector('[data-testid="tg-forward-decide"]') ?? screen.getByTestId('telegram-headline').parentElement?.querySelector('[data-testid="tg-forward-decide"]')).not.toBeNull();
    expect(screen.queryByTestId('next-pinned')).toBeNull();
  });
  it('Telegram: 결정이 없으면 첫 추천이 고정 카드', async () => {
    const { container } = inHub('yapping', tabView('yapping'), <TelegramTab mode={ymode(true)} now={NOW} />);
    await settle();
    expect(filledLabels(container)).toEqual(['실행']);
  });
});

const stable = (over: Partial<StableResponse> = {}): StableResponse => ({
  name: '스테이블 후원', oneLine: '스테이블코인 후원', stage: 'idea', status: '아직 코드는 없어요.',
  design: [], recent: [], blocked: [],
  decisions: ['브랜드 이름과 도메인을 정해 주세요.', '법인을 둘 나라를 정하고 의견서를 받을지 정해 주세요.', '수수료율과 받을 코인·체인을 정해 주세요.'],
  choices: {
    brand: [{ label: '바로도네', hint: '바로 가는 후원', recommended: true }, { label: '달러도네', hint: null, recommended: false }],
    entity: [], fee: [{ label: '3% · USDC', hint: null, recommended: true }], start: [],
  },
  similar: [], code: null, goals: [],
  launch: { items: [{ group: '법', text: '구조', note: null, done: true }, { group: '법', text: '법률 검토', note: null, done: false }, { group: '기술', text: '컨트랙트 초안', note: null, done: false }, { group: '기술', text: '테스트넷 배포', note: null, done: false }], done: 1, total: 4 },
  loop: null, productState: 'ok', updatedAt: '2026-11-10T11:30:00Z', ...over,
});

describe('스테이블 (P0-3: 주 버튼 5개 → 1개)', () => {
  it('정하실 일이 고정 카드: 그 추천 답 하나만 채우고, 추천 3장·체크리스트 「지금 실행」은 외곽선', async () => {
    const { container } = inHub('stable', tabView('stable'), <StablePage api={{ get: async () => stable() }} />);
    await screen.findByTestId('stable-stages');
    await settle();
    expect(filledLabels(container)).toEqual(['바로도네 (추천)']);
    expect(screen.getByTestId('stable-headline').nextElementSibling?.querySelector('[data-testid="stable-decision"]')).not.toBeNull();
    expect(screen.getByTestId('tab-nums').textContent).toContain('1 / 4');
    expect(container.querySelectorAll('[data-tab-run]').length).toBeGreaterThan(0);
  });
  it('정할 일이 모두 끝나면 첫 추천이 고정 카드, 여전히 채운 버튼은 하나', async () => {
    const { container } = inHub('stable', tabView('stable'), <StablePage api={{ get: async () => stable({ decisions: [] }) }} />);
    await screen.findByTestId('stable-stages');
    await settle();
    expect(filledButtons(container)).toHaveLength(1);
    expect(screen.getByTestId('next-pinned')).toBeTruthy();
  });
});
