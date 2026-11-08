// @vitest-environment jsdom
/**
 * 내 포지션 코칭 in the positions table: one row per card that ONE click opens (the position row or the coach row's
 * single toggle button), the collapsed line (판단 · FDV · 무효화), the compact opened block, FDV state badges, $-compact
 * money, and no action beyond that toggle, the 근거 보기 disclosure and the source link.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { BinanceCoachView, CoachPosition } from '../../../shared/binance-coach-types';
import { BN_NOW, bnStates } from '../../../test/binanceFixture';
import { coachView } from '../../../test/coachFixture';
import { BinancePanel } from './BinancePanel';
import { coachBrief, coachVerdict } from './CoachCard';

let S: Awaited<ReturnType<typeof bnStates>>;
let V: BinanceCoachView;
beforeAll(async () => { S = await bnStates(); V = (await coachView()).view; });
afterEach(cleanup);
const panel = (coach?: { view: BinanceCoachView | null; error: string | null; loading: boolean }) => render(<BinancePanel feed={{ view: S.ok, error: null }} now={BN_NOW} coach={coach} />);
/** Anything that acts on the account — the coach's own show / hide toggle is the one button allowed. */
const ACTIONS = 'button:not(.bn-coach-toggle), input, select, textarea, form, [role="button"]';
const openCard = (sym: string) => { fireEvent.click(screen.getByTestId(`bn-coach-toggle-${sym}`)); return screen.getByTestId(`bn-coach-${sym}`); };

