/**
 * 연구 → 트레이딩, read-only files only: the hypothesis gates (~/cblabx-lab/hypotheses/<id>/) and the entry-zone
 * candidates (~/.local/state/lab_entry_zones.jsonl, the feed's own mirror only as a fallback). Nothing here writes,
 * requests a run or restarts anything. Paths never leave the server; every string that does is scrubbed.
 *
 * Gate rules (agreed with Trading ROOM):
 *  - families[].id = the folder name; the four below, in this order.
 *  - PREREG.md decides the registration state. H3's PREREG_LIQPROXY.md + backtest_liqproxy/ is a proxy row only and
 *    never counts toward PASS.
 *  - PASS = the ALL window has n ≥ 30 and its mean-R 95% CI lower bound > 0 (the lab's own rule, RUN_ALL report).
 *  - A paper book joins 1:1 only as `hyp_<folder>`. kpb_/fcv_/zoo3_ books are legacy and are never mapped.
 */
import path from 'node:path';
import type { EntryZone, EntryZones, LabBacktest, LabDesk, LabGate, LabGateFamily, LabGateStep, ResearchFreshRow, Ver2Book } from '../../shared/hub-types';
import { SLOW_CACHE_MS, isObj, num, objs, scrub, slowCache, str, toIso, type HubDeps } from './shared';
import { feedRow, readResearchFresh } from './researchFresh';
import { readEvidenceRegistry, splitZones, type EvidenceRegistry } from './strategyEvidence';

export const HYP_DIR = 'cblabx-lab/hypotheses';
export const ZONES_FILE = '.local/state/lab_entry_zones.jsonl';
export const ZONES_MIRROR = 'cblabx-lab/entry_feed_v1/out/feed.json';
export const PASS_MIN_N = 30;
export const MAX_ZONES = 40;
const ZONES_TAIL_BYTES = 512_000;

export const FAMILIES = [
  { id: 'H1_crime_fade', short: 'H1', title: '크라임 펌프 숏 페이드 · 일간', side: 'short', runs: ['backtest/metrics.json'] },
  { id: 'H1b_crime_fade_intraday', short: 'H1b', title: '크라임 펌프 숏 페이드 · 시간봉', side: 'short', runs: ['backtest/metrics.json'] },
  { id: 'H2_norm_gap', short: 'H2', title: '정규화 갭', side: 'neutral', runs: ['backtest/metrics.json', 'sim/metrics.json'] },
  { id: 'H3_smallcap_squeeze_long', short: 'H3', title: '소형캡 스퀴즈 롱', side: 'long', runs: ['backtest/metrics.json'] },
] as const;
const PROXY_RUN = 'backtest_liqproxy/metrics.json';

/** Where a zone came from, in words; `family` links it to a gate row when the source is a hypothesis' own shadow. */
export const ZONE_SOURCES: Record<string, { label: string; family: string | null }> = {
  h1_shadow: { label: 'H1 섀도우', family: 'H1_crime_fade' },
  lab_v5_sr: { label: 'SR v5 연구', family: null },
};

/* ───────── gate ───────── */

/** `**STATUS: PREREGISTERED**` / `**STATUS: PREREG_STUB**` in the first lines of PREREG.md. */
export function preregState(md: string | null): LabGateFamily['prereg'] {
  if (!md) return 'missing';
  const m = md.slice(0, 2000).match(/STATUS:\s*\**\s*([A-Z_]+)/);
  if (!m) return 'stub';
  return m[1] === 'PREREGISTERED' ? 'registered' : 'stub';
}

const KST_STAMP = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/;
/** `2026-11-06 15:59:50 UTC+09:00` / `2026-11-06 21:18:01 KST` / ISO → ISO. */
export function kstStamp(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[+-]\d{2}:\d{2}|Z)$/.test(t)) return toIso(t);
  // every writer here stamps KST ("… UTC+09:00", "… KST" or bare)
  const m = t.match(KST_STAMP);
  return m ? toIso(`${m[1]}T${m[2]!.length === 5 ? `${m[2]}:00` : m[2]}+09:00`) : null;
}

