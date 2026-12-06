/**
 * QUANT as a work environment: dynamically discovered exchange accounts as cards (7일 순익, 어제, 상위 심볼, 수집 상태, 자본 스파크)
 * from the friends snapshot (~/.local/state, 30-min timer), the paper units as cards (systemd + fills tail + the
 * 24h A/B score of qa_dash), equity/daily charts, and the qa_dash "red tiles" grouped by reason instead of listed as a
 * wall. Paths never leave (`scrub`), `_src`/`src` records are never copied, every list is bounded.
 */
import path from 'node:path';
import type { HubAlert, HubCardItem, HubFriendCards, HubSumCheck, HubChartSeries, HubKpi, HubLevel, HubMetricValue, HubMode, HubSection, HubSource, HubState } from '../../shared/hub-types';
import { type AgentJob, agentSource, iocStanding, readAgentCards } from './quantAgents';
import { boardSection, logSections, ownerDecisions } from './quantBoard';
import { readVolmax } from './quantVolmax';
import { readQuantStatus } from './quantStatus';
import { readQuantCollect } from './quantCollect';
import { readQuantResearch } from './quantResearchCards';
import { gapValue, ownerSnapshotSections, ownerSnapshotV2 } from './quantOwnerSnapshot';
import { HAN_LIVE_TAG } from './quantHan';
import { ARCHIVE_ITEMS, FRIEND_OWNER_TAGS, FRIEND_PNL_BASIS } from './quantOwnerFacts';
import { DATA_KO, IOC_JOBS, PROCESS_KO, RESEARCH_KO, readG1, readHs, readIocJob, readStopEvidence, type G1Reading } from './quantResearch';
import { DAY_MS, HOUR_MS, HUB_TIMEOUTS, HUB_URLS, SLOW_CACHE_MS, UNIT_STATE_KO, agoFrom, arr, downMode, fmtClock, fmtDate, fmtInt, fmtKrw, fmtKst, fmtNum, isObj, kpi, latestIso, num, objs, page, scrub, sec, showUnit, slowCache, sortAlerts, str, toIso, unitInfo, type HubDeps, type UnitInfo } from './shared';
import { isAgentText, say } from '../../shared/human-text';

/* ───────── qa_dash snapshot (:8810) ───────── */

interface Tile { label: string; value: unknown; unit: string; fmt: string; status: string; note: string; reason: string }
interface Section { account: string; exchange: string; id: string; title: string; kind: string; asof: string | null; note: string; items: Tile[]; columns: { key: string; label: string; fmt: string }[]; rows: Record<string, unknown>[]; x: string[]; series: { name: string; values: (number | null)[] }[]; unit: string; body: string }
interface Account { key: string; label: string; snapshotName: string; exchange: string; collectorState: string; lastCollectedAt: string | null; hasData: boolean | null; reason: string }
interface Tab { tab: string; title: string; exchange: string; accounts: Account[]; sections: Section[] }

export function parseSnapshot(data: Record<string, unknown>): Tab[] {
  return objs(data.tabs).map((t) => ({
    tab: str(t.tab, 40) ?? '?', title: scrub(t.title, 80) || '?', exchange: scrub(t.exchange, 20),
    accounts: objs(t.accounts).slice(0, 60).flatMap((a): Account[] => {
      const key = scrub(a.key, 80);
      return key ? [{ key, label: scrub(a.label, 80) || key, snapshotName: scrub(a.snapshot_name, 80), exchange: scrub(a.exchange, 20) || scrub(t.exchange, 20), collectorState: scrub(a.collector_state, 40), lastCollectedAt: toIso(a.last_collected_at), hasData: typeof a.has_data === 'boolean' ? a.has_data : null, reason: scrub(a.reason, 300) }] : [];
    }),
    sections: objs(t.sections).map((s): Section => ({
      account: scrub(s.account, 80), exchange: scrub(s.exchange, 20), id: str(s.id, 60) ?? '?', title: scrub(s.title, 100) || '?', kind: str(s.kind, 20) ?? 'text', asof: toIso(s.asof), note: scrub(s.note, 200),
      items: objs(s.items).map((it) => ({ label: scrub(it.label, 80), value: it.value, unit: str(it.unit, 10) ?? '', fmt: str(it.fmt, 10) ?? '', status: str(it.status, 10) ?? '', note: scrub(it.note, 160), reason: scrub(it.reason, 300) })),
      columns: Array.isArray(s.columns) ? s.columns.map((c) => (isObj(c) ? { key: str(c.key, 40) ?? '', label: scrub(c.label, 40) || str(c.key, 40) || '', fmt: str(c.fmt, 10) ?? '' } : { key: String(c), label: String(c), fmt: '' })) : [],
      rows: objs(s.rows), x: Array.isArray(s.x) ? s.x.map((v) => scrub(v, 30)) : [], unit: str(s.unit, 10) ?? '',
      series: objs(s.series).map((se) => ({ name: scrub(se.name, 40), values: Array.isArray(se.values) ? se.values.map((v) => num(v)) : [] })),
      body: scrub(s.body, 1200),
    })),
  }));
}

/** A tile/cell value rendered by its declared format. */
export function fmtVal(v: unknown, fmt: string, unit = ''): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string') return scrub(v, 60);
  if (typeof v === 'boolean') return v ? '예' : '아니오';
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  switch (fmt) {
    case 'krw': return fmtKrw(v);
    case 'pct': return `${fmtNum(v, 2)}%`;
    case 'bp': return `${fmtNum(v, 2)} bp`;
    case 'ms': return `${fmtNum(v, 0)} ms`;
    case 'int': return fmtInt(v);
    default: return unit ? `${fmtNum(v, 2)} ${unit}` : fmtNum(v, 2);
  }
}
const tileText = (t: Tile): string => fmtVal(t.value, t.fmt, t.unit);
const tileOf = (s: Section | undefined, re: RegExp): Tile | undefined => s?.items.find((t) => re.test(t.label));
const tileStr = (s: Section | undefined, re: RegExp): string => { const t = tileOf(s, re); return t ? tileText(t) : '—'; };

function tableSection(s: Section, o: { open?: boolean; title?: string; note?: string } = {}): HubSection {
  const cols = s.columns.filter((c) => c.key && !c.key.startsWith('_'));
  const rows = s.rows.slice(0, 60).map((r) => cols.map((c) => fmtVal(r[c.key], c.fmt)));
  const numIdx = cols.map((c, i) => (['krw', 'pct', 'bp', 'ms', 'int', 'num'].includes(c.fmt) ? i : -1)).filter((i) => i >= 0);
  return sec.table(o.title ?? s.title, cols.map((c) => c.label), rows, { note: o.note ?? [s.note, s.asof ? `기준 ${fmtKst(s.asof)}` : ''].filter(Boolean).join(' · '), num: numIdx, open: o.open ?? false });
}

/* ───────── friends snapshot (~/.local/state/friends_snapshot.json) ───────── */

const FRIENDS_FILE = '.local/state/friends_snapshot.json';
const INFRA_DIR = 'quant_analyzer/results/daily';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
interface EqPt { d: string; total: number; krw: number | null; coin: number | null }
interface DayRow { d: string; turn: number | null; fee: number | null; net: number | null; fills: number | null; netBp: number | null; top: [string, number][] }
interface Gauge { turn: number | null; net: number | null; netBp: number | null; days: number | null }
interface Friend { name: string; equity: EqPt[]; daily: DayRow[]; gauge: Gauge | null }
export interface Friends { ts: string | null; ok: boolean; accts: Friend[] }

const byDate = <T extends { d: string }>(a: T, b: T): number => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0);

/** The friends snapshot, defensively: unknown accounts kept (bounded), bad points dropped, series sorted oldest first. */
export function parseFriends(data: unknown): Friends | null {
  if (!isObj(data)) return null;
  const eqAll = isObj(data.equity) ? data.equity : {};
  const dayAll = isObj(data.daily) ? data.daily : {};
  const gAll = isObj(data.gauge) ? data.gauge : {};
  const names = [...new Set([...arr(data.accts), ...Object.keys(eqAll), ...Object.keys(dayAll), ...Object.keys(gAll)].map((v) => str(v, 30)).filter((v): v is string => v !== null))].slice(0, 60);
  const accts = names.map((name): Friend => {
    const equity = objs(eqAll[name]).map((p) => ({ d: str(p.d, 10) ?? '', total: num(p.total), krw: num(p.krw), coin: num(p.coin) })).filter((p): p is EqPt => DATE_RE.test(p.d) && p.total !== null).sort(byDate).slice(-400);
    const dd = isObj(dayAll[name]) ? dayAll[name] : {};
    const daily = Object.entries(dd).filter((e): e is [string, Record<string, unknown>] => DATE_RE.test(e[0]) && isObj(e[1])).map(([d, v]): DayRow => ({
      d, turn: num(v.turn), fee: num(v.fee), net: num(v.net), fills: num(v.fills), netBp: num(v.net_bp),
      top: arr(v.top).filter(Array.isArray).map((t): [string, number | null] => [scrub(t[0], 16), num(t[1])]).filter((t): t is [string, number] => t[0] !== '' && t[1] !== null).slice(0, 5),
    })).sort(byDate).slice(-120);
    const g = gAll[name];
    const gauge: Gauge | null = isObj(g) ? { turn: num(g.turn), net: num(g.net), netBp: num(g.net_bp), days: num(g.days) } : null;
    return { name, equity, daily, gauge };
  });
  return { ts: toIso(data.ts), ok: data.ok !== false, accts };
}

type FriendsCache = ReturnType<typeof slowCache<Friends | null>>;
const friendsCache = new WeakMap<HubDeps, FriendsCache>();
/** The parsed friends file, kept 60 s per deps (the file is ~200 KB and changes every 30 min). */
function friendsOf(deps: HubDeps): ReturnType<FriendsCache> {
  let c = friendsCache.get(deps);
  if (!c) {
    c = slowCache<Friends | null>(SLOW_CACHE_MS.quant, async () => {
      const text = await deps.readText(path.join(deps.home, FRIENDS_FILE));
      return text === null ? null : parseFriends(JSON.parse(text) as unknown);
    }, deps.now);
    friendsCache.set(deps, c);
  }
  return c();
}

