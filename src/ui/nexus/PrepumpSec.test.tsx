// @vitest-environment jsdom
/** 홈 > 빗썸 펌핑 전조 — 헤드라인 = top[0], 목록 = 같은 top 앞 10개, 정하실 일은 헤드라인 바로 아래, 멈춤 배지, 긴 이름 말줄임. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { PrepumpFeed, PrepumpRow, PrepumpView } from '../../shared/bithumb-prepump';
import { PrepumpCard, PrepumpSec, PREPUMP_LIST_MAX } from './PrepumpSec';

const GEN = '2026-11-18T18:40:00+09:00';
const NOW = Date.parse('2026-11-18T18:41:00+09:00');
const NAMES: [string, string][] = [['ICNT', '임파서블클라우드네트워크'], ['SPACE', '스페이스코인'], ['PHA', '팔라네트워크'], ['WLFI', '월드리버티파이낸셜'], ['XRP', '엑스알피'], ['DOGE', '도지코인'],
  ['SOL', '솔라나'], ['ENA', '에테나'], ['SUI', '수이'], ['ONDO', '온도파이낸스'], ['HBAR', '헤데라'], ['ADA', '에이다']];
const mk = (i: number): PrepumpRow => {
  const score = 82 - i * 6;
  return {
    sym: NAMES[i]![0], name: NAMES[i]![1], score, state: score >= 70 ? 'signal' : score >= 50 ? 'watch' : 'quiet',
    price: 392, ret15_pct: i % 2 ? -0.8 : 1.2, ret60_pct: -3.4, bid_krw: 120_000_000 - i * 9_000_000, bid_x: 3.1, ask_krw: 41_000_000, imb: 0.74,
    krw60: 1_400_000_000, vr60: 4.2, buy15_pct: 61, reasons: [`매수 5호가 이유 ${i}`, '매수/매도 잔량 74:26'],
  };
};
const feed = (o: Partial<PrepumpFeed> = {}): PrepumpFeed => ({
  version: 1, generated_at: GEN, scan: { symbols: 482, with_book: 470, took_s: 21.3, data_lag_s: 4 },
  rule: { name: 'prepump v1', signal_at: 70, watch_at: 50, trained: '08-03~10-15', holdout: '10-16~11-18' },
  top: NAMES.map((_, i) => mk(i)),
  paper: {
    lane: 'bithumb_prepump',
    open: [{ sym: 'ICNT', entry_at: '2026-11-18T18:31:00+09:00', entry_px: 389, size_krw: 3_000_000, tp_px: 412, sl_px: 377, last_px: 392, upnl_pct: 0.3, wall_ref_krw: 120_000_000 }],
    closed: [{ sym: 'PHA', entry_at: null, exit_at: null, entry_px: 45.7, exit_px: 48.4, size_krw: 3_000_000, pnl_krw: 162_000, pnl_pct: 5.4, why: '목표가' }],
    stats: { since: '2026-11-18', trades: 3, wins: 2, pnl_krw: 210_000, open: 1 },
  },
  backtest: { period: '홀드아웃 10-16~11-18', trades: 41, win_rate_pct: 46.3, pnl_krw: 1_234_567, avg_pct: 0.9, fp_per_day: 1.6, note: '수수료 0.25%·슬리피지 포함' },
  alerts_expected_per_day: 3.1, telegram: 'off', ...o,
});
const view = (f: PrepumpFeed | null = feed()): PrepumpView => ({ ready: !!f, feed: f, file_mtime: null, error: null });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('PrepumpCard', () => {
  it('헤드라인 = top[0]: 종목 · 점수 · 60분 거래대금 · 평소 배수', () => {
    render(<PrepumpCard v={view()} now={NOW} />);
    const head = screen.getByTestId('nx-prepump-head');
    expect(screen.getByTestId('nx-prepump-head-sym').textContent).toBe('ICNT');
    expect(screen.getByTestId('nx-prepump-head-score').textContent).toBe('82점');
    expect(head.textContent).toContain('60분 거래대금 14억 · 평소 4.2배');
    expect(head.textContent).toContain('펌핑 전 선행 패턴 점수 1위 (모의 기록만)');
    expect(head.textContent).toContain('임파서블클라우드네트워크');
  });

  it('목록 행 수 = min(10, top.length), 헤드라인 숫자 = 목록 1행 (같은 배열)', () => {
    for (const n of [12, 3, 1]) {
      const f = feed({ top: NAMES.slice(0, n).map((_, i) => mk(i)) });
      render(<PrepumpCard v={view(f)} now={NOW} />);
      const rows = screen.getAllByTestId('nx-prepump-row');
      expect(rows).toHaveLength(Math.min(PREPUMP_LIST_MAX, f.top.length));
      const first = rows[0]!;
      expect(first.querySelector('[data-testid="nx-prepump-row-sym"]')!.textContent).toBe(screen.getByTestId('nx-prepump-head-sym').textContent);
      expect(`${first.querySelector('[data-testid="nx-prepump-row-score"]')!.textContent}점`).toBe(screen.getByTestId('nx-prepump-head-score').textContent);
      expect(screen.getByTestId('nx-prepump-head-krw60').textContent).toBe('14억');
      expect(first.querySelector('.pp-c-bid')!.textContent).toContain(screen.getByTestId('nx-prepump-head-krw60').textContent!);
      // 목록 순서 = top 순서
      expect(rows.map((r) => r.querySelector('[data-testid="nx-prepump-row-sym"]')!.textContent)).toEqual(f.top.slice(0, PREPUMP_LIST_MAX).map((r) => r.sym));
      cleanup();
    }
  });

  it('한 종목은 목록에 한 번만 (헤드라인 외 중복 목록 없음)', () => {
    render(<PrepumpCard v={view()} now={NOW} />);
    const syms = screen.getAllByTestId('nx-prepump-row-sym').map((e) => e.textContent);
    expect(new Set(syms).size).toBe(syms.length);
    expect(screen.getAllByTestId('nx-prepump-row-sym').filter((e) => e.textContent === 'ICNT')).toHaveLength(1);
  });

  it('점수는 상태색 클래스 + 글자 칩', () => {
    render(<PrepumpCard v={view()} now={NOW} />);
    const rows = screen.getAllByTestId('nx-prepump-row');
    expect(rows[0]!.querySelector('.pp-score')!.className).toContain('pp-st-signal');
    expect(rows[0]!.querySelector('.pp-chip')!.textContent).toBe('신호');
    expect(rows[3]!.querySelector('.pp-score')!.className).toContain('pp-st-watch');
    expect(rows[9]!.querySelector('.pp-score')!.className).toContain('pp-st-quiet');
  });

  it('정하실 일은 telegram=off 일 때 헤드라인 바로 다음', () => {
    render(<PrepumpCard v={view()} now={NOW} />);
    const d = screen.getByTestId('nx-prepump-decide');
    expect(screen.getByTestId('nx-prepump-head').nextElementSibling).toBe(d);
    expect(d.textContent).toBe('정하실 일 텔레그램 발송 연결 — 오너 승인 전, 지금은 기록만');
    cleanup();
    render(<PrepumpCard v={view(feed({ telegram: 'on' }))} now={NOW} />);
    expect(screen.queryByTestId('nx-prepump-decide')).toBeNull();
  });

  it('멈춤 배지: generated_at 5분 넘으면, 아니면 없음', () => {
    render(<PrepumpCard v={view()} now={NOW} />);
    expect(screen.queryByTestId('nx-prepump-stale')).toBeNull();
    expect(screen.getByTestId('nx-prepump-foot').textContent).toContain('생성 18:40');
    expect(screen.getByTestId('nx-prepump-foot').textContent).toContain('스캔 482종목');
    cleanup();
    render(<PrepumpCard v={view()} now={NOW + 5 * 60_000} />);
    expect(screen.getByTestId('nx-prepump-stale').textContent).toBe('멈춤');
  });

  it('피드 없음: 헤드라인·목록 없이 빈 줄 + 멈춤, 숫자를 지어내지 않는다', () => {
    render(<PrepumpCard v={view(null)} now={NOW} />);
    expect(screen.queryByTestId('nx-prepump-head')).toBeNull();
    expect(screen.queryAllByTestId('nx-prepump-row')).toHaveLength(0);
    expect(screen.queryByTestId('nx-prepump-paper')).toBeNull();
    expect(screen.getByTestId('nx-prepump').textContent).toContain('워처 피드가 아직 없어요');
    expect(screen.getByTestId('nx-prepump-stale')).toBeTruthy();
  });

  it('모의 원장 한 줄 · 보유 표 · 닫힌 거래는 접힘 · 백테스트 한 줄', () => {
    render(<PrepumpCard v={view()} now={NOW} />);
    expect(screen.getByTestId('nx-prepump-stats').textContent).toBe('보유 1 · 거래 3 · 승 2 · 손익 +21만원');
    const open = screen.getByTestId('nx-prepump-open');
    expect(open.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(open.textContent).toContain('412 / 377');
    expect(open.textContent).toContain('+0.3%');
    const closed = screen.getByTestId('nx-prepump-closed') as HTMLDetailsElement;
    expect(closed.tagName).toBe('DETAILS');
    expect(closed.open).toBe(false);
    // 피드는 최근 10건만 싣는다 — 원장 줄의 '거래 3' 과 접힘 제목 숫자가 어긋나 보이지 않게 전체 건수를 같이 쓴다
    expect(closed.querySelector('summary')!.textContent).toBe('닫힌 거래 최근 1건 (전체 3건)');
    const bt = screen.getByTestId('nx-prepump-bt').textContent!;
    expect(bt).toContain('홀드아웃 10-16~11-18');
    expect(bt).toContain('41건 · 승률 46.3%');
    expect(bt).toContain('손익 +123만원');
    expect(bt).toContain('예상 알림 하루 3.1건');
  });

  it('긴 이름(임파서블클라우드네트워크)은 말줄임 칸에 — 옆 칸과 겹치지 않게', () => {
    render(<PrepumpCard v={view()} now={NOW} />);
    const name = screen.getAllByTestId('nx-prepump-row')[0]!.querySelector('.pp-name')!;
    expect(name.textContent).toBe('임파서블클라우드네트워크');
    expect(name.className).toBe('pp-name');
    expect(screen.getByTestId('nx-prepump-head').querySelector('.pp-hname')!.getAttribute('title')).toBe('임파서블클라우드네트워크');
    // CSS 가 실제로 말줄임을 건다(jsdom 은 레이아웃이 없어 규칙 자체를 확인).
    const css = readFileSync(path.join(__dirname, 'bithumb-prepump.css'), 'utf8');
    for (const sel of ['.pp-name', '.pp-hname', '.pp-c-why']) {
      const rule = css.split('\n').find((l) => l.includes(`.nx-ov ${sel} {`))!;
      expect(rule, sel).toMatch(/min-width: 0/);
      expect(rule, sel).toMatch(/overflow: hidden/);
      expect(rule, sel).toMatch(/text-overflow: ellipsis/);
    }
    expect(css).toMatch(/\.pp-row \{[^}]*grid-template-columns: [^;]*minmax\(0, 2fr\)/);
    expect(css).toMatch(/\.pp-row \{ grid-template-columns: 22px minmax\(0, 1fr\) auto;/);
  });
});

describe('PrepumpSec', () => {
  it('API 응답을 그린다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(view()), { status: 200 })));
    render(<PrepumpSec now={NOW} />);
    await waitFor(() => expect(screen.getByTestId('nx-prepump-head')).toBeTruthy());
  });
  it('ready:false 응답도 카드(빈 줄)로', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(view(null)), { status: 200 })));
    render(<PrepumpSec now={NOW} />);
    await waitFor(() => expect(screen.getByTestId('nx-prepump').textContent).toContain('워처 피드가 아직 없어요'));
  });
  it('어댑터 없는 서버(404)에서는 카드를 숨긴다', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 404 }));
    vi.stubGlobal('fetch', f);
    const { container } = render(<PrepumpSec now={NOW} />);
    await waitFor(() => expect(f).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.querySelector('[data-testid="nx-prepump"]')).toBeNull();
  });

  it('닫힌 거래 수 = 원장 거래 수면 숫자 하나만', () => {
    const base = view();
    const f = { ...base.feed!, paper: { ...base.feed!.paper!, stats: { ...base.feed!.paper!.stats, trades: 1 } } };
    render(<PrepumpCard v={{ ...base, feed: f }} now={NOW} />);
    expect(screen.getByTestId('nx-prepump-closed-sum').textContent).toBe('닫힌 거래 1건');
    expect(screen.getByTestId('nx-prepump-stats').textContent).toContain('거래 1');
  });
});
