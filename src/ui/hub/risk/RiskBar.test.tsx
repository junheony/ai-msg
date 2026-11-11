// @vitest-environment jsdom
/** 리스크 바: L1 판정 한 줄, 한도 소진율, 권장 크기. 눌러서 동작하는 것이 없어야 한다(표시 전용). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { groupExposure, limitStates, sizePosition } from '../../../shared/risk-sizing';
import type { RiskView } from '../../../shared/risk-types';
import { RiskBar } from './RiskBar';

afterEach(cleanup);
const view = (over: Partial<RiskView> = {}, eq = { now: 10_000, day: 10_000, week: 10_000, peak: 10_000 }): RiskView => {
  const sleeve = eq.now * 0.4;
  const limits = limitStates({ equityNow: eq.now, dayStart: eq.day, weekStart: eq.week, peak: eq.peak });
  const base = { side: 'long', entry: 1, stop: 0.95, sleeve, sleeveMultiplier: limits.sleeveMultiplier } as const;
  return { generatedAt: '2026-11-11T14:00:00Z', state: 'ok', accountStale: false, totalUsdt: eq.now, sleeveUsdt: sleeve, grossUsdt: 800, limits, since: '2026-11-11T10:00:00Z', samples: 4,
    groups: groupExposure([{ symbol: 'ARIA', notional: 500 }, { symbol: 'YGG', notional: 300 }], { sleeve }),
    setups: [{ symbol: 'AKE', side: 'long', entry: 1, stop: 0.95, size: sizePosition({ ...base, riskPct: 0.005 }), sizeHigh: sizePosition({ ...base, riskPct: 0.01 }), groupUsed: 0 }, { symbol: 'XYZ', side: 'long', entry: 1, stop: null, size: sizePosition({ ...base, stop: null }), sizeHigh: sizePosition({ ...base, stop: null }), groupUsed: 0 }],
    setupsNote: null, policyNote: '정책(추정): 거래 슬리브 = 총 자산 40%', ...over };
};
const feed = (v: RiskView | null, error: string | null = null) => render(<RiskBar feed={{ view: v, error }} />);

describe('RiskBar', () => {
  it('정상: L1 한 줄 + 한도 3칸 + 슬리브 + 묶음, 주문 없음 문구', () => {
    feed(view());
    expect(screen.getByTestId('rk-verdict').textContent).toContain('한도 안쪽');
    expect(screen.getByTestId('rk-bar').textContent).toContain('주문은 나가지 않음');
    expect(['rk-day', 'rk-week', 'rk-drawdown'].map((id) => screen.getByTestId(id).dataset.state)).toEqual(['ok', 'ok', 'ok']);
    expect(screen.getByTestId('rk-sleeve').textContent).toContain('$4,000');
    expect(screen.getByTestId('rk-sleeve').textContent).toContain('정책(추정)');
    expect(screen.getByTestId('rk-group').textContent).toContain('ARIA·YGG');
    expect(screen.getByTestId('rk-group').textContent).toContain('추정');
  });
  it('일 한도 도달: 배너가 L1 이고 새 크기는 0 이유로 바뀐다', () => {
    feed(view({}, { now: 9_700, day: 10_000, week: 10_000, peak: 10_000 }));
    expect(screen.getByTestId('rk-verdict').textContent).toContain('0 으로 표시');
    expect(screen.getByTestId('rk-day').dataset.state).toBe('hit');
    expect(screen.getByTestId('rk-sizes').textContent).toContain('손실 한도에 닿아 새 크기는 0');
  });
  it('기록 없음: 한도 칸은 「기록 없음」, 가짜 0% 없음', () => {
    const v = view();
    v.limits = limitStates({ equityNow: 10_000, dayStart: null, weekStart: null, peak: null });
    feed(v);
    expect(screen.getByTestId('rk-day').textContent).toContain('기록 없음');
    expect(screen.getByTestId('rk-verdict').textContent).toContain('기록 쌓는 중');
  });
  it('권장 크기: 금액 0.5%→1%, 손절 없으면 이유', () => {
    feed(view());
    const t = screen.getByTestId('rk-sizes').textContent ?? '';
    expect(t).toContain('$400 → $800'); expect(t).toContain('손절가가 없어 크기를 제안하지 않음');
  });
  it('자산을 못 읽으면 한 줄로 알린다. 버튼·입력·링크 없음', () => {
    const { container } = feed(view({ state: 'no_account', totalUsdt: null, sleeveUsdt: null, grossUsdt: null }));
    expect(screen.getByTestId('rk-verdict').textContent).toContain('못 읽어');
    expect(container.querySelectorAll('button, input, select, textarea, form, a[href], [role="button"]')).toHaveLength(0);
  });
  it('값 없음 + 오류면 오류만', () => { feed(null, '요청 실패 (500)'); expect(screen.getByTestId('rk-bar').textContent).toContain('요청 실패'); });
  it('css: 색 리터럴 없음 (허브 토큰만)', () => {
    const css = readFileSync(join(__dirname, 'risk.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});
