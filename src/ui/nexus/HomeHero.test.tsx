// @vitest-environment jsdom
/** NEXUS 홈 첫 화면(2026-11-11): 확인·추정·미확인 계산, 7일 차트 두 장과 거래소 유입 막대, 시스템 탭으로 옮긴 '자기수리 · 루프' 접힘. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { HubMode, NexusWalletRow, NexusWeek } from '../../shared/hub-types';
import { WeekPnl, WeekSignals } from './HomeHero';
import { ddariEvidence, dayPnl, inflowTop, md, weekCounts } from './homeHero';
import { NexusModeCtx } from './nexusModeCtx';
import SysLoopFold from './sys/SysLoopFold';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const day = (d: string, o: Partial<NexusWeek['days'][number]> = {}) => ({ d, hit: 0, miss: 0, wait: 0, sigUsd: null, ddariUsd: null, ddariN: 0, ddariFixed: 0, ...o });
const week = (o: Partial<NexusWeek> = {}): NexusWeek => ({
  days: [day('2026-11-05'), day('2026-11-06', { hit: 2, miss: 1, sigUsd: 12.5 }), day('2026-11-07'), day('2026-11-08'), day('2026-11-09', { miss: 3, sigUsd: -40 }), day('2026-11-10', { hit: 1, wait: 2, ddariUsd: -130.9, ddariN: 3, ddariFixed: 2 }), day('2026-11-11')],
  families: ['급락 감시'], sig7: -27.5, ddari7: -130.9,
  ddari: { day: '2026-11-10', usd: -130.9, n: 3, ledgerUsd: -5089.23, fixed: 2, rule: 'simfix-20261110' },
  asof: '2026-11-11T00:00:00Z', ...o,
});
const row = (sym: string, usd: number | null, kind = 'kol', venue = 'upbit'): NexusWalletRow => ({ t: null, kind, who: 'w', sym, usd, venue, kr: true });

describe('homeHero 계산', () => {
  it('md · weekCounts · dayPnl', () => {
    expect(md('2026-11-05')).toBe('11/5');
    expect(weekCounts(week())).toEqual({ hit: 3, miss: 4, wait: 2 });
    expect(dayPnl(day('2026-11-01'))).toBeNull();
    expect(dayPnl(day('2026-11-01', { sigUsd: 10, ddariUsd: -30 }))).toBe(-20);
  });
  it('따리 근거: 시가로 바로잡은 판이 있으면 추정, 정정 없이 정산이면 확인, 없으면 미확인', () => {
    expect(ddariEvidence(week())).toBe('추정');
    expect(ddariEvidence(week({ ddari: { day: '2026-11-10', usd: 5, n: 1, ledgerUsd: 5, fixed: 0, rule: null } }))).toBe('확인');
    expect(ddariEvidence(week({ ddari: null }))).toBe('미확인');
    expect(ddariEvidence(null)).toBe('미확인');
  });
  it('inflowTop: 종목별 합, 큰 순 n개, 나머지 수; 체인 입금만이면 확인, 감시 지갑이 섞이면 추정; 값 없는 줄은 뺀다', () => {
    const r = inflowTop([row('ETH', 100), row('ETH', 50, 'deposit', 'bithumb'), row('SOL', 300, 'deposit'), row('X', null), row('Y', 0), row('A', 10), row('B', 5)], 3);
    expect(r.rows.map((x) => [x.sym, x.usd, x.n, x.ev])).toEqual([['SOL', 300, 1, '확인'], ['ETH', 150, 2, '추정'], ['A', 10, 1, '추정']]);
    expect(r.rows[1]!.venues).toEqual(['upbit', 'bithumb']);
    expect(r.total).toBe(465);
    expect(r.rest).toBe(1);
  });
});

describe('7일 차트', () => {
  it('기회: 날마다 쌓은 막대(대기는 빗금), 범례에 합, 마지막 날은 오늘, 표로 보기', () => {
    render(<WeekSignals w={week()} />);
    const f = screen.getByTestId('nx-chart-signals');
    expect(f.querySelector('figcaption')!.textContent).toContain('검증된 신호 급락 감시');
    expect(f.querySelector('.nxh-legend')!.textContent).toBe('진짜 3허수·애매 4채점 대기 2');
    expect(f.querySelectorAll('rect.hit')).toHaveLength(2);
    expect(f.querySelectorAll('rect.wait')).toHaveLength(1);
    expect([...f.querySelectorAll('text.nxh-ax')].map((t) => t.textContent)).toContain('오늘');
    expect(f.querySelectorAll('g.nxh-day title')[1]!.textContent).toBe('11/6 · 진짜 2 · 허수·애매 1 · 채점 대기 0');
    expect(f.querySelectorAll('details.nxh-table tbody tr')).toHaveLength(7);
  });
  it('모의 손익: 따리는 바로잡은 값(-$131 근처, 원장 -$5,089 아님)과 추정 배지, 신호는 확인; 0 아래는 neg', () => {
    render(<WeekPnl w={week()} />);
    const f = screen.getByTestId('nx-chart-pnl');
    const lg = f.querySelector('.nxh-legend')!.textContent!;
    expect(lg).toContain('따리');
    expect(lg).toContain("따리 −$131");
    expect(f.textContent).not.toMatch(/5,?089/);
    expect(f.querySelector('.nxh-ev.ev-est')!.textContent).toBe('추정');
    expect(f.querySelector('.nxh-ev.ev-ok')!.textContent).toBe('확인');
    expect(f.querySelectorAll('rect.dd.neg')).toHaveLength(1);
    expect(f.querySelectorAll('rect.sig')).toHaveLength(2);
    expect(f.textContent).toContain('실거래 없음');
  });
});

describe('시스템 탭 > 자기수리 · 루프 (홈에서 옮겨 옴)', () => {
  it('접혀서 건수만, 펼치면 고장 줄(주의)이 있다', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    const mode = { id: 'nexus', name: 'NEXUS', state: 'warn', lastActivity: null, metrics: {}, links: [], sources: [], tag: null,
      alerts: [{ level: 'warn', text: 'NEXUS 유닛 실패 5 (전체 14)', hint: '/sys' }], nexus: { actions: [] } } as unknown as HubMode;
    render(<NexusModeCtx.Provider value={{ mode, now: Date.parse('2026-11-11T00:00:00Z') }}><SysLoopFold /></NexusModeCtx.Provider>);
    const d = screen.getByTestId('sys-loop-fold') as HTMLDetailsElement;
    expect(d.open).toBe(false);
    expect(d.querySelector('summary')!.textContent).toContain('서버 고장 1줄');
    expect(screen.queryByTestId('nx-ov-att')).toBeNull();
    fireEvent.click(d.querySelector('summary')!);
    expect(screen.getByTestId('nx-ov-att').textContent).toContain('서버 고장');
  });
});

describe('축 눈금', () => {
  it('0 말고 하나는 더 — 실데이터(−$131 ~ +$73)에서 0 하나만 나오던 것', async () => {
    const { ticks } = await import('./HomeHero');
    expect(ticks(-130.9, 73.13)).toEqual([-100, 0]);
    expect(ticks(0, 6)).toEqual([0, 2, 4, 6]);
    expect(ticks(-5, 0).length).toBeGreaterThan(1);
  });
});
