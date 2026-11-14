import { describe, expect, it } from 'vitest';
import { hanSection, isRealMode, openOrdersOf, HAN_DEADLINE_MS, HAN_STRATEGY_DEFAULT } from './quantHan';

const NOW = Date.parse('2026-11-14T17:50:00+09:00');
const han = (o: Record<string, unknown> = {}) => ({ han: { mode: '모의 실주문(전송 안 함)', dryrun: true, engine_mode: 'dryrun-live', status: '정상', status_reason: '', today_pnl_krw: -950, week_volume_krw: 11_819_131, inventory: [{ symbol: 'BTC', krw: 174_958 }, { symbol: 'XRP', krw: -394_150 }], inventory_krw_total: -219_192, health: { engine_up_minutes: 37.1 }, generated_at: '2026-11-14T17:48:17+09:00', baseline: { pnl_krw: -3206, complete: true }, ...o } });
const live = (d: unknown, now = NOW) => { const s = hanSection(d, now); if (s.kind !== 'live') throw new Error('kind'); return s; };

describe('isRealMode: 문자열 매칭 고정', () => {
  it.each([
    ['모의 실주문(전송 안 함)', false], ['페이퍼', false], ['실주문 테스트', false], ['dry-run 실주문', false], ['', false], [undefined, false], [null, false], ['알 수 없음', false],
    ['실주문', true], ['실거래', true], ['실계좌 실주문', true],
  ])('%s → %s', (mode, want) => { expect(isRealMode(mode)).toBe(want); });
  it('dryrun 표시·엔진 모드가 모의면 문구가 실주문이어도 모의', () => {
    expect(isRealMode('실주문', { dryrun: true })).toBe(false);
    expect(isRealMode('실주문', { dryrun: false, engine_mode: 'dryrun-live' })).toBe(false);
    expect(isRealMode('실주문', { dryrun: false, engine_mode: 'live' })).toBe(true);
  });
});

