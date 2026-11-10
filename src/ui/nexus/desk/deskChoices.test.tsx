// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CtlProvider, type CtlContext } from '../../hub/controls/context';
import type { CtlApi } from '../../hub/controls/api';
import { loadTab } from '../../hub/controls/TabButtons';
import type { TabView } from '../../../server/hub/controls/tabnext.types';
import { DeskDecisions } from './DeskDecisions';
import { DESK_CHOICES, deskIdOfAction, deskKey, deskOptions, isWeighty, sinceKo, splitDesk, type DeskDecision } from './deskChoices';

/** 라이브 /api/obs/desk(2026-11-10) 모양 그대로 — kr_bottom_rule_fix 만 열려 있고 셋은 정해짐. */
const ROWS: DeskDecision[] = [
  { id: 'probe_buy_side', since: '2026-09-05', q: '체결 프로브 매수처를 빗썸에서 국내끼리 또는 업비트매수로 돌릴까', options: ['빗썸 유지', '업비트매수', '국내끼리'], status: 'decided', answer: '빗썸 유지 — 빗썸은 출금창구로 쓴다', days: 66 },
  { id: 'probe_live', since: '2026-09-05', q: 'fill_probe 를 DRY 에서 LIVE 로 켤까', options: ['켠다 (OKX USDT $400)', 'DRY 더 본다', '이 축 종료'], status: 'decided', answer: '이 축 종료', days: 66 },
  { id: 'kr_bottom_rule_fix', since: '2026-09-29', q: "덤핑·점화 채점기 통과 기준에 '비용 뒤 순수익>0'을 추가할까", why: '지금은 플라시보 분위만 봐서 kr|바닥처럼 손실 부류도 ★통과★로 찍힌다.', options: ['추가한다', '표시만 따로 단다', '그대로 둔다'], status: 'open', days: 42 },
  { id: 'h2_carry_prereg', since: '2026-09-29', q: 'H2 캐리를 비용 절감판으로 재사전등록해 전방 검증할까', options: ['진행', 'xcarry 09-30 판정 뒤', '접는다'], status: 'decided', answer: '진행 → 캐리 v2 1년 검증 전부 FAIL', days: 42 },
];

const view = (decisions: TabView['decisions'] = {}): TabView => ({ mode: 'nexus', now: '2026-11-10T14:00:00Z', recs: [], auto: [], timeline: [], score: null, acts: [], decisions, held: [], by: 'rule', locked: false });

function ctl(v: TabView) {
  const tabDecide = vi.fn(async () => ({ say: 'ok' }));
  const api = { tab: vi.fn(async () => v), tabDecide } as unknown as CtlApi;
  const value: CtlContext = { feed: { api, state: null, runs: [], error: null, refresh: () => {} }, compose: () => {} };
  return { value, tabDecide };
}

afterEach(cleanup);

