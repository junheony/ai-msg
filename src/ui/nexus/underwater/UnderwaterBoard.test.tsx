// @vitest-environment jsdom
/** 손실 큰손 입금 — 헤드라인 숫자 = 목록(같은 events 배열, 24시간), 정하실 일은 제목 바로 아래, 한 이벤트는 한 곳에만. */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { findDevText } from '../../../shared/devtext';
import { splitTiers, type UwCard, type UwEvent, type UwStatus, type UwView } from '../../../shared/underwater';
import { UnderwaterView, alertLines, fundingText, price, venueName, when } from './UnderwaterBoard';
import { matchRoute } from '../routes';
import { HUB_SUBS, locateWithHint } from '../NexusNav';

afterEach(cleanup);

const TS = 1_795_500_000;
const NOW = TS * 1000 + 60_000;
const ev = (id: string, tier: UwEvent['tier'], ago: number, o: Partial<UwEvent> = {}): UwEvent => ({
  id, chain: 'ethereum', sym: 'SYRUP', perp: 'SYRUPUSDT', sender: '0xaa3d56e9695f75eecd6e3e78546154b727147b8a', deposit_addr: '0x232875790beb48239c44320598e1d9e786b5e216',
  venue: 'coinbase', amount: 22_596_712, px: 0.104, usd: 2_350_058, supply_pct: 2.1, circ_pct: 2.4, vol_mult: 0.8, daily_vol_usd: 2.9e6,
  deposit_ts: TS - ago - 1092, detect_ts: TS - ago, delay_s: 1092, stage: 'sweep_confirmed', tier, score: 0.9,
  infra: tier === 'infra' ? 'Coinbase 핫월렛끼리 옮김' : null, avg_px: 0.2425, loss_pct: 57, hold_days: 200, basis_kind: null, remaining: 0, remaining_usd: 0,
  tx: '0x' + 'ab'.repeat(32), size_reasons: ['유통량 2.4%'], alert_text: 'SYRUP 2.35M 입금\n뜻: 물린 큰손이 팔 준비\n행동: 숏 검토', poison: [], ...o,
});
const CARD: UwCard = {
  verdict: '숏 가능', why: ['손실 57% 인 채 200일 보유', '하루 거래량의 80% 를 한 번에 입금', '펀딩이 숏 쪽에 유리'], hedge: [],
  levels: { entry: 0.09972, target: 0.09653, stop: 0.10261, target_pct: 0.032, stop_pct: 0.029, rr: 1.1 }, entry_zone: [0.0995, 0.1],
  best_venue: 'bitget', funding_8h: 0.0001, funding_raw: 0.00005, funding_interval_h: 4, slippage_pct: 0.003, size_usd: 20_000,
  venues: [{ venue: 'bitget', perp: 'SYRUPUSDT', funding_rate: 0.00005, funding_interval_h: 4, oi_usd: 4.1e6, oi_change_6h: 12, depth_bid_2pct_usd: 180_000 }],
  borrow: { bitget: false }, spot_depth_bid_2pct_usd: 101_000,
};

function status(): UwStatus {
  return {
    ts: TS, chains: { ethereum: { head: 1, cursor: 1, lag_s: 12 }, bsc: { head: 1, cursor: 1, lag_s: 3 } },
    counts_24h: { alarm: 9, watch: 9, infra: 9 }, // 일부러 틀림 — 화면은 목록에서 센다
    events: [
      ev('a1', 'alarm', 600, { card: CARD }),
      ev('a2', 'alarm', 3600, { sym: 'ELSA', venue: 'binance', card: { ...CARD, verdict: '보류(헤지 의심)', hedge: ['같은 지갑이 선물 숏 보유'] } }),
      ev('w1', 'watch', 1200, { sym: 'XAN', usd: 410_000 }),
      ev('w2', 'watch', 5000, { sym: 'YGG', usd: 280_000 }),
      ev('w3', 'watch', 20_000, { sym: 'SPACE', usd: 150_000 }),
      ev('i1', 'infra', 100, { sym: 'USDT' }), ev('i2', 'infra', 200), ev('i3', 'infra', 300),
      ev('b1', 'below', 400),
      ev('old-a', 'alarm', 90_000, { sym: 'OLD' }), ev('old-w', 'watch', 100_000),
    ],
    backtest: {
      days: 90, n_events: 412, alarms_per_day: 0.8, watch_per_day: 3.1, false_positive_rate_infra: 0.04,
      alarm: { n_taken: 61, win_rate: 0.62, avg_pnl_pct: 2.4, control_avg_pct: 0.3, edge_vs_control_pct: 2.1 },
      delay_s: { median_detect: 41 },
      top: [ev('a1', 'alarm', 600), ev('bt1', 'alarm', 2_000_000, { sym: 'MOVE', trade: { entry: 1, exit: 0.9, pnl_pct: 10, path: { '1h': -0.01, '4h': -0.04 }, vetoed: false } })],
      syrup: { caught: true, stage: 'sweep_confirmed', delay_s: 1092, detect_ts: TS - 600 },
    },
    thresholds: { usd_min: 250_000, circ_pct_min: 0.5, vol_mult_min: 0.25, loss_min: 30, hold_days_min: 60 },
    rule: null,
  };
}
const view = (s: UwStatus | null = status(), o: Partial<UwView> = {}): UwView => ({ ready: !!s, status: s, file_mtime: null, skipped: 0, error: null, ...o });
const n = (el: HTMLElement) => Number(el.textContent!.replace(/[^\d]/g, ''));
const openAll = () => document.querySelectorAll('details').forEach((d) => { d.open = true; });

