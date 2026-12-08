/**
 * NEXUS 첫 화면 네 장 (NEXUS 봇 명세 2026-12-08): OTC 매도 감시 · 지금 할 수 있는 따리 · 놓친 기회(돈) · 감시기 건강.
 * 대시보드(127.0.0.1:3005, 허브 읽기 전용 프록시) 의 네 API 를 GET 으로만 읽어 판정만 한다. 못 읽은 것은 0 이 아니라 경보다.
 */
export type Tone = "ok" | "warn" | "bad";
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
/** dashboard seconds (or ms) → ms */
const tsMs = (v: unknown): number | null => { const n = num(v); return n === null ? null : n > 1e12 ? n : n * 1000; };

export interface WatchRow { id: string; label: string; ageMin: number | null; maxAgeMin: number | null }
export function watchRows(w: unknown): WatchRow[] | null {
  if (!isObj(w) || !Array.isArray(w.rows)) return null;
  return arr(w.rows).map((r) => ({ id: str(r.id) ?? "?", label: str(r.label) ?? str(r.id) ?? "?", ageMin: num(r.ageMin), maxAgeMin: num(r.maxAgeMin) }));
}
const stalled = (r: WatchRow): boolean => r.ageMin === null || (r.maxAgeMin !== null && r.ageMin > r.maxAgeMin);

export interface OtcCard { tone: Tone; why: string | null; n7d: number | null; lastAt: number | null; lastSym: string | null; lastUsd: number | null }
export function otcCard(otc: unknown, watchers: WatchRow[] | null, now: number): OtcCard {
  const row = watchers?.find((r) => r.id === "otc") ?? null;
  const ok = isObj(otc) && otc.ok !== false;
  const recent = ok && isObj(otc.live) ? arr(otc.live.twin_recent).filter((x) => x.spam !== true) : [];
  const times = recent.map((x) => ({ t: tsMs(x.ts), x })).filter((p): p is { t: number; x: Obj } => p.t !== null).sort((a, b) => b.t - a.t);
  const last = times[0] ?? null;
  const base = { n7d: ok ? times.filter((p) => now - p.t <= 7 * 86_400_000).length : null, lastAt: last?.t ?? null, lastSym: last ? str(last.x.sym) : null, lastUsd: last ? num(last.x.usd) : null };
  if (!ok) return { tone: "bad", why: "못 읽음", ...base };
  if (otc.stale === true) return { tone: "bad", why: "감시 멈춤", ...base };
  if (!row) return { tone: "bad", why: "감시기 못 읽음", ...base };
  if (row.ageMin === null || row.ageMin > (row.maxAgeMin ?? 30)) return { tone: "bad", why: `${row.ageMin ?? "?"}분째 멈춤`, ...base };
  return { tone: "ok", why: null, ...base };
}

export interface DdariCard { tone: Tone; why: string | null; n: number | null; top: { coin: string; net: number | null } | null }
const netOf = (x: Obj): number | null => num(x.net_pct) ?? num(x.net) ?? num(x.net_expected) ?? num(x.edible_net) ?? num(x.gap_pct) ?? num(x.gap);
export function ddariCard(d: unknown): DdariCard {
  if (!isObj(d)) return { tone: "bad", why: "못 읽음", n: null, top: null };
  const act = Array.isArray(d.actionable) ? arr(d.actionable) : null;
  const gs = isObj(d.sources) && isObj(d.sources.gap_stream) ? d.sources.gap_stream : null;
  const age = num(d.age_s);
  const best = act ? [...act].sort((a, b) => (netOf(b) ?? -Infinity) - (netOf(a) ?? -Infinity))[0] : undefined;
  const top = best ? { coin: str(best.coin) ?? str(best.sym) ?? "?", net: netOf(best) } : null;
  if (gs?.ok !== true || age === null || age >= 120) return { tone: "bad", why: "자료 끊김 · 0건 못 믿음", n: act?.length ?? null, top };
  return { tone: "ok", why: null, n: act?.length ?? 0, top };
}

export interface MissedCard { tone: Tone; why: string | null; caught: number | null; missed: number | null; worst: { coin: string; pct: number; usd: number } | null }
export function missedCard(e: unknown): MissedCard {
  const w = isObj(e) && isObj(e.windows) && isObj(e.windows["24h"]) ? e.windows["24h"] : null;
  if (!isObj(e) || e.ok === false || !w) return { tone: "bad", why: "못 읽음", caught: null, missed: null, worst: null };
  const caught = num(w.legacy_caught) ?? num(w.caught);
  const missed = num(w.legacy_missed) ?? num(w.missed);
  const size = num(e.size_usd) ?? 1000;
  const rm = arr(e.recent_missed).filter((x) => x.caught !== 1 && x.caught !== true && num(x.peak_net) !== null);
  const big = rm.sort((a, b) => num(b.peak_net)! - num(a.peak_net)!)[0];
  const worst = big ? { coin: str(big.coin) ?? "?", pct: num(big.peak_net)!, usd: Math.round((num(big.peak_net)! / 100) * size) } : null;
  return { tone: (missed ?? 0) >= 1 ? "warn" : "ok", why: null, caught, missed, worst };
}

export interface WatchCard { tone: Tone; total: number | null; stalled: WatchRow[] }
export function watchCard(rows: WatchRow[] | null): WatchCard {
  if (!rows) return { tone: "bad", total: null, stalled: [] };
  const s = rows.filter(stalled);
  return { tone: s.length ? "bad" : "ok", total: rows.length, stalled: s };
}

/** "$44만", "$398", "$1.2억" */
export function usdShort(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e8) return `$${(a / 1e8).toFixed(1)}억`;
  if (a >= 1e4) return `$${Math.round(a / 1e4).toLocaleString("ko-KR")}만`;
  return `$${Math.round(a).toLocaleString("ko-KR")}`;
}

export interface HsRow { coin: string; entry: number | null; net: number | null }
export interface HsCard { tone: Tone; why: string | null; rows: HsRow[] }
/** /api/hyunsun: the dashboard's own order, first three. A coin whose futures pair is not verified has no trade numbers → empty cells. */
export function hyunsunCard(h: unknown, now: number): HsCard {
  if (!isObj(h) || !Array.isArray(h.rows)) return { tone: "bad", why: "응답 없음", rows: [] };
  const rows = arr(h.rows).slice(0, 3).map((r): HsRow => {
    const t = isObj(r.trade) ? r.trade : null;
    const first = t ? Object.keys(t).map(Number).filter(Number.isFinite).sort((a, b) => a - b)[0] : undefined;
    const x = t && first !== undefined && isObj(t[String(first)]) ? (t[String(first)] as Obj) : null;
    return { coin: str(r.coin) ?? "?", entry: x ? num(x.entry) : null, net: x ? num(x.conv_net) : null };
  });
  const at = tsMs(h.ts);
  if (at === null) return { tone: "bad", why: "응답 없음", rows };
  const age = now - at;
  if (age > 120_000) return { tone: "warn", why: `${Math.round(age / 60_000)}분 전 값`, rows };
  return { tone: "ok", why: null, rows };
}
