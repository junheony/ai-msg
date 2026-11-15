// @vitest-environment jsdom
/** 내 바이낸스: each state renders its own block, numbers come from the real service over fixtures, nothing can act. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { BinanceAccountView } from '../../../shared/binance-types';
import { BN_NOW, FAKE_KEY, FAKE_SECRET, bnStates } from '../../../test/binanceFixture';
import { BinancePanel } from './BinancePanel';
import { BINANCE_POLL_MS, useBinanceFeed, type BinanceApi } from './api';

let S: Awaited<ReturnType<typeof bnStates>>;
beforeAll(async () => { S = await bnStates(); });
afterEach(cleanup);
const panel = (view: BinanceAccountView | null, error: string | null = null) => render(<BinancePanel feed={{ view, error }} now={BN_NOW} />);
const ACTIONS = 'button, input, select, textarea, form, a[href], [role="button"], [onclick]';

describe('BinancePanel', () => {
  it('정상: one row of number cards (no repeated summary line), positions by risk, orders, folded fills', () => {
    const { container } = panel(S.ok);
    const p = screen.getByTestId('bn-panel');
    expect(p.dataset.state).toBe('ok');
    // 같은 숫자를 요약 줄과 카드에 두 번 쓰지 않는다: 카드 한 줄만
    expect(screen.queryByTestId('bn-summary')).toBeNull();
    expect(screen.getByTestId('bn-tiles').textContent).toMatch(/총 자산.*\$16,526\.72.*미실현 손익-\$184\.27.*11\.1%.*포지션3.*미체결 주문4.*SOLUSDT 숏.*8\.2%/);
    expect(p.textContent!.split('$16,526.72').length - 1).toBe(1);
    expect(screen.getByTestId('bn-tiles').children).toHaveLength(7);
    // 총 포지션 금액: gross |notional| over the three positions (9,270.91 + 7,943.46 + 1,922.85), apart from 총 자산
    expect(screen.getByTestId('bn-gross').textContent).toContain('총 포지션 금액 (USDT)19,137.22');
    expect(screen.getByTestId('bn-gross').textContent).toContain('USDT 마켓만 · 3개 합산 · 롱+숏 · 레버리지·증거금 아님');
    expect(screen.getByTestId('bn-gross').textContent).not.toContain('제외');
    expect(screen.queryByTestId('bn-amt-native')).toBeNull();
    expect(screen.getByTestId('bn-gross').querySelector('b')!.textContent).toBe('19,137.22');
    expect(screen.getByTestId('bn-total').textContent).toContain('다른 코인 2종 환산 안 함');
    expect(screen.getByTestId('bn-coins').textContent).toContain('BNB 1.20311 · BTC 0.0341');
    expect(screen.getByTestId('bn-risk').className).toContain('warn');
    const rows = within(screen.getByTestId('bn-positions')).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(['bn-pos-SOLUSDT', 'bn-pos-BTCUSDT', 'bn-pos-XRPUSDT']);
    expect(rows[0]!.className).toContain('bn-risk-warn');
    expect(rows[0]!.textContent).toMatch(/숏.*42.*7,943\.46.*182\.35 → 189\.13.*-\$284\.76.*\(-71\.70%\).*20x.*204\.71 · 8\.2%/);
    // 포지션 금액 (USDT) sits right after 수량; the short reads positive
    const head = within(screen.getByTestId('bn-positions')).getAllByRole('columnheader').map((h) => h.textContent);
    expect(head.indexOf('포지션 금액 (USDT)')).toBe(head.indexOf('수량') + 1);
    expect(rows.map((r) => within(r).getByTestId('bn-pos-amt').textContent)).toEqual(['7,943.46', '9,270.91', '1,922.85']);
    expect(rows[1]!.className).toBe('');
    expect(rows[2]!.textContent).toContain('없음');
    const orders = within(screen.getByTestId('bn-orders')).getAllByRole('row').slice(1);
    expect(orders).toHaveLength(4);
    expect(orders[0]!.textContent).toMatch(/선물.*SOLUSDT.*감소 전용.*매수.*스탑 시장가.*트리거 198\.50.*42.*—.*0%.*11-08 11:25 KST/);
    // 주문 금액 (USDT) = price × origQty after 수량: 82,000 × 0.06, stop-market → —, 2,880 × 1.5, spot 70,000 × 0.00714
    const ohead = within(screen.getByTestId('bn-orders')).getAllByRole('columnheader').map((h) => h.textContent);
    expect(ohead.indexOf('주문 금액 (USDT)')).toBe(ohead.indexOf('수량') + 1);
    expect(orders.map((r) => `${within(r).getAllByRole('cell')[1]!.textContent}:${within(r).getByTestId('bn-ord-amt').textContent}`)).toEqual(['SOLUSDT 감소 전용:—', 'BTCUSDT 감소 전용:4,920.00', 'ETHUSDT:4,320.00', 'BTCUSDT:499.80']);
    expect(orders[3]!.textContent).toMatch(/현물.*BTCUSDT.*매수.*지정가.*70,000\.0/);
    expect(orders.find((r) => r.textContent!.includes('ETHUSDT'))!.textContent).toContain('30%');
    const fills = screen.getByTestId('bn-fills') as HTMLDetailsElement;
    expect(fills.tagName).toBe('DETAILS');
    expect(fills.open).toBe(false);
    expect(container.querySelectorAll(ACTIONS)).toHaveLength(0);
    expect(screen.queryByTestId('bn-ip-warn')).toBeNull();
  });

  it('포지션 금액: |notional| first, |qty| × mark without it, genuine 0 → 0.00, — without a price; USDC / FDUSD / coin-M → — and out of the sum', () => {
    const base = S.ok.data!.positions[0]!;
    const ps = [
      { ...base, symbol: 'AAAUSDT', side: 'short' as const, qty: 42, mark: 189.13, notional: -7943.46 },
      { ...base, symbol: 'BBBUSDT', side: 'long' as const, qty: 1500, mark: 1.2819, notional: null },
      { ...base, symbol: 'CCCUSDT', side: 'short' as const, qty: 3, mark: 2950.1, notional: 0 },
      { ...base, symbol: 'DDDUSDT', side: 'long' as const, qty: 10, mark: null, notional: null, liq: null, liqDistPct: null },
      { ...base, symbol: 'EEEUSDT', side: 'long' as const, qty: 0, mark: 5, notional: null, liq: null, liqDistPct: null },
      { ...base, symbol: 'FFFUSDT', side: 'long' as const, qty: 0.5, mark: 0.9, notional: null, liq: null, liqDistPct: null },
      { ...base, symbol: 'GGGUSDT', side: 'long' as const, qty: 0, mark: 5, notional: 0, liq: null, liqDistPct: null },
      { ...base, symbol: 'ETHUSDC', side: 'long' as const, qty: 2, mark: 2500, notional: 5000, liq: null, liqDistPct: null },
      { ...base, symbol: 'BTCFDUSD', side: 'short' as const, qty: 0.1, mark: 77000, notional: -7700, liq: null, liqDistPct: null },
      { ...base, symbol: 'BTCUSD_PERP', side: 'long' as const, qty: 10, mark: 77000, notional: null, liq: null, liqDistPct: null },
    ];
    panel({ ...S.ok, data: { ...S.ok.data!, positions: ps, summary: { ...S.ok.data!.summary, positions: ps.length } } });
    const rows = within(screen.getByTestId('bn-positions')).getAllByRole('row').slice(1);
    const sym = (r: HTMLElement) => within(r).getAllByRole('cell')[0]!.textContent!.trim().split(' ')[0]!;
    const amt = Object.fromEntries(rows.map((r) => [sym(r), within(r).getByTestId('bn-pos-amt').textContent]));
    expect(amt).toEqual({ AAAUSDT: '7,943.46', BBBUSDT: '1,922.85', CCCUSDT: '8,850.30', DDDUSDT: '—', EEEUSDT: '—', FFFUSDT: '0.4500', GGGUSDT: '0.00', ETHUSDC: '—', BTCFDUSD: '—', BTCUSD_PERP: '—' });
    // the non-USDT rows show their native amount with its own quote under the '—', the USDT rows show nothing extra
    const native = Object.fromEntries(rows.map((r) => [sym(r), within(r).queryByTestId('bn-amt-native')?.textContent ?? null]));
    expect(native).toEqual({ AAAUSDT: null, BBBUSDT: null, CCCUSDT: null, DDDUSDT: null, EEEUSDT: null, FFFUSDT: null, GGGUSDT: null, ETHUSDC: '5,000.00 USDC · 합산 안 함', BTCFDUSD: '7,700.00 FDUSD · 합산 안 함', BTCUSD_PERP: '770,000.00 USD · 합산 안 함' });
    // the total is the five USDT amounts only (5,000 USDC / 7,700 FDUSD / coin-M never added), and says what was left out
    expect(screen.getByTestId('bn-gross').textContent).toContain('18,717.06');
    expect(screen.getByTestId('bn-gross').querySelector('b')!.textContent).toBe('18,717.06');
    expect(screen.getByTestId('bn-gross').textContent).toContain('USDT 마켓만 · 5개 합산 · 롱+숏 · 레버리지·증거금 아님 · 제외 5개 (USDT 아님 3 · 가격 모름 2)');
    cleanup();
    // only non-USDT positions: no total, the excluded count still shows
    const usdcOnly = [ps[7]!];
    panel({ ...S.ok, data: { ...S.ok.data!, positions: usdcOnly, summary: { ...S.ok.data!.summary, positions: 1 } } });
    expect(screen.getByTestId('bn-gross').textContent).toBe('총 포지션 금액 (USDT)—USDT 마켓만 · 합산할 포지션 없음 · 제외 1개 (USDT 아님 1)');
    cleanup();
    panel({ ...S.ok, data: { ...S.ok.data!, positions: [], summary: { ...S.ok.data!.summary, positions: 0 } } });
    expect(screen.getByTestId('bn-gross').textContent).toBe('총 포지션 금액 (USDT)—열린 포지션 없음');
    expect(screen.getByTestId('bn-gross').querySelector('b')!.textContent).toBe('—');
  });

  it('주문 금액: a USDC / FDUSD order is — with its native amount, never a USDT figure', () => {
    const base = S.ok.data!.orders.find((o) => o.price !== null)!;
    const os = [
      { ...base, symbol: 'ETHUSDC', price: 2500, qty: 2, filled: 0, filledPct: 0 },
      { ...base, symbol: 'BTCFDUSD', price: 70000, qty: 0.01, filled: 0, filledPct: 0 },
      { ...base, symbol: 'ETHUSDT', price: 2500, qty: 2, filled: 0, filledPct: 0 },
    ];
    panel({ ...S.ok, data: { ...S.ok.data!, orders: os, summary: { ...S.ok.data!.summary, openOrders: os.length } } });
    const rows = within(screen.getByTestId('bn-orders')).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getByTestId('bn-ord-amt').textContent)).toEqual(['—', '—', '5,000.00']);
    expect(rows.map((r) => within(r).queryByTestId('bn-amt-native')?.textContent ?? null)).toEqual(['5,000.00 USDC · 합산 안 함', '700.00 FDUSD · 합산 안 함', null]);
  });

  it('키 없음: the three setup lines with the path and chmod 600, no data', () => {
    panel(S.nokey);
    expect(screen.getByTestId('bn-panel').dataset.state).toBe('no_creds');
    const steps = screen.getByTestId('bn-setup').querySelectorAll('li');
    expect(steps).toHaveLength(3);
    expect(steps[0]!.textContent).toContain("'읽기'(Enable Reading)만");
    expect(steps[0]!.textContent).toContain('IP 제한');
    expect(steps[1]!.textContent).toContain('~/.config/msg/binance-readonly.env');
    expect(steps[2]!.textContent).toContain('chmod 600');
    expect(screen.queryByTestId('bn-data')).toBeNull();
  });

  it('읽기 전용 아님: a red alert, nothing read, the IP badge', () => {
    panel(S.notro);
    const band = screen.getByTestId('bn-notro');
    expect(band.getAttribute('role')).toBe('alert');
    expect(band.className).toContain('bad');
    expect(band.textContent).toContain("'읽기'만 켠 키로 바꿔 주세요");
    expect(band.textContent).toContain('현물·마진 거래');
    expect(screen.queryByTestId('bn-data')).toBeNull();
    expect(screen.getByTestId('bn-ip-warn').textContent).toBe('IP 제한 없음');
  });

  it('일시 차단: the last values as "N분 전", the wait, marked stale', () => {
    panel(S.blocked);
    expect(S.blocked.state).toBe('backoff');
    expect(screen.getByTestId('bn-blocked').textContent).toMatch(/7분 전 값 표시 중 · 23분 후 다시 읽음/);
    expect(screen.getByTestId('bn-data').className).toContain('bn-stale');
    expect(screen.getByTestId('bn-total').textContent).toContain('$16,526.72');
  });

  it('0644 file, unreachable server, loading', () => {
    panel({ ...S.nokey, state: 'bad_file', reason: '파일 권한이 0644 — 본인만 읽도록 chmod 600 으로 바꿔 주세요' });
    expect(screen.getByTestId('bn-badfile').textContent).toContain('0644');
    expect(screen.getByTestId('bn-setup')).toBeTruthy();
    cleanup();
    panel(null, '요청 실패 (502)');
    expect(screen.getByTestId('bn-unreachable').textContent).toContain('502');
    cleanup();
    panel(null);
    expect(screen.getByTestId('bn-panel').textContent).toContain('불러오는 중');
  });

  it('never shows the key or the secret, in any state', () => {
    for (const v of Object.values(S)) {
      const { container } = panel(v);
      expect(container.innerHTML).not.toContain(FAKE_KEY);
      expect(container.innerHTML).not.toContain(FAKE_SECRET);
      expect(container.innerHTML.toLowerCase()).not.toContain('signature');
      cleanup();
    }
  });

  it('빈 섹션 숨김: no positions → no 포지션 block, no orders → no 미체결 block (the cards already say 0)', () => {
    const v = S.ok;
    panel({ ...v, data: { ...v.data!, positions: [], orders: [], fills: [] } });
    expect(screen.queryByTestId('bn-positions')).toBeNull();
    expect(screen.queryByTestId('bn-orders')).toBeNull();
    expect(screen.getByTestId('bn-panel').textContent).not.toMatch(/열린 선물 포지션 없음|미체결 주문 없음/);
    expect(screen.getByTestId('bn-tiles')).toBeTruthy();
  });

  it('현물 다른 코인: first 5 on the line, the rest folded with a count', () => {
    const v = S.ok;
    const others = Array.from({ length: 21 }, (_, i) => ({ asset: `C${String(i).padStart(2, '0')}`, free: i + 1, locked: 0, total: i + 1 }));
    panel({ ...v, data: { ...v.data!, spot: { ...v.data!.spot!, others } } });
    const line = screen.getByTestId('bn-coins').querySelector(':scope > p')!.textContent!;
    expect(line).toContain('현물 다른 코인 21종 (이름순');
    expect(line).toContain('C00 1 · C01 2 · C02 3 · C03 4 · C04 5');
    expect(line).not.toContain('C05');
    const more = screen.getByTestId('bn-coins-more') as HTMLDetailsElement;
    expect(more.open).toBe(false);
    expect(more.querySelector('summary')!.textContent).toBe('나머지 16종 더 보기');
    expect(more.textContent).toContain('C05 6');
    expect(more.textContent).toContain('C20 21');
  });

  it('현물 다른 코인 5종 이하: no fold', () => {
    panel(S.ok);
    expect(screen.queryByTestId('bn-coins-more')).toBeNull();
  });

  it('polls once a minute while enabled and visible, stops when hidden, reads again on return', async () => {
    vi.useFakeTimers();
    try {
      const api: BinanceApi = { account: vi.fn(async () => S.ok) };
      let vis: DocumentVisibilityState = 'visible';
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
      function H({ on }: { on: boolean }) { const f = useBinanceFeed(api, on); return <i data-testid="h">{f.view?.state ?? '-'}</i>; }
      const r = render(<H on={false} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(BINANCE_POLL_MS * 2); });
      expect(api.account).toHaveBeenCalledTimes(0);
      r.rerender(<H on />);
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      expect(api.account).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(BINANCE_POLL_MS); });
      expect(api.account).toHaveBeenCalledTimes(2);
      vis = 'hidden'; document.dispatchEvent(new Event('visibilitychange'));
      await act(async () => { await vi.advanceTimersByTimeAsync(BINANCE_POLL_MS * 3); });
      expect(api.account).toHaveBeenCalledTimes(2);
      vis = 'visible'; document.dispatchEvent(new Event('visibilitychange'));
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      expect(api.account).toHaveBeenCalledTimes(3);
    } finally { vi.useRealTimers(); Reflect.deleteProperty(document, 'visibilityState'); }
  });
});

describe('binance.css', () => {
  const css = readFileSync(join(__dirname, 'binance.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('has no colour literals and sizes text with the --fs-* scale only', () => {
    expect(css.match(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(|(?<![-\w])(?:white|black|red|green|orange|yellow)(?![-\w])/gi) ?? []).toEqual([]);
    const sizes = [...css.matchAll(/font-size\s*:\s*([^;]+);/g)].map((m) => (m[1] ?? '').trim());
    expect(sizes.filter((v) => !/^var\(--fs-[\w-]+\)$/.test(v))).toEqual([]);
  });
});