describe('헤드라인 = 목록 (같은 events, 24시간)', () => {
  it('경보 수 = 경보 카드 수, 관찰 수 = 관찰 줄 수, 인프라 수 = 인프라 줄 수', () => {
    const s = status();
    render(<UnderwaterView v={view(s)} now={NOW} />);
    const t = splitTiers(s.events, s.ts);
    expect(n(screen.getByTestId('uw-headline'))).toBe(t.alarm.length);
    expect(screen.getAllByTestId('uw-alarm')).toHaveLength(t.alarm.length);
    expect(n(screen.getByTestId('uw-hl-watch'))).toBe(screen.getAllByTestId('uw-row-watch').filter((r) => !r.closest('[data-testid=uw-older]')).length);
    expect(n(screen.getByTestId('uw-watch-count'))).toBe(t.watch.length);
    openAll();
    expect(n(screen.getByTestId('uw-hl-infra'))).toBe(within(screen.getByTestId('uw-infra')).getAllByTestId('uw-row-infra').length);
    expect([t.alarm.length, t.watch.length, t.infra.length]).toEqual([2, 3, 3]);
  });

  it('counts_24h 가 달라도 목록에서 센다 — 다르면 바닥에 한 줄', () => {
    render(<UnderwaterView v={view()} now={NOW} />);
    expect(n(screen.getByTestId('uw-headline'))).toBe(2);
    expect(screen.getByTestId('uw-board').textContent).toContain('감지기 자체 집계(경보 9');
  });

  it('24시간 지난 경보는 헤드라인·카드에 없고 「24시간 이전」 접힘에만', () => {
    render(<UnderwaterView v={view()} now={NOW} />);
    const ids = screen.getAllByTestId('uw-alarm').map((c) => c.dataset.id);
    expect(ids).toEqual(['a1', 'a2']);
    const older = screen.getByTestId('uw-older');
    expect(older.querySelectorAll('[data-id]')).toHaveLength(2);
    expect(older.querySelector('[data-id=old-a]')).toBeTruthy();
  });
});