export function parseBacktest(raw: unknown, proxy: boolean): LabBacktest | null {
  if (!isObj(raw) || !isObj(raw.results) || !isObj(raw.results.variants)) return null;
  const variants = Object.entries(raw.results.variants).filter((e): e is [string, Record<string, unknown>] => isObj(e[1]));
  const all = (v: Record<string, unknown>) => (isObj(v.windows) && isObj(v.windows.ALL) ? v.windows.ALL : null);
  const ci = (a: Record<string, unknown> | null): [number, number] | null => {
    const c = a && Array.isArray(a.mean_R_ci95) ? a.mean_R_ci95 : null;
    const lo = num(c?.[0]), hi = num(c?.[1]);
    return lo === null || hi === null ? null : [lo, hi];
  };
  const pass = variants.filter(([, v]) => { const a = all(v); const n = num(a?.n); const c = ci(a); return n !== null && n >= PASS_MIN_N && c !== null && c[0] > 0; }).length;
  const baseEntry = variants.find(([k]) => /\.base$/.test(k)) ?? variants[0];
  const a = baseEntry ? all(baseEntry[1]) : null;
  return {
    at: kstStamp(raw.generated_kst), variants: variants.length, pass, proxy,
    base: baseEntry ? { variant: scrub(baseEntry[0], 40), n: num(a?.n), meanR: num(a?.mean_R), ci: ci(a), winRate: num(a?.win_rate) } : null,
  };
}

export function gateSteps(f: Pick<LabGateFamily, 'prereg' | 'backtest' | 'shadow' | 'book'>): LabGateStep[] {
  const bt = f.backtest;
  return [
    { id: 'prereg', label: '사전등록', state: f.prereg === 'registered' ? 'done' : f.prereg === 'stub' ? 'blocked' : 'todo', hint: f.prereg === 'registered' ? '확정' : f.prereg === 'stub' ? '초안 · 확정 전' : '없음' },
    { id: 'backtest', label: '백테스트', state: bt ? 'done' : 'todo', hint: bt ? `${bt.variants}개 변형` : f.prereg === 'registered' ? '결과 없음' : '사전등록 확정 후' },
    { id: 'pass', label: '통과', state: !bt ? 'todo' : bt.pass > 0 ? 'done' : 'blocked', hint: bt ? `${bt.pass}/${bt.variants}` : '없음' },
    { id: 'shadow', label: '섀도우', state: f.shadow ? (f.shadow.ok ? 'active' : 'blocked') : 'todo', hint: f.shadow ? (f.shadow.ok ? `기록 중${f.shadow.open === null ? '' : ` · 열린 ${f.shadow.open}`}` : '멈춤') : '없음' },
    { id: 'book', label: '페이퍼 북', state: f.book ? 'active' : 'todo', hint: f.book ? '연결됨' : '없음' },
  ];
}

async function readJson(deps: HubDeps, file: string): Promise<unknown> {
  try { const t = await deps.readText(file); return t ? (JSON.parse(t) as unknown) : null; } catch { return null; }
}

/** Everything that does not depend on the paper engine (the book join is applied per poll in `joinBooks`). */
export async function readGate(deps: HubDeps): Promise<LabGate> {
  const root = path.join(deps.home, HYP_DIR);
  const families = await Promise.all(FAMILIES.map(async (f): Promise<LabGateFamily> => {
    const dir = path.join(root, f.id);
    const [prereg, proxyRaw, scan, ...runs] = await Promise.all([
      deps.readText(path.join(dir, 'PREREG.md')).catch(() => null),
      readJson(deps, path.join(dir, PROXY_RUN)),
      readJson(deps, path.join(dir, 'paper_shadow', 'last_scan.json')),
      ...f.runs.map((r) => readJson(deps, path.join(dir, r))),
    ]);
    const state = preregState(prereg);
    // A stub PREREG has no real backtest by definition: a run found next to one is not shown as the gate's result.
    const backtest = state === 'registered' ? runs.map((r) => parseBacktest(r, false)).find((b) => b !== null) ?? null : null;
    const proxy = parseBacktest(proxyRaw, true);
    const shadow = isObj(scan) ? { ok: str(scan.status, 12) === 'OK', at: kstStamp(scan.ts_kst), open: num(scan.open_positions), entries: num(scan.triggers_entries) } : null;
    const fam = { id: f.id, short: f.short, title: f.title, side: f.side, prereg: state, backtest, proxy, shadow, book: null };
    return { ...fam, steps: gateSteps(fam) };
  }));
  const counted = families.map((f) => f.backtest).filter((b): b is LabBacktest => b !== null);
  const stamps = families.flatMap((f) => [f.backtest?.at, f.proxy?.at, f.shadow?.at]).filter((v): v is string => !!v).sort();
  return { ok: families.some((f) => f.prereg !== 'missing'), families, pass: counted.reduce((s, b) => s + b.pass, 0), variants: counted.reduce((s, b) => s + b.variants, 0), at: stamps[stamps.length - 1] ?? null };
}

