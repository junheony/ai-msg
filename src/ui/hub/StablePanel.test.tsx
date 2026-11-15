// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { risksOf } from '../../server/hub/controls/next';
import type { TabView } from '../../server/hub/controls/tabnext.types';
import { parseLaunch } from '../../shared/launch-checklist';
import type { StableResponse } from '../../shared/stable-types';
import type { CtlApi } from './controls/api';
import { CtlProvider } from './controls/context';
import { applyBrief, codeLine, decisionKind, entityBrief, eventWhen, itemBrief, itemKey, normalizeStable, StablePage, stableHeadline } from './StablePanel';

afterEach(cleanup);

const data = (over: Partial<StableResponse> = {}): StableResponse => ({
  name: '스테이블 후원', oneLine: '스테이블코인 후원', stage: 'idea', status: '아직 코드는 없어요.',
  design: ['후원 한 번이 컨트랙트 한 번'], recent: [{ when: '2026-11-09 19:38', text: '오너가 처음 제안' }],
  blocked: ['법 검토 전'], decisions: ['법인 국가', '수수료율'],
  choices: { brand: [], entity: [], fee: [], start: [] }, similar: [{ name: 'Tonation', url: 'https://tonation.me/', note: 'TON' }],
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
  it('the headline says the stage and what is left to decide, at most 20px; the status line moves under the card', async () => {
    await page();
    expect(screen.getByTestId('stable-headline').textContent).toBe('아이디어 단계예요 — 법인·수수료 2가지를 정하면 다음으로 넘어가요');
    expect(stableHeadline('idea', ['브랜드 이름', '법인 나라', '수수료', '시작 시점'])).toBe('아이디어 단계예요 — 이름·법인·수수료·시작 시점 4가지를 정하면 다음으로 넘어가요');
    expect(stableHeadline('idea', [])).toBeNull();
    expect(document.querySelector('.st-status')!.textContent).toBe('아직 코드는 없어요.');
  });
  it('shows the loop report once there is one, and no paths anywhere', async () => {
    await page(data({ loop: { at: '2026-11-11T01:00:00Z', now: '체크리스트 1/2', next: '법률 검토 질문지 (~/wiki/research/stable-kr-legal-sources-verified.md) 갱신' } }));
    expect(screen.getByTestId('stable-loop').textContent).toContain('법률 검토 질문지 갱신');
    expect(document.body.textContent).not.toMatch(/~\/|\/home\/|\.md\b|stable-donation/);
  });
  it('a missing note says so', async () => {
    await page(data({ productState: 'missing', status: null, decisions: [] }));
    expect(screen.getByTestId('stable-headline').textContent).toBe('이 제품의 기록을 아직 찾지 못했어요.');
    expect(screen.queryByTestId('stable-decision')).toBeNull();
  });
});

const CHECKLIST = [
  '## 법·구조', '- [x] 돈을 맡지 않는 구조', '- [ ] 한국 영업 법률 검토 질문지 — 질문 목록과 공개 자료 근거 (보내지는 않음)',
  '- [ ] 법인 국가 후보 비교 — 비교표', '- [ ] [오너] 법인 국가 고르기와 변호사 의견서 의뢰 여부 — 탭에서 고름',
  '## 컨트랙트', '- [ ] 코인·체인 비교 — 표', '- [ ] [오너] 수수료율과 코인·체인 고르기 — 추천안 중 고름',
  '- [ ] 분배 컨트랙트 초안 — 관리자 권한 없음, 업그레이드 없음', '- [ ] 테스트넷 올리기와 테스트 — 테스트넷 주소와 테스트 후원 거래 3건 (실제 돈 없음)',
  '- [ ] [오너] 메인넷 배포 — 오너 승인 뒤',
  '## 배포·보안·모니터링', '- [ ] 스테이징 사이트 — 내부에서만 보는 주소 (외부 공개 안 함)', '- [ ] 출시 점검표 최종 확인 — 전부 [x]',
].join('\n');

