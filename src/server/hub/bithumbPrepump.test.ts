import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { isStale, krw, krwSigned, pctSigned, stateOf, won } from '../../shared/bithumb-prepump';
import { createPrepumpService, parseFeed, PREPUMP_MAX_BYTES } from './bithumbPrepump';

const row = (sym: string, score: number, extra: Record<string, unknown> = {}) => ({
  sym, name: `${sym} 이름`, score, state: score >= 70 ? 'signal' : score >= 50 ? 'watch' : 'quiet', price: 392, ret15_pct: 1.2, ret60_pct: -3.4,
  bid_krw: 120_000_000, bid_x: 3.1, ask_krw: 41_000_000, imb: 0.74, krw60: 1_400_000_000, vr60: 4.2, buy15_pct: 61,
  reasons: ['매수 5호가 1.2억 (평소 3.1배)', '매수/매도 잔량 74:26'], ...extra,
});
const feed = (o: Record<string, unknown> = {}) => ({
  version: 1, generated_at: '2026-11-18T18:40:00+09:00',
  scan: { symbols: 482, with_book: 470, took_s: 21.3, data_lag_s: 4 },
  rule: { name: 'prepump v1', signal_at: 70, watch_at: 50, trained: '08-03~10-15', holdout: '10-16~11-18' },
  top: [row('ICNT', 82, { name: '임파서블클라우드네트워크' }), row('PHA', 61)],
  paper: {
    lane: 'bithumb_prepump',
    open: [{ sym: 'ICNT', entry_at: '2026-11-18T18:31:00+09:00', entry_px: 389, size_krw: 3_000_000, tp_px: 412, sl_px: 377, last_px: 392, upnl_pct: 0.3, wall_ref_krw: 120_000_000 }],
    closed: [{ sym: 'PHA', entry_at: '...', exit_at: '...', entry_px: 45.7, exit_px: 48.4, size_krw: 3_000_000, pnl_krw: 162_000, pnl_pct: 5.4, why: '목표가' }],
    stats: { since: '2026-11-18', trades: 3, wins: 2, pnl_krw: 210_000, open: 1 },
  },
  backtest: { period: '홀드아웃 10-16~11-18', trades: 41, win_rate_pct: 46.3, pnl_krw: 1_234_567, avg_pct: 0.9, fp_per_day: 1.6, note: '수수료 0.25%·슬리피지 포함' },
  alerts_expected_per_day: 3.1, telegram: 'off', ...o,
});

describe('parseFeed — FEED_SPEC v1', () => {
  it('스펙 예시를 그대로 읽는다', () => {
    const f = parseFeed(feed())!;
    expect(f.top.map((r) => [r.sym, r.score, r.state])).toEqual([['ICNT', 82, 'signal'], ['PHA', 61, 'watch']]);
    expect(f.top[0]!.name).toBe('임파서블클라우드네트워크');
    expect(f.top[0]!.bid_krw).toBe(120_000_000);
    expect(f.paper!.open[0]).toMatchObject({ sym: 'ICNT', entry_px: 389, tp_px: 412, sl_px: 377, upnl_pct: 0.3, wall_ref_krw: 120_000_000 });
    expect(f.paper!.closed[0]).toMatchObject({ sym: 'PHA', entry_at: null, exit_at: null, pnl_krw: 162_000, why: '목표가' });
    expect(f.paper!.stats).toEqual({ since: '2026-11-18', trades: 3, wins: 2, pnl_krw: 210_000, open: 1 });
    expect(f.backtest).toMatchObject({ trades: 41, win_rate_pct: 46.3, fp_per_day: 1.6 });
    expect(f.alerts_expected_per_day).toBe(3.1);
    expect(f.telegram).toBe('off');
  });

  it('모양이 아니면 null: 객체 아님 · version 없음', () => {
    expect(parseFeed(null)).toBeNull();
    expect(parseFeed([])).toBeNull();
    expect(parseFeed({ top: [] })).toBeNull();
  });

  it('top: 점수 내림차순 재정렬 · 20개 상한 · 종목 없음/점수 아님은 버림 · 같은 종목은 한 번', () => {
    const top = [row('LOW', 10), row('HI', 90), { sym: '', score: 99 }, { sym: 'NAN', score: 'x' }, row('HI', 88), ...Array.from({ length: 30 }, (_, i) => row(`C${i}`, 40 - i))];
    const f = parseFeed(feed({ top }))!;
    expect(f.top).toHaveLength(20);
    expect(f.top[0]!.sym).toBe('HI');
    expect(f.top[0]!.score).toBe(90);
    expect(f.top.filter((r) => r.sym === 'HI')).toHaveLength(1);
    for (let i = 1; i < f.top.length; i++) expect(f.top[i - 1]!.score).toBeGreaterThanOrEqual(f.top[i]!.score);
  });

  it('글은 길이 제한 · 홈 경로 가림 · 종목 기호는 대문자 영숫자만, 상태가 이상하면 점수로 다시 정함', () => {
    const f = parseFeed(feed({
      top: [row('icnt<script>', 75, { state: 'boom', name: 'x'.repeat(500), reasons: ['/home/max/secret/path 에서 읽음', 'y'.repeat(400), 3, '', 'a', 'b', 'c', 'd'] })],
      telegram: 'maybe',
    }))!;
    const r = f.top[0]!;
    expect(r.sym).toBe('ICNTSCRIPT');
    expect(r.state).toBe('signal');
    expect(r.name.length).toBeLessThanOrEqual(40);
    expect(r.reasons[0]).not.toContain('/home/max');
    expect(r.reasons[1]!.length).toBeLessThanOrEqual(100);
    expect(r.reasons.length).toBeLessThanOrEqual(5);
    expect(f.telegram).toBeNull();
  });

  it('숫자가 아닌 숫자 칸은 null, 비밀 이름 필드는 응답에 실리지 않는다', () => {
    const f = parseFeed(feed({ top: [row('A', 60, { bid_krw: 'lots', ret15_pct: Infinity, api_key: 'k' })] }))!;
    expect(f.top[0]!.bid_krw).toBeNull();
    expect(f.top[0]!.ret15_pct).toBeNull();
    expect(JSON.stringify(f)).not.toContain('api_key');
  });
});

