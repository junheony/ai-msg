// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { hanSection } from '../../server/hub/quantHan';
import { SectionView } from './HubPage';

afterEach(cleanup);
const NOW = Date.parse('2026-11-14T17:50:00+09:00');
const data = (o: Record<string, unknown>) => ({ han: { mode: '모의 실주문(전송 안 함)', dryrun: true, status: '정상', today_pnl_krw: -950, week_volume_krw: 11_819_131, inventory: [{ symbol: 'BTC', krw: 1000 }], inventory_krw_total: 1000, generated_at: '2026-11-14T17:48:17+09:00', ...o } });

describe('LiveCard', () => {
  it('모의: 배지·구분 속성·결론, 6개 숫자, 합계 줄이 한 화면에서 같은 값', () => {
    render(<SectionView s={hanSection(data({}), NOW)} name="QUANT" />);
    expect(screen.getByTestId('live-badge').textContent).toBe('실거래 시작 전 · 모의');
    expect(screen.getByTestId('live-card').getAttribute('data-real')).toBe('false');
    expect(document.querySelectorAll('.lv-num')).toHaveLength(6);
    expect(document.querySelectorAll('.lv-num.missing')).toHaveLength(3); // 누적 · 오늘 거래대금 · 수수료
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
    expect(document.querySelectorAll('.lv-num')).toHaveLength(6);
  });
  it('오늘 손익은 today_pnl_krw, 누적은 따로: 헤드라인과 칸이 같은 값', () => {
    const s = hanSection(data({ session_pnl_krw: 5244, inventory_mtm_krw: -3177, today_pnl_krw: 1866 }), NOW);
    expect(s.kind === 'live' && s.conclusion).toContain('오늘 +1,866원');
    render(<SectionView s={s} name="QUANT" />);
    const [first, cum] = [...document.querySelectorAll('.lv-num')];
    expect(first!.querySelector('.lv-v')!.textContent).toBe('+1,866원');
    expect(cum!.querySelector('.lv-l')!.textContent).toBe('누적 손익');
    expect(cum!.querySelector('.lv-v')!.textContent).toBe('+2,067원');
    expect(cum!.querySelector('.lv-s')!.textContent).toBe('거래 +5,244원 + 재고 평가 −3,177원');
  });
  it('today_pnl_krw 없으면 오늘 칸은 집계 중, 누적값을 오늘로 쓰지 않는다', () => {
    const s = hanSection(data({ today_pnl_krw: undefined, session_pnl_krw: 5244, inventory_mtm_krw: -3177 }), NOW);
    expect(s.kind === 'live' && s.conclusion).toContain('오늘 집계 중');
    render(<SectionView s={s} name="QUANT" />);
    const first = document.querySelector('.lv-num')!;
    expect(first.querySelector('.lv-v')!.textContent).toBe('집계 중');
    expect(first.classList.contains('missing')).toBe(true);
    expect(document.querySelectorAll('.lv-num')[1]!.querySelector('.lv-v')!.textContent).toBe('+2,067원');
  });
  it('손익 맞춤 차이: 0·없음은 숨김, 작으면 회색, 1,000원 이상이면 주의색', () => {
    for (const r of [undefined, 0]) { render(<SectionView s={hanSection(data({ pnl_residual_krw: r }), NOW)} name="QUANT" />); expect(screen.queryByTestId('live-residual')).toBeNull(); cleanup(); }
    render(<SectionView s={hanSection(data({ pnl_residual_krw: -40 }), NOW)} name="QUANT" />);
    expect(screen.getByTestId('live-residual').textContent).toBe('손익 맞춤 차이 −40원');
    expect(screen.getByTestId('live-residual').className).toContain('quiet');
    cleanup();
    render(<SectionView s={hanSection(data({ pnl_residual_krw: 1200 }), NOW)} name="QUANT" />);
    expect(screen.getByTestId('live-residual').className).toContain('warn');
  });
  it('기준 재고 변경: 필드 없으면 접힘 없음, 있으면 건수·최근순·전/후', () => {
    render(<SectionView s={hanSection(data({}), NOW)} name="QUANT" />);
    expect(screen.queryByTestId('live-base-changes')).toBeNull();
    cleanup();
    const bc = [
      { at: '2026-11-14T20:00:00+09:00', base: { BTC: 0.0005, XRP: 100 } },
      { at: '2026-11-14T23:32:53+09:00', base: { BTC: 0.0005458, XRP: 100 } },
    ];
    render(<SectionView s={hanSection(data({ base_changes: bc }), NOW)} name="QUANT" />);
    expect(screen.getByTestId('live-base-changes').querySelector('summary')!.textContent).toBe('기준 재고 변경 2건');
    const rows = [...document.querySelectorAll('.lv-bc-t tbody tr')].map((e) => e.textContent);
    expect(rows).toEqual(['23:32비트코인0.00050.0005458', '20:00비트코인—0.0005', '20:00리플—100']);
  });
  it('자동 조정 줄: loop 없으면 줄 없음, 있으면 변경·유지/되돌림·다음 점검', () => {
    render(<SectionView s={hanSection(data({}), NOW)} name="QUANT" />);
    expect(screen.queryByTestId('live-loop')).toBeNull();
    cleanup();
    render(<SectionView s={hanSection(data({ loop: { last_change: 'XRP 가드 0.5bp → 0.8bp', verdict: 'revert', next_check_at: '2026-11-14T18:30:00+09:00' } }), NOW)} name="QUANT" />);
    expect(screen.getByTestId('live-loop').textContent).toBe('자동 조정 XRP 가드 0.5bp → 0.8bp되돌림다음 점검 18:30');
  });
});
