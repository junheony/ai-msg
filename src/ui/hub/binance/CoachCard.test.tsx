// @vitest-environment jsdom
/** 포지션 코칭 in the positions table: one <details> row per card, FDV / 확인 불가 / stale / 예시 wording, no actions beyond the disclosure and the source link. */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { BinanceCoachView } from '../../../shared/binance-coach-types';
import { BN_NOW, bnStates } from '../../../test/binanceFixture';
import { coachView } from '../../../test/coachFixture';
import { BinancePanel } from './BinancePanel';
import { bigUsd } from './CoachCard';

let S: Awaited<ReturnType<typeof bnStates>>;
let V: BinanceCoachView;
beforeAll(async () => { S = await bnStates(); V = (await coachView()).view; });
afterEach(cleanup);
const panel = (coach?: { view: BinanceCoachView | null; error: string | null; loading: boolean }) => render(<BinancePanel feed={{ view: S.ok, error: null }} now={BN_NOW} coach={coach} />);
const ACTIONS = 'button, input, select, textarea, form, [role="button"], [onclick]';

describe('코칭 cards in BinancePanel', () => {
  it('without a coach feed the table is unchanged (no coach rows)', () => {
    panel();
    expect(screen.queryAllByTestId(/^bn-coach-row-/)).toHaveLength(0);
    expect(screen.getByTestId('bn-positions').querySelectorAll('tbody tr')).toHaveLength(3);
  });
  it('one coach row under each position; the section header and the USDT columns stay as they were', () => {
    const { container } = panel({ view: V, error: null, loading: false });
    const rows = screen.getAllByTestId(/^bn-coach-row-/);
    expect(rows).toHaveLength(3);
    expect(screen.getByTestId('bn-gross-line').textContent).toBe('19,137.22');
    // each coach row immediately follows its position row and spans the table
    const btcRow = screen.getByTestId('bn-pos-BTCUSDT');
    expect(btcRow.nextElementSibling).toBe(screen.getByTestId('bn-coach-row-BTCUSDT'));
    expect(screen.getByTestId('bn-coach-row-BTCUSDT').querySelector('td')!.getAttribute('colspan')).toBe('8');
    // still nothing that acts: only <details>/<summary> and the public source links
    expect(container.querySelectorAll(ACTIONS)).toHaveLength(0);
    for (const a of container.querySelectorAll('a[href]')) {
      expect(a.getAttribute('href')).toMatch(/^https:\/\/www\.coingecko\.com\/en\/coins\//);
      expect(a.getAttribute('rel')).toContain('noopener');
      expect(a.getAttribute('target')).toBe('_blank');
    }
    expect(screen.getByTestId('bn-positions').textContent).toContain('코칭 · 예시 데이터');
  });
  it('BTC long card: FDV + mcap + ratio with source and KST time, size share, 4h 미검증 levels, conditional response', () => {
    panel({ view: V, error: null, loading: false });
    const card = screen.getByTestId('bn-coach-BTCUSDT');
    const fdv = within(card).getByTestId('cc-fdv').textContent!;
    expect(fdv).toContain('FDV (완전 희석 가치)$1.62조 · 출처 FDV 값 그대로');
    expect(fdv).toContain('유통 시총$1.53조');
    expect(fdv).toContain('FDV ÷ 시총1.06배');
    expect(fdv).toContain('CoinGecko ↗ · 2026-11-08 12:00 KST 읽음');
    expect(fdv).toContain('예시');
    expect(within(card).queryByTestId('cc-fdv-stale')).toBeNull();
    const size = within(card).getByTestId('cc-size').textContent!;
    expect(size).toContain('포지션 금액 (USDT)9,270.91 · 전체 포지션의 48.4%');
    expect(size).toContain('레버리지10x');
    expect(size).toContain('청산가 41,820.3 (아래쪽)');
    const lv = within(card).getByTestId('cc-levels').textContent!;
    expect(lv).toContain('4h 완성봉 219개 · binance');
    expect(lv).toContain('미검증');
    expect(lv).toContain('진행 중인 봉은 쓰지 않음');
    expect(lv).toContain('트레이딩룸 SR 스냅샷 2026-10-31');
    const r = within(card).getByTestId('cc-response').textContent!;
    expect(r).toContain('롱 기준 · 조건문 · 확률 아님');
    expect(r).toContain('가설이 틀리는 선');
    expect(r).toContain('계좌 1% 리스크 가정');
    expect(r).toContain('가정일 뿐 권고 아님');
    expect(r).toContain('이익 실현 구간');
    expect(r).toContain('틀렸을 때 대안');
    expect(r).not.toContain('청산가가 이 선보다 먼저 옴');
    expect(card.textContent).toContain('투자 조언 아님');
    expect(card.textContent).toContain('예시 데이터');
  });
  it('SOL short card mirrors direction wording; XRP without a liquidation says so', () => {
    panel({ view: V, error: null, loading: false });
    const sol = screen.getByTestId('bn-coach-SOLUSDT').textContent!;
    expect(sol).toContain('숏 기준');
    expect(sol).toContain('마크에서 위로');
    expect(sol).toContain('가격 × 총 공급량(total supply) 계산');
    expect(sol).toContain('— (두 값이 같은 출처·같은 시각일 때만 계산)');
    const xrp = screen.getByTestId('bn-coach-XRPUSDT').textContent!;
    expect(xrp).toContain('청산가 없음');
  });
  it('확인 불가 FDV, stale marker, 청산가 먼저 flag in the summary, and a feed error leave the table intact', () => {
    const v: BinanceCoachView = {
      ...V,
      positions: V.positions.map((p) => p.symbol === 'BTCUSDT'
        ? { ...p, fdv: { ...p.fdv, status: 'unavailable', reason: '같은 티커를 쓰는 코인이 둘 이상이라 특정 불가', fdvUsd: null, mcapUsd: null, ratio: null }, response: { ...p.response, liqBeforeInvalidation: true, warnings: ['청산가 X 가 무효화 지점 Y 보다 가깝다'] } }
        : p.symbol === 'SOLUSDT' ? { ...p, fdv: { ...p.fdv, stale: true } } : p),
    };
    panel({ view: v, error: null, loading: false });
    const btc = screen.getByTestId('bn-coach-row-BTCUSDT');
    expect(within(btc).getByTestId('cc-fdv').textContent).toContain('확인 불가 · 같은 티커를 쓰는 코인이 둘 이상');
    expect(btc.querySelector('summary')!.textContent).toContain('청산가가 먼저');
    expect(btc.querySelector('summary')!.textContent).toContain('FDV 확인 불가');
    expect(within(btc).getByTestId('cc-response').textContent).toContain('청산가가 이 선보다 먼저 옴');
    expect(within(screen.getByTestId('bn-coach-row-SOLUSDT')).getByTestId('cc-fdv-stale').textContent).toBe('오래된 값');
    cleanup();
    panel({ view: null, error: '요청 실패 (503)', loading: false });
    expect(screen.getByTestId('bn-coach-error').textContent).toContain('요청 실패 (503) · 표는 그대로');
    expect(screen.queryAllByTestId(/^bn-coach-row-/)).toHaveLength(0);
    expect(screen.getByTestId('bn-gross-line').textContent).toBe('19,137.22');
  });
  it('big USD units', () => {
    expect(bigUsd(1_617_000_000_000)).toBe('$1.62조');
    expect(bigUsd(3_830_000_000)).toBe('$38.3억');
    expect(bigUsd(123_456)).toBe('$12.3만');
    expect(bigUsd(999)).toBe('$999');
    expect(bigUsd(null)).toBe('—');
  });
});
