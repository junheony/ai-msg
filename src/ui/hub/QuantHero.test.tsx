// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { hanSection } from '../../server/hub/quantHan';
import type { HubSection } from '../../shared/hub-types';
import { groupTimeline, isOwnerDecision, isResult, splitRecs } from './controls/TabNext';
import { sectionCount } from './HubPage';
import { chipWon, floorSentence, heroVerdict, leftText, pnlTone, QuantHero, QuantStatusCards, QuantTiles, ringSentence, stampOf, strategyHead, wonText } from './QuantHero';
import { FriendCards, dayTip, exchangeMark, friendsHead, initialOf, leftOut, monthLabel, wonExact, wonShort, wonTip } from './QuantFriends';
import type { HubFriendCards } from '../../shared/hub-types';

afterEach(cleanup);
const NOW = Date.parse('2026-11-15T06:50:00+09:00');
// 5억 하한(11-17 00:00 KST 마감)은 서버가 더 내지 않는다(2026-11-20). 머리 컴포넌트는 floor 가 오면 그리므로, 테스트가 그때 값을 직접 채운다.
const DEADLINE = Date.parse('2026-11-17T00:00:00+09:00');
const floorOf = (week: unknown, now: number): Extract<HubSection, { kind: 'live' }>['floor'] => {
  if (typeof week !== 'number') return null;
  const left = DEADLINE - now, h = left / 3_600_000, remain = Math.max(0, 500_000_000 - week);
  return { ratio: week / 500_000_000, hoursLeft: Math.max(0, h), perHour: left > 0 && remain ? remain / h : null };
};
const withFloor = (d: { han: Record<string, unknown> }, now: number) => ({ ...(hanSection(d, now) as Extract<HubSection, { kind: 'live' }>), floor: floorOf(d.han.week_volume_krw, now) });
// 11-15 06:50 실계좌 모양 (숫자만 옮김)
const han = (o: Record<string, unknown> = {}) => withFloor({ han: { mode: '실주문 LIVE (실계좌 · 실돈)', real_money: true, dryrun: false, status: '정상', engine_up_minutes: 43, today_pnl_krw: -1350, session_pnl_krw: 15_230, inventory_mtm_krw: -16_581, today_volume_krw: 201_782_746, week_volume_krw: 425_269_038, fees_paid_krw: 0, pnl_residual_krw: 1, inventory: [{ symbol: 'BTC', krw: 36_638 }], inventory_krw_total: 36_638, generated_at: '2026-11-15T06:49:00+09:00', ...o } }, NOW);