describe('표시 도우미', () => {
  it('금액 억/만', () => {
    expect(krw(120_000_000)).toBe('1.2억');
    expect(krw(1_400_000_000)).toBe('14억');
    expect(krw(41_000_000)).toBe('4,100만');
    expect(krw(162_000)).toBe('16.2만');
    expect(krw(950)).toBe('950원');
    expect(krw(null)).toBe('—');
    expect(krwSigned(210_000)).toBe('+21만');
    expect(krwSigned(-1_234_567)).toBe('-123만');
    expect(won(krwSigned(210_000))).toBe('+21만원');
    expect(won('950원')).toBe('950원');
    expect(pctSigned(1.2)).toBe('+1.2%');
    expect(pctSigned(-3.4)).toBe('-3.4%');
  });
  it('상태 · 멈춤(5분)', () => {
    expect([stateOf(70), stateOf(69.9), stateOf(50), stateOf(10)]).toEqual(['signal', 'watch', 'watch', 'quiet']);
    const now = Date.parse('2026-11-18T18:45:00+09:00');
    expect(isStale('2026-11-18T18:40:00+09:00', now)).toBe(false);
    expect(isStale('2026-11-18T18:39:59+09:00', now)).toBe(true);
    expect(isStale(null, now)).toBe(true);
    expect(isStale('nope', now)).toBe(true);
  });
});

describe('createPrepumpService', () => {
  it('파일이 없으면 {ready:false, feed:null}, 오류 아님', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'pp-'));
    expect(await createPrepumpService({ dir }).get()).toEqual({ ready: false, feed: null, file_mtime: null, error: null });
  });

  it('너무 큰 파일은 읽지 않고 거절', async () => {
    const readFile = vi.fn(async () => JSON.stringify(feed()));
    const svc = createPrepumpService({ dir: '/x', stat: async () => ({ size: PREPUMP_MAX_BYTES + 1, mtimeMs: 1 }), readFile });
    const v = await svc.get();
    expect(v.ready).toBe(false);
    expect(v.feed).toBeNull();
    expect(v.error).toContain('너무 큼');
    expect(readFile).not.toHaveBeenCalled();
  });

  it('깨진 JSON → ready:false + 형식 오류', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'pp-'));
    writeFileSync(path.join(dir, 'feed.json'), '{not json');
    const v = await createPrepumpService({ dir }).get();
    expect(v).toMatchObject({ ready: false, feed: null, error: '피드 형식이 아님' });
  });

  it('크기·수정 시각이 같으면 다시 읽지 않고, 바뀌면 다시 읽는다', async () => {
    let st = { size: 10, mtimeMs: 1000 };
    let body = JSON.stringify(feed());
    const readFile = vi.fn(async () => body);
    const svc = createPrepumpService({ dir: '/x', stat: async () => st, readFile });
    const v1 = await svc.get();
    const v2 = await svc.get();
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(v2).toBe(v1);
    expect(v1.ready).toBe(true);
    body = JSON.stringify(feed({ top: [row('WLFI', 77)] }));
    st = { size: 10, mtimeMs: 2000 };
    const v3 = await svc.get();
    expect(readFile).toHaveBeenCalledTimes(2);
    expect(v3.feed!.top[0]!.sym).toBe('WLFI');
  });

  it('실제 파일: 읽고, 덮어쓰면 다시 읽는다', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'pp-'));
    const f = path.join(dir, 'feed.json');
    writeFileSync(f, JSON.stringify(feed()));
    utimesSync(f, 1000, 1000);
    const svc = createPrepumpService({ dir });
    const v1 = await svc.get();
    expect(v1.ready).toBe(true);
    expect(v1.file_mtime).toBe(new Date(1_000_000).toISOString());
    writeFileSync(f, JSON.stringify(feed({ top: [row('SPACE', 71, { name: '스페이스코인' })] })));
    utimesSync(f, 2000, 2000);
    expect((await svc.get()).feed!.top.map((r) => r.sym)).toEqual(['SPACE']);
  });
});