/** Parse only a Python literal assignment. The collector script is never imported or executed. */
export const ACCOUNT_METADATA_PY = `import ast,json,sys
with open(sys.argv[1], "rb") as f:
    source=f.read(131073)
if len(source)>131072: raise ValueError("metadata source too large")
rows=[]
for node in ast.parse(source).body:
    if isinstance(node,ast.Assign) and any(isinstance(t,ast.Name) and t.id=="ACCTS" for t in node.targets):
        value=ast.literal_eval(node.value)
        if not isinstance(value,(list,tuple)): break
        for row in value[:60]:
            if isinstance(row,(list,tuple)) and len(row)==4 and all(isinstance(v,str) for v in row):
                rows.append({"name":row[0][:80],"label":row[2][:80],"exchange":row[3][:20]})
        break
print(json.dumps(rows,ensure_ascii=False))
`;
interface AccountMetadata { name: string; label: string; exchange: string }
const metadataCache = new WeakMap<HubDeps, ReturnType<typeof slowCache<AccountMetadata[]>>>();
async function accountMetadataOf(deps: HubDeps): Promise<AccountMetadata[]> {
  if (!deps.exec) return [];
  let cache = metadataCache.get(deps);
  if (!cache) {
    cache = slowCache(SLOW_CACHE_MS.quant, async () => {
      const result = await deps.exec!('python3', ['-I', '-c', ACCOUNT_METADATA_PY, path.join(deps.home, 'arbitrage-nexus/scripts/friends_snapshot.py')], { timeoutMs: 2000 });
      if (result === null) return [];
      return objs(JSON.parse(result)).slice(0, 60).map((r) => ({ name: scrub(r.name, 80), label: scrub(r.label, 80), exchange: scrub(r.exchange, 20) }));
    }, deps.now);
    metadataCache.set(deps, cache);
  }
  return (await cache()).value ?? [];
}

/** Snapshot identities win over friend display aliases; no fixed account registry. */
export function accountsOf(tabs: Tab[], friends: Friends | null, sourceMetadata: AccountMetadata[] = []): (Account & { friend: Friend | null; sections: Section[] })[] {
  const registry: Account[] = [];
  for (const account of tabs.flatMap((t) => t.accounts)) {
    if (!registry.some((a) => a.key === account.key || (!!a.snapshotName && a.snapshotName === account.snapshotName))) registry.push(account);
  }
  const matched = new Set<Account>();
  const result: (Account & { friend: Friend | null; sections: Section[] })[] = (friends?.accts ?? []).flatMap((friend) => {
    const metadata = registry.find((a) => [a.snapshotName, a.key, a.label].includes(friend.name));
    if (metadata && matched.has(metadata)) return [];
    if (metadata) matched.add(metadata);
    const origin = sourceMetadata.find((m) => m.name === friend.name);
    const a = metadata ?? { key: friend.name, label: origin?.label || friend.name, snapshotName: friend.name, exchange: origin?.exchange || (/^업비트/.test(friend.name) ? 'upbit' : /^빗썸/.test(friend.name) ? 'bithumb' : ''), collectorState: '', lastCollectedAt: null, hasData: null, reason: '' };
    return [{ ...a, friend, sections: tabs.flatMap((t) => t.sections).filter((s) => s.account === a.key) }];
  });
  for (const a of registry) if (!matched.has(a)) result.push({ ...a, friend: null as Friend | null, sections: tabs.flatMap((t) => t.sections).filter((s) => s.account === a.key) });
  return result.slice(0, 60);
}

const snapshotCache = new WeakMap<HubDeps, ReturnType<typeof slowCache<Record<string, unknown>>>>();
/** Cache locally: preserve the last valid snapshot across a transient failure, without changing shared transport. */
async function snapshotOf(deps: HubDeps) {
  let cache = snapshotCache.get(deps);
  if (!cache) {
    cache = slowCache(SLOW_CACHE_MS.quant, async () => {
      const data = await deps.fetchJson(HUB_URLS.quant, HUB_TIMEOUTS.default);
      if (!isObj(data) || !Array.isArray(data.tabs)) throw new SyntaxError('JSON snapshot schema invalid');
      return data;
    }, deps.now);
    snapshotCache.set(deps, cache);
  }
  const start = deps.now();
  const result = await cache();
  const source: HubSource = { name: 'snapshot.json', ok: result.value !== null && !result.stale, ms: Math.max(0, deps.now() - start), ...(result.error ? { error: result.error } : {}) };
  return { data: result.value, source, stale: result.stale, at: result.at };
}

/* ───────── infra watch (09:00 daily, per-account collector health) ───────── */

interface Infra { date: string; head: string; accts: Record<string, { ok: boolean; text: string }> }

async function readInfra(deps: HubDeps): Promise<Infra | null> {
  const names = (await deps.listDir(path.join(deps.home, INFRA_DIR))) ?? [];
  const files = names.map((n) => /^infra_(\d{4}-\d{2}-\d{2})\.txt$/.exec(n)?.[1]).filter((d): d is string => !!d).sort();
  const date = files[files.length - 1];
  if (!date) return null;
  const text = await deps.readText(path.join(deps.home, INFRA_DIR, `infra_${date}.txt`));
  if (text === null) return null;
  const lines = text.split('\n').slice(0, 20);
  const head = scrub(lines[0] ?? '', 80).replace(/^infra watch\s*/, '');
  const accts: Infra['accts'] = {};
  const aws = lines.find((l) => l.startsWith('[aws]')) ?? '';
  for (const part of aws.replace(/^\[aws\]\s*/, '').split('|')) {
    const m = /^\s*(\S+)\s+(\S+)\s*(.*)$/.exec(part);
    const [, name, light, rest] = m ?? [];
    if (!name || !light) continue;
    accts[name] = { ok: light === '🟢', text: scrub(`${light} ${(rest ?? '').trim()}`, 60) };
  }
  return { date, head, accts };
}

/* ───────── paper units (systemd, read-only) ───────── */

const SG_UNITS = [
  { id: 'sh', unit: 'v9flws-sh', role: '섀도 — 가드 태그만 (취소 없음, 추정)', fills: 'qa_v9flws/logs/v9flws_sh_fills.jsonl' },
  { id: 'a1', unit: 'v9flws-a1', role: 'A/B arm 1 — S stale 가드 취소', fills: 'qa_v9flws/logs/v9flws_a1_fills.jsonl' },
  { id: 'a2', unit: 'v9flws-a2', role: 'A/B arm 2 — S stale 가드 취소', fills: 'qa_v9flws/logs/v9flws_a2_fills.jsonl' },
  { id: 'wf', unit: 'v9flwf-ex', role: '대조군 — v9flw_ex + end_handoff', fills: 'qa_v9flwf/logs/v9flwf_ex_fills.jsonl' },
] as const;
const OTHER_UNITS = ['v9mk4-m0r', 'v9mk4-m3', 'v9mk4-pc', 'v9pp2-ex', 'v9pp-ex'] as const;
const FILLS_TAIL_BYTES = 64 * 1024;

interface LastFill { at: string | null; sym: string; side: string }
async function lastFillOf(deps: HubDeps, rel: string): Promise<LastFill | null> {
  const tail = await deps.readTail(path.join(deps.home, rel), FILLS_TAIL_BYTES);
  if (!tail) return null;
  const lines = tail.split('\n').filter((l) => l.trim().length > 0);
  for (let i = lines.length - 1; i >= 0 && i >= lines.length - 5; i--) {
    try {
      const j: unknown = JSON.parse(lines[i] ?? '');
      if (isObj(j)) return { at: toIso(num(j.ts) ?? num(j.observed_ms)), sym: scrub(j.symbol, 12), side: scrub(j.side, 6) };
    } catch { /* a torn first line of the tail */ }
  }
  return null;
}

interface Unit { id: string; unit: string; info: UnitInfo; role: string; fill: LastFill | null; fillMtime: number | null; score: Section | undefined; live: Section | undefined }
type UnitState = 'ok' | 'warn' | 'bad' | 'unknown';
/** 정지 = warn, 실패 = bad, 가동 = ok; a unit systemd does not know falls back to the qa_dash live tile. */
function unitState(u: Unit): UnitState {
  if (u.info.active === 'failed') return 'bad';
  if (u.info.active === 'active' || u.info.active === 'activating') return 'ok';
  if (u.info.active === 'inactive') return 'warn';
  const v = tileOf(u.live, /^유닛/)?.value;
  return v === 'active' ? 'ok' : v === 'inactive' || v === 'failed' ? (v === 'failed' ? 'bad' : 'warn') : 'unknown';
}
const stoppedAt = (u: Unit): string | null => u.info.since ?? u.info.exitedAt ?? u.fill?.at ?? (u.fillMtime !== null ? new Date(u.fillMtime).toISOString() : null);

/* ───────── formatting ───────── */

/** Signed won: +1,784만원 · -24만원 · +2.15억 · +900원. */
export const fmtWon = (v: number): string => {
  const a = Math.abs(v), s = v < 0 ? '-' : '+';
  return `${s}${a >= 1e8 ? `${fmtNum(a / 1e8, 2)}억` : a >= 1e4 ? `${fmtInt(a / 1e4)}만원` : `${fmtInt(a)}원`}`;
};
/** Signed won to the last 원, with a true minus (U+2212): −366,744원 · +1,992,896원 · 0원. One unit per column, so rows add up to the total. */
export const fmtWonExact = (v: number): string => `${v < 0 ? '\u2212' : v > 0 ? '+' : ''}${fmtInt(Math.abs(v))}원`;
export interface FriendRow {
  label: string; exchange: string; y: number | null; n7: number | null; syms: string; seen: string; /** 7일 창의 날짜별 순익(오래된 것부터). 없으면 카드에 그래프 없음. */ days?: (number | null)[];
  tag?: string | null; dates?: string[]; today?: number | null; n30?: number | null; n30Days?: number; capital?: number | null; symbols?: string[];
}
/** 합계가 행의 합과 같은지: 값이 하나도 없으면 둘 다 null 이고 통과. 원 단위 정수라 차이는 정확히 0 이어야 한다. */
export function sumCheck(values: (number | null)[], total: number | null): HubSumCheck {
  const have = values.filter((v): v is number => v !== null);
  const rowSum = have.length ? have.reduce((a, v) => a + v, 0) : null;
  const diff = rowSum === null || total === null ? 0 : total - rowSum;
  return { ok: rowSum === total && diff === 0, total, rowSum, diff };
}
/**
 * 친구 봇 표: 한 줄에 한 봇 + 합계 줄. 행과 합계를 같은 단위(원, 끝자리까지)로 써서 눈으로 더해도 합계와 같다.
 * 제목의 봇 수 · 합계는 표 행과 같은 집합에서 나온다(quant.test.ts 가 고정).
 * 제목 합계는 카드가 보여 주는 값과 같은 기간(7일)이다 — 2026-11-16 P1-Q1: 제목 「어제」, 카드 「7일」로 어긋났었다.
 */
