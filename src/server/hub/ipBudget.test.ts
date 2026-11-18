import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createBinancePool, type HostCfg, type RawGet } from './binancePool';
import { scriptBinance, BinanceLimited } from './binanceScript';
import { COOLDOWN_DEFAULT_MS, createIpBudget, DEFAULT_SHARE, flockFile, IP_CAP_1M, IP_HARD_1M, toMs, type LockFn } from './ipBudget';

const T0 = Date.UTC(2026, 10, 15, 14, 0, 10); // 10 s into a minute
const noLock: LockFn = async () => () => {};
const tmp = () => mkdtemp(path.join(tmpdir(), 'ipb-'));
const rd = async (f: string) => JSON.parse(await readFile(f, 'utf8'));
async function setup(files: Record<string, unknown> = {}) {
  const dir = await tmp(), legacy = path.join(dir, 'legacy-ban.json');
  for (const [n, v] of Object.entries(files)) await writeFile(n === 'legacy' ? legacy : path.join(dir, n), JSON.stringify(v));
  let t = T0;
  const b = createIpBudget({ dir, legacyBanFile: legacy, now: () => t, lock: noLock });
  return { dir, legacy, b, at: (x: number) => { t = x; } };
}

describe('공용 IP 예산 — the files', () => {
  it('no usage this minute: MSG\'s own sends still count — past 1800 and its share it waits (교차 리뷰 2026-11-16)', async () => {
    const { b } = await setup();
    for (let i = 0; i < IP_CAP_1M / 40; i++) expect((await b.before(40)).waitUntil).toBe(0); // 45 × 40 = 1800
    expect((await b.before(40)).waitUntil).toBeGreaterThan(T0);
  });
  it('over 1800 and over its own share: wait for the next minute; under its share: go', async () => {
    const { b } = await setup({ 'usage.json': { used_1m: 1790, ts: T0 - 5_000, by: 'nexus' }, 'shares.json': { nexus: 1200, 'ai-msg': 30, reserve: 300 } });
    expect((await b.before(20)).waitUntil).toBe(0); // own 20 ≤ 30: the floor is MSG's even when the IP is full
    const v = await b.before(20); // own 40 > 30 and 1810 + 20 > 1800
    expect(v.waitUntil).toBe(Math.floor(T0 / 60_000) * 60_000 + 60_000);
    expect(v.reason).toMatch(/>1800/);
  });
  it(`without shares.json MSG's share is ${DEFAULT_SHARE}: the 1800 ceiling still holds past it`, async () => {
    const { b } = await setup({ 'usage.json': { used_1m: 1900, ts: T0, by: 'nexus' } });
    for (let i = 0; i < 26; i++) expect((await b.before(10)).waitUntil).toBe(0); // its floor, up to the hard 2160
    const v = await b.before(10);
    expect(v.waitUntil).toBeGreaterThan(T0);
    expect(v.reason).toMatch(/hard/);
  });
  it(`the hard ${IP_HARD_1M} holds even inside MSG's share (NEXUS's HARD: callers outside the budget cannot push the IP to a ban)`, async () => {
    const { b } = await setup({ 'usage.json': { used_1m: 2150, ts: T0, by: 'nexus' }, 'shares.json': { 'ai-msg': 300 } });
    expect((await b.before(10)).waitUntil).toBe(0); // 2160
    expect(await b.before(1)).toEqual({ waitUntil: Math.floor(T0 / 60_000) * 60_000 + 60_000, reason: `ip 2160+1>${IP_HARD_1M} (hard)` });
  });
  it('a usage from the last minute counts as 0; seconds and ms are both read', async () => {
    const { b } = await setup({ 'usage.json': { used_1m: 2300, ts: (T0 - 60_000) / 1000, by: 'nexus' }, 'shares.json': { 'ai-msg': 0 } });
    expect((await b.before(10)).waitUntil).toBe(0);
    expect(toMs(1794749460.6)).toBe(1794749460600);
    expect(toMs(1794749460600)).toBe(1794749460600);
  });
  it('a reservation is written to usage.json (est, ts = the header\'s) so every process sees it; counted once (atomic: no tmp left)', async () => {
    const { b, dir, at } = await setup({ 'usage.json': { used_1m: 1700, ts: T0 - 1_000, by: 'nexus' }, 'shares.json': { 'ai-msg': 0 } });
    expect((await b.before(60)).waitUntil).toBe(0); // 1700 + 60 ≤ 1800
    expect(await rd(path.join(dir, 'usage.json'))).toEqual({ used_1m: 1760, ts: T0 - 1_000, wt: T0, by: 'ai-msg', est: true, hdr: 1700 });
    expect((await b.before(40)).waitUntil).toBe(0); // 1760 (already holds the 60) + 40 = 1800, not 1860
    expect((await b.before(1)).waitUntil).toBeGreaterThan(T0);
    at(T0 + 1_000);
    await b.after(200, 1850, '', null, T0); // a bigger header: the IP had more than the estimate
    expect(await rd(path.join(dir, 'usage.json'))).toEqual({ used_1m: 1850, ts: T0 + 1_000, wt: T0 + 1_000, by: 'ai-msg', est: false, hdr: 1850 });
    expect((await readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });
  it('answers out of order: a late, smaller header of the same minute does not lower usage.json; one sent last minute is not written', async () => {
    const { b, dir, at } = await setup();
    at(T0 + 1_000); await b.after(200, 1750, '', null, T0);
    at(T0 + 2_000); await b.after(200, 1700, '', null, T0 - 500); // sent earlier, came back later
    expect((await rd(path.join(dir, 'usage.json'))).used_1m).toBe(1750);
    at(Math.floor(T0 / 60_000) * 60_000 + 60_500); // 0.5 s into the next minute
    await b.after(200, 2100, '', null, Math.floor(T0 / 60_000) * 60_000 + 59_800); // sent at :59.8 → the old minute's header
    expect((await rd(path.join(dir, 'usage.json'))).used_1m).toBe(1750);
  });
  it('two processes on one folder (real flock): the second sees the first\'s reservation; MSG\'s weight across processes comes from NEXUS\'s ledger', async () => {
    const dir = await tmp(), legacy = path.join(dir, 'none.json');
    await writeFile(path.join(dir, 'usage.json'), JSON.stringify({ used_1m: 1500, ts: T0 - 1_000, by: 'nexus' }));
    await writeFile(path.join(dir, 'shares.json'), JSON.stringify({ 'ai-msg': 300 }));
    const p1 = createIpBudget({ dir, legacyBanFile: legacy, now: () => T0 });
    const p2 = createIpBudget({ dir, legacyBanFile: legacy, now: () => T0 });
    const [a, c] = await Promise.all([p1.before(200), p2.before(200)]);
    expect([a.waitUntil, c.waitUntil]).toEqual([0, 0]);
    expect((await rd(path.join(dir, 'usage.json'))).used_1m).toBe(1900); // both, not one lost
    await writeFile(path.join(dir, 'ledger.json'), JSON.stringify({ minute: Math.floor(T0 / 60_000), own: { 'ai-msg': 400 } }));
    const v = await p1.before(10); // 1910 > 1800 and MSG's 400 (both processes) > 300
    expect(v.reason).toMatch(/own 400\/300/);
  });
  it('a cooldown written while waiting for the lock stops the call (re-read under the lock)', async () => {
    const dir = await tmp();
    const lockThenBan: LockFn = async () => { await writeFile(path.join(dir, 'cooldown.json'), JSON.stringify({ until: T0 + 30_000, reason: 'nexus 429' })); return () => {}; };
    const b = createIpBudget({ dir, legacyBanFile: path.join(dir, 'none.json'), now: () => T0, lock: lockThenBan });
    expect(await b.before(5)).toEqual({ waitUntil: T0 + 30_000, reason: 'cooldown' });
  });
  it('cooldown.json (anyone\'s) and the old sr-ban-until.json both stop the call until their end', async () => {
    const a = await setup({ 'cooldown.json': { until: T0 + 90_000, reason: 'nexus 429' } });
    expect(await a.b.before(1)).toEqual({ waitUntil: T0 + 90_000, reason: 'cooldown' });
    const l = await setup({ legacy: { until: (T0 + 30_000) / 1000, code: 429 } });
    expect((await l.b.before(1)).waitUntil).toBe(T0 + 30_000);
    l.at(T0 + 31_000);
    expect((await l.b.before(1)).waitUntil).toBe(0);
  });
  it('a 429 / 418 writes cooldown.json for everyone: Binance\'s ban end, else Retry-After, else 2 min; never shortened', async () => {
    const { b, dir } = await setup();
    await b.after(429, 2390, '', 45);
    expect(await rd(path.join(dir, 'cooldown.json'))).toEqual({ until: T0 + 45_000, reason: 'ai-msg HTTP 429' });
    await b.after(418, null, '{"code":-1003,"msg":"Way too much request weight used; IP banned until 1794752000000."}');
    expect((await rd(path.join(dir, 'cooldown.json'))).until).toBe(1794752005000);
    await b.after(429, null); // a shorter one does not shorten it
    expect((await rd(path.join(dir, 'cooldown.json'))).until).toBe(1794752005000);
    expect(b.cooldownUntil()).toBe(1794752005000);
    const c = await setup();
    await c.b.after(429, null);
    expect((await rd(path.join(c.dir, 'cooldown.json'))).until).toBe(T0 + COOLDOWN_DEFAULT_MS);
  });
  it('peek (the BTC 4h reader, 2026-11-18): this minute\'s used and the cooldown end, read only — no file written, nothing reserved', async () => {
    const { dir, b, at } = await setup({ 'usage.json': { used_1m: 1801, ts: T0 - 5_000, by: 'nexus' }, 'cooldown.json': { until: T0 + 60_000, reason: 'nexus HTTP 429' } });
    const before = Object.fromEntries(await Promise.all((await readdir(dir)).sort().map(async (n) => [n, await readFile(path.join(dir, n), 'utf8')])));
    expect(await b.peek()).toEqual({ used: 1801, cooldownUntil: T0 + 60_000 });
    at(T0 + 60_000); // the next minute, the cooldown over: last minute's usage counts 0
    expect(await b.peek()).toEqual({ used: 0, cooldownUntil: 0 });
    const after = Object.fromEntries(await Promise.all((await readdir(dir)).sort().map(async (n) => [n, await readFile(path.join(dir, n), 'utf8')])));
    expect(after).toEqual(before);
  });
  it('flock: a second holder waits until the first lets go (the kernel lock NEXUS takes too)', async () => {
    if (spawnSync('which', ['flock']).status !== 0) return;
    const dir = await tmp(), f = path.join(dir, 'lock');
    const r1 = await flockFile(f);
    let got = false;
    const p2 = flockFile(f).then((r) => { got = true; return r; });
    await new Promise((r) => setTimeout(r, 300));
    expect(got).toBe(false);
    r1();
    (await p2)();
    expect(got).toBe(true);
  });
});

describe('공용 IP 예산 — in the pool (this box\'s IP only)', () => {
  const HOSTS: HostCfg[] = [{ id: 'aws', socks: { host: '127.0.0.1', port: 18081 } }, { id: 'linux', socks: null }];
  const KL = 'https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=5m&limit=12';
  const mk = (answer: (host: string) => { status: number; headers?: Record<string, string>; text?: string }) => {
    const calls: string[] = [];
    const get: RawGet = async (u, socks) => {
      const host = socks ? 'aws' : 'linux'; calls.push(`${host} ${u.pathname}`);
      const r = answer(host), h = r.headers ?? {};
      return { status: r.status, text: r.text ?? '[]', header: (n) => h[n.toLowerCase()] ?? null };
    };
    return { get, calls };
  };
  it('a shared cooldown keeps linux off (and the account reads: backoffOf), the remote host still serves', async () => {
    const { b } = await setup({ 'cooldown.json': { until: T0 + 120_000, reason: 'nexus 418' } });
    const { get, calls } = mk(() => ({ status: 200 }));
    const pool = createBinancePool({ hosts: HOSTS, get, now: () => T0, budget: b, remoteCap: 0 });
    await expect(pool.getJson(KL)).rejects.toThrow(/every host limited/);
    expect(calls).toEqual([]);
    expect(pool.backoffOf('linux')).toBe(T0 + 120_000);
    const pool2 = createBinancePool({ hosts: HOSTS, get, now: () => T0, budget: b });
    await pool2.getJson(KL);
    expect(calls).toEqual(['aws /fapi/v1/klines']);
  });
  it('linux: the header goes to usage.json; a 429 there becomes cooldown.json; a 429 on a remote IP does not', async () => {
    const { b, dir } = await setup();
    const { get } = mk((host): { status: number; headers: Record<string, string> } => (host === 'aws' ? { status: 429, headers: { 'retry-after': '500' } } : { status: 429, headers: { 'x-mbx-used-weight-1m': '2401', 'retry-after': '50' } }));
    const pool = createBinancePool({ hosts: HOSTS, get, now: () => T0, budget: b });
    await expect(pool.getJson(KL)).rejects.toThrow();
    expect(await rd(path.join(dir, 'usage.json'))).toMatchObject({ used_1m: 2401, by: 'ai-msg' });
    expect(await rd(path.join(dir, 'cooldown.json'))).toEqual({ until: T0 + 50_000, reason: 'ai-msg HTTP 429' });
  });
  it('the account reads\' answers (noteLinux) reach the shared files too', async () => {
    const { b, dir } = await setup();
    const pool = createBinancePool({ hosts: HOSTS, get: mk(() => ({ status: 200 })).get, now: () => T0, budget: b });
    pool.noteLinux(200, 777);
    await new Promise((r) => setTimeout(r, 50));
    expect((await rd(path.join(dir, 'usage.json'))).used_1m).toBe(777);
  });
  it(`cache first: identical calls share one answer; history with a past endTime is kept; over ${IP_CAP_1M} with the share used, linux waits`, async () => {
    const { b, at } = await setup({ 'usage.json': { used_1m: 1800, ts: T0, by: 'nexus' }, 'shares.json': { 'ai-msg': 0 } });
    const { get, calls } = mk(() => ({ status: 200, headers: { 'x-mbx-used-weight-1m': '10' } }));
    let t = T0;
    const pool = createBinancePool({ hosts: [{ id: 'linux', socks: null }], get, now: () => t, budget: b, cacheTtlMs: 2_000 });
    await expect(pool.getJson(KL)).rejects.toThrow(/every host limited/); // 1800 + 1 > 1800, own 0 + 1 > 0
    expect(calls).toEqual([]);
    t = T0 + 60_000; at(t); // the next minute: usage.json is last minute's
    const H = `https://fapi.binance.com/fapi/v1/fundingRate?symbol=X&startTime=1&endTime=${T0 - 3_600_000}`;
    await Promise.all([pool.getJson(KL), pool.getJson(KL)]);
    await pool.getJson(H);
    t += 10 * 60_000; at(t);
    await pool.getJson(H); await pool.getJson(KL);
    expect(calls).toEqual(['linux /fapi/v1/klines', 'linux /fapi/v1/fundingRate', 'linux /fapi/v1/klines']);
  });
});

describe('scripts: one door', () => {
  it('through the server relay when it answers; a relay 429 is BinanceLimited (the script stops)', async () => {
    const asked: string[] = [];
    const f = async (u: string) => {
      asked.push(u);
      const status = u.endsWith('/health') ? 200 : u.includes('BAD') ? 429 : 200;
      return { status, headers: { get: (n: string) => (n === 'retry-after' ? '9' : null) }, text: async () => '{"ok":1}' };
    };
    const s = await scriptBinance({ relayPort: 9999, fetch: f });
    expect(s.via).toBe('relay');
    expect(await s.getJson('https://fapi.binance.com/fapi/v1/time')).toEqual({ ok: 1 });
    await expect(s.getJson('https://fapi.binance.com/fapi/v1/klines?symbol=BAD')).rejects.toBeInstanceOf(BinanceLimited);
    expect(asked).toEqual(['http://127.0.0.1:9999/health', 'http://127.0.0.1:9999/fapi/v1/time', 'http://127.0.0.1:9999/fapi/v1/klines?symbol=BAD']);
    expect(s.calls()).toBe(2);
  });
  it('no relay: its own pool (with the shared budget); a busy pool is BinanceLimited', async () => {
    const { b } = await setup({ 'cooldown.json': { until: Date.now() + 60_000, reason: 'x' } });
    const f = async () => { throw new Error('ECONNREFUSED'); };
    const s = await scriptBinance({ relayPort: 9999, fetch: f, pool: () => createBinancePool({ hosts: [{ id: 'linux', socks: null }], get: async () => { throw new Error('no network in tests'); }, budget: b }) });
    expect(s.via).toBe('pool');
    await expect(s.getJson('https://fapi.binance.com/fapi/v1/time')).rejects.toBeInstanceOf(BinanceLimited);
  });
});

describe('scripts: --no-linux', () => {
  it('skips the relay and never builds a linux host', async () => {
    let asked = 0;
    const s = await scriptBinance({ noLinux: true, fetch: async () => { asked++; throw new Error('x'); } });
    expect(s.via).toBe('pool');
    expect(asked).toBe(0);
  });
});
