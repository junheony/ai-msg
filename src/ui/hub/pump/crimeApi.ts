/** 운전 역분해 read: `GET /api/hub/crime-ledger` (+ `/case/<id>`): the server reads ~/job-crime-driver-ledger in place; nothing here writes. */
import type { CrimeCaseDetail, CrimeView } from '../../../shared/crime-types';

export const CRIME_POLL_MS = 30_000;
export interface CrimeApi { view(): Promise<CrimeView>; detail(id: string): Promise<CrimeCaseDetail> }
async function get<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } });
  const b = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new Error(b?.error ?? `요청 실패 (${res.status})`);
  if (!b) throw new Error('빈 응답');
  return b;
}
export const liveCrimeApi: CrimeApi = {
  view: () => get<CrimeView>('/api/hub/crime-ledger'),
  detail: (id) => get<CrimeCaseDetail>(`/api/hub/crime-ledger/case/${encodeURIComponent(id)}`),
};
