import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createEventProposals } from './eventProposals';
import { parseEventsFile } from '../../shared/event-proposals';
import { readFileSync } from 'node:fs';

const book = (id: string, o: Record<string, unknown> = {}) => ({ id, label: id, sha256: 'aa11', state: 'collecting', stateText: '표본 수집 중', closed: 0, open: 0, ok: true, lastRunMs: 1000, gate: { checks: {} }, ...o });
async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ev-'));
  const evDir = path.join(root, 'fusion-ev'), fusionDir = path.join(root, 'fusion'), preregDir = path.join(root, 'prereg');
  await Promise.all([evDir, fusionDir, preregDir].map((d) => mkdir(d)));
  return { evDir, fusionDir, preregDir, svc: createEventProposals({ evDir, fusionDir, preregDir, now: () => 2000 }) };
}

describe('event proposals service (read only, no cache)', () => {
  it('no files at all = state missing (파일 없음), never a throw', async () => {
    const { svc } = await setup();
    const v = await svc.view();
    expect(v.state).toBe('missing'); expect(v.events).toEqual([]); expect(v.books).toEqual([]);
  });
  it('a broken events.json is missing too', async () => {
    const { svc, evDir } = await setup();
    await writeFile(path.join(evDir, 'events.json'), '{nope');
    expect((await svc.view()).state).toBe('missing');
  });
  it('reads events.json, the books from fusion/status.json and the frozen hash from prereg/*.json', async () => {
    const { svc, evDir, fusionDir, preregDir } = await setup();
    await writeFile(path.join(evDir, 'events.json'), JSON.stringify({ updated: 'u', schema: 's', events: [] }));
    await writeFile(path.join(fusionDir, 'status.json'), JSON.stringify({ liqDip: book('liq_dip_buy_v1'), eventBooks: { books: { ev_e1a_btc_down_v1: book('ev_e1a_btc_down_v1') } } }));
    await writeFile(path.join(preregDir, 'ev_e1a_btc_down_v1_20261204.json'), JSON.stringify({ id: 'ev_e1a_btc_down_v1', contentSha256: 'abc123' }));
    const v = await svc.view();
    expect(v.state).toBe('ready'); expect(v.books.map((b) => b.id)).toEqual(['liq_dip_buy_v1', 'ev_e1a_btc_down_v1']); expect(v.booksFrom).toBe('fusion/status.json'); expect(v.preregSha).toEqual({ ev_e1a_btc_down_v1: 'abc123' }); expect(v.at).toBe(2000);
  });
});

describe('수용 시험 3 — status.json 만 바뀌어도(코드 변경·재시작 없이) 북 요약이 갱신된다', () => {
  it('the same service instance shows the new numbers on the next read; falls back to ranking.json when status.json is gone', async () => {
    const { svc, evDir, fusionDir } = await setup();
    await writeFile(path.join(evDir, 'events.json'), JSON.stringify({ updated: 'u', schema: 's', events: [] }));
    const st = path.join(fusionDir, 'status.json');
    await writeFile(st, JSON.stringify({ liqDip: book('liq_dip_buy_v1', { open: 283 }) }));
    expect((await svc.view()).books[0]!.open).toBe(283);
    await writeFile(st, JSON.stringify({ liqDip: book('liq_dip_buy_v1', { open: 290, closed: 3, state: 'NOT_YET', stateText: '아직 아님' }) }));
    const b = (await svc.view()).books[0]!;
    expect(b).toMatchObject({ open: 290, closed: 3, state: 'NOT_YET' });
    await writeFile(st, '{partial');
    await writeFile(path.join(fusionDir, 'ranking.json'), JSON.stringify({ liqDip: book('liq_dip_buy_v1', { open: 1 }) }));
    const v = await svc.view(); expect(v.books[0]!.open).toBe(1); expect(v.booksFrom).toBe('fusion/ranking.json');
  });
});

describe('수용 시험 1 (실제 파일) — 서버에 있는 events.json 을 그대로 읽어도 타입대로 파싱됨', () => {
  const real = path.join(os.homedir(), '.local', 'state', 'ai-msg', 'fusion-ev', 'events.json');
  it.skipIf(!existsSync(real))('parses the real fusion-ev/events.json (empty list is fine)', () => {
    const f = parseEventsFile(JSON.parse(readFileSync(real, 'utf8')));
    expect(f).not.toBeNull();
    for (const p of f!.events) { expect(p.sym).toBeTruthy(); expect(p.dir).toBe('LONG'); expect(p.family).toMatch(/^(liq_dip_buy_v1|ev_e1a_btc_down_v1|ev_e1b_mkt_flush_v1|ev_e2_cascade4h_v1)$/); expect(p.stopNone).toBe(true); }
  });
});
