import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BAR_MS } from './rules';
import { createProposalService, parseKlines } from './service';
import { aProposal, breakoutSeries, T0 } from './testkit';
import { ADVANCE_PER_TICK } from './service';

let dir = '';
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'ep-svc-')); await writeFile(path.join(dir, 'entry-universe.json'), JSON.stringify({ symbols: ['ARIA'] })); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const NOW = T0 + 60 * BAR_MS + 1000;
/** Binance kline rows for the breakout series: [open time, o, h, l, c, vol, close time, quote vol, n, taker base, taker quote]. */
const rows = (): unknown[][] => {
  const cl = breakoutSeries();
  return cl.map((c, i) => { const o = i ? cl[i - 1]! : c, t = T0 + i * BAR_MS; return [t, String(o), String(Math.max(o, c) + 0.3), String(Math.min(o, c) - 0.3), String(c), '1', t + BAR_MS - 1, '100000', 10, '1', '60000']; });
};
const fake = (log: string[], over: { oi?: unknown; fail?: string } = {}) => async (url: string): Promise<unknown> => {
  log.push(url);
  if (over.fail) throw new Error(over.fail);
  if (url.includes('/premiumIndex')) return [{ symbol: 'ARIAUSDT', markPrice: '101.7', lastFundingRate: '0.0001' }];
  if (url.includes('/klines')) return rows();
  if (url.includes('openInterestHist')) return over.oi ?? Array.from({ length: 13 }, (_, i) => ({ sumOpenInterestValue: String(1_000_000 + i * 5_000) }));
  if (url.includes('/depth')) return { bids: [['101.5', '900'], ['101.0', '4000']], asks: [['101.8', '800'], ['102.5', '3000']] };
  throw new Error(`unexpected ${url}`);
};

describe('parseKlines', () => {
  it('drops the still-forming bar and keeps taker flow', () => {
    const k = parseKlines(rows(), T0 + 30 * BAR_MS + 1000);
    expect(k).toHaveLength(30); expect(k[0]!.buy).toBe(60000); expect(k[0]!.sell).toBe(40000);
  });
  it('junk is an empty list, not a throw', () => { expect(parseKlines({ code: -1 }, NOW)).toEqual([]); });
});

