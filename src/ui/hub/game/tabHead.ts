/** Helpers for tab-head rings and gauges. Every number comes from a real feed field — never a made-up rate. */

export function parseFraction(value: string | null | undefined): { n: number; d: number } | null {
  if (!value) return null;
  const m = value.trim().match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!m) return null;
  const n = Number(m[1]);
  const d = Number(m[2]);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d <= 0) return null;
  return { n, d };
}

export function fractionPct(f: { n: number; d: number } | null): number | null {
  return f ? (f.n / f.d) * 100 : null;
}

export function kpiByLabel(kpis: readonly { label: string; value: string }[] | undefined, label: string): { label: string; value: string } | null {
  return kpis?.find((k) => k.label === label) ?? null;
}

/** Combined hit rate across scored rows. Fewer than 10 samples is still returned, with `thin: true` ("표본 부족"). */
export function nexusHit(rows: readonly { hit: number | null; scored: number | null; hit_pct: number | null }[]): { pct: number | null; hit: number; scored: number; thin: boolean } {
  let hit = 0, scored = 0;
  for (const r of rows) {
    if (r.hit === null || r.scored === null) continue;
    hit += r.hit;
    scored += r.scored;
  }
  if (scored <= 0) return { pct: null, hit: 0, scored: 0, thin: false };
  return { pct: (hit / scored) * 100, hit, scored, thin: scored < 10 };
}

export type DayTone = 'ok' | 'bad' | 'mix' | 'empty';

/** A 7-day cell: empty when nothing scored that day, ok when every scored call hit, bad when none did, mix otherwise. */
export function nexusDayTone(d: { hit: number; miss: number; wait: number }): DayTone {
  if (d.hit + d.miss <= 0) return 'empty';
  if (d.miss === 0) return 'ok';
  if (d.hit === 0) return 'bad';
  return 'mix';
}

export function tgNum(v: { value: number; reason: null } | { value: null; reason: string } | undefined | null): number | null {
  return v && v.value !== null ? v.value : null;
}

/** Evidence cells for one stage: at most 12, filled up to `found`, scaled when `total` is larger. */
export function stageCellFill(found: number, total: number, cap = 12): { cells: number; filled: number } {
  const t = Math.max(0, Math.floor(total));
  const f = Math.max(0, Math.min(t, Math.floor(found)));
  if (t <= 0) return { cells: 0, filled: 0 };
  const cells = Math.min(cap, t);
  const filled = t <= cap ? f : Math.round((f / t) * cells);
  return { cells, filled };
}

export function closestYpp<T extends { score: number }>(list: T[] | null | undefined): T | null {
  return list?.length ? list.reduce((a, b) => (b.score > a.score ? b : a)) : null;
}
