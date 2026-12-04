/**
 * The 타점 view's reads — all GET, all through MSG's own server: frozen setups and prior-cycle profiles from the hub
 * (`/api/hub/entry`, hub/entryPlan.ts), the lab gateway's chart feeds via the protected `/lab` relay (labEmbed.ts checks
 * every path), and the SR snapshot through the SR panel's own api. Nothing is posted anywhere.
 */
import type { CycleResponse } from '../../../shared/entry-plan';
import type { PaperbookResponse } from '../../../shared/paperbook';
import type { ProposalsResponse } from '../../../shared/proposal-types';
import type { FusionRanking } from '../../../shared/fusion-ranking';
import type { EventRanking } from '../../../shared/event-proposals';
import type { EntriesResponse, EntryTf, FcvResponse, WvpResponse } from './entryModel';

export interface EntryApi {
  /** MSG's frozen setups over the crime-watch universe (hub/entryPlan.ts), or exactly `symbols` when given (a coin off that list). */
  entries(symbols?: readonly string[]): Promise<EntriesResponse>;
  /** The chart feed for one coin at a TF: bars, VWMA 100, the TF's EMA 200, volume-profile zones, value area. */
  fcv(symbol: string, tf: EntryTf): Promise<FcvResponse>;
  /** Daily profile over ~2 years: the heaviest weekly bands (optional layer). */
  wvp(symbol: string): Promise<WvpResponse>;
  /** The coin's prior pump-and-top cycle profile on 4h (cached a day server-side). */
  cycle(symbol: string): Promise<CycleResponse>;
  /** 실시간 제안 (hub/proposals): conditional, frozen-at-creation, auto-scored. Optional so a view without it still renders. */
  proposals?(): Promise<ProposalsResponse>;
  /** 모의장부 v2 (hub/paperbook.ts): the corrected cards' paper results, live and replay apart. Optional like proposals. */
  paper?(): Promise<PaperbookResponse>;
  /** 융합 제안 랭킹 (tr-fusion ranking.json, paper only). Optional like proposals. */
  fusion?(): Promise<FusionRanking>;
  /** 이벤트 제안 (tr-fusion events.json, paper only). 점수는 tr-fusion 이 계산한 값 그대로. Optional like proposals. */
  events?(): Promise<EventRanking>;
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
  entries: (symbols) => getJson<EntriesResponse>(`/api/hub/entry${symbols?.length ? `?symbols=${symbols.map((s) => sym(s)).join(',')}` : ''}`),
  fcv: (symbol, tf) => getJson<FcvResponse>(`/lab/api/fcv?symbol=${sym(symbol)}&tf=${tf}`),
  wvp: (symbol) => getJson<WvpResponse>(`/lab/api/wvp?symbol=${sym(symbol)}`),
  cycle: (symbol) => getJson<CycleResponse>(`/api/hub/entry/cycle?symbol=${sym(symbol)}`),
  proposals: () => getJson<ProposalsResponse>('/api/hub/entry/proposals'),
  paper: () => getJson<PaperbookResponse>('/api/hub/entry/paper'),
  fusion: () => getJson<FusionRanking>('/api/hub/entry/fusion'),
  events: () => getJson<EventRanking>('/api/hub/entry/events'),
};