export function friendTable(rows: FriendRow[], note: string, range = '', todayAt = ''): HubSection {
  const total = (k: 'y' | 'n7' | 'today' | 'n30'): number | null => (rows.some((r) => r[k] !== null) ? rows.reduce((a, r) => a + (r[k] ?? 0), 0) : null);
  const w = (n: number | null): string => (n === null ? '—' : fmtWonExact(n));
  const t7 = total('n7');
  const tToday = total('today'), t30 = total('n30');
  const n30Days = Math.max(0, ...rows.map((r) => r.n30Days ?? 0));
  const bots: HubFriendCards = {
    period: '7일', range, total: t7,
    rows: rows.map((r) => ({
      label: r.label, exchange: r.exchange, n7: r.n7, y: r.y, syms: r.syms, seen: r.seen, days: r.days ?? [],
      tag: r.tag ?? null, daily: (r.days ?? []).map((net, i) => ({ d: r.dates?.[i]?.slice(5) ?? '', net })), today: r.today ?? null,
      n30: r.n30 ?? null, n30Days: r.n30Days ?? 0, capital: r.capital ?? null,
      // 수익률은 0.01% 단위로 — 30일 순익 ÷ 굴리는 돈. 굴리는 돈이 없거나 0 이면 계산하지 않는다.
      ret30: r.n30 != null && r.capital ? Math.round((r.n30 / r.capital) * 1e4) / 100 : null, symbols: r.symbols ?? [],
    })),
    check: sumCheck(rows.map((r) => r.n7), t7),
    totals: { today: tToday, n7: t7, n30: t30 },
    checks: { today: sumCheck(rows.map((r) => r.today ?? null), tToday), n30: sumCheck(rows.map((r) => r.n30 ?? null), t30) },
    ...(todayAt ? { todayAt } : {}), n30Days,
  };
  return sec.table(`친구 봇 ${rows.length}개${t7 === null ? '' : ` · 7일 합계 ${fmtWonExact(t7)}`}`, ['봇', '거래소', '어제 순익', '7일 순익', '상위 종목', '마지막 관측'], [
    ...rows.map((r) => [r.label, r.exchange, w(r.y), w(r.n7), r.syms, r.seen]),
    ['합계', '', w(total('y')), w(t7), '', ''],
  ], { open: true, num: [2, 3], strong: [2, 3], wrap: [0, 4], fold: [0, 2, 3], sum: [rows.length], lead: `순익은 수수료 뺀 뒤 · ${FRIEND_PNL_BASIS}`, note, bots });
}
const fmtBp = (v: number): string => `${v >= 0 ? '+' : ''}${fmtNum(v, 2)}bp`;
const signStatus = (v: number | null): 'ok' | 'bad' | 'info' => (v === null ? 'info' : v >= 0 ? 'ok' : 'bad');
/** G1 8개 기준 → 쉬운 말 한 줄씩. 정의는 G1_PREREG §4 · g1_runner.py criteria() 그대로(전부 mid 기준, #8만 pess). 단위: 평균·구간 = bp(수수료 차감 후), 낙폭 = 원(KRW). */
interface G1Row { n: number; q: string; now: string; goal: string; code: string; pass: boolean | null; why: string }
function g1Rows(g1: G1Reading): G1Row[] {
  const mid = g1.models.find((m) => m.key === 'mid') ?? null;
  const pess = g1.models.find((m) => m.key === 'pess') ?? null;
  const bp = (v: number | null | undefined): string => (v === null || v === undefined ? '값 없음' : fmtBp(v));
  const pct = (v: number | null | undefined): string => (v === null || v === undefined ? '값 없음' : `${fmtNum(v * 100, 0)}%`);
  const find = (n: number): boolean | null => g1.criteria.find((c) => c.label.startsWith(`${n} `))?.pass ?? null;
  const rows: { n: number; q: string; now: string; goal: string; code: string }[] = [
    { n: 1, q: '거래가 충분히 쌓였나', now: `${mid?.n === null || mid?.n === undefined ? '값 없음' : `${fmtInt(mid.n)}건`} · ${mid?.days ?? '값 없음'}${mid?.days == null ? '' : '일'}`, goal: '1,000건 이상 · 7일 이상', code: 'N>=1000 & days>=7' },
    { n: 2, q: '거래 한 번당 평균 수익이 +3bp를 넘나', now: bp(mid?.mean), goal: '+3bp 초과 (수수료 뺀 뒤)', code: 'mean>+3' },
    { n: 3, q: '운이 아니라고 말할 만한가 (평균의 95% 신뢰구간 하단이 0보다 큼)', now: bp(mid?.ciLo), goal: '0bp 초과', code: 'CI lo>0' },
    { n: 4, q: '가운데 값 거래도 이익인가', now: bp(mid?.p50), goal: '0bp 초과', code: 'p50>0' },
    { n: 5, q: '종목×날짜로 쪼갰을 때 이익 난 칸이 60% 이상인가', now: pct(mid?.symdayPos), goal: '60% 이상', code: 'symday>=60%' },
    { n: 6, q: '기간 전반·후반 둘 다 이익인가', now: `전반 ${bp(mid?.h1)} · 후반 ${bp(mid?.h2)}`, goal: '둘 다 0bp 초과', code: 'halves>0' },
    { n: 7, q: '시간초과 청산이 적고 최대낙폭이 −50만원 안쪽인가', now: `시간초과 ${mid?.timeout == null ? '값 없음' : `${fmtNum(mid.timeout * 100, 1)}%`} · 최대낙폭 ${g1.worstDd === null ? '값 없음' : `${g1.worstDd < 0 ? '−' : '+'}${fmtInt(Math.abs(g1.worstDd))}원`}`, goal: '시간초과 15% 이하 · 낙폭 −50만원 이내', code: 'timeout<=15% & DD>=-50만' },
    { n: 8, q: '비용을 비관적으로 잡아도 평균이 플러스인가', now: bp(pess?.mean), goal: '0bp 초과 (비관 모형)', code: 'pess mean>0' },
  ];
  // #7 has two parts: say which one missed, with the number against its bar.
  const why7 = (): string => {
    const parts: string[] = [];
    if (mid?.timeout != null && mid.timeout > 0.15) parts.push(`시간초과 청산 ${(mid.timeout * 100).toFixed(1)}% (기준 15% 이하)`);
    if (g1.worstDd !== null && g1.worstDd < -500_000) parts.push(`최대낙폭 −${fmtInt(Math.abs(g1.worstDd))}원 (기준 −50만원 이내)`);
    return parts.join(' · ');
  };
  return rows.map((r) => ({ ...r, pass: find(r.n), why: (r.n === 7 ? why7() : '') || `${r.now} (기준 ${r.goal})` }));
}
/** The final result in words: chip, one or two reason lines (failed criteria with actual vs bar), what to do next. Null before the verdict file. */
export function g1Outcome(g1: G1Reading): { pass: boolean | null; chip: string; reasons: string[]; next: string } | null {
  if (!g1.verdict) return null;
  const rows = g1Rows(g1);
  const failed = rows.filter((r) => r.pass === false);
  const known = rows.filter((r) => r.pass !== null).length;
  const pass = g1.verdict.pass;
  if (pass === null) return { pass, chip: '판정 값 없음', reasons: ['결과 파일은 있지만 통과 여부 값이 비어 있음 — 퀀트 채팅에서 결과 파일 확인 필요'], next: '퀀트 채팅에서 결과 파일이 왜 비었는지 먼저 확인합니다.' };
  if (pass) return { pass, chip: '통과', reasons: [`8개 기준 ${known}개 모두 충족 (실주문 없는 7일 모의 거래 기준)`], next: '8개 기준을 모두 넘었습니다. 다음 단계인 소액 실거래 시험(G2)은 오너 승인이 있어야 시작됩니다.' };
  const n7only = failed.length === 1 && failed[0]!.n === 7;
  return {
    pass, chip: '불통과',
    reasons: known === 0 ? ['결과 파일에 기준별 값이 없음'] : [`8개 기준 중 ${known - failed.length}개 충족 · ${failed.length}개 미달`, ...failed.slice(0, 3).map((r) => `${r.n}번 미달: ${r.why}`)],
    next: n7only
      ? '수익 기준은 넘었지만 시간초과 청산이 많아 불통과입니다. 정해 둔 기준은 바꾸지 않으므로 이번 결과로 실거래는 하지 않습니다. 다음은 시간초과를 줄이는 조건(오래 안 팔리는 종목 빼기, 보유 시간 조정)을 연구하고, 새 기준을 미리 정한 뒤 7일 모의 거래를 다시 돌리는 것입니다.'
      : '미달한 기준을 고치는 연구를 먼저 하고, 새 기준을 미리 정한 뒤 7일 모의 거래를 다시 돌립니다. 이번 결과로 실거래는 하지 않습니다.',
  };
}
export function g1CriteriaItems(g1: G1Reading): { text: string; level: 'ok' | 'warn' | 'info'; hint: string }[] {
  return g1Rows(g1).map((r) => {
    const pass = r.pass;
    return {
      text: `${r.n}. ${r.q} — 현재 ${r.now} / 목표 ${r.goal}`,
      level: pass === true ? 'ok' as const : pass === false ? 'warn' as const : 'info' as const,
      hint: pass === true ? '통과' : pass === false ? '미달' : '값 없음', // r.code (N>=1000 …) is the runner's own rule, not for the screen
    };
  });
}
const dateMinus = (ms: number, days: number): string => fmtDate(new Date(ms - days * DAY_MS).toISOString());

/* ───────── collector ───────── */