describe('stable briefs', () => {
  it('a loop item, the comparison and every answer start a job; none is filed to 정하실 일 by a risk word', () => {
    const c = parseLaunch(CHECKLIST);
    for (const it of c.items.filter((i) => !i.done && !i.owner)) expect([it.text, risksOf(`${it.text}\n${itemBrief(it)}`)]).toEqual([it.text, []]);
    expect(risksOf(entityBrief())).toEqual([]);
    for (const k of ['brand', 'entity', 'fee', 'start', 'legal'] as const) expect([k, risksOf(applyBrief(k, '바로도네'))]).toEqual([k, []]);
    expect(itemKey(c.items[1]!)).toBe('launch:한국 영업 법률 검토 질문지');
  });
  it('each 정하실 일 line finds its candidates', () => {
    expect(['브랜드 이름과 도메인을 정해 주세요.', '법인을 둘 나라를 정하고', '수수료율(예: 3%)과 받을 코인·체인', '실제 돈이 오가는 시작 시점(메인넷 배포…)', '그 밖'].map(decisionKind))
      .toEqual(['brand', 'entity', 'fee', 'start', null]);
  });
});

const VIEW: TabView = { mode: 'stable', now: '', recs: [], auto: [], timeline: [], score: null, acts: [], decisions: {}, held: [], by: 'rule', locked: false };
function withCtl(r: StableResponse) {
  const tabRun = vi.fn(async () => ({ say: '작업을 시작했어요' }));
  const tabDecide = vi.fn(async () => ({ say: '정했어요' }));
  const api = { tab: async () => VIEW, tabRun, tabDecide } as unknown as CtlApi;
  render(
    <CtlProvider value={{ feed: { api, state: null, runs: [], error: null, refresh: () => {} }, compose: () => {} }}>
      <StablePage api={{ get: async () => r }} />
    </CtlProvider>,
  );
  return { tabRun, tabDecide };
}
const full = () => data({
  decisions: ['브랜드 이름과 도메인을 정해 주세요.', '법인을 둘 나라를 정하고 의견서를 받을지 정해 주세요.', '수수료율과 받을 코인·체인을 정해 주세요.', '실제 돈이 오가는 시작 시점을 알려 주세요.'],
  choices: {
    brand: [{ label: '바로도네', hint: '바로 가는 후원', recommended: true }, { label: '달러도네', hint: '달러', recommended: false }, { label: '지갑후원', hint: null, recommended: false }],
    entity: [], fee: [{ label: '3% · USDC·USDT · Base', hint: '싸요', recommended: true }, { label: '1% · USDC · Solana', hint: null, recommended: false }],
    start: [{ label: '테스트넷 테스트가 끝나면 승인 요청', hint: '테스트넷 3건 뒤', recommended: true }],
  },
  launch: parseLaunch(CHECKLIST),
});