/** `hyp_<folder>` only, case-insensitive; legacy books never map. */
export function joinBooks(gate: LabGate, books: Ver2Book[]): LabGate {
  const ids = new Map(books.map((b) => [b.id.toLowerCase(), b.id]));
  const families = gate.families.map((f) => {
    const book = ids.get(`hyp_${f.id}`.toLowerCase()) ?? null;
    return book === f.book ? f : { ...f, book, steps: gateSteps({ ...f, book }) };
  });
  return { ...gate, families };
}

/* ───────── entry zones ───────── */

const zoneNum = (v: unknown): number | null => { const n = num(v); return n !== null && n > 0 ? n : null; };

/** One schema lab_entry_zones_v1 row (or a mirror card, which carries the same fields) → a zone; null when unusable. */
export function parseZone(r: Record<string, unknown>): EntryZone | 'not-paper' | null {
  if (str(r.mode, 12) !== 'paper') return 'not-paper';
  const id = str(r.id, 40), symbol = str(r.symbol, 40);
  const side = str(r.side, 8)?.toLowerCase();
  const band = Array.isArray(r.entry_zone) ? r.entry_zone.map(zoneNum) : [zoneNum(r.entry_lo), zoneNum(r.entry_hi)];
  const validUntil = kstStamp(r.valid_until_kst);
  if (!id || !symbol || (side !== 'long' && side !== 'short') || band[0] == null || band[1] == null || !validUntil) return null;
  const src = str(r.source, 30) ?? '';
  const known = ZONE_SOURCES[src];
  const at = kstStamp(r.ts_kst);
  return {
    id: scrub(id, 40), symbol: scrub(symbol, 30), side, entryLo: Math.min(band[0], band[1]), entryHi: Math.max(band[0], band[1]),
    stop: zoneNum(r.stop), tp1: zoneNum(r.tp1), tp2: zoneNum(r.tp2),
    invalid: scrub(r.invalid_below_or_above ?? r.invalid_if, 160) || null, validUntil,
    rationale: scrub(r.rationale, 200), source: scrub(src, 30), sourceLabel: known?.label ?? (scrub(src, 30) || '출처 미상'), family: known?.family ?? null, at,
    // a *reference* to evidence only; pass/grade/verified/accounting flags on the row are deliberately not read
    evidenceId: scrub(r.evidence_id, 80) || null, strategyId: scrub(r.strategy_id, 80) || null, configHash: scrub(r.config_hash, 128) || null,
  };
}

const NO_REGISTRY: EvidenceRegistry = { status: 'absent', records: new Map(), error: null };
const EMPTY_ZONES = (via: EntryZones['via']): EntryZones => ({ via, recommended: [], raw: [], denied: {}, evidence: { status: 'absent', records: 0 }, valid: 0, soonest: null, read: 0, expired: 0, dupes: 0, dropped: 0, at: null });

/**
 * Hide what has expired, keep the newest row per id, newest first → `raw`; then judge every unexpired zone against the
 * evidence registry → `recommended` + `denied`. With no registry (the default) every zone is denied `evidence-unavailable`.
 */