export async function collectQuant(deps: HubDeps): Promise<HubMode> {
  const links = [{ label: '열기', href: '/hub/p/quant/', embed: true }];
  const now = deps.now();
  const t0 = now;
  const feedP = readQuantStatus(deps, now);
  // 오너 12/06 19:19: 오더북 수집 품질 · 수집 서버 · 디스크 정리 · IOC 실시간 채점을 QUANT 탭 첫 화면에 (읽기 전용).
  const collectP = readQuantCollect(deps, now);
  const researchCardsP = readQuantResearch(deps);
  const researchP = Promise.all([readG1(deps, now), Promise.all(IOC_JOBS.map((j) => readIocJob(deps, j))), readHs(deps), readStopEvidence(deps)]);
  const [{ data, source, stale: snapshotStale, at: snapshotAt }, fr, accountMetadata] = await Promise.all([snapshotOf(deps), friendsOf(deps).catch(() => ({ value: null, at: null, stale: true, error: '오류' })), accountMetadataOf(deps).catch(() => [])]);
  const [g1, iocJobs, hs, stopEv] = await researchP;
  const agentCards = await readAgentCards(deps);
  const agentSrc = agentSource(agentCards, now, Math.max(0, deps.now() - t0));
  const friendsSrc: HubSource = { name: 'friends_snapshot.json', ok: fr.value !== null && !fr.stale, ms: Math.max(0, deps.now() - t0), ...(fr.error ? { error: fr.error } : fr.value === null ? { error: '파일 없음' } : {}) };
  const snap = isObj(data) ? data : null;
  const feed = await feedP;
  const quantCollect = await collectP;
  const quantResearch = await researchCardsP;
  if (!snap && !fr.value && !g1.latestDay && !g1.heartbeatAt && feed.missing) return {
    ...downMode('quant', 'QUANT', source, links), sources: [source, friendsSrc], quantCollect, quantResearch,
    page: page(feed.headline, '확인 불가', [], [feed.sections[0]!, sec.text('디떱봇', '확인 불가', { open: true }), ...feed.sections.slice(1)]),
  };
  const tabs = snap ? parseSnapshot(snap) : [];
  const friends = fr.value;
  const today = fmtDate(new Date(now).toISOString());
  const yday = dateMinus(now, 1);
  const weekFrom = dateMinus(now, 7); // the gauge window: the 7 days ending yesterday (weekFrom … yday)

  const [infra, ...units] = await Promise.all([
    readInfra(deps).catch(() => null),
    ...SG_UNITS.map(async (u): Promise<Unit> => {
      const [info, fill, fillMtime] = await Promise.all([showUnit(deps, u.unit), lastFillOf(deps, u.fills).catch(() => null), deps.fileMtime(path.join(deps.home, u.fills)).catch(() => null)]);
      const sg = tabs.find((t) => t.tab === 'sguard');
      return { id: u.id, unit: u.unit, info, role: u.role, fill, fillMtime, score: sg?.sections.find((s) => s.id === `sg_${u.id}`), live: sg?.sections.find((s) => s.id === `live_${u.id}`) };
    }),
    ...OTHER_UNITS.map(async (unit): Promise<Unit> => {
      const p = await deps.systemdShow(unit).catch(() => null);
      return { id: unit, unit, info: unitInfo(unit, p), role: scrub(p?.Description, 100), fill: null, fillMtime: null, score: undefined, live: undefined };
    }),
  ]);
  const known = units.filter((u) => u.info.active !== 'missing' || u.live);
  const running = known.filter((u) => unitState(u) === 'ok');
  const failed = known.filter((u) => unitState(u) === 'bad');
  const stopped = known.filter((u) => unitState(u) === 'warn');
  const sgStopped = stopped.filter((u) => SG_UNITS.some((s) => s.id === u.id));
  const stoppedDate = latestIso(...sgStopped.map(stoppedAt));

  /* ── accounts ── */
  const accounts = accountsOf(tabs, friends, accountMetadata);
  const have = accounts.filter((a) => a.hasData !== false).flatMap((a) => a.friend ? [a.friend] : []);
  const labelOf = (name: string) => accounts.find((a) => a.friend?.name === name)?.label ?? name;
  const yRow = (a: Friend): DayRow | undefined => a.daily.find((d) => d.d === yday);
  const week = (a: Friend): DayRow[] => a.daily.filter((d) => d.d >= weekFrom && d.d <= yday);
  const net7 = (a: Friend): number | null => a.gauge?.net ?? (week(a).some((d) => d.net !== null) ? week(a).reduce((s, d) => s + (d.net ?? 0), 0) : null);
  const turn7 = (a: Friend): number | null => a.gauge?.turn ?? (week(a).some((d) => d.turn !== null) ? week(a).reduce((s, d) => s + (d.turn ?? 0), 0) : null);
  const sum = (xs: (number | null)[]): number | null => (xs.some((x) => x !== null) ? xs.reduce<number>((s, x) => s + (x ?? 0), 0) : null);
  const values = (fromFriend: (a: Friend) => number | null, label: RegExp): (number | null)[] => accounts.map((a) => {
    if (a.hasData === false) return null;
    const friendValue = a.friend ? fromFriend(a.friend) : null;
    if (friendValue !== null) return friendValue;
    return num(a.sections.filter((s) => s.kind === 'tiles').flatMap((s) => s.items).find((t) => label.test(t.label))?.value);
  });
  const sumNet7 = sum(values(net7, /^7일 순익(?!.*bp)/));
  const sumTurn7 = sum(values(turn7, /^7일 회전/));
  const bp7 = sumNet7 !== null && sumTurn7 ? (sumNet7 / sumTurn7) * 1e4 : null;
  const sumYNet = sum(values((a) => yRow(a)?.net ?? null, /^어제 순익/));
  const sumYFills = sum(values((a) => yRow(a)?.fills ?? null, /^어제 체결/));
  const equityNow = sum(values((a) => a.equity[a.equity.length - 1]?.total ?? null, /^현재 자본/));
  const infraOf = (a: Friend): { ok: boolean; text: string } | null => infra?.accts[a.name] ?? null;
  const infraStale = infra !== null && infra.date < yday;
  const lagging = have.filter((a) => infra !== null && !infraStale && infraOf(a) !== null && !infraOf(a)!.ok);

  const cards: HubCardItem[] = accounts.map((f) => {
    const a = f.hasData === false || !(f.friend?.equity.length || f.friend?.daily.length || f.friend?.gauge) ? null : f.friend;
    const badge = f.exchange === 'bithumb' ? '빗썸' : f.exchange === 'upbit' ? '업비트' : f.exchange || '거래소 미보고';
    const tiles = f.sections.filter((s) => s.kind === 'tiles').flatMap((s) => s.items).map((t) => f.hasData === false ? { ...t, value: null } : t);
    const reason = f.reason || tiles.find((t) => t.value == null && t.reason)?.reason || '계정 수치가 제공되지 않음';
    if (!a) return {
      title: f.label, badge, state: f.hasData === false ? 'unknown' : tiles.some((t) => t.value != null) ? 'ok' : 'unknown',
      sub: f.hasData === false ? '데이터 없음' : `스냅샷 기준 ${fmtKst(f.sections.find((s) => s.asof)?.asof ?? null)}`,
      rows: tiles.length ? tiles.slice(0, f.hasData === false ? 7 : 18).map((t) => ({ label: t.label, value: tileText(t), ...(t.value == null ? { status: 'info' as const } : ['ok', 'warn', 'bad'].includes(t.status) ? { status: t.status as 'ok' | 'warn' | 'bad' } : {}) })) : [{ label: '7일 순익', value: '—', status: 'info' }, { label: '현재 자본', value: '—', status: 'info' }],
      // the collector's own words name its unit and log; the card says the readable part, the rest folds under 근거
      ...(f.hasData === false || !tiles.length || tiles.some((t) => t.value == null) ? { note: say(reason, 'QUANT'), ...(isAgentText(reason) ? { detail: reason } : {}) } : {}),
    };
    const first = a.equity[0], last = a.equity[a.equity.length - 1];
    const y = yRow(a);
    const n7 = net7(a), b7 = a.gauge?.netBp ?? (n7 !== null && turn7(a) ? (n7 / turn7(a)!) * 1e4 : null);
    const top = new Map<string, number>();
    for (const d of week(a)) for (const [sym, pnl] of d.top) top.set(sym, (top.get(sym) ?? 0) + pnl);
    const topList = [...top.entries()].sort((x, y2) => y2[1] - x[1]).slice(0, 3).map(([s, v]) => `${s} ${fmtWon(v)}`).join(' · ');
    const health = f.collectorState ? { ok: f.collectorState === 'active', text: `${f.collectorState}${f.lastCollectedAt ? ` · ${fmtKst(f.lastCollectedAt)}` : ''}` } : infraOf(a);
    const healthStale = !f.collectorState && infraStale;
    const state: HubCardItem['state'] = (health && !health.ok) || (y && (y.net ?? 0) < 0) ? 'warn' : y ? 'ok' : 'idle';
    return {
      title: f.label, badge, state,
      sub: first && last ? `SEED ${fmtKrw(first.total)} → ${fmtKrw(last.total)} (${first.total > 0 ? `${last.total >= first.total ? '+' : ''}${fmtNum(((last.total - first.total) / first.total) * 100, 0)}%` : '—'}) · 원가 기준 · ${first.d.slice(5)}~${last.d.slice(5)}` : '자본 이력 없음',
      rows: [
        { label: '7일 순익', value: n7 === null ? '—' : `${fmtWon(n7)}${b7 !== null ? ` (${fmtBp(b7)})` : ''}`, status: signStatus(n7) },
        { label: `어제 순익 (${yday.slice(5)})`, value: y?.net === null || y?.net === undefined ? '— (어제 기록 없음)' : `${fmtWon(y.net)}${y.netBp !== null ? ` (${fmtBp(y.netBp)})` : ''}`, status: signStatus(y?.net ?? null) },
        { label: '어제 회전', value: y?.turn === null || y?.turn === undefined ? '—' : fmtKrw(y.turn) },
        { label: '어제 체결', value: y?.fills === null || y?.fills === undefined ? '—' : `${fmtInt(y.fills)}건` },
        { label: '어제 수수료', value: y?.fee === null || y?.fee === undefined ? '—' : `${fmtInt(y.fee)}원` },
        { label: '상위 심볼 7일', value: topList || '—' },
        { label: '수집 상태', value: health ? `${health.text}${healthStale ? ` (${infra!.date.slice(5)} 보고)` : ''}` : '보고 없음', status: health ? (health.ok && !healthStale ? 'ok' : 'warn') : 'info' },
      ],
      spark: { values: a.equity.slice(-60).map((p) => Math.round(p.total / 1e6) / 100), label: '자본(원가) 60일', unit: '억' },
      note: '전략 추정: RE/IOC 메이커 회전 (역공학 — 라이브 전략 기록 없음) · 코인·OTC 는 평균매수가(원가) 평가',
    };
  });

  /* ── 친구 봇 표: 데이터가 있는 계정만, 한 줄에 한 봇 ── */
  const tileNum = (f: (typeof accounts)[number], label: RegExp): number | null => num(f.sections.filter((x) => x.kind === 'tiles').flatMap((x) => x.items).find((t) => label.test(t.label))?.value);
  const hasFriendData = (f: (typeof accounts)[number]): boolean => !!f.friend && (f.friend.equity.length > 0 || f.friend.daily.length > 0 || f.friend.gauge !== null);
  const botAccts = accounts.filter((f) => f.hasData !== false && (hasFriendData(f) || tileNum(f, /^7일 순익(?!.*bp)/) !== null));
  const noDataAccts = accounts.filter((f) => !botAccts.includes(f));
  const weekDays = ((): string[] => { const out: string[] = []; for (let d = addDay(weekFrom, 0); d <= yday && out.length < 7; d = addDay(d, 1)) out.push(d); return out; })();
  const monthFrom = dateMinus(now, 30); // 30일 = monthFrom … yday (어제까지 30일, 7일과 같은 끝)
  const botRows = botAccts.map((f): FriendRow => {
    const a = hasFriendData(f) ? f.friend! : null;
    const top = new Map<string, number>();
    for (const d of a ? week(a) : []) for (const [sym, pnl] of d.top) top.set(sym, (top.get(sym) ?? 0) + pnl);
    const ranked = [...top.entries()].sort((x, y2) => y2[1] - x[1]).map(([sym]) => sym);
    const syms = ranked.slice(0, 2).join(' · ');
    const seen = f.lastCollectedAt ?? friends?.ts ?? null;
    const y = a ? yRow(a)?.net ?? null : tileNum(f, /^어제 순익/);
    const n7 = a ? net7(a) : tileNum(f, /^7일 순익(?!.*bp)/);
    const days = a ? weekDays.map((d) => a.daily.find((x) => x.d === d)?.net ?? null) : [];
    const month = a ? a.daily.filter((d) => d.d >= monthFrom && d.d <= yday && d.net !== null) : [];
    const last = a?.equity[a.equity.length - 1];
    // 굴리는 돈: 가장 최근(이번 주 안) 자본 기록의 원화 + 코인. 오래된 기록이면 비워 둔다.
    const capital = last && last.d >= weekFrom && last.krw !== null && last.coin !== null ? last.krw + last.coin : null;
    return {
      days, label: f.label, exchange: f.exchange === 'bithumb' ? '빗썸' : f.exchange === 'upbit' ? '업비트' : f.exchange || '—', y, n7, syms: syms || '—', seen: seen ? fmtKst(seen) : '—',
      tag: (a && FRIEND_OWNER_TAGS[a.name]) ?? FRIEND_OWNER_TAGS[f.snapshotName] ?? null, dates: weekDays,
      today: a?.daily.find((d) => d.d === today)?.net ?? null,
      n30: month.length ? month.reduce((s2, d) => s2 + d.net!, 0) : null, n30Days: month.length,
      capital, symbols: ranked.slice(0, 3),
    };
  });
  const friendsTable: HubSection = botRows.length
    ? friendTable(botRows, `실계좌 관측 · 우리 모의 거래와 합산하지 않음 · 7일 = ${weekFrom.slice(5)}~${yday.slice(5)}${noDataAccts.length ? ` · 자료 없는 ${noDataAccts.map((f) => f.label).join('·')}은 뺌` : ''}`, `${weekFrom.slice(5)}~${yday.slice(5)}`, friends?.ts && fmtDate(friends.ts) === today ? fmtClock(friends.ts) : '')
    : sec.text('친구 봇 0개', `관측 자료가 있는 계정이 없습니다${fr.error ? ` (${plainErr(fr.error)})` : ''}.`, { open: true });

  /* ── charts ── */
  const equityChart = ((): HubSection | null => {
    if (!have.length) return null;
    const dates = [...new Set(have.flatMap((a) => a.equity.slice(-90).map((p) => p.d)))].sort().slice(-90);
    const series: HubChartSeries[] = have.map((a) => { const m = new Map(a.equity.map((p) => [p.d, p.total])); return { name: labelOf(a.name), values: dates.map((d) => { const v = m.get(d); return v === undefined ? null : Math.round(v / 1e6) / 100; }) }; });
    return sec.chart('자본 추이 (원가 기준, 억)', dates.map((d) => d.slice(5)), series, { unit: '억', open: true, note: `하루 첫 잔고 스냅샷 · 코인·OTC 는 평균매수가 평가(시장가 아님) · 최근 ${dates.length}일` });
  })();
  const dailyChart = ((): HubSection | null => {
    if (!have.length) return null;
    const dates = [...new Set(have.flatMap((a) => a.daily.map((d) => d.d)))].filter((d) => d < today).sort().slice(-30);
    if (!dates.length) return null;
    const series: HubChartSeries[] = have.map((a) => { const m = new Map(a.daily.map((d) => [d.d, d.net])); return { name: labelOf(a.name), values: dates.map((d) => m.get(d) ?? null), style: 'bar' }; });
    return sec.chart('일별 순익 (원) 30일', dates.map((d) => d.slice(5)), series, { unit: '원', zero: true, open: true, note: `수수료 차감 후 · 오늘(${today.slice(5)}) 부분일 제외` });
  })();

  /* ── 현재: G0b V4 · G1 PAPER ── */
  const g1Days = ((): string[] => { const out: string[] = []; if (!g1.periodFrom || !g1.periodTo) return out; for (let d = g1.periodFrom; d < g1.periodTo && out.length < 10; d = addDay(d, 1)) out.push(d); return out; })();
  const g1Steps = g1Days.map((d): { label: string; state: 'done' | 'active' | 'todo' | 'blocked'; hint?: string } => ({
    label: d.slice(5).replace('-', '/'),
    state: g1.latestDay && d <= g1.latestDay ? 'done' : d <= today ? (g1.process === 'active' ? 'active' : 'blocked') : 'todo',
    hint: g1.latestDay && d <= g1.latestDay ? '일일 보고 있음' : d === today ? '오늘 · 기록 중' : d < today ? '보고 대기 (다음 날 00:50 무렵)' : '예정',
  }));
  const mid = g1.models.find((m) => m.key === 'mid') ?? null;
  const pess = g1.models.find((m) => m.key === 'pess') ?? null;
  const passN = g1.criteria.filter((c) => c.pass === true).length;
  const failC = g1.criteria.filter((c) => c.pass === false);
  const finalAt = g1.periodTo ? `${g1.periodTo.slice(5).replace('-', '/')} 00:45 이후` : '미상';
  const outcome = g1Outcome(g1);
  const MODEL_KO: Record<string, string> = { mid: '중간 (mid)', pess: '비관 (pess)', opt: '낙관 (opt) · 참고' };
  const g1Card: HubCardItem = {
    title: 'G0b V4 · G1 PAPER', badge: 'PAPER ONLY',
    state: g1.process === 'active' && g1.data === 'fresh' ? 'ok' : g1.process === 'unknown' || g1.data === 'unknown' ? 'unknown' : 'warn',
    sub: `7일 전진검증 · ${g1.periodFrom ? `${g1.periodFrom.slice(5).replace('-', '/')}–${g1.periodTo?.slice(5).replace('-', '/') ?? '?'}` : '기간 미상'} · 실주문 없음`,
    rows: [
      { label: '진행', value: g1.daysDone === null ? '—' : `${g1.daysDone}/${g1.daysNeeded}일 완료${g1.latestDay ? ` (${g1.latestDay.slice(5).replace('-', '/')}까지)` : ''}`, status: g1.data === 'fresh' ? 'ok' : g1.data === 'stale' ? 'warn' : 'info' },
      ...(outcome ? [] : [{ label: '최종 판정', value: `아직 없음 · ${finalAt} 결과 파일로`, status: 'info' as const }]),
      { label: '프로세스', value: `${PROCESS_KO[g1.process]}${g1.alive === true ? ' (PID 확인)' : g1.alive === false ? ' (PID 없음)' : ''}`, status: g1.process === 'active' ? 'ok' : g1.process === 'retired' ? 'info' : 'warn' },
      { label: '심장박동', value: g1.heartbeatAt ? `${fmtKst(g1.heartbeatAt)} · ${agoFrom(g1.heartbeatAt, now)}` : '기록 없음', status: g1.heartbeatAt ? 'info' : 'warn' },
      { label: '일일 보고', value: g1.latestAt ? `${DATA_KO[g1.data]} · ${fmtKst(g1.latestAt)} 작성` : DATA_KO[g1.data], status: g1.data === 'fresh' ? 'ok' : g1.data === 'stale' || g1.data === 'missing' ? 'warn' : 'info' },
      { label: '사전등록', value: g1.prereg ? '있음 · 규칙 고정' : '파일 없음', status: g1.prereg ? 'info' : 'warn' },
    ],
    note: '심장박동이 살아 있어도 자료가 완전하거나 수익이 난다는 뜻은 아님 · 자동 PASS 없음',
  };
  const modelCard: HubCardItem = {
    title: '체결 모형별 누적', badge: '시뮬레이션', state: 'idle',
    sub: g1.latestDay ? `${g1.periodFrom?.slice(5).replace('-', '/') ?? '?'}–${g1.latestDay.slice(5).replace('-', '/')} · 진입일 기준` : '자료 없음',
    rows: [
      ...g1.models.map((m) => ({ label: MODEL_KO[m.key] ?? m.key, value: m.mean === null ? '—' : `${fmtBp(m.mean)}${m.ciLo !== null && m.ciHi !== null ? ` · 95% ${fmtNum(m.ciLo, 1)}~${fmtNum(m.ciHi, 1)}` : ''}${m.n !== null ? ` · ${fmtInt(m.n)}건` : ''}`, status: m.key === 'opt' ? 'info' as const : signStatus(m.mean) })),
      { label: '최악 낙폭 (mid)', value: g1.worstDd === null ? '—' : fmtWon(g1.worstDd) },
      ...(outcome ? [] : [{ label: '8개 기준 중간 현황', value: g1.criteria.length ? `${passN}/${g1.criteria.length} 충족${failC.length ? ` · 미충족: ${failC.map((c) => `${c.label.match(/^\d+/)?.[0] ?? ''}번`).join(', ')} (아래 8개 기준 참고)` : ''}` : '—', status: 'info' as const }]),
    ],
    note: outcome ? '친구 계정 수익과 합산하지 않음' : '중간 현황은 판정이 아님 · 친구 계정 수익과 합산하지 않음',
  };

  /* ── IOC 연구: HS_N4 저장 결과 ── */
  const pr = (v: number | null): string => (v === null ? '—' : v.toFixed(4).replace(/^0/, ''));
  const kstWindow = (utcDay: string | null): string => (utcDay ? `${utcDay.slice(5).replace('-', '/')} 09:00 – ${addDay(utcDay, 1).slice(5).replace('-', '/')} 09:00` : '—');
  const hsRows = hs.map((h) => [
    kstWindow(h.day), h.cycle ? `c${h.cycle}` : '—', h.verdict === 'FOUND' ? '저장된 FOUND' : h.verdict ?? `읽기 실패 · ${h.reason ?? ''}`,
    h.nonbnComb ? `${pr(h.nonbnComb.p)} / ${pr(h.nonbnComb.r)} / ${h.nonbnComb.n === null ? '—' : fmtInt(h.nonbnComb.n)}` : '—',
    h.comb ? `${pr(h.comb.p)} / ${pr(h.comb.r)} / ${h.comb.n === null ? '—' : fmtInt(h.comb.n)}` : '—',
    h.nonbnComb?.placebo === null || h.nonbnComb?.placebo === undefined ? '—' : pr(h.nonbnComb.placebo),
    h.hashOk === true ? '일치' : h.hashOk === false ? '불일치 · 검증 대기' : '—',
  ]);
  const hsBad = hs.filter((h) => h.hashOk === false || h.reason);

  /* ── 친구 계정 관측 (separate from our paper) ── */
  const friendNote = `실계좌 관측 · 우리 PAPER 결과와 합산하지 않음 · 7일 = ${weekFrom.slice(5)}~${yday.slice(5)} · 순익은 수수료 후 · 자본은 원가 기준 · 스냅샷 ${fmtKst(friends?.ts ?? genAtOf(snap))}`;

  /* ── 아카이브: legacy units (spec §6: all nine, with their stop record) ── */
  const legacyRows = units.map((u) => {
    const ev = stopEv.units[u.unit];
    const nowState = u.info.active === 'missing' ? '유닛 없음' : `${UNIT_STATE_KO[u.info.active]}${u.info.fileState ? ` · ${u.info.fileState}` : ''}`;
    return [u.unit, LEGACY_ROLE[u.unit] ?? u.role ?? '—', nowState, ev ? `${ev.active ?? '?'} · ${ev.file ?? '?'}` : LEGACY_STOP[u.unit] ?? '—'];
  });

  /* ── red tiles grouped by reason (원본 qa_dash 표시) ── */
  let warnN = 0, badN = 0;
  const groups: Record<'stopped' | 'sign' | 'archive' | 'probe' | 'friend' | 'other', { tab: Tab; s: Section; t: Tile }[]> = { stopped: [], sign: [], archive: [], probe: [], friend: [], other: [] };
  for (const tab of tabs) for (const s of tab.sections) for (const t of s.items) {
    if (t.status !== 'warn' && t.status !== 'bad') continue;
    if (t.status === 'warn') warnN++; else badN++;
    const g = s.id.startsWith('live_') ? 'stopped' : tab.tab === 'choi' ? 'sign' : tab.tab === 're' || /아카이브/.test(s.note) ? 'archive' : tab.tab === 'ioc' ? 'probe' : tab.tab === 'upbit' ? 'friend' : 'other';
    groups[g].push({ tab, s, t });
  }
  const redN = warnN + badN;
  const hintOf = (xs: { s: Section; t: Tile }[]): string => {
    const bySec = new Map<string, string[]>();
    for (const { s, t } of xs.slice(0, 8)) { const k = s.title.split(' — ')[0] ?? s.title; bySec.set(k, [...(bySec.get(k) ?? []), `${t.label} = ${tileText(t)}`]); }
    return [...bySec.entries()].map(([k, v]) => `${k}: ${v.join(', ')}`).join(' / ').slice(0, 240);
  };
  const redItems: { text: string; level: HubLevel | 'ok'; hint?: string }[] = [];
  if (groups.stopped.length) redItems.push({ level: 'info', text: `옛 PAPER 실험 ${new Set(groups.stopped.map((x) => x.s.id)).size}개 — 보관 종료 (10월 A/B)`, hint: '의도된 정지 — 장애 아님 · 아래 아카이브 표' });
  if (groups.probe.length) redItems.push({ level: 'info', text: 'IOC probe G1 (11/05, 종료) · H1/SP1/P1 실험 — 11/05 수동 기록', hint: `지금의 G1 PAPER 와 다른 실험 — 이름만 같음: ${hintOf(groups.probe)}` });
  if (groups.sign.length) redItems.push({ level: 'info', text: `최O용 헷지 분석 ${groups.sign.length} — 음수/양수에 색만 붙음`, hint: `아카이브 분석 값, 장애 아님: ${hintOf(groups.sign)}` });
  if (groups.archive.length) redItems.push({ level: 'info', text: `7월 빗썸 RE 3계정 판정 ${groups.archive.length} — 실자본 NO-GO`, hint: `2026-07 아카이브 판정: ${hintOf(groups.archive)}` });
  if (groups.friend.length) redItems.push({ level: 'info', text: `업비트 친구 계정 ${groups.friend.length} — 위 친구 계정 관측 카드`, hint: hintOf(groups.friend) });
  if (groups.other.length) { const ls = [...new Set(groups.other.map((x) => x.t.label))]; redItems.push({ level: 'warn', text: `붉은 타일 ${groups.other.length} — ${ls.slice(0, 3).join('·')}${ls.length > 3 ? ` 외 ${ls.length - 3}` : ''}`, hint: hintOf(groups.other) }); }
  if (!redItems.length) redItems.push({ level: 'ok', text: snap ? '붉은 타일 없음' : '원본 대시보드 응답 없음 — 타일 확인 불가' });

  const sg = tabs.find((t) => t.tab === 'sguard');
  const sgTable = sg?.sections.find((s) => s.id === 'sg_table');

  /* ── 데이터: one row per source, its own clock ── */
  const genAt = genAtOf(snap);
  const reAsof = tabs.find((t) => t.tab === 're')?.sections.find((s) => s.id.startsWith('tiles_'))?.asof ?? null;
  const choiAsof = tabs.find((t) => t.tab === 'choi')?.sections.find((s) => s.id === 'hedge_tiles')?.asof ?? null;
  const scoreAsof = SG_UNITS.map((u) => units.find((x) => x.id === u.id)?.score?.asof ?? null).find((v) => v) ?? null;
  const hsAt = latestIso(...hs.map((h) => h.at));
  const iocAt = latestIso(...iocJobs.map((j) => j.progressAt));
  const freshRows: string[][] = [
    ['G1 심장박동', '실행 기록', g1.heartbeatAt ? fmtKst(g1.heartbeatAt) : '—', g1.heartbeatAt ? agoFrom(g1.heartbeatAt, now) : '—', PROCESS_KO[g1.process]],
    ['G1 일일 보고', '검증 표본', g1.latestDay ? `${g1.periodFrom?.slice(5) ?? '?'} ~ ${g1.latestDay.slice(5)} (KST 일)` : '—', g1.latestAt ? `${fmtKst(g1.latestAt)} 작성` : '—', DATA_KO[g1.data]],
    ['IOC 연구 진행 기록', '연구 작업', '—', iocAt ? `${fmtKst(iocAt)} · ${agoFrom(iocAt, now)}` : '—', iocJobs.some((j) => j.process === 'active') ? '작업 실행 중' : '작업 멈춤'],
    ['HS_N4 HOLD 3일', '저장 결과', '10/31–11/03 09:00 (UTC 일 → KST)', hsAt ? `${fmtKst(hsAt)} 저장` : '—', hsBad.length ? '검증 대기' : '고정 · 해시 일치'],
    ['친구 계정 스냅샷', '실계좌 관측', friends?.ts ? fmtKst(friends.ts) : '—', friends?.ts ? `${agoFrom(friends.ts, now)}${fr.stale ? ' · 이전 값' : ''}` : `없음${fr.error ? ` · ${plainErr(fr.error)}` : ''}`, !friends ? '없음' : friends.ts && now - Date.parse(friends.ts) > 2 * HOUR_MS ? '늦음 (30분 주기)' : '최신 (30분 주기)'],
    ['원본 대시보드 스냅샷', '재생성 시각', '—', genAt ? `${fmtKst(genAt)} · ${agoFrom(genAt, now)}${snapshotStale ? ' · 이전 값' : ''}` : '없음', '안의 실험 신선도는 각자 창 기준'],
    ['옛 A/B 24h 스코어', '아카이브', scoreAsof ? '10-09 11:52 ~ 10-10 11:52' : '—', scoreAsof ? fmtKst(scoreAsof) : '—', '보관'],
    ['IOC probe 상태판', '수동 기록', '11-05 새벽', '—', '보관 · 수동 값'],
    ['RE 3계정 · 최O용 헷지', '아카이브', reAsof ? '07-07 ~ 07-13' : '—', [reAsof, choiAsof].filter(Boolean).map((v) => fmtKst(v!)).join(' · ') || '—', '보관'],
    ['MacBook 연구 원천', '수신기 · 경제성 · observer', '—', '—', '이 서버에서 읽을 수 없음'],
  ];

  /* ── alerts / state: today's problems only; retired legacy stays in the archive ── */
  const errors = (Array.isArray(snap?.errors) ? snap!.errors : []).filter((e): e is string => typeof e === 'string').slice(0, 5).map((e) => scrub(e));
  const alerts: HubAlert[] = errors.map((e) => ({ level: 'warn' as const, text: `원본 대시보드 오류: ${e}` }));
  const endMs = g1.periodTo ? Date.parse(`${g1.periodTo}T00:00:00+09:00`) : null;
  if (g1.process === 'inactive' && endMs !== null && now < endMs) alerts.push({ level: 'bad', text: 'G1 PAPER 프로세스가 기간 중에 멈춤', hint: g1.heartbeatAt ? `마지막 심장박동 ${fmtKst(g1.heartbeatAt)}` : '심장박동 기록 없음', at: g1.heartbeatAt });
  if (g1.data === 'stale') alerts.push({ level: 'warn', text: `G1 일일 보고가 늦음 — 마지막 ${g1.latestDay?.slice(5) ?? '—'}`, hint: '다음 날 00:50 무렵 작성되는 보고 기준', at: g1.latestAt });
  if (g1.data === 'missing' || g1.reasons.length) alerts.push({ level: 'warn', text: `G1 자료 일부를 읽지 못함 — ${g1.reasons.slice(0, 2).join(' · ') || '일일 보고 없음'}` });
  if (hsBad.length) alerts.push({ level: 'warn', text: `HS_N4 저장 결과 ${hsBad.length}건 검증 대기 (해시 불일치 또는 읽기 실패)`, hint: '자동 재채점 안 함' });
  if (snapshotStale && snap) alerts.push({ level: 'info', text: `원본 대시보드 갱신 실패 · 이전 값 ${fmtKst(snapshotAt ? new Date(snapshotAt).toISOString() : genAt)}` });
  if (!friends) alerts.push({ level: 'info', text: '친구 계정 스냅샷 없음 — 계정 수치는 원본 대시보드 기준', hint: '30분 타이머 확인' });
  else if (friends.ts && now - Date.parse(friends.ts) > 2 * HOUR_MS) alerts.push({ level: 'info', text: `친구 계정 스냅샷 ${agoFrom(friends.ts, now)} — 30분 주기보다 늦음`, at: friends.ts });
  if (lagging.length) alerts.push({ level: 'info', text: `친구 계정 수집 지연: ${lagging.map((a) => `${labelOf(a.name)} ${infraOf(a)!.text}`).join(' · ')}`, hint: `infra watch ${infra!.date}` });
  // 어제 순손실 계정은 위 친구 봇 표의 '어제 순익' 칸이 이미 보여 준다 — 같은 항목을 주의에 또 올리지 않는다.
  const alertState: HubState = alerts.some((a) => a.level === 'bad') ? 'down' : alerts.some((a) => a.level === 'warn') ? 'warn' : g1.process === 'unknown' && !accounts.length ? 'unknown' : 'ok';
  const lastActivity = latestIso(g1.heartbeatAt, iocAt, friends?.ts ?? genAt);

  /* ── page ── */
  const activeJobs = iocJobs.filter((j) => j.process === 'active');
  // Where IOC stands comes from the job feed (every ~/jobs IOC run, with its REPORT's conclusion), not only the 11/08
  // job list above — that list alone once told the tab-top recommendation 「IOC 연구 시작 전」 while a trigger was FOUND.
  const ioc = iocStanding(agentCards);
  const iocRunning = [...(ioc?.running ?? []).map((j) => j.plain?.title ?? j.name), ...activeJobs.map((j) => j.title)];
  const iocLatest = ioc?.latest ?? null;
  const iocSaid = (j: AgentJob): string => `${j.end?.slice(5, 10).replace('-', '/') ?? ''} ${j.plain!.title} ${j.plain!.conclusion}`.trim();
  // oldest first: 11/10 발사 규칙 찾음 → 11/11 그 규칙의 백테스트 실패
  const iocDone = ioc?.recent.length ? [...ioc.recent].reverse().map(iocSaid).join(' → ') : null;
  const iocFact = [
    iocDone ? `${iocDone}${iocLatest!.plain!.numbers.length ? ` (${iocLatest!.plain!.numbers.slice(0, 2).join(' / ')})` : iocLatest!.plain!.line ? ` — ${iocLatest!.plain!.line}` : ''}` : '',
    iocRunning.length ? `지금 진행 중: ${iocRunning.slice(0, 3).join(', ')}` : '진행 중인 작업 없음',
  ].filter(Boolean).join(' · ');
  const g1Fact = outcome ? `최종 ${outcome.chip}${outcome.pass === false ? ` — ${outcome.reasons[1] ?? outcome.reasons[0]}` : ''} · 기간 ${g1.daysDone ?? '?'}/${g1.daysNeeded}일 끝남`
    : g1.daysDone === null ? '—' : `${g1.daysDone}/${g1.daysNeeded}일 진행 중 · 아직 판정 전`;
  // One fact: where G1 stands against its 7-day clock. mid, IOC and friends each have their own tile right below.
  // 정하실 일은 빗썸 실거래 시작 하나뿐. 지난 실험(G1·HS_N4)의 확인 항목은 보관으로 내려갔다.
  const board = boardSection({ cards: agentCards, g1: outcome ? { ...outcome, at: g1.verdict?.at ?? null } : null, now });
  const volmax = await readVolmax(deps, now);
  const decision = volmax.decision;
  const kpis: HubKpi[] = [];
  // Quant 피드(엔진 3개 · 확인할 일 · 작업 기록 · 잡 · 재고) → 친구 봇 → 모의·이벤트(접힘) → 기록(접힘). 오너 결정 · 다음 할 일은 화면 쪽(TabNext)이 둔다.
  // 옛 Han 카드(dashboard_v2 의 han 블록, 11/18 이후 멈춤)와 IOC 고정 문구는 피드의 엔진 카드 · 잡 표가 대신한다.
  // 판정 · 아카이브 · 에이전트 진행 기록은 맨 아래 「지난 자료」 하나로 접는다 (화면에서는 루프 기록 다음).
  // The owner snapshot is already read via the allowlisted GET; no additional upstream is needed.
  const ownerSections = !snapshotStale ? tabs.find(t => t.tab === 'now')?.sections ?? [] : [];
  const ownerFriends = ownerSections.find(s => s.id === 'friends' && s.kind === 'friends');
  const ownerFriendSection = (s: { rows: Record<string, unknown>[]; asof: string | null }): HubSection => s.rows.length ? friendTable(s.rows.slice(0, 60).map((r): FriendRow => ({
    label: scrub(r.label, 80) || '이름 확인 불가', exchange: scrub(r.exchange, 30) || '확인 불가',
    y: num(r.y), n7: num(r.n7), today: s.asof && fmtDate(s.asof) === today ? num(r.today) : null, n30: num(r.n30), n30Days: num(r.n30Days) ?? 0,
    capital: num(r.capital), syms: '', seen: s.asof ? fmtKst(s.asof) : '확인 불가',
    days: Array.isArray(r.days) ? r.days.map(num) : [],
    dates: Array.isArray(r.dates) ? r.dates.map(d => /^\d{2}-\d{2}$/.test(String(d)) ? `0000-${d}` : scrub(d, 10)) : [],
    symbols: Array.isArray(r.symbols) ? r.symbols.map(x => scrub(x, 20)) : [],
  })), `실계좌 관측 · 우리 계정과 합산하지 않음 · ${s.asof ? `관측 ${fmtKst(s.asof)}${now - Date.parse(s.asof) > 2 * HOUR_MS ? ' · 이전 자료' : ''}` : '관측 시각 확인 불가'}`, '', s.asof && fmtDate(s.asof) === today ? fmtClock(s.asof) : '') : sec.text('디떱봇', '확인 불가', { open: true });
  const snapshotFriends = ownerFriends?.rows.length ? ownerFriendSection(ownerFriends) : null;
  const ownerAws = ownerSections.find(s => s.id === 'aws');
  const feedSections = feed.sections.map(s => {
    // A failed refresh may retain a v2 snapshot: its structured trial must never
    // turn back into the legacy status reader's calendar-today trial row.
    if (ownerSnapshotV2(snap) && s.kind === 'cards' && /^우리 계정/.test(s.title)) return {
      ...s, items: s.items.map(item => ({ ...item, rows: item.rows.filter(row => row.label !== '오늘 시험 손익') })),
    };
    if (s.title !== 'AWS 수집 상태' || s.note !== '수집 자료 확인 불가' || !ownerAws?.rows.length) return s;
    const old = !ownerAws.asof || now - Date.parse(ownerAws.asof) > 30 * 60_000;
    return sec.cards('AWS 수집 상태', ownerAws.rows.slice(0, 4).map((r): HubCardItem => ({
      title: scrub(r.exchange, 30) || '확인 불가',
      badge: old ? '이전 자료' : ['정상', '멈춤', '지연', '점검 중'].includes(String(r.state)) ? String(r.state) : '확인 불가',
      badgeTone: old ? 'warn' : r.status === 'ok' ? 'ok' : r.status === 'bad' ? 'bad' : 'warn',
      rows: [{ label: '마지막 수신', value: scrub(r.last, 40) || '확인 불가' }, { label: '오늘 빠진 시간', value: ownerSnapshotV2(snap) ? gapValue(r.today_gap_seconds) : scrub(r.gap, 40) || '확인 불가' }],
    })), { cols: 3, open: true, note: ownerAws.asof ? `점검 ${fmtKst(ownerAws.asof)}${old ? ' · 갱신 확인 필요' : ''}` : '점검 시각 확인 불가' });
  });
  const ownerView = snapshotStale ? null : ownerSnapshotSections(snap, now, feed.sections, s => ownerFriendSection({ rows: objs(s.rows), asof: toIso(s.asof) }));
  const isAccount = (s: HubSection) => s.kind === 'cards' && /^우리 계정/.test(s.title);
  const isAws = (s: HubSection) => s.kind === 'cards' && s.title === 'AWS 수집 상태';
  const feedDetails = feedSections.filter(s => !isAccount(s) && !isAws(s));
  const fallbackFriends = !fr.value?.accts.length && snapshotFriends ? snapshotFriends
    : botRows.length ? friendsTable : sec.text('디떱봇', '확인 불가', { open: true });
  const sections: HubSection[] = ownerView?.sections ?? [
    ...feedSections.filter(isAccount), fallbackFriends,
    ...feedSections.filter(isAws),
  ];
  const older: HubSection[] = [
    ...(ownerView?.past ?? []), ...feedDetails.map(s => ({ ...s, open: false })),
    ...volmax.top.map(s => ({ ...s, open: false })), ...volmax.rest.map((x) => ({ ...x, open: false })),
    ...logSections(agentCards, now).map((x) => ({ ...x, open: false })),
  ];
  const past: HubSection[] = [{ ...board, open: false }];
  // The final result sits first, right under the headline: chip + why + what next. Trading stays in the QUANT chat.
  if (outcome) past.push(sec.cards('G1 최종 판정', [{
    title: 'G0b V4 · 7일 모의 거래 결과', badge: outcome.chip, badgeTone: outcome.pass === true ? 'ok' : outcome.pass === false ? 'bad' : 'warn', stack: true,
    sub: `${g1.periodFrom ? `${g1.periodFrom.slice(5).replace('-', '/')}–${g1.periodTo?.slice(5).replace('-', '/') ?? '?'}` : '기간 미상'} · 실주문 없음 · 결과 ${fmtKst(g1.verdict!.at)}`,
    rows: [
      { label: '이유', value: outcome.reasons.join('\n'), status: outcome.pass === true ? 'ok' : outcome.pass === false ? 'bad' : 'warn' },
      { label: '다음에 할 일', value: outcome.next },
    ],
    note: '기준별 실제값·기준값은 아래 8개 기준 · 실거래·새 모의 거래 시작만 QUANT 채팅에서 승인',
  }], { cols: 2, open: false }));
  if (g1Steps.length) past.push(sec.steps(`G1 PAPER 7일 — ${g1.latestDay ? `${g1.latestDay.slice(5).replace('-', '/')}까지 완료` : '진행 미상'}`, g1Steps, { open: false, note: `최종 판정 ${finalAt}` }));
  past.push(sec.cards('지금 검증 중', [g1Card, modelCard], { cols: 2, open: false, note: 'PAPER 전용 · 실주문 없음' }));
  if (g1.criteria.length) past.push(sec.list(outcome ? '8개 기준 — 최종 · 실제값 / 기준값' : '8개 기준 — 중간 현황 · G0b V4 페이퍼(G1)', g1CriteriaItems(g1), { open: false, note: `전략 G0b V4 · 페이퍼 런 G1 · 실주문 없음 · 체결 모형 중간(mid), 8번만 비관(pess) · 단위: 평균·구간 bp(수수료 8bp 뺀 뒤, 1bp=0.01%) · 낙폭 원(KRW) · ${outcome ? '최종 판정 기준 · 사전에 고정한 기준 그대로' : '판정 아님 · 규칙 변경 근거로 쓰지 않음'} · 출처 G1_PREREG §4` }));
  // The 11/08 diagnosis jobs (all ended) fold away; every IOC run with its conclusion is in the agent cards right below.
  past.push(sec.table('HS_N4 저장 결과 — HOLD 3일', ['구간 (KST)', '회차', '결과', 'NONBN_COMB P / R / n', 'COMB P / R / n', '위약 P', '해시'], hsRows, { open: false, num: [], note: 'FOUND 는 정해 둔 재현 기준일 뿐 — 거래소 시각 기준 · 다른 팩에 노출된 날 · 독립성 미검증 · 실거래 허가나 수익 인증이 아님' }));
  if (accounts.length) past.push(sec.cards('친구 계정 관측 상세', cards, { cols: 3, open: false, note: friendNote }));
  if (equityChart) past.push({ ...equityChart, title: '친구 계정 자본 추이 (원가 기준, 억)', open: false });
  if (dailyChart) past.push({ ...dailyChart, title: '친구 계정 일별 순익 (원) 30일', open: false });
  past.push(sec.table('자료 신선도', ['자료', '종류', '측정 구간', '파일 · 관측 시각', '상태'], freshRows, { open: false, note: '자료마다 자기 시계 — 원본 대시보드가 새로 만들어져도 안의 실험이 최신이라는 뜻은 아님' }));
  past.push(sec.table('아카이브 — 옛 PAPER 실험 9개', ['유닛', '역할', '지금', '정지 확인 (11-08 21:22)'], legacyRows, { open: false, note: '10월 실험 · 의도된 정지 · 실패 이력은 보존 (v9pp-ex) · 지금 장애 목록에서는 제외' }));
  if (sgTable) past.push(tableSection(sgTable, { title: '아카이브 — 10월 A/B 24h 스코어', open: false, note: '창 10-09 11:52 ~ 10-10 11:52 KST' }));
  past.push(sec.list('원본 대시보드의 붉은 타일 — 이유별', redItems, { open: groups.other.length > 0, note: snap ? `${redN}개 · 지금 장애 ${groups.other.length}` : '원본 대시보드 응답 없음' }));
  past.push(sec.raw('원본 보기 (QUANT 대시보드)', '/hub/p/quant/', { embed: true, note: '읽기 전용 · RE 아카이브·최O용 헷지·업비트 탭은 여기서' }));

  // 맨 아래 보관: 오너가 정리한 지난 실험 4개 (G1 은 판정 이유의 숫자를 자료에서 가져온다)
  const g1Why = outcome?.reasons.find((r) => /시간\s*초과/.test(r))?.match(/시간\s*초과[^()]*?\d+(?:\.\d+)?%/)?.[0] ?? null;
  const archiveRows = ARCHIVE_ITEMS.map((i) => [i.name, i.name === 'G1 페이퍼' && g1Why ? `${i.result} · ${g1Why}` : i.result, i.when]);
  older.push(...past, sec.table('보관 — 지난 실험', ['실험', '결과', '언제'], archiveRows, { open: false, wrap: [1], note: '끝났거나 멈춘 항목 · 위 접힌 섹션에 옛 자료가 남아 있음' }));
  sections.push({ kind: 'group', title: `지난 자료 · 기록 ${older.length}개`, note: '판정 · 아카이브 · 에이전트 진행 기록 · 원본 대시보드', open: false, sections: older });

  const metrics: Record<string, HubMetricValue> = { 'G1': g1Fact, 'mid': mid?.mean === null || mid?.mean === undefined ? '—' : fmtBp(mid.mean), 'IOC 연구': iocFact, '친구 계정': accounts.length };
  if (lastActivity) metrics['생성'] = agoFrom(lastActivity, now);
  metrics['Quant 피드'] = feed.ageMin === null ? '자료 없음' : `${fmtInt(feed.ageMin)}분 전`;
  // 피드가 없거나 30분 넘게 멈췄거나 확인할 일이 있으면 탭 상태도 주의 (머리 문장이 이유를 말한다 — 주의 목록에 또 올리지 않는다).
  const state: HubState = alertState === 'down' ? 'down' : feed.missing || feed.stale || feed.issues > 0 ? 'warn' : alertState;
  const feedSrc: HubSource = { name: 'quant-status/status.json', ok: !feed.missing && !feed.stale, ms: Math.max(0, deps.now() - t0), ...(feed.missing ? { error: feed.missing } : feed.stale ? { error: `${feed.ageMin === null ? '시각 모름' : `${fmtInt(feed.ageMin)}분 전`} · 30분 넘음` } : {}) };
  const researchCardsSrc: HubSource = { name: '연구 점검 자료', ok: quantResearch.ok, ms: Math.max(0, deps.now() - t0), ...(quantResearch.why ? { error: quantResearch.why } : {}) };
  const researchSrc: HubSource = { name: 'G1 · IOC 연구 파일', ok: g1.reasons.length === 0, ms: Math.max(0, deps.now() - t0), ...(g1.reasons.length ? { error: g1.reasons.slice(0, 2).join(' · ') } : {}) };
  const headline = ownerView ? '우리 계정 · 디떱봇 · 수집 상태' : feed.headline;
  const ownerLiveAccounts = ownerView && ownerSnapshotV2(snap) ? ownerView.sections.flatMap(s => isAccount(s) && s.kind === 'cards' ? s.items.filter(item => item.sub?.startsWith('실계좌')) : []) : null;
  const tag = ownerLiveAccounts ? ownerLiveAccounts.some(item => item.title === '한') ? HAN_LIVE_TAG : ownerLiveAccounts.length ? '실계좌 LIVE' : 'PAPER' : feed.real ? HAN_LIVE_TAG : 'PAPER';
  return { id: 'quant', name: 'QUANT', state, lastActivity, metrics, alerts: sortAlerts(alerts), links, sources: [source, friendsSrc, researchSrc, researchCardsSrc, agentSrc, feedSrc], tag, quantCollect, quantResearch, page: page(headline, decision, kpis, sections) };
}

