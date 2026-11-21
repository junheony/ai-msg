// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { agentTokens } from '../../../shared/human-text';
import type { ProductResponse, Track } from '../../../shared/product-types';
import { normalizeResponse, PaybackPage, ProductPage, StockPage, whenText } from './ProductPanel';

afterEach(cleanup);

const track = (over: Partial<Track> = {}): Track => ({
  id: 'feeback', name: 'Feeback', tagline: '크바연(CBLabs) 페이백·볼륨 플랫폼', stage: 'internal',
  modes: [{ kind: 'off', text: '실거래 꺼짐 (주문이 나갈 길 없음)' }, { kind: 'paper', text: '볼륨 전략은 페이퍼로만 돎' }],
  gates: [],
  capabilities: [{ name: '페이퍼 엔진', state: 'done', paperOnly: false }, { name: '잔고 기반 사이징', state: 'missing', paperOnly: false }, { name: '키 암호화', state: 'partial', paperOnly: false }],
  effort: null,
  metrics: [{ label: '가입자', value: null, note: '서비스 데이터베이스는 이 화면에서 읽지 않음', asOf: null, live: true }, { label: '연결된 거래소', value: '35곳', note: '중앙화 16 · 탈중앙 18', asOf: '2026-10-26', live: false }],
  built: [{ text: '트레이더 검증 2단계' }],
  blockers: [{ text: '라이브 브로커', effort: '5일', ownerInput: null }],
  milestones: [], alerts: [],
  jobs: [{ label: '트레이더 기록 수집', cadence: '15분', state: 'waiting', lastRun: '2026-11-10T10:45:00.000Z', nextRun: '2026-11-10T11:00:00.000Z' }, { label: '일일 평가', cadence: '매일', state: 'failed', lastRun: null, nextRun: null }],
  code: { lines: 2, unpushed: 1, uncommitted: 0, hasRemote: true, lastCommit: '2026-11-04T13:23:54.000Z' },
  updatedAt: '2026-11-04T13:23:54.000Z',
  ...over,
});
const payback = (over: Partial<ProductResponse> = {}): ProductResponse => ({
  product: 'payback', name: 'Payback', headline: '내부 검증 단계, 실거래는 꺼져 있습니다.', subline: '오너 계정 라이브까지 약 22~26일 남았습니다.',
  decisions: [{ text: '약관·면책 법률 검토', track: 'Feeback', asOf: '2026-11-01' }],
  tracks: [track()], sources: [{ label: '라이브 준비도 감사', state: 'ok' }, { label: '코드 상태', state: 'missing' }],
  generatedAt: '2026-11-10T10:50:00.000Z', ...over,
});
const stock = (): ProductResponse => ({
  product: 'stock', name: 'Stock Terminal', headline: '오늘은 카피 리더 중간 판정 날입니다. 주문은 꺼져 있습니다.', subline: 'Semicon Alpha는 데이터만 보여 주고, Compass는 가상 포지션으로 기록합니다.',
  decisions: [{ text: '리더·캐리 화면 머지와 운영 배포 여부', track: 'Compass', asOf: '2026-10-27' }],
  tracks: [
    track({ id: 'semicon', name: 'Semicon Alpha', tagline: '반도체·거시 국면 리서치 터미널', capabilities: [], modes: [{ kind: 'off', text: '주문 기능 없음' }, { kind: 'readonly', text: '데이터 조회만' }], gates: ['거래소 키 연결'] }),
    track({ id: 'compass', name: 'Compass', tagline: '펀딩 캐리·카피 리더 전진 기록', capabilities: [], modes: [{ kind: 'off', text: '실매매 꺼짐' }, { kind: 'paper', text: '펀딩 캐리는 가상 진입으로만 기록' }],
      milestones: [{ label: '판정 기준 사전 등록', date: '2026-10-27', state: 'done', detail: null, result: null }, { label: '카피 리더 중간 판정 (2주)', date: '2026-11-10', state: 'now', detail: '리더 11명 중 5명 이상', result: null }],
      alerts: [{ at: '2026-11-10T08:00:16.000Z', text: '펀딩 캐리 기록 (바이낸스): 거래소가 일시 차단, 3회 연속' }] }),
  ],
  sources: [{ label: '프로젝트 노트', state: 'ok' }], generatedAt: '2026-11-10T10:50:00.000Z',
});

const show = async (el: React.ReactElement) => { render(el); return screen.findByTestId('product-headline').then(async (h) => { await screen.findAllByTestId('product-runway'); return h; }); };

describe('normalizeResponse', () => {
  it('fills a half-written answer instead of failing', () => {
    const r = normalizeResponse('stock', { headline: 7, tracks: [{ stage: 'moon', metrics: [{ label: '지표' }, { value: '1' }], jobs: 'x', modes: [{ kind: 'warp', text: '모드' }] }] });
    expect(r.name).toBe('Stock Terminal');
    expect(r.headline).toBe('상태를 읽지 못했어요.');
    expect(r.tracks[0]!.stage).toBeNull();
    expect(r.tracks[0]!.metrics).toEqual([{ label: '지표', value: null, note: null, asOf: null, live: false }]);
    expect(r.tracks[0]!.jobs).toEqual([]);
    expect(r.tracks[0]!.modes).toEqual([{ kind: 'off', text: '모드' }]);
    expect(() => normalizeResponse('payback', null)).toThrow();
  });
  it('whenText is KST', () => {
    const now = Date.parse('2026-11-10T10:50:00Z');
    expect(whenText('2026-11-10T10:50:00.000Z', now)).toBe('11월 10일 19:50');
    expect(whenText('2026-10-26', now)).toBe('10월 26일');
    expect(whenText('2026-05-04', Date.parse('2027-01-02T00:00:00Z'))).toBe('2026년 5월 4일');
  });
});