describe('책상 결정 → 버튼', () => {
  it('42일은 맞다: 서울 자정 기준 9월 29일 → 11월 10일 = 42일 (대시보드 daysSince 와 같은 셈)', () => {
    const now = Date.parse('2026-11-10T23:30:00+09:00');
    const days = Math.floor((now - Date.parse('2026-09-29T00:00:00+09:00')) / 86_400_000);
    expect(days).toBe(42);
    expect(sinceKo('2026-09-29')).toBe('9월 29일');
  });

  it('통과 기준 선택지: 추가한다·표시만은 채점기 파일 경로를 담은 반영 지시, 그대로 둔다는 기록만', () => {
    const o = deskOptions(ROWS[2]!);
    expect(o.map((x) => x.label)).toEqual(['추가한다', '표시만 따로 단다', '그대로 둔다']);
    expect(o[0]!.apply).toContain('~/arbitrage-nexus/scripts/ignite_judge.py');
    expect(o[0]!.apply).toContain('desk_verdicts.json');
    expect(o[0]!.recommended).toBe(true);
    expect(o[1]!.apply).toContain('ignite_judge.py');
    expect(o[2]!.apply).toBeUndefined();
  });

  it('실거래를 켜는 결정은 반영 지시 없이 기록만', () => {
    expect(isWeighty(ROWS[1]!)).toBe(true);
    expect(isWeighty(ROWS[2]!)).toBe(false);
    const withApply = { ...ROWS[1]!, id: 'x' };
    DESK_CHOICES.x = { 'DRY 더 본다': { apply: '- 무언가 바꾼다' } };
    try { expect(deskOptions(withApply).every((o) => !o.apply)).toBe(true); } finally { delete DESK_CHOICES.x; }
  });

  it('기다리는 것과 정한 것: 허브 버튼으로 정한 것도 정한 것', () => {
    expect(splitDesk(ROWS, {}).waiting.map((d) => d.id)).toEqual(['kr_bottom_rule_fix']);
    const s = splitDesk(ROWS, { [deskKey('kr_bottom_rule_fix')]: { choice: '추가한다', at: 'x' } });
    expect(s.waiting).toEqual([]);
    expect(s.done.find((d) => d.id === 'kr_bottom_rule_fix')?.picked?.choice).toBe('추가한다');
    expect(deskIdOfAction('ops:desk:kr_bottom_rule_fix')).toBe('kr_bottom_rule_fix');
    expect(deskIdOfAction('ops:키:빗썸')).toBeNull();
  });

  it('화면: 기다리는 선택지가 위에 버튼으로, 정한 3건은 접힌 한 줄 — 누르면 tab/decide 에 반영 지시가 간다', async () => {
    const { value, tabDecide } = ctl(view());
    render(<CtlProvider value={value}><DeskDecisions rows={ROWS} /></CtlProvider>);
    const sec = screen.getByTestId('desk-dec');
    expect(sec.textContent).toContain('9월 29일부터 42일째 기다림');
    const done = screen.getByTestId('desk-done');
    expect(done.querySelector('summary')!.textContent).toBe('정한 것 3건 · 펼치기');
    expect(done.hasAttribute('open')).toBe(false);
    // 같은 결정이 두 번 나오지 않는다
    expect(sec.querySelectorAll('[data-desk-id="kr_bottom_rule_fix"]').length).toBe(1);
    const row = sec.querySelector('[data-desk-id="kr_bottom_rule_fix"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: '추가한다 (추천)' }));
    fireEvent.click(await screen.findByRole('button', { name: "'추가한다'로 정하기" }));
    await waitFor(() => expect(tabDecide).toHaveBeenCalledTimes(1));
    const body = (tabDecide.mock.calls[0] as unknown as [{ key: string; choice: string; apply?: string }])[0];
    expect(body.key).toBe('nexus:desk:kr_bottom_rule_fix');
    expect(body.choice).toBe('추가한다');
    expect(body.apply).toContain('ignite_judge.py');
  });

  it('허브에서 이미 정했으면 기다림 0, 정한 것 4건 안에서 정함 칩', async () => {
    const { value } = ctl(view({ [deskKey('kr_bottom_rule_fix')]: { choice: '그대로 둔다', at: '2026-11-10T14:00:00Z' } }));
    await loadTab(value.feed.api, 'nexus'); // 탭 보기 저장소는 모듈 공용 — 앞 테스트의 빈 보기를 이 답으로 갈아 둔다
    render(<CtlProvider value={value}><DeskDecisions rows={ROWS} /></CtlProvider>);
    await waitFor(() => expect(screen.getByTestId('desk-done').querySelector('summary')!.textContent).toBe('정한 것 4건 · 펼치기'));
    expect(screen.getByText('기다리는 결정이 없어요.')).toBeTruthy();
    expect(screen.getByTestId('desk-done').textContent).toContain('정함 · 그대로 둔다');
  });

  it('컨트롤이 없으면(읽기 전용) 선택지를 글로만', async () => {
    await loadTab(ctl(view()).value.feed.api, 'nexus');
    render(<DeskDecisions rows={ROWS} />);
    expect(screen.getByTestId('desk-dec').textContent).toContain('선택지: 추가한다 / 표시만 따로 단다 / 그대로 둔다');
  });
});
