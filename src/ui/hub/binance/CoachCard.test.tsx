// @vitest-environment jsdom
/** 포지션 코칭 in the positions table: one <details> row per card, FDV / 확인 불가 / stale / 예시 wording, no actions beyond the disclosure and the source link. */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { BinanceCoachView } from '../../../shared/binance-coach-types';
import { BN_NOW, bnStates } from '../../../test/binanceFixture';
import { coachView } from '../../../test/coachFixture';
import { BinancePanel } from './BinancePanel';
import { bigUsd, coachBrief } from './CoachCard';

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
    // the fixture SR snapshot (2026-10-31) is older than 24 h → reference only, labelled with its date
    expect(lv).toContain('오래된 과거 레벨 (참고만, 계산 제외) · 2026-10-31 스냅샷 · 24시간 넘음');
    expect(within(card).getByTestId('cc-sr-old').textContent).toContain('트레이딩룸 SR 지지 tier 4');
    expect(lv).not.toContain('계산 포함');
    const r = within(card).getByTestId('cc-response').textContent!;
    expect(r).toContain('롱 기준 · 조건문 · 확률 아님');
    expect(r).toContain('가설이 틀리는 선');
    expect(r).toContain('계좌 1% 리스크 가정');
    expect(r).toContain('선물 증거금 잔고 (지갑 + 미실현, USDT) 12,656.28 의 1% = 126.56');
    expect(r).toContain('마크에서 이 선까지 더 잃는 금액');
    expect(r).toContain('가정일 뿐 권고 아님');
    expect(r).not.toContain('이미 무효화 선을 넘음');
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
  it('crossed invalidation reads as a present state (no targets, no sizing); a missing sizing says why; stale candles stop the block', () => {
    const btc = V.positions.find((p) => p.symbol === 'BTCUSDT')!;
    const v: BinanceCoachView = {
      ...V,
      positions: V.positions.map((p) => p.symbol === 'BTCUSDT'
        ? { ...p, mark: 73_000, response: { ...p.response, state: 'crossed', invalidation: 73_750, invalidationDistPct: null, invalidationDistAtr: null, lossAtInvalidationUsdt: null, sizing: null, sizingReason: '이미 무효화 선을 넘음 (지금 상태) · 가정 사이징은 선이 앞에 있을 때만 의미 있음', takeProfits: [], warnings: ['이미 무효화 선을 넘음 (지금 상태) · 무효화 선 73,750.0 아래에 마크 73,000.0'] } }
        : p.symbol === 'SOLUSDT' ? { ...p, response: { ...p.response, sizing: null, sizingReason: '계정 정보가 오래된 라운드 값 · 현재 자산을 모르므로 사이징 생략' } }
        : { ...p, levels: { ...p.levels, status: 'unavailable', candlesStale: true, reason: '마지막 완성봉이 13시간 전 (2봉 넘게 지남) · 오래된 캔들로는 무효화·목표·사이징을 계산하지 않음', atr: null, support: null, resistance: null, supports: [], resistances: [] }, response: { ...p.response, state: 'none', invalidation: null, takeProfits: [], sizing: null, sizingReason: '무효화 선이 없어 리스크 거리를 잴 수 없음' } }),
    };
    panel({ view: v, error: null, loading: false });
    const row = screen.getByTestId('bn-coach-row-BTCUSDT');
    expect(row.querySelector('summary')!.textContent).toContain('무효화 선 넘음');
    const r = within(row).getByTestId('cc-response').textContent!;
    expect(within(row).getByTestId('cc-crossed').textContent).toBe('이미 무효화 선을 넘음 (지금 상태)');
    expect(r).toContain('지금 상태');
    expect(r).toContain('선 73,750.0 · 마크 73,000.0 (선 아래)');
    expect(r).toContain('무효화 선을 이미 넘어 목표 구간을 두지 않음');
    expect(r).toContain('틀린 뒤의 선택지');
    expect(r).not.toContain('가설이 틀리는 선');
    expect(r).not.toContain('4h 완성봉 종가가 이 선을 넘으면');
    expect(within(row).getByTestId('cc-sizing-none').textContent).toContain('이미 무효화 선을 넘음');
    const sol = screen.getByTestId('bn-coach-row-SOLUSDT');
    expect(within(sol).getByTestId('cc-sizing-none').textContent).toBe('— · 계정 정보가 오래된 라운드 값 · 현재 자산을 모르므로 사이징 생략');
    expect(within(sol).getByTestId('cc-response').textContent).toContain('가설이 틀리는 선');
    const xrp = screen.getByTestId('bn-coach-row-XRPUSDT');
    expect(xrp.querySelector('summary')!.textContent).toContain('캔들 오래됨');
    expect(within(xrp).getByTestId('cc-levels').textContent).toContain('캔들 오래됨 · 계산 중단 · 마지막 완성봉이 13시간 전');
    expect(within(xrp).getByTestId('cc-response').textContent).toContain('— (완성봉 기준 레벨 없음)');
    expect(btc.response.state).toBe('planned'); // the fixture itself is untouched
  });
  it('the row reads 내 포지션 코칭 (내 바이낸스 보유분) with a one-line brief — FDV · 비중 · 청산거리 · 무효화 선 — and the four blocks are nested disclosures', () => {
    panel({ view: V, error: null, loading: false });
    const note = screen.getByTestId('bn-coach-note').textContent!;
    expect(note).toContain('내 포지션 코칭 (내 바이낸스 보유분)');
    expect(note).toContain("연구소 탭 '포지션 코치 (연구소)' 와는 별개");
    expect(screen.getByTestId('bn-positions').textContent).toContain('내 포지션 코칭 · 예시 데이터');
    const btc = screen.getByTestId('bn-coach-row-BTCUSDT');
    const sum = btc.querySelector('details.bn-coach > summary')!;
    expect(sum.querySelector('.bn-coach-label')!.textContent).toBe('내 포지션 코칭');
    expect(sum.textContent).toContain('BTCUSDT 롱 · 내 바이낸스 보유분');
    const brief = within(btc).getAllByTestId('cc-brief')[0]!;
    expect([...brief.querySelectorAll('.bn-cc-bi')].map((b) => b.textContent)).toEqual(['FDV $1.62조', '비중 48.4%', '청산까지 45.9%', '무효화 선까지 0.7% (아래)']);
    expect(sum.contains(brief)).toBe(true); // the brief is in the collapsed row, not only inside the card
    // once open: the same four as tiles first, then four nested <details>, each with its own one-line gist
    const card = within(btc).getByTestId('bn-coach-BTCUSDT');
    expect(within(card).getByTestId('cc-strip').textContent).toBe('FDV$1.62조비중48.4%청산까지45.9%무효화 선까지0.7% (아래)');
    const secs = [...card.querySelectorAll('details.bn-cc-blk')];
    expect(secs.map((d) => d.getAttribute('data-testid'))).toEqual(['cc-fdv', 'cc-size', 'cc-levels', 'cc-response']);
    for (const d of secs) expect(d.hasAttribute('open')).toBe(false);
    expect(secs.map((d) => d.querySelector(':scope > summary .bn-cc-gist')!.textContent)).toEqual([
      'FDV $1.62조 · 시총 $1.53조 · 1.06배',
      '9,270.91 USDT · 전체의 48.4% · 10x · 청산까지 45.9%',
      '추세 상승 쪽 · 지지 76,964.0 · 저항 77,707.2 · ATR 1.27%',
      '무효화 선 76,719.2 (마크에서 아래로 0.7%) · 목표 2곳 · 1% 사이징 계산함',
    ]);
    // the short side mirrors the direction word; no liquidation reads 청산가 없음
    const sol = within(screen.getByTestId('bn-coach-row-SOLUSDT')).getAllByTestId('cc-brief')[0]!.textContent;
    expect(sol).toContain('무효화 선까지 0.9% (위)');
    expect(within(screen.getByTestId('bn-coach-row-XRPUSDT')).getAllByTestId('cc-brief')[0]!.textContent).toContain('청산가 없음');
  });
  it('coachBrief: 확인 불가 FDV, crossed invalidation, stale candles and a near liquidation are named in the brief', () => {
    const btc = V.positions.find((p) => p.symbol === 'BTCUSDT')!;
    const plain = coachBrief(btc);
    expect(plain.map((b) => `${b.k} ${b.v}`)).toEqual(['FDV $1.62조', '비중 48.4%', '청산까지 45.9%', '무효화 선까지 0.7% (아래)']);
    expect(plain.map((b) => b.tone)).toEqual(['', '', '', '']);
    const crossed = coachBrief({ ...btc, fdv: { ...btc.fdv, status: 'unavailable', fdvUsd: null }, size: { ...btc.size, liqDistPct: 3.2 }, response: { ...btc.response, state: 'crossed' } });
    expect(crossed.map((b) => `${b.k} ${b.v}|${b.tone}`)).toEqual(['FDV 확인 불가|warn', '비중 48.4%|', '청산까지 3.2%|bad', '무효화 선 이미 넘음|bad']);
    const stale = coachBrief({ ...btc, fdv: { ...btc.fdv, stale: true }, levels: { ...btc.levels, candlesStale: true }, response: { ...btc.response, state: 'none', invalidation: null, invalidationDistPct: null } });
    expect(stale[0]).toEqual({ k: 'FDV', v: '$1.62조', tone: 'warn' });
    expect(stale[3]).toEqual({ k: '무효화 선', v: '없음 · 캔들 오래됨', tone: 'warn' });
    const liqFirst = coachBrief({ ...btc, response: { ...btc.response, liqBeforeInvalidation: true } });
    expect(liqFirst[3]!.tone).toBe('bad');
  });
  it('big USD units', () => {
    expect(bigUsd(1_617_000_000_000)).toBe('$1.62조');
    expect(bigUsd(3_830_000_000)).toBe('$38.3억');
    expect(bigUsd(123_456)).toBe('$12.3만');
    expect(bigUsd(999)).toBe('$999');
    expect(bigUsd(null)).toBe('—');
  });
});