describe('QUANT 머리 (QuantHero)', () => {
  it('첫 줄 오른쪽 끝 시각 · 새로고침 → 결론 한 문장 → 목표 고리 · 큰 숫자 → 칩 한 줄; 같은 숫자를 두 번 쓰지 않는다 (목업 2026-11-16)', () => {
    let hits = 0;
    render(<QuantHero s={han()} at="2026-11-14T23:15:00Z" onRefresh={() => { hits++; }} />);
    const lead = screen.getByTestId('hub-lead');
    // 첫 줄: 배지 · 엔진 (왼쪽) / 08:15 · 새로고침 (오른쪽 끝, 테두리 없는 아이콘 버튼)
    const top = lead.querySelector('.qh-top')!;
    expect(top.lastElementChild!.getAttribute('data-testid')).toBe('qh-stamp');
    expect(screen.getByTestId('qh-stamp').textContent).toBe('08:15');
    expect(screen.getByTestId('qh-stamp').title).toBe('2026-11-15 08:15 기준');
    fireEvent.click(screen.getByRole('button', { name: '지금 새로고침' }));
    expect(hits).toBe(1);
    // 결론은 고리가 보여 주는 %를 다시 쓰지 않는다 (실데이터: 주 425,269,038원 / 5억, 마감까지 41시간 10분)
    expect(lead.querySelector('.qh-h')!.textContent).toBe('이번 주 거래대금 목표까지 남은 1일 17시간, 시간당 182만 원 더 거래해야 해요.');
    expect(screen.getByTestId('qh-ring').textContent).toBe('85%목표 5억');
    // 「거래대금 목표 5억」: 고리 위 라벨 「거래대금」 + 고리 안 「목표 5억」, 읽어 주는 말은 한 줄로
    expect(lead.querySelector('.qh-goal-l')!.textContent).toBe('거래대금');
    expect(screen.getByTestId('qh-ring').getAttribute('aria-label')).toBe('이번 주 거래대금 목표 5억 · 85%');
    const big = [...lead.querySelectorAll('.qh-num')];
    expect(big.map((n) => n.querySelector('.qh-l')!.textContent)).toEqual(['오늘 손익', '누적 손익']);
    expect(big.map((n) => n.querySelector('.qh-v')!.textContent)).toEqual(['−1,350원', '−1,351원']);
    expect(big.map((n) => n.querySelector('.qh-v')!.className)).toEqual(['qh-v down', 'qh-v down']);
    // 누적 손익 풀이는 재고 칩의 ⓘ 안으로
    expect(screen.getByTestId('qh-cum-sub').textContent).toBe('누적 손익 = 거래 +15,230원 + 재고 평가 −16,581원');
    const chips = screen.getByTestId('hero-secondary');
    expect([...chips.querySelectorAll('.qh-chip > .k')].map((k) => k.textContent)).toEqual(['오늘 거래대금', '이번 주', '수수료', '맞춤 차이', '전략', '재고']);
    expect(chips.textContent).toContain('오늘 거래대금2.02억원');
    expect(chips.textContent).not.toContain('85.1%'); // 5억 하한은 고리에만
    for (const v of ['−1,350원', '85%', '2.02억원']) expect(lead.textContent!.split(v).length - 1).toBe(1);
    // 설명(ⓘ)은 닫혀 있다
    expect([...lead.querySelectorAll('details.qh-why')].map((d) => (d as HTMLDetailsElement).open)).toEqual([false, false]);
    // 열면 바깥 누름 · Esc 로 닫힌다
    const why = lead.querySelector('details.qh-why') as HTMLDetailsElement;
    why.open = true;
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(why.open).toBe(false);
    why.open = true;
    fireEvent.pointerDown(why.querySelector('.qh-tip')!);
    expect(why.open).toBe(true);
    fireEvent.pointerDown(document.body);
    expect(why.open).toBe(false);
  });
  it('칩 금액 · 고리 문장 · 시각 · 전략 머리', () => {
    expect(['85,588,204원', '814,121,511원', '201,782,746원', '0원', '−188원', '153,724원', '집계 중'].map(chipWon)).toEqual(['8,559만원', '8.14억원', '2.02억원', '0원', '−188원', '153,724원', '집계 중']);
    expect(ringSentence({ ratio: 1.628, hoursLeft: 10, perHour: null })).toBe('이번 주 거래대금 목표를 넘겼어요.');
    expect(ringSentence({ ratio: 0.6, hoursLeft: 0, perHour: null })).toBe('이번 주 거래대금 목표를 못 채우고 마감됐어요.');
    expect(ringSentence({ ratio: 0.996, hoursLeft: 0.5, perHour: 4_000_000 })).toBe('이번 주 거래대금 목표까지 남은 30분, 시간당 400만 원 더 거래해야 해요.');
    expect(stampOf('2026-11-15T23:15:00Z')).toEqual({ hm: '08:15', full: '2026-11-16 08:15 기준' });
    expect(stampOf(null)).toBeNull();
    expect(strategyHead('XRP 주력 · BTC 유지, ETH·SOL 꺼 둠. 메이커만')).toBe('XRP 주력 · BTC 유지');
  });
  it('엔진 이상 · 자료 멈춤이 결론을 대신하고, 없는 값은 색 없이 「집계 중」', () => {
    render(<QuantHero s={han({ status: '정지', status_reason: '바이낸스 가드', today_pnl_krw: undefined, generated_at: '2026-11-15T06:00:00+09:00' })} />);
    expect(document.querySelector('.qh-h')!.textContent).toBe('실계좌 Han 엔진 정지 — 바이낸스 가드');
    expect(screen.getByRole('alert').textContent).toContain('데이터 멈춤');
    const today = document.querySelector('.qh-num[data-label="오늘 실제 손익"]')!;
    expect(today.className).toContain('missing');
    expect(today.querySelector('.qh-v')!.textContent).toBe('집계 중');
    expect(today.querySelector('.qh-v')!.className).toBe('qh-v ');
  });
  it('손익 색: + 는 up, − 는 down, 0원 · 글자는 색 없음', () => {
    expect(['+1,866원', '−40원', '-40원', '+0원', '0원', '집계 중'].map(pnlTone)).toEqual(['up', 'down', 'down', '', '', '']);
    expect(heroVerdict(han({ week_volume_krw: undefined }))).toBe('실계좌 Han 정상 가동 중이에요.');
  });
  it('결론 문장 갈래: 미달 · 달성 · 마감 지남 · 모의 · 구버전 서버 — 필요액이 0 이나 음수로 찍히지 않는다', () => {
    const live = han();
    expect(live.floor!.ratio).toBeCloseTo(0.8505, 4);
    expect(live.floor!.perHour! * live.floor!.hoursLeft).toBeCloseTo(500_000_000 - 425_269_038, 0); // 필요액 × 남은 시간 = 남은 거래대금
    // 오너 예시와 같은 모양 (92.3%, 남은 1일 16시간, 시간당 957,967원)
    expect(floorSentence({ ratio: 0.923, hoursLeft: 40.5, perHour: 957_967 })).toBe('이번 주 거래대금 목표까지 92% 왔어요. 남은 1일 16시간, 시간당 96만 원 필요해요.');
    expect(floorSentence({ ratio: 0.996, hoursLeft: 0.5, perHour: 4_000_000 })).toBe('이번 주 거래대금 목표까지 99% 왔어요. 남은 30분, 시간당 400만 원 필요해요.');
    // 달성: 11-15 23:53 실데이터 145.5%
    const done = han({ week_volume_krw: 727_405_914 });
    expect(done.floor!.perHour).toBeNull();
    expect(heroVerdict(done)).toBe('이번 주 거래대금 목표 5억을 채웠어요. 지금 145%예요.');
    // 마감 지남
    const late = withFloor({ han: { mode: '실주문 LIVE (실계좌 · 실돈)', real_money: true, dryrun: false, status: '정상', week_volume_krw: 300_000_000, generated_at: '2026-11-17T00:30:00+09:00' } }, Date.parse('2026-11-17T00:31:00+09:00'));
    expect(heroVerdict(late)).toBe('이번 주 거래대금 목표를 못 채우고 마감됐어요. 60%까지 왔어요.');
    expect(heroVerdict({ ...live, real: false })).toMatch(/^\(모의\) 이번 주 거래대금 목표까지 85% 왔어요/);
    // 서버가 하한을 안 주면(2026-11-20 부터 늘 그렇다) 가동 상태만
    expect(heroVerdict({ ...live, floor: undefined })).toBe('실계좌 Han 정상 가동 중이에요.');
    expect(wonText(8_000)).toBe('8,000원');
    expect(wonText(123_000_000)).toBe('1.2억 원');
    expect(leftText(24)).toBe('1일');
    for (const t of [heroVerdict(live), heroVerdict(done), heroVerdict(late)]) expect(t).not.toMatch(/[−-]\d|시간당 0|NaN|undefined/);
  });
});