export function buildZones(rows: Record<string, unknown>[], via: EntryZones['via'], nowMs: number, reg: EvidenceRegistry = NO_REGISTRY): EntryZones {
  const byId = new Map<string, EntryZone>();
  let expired = 0, dupes = 0, dropped = 0;
  for (const r of rows) {
    const z = parseZone(r);
    if (z === null || z === 'not-paper') { dropped++; continue; }
    if (Date.parse(z.validUntil) <= nowMs) { expired++; continue; }
    const prev = byId.get(z.id);
    if (prev) { dupes++; if ((z.at ?? '') < (prev.at ?? '')) continue; }
    byId.set(z.id, z);
  }
  const zones = [...byId.values()].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '') || a.validUntil.localeCompare(b.validUntil));
  const stamps = zones.map((z) => z.at).filter((v): v is string => !!v).sort();
  const soonest = zones.reduce<string | null>((m, z) => (m === null || Date.parse(z.validUntil) < Date.parse(m) ? z.validUntil : m), null);
  const { recommended, denied } = splitZones(zones, reg, nowMs);
  const evidence = { status: reg.status, records: reg.records.size };
  return { via, recommended, raw: zones.slice(0, MAX_ZONES), denied, evidence, valid: zones.length, soonest, read: rows.length, expired, dupes, dropped, at: stamps[stamps.length - 1] ?? null };
}

export function parseJsonl(text: string | null, tail: boolean): Record<string, unknown>[] {
  if (!text) return [];
  const lines = text.split('\n');
  // a tail read starts mid-line: the first piece is not a row
  if (tail && text.length >= ZONES_TAIL_BYTES) lines.shift();
  const out: Record<string, unknown>[] = [];
  for (const l of lines) { if (!l.trim()) continue; try { const j: unknown = JSON.parse(l); if (isObj(j)) out.push(j); } catch { /* a torn line */ } }
  return out;
}

export async function readZones(deps: HubDeps): Promise<EntryZones> {
  const now = deps.now();
  const [rows, reg] = await Promise.all([
    deps.readTail(path.join(deps.home, ZONES_FILE), ZONES_TAIL_BYTES).catch(() => null).then((t) => parseJsonl(t, true)),
    readEvidenceRegistry(deps),
  ]);
  if (rows.length > 0) return buildZones(rows, 'state', now, reg);
  const mirror = await readJson(deps, path.join(deps.home, ZONES_MIRROR));
  const cards = isObj(mirror) ? objs(mirror.cards) : [];
  return cards.length > 0 ? buildZones(cards, 'mirror', now, reg) : { ...EMPTY_ZONES('none'), evidence: { status: reg.status, records: reg.records.size } };
}

/* ───────── collector ───────── */

const gateByDeps = new WeakMap<HubDeps, () => Promise<{ value: LabGate | null }>>();
const freshByDeps = new WeakMap<HubDeps, () => Promise<{ value: ResearchFreshRow[] | null }>>();
const EMPTY_GATE: LabGate = { ok: false, families: [], pass: 0, variants: 0, at: null };

/** The gate files change a few times a day: read them once a minute. Zones expire by the hour: read every poll. */
export async function collectLabDesk(deps: HubDeps, books: Ver2Book[]): Promise<LabDesk> {
  let g = gateByDeps.get(deps);
  if (!g) { g = slowCache(SLOW_CACHE_MS.ver2, () => readGate(deps), deps.now); gateByDeps.set(deps, g); }
  let f = freshByDeps.get(deps);
  if (!f) { f = slowCache(SLOW_CACHE_MS.ver2, () => readResearchFresh(deps), deps.now); freshByDeps.set(deps, f); }
  const [gate, zones, reports] = await Promise.all([g().then((r) => r.value ?? EMPTY_GATE, () => EMPTY_GATE), readZones(deps), f().then((r) => r.value ?? [], () => [])]);
  const now = deps.now();
  const fresh = [
    feedRow('gate', '가설 게이트 H1–H3', `백테스트 통과 ${gate.pass}/${gate.variants}`, gate.at, now),
    feedRow('zones', '좋은자리 후보 피드', `유효 ${zones.valid} · 추천 ${zones.recommended.length} (증거 없으면 0)`, zones.at, now),
    ...reports,
  ];
  return { gate: joinBooks(gate, books), zones, fresh };
}
