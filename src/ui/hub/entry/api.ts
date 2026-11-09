/**
 * The 타점 view's reads — all GET, all through MSG's own server: the lab gateway's finder and chart feeds via the
 * protected `/lab` relay (labEmbed.ts checks every path; `/lab/api/entries`, `/lab/api/fcv`, `/lab/api/wvp` are plain
 * segments it allows), and the SR snapshot through the SR panel's own api. Nothing is posted anywhere.
 */
import type { EntriesResponse, EntryTf, FcvResponse, WvpResponse } from './entryModel';

export interface EntryApi {
  /** The finder's cards: its default watchlist, or exactly `symbols` when given (a coin from SR / NEXUS that is not on the list). */
  entries(symbols?: readonly string[]): Promise<EntriesResponse>;
  /** The chart feed for one coin at a TF: bars, VWMA 100, the TF's EMA 200, volume-profile zones, value area. */
  fcv(symbol: string, tf: EntryTf): Promise<FcvResponse>;
  /** Daily profile over ~2 years: the heaviest weekly bands (optional layer). */
  wvp(symbol: string): Promise<WvpResponse>;
}

export const ENTRY_POLL_MS = 60_000;
const SYM_RE = /^[A-Za-z0-9]{2,20}$/;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', headers: { accept: 'application/json' } });
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new Error(body?.error ?? `요청 실패 (${res.status})`);
  if (!body) throw new Error('빈 응답');
  return body;
}
const sym = (s: string): string => { if (!SYM_RE.test(s)) throw new Error('심볼 형식 오류'); return encodeURIComponent(s.toUpperCase()); };

export const liveEntryApi: EntryApi = {
  entries: (symbols) => getJson<EntriesResponse>(`/lab/api/entries?symbols=${symbols?.length ? symbols.map((s) => sym(s)).join(',') : ''}`),
  fcv: (symbol, tf) => getJson<FcvResponse>(`/lab/api/fcv?symbol=${sym(symbol)}&tf=${tf}`),
  wvp: (symbol) => getJson<WvpResponse>(`/lab/api/wvp?symbol=${sym(symbol)}`),
};