describe('StablePage with controls', () => {
  it('every 정하실 일 is a button: brand candidates (+ own name), a comparison to run, fee and start picks', async () => {
    const { tabDecide, tabRun } = withCtl(full());
    const card = await screen.findByTestId('stable-decision');
    expect(within(card).getByRole('button', { name: '바로도네 (추천)' })).toBeTruthy();
    // one main button: only the current decision (브랜드) keeps the filled 추천 pick; the rest are folded, plain
    expect(within(card).getAllByRole('button', { name: /\(추천\)/ })).toHaveLength(1);
    expect(card.querySelectorAll('.cb-btn.solid')).toHaveLength(1);
    expect(within(card).getByTestId('stable-decision-rest').textContent).toContain('다음 결정 3건');
    expect(within(card).getByRole('button', { name: '3% · USDC·USDT · Base' })).toBeTruthy();
    expect(within(card).getByRole('button', { name: '테스트넷 테스트가 끝나면 승인 요청' })).toBeTruthy();
    expect(within(card).getByText('추천 이유 · 바로 가는 후원')).toBeTruthy();
    // no 법인 후보 yet: the comparison runs first
    expect(within(card).getByRole('button', { name: '후보 비교 실행' })).toBeTruthy();
    expect(within(card).queryByRole('group', { name: '법인을 둘 나라' })).toBeNull();
    // own name
    fireEvent.change(within(card).getByLabelText('브랜드 이름 직접 입력'), { target: { value: '스테이블팁' } });
    fireEvent.click(within(card).getByRole('button', { name: '이 이름으로 정하기' }));
    await waitFor(() => expect(tabDecide).toHaveBeenCalledWith(expect.objectContaining({ mode: 'stable', key: 'stable:brand', choice: '스테이블팁', note: '직접 입력' })));
    // a candidate goes through the confirm
    fireEvent.click(within(card).getByRole('button', { name: '3% · USDC·USDT · Base' }));
    fireEvent.click(await screen.findByRole('button', { name: "'3% · USDC·USDT · Base'로 정하기" }));
    await waitFor(() => expect(tabDecide).toHaveBeenCalledWith(expect.objectContaining({ key: 'stable:fee', choice: '3% · USDC·USDT · Base', apply: expect.stringContaining('[오너] 수수료율과 코인·체인 고르기') })));
    // the comparison
    fireEvent.click(within(card).getByRole('button', { name: '후보 비교 실행' }));
    fireEvent.click(await screen.findByRole('button', { name: '시작' }));
    await waitFor(() => expect(tabRun).toHaveBeenCalledWith(expect.objectContaining({ key: 'launch:법인 국가 후보 비교', brief: expect.stringContaining('법인 후보:') })));
  });
  it('once the comparison wrote 법인 후보, the country is a pick too', async () => {
    withCtl({ ...full(), choices: { ...full().choices, entity: [{ label: '싱가포르', hint: '규제가 분명', recommended: true }, { label: '아랍에미리트', hint: null, recommended: false }] } });
    const card = await screen.findByTestId('stable-decision');
    expect(within(card).getByRole('button', { name: '싱가포르' })).toBeTruthy();
    expect(within(card).getByRole('button', { name: '후보 다시 비교' })).toBeTruthy();
  });
  it('the checklist: loop items say 루프가 알아서 진행 and run now; owner items have no run button', async () => {
    const { tabRun } = withCtl(full());
    const launch = await screen.findByTestId('stable-launch');
    const row = (t: string) => within(launch).getByText(t, { exact: false }).closest('li')!;
    expect(row('한국 영업 법률 검토 질문지').textContent).toContain('루프가 다음에 집을 항목');
    for (const t of ['코인·체인 비교', '분배 컨트랙트 초안', '테스트넷 올리기와 테스트']) {
      expect(row(t).textContent).toContain('루프가 알아서 진행');
      expect(within(row(t)).getByRole('button', { name: '지금 실행' })).toBeTruthy();
    }
    for (const t of ['수수료율과 코인·체인 고르기', '메인넷 배포']) {
      expect(row(t).textContent).toContain('오너가 정함');
      expect(within(row(t)).queryByRole('button')).toBeNull();
    }
    // the comparison's button lives in 정하실 일 only (one button per job on the page)
    expect(within(row('법인 국가 후보 비교')).queryByRole('button')).toBeNull();
    fireEvent.click(within(row('테스트넷 올리기와 테스트')).getByRole('button', { name: '지금 실행' }));
    fireEvent.click(await screen.findByRole('button', { name: '시작' }));
    await waitFor(() => expect(tabRun).toHaveBeenCalledWith(expect.objectContaining({ mode: 'stable', key: 'launch:테스트넷 올리기와 테스트', brief: expect.stringContaining('완료 조건: 테스트넷 주소와 테스트 후원 거래 3건') })));
  });
});
