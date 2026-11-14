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
    expect(document.querySelectorAll('.lv-num.missing')).toHaveLength(2);
    expect(document.querySelector('.lv-inv-h')!.textContent).toBe('보유 재고 코인별 · 원');
    expect([...document.querySelectorAll('.lv-inv-t thead th')].map((e) => e.textContent)).toEqual(['코인', '보유액', '기준액', '차이']); // 미체결 자료 없음 → 칸 없음
    expect([...document.querySelectorAll('.lv-inv-t tfoot > tr > *')].map((e) => e.textContent)).toEqual(['합계', '1,000', '수집 전', '수집 전']);
    expect(document.querySelectorAll('.lv-inv-t .good, .lv-inv-t .bad, .lv-inv-t .pos, .lv-inv-t .neg')).toHaveLength(0); // 재고 금액은 손익색 없음
    expect(screen.getByTestId('live-engine').textContent).toBe('엔진 정상 · 가동 시간 수집 전');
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
  it('미체결 칸: 필드 없으면 칸 숨김, 있으면 코인별 「n건」 또는 「매수 n · 매도 n」', () => {
    render(<SectionView s={hanSection(data({}), NOW)} name="QUANT" />);
    expect(document.querySelectorAll('.lv-inv-t .oo')).toHaveLength(0);
    expect(document.querySelector('.lv-inv-t')!.textContent).not.toContain('미체결');
    cleanup();
    render(<SectionView s={hanSection(data({ per_symbol: { BTC: { open_orders: 3, mid: 100, holding_qty: 12, base_qty: 10 }, ETH: { open_orders: [{ side: 'bid' }] } } }), NOW)} name="QUANT" />);
    expect([...document.querySelectorAll('.lv-inv-t tbody td.oo')].map((e) => e.textContent)).toEqual(['3건', '매수 1 · 매도 0']);
    expect([...document.querySelectorAll('.lv-inv-t tbody tr')][0]!.textContent).toBe('비트코인1,2001,000+2003건');
  });
  it('QUANT 맨 위 아래(lead): 결론·현재 전략은 페이지 첫 두 줄이 말하므로 카드에서 다시 보이지 않는다', () => {
    render(<SectionView s={hanSection(data({}), NOW)} name="QUANT" lead />);
    expect(document.querySelector('.lv-concl')).toBeNull();
    expect(screen.queryByTestId('live-strategy')).toBeNull();
    expect(document.querySelectorAll('.lv-num')).toHaveLength(5);
  });
});