describe('코칭 cards in BinancePanel', () => {
  it('without a coach feed the table is unchanged (no coach rows, no toggles)', () => {
    const { container } = panel();
    expect(screen.queryAllByTestId(/^bn-coach-row-/)).toHaveLength(0);
    expect(container.querySelectorAll('button')).toHaveLength(0);
    expect(screen.getByTestId('bn-positions').querySelectorAll('tbody tr')).toHaveLength(3);
  });
  it('one coach row under each position, collapsed by default; only the toggle buttons and public source links act', () => {
    const { container } = panel({ view: V, error: null, loading: false });
    const rows = screen.getAllByTestId(/^bn-coach-row-/);
    expect(rows).toHaveLength(3);
    expect(screen.getByTestId('bn-gross-line').textContent).toBe('19,137.22');
    const btcRow = screen.getByTestId('bn-pos-BTCUSDT');
    expect(btcRow.nextElementSibling).toBe(screen.getByTestId('bn-coach-row-BTCUSDT'));
    expect(screen.getByTestId('bn-coach-row-BTCUSDT').querySelector('td')!.getAttribute('colspan')).toBe('8');
    expect(container.querySelectorAll(ACTIONS)).toHaveLength(0);
    expect(container.querySelectorAll('button.bn-coach-toggle')).toHaveLength(3);
    for (const b of container.querySelectorAll('button')) { expect(b.getAttribute('type')).toBe('button'); expect(b.getAttribute('aria-expanded')).toBe('false'); }
    expect(screen.queryAllByTestId(/^bn-coach-[A-Z]+USDT$/)).toHaveLength(0); // nothing open yet
    expect(screen.getByTestId('bn-positions').querySelectorAll('details')).toHaveLength(0); // no disclosure on the way to the card
    for (const a of container.querySelectorAll('a[href]')) {
      expect(a.getAttribute('href')).toMatch(/^https:\/\/www\.coingecko\.com\/en\/coins\//);
      expect(a.getAttribute('rel')).toContain('noopener');
      expect(a.getAttribute('target')).toBe('_blank');
    }
    expect(screen.getByTestId('bn-positions').textContent).toContain('내 포지션 코칭 · 예시 데이터');
  });
  it('ONE click opens the card: on the position row or on the toggle; a second click closes it; others stay closed', () => {
    panel({ view: V, error: null, loading: false });
    const pos = screen.getByTestId('bn-pos-BTCUSDT');
    expect(pos.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(pos);
    expect(screen.getByTestId('bn-coach-BTCUSDT')).toBeTruthy();
    expect(pos.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('bn-coach-toggle-BTCUSDT').getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByTestId('bn-coach-SOLUSDT')).toBeNull();
    fireEvent.click(screen.getByTestId('bn-coach-toggle-BTCUSDT'));
    expect(screen.queryByTestId('bn-coach-BTCUSDT')).toBeNull();
    fireEvent.click(screen.getByTestId('bn-coach-toggle-SOLUSDT'));
    expect(screen.getByTestId('bn-coach-SOLUSDT')).toBeTruthy();
    // inside the card the only disclosure is 근거 보기, closed
    const more = within(screen.getByTestId('bn-coach-SOLUSDT')).getByTestId('cc-more');
    expect(more.tagName).toBe('DETAILS');
    expect(more.hasAttribute('open')).toBe(false);
    expect(more.querySelector('summary')!.textContent).toBe('근거 보기');
    expect(screen.getByTestId('bn-coach-SOLUSDT').querySelectorAll('details')).toHaveLength(1);
  });
  it('collapsed line: judgement word · FDV ($-compact) · 관점 무효화 level — the same for the short side mirrored', () => {
    panel({ view: V, error: null, loading: false });
    const btc = screen.getByTestId('bn-coach-toggle-BTCUSDT');
    expect(btc.querySelector('.bn-coach-label')!.textContent).toBe('내 포지션 코칭');
    expect(btc.textContent).toContain('BTCUSDT 롱');
    expect(within(btc).getByTestId('cc-verdict').textContent).toBe('추세');
    expect([...btc.querySelectorAll('.bn-cc-bi')].map((b) => b.textContent)).toEqual(['FDV $1.6T', '무효화 76,719.2 (−0.7%)']);
    expect(btc.textContent).toContain('예시');
    expect(btc.textContent).not.toMatch(/조|억|만/);
    const sol = screen.getByTestId('bn-coach-toggle-SOLUSDT');
    expect([...sol.querySelectorAll('.bn-cc-bi')].map((b) => b.textContent)[1]).toMatch(/^무효화 [\d,.]+ \(\+0\.9%\)$/);
    const xrp = screen.getByTestId('bn-coach-toggle-XRPUSDT');
    expect(xrp.textContent).not.toContain('청산');
  });
  it('BTC long card opened: one judgement line, 관점 무효화 with distance, 목표1/2, 핵심 리스크, FDV / 시총 / 비율, source line; the long bases only under 근거 보기', () => {
    panel({ view: V, error: null, loading: false });
    const card = openCard('BTCUSDT');
    const judge = within(card).getByTestId('cc-judgement').textContent!;
    expect(judge).toMatch(/^모델 판단: 추세 /);
    expect(within(card).getByTestId('cc-model-word').textContent).toBe('추세');
    expect(judge).toContain('4h 상승 추세 속 롱');
    expect(judge).toContain('무효화 선까지 0.7%');
    expect(judge).toContain('청산가는 45.9% 뒤');
    expect(judge).not.toMatch(/확률|%\s*확률|보장/);
    const inv = within(card).getByTestId('cc-inval').textContent!;
    expect(inv).toContain('관점 무효화대응 기준 · 자동 손절 아님');
    expect(inv).toContain('76,719.2 · 마크 아래 · 4h 완성봉 종가 기준');
    expect(inv).not.toContain('0.7%'); // the distance is in the judgement line only
    expect(inv).toContain('더 잃음');
    const tp = within(card).getByTestId('cc-targets').textContent!;
    expect(tp).toMatch(/목표1 [\d,.]+ \(\+[\d.]+%\)목표2 [\d,.]+ \(\+[\d.]+%\)/);
    const risks = within(card).getByTestId('cc-risks').textContent!;
    expect(risks).toContain('청산가 41,820.3 · 10x');
    expect(risks).not.toContain('45.9%'); // the distance is in the judgement line only
    expect(risks).not.toContain('24시간 넘게'); // the stale-SR sentence is a badge with a tooltip, not a bullet of text
    const riskBadge = within(card).getByTestId('cc-risk-sr-old');
    expect(riskBadge.textContent).toBe('SR 오래됨 (제외)');
    expect(riskBadge.title).toContain('24시간 넘게');
    const fdv = within(card).getByTestId('cc-fdv').textContent!;
    expect(fdv).toBe('FDV / 시총 / 비율Bitcoin$1.6T / $1.5T / 1.06배 · 대부분 이미 유통 중');
    const src = within(card).getByTestId('cc-source').textContent!;
    expect(src).toContain('CoinGecko ↗ 12:00 KST 읽음');
    expect(src).toContain('4h 완성봉 219개 (binance)');
    expect(src).toContain('미검증');
    expect(src).toContain('예시 데이터');
    // values appear once in the main block (FDV in the row only, not again in the judgement or the source line)
    const main = card.textContent!.split('근거 보기')[0]!;
    expect(main.match(/\$1\.6T/g)).toHaveLength(1);
    expect(main.match(/76,719\.2/g)).toHaveLength(1);
    expect(main.match(/0\.7%/g)).toHaveLength(1);
    expect(main.match(/45\.9%/g)).toHaveLength(1);
    expect(main).not.toMatch(/확률|가능성|%\s*chance/i);
    expect(main).not.toContain('계좌 1%');
    expect(main).not.toContain('coach_v1');
    // the 근거 보기 secondary holds the sizing arithmetic, trend / levels, the SR reference, FDV basis and the disclaimer
    const more = within(card).getByTestId('cc-more').textContent!;
    expect(more).toContain('계좌 1% 리스크 가정');
    expect(more).toContain('선물 증거금 잔고 (지갑 + 미실현, USDT) 12,656.28 의 1% = 126.56');
    expect(more).toContain('가정일 뿐 권고 아님');
    expect(more).toContain('추세 · 레벨4h 완성봉 · 미검증');
    expect(more).toContain('상승');
    expect(more).toContain('지지 76,964.0');
    expect(more).toContain('진행 중인 봉은 쓰지 않음');
    // the stale-SR note is one badge; the long text is its tooltip
    const srOld = within(card).getByTestId('cc-sr-old');
    expect(srOld.textContent).toBe('SR 오래됨 (제외) · 1개');
    expect(srOld.getAttribute('title')).toContain('트레이딩룸 SR 2026-10-31 스냅샷 · 24시간 넘음 · 참고만, 계산 제외: ');
    expect(within(screen.getByTestId('bn-coach-toggle-BTCUSDT')).getByTestId('cc-badge-sr-stale').getAttribute('title')).toContain('24시간 넘음');
    expect(more).toContain('FDV 기준출처 FDV 값 그대로');
    expect(more).toContain('코인 식별: 수동 매핑');
    expect(more).toContain('투자 조언 아님');
    expect(more).toContain('틀렸을 때 대안');
  });
  it('SOL short card mirrors direction wording; XRP without a liquidation says so', () => {
    panel({ view: V, error: null, loading: false });
    const sol = openCard('SOLUSDT').textContent!;
    expect(sol).toContain('숏');
    expect(sol).toContain('마크 위 · 4h 완성봉 종가 기준');
    expect(sol).toContain('가격 × 총 공급량(total supply) 계산');
    expect(sol).toContain('비율은 두 값이 같은 출처·같은 시각일 때만');
    expect(sol).toMatch(/FDV \/ 시총 \/ 비율Solana\$[\d.]+[KMBT] \/ \$[\d.]+[KMBT] \/ —/);
    const xrp = openCard('XRPUSDT');
    expect(within(xrp).getByTestId('cc-risks').textContent).toContain('청산가 없음');
    expect(within(xrp).getByTestId('cc-judgement').textContent).toContain('횡보 속 롱');
  });
  it('FDV states: 미지원 / 식별 모호 / 조회 제한 / 오래됨 badges on the collapsed line and in the card; 청산가가 먼저 flag; a feed error leaves the table intact', () => {
    const v: BinanceCoachView = {
      ...V,
      positions: V.positions.map((p) => p.symbol === 'BTCUSDT'
        ? { ...p, fdv: { ...p.fdv, status: 'unavailable', state: 'ambiguous', identity: null, reason: '티커 BTC 를 쓰는 코인이 2개 (a, b) · 컨트랙트 없이는 특정 불가', fdvUsd: null, mcapUsd: null, ratio: null }, response: { ...p.response, liqBeforeInvalidation: true, warnings: ['청산가 X 가 무효화 지점 Y 보다 가깝다'] } }
        : p.symbol === 'SOLUSDT' ? { ...p, fdv: { ...p.fdv, stale: true } }
        : { ...p, fdv: { ...p.fdv, status: 'unavailable', state: 'rate_limited', reason: '조회 제한 (429) · 잠시 뒤 다시', fdvUsd: null, mcapUsd: null, ratio: null } }),
    };
    panel({ view: v, error: null, loading: false });
    const btcT = screen.getByTestId('bn-coach-toggle-BTCUSDT');
    expect(within(btcT).getByTestId('cc-verdict').textContent).toBe('위험');
    expect(within(btcT).getByTestId('cc-badge-fdv-ambiguous').textContent).toBe('FDV 식별 모호');
    expect(within(btcT).getByTestId('cc-badge-liq-first').textContent).toBe('청산가가 먼저');
    expect(btcT.querySelector('.bn-cc-bi')!.textContent).toBe('FDV 식별 모호');
    const btc = openCard('BTCUSDT');
    expect(within(btc).getByTestId('cc-fdv').textContent).toBe('FDV / 시총Bitcoin확인 불가 식별 모호');
    expect(within(btc).getByTestId('cc-fdv-state').getAttribute('title')).toContain('티커 BTC 를 쓰는 코인이 2개');
    expect(within(btcT).getByTestId('cc-badge-fdv-ambiguous').getAttribute('title')).toContain('컨트랙트 없이는 특정 불가');
    expect(within(btc).getByTestId('cc-risks').textContent).toContain('청산가 X 가 무효화 지점 Y 보다 가깝다');
    expect(within(btc).getByTestId('cc-judgement').textContent).toContain('청산가가 그 선보다 먼저 옴');
    const solT = screen.getByTestId('bn-coach-toggle-SOLUSDT');
    expect(within(solT).getByTestId('cc-badge-fdv-stale').textContent).toBe('FDV 오래됨');
    expect(within(openCard('SOLUSDT')).getByTestId('cc-fdv-stale').textContent).toBe('오래됨');
    expect(within(screen.getByTestId('bn-coach-toggle-XRPUSDT')).getByTestId('cc-badge-fdv-rate_limited').textContent).toBe('FDV 조회 제한');
    expect(screen.getByTestId('bn-coach-toggle-XRPUSDT').querySelector('.bn-cc-bi')!.textContent).toBe('FDV 조회 제한');
    cleanup();
    const unsupported: BinanceCoachView = { ...V, positions: V.positions.map((p) => p.symbol === 'BTCUSDT' ? { ...p, fdv: { ...p.fdv, status: 'unavailable', state: 'unsupported', reason: '출처(CoinGecko)에 티커 BTC 인 코인이 없음', fdvUsd: null } } : p) };
    panel({ view: unsupported, error: null, loading: false });
    expect(within(screen.getByTestId('bn-coach-toggle-BTCUSDT')).getByTestId('cc-badge-fdv-unsupported').textContent).toBe('FDV 미지원');
    cleanup();
    panel({ view: null, error: '요청 실패 (503)', loading: false });
    expect(screen.getByTestId('bn-coach-error').textContent).toContain('요청 실패 (503) · 표는 그대로');
    expect(screen.queryAllByTestId(/^bn-coach-row-/)).toHaveLength(0);
    expect(screen.getByTestId('bn-gross-line').textContent).toBe('19,137.22');
  });
  it('식별 미확정 (ticker + price only): collapsed and opened show 「— · 식별 미확정」 with the candidate in the tooltip only — never the candidate\'s FDV', () => {
    const v: BinanceCoachView = {
      ...V,
      positions: V.positions.map((p) => p.symbol === 'XRPUSDT'
        ? { ...p, fdv: { ...p.fdv, status: 'unavailable', state: 'unverified', coinId: 'swarms', coinName: 'Swarms', identity: '티커+가격 일치 (미확정) · 티커 유일 일치 (solana 74SBV4…pump) · 마크 대비 가격 차 0.1%', reason: "후보 'Swarms' (swarms) 은 티커와 가격만 일치 (마크 대비 0.1%) · 컨트랙트 증거 없음 → FDV 표시 안 함", fdvUsd: null, mcapUsd: null, ratio: null, priceUsd: null, fdvBasis: null } }
        : p),
    };
    panel({ view: v, error: null, loading: false });
    const t = screen.getByTestId('bn-coach-toggle-XRPUSDT');
    const badge = within(t).getByTestId('cc-badge-fdv-unverified');
    expect(badge.textContent).toBe('식별 미확정 · 티커+가격 일치');
    expect(badge.getAttribute('title')).toContain('후보 Swarms (swarms)');
    expect(badge.getAttribute('title')).toContain('컨트랙트 증거 없음');
    const bi = t.querySelector('.bn-cc-bi')!;
    expect(bi.textContent).toBe('FDV — · 식별 미확정');
    expect(bi.getAttribute('title')).toContain('후보 Swarms');
    expect(t.textContent).not.toContain('Swarms'); // the candidate's name is tooltip-only
    expect(t.textContent).not.toMatch(/\$[\d.]+[KMBT]/);
    const card = openCard('XRPUSDT');
    const fdv = within(card).getByTestId('cc-fdv');
    expect(fdv.textContent).toBe('FDV / 시총XRP— · 식별 미확정 티커+가격 일치 · 컨트랙트 증거 없음');
    expect(within(card).getByTestId('cc-fdv-unverified').getAttribute('title')).toContain('후보 Swarms (swarms)');
    expect(card.textContent!.split('근거 보기')[0]).not.toMatch(/\$[\d.]+[KMBT]/);
    expect(within(card).getByTestId('cc-fdv-basis').textContent).toContain('코인 식별: 티커+가격 일치 (미확정)');
    expect(within(card).getByTestId('cc-source').textContent).toContain('CoinGecko ↗');
    expect(coachBrief(v.positions.find((p) => p.symbol === 'XRPUSDT')!)[1]).toMatchObject({ k: 'FDV', v: '— · 식별 미확정', tone: 'warn' });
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
    const t = screen.getByTestId('bn-coach-toggle-BTCUSDT');
    expect(within(t).getByTestId('cc-verdict').textContent).toBe('무효화');
    expect(within(t).getByTestId('cc-badge-crossed').textContent).toBe('무효화 선 넘음');
    expect([...t.querySelectorAll('.bn-cc-bi')].map((b) => b.textContent)[1]).toBe('무효화 73,750.0 이미 넘음');
    const card = openCard('BTCUSDT');
    expect(within(card).getByTestId('cc-judgement').textContent).toContain('이미 깨짐 · 마크가 무효화 선 아래에 있음');
    expect(within(card).getByTestId('cc-crossed').textContent).toBe('이미 넘음');
    expect(within(card).getByTestId('cc-inval').textContent).toContain('선 73,750.0 · 마크 73,000.0 (선 아래)');
    expect(within(card).getByTestId('cc-targets').textContent).toContain('무효화 선을 이미 넘어 두지 않음');
    expect(within(card).getByTestId('cc-risks').textContent).toContain('이미 무효화 선을 넘음 (지금 상태)');
    expect(within(card).getByTestId('cc-sizing-none').textContent).toContain('이미 무효화 선을 넘음');
    expect(card.textContent).toContain('틀린 뒤의 선택지');
    expect(card.textContent).not.toContain('4h 완성봉 종가가 이 선을 넘으면');
    const sol = openCard('SOLUSDT');
    expect(within(sol).getByTestId('cc-sizing-none').textContent).toBe('— · 계정 정보가 오래된 라운드 값 · 현재 자산을 모르므로 사이징 생략');
    const xt = screen.getByTestId('bn-coach-toggle-XRPUSDT');
    expect(within(xt).getByTestId('cc-verdict').textContent).toBe('보류');
    expect(within(xt).getByTestId('cc-badge-candles-stale').textContent).toBe('캔들 오래됨');
    expect([...xt.querySelectorAll('.bn-cc-bi')].map((b) => b.textContent)[1]).toBe('무효화 없음 · 캔들 오래됨');
    const xrp = openCard('XRPUSDT');
    expect(within(xrp).getByTestId('cc-inval').textContent).toContain('완성봉 기준 레벨 없음 (캔들 오래됨)');
    expect(within(xrp).getByTestId('cc-more').textContent).toContain('캔들 오래됨 · 계산 중단 · 마지막 완성봉이 13시간 전');
    expect(btc.response.state).toBe('planned'); // the fixture itself is untouched
  });
  it('coachBrief / coachVerdict: the words follow the numbers', () => {
    const btc = V.positions.find((p) => p.symbol === 'BTCUSDT')!;
    expect(coachBrief(btc).map((b) => `${b.k} ${b.v}|${b.tone}`.trim())).toEqual(['추세|pos', 'FDV $1.6T|', '무효화 76,719.2 (−0.7%)|']);
    const fdvNa: CoachPosition = { ...btc, fdv: { ...btc.fdv, status: 'unavailable', state: 'unsupported', fdvUsd: null } };
    expect(coachBrief(fdvNa)[1]).toMatchObject({ k: 'FDV', v: '미지원', tone: 'warn' });
    expect(coachBrief({ ...btc, fdv: { ...btc.fdv, stale: true } })[1]).toEqual({ k: 'FDV', v: '$1.6T', tone: 'warn' });
    expect(coachVerdict({ ...btc, response: { ...btc.response, state: 'crossed' } })).toEqual({ word: '무효화', tone: 'bad' });
    expect(coachVerdict({ ...btc, size: { ...btc.size, liqDistPct: 3.2 } })).toEqual({ word: '위험', tone: 'bad' });
    expect(coachVerdict({ ...btc, response: { ...btc.response, liqBeforeInvalidation: true } })).toEqual({ word: '위험', tone: 'bad' });
    expect(coachVerdict({ ...btc, size: { ...btc.size, liqDistPct: 12 } })).toEqual({ word: '주의', tone: 'warn' });
    expect(coachVerdict({ ...btc, levels: { ...btc.levels, trend: 'down' } })).toEqual({ word: '주의', tone: 'warn' });
    expect(coachVerdict({ ...btc, levels: { ...btc.levels, trend: 'flat' } })).toEqual({ word: '횡보', tone: '' });
    expect(coachVerdict({ ...btc, levels: { ...btc.levels, status: 'unavailable', candlesStale: true }, response: { ...btc.response, state: 'none', invalidation: null } })).toEqual({ word: '보류', tone: 'warn' });
    const liqFirst = coachBrief({ ...btc, response: { ...btc.response, liqBeforeInvalidation: true } });
    expect(liqFirst[2]!.tone).toBe('bad');
  });
});