describe('service tick', () => {
  it('scans the universe, freezes at most one record per symbol+direction, and does not duplicate on the next tick', async () => {
    const log: string[] = [];
    const svc = createProposalService({ stateDir: dir, fetchJson: fake(log), now: () => NOW });
    await svc.tick();
    const a = await svc.snapshot();
    expect(a.active.length).toBeGreaterThan(0);
    for (const p of a.active) { expect(p.ver).toBe(1); expect(p.estimated).toBe(true); expect(p.status).toBe('pending'); }
    const key = (x: { sym: string; dir: string }) => `${x.sym}:${x.dir}`;
    expect(new Set(a.active.map(key)).size).toBe(a.active.length);
    const frozen = JSON.stringify(a.active);
    await svc.tick();
    const b = await svc.snapshot();
    expect(JSON.stringify(b.active)).toBe(frozen);
    // the append-only log has exactly one frozen line per proposal
    const lines = (await readFile(path.join(dir, 'entry-proposals', 'proposals.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { type: string });
    expect(lines.filter((l) => l.type === 'frozen')).toHaveLength(a.active.length);
    expect(a.scan.universe).toBe(1); expect(a.paper_only).toBe(true);
  });
  it('records OI, the 1h/4h/24h changes and funding on each proposal at the moment it is frozen (point-in-time, null + reason when unknown)', async () => {
    const hist = Array.from({ length: 300 }, (_, i) => ({ sumOpenInterestValue: String(1_000_000 + i * 1000), timestamp: NOW - 60_000 - (299 - i) * 300_000 }));
    const svc = createProposalService({ stateDir: dir, fetchJson: fake([], { oi: [...hist, { sumOpenInterestValue: '99999999999', timestamp: NOW + 300_000 }] }), now: () => NOW });
    await svc.tick();
    const a = (await svc.snapshot()).active;
    expect(a.length).toBeGreaterThan(0);
    for (const p of a) {
      expect(p.oi?.value).toBe(1_000_000 + 299 * 1000); // the future sample is not used
      expect(p.oi?.at).toBe(NOW); expect(p.oi?.asOf).toBe(NOW - 60_000);
      expect(p.oi?.chg1h).toBeGreaterThan(0); expect(p.oi?.chg4h).toBeGreaterThan(0); expect(p.oi?.chg24h).toBeGreaterThan(0);
      expect(p.oi?.funding).toBe(0.0001);
    }
    // frozen means frozen: the logged line carries the same oi
    const lines = (await readFile(path.join(dir, 'entry-proposals', 'proposals.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { type: string; p: { oi?: unknown } });
    for (const l of lines.filter((x) => x.type === 'frozen')) expect(l.p.oi).toEqual(a[0]!.oi);
  });
  it('an OI answer whose rows carry no timestamp keeps the proposal with null OI and a reason (no 0, no later fill)', async () => {
    const svc = createProposalService({ stateDir: dir, fetchJson: fake([]), now: () => NOW }); // default OI rows: rising, but unstamped (so unusable as point-in-time)
    await svc.tick();
    const a = (await svc.snapshot()).active;
    expect(a.length).toBeGreaterThan(0);
    for (const p of a) { expect(p.oi?.value).toBeNull(); expect(p.oi?.chg1h).toBeNull(); expect(p.oi?.why.value).toBeTruthy(); expect(p.oi?.funding).toBe(0.0001); }
    await svc.tick(); // a later tick does not touch the frozen field
    for (const p of (await svc.snapshot()).active) expect(p.oi?.value).toBeNull();
  });
  it('public GETs only, to the futures host', async () => {
    const log: string[] = [];
    await createProposalService({ stateDir: dir, fetchJson: fake(log), now: () => NOW }).tick();
    expect(log.length).toBeGreaterThan(0);
    for (const u of log) expect(u).toMatch(/^https:\/\/fapi\.binance\.com\/(fapi|futures)\//);
  });
  it('a rate-limit answer pauses the scan: the next tick sends nothing', async () => {
    const log: string[] = [];
    let t = NOW;
    const svc = createProposalService({ stateDir: dir, fetchJson: fake(log, { fail: 'HTTP 429 Too Many Requests' }), now: () => t });
    await svc.tick();
    const after = log.length; t += 1000;
    await svc.tick();
    expect(log.length).toBe(after);
    expect((await svc.snapshot()).scan.backoffUntil).not.toBeNull();
  });
  it('an empty universe file is no crash and no request beyond the funding read', async () => {
    await mkdir(path.join(dir, 'x'), { recursive: true }); await writeFile(path.join(dir, 'entry-universe.json'), '{"symbols":[]}');
    const log: string[] = [];
    const svc = createProposalService({ stateDir: dir, fetchJson: fake(log), now: () => NOW });
    await svc.tick();
    expect((await svc.snapshot()).active).toEqual([]);
    expect(log.filter((u) => u.includes('/klines'))).toHaveLength(0);
  });
});

describe('advancing open records (BILL 11-13 stop-out recorded as 만료)', () => {
  it('every open symbol is checked against its bars, so a stop-out is graded 손절 — not expired on the clock', async () => {
    const n = ADVANCE_PER_TICK + 5;
    const base = aProposal();
    const syms = Array.from({ length: n }, (_, k) => `S${String(k).padStart(2, '0')}`);
    const active = syms.map((sym) => ({ ...base, sym, id: `${sym}:${base.id}` }));
    await mkdir(path.join(dir, 'entry-proposals'), { recursive: true });
    await writeFile(path.join(dir, 'entry-proposals', 'proposals-live.json'), JSON.stringify({ active, recent: [], cool: {}, cursor: 0 }));
    // after the signal: one close above the level (fires), one far below the stop (stopped), then flat past the expiry
    const cl = [...breakoutSeries(), base.level + 0.05, base.sl - 1, ...Array.from({ length: 40 }, () => base.sl - 1)];
    const k = cl.map((c, i) => { const o = i ? cl[i - 1]! : c, t = T0 + i * BAR_MS; return [t, String(o), String(Math.max(o, c) + 0.01), String(Math.min(o, c) - 0.01), String(c), '1', t + BAR_MS - 1, '100000', 10, '1', '60000']; });
    const now = T0 + cl.length * BAR_MS + 1000;
    expect(now).toBeGreaterThan(base.expiresAt + BAR_MS); // the clock alone would call them all expired
    const asked: string[] = [];
    const fetchJson = async (url: string): Promise<unknown> => {
      asked.push(url);
      if (url.includes('/premiumIndex')) return [];
      if (url.includes('/klines')) return url.includes('symbol=ARIA') ? rows() : k;
      if (url.includes('openInterestHist')) return Array.from({ length: 13 }, (_, i) => ({ sumOpenInterestValue: String(1_000_000 + i * 5_000) }));
      if (url.includes('/depth')) return { bids: [], asks: [] };
      throw new Error(`unexpected ${url}`);
    };
    const svc = createProposalService({ stateDir: dir, fetchJson, now: () => now });
    await svc.tick();
    // the first tick reaches ADVANCE_PER_TICK symbols; the other 5 stay open (unseen), not expired
    let snap = await svc.snapshot();
    expect(snap.recent.filter((p) => p.status === 'expired')).toHaveLength(0);
    await svc.tick();
    snap = await svc.snapshot();
    const closed = snap.recent.filter((p) => syms.includes(p.sym));
    expect(closed).toHaveLength(n);
    for (const p of closed) { expect(p.status).toBe('stopped'); expect(p.result?.outcome).toBe('stopped'); expect(p.result!.r).toBeLessThan(0); }
    // the ones checked on the second tick are the five the first tick did not reach
    const second = asked.slice(asked.lastIndexOf(asked.find((u) => u.includes('/premiumIndex'))!)).filter((u) => u.includes('/klines') && !u.includes('ARIA'));
    expect(second.length).toBeGreaterThanOrEqual(5);
  });
  it('a symbol with no bars at all is still expired on the clock once the grace has passed', async () => {
    const base = aProposal();
    await mkdir(path.join(dir, 'entry-proposals'), { recursive: true });
    await writeFile(path.join(dir, 'entry-proposals', 'proposals-live.json'), JSON.stringify({ active: [{ ...base, sym: 'DEAD', id: 'DEAD:x' }], recent: [], cool: {}, cursor: 0 }));
    const now = base.expiresAt + 7 * 3_600_000;
    const svc = createProposalService({ stateDir: dir, fetchJson: async (u) => (u.includes('/klines') ? [] : u.includes('/premiumIndex') ? [] : { bids: [], asks: [] }), now: () => now });
    await svc.tick();
    expect((await svc.snapshot()).recent.find((p) => p.sym === 'DEAD')?.status).toBe('expired');
  });
});
