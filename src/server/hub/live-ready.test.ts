import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLiveReadyService, parseChecklist, parseLatency, parsePaper, parseRecon, parseVenues, serveLiveReady } from './live-ready';
import { SECRET_FIELD_RE } from './status';

const item = (id: string, status: string, o: Record<string, unknown> = {}) => ({ id, group: '안전장치', title_ko: `항목 ${id}`, status, evidence: '/home/max/arbitrage-nexus/x.py:1', owner_action_ko: null, ...o });

describe('parseChecklist — live_prep_checklist.json', () => {
  it('items 없으면 우리 파일 아님', () => {
    expect(parseChecklist({ counts: {} })).toBeNull();
    expect(parseChecklist([])).toBeNull();
  });
  it('모양 밖 항목은 버리고 같은 id 는 앞만, 홈 경로는 가린다', () => {
    const r = parseChecklist({ ts: '2026-11-20T02:00:00+09:00', commit: 'abc', items: [item('a', 'done'), item('b', 'nope'), item('a', 'red'), { id: 'c' }, item('d', 'owner', { owner_action_ko: '키 붙여넣기' })], counts: { done: 99 } })!;
    expect(r.items.map((i) => [i.id, i.status])).toEqual([['a', 'done'], ['d', 'owner']]);
    expect(r.items[0]!.evidence).not.toContain('/home/max');
    expect(r.items[1]!.action).toBe('키 붙여넣기');
  });
});

describe('parseVenues — wallet_status_summary.json', () => {
  it('알려진 거래소 순서, db 경로는 안 넘긴다, 이상한 변화 줄은 버린다', () => {
    const r = parseVenues({
      ts: 100, db: '/home/max/.local/state/wallet_status_hist.db',
      ex: {
        gate: { ko: '게이트', ok: true, n: 3, dep: 2, wd: 1, recent: [] },
        binance: { ko: '바이낸스', ok: true, n: 10, dep: 9, wd: 8, age_s: 12, src: 'public', xcheck_n: 5, xcheck_dis: 0, recent: [{ ts: 1, coin: 'GTC', net: 'ETH', field: 'wd', old: '1', new: '0' }, { ts: 2, coin: 'X', field: 'busy', old: '0', new: '1' }] },
      },
      backfill: { rows: 5, from: 1, to: 2 },
    })!;
    expect(r.venues.map((v) => v.ex)).toEqual(['binance', 'gate']);
    expect(r.venues[0]!.recent).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain('/home/max');
    expect(parseVenues({ ex: {} })).toBeNull();
  });
});

describe('parsePaper', () => {
  it('headline 만 쓴다', () => {
    expect(parsePaper({ rows: [] })).toBeNull();
    const p = parsePaper({ headline: { window: 'w', before: { n: 7, hits: 0, pnl_usd: -163.21, pct: -2 }, after: { n: 7 }, causes: [{ title_ko: '슬리피지 두 번', usd: -5, fixed: true }, { usd: 1 }] } })!;
    expect(p.before!.pnl_usd).toBe(-163.21);
    expect(p.after).toBeNull();
    expect(p.causes).toEqual([{ title: '슬리피지 두 번', usd: -5, fixed: true }]);
  });
});

describe('createLiveReadyService', () => {
  it('없는 파일은 data=null error=null, 있는 것만 채운다, 시그니처 같으면 다시 안 읽음', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'lr-'));
    const cl = path.join(dir, 'c.json');
    writeFileSync(cl, JSON.stringify({ ts: 'x', items: [item('a', 'done')] }));
    let reads = 0;
    const svc = createLiveReadyService({ files: { checklist: cl, venues: path.join(dir, 'v.json'), paper: path.join(dir, 'p.json') }, readFile: async (p) => { reads++; return (await import('node:fs/promises')).readFile(p, 'utf8'); } });
    const v = await svc.get();
    expect(v.checklist.data!.items).toHaveLength(1);
    expect(v.venues).toEqual({ data: null, file_mtime: null, error: null });
    await svc.get();
    expect(reads).toBe(1);
  });
  it('반쪽 JSON 은 오류 글자, POST 는 405', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'lr-'));
    const f = path.join(dir, 'c.json');
    writeFileSync(f, '{"items": [');
    const svc = createLiveReadyService({ files: { checklist: f, venues: f, paper: f } });
    expect((await svc.get()).checklist.error).toContain('쓰는 도중');
    let status = 0;
    const res = { setHeader() {}, writeHead(s: number) { status = s; }, end() {} } as never;
    await serveLiveReady(svc, 'POST', res);
    expect(status).toBe(405);
  });
});

describe('parseRecon · parseLatency — T2 장부 대조 · 도착 지연', () => {
  it('대조: 이상한 줄은 버리고 상태는 셋 중 하나', () => {
    expect(parseRecon({ rows: 'x', ts: 1 })).toBeNull();
    const r = parseRecon({ ts: 10, exchange_source: 'sim', mode: 'shadow', rows: [
      { venue: 'okx', coin: 'USDT', expected: 5000, exchange: 4800, status: 'short', by_track: { T2: 5000 } },
      { venue: 'bithumb', coin: 'KRW', expected: 7e6, exchange: null, status: 'unread' },
      { venue: 'bithumb', coin: 'B3', expected: 1, exchange: 1, status: 'weird' },
      { venue: '', coin: 'X', expected: 1, status: 'ok' },
    ] })!;
    expect(r.rows.map((x) => x.status)).toEqual(['short', 'unread']);
    expect(r).toMatchObject({ ts: 10, source: 'sim', mode: 'shadow' });
  });
  it('지연: wallet_* 이름은 응답에 안 싣는다(비밀 칸 걸름에 지워지지 않게)', () => {
    const l = parseLatency({ ts: 5, own_transfers_arrived: 0, rows: [
      { route: 'okx→bithumb', net: 'TRX', coin: 'USDT', chain_p50_sec: 56, chain_p90_sec: 57.2, block_avg_sec: 3.06, chain_ok: true,
        wallet_from: { seen: true, dep: 1, wd: 1, busy: 0 }, wallet_to: { seen: false }, observed_okx_to_bithumb_30d: 12,
        dest_confirms: 1, expected_chain_sec: 3.0, expected_state: 'ok' },
      { net: 'ETH' },
    ] })!;
    expect(l.rows).toHaveLength(1);
    expect(l.rows[0]).toMatchObject({ p50: 56, p90: 57.2, block_s: 3.06, from: { seen: true, wd: 1 }, to: { seen: false, dep: null }, observed_30d: 12,
      safe_p50: null, confirms: 1, expected_s: 3, expected_state: 'ok' });
    expect(parseLatency({ ts: 1, rows: [{ route: 'a→b', net: 'BASE', safe_p50_sec: 37.5 }] })!.rows[0])
      .toMatchObject({ safe_p50: 37.5, expected_s: null, expected_state: 'no_notice' });
    const keys: string[] = [];
    const walk = (o: unknown) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { keys.push(k); walk(v); } };
    walk(l);
    for (const k of keys) expect(k).not.toMatch(SECRET_FIELD_RE);
  });
  it('서비스: 대조·지연 파일이 없으면 data=null', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'lr-'));
    const f = path.join(dir, 'none.json');
    const svc = createLiveReadyService({ files: { checklist: f, venues: f, paper: f, recon: f, latency: f } });
    const v = await svc.get();
    expect(v.recon).toEqual({ data: null, file_mtime: null, error: null });
    expect(v.latency?.data).toBeNull();
  });
});
