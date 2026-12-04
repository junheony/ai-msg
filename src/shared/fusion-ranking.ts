/**
 * 융합 제안 랭킹 (tr-fusion, paper only) — `~/.local/state/ai-msg/fusion/ranking.json` (schema tr_fusion_ranking_v1), written
 * every 15 minutes by the tr-fusion loop outside MSG. Pure parsing shared by the server (reads the file) and the panel.
 * Every number is an estimate from the loop's own walk-forward calibration; nothing here places or suggests an order.
 */
export interface FusionRow {
  rank: number; coin: string; dir: 'LONG' | 'SHORT'; setup: string; status: string;
  score: number | null; evLo: number | null; pWin: number | null; rr1: number | null; rr2: number | null;
  kelly: number | null; riskUsd: number | null; entry: number | null; stop: number | null; t1: number | null; t2: number | null;
  ageMin: number; validUntil: string | null; createdKst: string | null; ownerLevel: boolean; validated: boolean; why: string[];
}
export interface FusionRanking {
  state: 'ready' | 'missing' | 'stale'; at: number | null; atKst: string | null; nav: number | null; navStart: number | null;
  openRiskPct: number | null; watchCount: number; rows: FusionRow[];
}
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown, max = 60): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
export const FUSION_STALE_MS = 2 * 3_600_000;
export const EMPTY_FUSION: FusionRanking = { state: 'missing', at: null, atKst: null, nav: null, navStart: null, openRiskPct: null, watchCount: 0, rows: [] };

export function parseFusionRanking(raw: unknown, nowMs: number): FusionRanking {
  if (!raw || typeof raw !== 'object') return EMPTY_FUSION;
  const j = raw as Record<string, unknown>;
  if (j.schema !== 'tr_fusion_ranking_v1') return EMPTY_FUSION;
  const rows: FusionRow[] = [];
  for (const x of Array.isArray(j.rows) ? j.rows.slice(0, 50) : []) {
    if (!x || typeof x !== 'object') continue;
    const r = x as Record<string, unknown>, coin = str(r.coin, 24), dir = r.dir === 'LONG' || r.dir === 'SHORT' ? r.dir : null;
    if (!coin || !dir) continue;
    rows.push({
      rank: num(r.rank) ?? rows.length + 1, coin, dir, setup: str(r.setup, 30) ?? '', status: str(r.status, 10) ?? '',
      score: num(r.score), evLo: num(r.evLo), pWin: num(r.pWin), rr1: num(r.rr1), rr2: num(r.rr2), kelly: num(r.kelly), riskUsd: num(r.riskUsd),
      entry: num(r.entry), stop: num(r.stop), t1: num(r.t1), t2: num(r.t2), ageMin: num(r.ageMin) ?? 0, validUntil: str(r.validUntil, 30), createdKst: str(r.createdKst, 30),
      ownerLevel: r.ownerLevel === true, validated: r.validated === true,
      why: Array.isArray(r.why) ? r.why.flatMap((w) => { const s = str(w, 30); return s ? [s] : []; }).slice(0, 3) : [],
    });
  }
  rows.sort((a, b) => a.rank - b.rank);
  const at = num(j.at);
  return { state: at !== null && nowMs - at > FUSION_STALE_MS ? 'stale' : 'ready', at, atKst: str(j.atKst, 30), nav: num(j.nav), navStart: num(j.navStart), openRiskPct: num(j.openRiskPct), watchCount: num(j.watchCount) ?? 0, rows };
}
