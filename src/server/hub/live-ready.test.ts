import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLiveReadyService, parseChecklist, parsePaper, parseVenues, serveLiveReady } from './live-ready';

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
