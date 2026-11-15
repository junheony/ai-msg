/**
 * Binance for MSG's hand-run scripts (close-compare, fdv-verify, …): the same one door the server uses. Through the
 * server's loopback relay when it answers (so the script's weight lands in the same pool, the same hosts and the same
 * shared IP budget), else a pool of the script's own with the shared budget (hub/ipBudget.ts) for this box's IP.
 * A 418 / 429 from the relay means every host is limited: `BinanceLimited`, and the script stops.
 */
import { createBinancePool, FAPI_HOST, hostsFromEnv, PoolBusyError, RELAY_PORT_DEFAULT, type BinancePool } from './binancePool';
import { createIpBudget } from './ipBudget';

export class BinanceLimited extends Error {
  constructor(public status: number, public until: number | null) { super(`binance limited: HTTP ${status}`); this.name = 'BinanceLimited'; }
}
export interface ScriptBinance { via: 'relay' | 'pool'; getJson(url: string, timeoutMs?: number): Promise<unknown>; calls(): number }
type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ status: number; headers: { get(n: string): string | null }; text(): Promise<string> }>;

/**
 * `noLinux`: never from this box's IP — the script's own pool over the remote hosts only (for a run while the server's
 * relay is still an older build without the shared budget).
 */
export async function scriptBinance(o: { relayPort?: number; fetch?: Fetch; pool?: () => BinancePool; noLinux?: boolean } = {}): Promise<ScriptBinance> {
  const port = o.noLinux ? 0 : o.relayPort ?? Number(process.env.MSG_BINANCE_RELAY_PORT ?? RELAY_PORT_DEFAULT);
  const f: Fetch = o.fetch ?? ((u, init) => fetch(u, init));
  let n = 0;
  const relay = port > 0 && await f(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.status === 200, () => false);
  if (relay) return {
    via: 'relay', calls: () => n,
    async getJson(url, timeoutMs = 30_000) {
      const u = new URL(url);
      if (u.hostname !== FAPI_HOST) throw new Error('script binance: fapi only');
      n++;
      const r = await f(`http://127.0.0.1:${port}${u.pathname}${u.search}`, { signal: AbortSignal.timeout(timeoutMs) });
      const text = await r.text();
      if (r.status === 418 || r.status === 429) { const ra = Number(r.headers.get('retry-after') ?? NaN); throw new BinanceLimited(r.status, Number.isFinite(ra) ? Date.now() + ra * 1000 : null); }
      if (r.status !== 200) throw new Error(`HTTP ${r.status} ${text.slice(0, 200)}`);
      return JSON.parse(text) as unknown;
    },
  };
  const hosts = hostsFromEnv(process.env.MSG_BINANCE_EGRESS).filter((h) => !o.noLinux || h.id !== 'linux');
  const pool = o.pool?.() ?? createBinancePool({ hosts, budget: createIpBudget() });
  return {
    via: 'pool', calls: () => n,
    async getJson(url, timeoutMs) {
      n++;
      try { return await pool.getJson(url, timeoutMs); }
      catch (e) { if (e instanceof PoolBusyError) throw new BinanceLimited(429, e.until); throw e; }
    },
  };
}
