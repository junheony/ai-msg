/**
 * NEXUS 홈 7일 차트(오너 2026-11-11 "글자만 빽빽하고 차트가 없다"): 날마다 검증된 신호의 채점 결과와 따리(상장 헤지) 모의 손익.
 * 읽기만 하는 두 원장:
 *  - ~/.local/state/alert_outcomes.db — 신호 카드 채점(진짜/허수/애매/대기). '검증됨' 가족(gap_verify_grades.json)만 센다.
 *  - ~/.local/state/listing_hedged.db — 따리 모의 원장. plays_correction(마크투마켓 정정, listing-sim-fix 2026-11-10)이 있으면 그 값을 쓴다.
 *    원장 값(old_net_usd)은 그대로 두고 화면 숫자만 바로잡는다 — 정정된 건은 '추정'(시가 평가), 나머지 정산은 '확인'.
 * 순수 부분(weekOf)은 테스트하고, 파일 읽기(readNexusWeek)는 1분 캐시.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { NexusWeek, NexusWeekDay } from '../../shared/hub-types';
import { loadSqlite } from '../sessions/GeminiImports';

export const WEEK_DAYS = 7;
const KST = 9 * 3600_000;
export const kstDate = (ms: number): string => new Date(ms + KST).toISOString().slice(0, 10);

export interface OutcomeRow { src: string; sent_at: number; label: string; usd1k: number | null }
export interface PlayRow { key: string; updated_ts: number; net_usd: number | null; state: string; fixed_usd: number | null; rule: string | null }

/** 신호 원천(src)이 검증된 가족(id)에 드는가: 같은 이름, `_watch` 붙은 이름, `id/…` 하위 원천. */
export const inFamily = (src: string, ids: string[]): boolean => ids.some((id) => src === id || src === `${id}_watch` || src.startsWith(`${id}/`));

/** 정정이 원장 값을 실제로 바꾼 판인가(같은 값으로 다시 쓴 줄은 '확인' 그대로). */
const changed = (p: PlayRow): boolean => p.fixed_usd !== null && Math.abs(p.fixed_usd - (p.net_usd ?? 0)) > 0.01;

export function weekOf(o: { now: number; verified: { id: string; name: string }[]; outcomes: OutcomeRow[]; plays: PlayRow[]; asof: string }): NexusWeek {
  const days: NexusWeekDay[] = [];
  for (let i = WEEK_DAYS - 1; i >= 0; i--) days.push({ d: kstDate(o.now - i * 86400_000), hit: 0, miss: 0, wait: 0, sigUsd: null, ddariUsd: null, ddariN: 0, ddariFixed: 0 });
  const at = new Map(days.map((d) => [d.d, d]));
  const ids = o.verified.map((v) => v.id);
  for (const r of o.outcomes) {
    if (!inFamily(r.src, ids)) continue;
    const d = at.get(kstDate(r.sent_at * 1000));
    if (!d) continue;
    if (r.label === '진짜') d.hit++;
    else if (r.label === '허수' || r.label === '애매') d.miss++;
    else if (r.label === '대기' || r.label === '미채점') d.wait++;
    if (typeof r.usd1k === 'number' && Number.isFinite(r.usd1k)) d.sigUsd = (d.sigUsd ?? 0) + r.usd1k;
  }
  let last: NexusWeek['ddari'] = null;
  const settled = o.plays.filter((p) => p.state === 'SETTLED' && typeof p.net_usd === 'number').sort((a, b) => a.updated_ts - b.updated_ts);
  for (const p of settled) {
    const usd = p.fixed_usd ?? p.net_usd!;
    const day = kstDate(p.updated_ts * 1000);
    const d = at.get(day);
    if (d) { d.ddariUsd = (d.ddariUsd ?? 0) + usd; d.ddariN++; if (changed(p)) d.ddariFixed++; }
  }
  const lastDay = settled.length ? kstDate(settled[settled.length - 1]!.updated_ts * 1000) : null;
  if (lastDay) {
    const ps = settled.filter((p) => kstDate(p.updated_ts * 1000) === lastDay);
    const fixed = ps.filter(changed);
    last = {
      day: lastDay, n: ps.length, fixed: fixed.length,
      usd: ps.reduce((s, p) => s + (p.fixed_usd ?? p.net_usd!), 0),
      ledgerUsd: ps.reduce((s, p) => s + p.net_usd!, 0),
      rule: fixed.find((p) => p.rule)?.rule ?? null,
    };
  }
  const sum = (f: (d: NexusWeekDay) => number | null): number | null => days.reduce<number | null>((s, d) => (f(d) === null ? s : (s ?? 0) + f(d)!), null);
  return { days, families: o.verified.map((v) => v.name), sig7: sum((d) => d.sigUsd), ddari7: sum((d) => d.ddariUsd), ddari: last, asof: o.asof };
}

