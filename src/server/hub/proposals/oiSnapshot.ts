/**
 * Open interest + funding recorded on a proposal at the moment it is made (point-in-time, no lookahead).
 * Pure: it takes the raw Binance `openInterestHist?period=5m` rows (public GET, no key) fetched at proposal time and keeps
 * only samples stamped at or before `now`. A change over 1h/4h/24h compares the newest sample with the newest sample at or
 * before (newest − window); a value that cannot be known at that moment is `null` and `why` says so — it is never filled in
 * later and never guessed (no 0, no estimate).
 */
import type { OiAtProposal } from '../../../shared/proposal-types';

export const OI_PERIOD_MS = 300_000;
/** The newest OI sample may lag the proposal by at most this much, else the OI value is reported unknown. */
export const OI_MAX_STALE_MS = 15 * 60_000;
/** A window's reference sample may sit at most this far before the exact target. */
export const OI_REF_TOLERANCE_MS = 2 * OI_PERIOD_MS;
/** Funding read from premiumIndex may be at most this old. */
export const FUNDING_MAX_STALE_MS = 10 * 60_000;
/** 24h of 5m rows plus margin (Binance allows up to 500). */
export const OI_HIST_LIMIT = 300;
const WINDOWS = [['chg1h', '1h', 3_600_000], ['chg4h', '4h', 4 * 3_600_000], ['chg24h', '24h', 24 * 3_600_000]] as const;

const fmtMin = (ms: number): string => `${Math.round(ms / 60_000)}분`;

export function oiSnapshot(raw: unknown, o: { now: number; funding: number | null; fundingAt: number | null; error?: string | null }): OiAtProposal {
  const why: OiAtProposal['why'] = {};
  const out: OiAtProposal = { at: o.now, asOf: null, value: null, chg1h: null, chg4h: null, chg24h: null, funding: null, fundingAt: o.fundingAt, why };

  // funding: premiumIndex lastFundingRate known at this moment
  if (o.funding === null || !Number.isFinite(o.funding) || o.fundingAt === null) why.funding = 'premiumIndex 값 없음';
  else if (o.now - o.fundingAt > FUNDING_MAX_STALE_MS) why.funding = `premiumIndex ${fmtMin(o.now - o.fundingAt)} 지남`;
  else out.funding = o.funding;

  const rows: { t: number; v: number }[] = [];
  if (Array.isArray(raw)) {
    for (const r of raw as { sumOpenInterestValue?: unknown; timestamp?: unknown }[]) {
      const t = Number(r?.timestamp), v = Number(r?.sumOpenInterestValue);
      if (Number.isFinite(t) && Number.isFinite(v) && v > 0 && t <= o.now) rows.push({ t, v }); // t > now would be the future
    }
    rows.sort((a, b) => a.t - b.t);
  }
  if (!rows.length) {
    const reason = o.error ? `OI 조회 실패: ${o.error.slice(0, 80)}` : 'OI 표본 없음';
    why.value = reason; for (const [k, label] of WINDOWS) why[k] = `${label} ${reason}`;
    return out;
  }
  const base = rows[rows.length - 1]!;
  out.asOf = base.t;
  if (o.now - base.t > OI_MAX_STALE_MS) {
    why.value = `최신 OI 표본이 ${fmtMin(o.now - base.t)} 전`;
    for (const [k, label] of WINDOWS) why[k] = `${label} 기준 표본이 오래됨`;
    return out;
  }
  out.value = base.v;
  for (const [k, label, ms] of WINDOWS) {
    const target = base.t - ms;
    let ref: { t: number; v: number } | null = null;
    for (const r of rows) { if (r.t <= target) ref = r; else break; }
    if (!ref) why[k] = `${label} 전 표본 없음`;
    else if (target - ref.t > OI_REF_TOLERANCE_MS) why[k] = `${label} 전 표본이 ${fmtMin(target - ref.t)} 어긋남`;
    else out[k] = base.v / ref.v - 1;
  }
  return out;
}