const addDay = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const genAtOf = (snap: Record<string, unknown> | null): string | null => (snap ? toIso(snap.generated_at) : null);
/** A worker's `STATUS: BLOCKED: <english reason>` → the Korean part only (the English stays in the REPORT). */
function plainStatus(s: string): string {
  const head = s.split(':')[0]!.trim().toUpperCase();
  const ko = head === 'DONE' ? '보고서 완료' : head === 'BLOCKED' ? '막힘 — 보고서에 이유' : head === 'FAIL' ? '실패 — 보고서 확인' : '보고서 있음';
  return /[가-힯]/.test(s) ? `${ko} · ${s.slice(s.indexOf(':') + 1).trim().slice(0, 80)}` : ko;
}
const plainErr = (e: string): string => (/[가-힯]/.test(e) ? e : '읽기 실패');

/** What each legacy unit was (spec §6), in plain Korean. */
const LEGACY_ROLE: Record<string, string> = {
  'v9flws-sh': '취소 없는 위험 태그 (그림자)', 'v9flws-a1': '1틱 접근 시 오래된 호가 취소', 'v9flws-a2': '2틱 접근 시 오래된 호가 취소',
  'v9flwf-ex': '기본 대조군', 'v9mk4-m0r': '선물 당김 없는 기준군', 'v9mk4-m3': '선물 불리 100ms·1틱 당김', 'v9mk4-pc': '방향 뒤집은 위약군',
  'v9pp2-ex': '4종 시범 재시험', 'v9pp-ex': '앞선 시범',
};
/** Spec §6 record for units the stop evidence file does not list. */
const LEGACY_STOP: Record<string, string> = {
  'v9flws-sh': '이미 inactive · disabled', 'v9flws-a1': '이미 inactive · disabled', 'v9flws-a2': '이미 inactive · disabled', 'v9flwf-ex': '이미 inactive · disabled',
  'v9mk4-m0r': 'inactive · static', 'v9mk4-m3': 'inactive · static', 'v9mk4-pc': 'inactive · static', 'v9pp2-ex': 'inactive · disabled', 'v9pp-ex': '이미 failed · disabled (이력 보존)',
};