describe('QUANT 다음 할 일 · 루프 기록 (순수 함수)', () => {
  const rec = (id: string, title: string, why = '', lane: 'go' | 'owner' = 'go') => ({ id, title, why, eta: '20분', lane, from: 'model' as const, brief: '' });
  it('「정해 주세요」 · 「오너가 정한다」는 lane 이 go 여도 오너 결정 — 고정 카드는 그것 하나', () => {
    const recs = [rec('r1', 'G1 7번 미달 원인 읽기 전용 분석', '알아야 다음 방향을 정할 수 있다'), rec('r2', 'IOC 소액 모의 재현', '오너가 3~5만원으로 보자고 했다'), rec('r3', 'G1 불통과 후 다음 방향 정해 주세요', '오너가 정한다')];
    expect(recs.map(isOwnerDecision)).toEqual([false, false, true]);
    expect(isOwnerDecision(rec('x', '키 교체', '', 'owner'))).toBe(true);
    const sp = splitRecs(recs);
    expect(sp.pinned!.id).toBe('r3');
    expect(sp.decide).toBe(true);
    expect(sp.rest.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(splitRecs(recs.slice(0, 2))).toMatchObject({ pinned: { id: 'r1' }, decide: false });
    expect(splitRecs([])).toEqual({ pinned: null, decide: false, rest: [] });
  });
  it('같은 종류 · 문구는 한 줄: 몇 번 · 처음 · 마지막; 결과 줄과 시작 줄을 가른다', () => {
    const t = (at: string, kind: 'launched' | 'graded', text: string, score?: number) => ({ at, kind, text, runId: null, ...(score === undefined ? {} : { score, pass: true }) });
    const g = groupTimeline([t('2026-11-14T19:59:16Z', 'launched', '목표 점검 시작'), t('2026-11-13T10:00:00Z', 'graded', '채점', 80), t('2026-11-13T19:29:03Z', 'launched', '목표 점검 시작'), t('2026-11-10T19:28:19Z', 'launched', '목표 점검 시작')]);
    expect(g.map((x) => [x.text, x.n])).toEqual([['목표 점검 시작', 3], ['채점', 1]]);
    expect(g[0]).toMatchObject({ first: '2026-11-10T19:28:19Z', last: '2026-11-14T19:59:16Z' });
    expect(g.map((x) => isResult(x.latest))).toEqual([false, true]);
  });
});

describe('섹션 머리 숫자', () => {
  it('표의 합계 줄은 세지 않는다 (「친구 봇 5개」인데 6 으로 보이던 것)', () => {
    const t: HubSection = { kind: 'table', title: '디떱봇 5개', columns: ['봇'], rows: [['a'], ['b'], ['c'], ['d'], ['e'], ['합계']], sum: [5] };
    expect(sectionCount(t)).toBe('5');
    expect(sectionCount({ ...t, sum: undefined })).toBe('6');
  });
});

describe('QUANT 친구 봇 카드 (P1-Q1: 제목과 카드가 같은 기간)', () => {
  // 11-09~11-15 실데이터 (quant.test.ts 와 같은 숫자)
  const n7 = [2_696_729, 6_590_083, 1_999_936, 1_448_588, 192_912];
  const names = ['코인원 봇', '빗썸 봇', '업비트 봇', '바이낸스 봇', '고팍스 봇'];
  const bots = (o: Partial<HubFriendCards> = {}): HubFriendCards => ({
    period: '7일', range: '11-09~11-15', total: 12_928_248,
    rows: names.map((label, i) => ({
      label, exchange: 'x', n7: n7[i]!, y: 1000 * i, syms: 'BTC', seen: '11-15 23:50', days: [1, 2, 3, 4, 5, 6, n7[i]!],
      tag: i === 0 ? 'bomb' : i === 1 ? '보섭이' : null, today: 100 * (i + 1), n30: n7[i]! * 2, n30Days: 30, capital: i === 4 ? null : 1_000_000_000, ret30: i === 4 ? null : 0.5,
      symbols: i === 4 ? [] : ['XRP', 'SOPH', 'MEGA'], daily: ['11-09', '11-10', '11-11', '11-12', '11-13', '11-14', '11-15'].map((d, j) => ({ d, net: j === 2 ? null : j === 3 ? -5000 : 10_000 })),
    })),
    check: { ok: true, total: 12_928_248, rowSum: 12_928_248, diff: 0 },
    totals: { today: 1500, n7: 12_928_248, n30: 25_856_496 }, checks: { today: { ok: true, total: 1500, rowSum: 1500, diff: 0 }, n30: { ok: true, total: 25_856_496, rowSum: 25_856_496, diff: 0 } },
    todayAt: '13:39', n30Days: 30, ...o,
  });
  it('제목 합계 = 카드에 보이는 7일 값의 합, 제목에 「어제」 없음', () => {
    render(<FriendCards b={bots()} />);
    const title = document.querySelector('.qf-h')!.textContent!;
    expect(title).toBe('디떱봇 5개');
    expect(screen.getByTestId('qf-sum').textContent).toBe('7일 11-09~11-15+12,928,248원오늘 13:39까지+1,500원30일+25,856,496원');
    expect(screen.getByTestId('qf-sum').textContent).not.toContain('어제');
    const sumOf = (id: string) => screen.getAllByTestId(id).map((b) => Number(b.textContent!.replace(/[^\d]/g, ''))).reduce((a, v) => a + v, 0);
    const num = (id: string) => Number(screen.getByTestId(id).textContent!.replace(/[^\d]/g, ''));
    expect(sumOf('qf-n7')).toBe(num('qf-total'));
    expect(sumOf('qf-today')).toBe(num('qf-total-today'));
    expect(sumOf('qf-n30')).toBe(num('qf-total-30'));
    expect(screen.getAllByTestId('qf-bot')).toHaveLength(5);
    expect(screen.queryByTestId('qf-check')).toBeNull();
  });
  it('7일 순익 순서로 다섯 봇 모두 표시하고 전체 보기 버튼은 두지 않는다', () => {
    render(<FriendCards b={bots()} />);
    expect(screen.getAllByTestId('qf-bot').map((li) => li.querySelector('.name')!.textContent)).toEqual(['빗썸 봇', '코인원 봇', '업비트 봇', '바이낸스 봇', '고팍스 봇']);
    expect(screen.queryByTestId('qf-all')).toBeNull();
    expect(screen.getByTestId('quant-friends').querySelectorAll('.qf-bot')).toHaveLength(5);
  });
  it('서버 검사가 어긋나면 숨기지 않고 한 줄로 알린다', () => {
    render(<FriendCards b={bots({ check: { ok: false, total: 12_928_248, rowSum: 12_928_247, diff: 1 } })} />);
    expect(screen.getByTestId('qf-check').textContent).toContain('+1원 달라요');
  });
  it('금액 꼴 · 제목 꼴', () => {
    expect([2_696_729, -366_744, 0].map(wonExact)).toEqual(['+2,696,729원', '\u2212366,744원', '0원']);
    expect(friendsHead(bots({ total: null }))).toEqual({ title: '디떱봇 5개', total: null });
    expect([2_221_375, -46_850, 9_788, 125_000_000].map(wonShort)).toEqual(['+222만', '\u22125만', '+9,788원', '+1.25억']);
    expect([30, 12, 0, undefined].map(monthLabel)).toEqual(['30일', '30일 (12일치)', '30일', '30일']);
  });
  it('주인 칩 · 많이 번 종목 · 굴리는 돈 · 날짜별 칸; 없는 자료는 「확인 불가」(0 으로 안 보임)', () => {
    render(<FriendCards b={bots()} />);
    expect(screen.getAllByTestId('qf-tag').map((t) => t.textContent)).toEqual(['보섭이', 'bomb']); // 7일 큰 순
    const [first] = screen.getAllByTestId('qf-bot');
    expect(first!.querySelector('.name')!.textContent).toBe('빗썸 봇');
    expect(first!.querySelector('[data-testid="qf-tag"]')!.textContent).toBe('보섭이');
    expect([...first!.querySelectorAll('[data-testid="qf-sym"]')].map((x) => x.textContent)).toEqual(['XRP', 'SOPH', 'MEGA']);
    expect(first!.querySelector('[data-testid="qf-cap"]')!.textContent).toBe('굴리는 돈 10.00억30일 수익률 +0.50%');
    const days = first!.querySelectorAll('[data-testid="qf-days"] li');
    expect(days).toHaveLength(7);
    expect([...days].map((li) => li.className)).toEqual(['up', 'up', '', 'down', 'up', 'up', 'up']);
    expect(days[2]!.querySelector('.sr')!.textContent).toBe('11-11 확인 불가');
    expect(days[2]!.querySelector('.bar i')).toBeNull();
    expect(days[3]!.querySelector('.sr')!.textContent).toBe('11-12 \u2212\u20a95,000');
    // 이익 +10,000 · 손해 −5,000 → 기준선은 아래에서 1/3, 이익 막대는 위로 2/3, 손해 막대는 아래로 1/3 (퍼센트라 16px · 24px 어느 칸에서도 같은 그림)
    expect((first!.querySelector('[data-testid="qf-days"]') as HTMLElement).style.getPropertyValue('--zero')).toMatch(/^33\.3/);
    expect((days[0]!.querySelector('.bar i') as HTMLElement).style.height).toMatch(/^66\.6/);
    expect((days[3]!.querySelector('.bar i') as HTMLElement).style.height).toMatch(/^33\.3/);
    expect(first!.querySelector('.qf-days-cap')!.textContent).toBe('11-0911-15');
    const last = screen.getAllByTestId('qf-bot').at(-1)!;
    expect(last.querySelector('[data-testid="qf-cap"]')!.textContent).toBe('굴리는 돈 확인 불가');
    expect(last.querySelector('.qf-syms')!.textContent).toContain('확인 불가');
  });
  it('막대 말풍선: 마우스를 올리거나 누르면 「11-12 −₩5,000」, 자료 없는 날은 「확인 불가」', () => {
    render(<FriendCards b={bots()} />);
    const days = screen.getAllByTestId('qf-bot')[0]!.querySelectorAll('[data-testid="qf-days"] li');
    expect(screen.queryByTestId('qf-tip')).toBeNull();
    fireEvent.mouseEnter(days[3]!);
    expect(screen.getByTestId('qf-tip').textContent).toBe('11-12 \u2212\u20a95,000');
    fireEvent.mouseLeave(days[3]!);
    expect(screen.queryByTestId('qf-tip')).toBeNull();
    fireEvent.click(days[2]!);
    expect(screen.getByTestId('qf-tip').textContent).toBe('11-11 확인 불가');
    fireEvent.click(days[0]!);
    expect(screen.getByTestId('qf-tip').textContent).toBe('11-09 +\u20a910,000');
    expect([312_000, -312_000, 0].map(wonTip)).toEqual(['+\u20a9312,000', '\u2212\u20a9312,000', '\u20a90']);
    expect(dayTip('11-12', -312_000)).toBe('11-12 \u2212\u20a9312,000');
  });
  it('아바타: 본체는 이름 이니셜(+숫자), 우하단에 거래소 글자 배지 — 빗썸 카드끼리 구별', () => {
    expect(['빗썸1', '빗썸2', '업비트2 (계정2)', 'WILL', '범수동생계정3'].map(initialOf)).toEqual(['빗1', '빗2', '업2', 'W', '범3']);
    expect(['빗썸', '업비트', ' 바이낸스', ''].map(exchangeMark)).toEqual(['빗', '업', '바', '']);
    render(<FriendCards b={bots({ rows: bots().rows.map((r) => ({ ...r, exchange: '빗썸' })) })} />);
    expect(screen.getAllByTestId('qf-exb')[0]!.textContent).toBe('빗');
    expect(document.querySelector('.qf-bot .av')!.textContent).toBe('빗');
  });
  it('각주 본문은 한 줄, 나머지는 ⓘ 안 — 뺀 계정은 조사 없이 이름만', () => {
    expect(leftOut('실계좌 관측 · 7일 = 11-09~11-15 · 자료 없는 업비트2 (계정2)은 뺌')).toBe('업비트2 (계정2)');
    expect(leftOut('실계좌 관측')).toBeNull();
    render(<FriendCards b={bots()} note="실계좌 관측 · 우리 모의 거래와 합산하지 않음 · 7일 = 11-09~11-15 · 자료 없는 업비트2 (계정2)은 뺌" />);
    expect(document.querySelector('.qf-note')!.textContent).toBe('실계좌 관측 · 모의 거래와 별도 · 굴리는 돈 설명ⓘ');
    expect(screen.queryByTestId('qf-notetip')).toBeNull();
    fireEvent.click(screen.getByTestId('qf-info'));
    expect(screen.getByTestId('qf-notetip').textContent).toContain('굴리는 돈은 원화에 코인');
    expect(screen.getByTestId('qf-notetip').textContent).toContain('자료가 없어 뺀 계정: 업비트2 (계정2)');
    expect(screen.getByTestId('qf-notetip').textContent).not.toContain('은 뺌');
  });
  describe('390 접힌 행', () => {
    const was = window.matchMedia;
    beforeEach(() => { window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia; });
    afterEach(() => { window.matchMedia = was; });
    it('행마다 누르면 펼치고 다시 누르면 접는다; 접힌 행에 7일 값과 막대가 있다', () => {
      render(<FriendCards b={bots()} />);
      const [first, second] = screen.getAllByTestId('qf-bot');
      const taps = screen.getAllByTestId('qf-tap');
      expect(taps).toHaveLength(5);
      expect(first!.querySelector('[data-testid="qf-fold"]')!.textContent).toBe('7일+6,590,083원');
      expect(first!.className).not.toContain('open');
      expect(taps[0]!.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(taps[0]!);
      expect(first!.className).toContain('open');
      expect(second!.className).not.toContain('open');
      expect(taps[0]!.getAttribute('aria-expanded')).toBe('true');
      fireEvent.click(taps[1]!);
      expect(second!.className).toContain('open');
      fireEvent.click(taps[0]!);
      expect(first!.className).not.toContain('open');
    });
    it('막대를 누르면 말풍선만 뜨고 행은 그대로', () => {
      render(<FriendCards b={bots()} />);
      const first = screen.getAllByTestId('qf-bot')[0]!;
      fireEvent.click(first.querySelectorAll('[data-testid="qf-days"] li')[3]!);
      expect(screen.getByTestId('qf-tip').textContent).toBe('11-12 \u2212\u20a95,000');
      expect(first.className).not.toContain('open');
    });
  });
  it('이전 관측 시각은 접지 않고 카드 위에 보인다', () => {
    render(<FriendCards b={bots()} note="실계좌 관측 · 우리 계정과 합산하지 않음 · 관측 12-04 13:00 · 이전 자료" />);
    expect(screen.getByTestId('qf-freshness').textContent).toBe('실계좌 관측 · 우리 계정과 합산하지 않음 · 관측 12-04 13:00 · 이전 자료');
    expect(screen.getByTestId('qf-freshness').closest('details')).toBeNull();
  });
  it('30일 자료가 모자라면 「n일치」를 붙인다', () => {
    render(<FriendCards b={bots({ n30Days: 12 })} />);
    expect(screen.getByTestId('qf-sum').textContent).toContain('30일 (12일치)');
  });
});


describe('owner account tiles', () => {
  it.each([true, false])('keeps historical trial PnL folded when current trial exists: %s', (hasTrial) => {
    render(<QuantStatusCards s={{ kind: 'cards', title: '우리 계정 3개', note: '계정별 관측 결과', items: [{ title: '한', sub: '실계좌 · 읽기 전용', rows: [
      { label: '마지막 기록 2026-11-21', value: '−12,000원' },
      { label: '누적 손익 · 시험 제외', value: '+100원' },
      ...(hasTrial ? [{ label: '시험 구간 12/4 01:12–21:37', value: '−947원' }] : []),
      { label: '지난 시험 손익', value: '−2,680원' },
    ] }] }} />);
    expect(document.querySelector('.qo-main dt')?.textContent).toBe('마지막 기록 2026-11-21');
    expect(document.querySelector('.qo-main dd')?.textContent).toBe('−12,000원');
    expect(screen.queryByText('오늘 손익')).toBeNull();
    expect(screen.queryByText(/PAPER ONLY/)).toBeNull();
    const historical = screen.getByText('−2,680원').closest('details');
    expect(historical).not.toBeNull();
    expect(historical?.open).toBe(false);
    if (hasTrial) {
      expect(screen.getByText('시험 구간 12/4 01:12–21:37').closest('details')).toBeNull();
      expect(screen.getByText('−947원').closest('details')).toBeNull();
    }
    expect(screen.getByText('계정별 관측 결과').closest('details')).toBeNull();
  });
  it('shows result summaries, periods, and one note line; missing readings have no numeric emphasis', () => {
    render(<QuantTiles s={{ kind: 'kvgrid', title: '오늘 결과', note: '측정한 구간의 결과', rows: [
      { label: '한 결과', value: '읽기 실패', sub: '구간 12/4 01:12–21:37', desc: '수집을 다시 확인해요\n둘째 설명' },
      { label: '이전 형식', value: '+100원', sub: '이전 형식 설명' },
      { label: '미측정', value: '—' },
    ] }} />);
    expect(screen.getByText('측정한 구간의 결과')).toBeTruthy();
    expect(screen.getByText('구간 12/4 01:12–21:37').className).toBe('qo-tile-period');
    expect(screen.getByText('수집을 다시 확인해요')).toBeTruthy();
    expect(screen.queryByText('둘째 설명')).toBeNull();
    expect(screen.getByText('이전 형식 설명')).toBeTruthy();
    for (const text of ['읽기 실패', '—']) expect(screen.getByText(text).className).toBe('qo-tile-value missing');
  });
  it('handles dollar signs and large loss values without removing their currency', () => {
    expect(pnlTone('−$40.51')).toBe('down');
    expect(pnlTone('+$100.00')).toBe('up');
    expect(pnlTone('+$0.00')).toBe('');
    render(<QuantStatusCards s={{ kind: 'cards', title: '우리 계정 3개', items: [{ title: 'OKX', badge: '마지막 관측 이후 상태를 확인하지 못했어요', sub: 'PAPER ONLY', rows: [{ label: '오늘 손익', value: '−$1,234,567,890.12' }, { label: '누적 손익', value: '확인 불가' }] }] }} />);
    expect(document.querySelector('.qo-main dd')?.className).toContain('down');
    expect(document.querySelector('.qo-main dd')?.textContent).toBe('−$1,234,567,890.12');
    expect(screen.getByTestId('quant-accounts').textContent).toContain('PAPER ONLY');
  });
});
