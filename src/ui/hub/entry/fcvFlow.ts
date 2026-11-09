/**
 * What the lab FCV feed says about flow and zones, corrected for the two ways it lied on ELSAUSDT 4H (2026-11-10): the feed
 * calls 정배열 from the averages' stack and slopes alone, so a dump below a VWMA that a pump had just lifted stayed 정배열;
 * and 지지★ only looks at the 300-bar zones, so a price under every one of them showed none. Same rules as the lab page's
 * chart_vp_v1.js `fixFcv` (the lab's python is untouched — its gateway does not get restarted for this).
 */
export interface FcvFlowZone { row?: number; bot: number; top: number; side: string; near: boolean; poc: boolean; share: number; src?: string }
export interface FcvFlowLabel { t: number; i?: number; state: number }
export interface FcvFlowFeed {
  bars: readonly (readonly number[])[]; vwma: readonly (number | null)[]; flow: number[]; forming: boolean;
  vp?: { bot: number; step: number; rows: readonly number[] }; va?: { vah: number | null; val: number | null } | null;
  zones: FcvFlowZone[]; channels?: { dn: number | null };
  flow_labels?: FcvFlowLabel[]; markers?: { t: number; kind: string; lvl?: number }[]; params?: Record<string, number>;
  table?: { flow?: number; last?: number | null; sup?: FcvFlowZone | null; res?: FcvFlowZone | null; sig?: { name: string; ago: number; dir: number; t: number; stale?: boolean } | null } | null;
}

export const FLOW_KO: Record<number, string> = { 1: '정배열 ↑', [-1]: '역배열 ↓', 0: '전환' };
const SUPPORT_RELAX = 0.08, SIG_MAX_AGE = 20;

/** A flow only counts while the close agrees with it: below the VWMA is not an uptrend whatever the averages' slopes say. */
export function effectiveFlow(flow: readonly number[], closes: readonly number[], vwma: readonly (number | null)[]): number[] {
  return flow.map((f, i) => {
    const v = vwma[i], c = closes[i];
    if (v === null || v === undefined || c === undefined) return f;
    if (f === 1 && c < v) return 0;
    if (f === -1 && c > v) return 0;
    return f;
  });
}

/** Labels where the corrected flow changes, closed bars only, at most one per `gap` bars (the feed's own spacing). */
export function flowLabels(flow: readonly number[], times: readonly number[], lastClosed: number, gap: number): FcvFlowLabel[] {
  const out: FcvFlowLabel[] = [];
  let last: number | null = null;
  for (let i = 1; i <= lastClosed; i++) {
    if (flow[i] !== flow[i - 1] && (last === null || i - last >= gap)) { out.push({ t: times[i]!, i, state: flow[i]! }); last = i; }
  }
  // spacing hides flicker, never the current state: the newest label must say what the flow is now
  if (out.length && out[out.length - 1]!.state !== flow[lastClosed]) {
    let i = lastClosed;
    while (i > 0 && flow[i - 1] === flow[lastClosed]) i--;
    out.push({ t: times[i]!, i, state: flow[lastClosed]! });
  }
  return out;
}

/** The nearest level below `last` that is really a level: a thinner profile peak or the value-area low, else the channel floor. */
export function nearestSupportBelow(d: Pick<FcvFlowFeed, 'vp' | 'va' | 'channels'>, last: number): FcvFlowZone | null {
  const thin = (v: number, src: string): FcvFlowZone => ({ bot: v * 0.999, top: v * 1.001, side: 'sup', near: true, poc: false, share: 0, src });
  let peak: FcvFlowZone | null = null;
  if (d.vp && d.vp.step > 0) {
    const { rows, bot, step } = d.vp, max = Math.max(...rows);
    for (let r = rows.length - 1; r >= 0 && !peak; r--) {
      if (bot + step * (r + 1) > last) continue;
      const v = rows[r]!;
      if (v >= max * SUPPORT_RELAX && v >= (rows[r - 1] ?? 0) && v >= (rows[r + 1] ?? 0)) peak = { row: r, bot: bot + step * r, top: bot + step * (r + 1), side: 'sup', near: true, poc: false, share: 0, src: 'peak' };
    }
  }
  const val = typeof d.va?.val === 'number' && d.va.val < last ? thin(d.va.val, 'VAL') : null;
  // whichever of the two is really nearest: a thin peak far below must not hide the value-area edge right under the price
  if (peak && val) return val.top > peak.top ? val : peak;
  if (peak || val) return peak ?? val;
  return typeof d.channels?.dn === 'number' && d.channels.dn < last ? thin(d.channels.dn, 'channel') : null;
}

/** Applies the corrections in place, once. The zones' own side already follows the price (a POC above it is resistance). */
export function fixFcv<T extends FcvFlowFeed>(d: T): T {
  const m = d as T & { _flowFixed?: boolean };
  if (m._flowFixed || !d.flow || !d.vwma) return d;
  m._flowFixed = true;
  const closes = d.bars.map((b) => b[4]!), times = d.bars.map((b) => b[0]!);
  const fixed = effectiveFlow(d.flow, closes, d.vwma);
  d.flow = fixed;
  const lastClosed = d.forming ? d.bars.length - 2 : d.bars.length - 1;
  d.flow_labels = flowLabels(fixed, times, lastClosed, d.params?.flow_gap ?? 8);
  // 매물대 지지/저항 marks only count in a matching flow, and that flow was the wrong one
  if (d.markers) {
    const at = new Map(times.map((t, i) => [t, i]));
    d.markers = d.markers.filter((k) => {
      if (k.kind !== 'vp_sup' && k.kind !== 'vp_res') return true;
      const i = at.get(k.t);
      return i === undefined || fixed[i] === (k.kind === 'vp_sup' ? 1 : -1);
    });
  }
  const t = d.table;
  if (t) {
    t.flow = fixed[fixed.length - 1] ?? 0;
    const last = t.last ?? closes[closes.length - 1]!;
    if (!t.sup) {
      const s = nearestSupportBelow(d, last);
      if (s) { t.sup = s; d.zones = [...d.zones, s]; }
    }
    const sig = t.sig;
    if (sig) {
      const lvl = d.markers?.find((k) => k.t === sig.t)?.lvl;
      const gone = (d.markers ?? []).length > 0 && !(d.markers ?? []).some((k) => k.t === sig.t);
      const broken = lvl !== undefined && (sig.dir > 0 ? last < lvl : last > lvl);
      sig.stale = gone || broken || sig.ago > SIG_MAX_AGE;
    }
  }
  return d;
}
