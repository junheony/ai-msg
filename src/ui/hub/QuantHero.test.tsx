// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { hanSection } from '../../server/hub/quantHan';
import type { HubSection } from '../../shared/hub-types';
import { groupTimeline, isOwnerDecision, isResult, splitRecs } from './controls/TabNext';
import { sectionCount } from './HubPage';
import { heroVerdict, pnlTone, QuantHero } from './QuantHero';

afterEach(cleanup);
const NOW = Date.parse('2026-11-15T06:50:00+09:00');
// 11-15 06:50 실계좌 모양 (숫자만 옮김)
const han = (o: Record<string, unknown> = {}) => hanSection({ han: { mode: '실주문 LIVE (실계좌 · 실돈)', real_money: true, dryrun: false, status: '정상', engine_up_minutes: 43, today_pnl_krw: -1350, session_pnl_krw: 15_230, inventory_mtm_krw: -16_581, today_volume_krw: 201_782_746, week_volume_krw: 425_269_038, fees_paid_krw: 0, pnl_residual_krw: 1, inventory: [{ symbol: 'BTC', krw: 36_638 }], inventory_krw_total: 36_638, generated_at: '2026-11-15T06:49:00+09:00', ...o } }, NOW) as Extract<HubSection, { kind: 'live' }>;

describe('QUANT 머리 (QuantHero)', () => {
  it('결론 한 문장 → 오늘 · 누적 손익 큰 숫자(손익 색) → 보조 한 줄; 같은 숫자를 두 번 쓰지 않는다', () => {
    render(<QuantHero s={han()} />);
    const lead = screen.getByTestId('hub-lead');
    expect(lead.querySelector('.qh-h')!.textContent).toMatch(/^실계좌 Han 정상 가동 · 이번 주 5억 하한 85\.1% 채움 — 남은 /);
    const big = [...lead.querySelectorAll('.qh-num')];
    expect(big.map((n) => n.querySelector('.qh-l')!.textContent)).toEqual(['오늘 손익', '누적 손익']);
    expect(big.map((n) => n.querySelector('.qh-v')!.textContent)).toEqual(['−1,350원', '−1,351원']);
    expect(big.map((n) => n.querySelector('.qh-v')!.className)).toEqual(['qh-v down', 'qh-v down']);
    expect(big[1]!.querySelector('.qh-s')!.textContent).toBe('거래 +15,230원 + 재고 평가 −16,581원');
    const sec = screen.getByTestId('hero-secondary').textContent!;
    expect(sec).toContain('오늘 거래대금 201,782,746원');
    expect(sec).not.toContain('85.1%'); // 5억 하한은 결론에만
    expect(sec).not.toContain('1,350'); // 큰 숫자를 보조 줄에 또 쓰지 않음
    for (const v of ['−1,350원', '85.1%', '201,782,746원']) expect(lead.textContent!.split(v).length - 1).toBe(1);
    // 현재 전략 · 보유 재고는 접혀 있다
    expect((screen.getByTestId('live-strategy') as HTMLDetailsElement).open).toBe(false);
    expect((screen.getByTestId('hero-inventory') as HTMLDetailsElement).open).toBe(false);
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
    expect(heroVerdict(han({ week_volume_krw: undefined }))).toBe('실계좌 Han 정상 가동 중');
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
    const t: HubSection = { kind: 'table', title: '친구 봇 5개', columns: ['봇'], rows: [['a'], ['b'], ['c'], ['d'], ['e'], ['합계']], sum: [5] };
    expect(sectionCount(t)).toBe('5');
    expect(sectionCount({ ...t, sum: undefined })).toBe('6');
  });
});