describe('배치 · 한 곳에만', () => {
  it('정하실 일은 머리 바로 다음', () => {
    render(<UnderwaterView v={view()} now={NOW} />);
    const head = screen.getByTestId('uw-board').querySelector('.uw-head')!;
    expect(head.nextElementSibling).toBe(screen.getByTestId('uw-decide'));
  });

  it('같은 이벤트가 두 번 안 나온다(백테스트 상위의 a1 도 빠짐), 아래 목록에 경보 없음', () => {
    render(<UnderwaterView v={view()} now={NOW} />);
    openAll();
    const ids = [...screen.getByTestId('uw-board').querySelectorAll<HTMLElement>('[data-id]')].map((e) => e.dataset.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(screen.getAllByTestId('uw-bt-row')).toHaveLength(1);
    expect(screen.queryAllByTestId('uw-row-alarm').filter((r) => !r.closest('[data-testid=uw-older]'))).toHaveLength(0);
    expect(screen.getByTestId('uw-board').textContent).not.toContain('b1');
  });

  it('카드: 금액이 먼저, 판정·진입·목표·손절·펀딩(8시간 + 원값)·슬리피지', () => {
    render(<UnderwaterView v={view()} now={NOW} />);
    const c = screen.getAllByTestId('uw-alarm')[0]!;
    expect(c.querySelector('.uw-amt')!.firstElementChild!.textContent).toBe('$2.35M');
    const txt = c.textContent!;
    for (const w of ['SYRUP', 'Coinbase', '숏 가능', '0.09972', '−3.2%', '+2.9%', 'Bitget', '+0.010% / 8시간', '원값 +0.005% / 4시간', '숏이 받음', '0.30%', '손실', '57%', '200일', '입금 확정']) expect(txt).toContain(w);
  });

  it('백테스트 줄: 승률 · 대조 대비 · 지연 · 오탐률 · SYRUP 잡음', () => {
    render(<UnderwaterView v={view()} now={NOW} />);
    const b = screen.getByTestId('uw-backtest').textContent!;
    for (const w of ['90일', '0.8', '62%', '+2.40%', '대조군 +0.30%', '+2.10%', '41초', '4%', '모의']) expect(b).toContain(w);
    expect(screen.getByTestId('uw-syrup').textContent).toContain('잡음');
    expect(screen.getByTestId('uw-syrup').textContent).toContain('18분 12초');
  });

  it('모의 거래만이라고 말한다', () => {
    render(<UnderwaterView v={view()} now={NOW} />);
    expect(screen.getByTestId('uw-board').textContent).toContain('모의 거래만');
  });
});

describe('빈 상태 · 멈춤', () => {
  it('파일 없음: 헤드라인 — , 지어낸 숫자 없음', () => {
    render(<UnderwaterView v={view(null)} now={NOW} />);
    expect(screen.getByTestId('uw-headline').textContent).toBe('—');
    expect(screen.getByTestId('uw-empty').textContent).toContain('감지기가 아직 상태를 쓰지 않음');
  });
  it('이벤트 없음: 경보 0 과 기준 설명', () => {
    render(<UnderwaterView v={view({ ...status(), events: [], backtest: null })} now={NOW} />);
    expect(screen.getByTestId('uw-headline').textContent).toBe('0');
    expect(screen.getByTestId('uw-no-alarm').textContent).toContain('$250K 이상');
  });
  it('감지기가 쓴 경보 규칙 줄이 있으면 바닥에 그대로', () => {
    const { container } = render(<UnderwaterView v={view({ ...status(), rule: '경보(v2): 손실 30% 이상 + 보유량의 50% 이상 입금' })} now={NOW} />);
    const foot = container.querySelector('.uw-foot')!.textContent!;
    expect(foot).toContain('경보(v2): 손실 30% 이상 + 보유량의 50% 이상 입금');
    expect(foot).not.toContain('경보 기준:');
  });
  it('15분 넘게 안 바뀌면 경고', () => {
    render(<UnderwaterView v={view()} now={TS * 1000 + 3600_000} />);
    expect(screen.getByTestId('uw-updated').textContent).toContain('1시간째 안 바뀜');
  });
});

describe('작은 셈', () => {
  it('가격 · 거래소 이름 · 시각 · 알림 줄 · 펀딩', () => {
    expect(price(0.09972)).toBe('0.09972');
    expect(price(0.104)).toBe('0.104');
    expect(price(64123.456)).toBe('64,123.46');
    expect(venueName('coinbase')).toBe('Coinbase');
    expect(venueName('gate_io_futures')).toBe('Gate Io Futures');
    expect(venueName('crypto_com_exchange')).toBe('Crypto.com Exchange');
    expect(when(TS, TS)).toMatch(/^\d\d:\d\d$/);
    expect(when(TS - 86_400 * 2, TS)).toMatch(/^\d\d-\d\d \d\d:\d\d$/);
    expect(alertLines('제목\n뜻: 의미\n행동: 할 일')).toEqual({ title: '제목', mean: '의미', act: '할 일' });
    expect(fundingText({ funding_8h: -0.0002, funding_raw: -0.0002, funding_interval_h: 8 })).toEqual({ main: '−0.020% / 8시간', raw: null, side: '숏이 냄' });
  });
});

describe('개발자 글자 · 주소·메뉴', () => {
  it('접힌 칸 밖에 개발자 글자가 없다', () => {
    render(<UnderwaterView v={view()} now={NOW} />);
    const hits: string[] = [];
    for (const el of screen.getByTestId('uw-board').querySelectorAll<HTMLElement>('*')) {
      const d = el.closest('details');
      if (d && !d.open && !el.closest('summary')) continue;
      const own = [...el.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent).join(' ');
      for (const h of findDevText(own)) hits.push(`${h.text} ← ${own.slice(0, 60)}`);
    }
    expect(hits).toEqual([]);
  });

  it('/underwater 는 허브 화면, 지갑·온체인 줄 알약', () => {
    expect(matchRoute('/underwater')!.route.file).toBe('hub:nexus/underwater/UnderwaterBoard.tsx');
    const at = locateWithHint('/underwater', null, undefined);
    expect(at.sec.key).toBe('coins');
    expect(at.sub!.label).toBe('손실 큰손 입금');
    expect(HUB_SUBS.coins!.map((s) => s.href)).toContain('/underwater');
  });
});