describe('hanSection', () => {
  it('모의 모드: 배지 「실거래 시작 전 · 모의」, 결론은 실계좌라고 말하지 않음', () => {
    const s = live(han());
    expect(s.real).toBe(false);
    expect(s.badge).toBe('실거래 시작 전 · 모의');
    expect(s.conclusion).toBe('실거래 시작 전(모의) Han 오늘 −950원 · 거래대금 수집 전 · 5억 하한 2.4% 채움');
  });
  it('실주문 모드: 배지 「실계좌 · 실돈」', () => {
    const s = live(han({ mode: '실주문', dryrun: false, engine_mode: 'live' }));
    expect(s.real).toBe(true);
    expect(s.badge).toBe('실계좌 · 실돈');
    expect(s.conclusion.startsWith('실계좌 Han 오늘 −950원 · ')).toBe(true);
  });
  it('오늘 손익은 today_pnl_krw, 누적(거래+재고 평가)은 「누적 손익」 칸에 따로, 없는 필드는 「수집 전」 (지어내지 않음)', () => {
    const s = live(han());
    const by = Object.fromEntries(s.nums.map((n) => [n.label, n]));
    expect(s.nums.map((n) => n.label)).toEqual(['오늘 실제 손익', '누적 손익', '오늘 거래대금', '이번 주 거래대금', '5억 하한 진행률', '실제 부과 수수료']);
    expect(by['오늘 실제 손익']).toMatchObject({ value: '−950원', sub: '' });
    expect(by['누적 손익']).toMatchObject({ value: '수집 전', sub: '', missing: true }); // 누적 자료(session_pnl_krw) 없음 → 오늘 값을 누적으로 대신 쓰지 않음
    expect(by['오늘 거래대금']).toMatchObject({ value: '수집 전', missing: true });
    expect(by['실제 부과 수수료']).toMatchObject({ value: '수집 전', missing: true });
    expect(by['이번 주 거래대금']!.value).toBe('11,819,131원');
    const withFields = live(han({ today_volume_krw: 5_000_000, fees_paid_krw: 1234 }));
    expect(withFields.nums.find((n) => n.label === '오늘 거래대금')!.value).toBe('5,000,000원');
    expect(withFields.nums.find((n) => n.label === '실제 부과 수수료')!.value).toBe('1,234원');
  });
  it('실주문 엔진이 쓰는 필드: 거래·재고 평가 분리, 오늘 거래대금, 실제 수수료', () => {
    const s = live(han({ mode: '실주문 LIVE (실계좌 · 실돈)', real_money: true, dryrun: false, engine_mode: undefined, session_pnl_krw: -217, inventory_mtm_krw: -486, today_real_pnl_krw: -703, today_pnl_krw: -703, baseline: undefined, today_volume_krw: 3_024_167, fees_paid_krw: 0 }));
    expect(s.real).toBe(true);
    const by = Object.fromEntries(s.nums.map((n) => [n.label, n]));
    expect(by['오늘 실제 손익']).toMatchObject({ value: '−703원', sub: '' });
    expect(by['누적 손익']).toMatchObject({ value: '−703원', sub: '거래 −217원 + 재고 평가 −486원', missing: false });
    expect(by['오늘 거래대금']!.value).toBe('3,024,167원');
    expect(by['실제 부과 수수료']).toMatchObject({ value: '0원', missing: false });
    expect(isRealMode('실주문 LIVE (실계좌 · 실돈)', { real_money: false })).toBe(false);
  });
  it('5억 진행률: 남은 시간과 필요 시간당 거래대금, 마감 지나면 표시', () => {
    const s = live(han());
    const n = s.nums.find((x) => x.label === '5억 하한 진행률')!;
    const hours = (HAN_DEADLINE_MS - NOW) / 3_600_000;
    expect(n.value).toBe('2.4%');
    expect(n.sub).toContain('남은 2일 6시간');
    expect(n.sub).toContain(`${Math.round((500_000_000 - 11_819_131) / hours).toLocaleString('en-US')}원 필요`);
    expect(live(han(), HAN_DEADLINE_MS + 1).nums.find((x) => x.label === '5억 하한 진행률')!.sub).toBe('마감이 지났습니다');
  });
  it('generated_at 5분 초과·없음 → 「데이터 멈춤」, 5분 이내는 없음', () => {
    expect(live(han()).warn).toBe('');
    expect(live(han(), Date.parse('2026-11-14T17:53:18+09:00')).warn).toContain('데이터 멈춤');
    expect(live(han({ generated_at: undefined })).warn).toContain('데이터 멈춤');
  });
  it('엔진 상태·가동 시간·정지 이유, 긴급 정지는 정지', () => {
    expect(live(han()).engine).toMatchObject({ state: '정상', tone: 'ok', uptime: '37분째' });
    const e = live(han({ status: '정지', status_reason: '손실 한도', health: { engine_up_minutes: 125 } })).engine;
    expect(e).toMatchObject({ state: '정지', tone: 'bad', reason: '손실 한도', uptime: '2시간 5분째' });
    expect(live(han({ kill_switch: true })).engine).toMatchObject({ state: '정지', tone: 'bad' });
  });
  it('헤드라인 숫자 = 아래 칸 숫자 (오늘 실제 손익 · 오늘 거래대금 · 5억 하한 진행률 같은 값에서)', () => {
    const s = live(han({ mode: '실주문', dryrun: false, engine_mode: 'live', session_pnl_krw: 1061, inventory_mtm_krw: -942, today_pnl_krw: 1866, today_volume_krw: 213_074_893, week_volume_krw: 213_074_893 }));
    const by = Object.fromEntries(s.nums.map((n) => [n.label, n.value]));
    expect(s.conclusion).toBe(`실계좌 Han 오늘 ${by['오늘 실제 손익']} · 거래대금 ${by['오늘 거래대금']} · 5억 하한 ${by['5억 하한 진행률']} 채움`);
    expect(s.conclusion).toBe('실계좌 Han 오늘 +1,866원 · 거래대금 213,074,893원 · 5억 하한 42.6% 채움');
  });
  it('재고 표: 코인별 보유액(보유 수량×중간가) · 기준액(기준 수량×중간가) · 차이, 합계는 행을 더한 값', () => {
    const inv = live(han({ inventory: undefined, per_symbol: {
      BTC: { mid: 90_646_000, holding_qty: 0.0005458, base_qty: 0.0005458, open_orders: 0 },
      XRP: { mid: 1349.5, holding_qty: 37.36690691, base_qty: 148.47809948, open_orders: 1 },
    } })).inventory!;
    expect(inv.rows).toEqual([
      { coin: '비트코인', hold: '49,475', base: '49,475', diff: '0', orders: '0건' },
      { coin: '리플', hold: '50,427', base: '200,371', diff: '−149,944', orders: '1건' },
    ]);
    expect(inv.total).toEqual({ hold: '99,902', base: '249,846', diff: '−149,944' });
    expect(inv.showOrders).toBe(true);
    expect(inv.tip).toContain('손익 아님');
  });
  it('재고 표: 수량이 없는 옛 자료는 보유액만 inventory[].krw, 기준액·차이·합계는 수집 전 (지어내지 않음)', () => {
    const inv = live(han()).inventory!;
    expect(inv.rows.map((r) => [r.coin, r.hold, r.base, r.diff])).toEqual([['비트코인', '174,958', '수집 전', '수집 전'], ['리플', '−394,150', '수집 전', '수집 전']]);
    expect(inv.total).toEqual({ hold: '−219,192', base: '수집 전', diff: '수집 전' });
    expect(inv.showOrders).toBe(false);
  });
  it('미체결: 방향 정보가 있으면 매수·매도로 나눠 세고, 없으면 총 건수', () => {
    expect(openOrdersOf({ open_orders: 3 })).toEqual({ total: 3 });
    expect(openOrdersOf({ open_orders: [{ side: 'bid' }, { side: 'ask' }, { side: 'bid' }] })).toEqual({ buy: 2, sell: 1 });
    expect(openOrdersOf({ open_orders: [{ side: 'bid' }, { px: 1 }] })).toEqual({ total: 2 });
    expect(openOrdersOf({ open_orders: { buy: 1, sell: 0 } })).toEqual({ buy: 1, sell: 0 });
    expect(openOrdersOf({ open_buy_orders: 2, open_sell_orders: 1 })).toEqual({ buy: 2, sell: 1 });
    expect(openOrdersOf({ fills: 3 })).toBeNull();
    const inv = live(han({ per_symbol: { BTC: { open_orders: [{ side: 'buy' }] }, XRP: { open_orders: 2 } } })).inventory!;
    expect(inv.rows.map((r) => r.orders)).toEqual(['매수 1 · 매도 0', '2건']);
  });
  it('현재 전략: 엔진 문구가 있으면 그것, 없으면 기본 문구 + 22:58 기준 라벨', () => {
    expect(live(han()).strategy).toEqual({ text: HAN_STRATEGY_DEFAULT, basis: '22:58 기준' });
    expect(live(han({ strategy_note: '노트' })).strategy).toEqual({ text: '노트', basis: null });
    expect(live(han({ strategy_note: '노트', strategy_summary: '요약' })).strategy).toEqual({ text: '요약', basis: null });
    expect(live(han({ strategy_summary: '  ' })).strategy.basis).toBe('22:58 기준');
    expect(live({}).strategy.basis).toBe('22:58 기준');
  });
  it('han 블록이 없으면 수집 전 카드', () => {
    const s = live({});
    expect(s.conclusion).toContain('수집 전');
    expect(s.real).toBe(false);
  });
});
