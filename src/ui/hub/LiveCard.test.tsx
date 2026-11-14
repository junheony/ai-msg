// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { hanSection } from '../../server/hub/quantHan';
import { SectionView } from './HubPage';

afterEach(cleanup);
const NOW = Date.parse('2026-11-14T17:50:00+09:00');
const data = (o: Record<string, unknown>) => ({ han: { mode: '모의 실주문(전송 안 함)', dryrun: true, status: '정상', today_pnl_krw: -950, week_volume_krw: 11_819_131, inventory: [{ symbol: 'BTC', krw: 1000 }], inventory_krw_total: 1000, generated_at: '2026-11-14T17:48:17+09:00', ...o } });

describe('LiveCard', () => {
  it('모의: 배지·구분 속성·결론, 5개 숫자, 합계 줄이 한 화면에서 같은 값', () => {
    render(<SectionView s={hanSection(data({}), NOW)} name="QUANT" />);
    expect(screen.getByTestId('live-badge').textContent).toBe('실거래 시작 전 · 모의');
    expect(screen.getByTestId('live-card').getAttribute('data-real')).toBe('false');
    expect(document.querySelectorAll('.lv-num')).toHaveLength(5);
    expect(document.querySelector('.lv-inv-rows .sum dd')!.textContent).toBe('+1,000원');
    expect(document.querySelectorAll('.lv-num.missing')).toHaveLength(2);
    expect(document.querySelector('.lv-inv-h')!.textContent).toBe('보유 재고 평가액 (코인별, 원화)');
    expect(document.querySelector('.lv-inv-rows .sum dt')!.textContent).toBe('보유 재고 평가액 합계');
    expect(document.querySelectorAll('.lv-inv-rows .good, .lv-inv-rows .bad, .lv-inv-rows .pos, .lv-inv-rows .neg')).toHaveLength(0); // 재고 금액은 손익색 없음
  });
  it('실주문 + 멈춘 자료: 실계좌 배지와 데이터 멈춤 경고', () => {
    render(<SectionView s={hanSection(data({ mode: '실주문', dryrun: false, generated_at: '2026-11-14T17:00:00+09:00' }), NOW)} name="QUANT" />);
    expect(screen.getByTestId('live-badge').textContent).toBe('실계좌 · 실돈');
    expect(screen.getByRole('alert').textContent).toContain('데이터 멈춤');
  });
  it('현재 전략 한 줄: 기본 문구엔 22:58 기준 라벨, 엔진 문구엔 라벨 없음', () => {
    render(<SectionView s={hanSection(data({}), NOW)} name="QUANT" />);
    expect(screen.getByTestId('live-strategy').textContent).toContain('메이커 매수');
    expect(document.querySelector('.lv-basis')!.textContent).toBe('22:58 기준');
    cleanup();
    render(<SectionView s={hanSection(data({ strategy_summary: '엔진이 쓴 문구' }), NOW)} name="QUANT" />);
    expect(screen.getByTestId('live-strategy').textContent).toContain('엔진이 쓴 문구');
    expect(document.querySelector('.lv-basis')).toBeNull();
  });
  it('미체결 열: 필드 없으면 열 숨김(0·빈칸 없음), 있으면 코인별 표시', () => {
    render(<SectionView s={hanSection(data({}), NOW)} name="QUANT" />);
    expect(document.querySelectorAll('.lv-inv-rows dd.oo')).toHaveLength(0);
    expect(document.querySelector('.lv-inv-rows')!.textContent).not.toContain('미체결');
    cleanup();
    render(<SectionView s={hanSection(data({ per_symbol: { BTC: { open_orders: 3 } } }), NOW)} name="QUANT" />);
    expect([...document.querySelectorAll('.lv-inv-rows dd.oo')].map((e) => e.textContent)).toEqual(['미체결 3건']);
  });
});