/* ───────── 파일 읽기 (읽기 전용, 1분 캐시) ───────── */

let cache: { at: number; v: NexusWeek | null } | null = null;
const CACHE_MS = 60_000;

export async function readNexusWeek(now: number, grades: unknown, root = homedir()): Promise<NexusWeek | null> {
  if (cache && now - cache.at < CACHE_MS) return cache.v;
  const fams = (grades && typeof grades === 'object' && Array.isArray((grades as { families?: unknown }).families) ? (grades as { families: unknown[] }).families : []) as { id?: unknown; name?: unknown; grade?: unknown }[];
  const verified = fams.filter((f) => f.grade === '검증됨' && typeof f.id === 'string').map((f) => ({ id: f.id as string, name: typeof f.name === 'string' ? f.name : (f.id as string) }));
  const mod = await loadSqlite();
  if (!mod) { cache = { at: now, v: null }; return null; }
  const since = (now - (WEEK_DAYS + 1) * 86400_000) / 1000;
  let outcomes: OutcomeRow[] = [];
  let plays: PlayRow[] = [];
  const open = (f: string) => new mod.DatabaseSync(join(root, '.local/state', f), { readOnly: true });
  try {
    const db = open('alert_outcomes.db');
    try {
      outcomes = (db.prepare(`SELECT src, sent_at, label, net_usd_per_1k AS usd1k FROM alert_outcomes WHERE sent_at > ${Number(since)}`).all() as OutcomeRow[]).filter((r) => typeof r.src === 'string');
    } finally { db.close(); }
  } catch { outcomes = []; }
  try {
    const db = open('listing_hedged.db');
    try {
      // 정정은 가장 최근 규칙 한 줄만(같은 판에 규칙이 여러 번 돌면 마지막 것).
      plays = db.prepare(`SELECT p.key AS key, p.updated_ts AS updated_ts, p.net_usd AS net_usd, p.state AS state,
          (SELECT c.new_net_usd FROM plays_correction c WHERE c.key = p.key ORDER BY c.ts DESC LIMIT 1) AS fixed_usd,
          (SELECT c.rule_version FROM plays_correction c WHERE c.key = p.key ORDER BY c.ts DESC LIMIT 1) AS rule
        FROM plays p WHERE p.net_usd IS NOT NULL`).all() as PlayRow[];
    } finally { db.close(); }
  } catch {
    // plays_correction 이 없는 옛 원장: 정정 없이 원장 값.
    try {
      const db = open('listing_hedged.db');
      try { plays = (db.prepare('SELECT key, updated_ts, net_usd, state FROM plays WHERE net_usd IS NOT NULL').all() as PlayRow[]).map((p) => ({ ...p, fixed_usd: null, rule: null })); } finally { db.close(); }
    } catch { plays = []; }
  }
  const v = outcomes.length || plays.length ? weekOf({ now, verified, outcomes, plays, asof: new Date(now).toISOString() }) : null;
  cache = { at: now, v };
  return v;
}
