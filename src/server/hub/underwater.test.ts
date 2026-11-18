import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cleanEvent, createUnderwaterService, parseStatus, UNDERWATER_MAX_EVENTS } from './underwater';

const ev = (id: string, o: Record<string, unknown> = {}) => ({
  id, chain: 'ethereum', sym: 'syrup', perp: 'SYRUPUSDT', sender: '0xaa3d56e9695f75eecd6e3e78546154b727147b8a', deposit_addr: '0x232875790beb48239c44320598e1d9e786b5e216',
  venue: 'coinbase', amount: 22_596_712, px: 0.104, usd: 2_350_058, supply_pct: 2.1, circ_pct: 2.4, vol_mult: 0.8, daily_vol_usd: 2.9e6,
  deposit_ts: 1_700_000_000, detect_ts: 1_700_001_092, delay_s: 1092, stage: 'sweep_confirmed', tier: 'alarm', score: 0.9,
  infra: null, avg_px: 0.2425, loss_pct: 57, hold_days: 200, basis_kind: 'avg', remaining: 0, remaining_usd: 0,
  tx: '0x' + 'ab'.repeat(32), size_reasons: ['유통량 2.4%'], alert_text: 'SYRUP 입금\n뜻: 물린 큰손\n행동: 숏 검토', poison: [], ...o,
});

describe('parseStatus — 감지기 status.json', () => {
  it('ts 없으면 우리 파일 아님', () => {
    expect(parseStatus({ events: [] })).toBeNull();
    expect(parseStatus([])).toBeNull();
  });

  it('모양 밖 이벤트는 버리고 센다, 같은 id 는 앞(최신)만', () => {
    const r = parseStatus({ ts: 1_700_002_000, chains: {}, counts_24h: { alarm: 1 }, events: [ev('a'), ev('b', { stage: 'nope' }), ev('a', { usd: 1 }), { id: 'c' }, ev('d', { tier: 'watch' })] })!;
    expect(r.status.events.map((e) => e.id)).toEqual(['a', 'd']);
    expect(r.status.events[0]!.usd).toBe(2_350_058);
    expect(r.skipped).toBe(3);
    expect(r.status.counts_24h).toEqual({ alarm: 1, watch: 0, infra: 0 });
    expect(r.status.backtest).toBeNull();
    expect(r.status.rule).toBeNull();
    expect(parseStatus({ ts: 1, events: [], rule: ' 경보(v2) ' })!.status.rule).toBe('경보(v2)');
  });

  it('주소·해시는 hex 만, 코인은 대문자, 홈 경로는 가림, 판정 값 밖 카드는 버림', () => {
    const e = cleanEvent(ev('x', { sender: 'javascript:alert(1)', sym: '$syrup', alert_text: '파일 /home/max/secret 참고', card: { verdict: '무조건 숏' } }))!;
    expect(e.sender).toBe('');
    expect(e.sym).toBe('SYRUP');
    expect(e.alert_text).not.toContain('/home/max');
    expect(e.card).toBeUndefined();
    const k = cleanEvent(ev('y', { card: { verdict: '숏 가능', why: ['a', 'b', 'c'], hedge: [], levels: { entry: 0.09972, target_pct: -3.2 }, funding_8h: 0.0001, venues: [{ venue: 'bitget', funding_rate: 0.00005 }, { nope: 1 }], borrow: { bitget: true, x: 'y' } } }))!;
    expect(k.card!.verdict).toBe('숏 가능');
    expect(k.card!.levels.entry).toBe(0.09972);
    expect(k.card!.levels.stop).toBeNull();
    expect(k.card!.venues).toHaveLength(1);
    expect(k.card!.borrow).toEqual({ bitget: true });
  });

  it(`이벤트는 ${UNDERWATER_MAX_EVENTS}건까지`, () => {
    const r = parseStatus({ ts: 1, events: Array.from({ length: 80 }, (_, i) => ev(`e${i}`)) })!;
    expect(r.status.events).toHaveLength(UNDERWATER_MAX_EVENTS);
  });

  it('백테스트: SYRUP 잡음 · top 이벤트 · 숫자 아닌 값은 null', () => {
    const r = parseStatus({ ts: 1, events: [], backtest: { days: 90, alarm: { win_rate: 0.6, avg_pnl_pct: 'x' }, delay_s: { median_detect: 40 }, top: [ev('t', { trade: { entry: 1, exit: 0.9, pnl_pct: 10, path: { '1h': 0.01, '9h': 1 }, vetoed: false } })], syrup: { caught: true, stage: 'probable', delay_s: 40 } } })!;
    const b = r.status.backtest!;
    expect(b.alarm.win_rate).toBe(0.6);
    expect(b.alarm.avg_pnl_pct).toBeNull();
    expect(b.top[0]!.trade!.path).toEqual({ '1h': 0.01 });
    expect(b.syrup).toEqual({ caught: true, stage: 'probable', delay_s: 40, detect_ts: null });
  });
});

describe('createUnderwaterService', () => {
  it('파일 없으면 ready=false, 지어내지 않음', async () => {
    const svc = createUnderwaterService({ file: path.join(mkdtempSync(path.join(tmpdir(), 'uw-')), 'status.json') });
    expect(await svc.get()).toEqual({ ready: false, status: null, file_mtime: null, skipped: 0, error: null });
  });

  it('파일을 읽고, 크기·시각이 같으면 다시 읽지 않음, 깨진 JSON 은 오류 글자', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'uw-'));
    const f = path.join(dir, 'status.json');
    writeFileSync(f, JSON.stringify({ ts: 1_700_002_000, events: [ev('a')] }));
    let reads = 0;
    const svc = createUnderwaterService({ file: f, readFile: async (p) => { reads++; return (await import('node:fs')).readFileSync(p, 'utf8'); } });
    const v = await svc.get();
    expect(v.ready).toBe(true);
    expect(v.status!.events[0]!.sym).toBe('SYRUP');
    await svc.get();
    expect(reads).toBe(1);
    writeFileSync(f, '{"ts": 1, "events": [');
    const bad = await svc.get();
    expect(bad.ready).toBe(false);
    expect(bad.error).toContain('상태 파일');
  });
});