describe('ProductPage', () => {
  it('Payback: the decision sits right under the headline, then how money moves', async () => {
    const h = await show(<PaybackPage api={{ get: async () => payback() }} />);
    const hero = h.parentElement!;
    const kids = Array.from(hero.children);
    expect(kids[0]).toBe(h);
    expect(kids[1]!.getAttribute('data-testid')).toBe('product-decisions');
    expect(kids[2]!.getAttribute('data-testid')).toBe('product-modes');
    expect(within(kids[1] as HTMLElement).getByText('약관·면책 법률 검토')).toBeTruthy();
    expect(within(kids[2] as HTMLElement).getByText('꺼짐')).toBeTruthy();
    expect(within(kids[2] as HTMLElement).getByText('페이퍼')).toBeTruthy();
    expect(screen.getByTestId('hub-mode-payback').querySelector('.pill')!.textContent).toBe('읽기 전용');
  });
  it('shows 미수집 for a value nobody recorded, and the stop in progress', async () => {
    await show(<PaybackPage api={{ get: async () => payback() }} />);
    const metrics = screen.getByTestId('product-metrics');
    expect(within(metrics).getByText('미수집')).toBeTruthy();
    expect(within(metrics).getByText(/10월 26일 기록 기준$/)).toBeTruthy();
    const now = screen.getByTestId('product-runway').querySelector('[aria-current="step"]')!;
    expect(now.textContent).toContain('내부 검증');
    expect(screen.getByTestId('product-sources').textContent).toContain('읽지 못한 곳: 코드 상태');
    expect(screen.getByTestId('product-jobs').textContent).toContain('실패');
  });
  it('Stock: two tracks, each with its own modes; decisions say which track', async () => {
    await show(<StockPage api={{ get: async () => stock() }} />);
    expect(screen.getByTestId('product-track-semicon')).toBeTruthy();
    expect(screen.getByTestId('product-track-compass')).toBeTruthy();
    expect(screen.getAllByTestId('product-modes')).toHaveLength(2);
    expect(within(screen.getByTestId('product-decisions')).getByText('Compass')).toBeTruthy();
    expect(screen.getByText('오늘')).toBeTruthy();
    expect(screen.getByText('오너 승인 전에는 켜지 않음')).toBeTruthy();
  });
  it('read-only: the only buttons are reload, and reload asks again', async () => {
    let calls = 0;
    await show(<StockPage api={{ get: async () => { calls++; return stock(); } }} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['다시 불러오기']);
    expect(screen.getByTestId('product-page').querySelectorAll('a, form, input, select, textarea')).toHaveLength(0);
    fireEvent.click(buttons[0]!);
    await screen.findByTestId('product-headline');
    expect(calls).toBeGreaterThanOrEqual(2);
  });
  it('no agent text and no repeated item on the page', async () => {
    for (const r of [payback(), stock()]) {
      await show(<ProductPage id={r.product} api={{ get: async () => r }} />);
      const page = screen.getByTestId(`hub-mode-${r.product}`);
      const lines = Array.from(page.querySelectorAll('li, p, dd, dt, td, th, h1, h2, h3')).map((e) => e.textContent ?? '');
      for (const line of lines) expect(agentTokens(line), line).toEqual([]);
      for (const line of lines) expect(line, line).not.toMatch(/0x[0-9a-f]{4}|127\.0\.0\.1|:\d{4}\b|\/home|—/);
      const items = Array.from(page.querySelectorAll('.pd-decide-text, .pd-built li, .pd-block-text, .pd-ms-label, .pd-jobs tbody th')).map((e) => `${e.closest('[data-testid^="product-track"]')?.getAttribute('data-testid') ?? 'hero'}:${e.textContent}`);
      expect(new Set(items).size).toBe(items.length);
      cleanup();
    }
  });
  it('a failed load says so and keeps the last answer', async () => {
    let n = 0;
    render(<PaybackPage api={{ get: async () => { if (n++ === 0) return payback(); throw new Error('서버가 응답하지 않았어요 (502).'); } }} />);
    await screen.findAllByTestId('product-runway');
    fireEvent.click(screen.getByRole('button'));
    expect((await screen.findByRole('status')).textContent).toContain('마지막으로 받은 내용');
    expect(screen.getByTestId('product-headline').textContent).toBe('내부 검증 단계, 실거래는 꺼져 있습니다.');
  });
  it('nothing loaded yet and the server is down: the headline says what went wrong', async () => {
    render(<PaybackPage api={{ get: async () => { throw new Error('서버가 응답하지 않았어요 (502). 잠시 뒤 다시 불러와 보세요.'); } }} />);
    expect((await screen.findByText(/502/)).getAttribute('data-testid')).toBe('product-headline');
  });
});
