/**
 * 팀 물량 카드 — 순수 로직(화면 없음). /api/v2/flow/team 응답(scripts/team_flow_watch.py summary)을
 * "관찰(잔고·이동) / 소유 추정(라벨 근거) / 매도 추정(스왑 확인)" 세 층으로 갈라 읽는다. 라벨 DB·수집기는 건드리지 않는다.
 *  - 거래소 도착 ≠ 매도. 컨트랙트/라우터 이동 ≠ 스왑. swap=null 은 '미확인' 이지 '아님' 이 아니다.
 *  - 비율 분모 = 추적 지갑 잔고 + 7일 유출(공급 아님). 분모 0 이면 비율을 만들지 않는다. 잔고 조회 실패(null)는 0 이 아니다.
 */
import { AUDIT, REGISTRY, type AuditEntry, type RegistryEntry } from './label-evidence';

export type Ev = { ts: number; wallet: string; src?: string | null; kind: string; dest: string; hops?: number | null; amt?: number | null; usd?: number | null; tx?: string | null; role?: string | null; swap?: boolean | null };
export type Wallet = { addr: string; label: string; cat?: string | null; bal: number | null };
export type Woke = { ts: number; addr: string; label: string; days: number | null; kind: string; dest: string; swap?: boolean | null; usd: number | null; follow: string | null };
export type Dormant = { n: number; still: number; amt: number; pct: number | null; src?: string; woke: Woke[] } | null;
export type Coin = {
  sym: string; chain: string; held: boolean; dormant: Dormant; status: string; line: string;
  remaining: number | null; held_now: number | null; cex: number; dex: number; dex_sell: number; dex_move: number; dex_unk: number; bridge: number; other: number; total: number;
  last_risky: number | null; bar: Record<string, number>; events: Ev[]; wallets: Wallet[]; n_wallets: number; explorer: string;
};
export type TeamApi = { ts: number; days: number; coins: Coin[]; label_snapshot: string; rules?: Record<string, unknown>; _meta?: { complete?: boolean; age_s?: number; label_snapshot?: string; engine?: string } };

export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/* ───────── 숫자 글자(원본 page.tsx 와 같은 규칙) ───────── */
export const kr = (x: unknown): string => {
  if (!isNum(x)) return '—';
  if (x >= 1e8) return (x / 1e8).toFixed(1) + '억';
  if (x >= 1e4) return Math.round(x / 1e4).toLocaleString('ko-KR') + '만';
  return Math.round(x).toLocaleString('ko-KR');
};
export const pct = (x: unknown): string => (isNum(x) ? (x * 100 >= 10 ? (x * 100).toFixed(0) : (x * 100).toFixed(1)) + '%' : '—');
export const usd = (v: unknown): string => {
  if (!isNum(v)) return '';
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${Math.round(v).toLocaleString('en-US')}`;
};
/** KST MM-DD HH:MM (ts 초) */
export const hm = (ts?: number | null): string => {
  if (!isNum(ts) || ts <= 0) return '';
  const d = new Date(ts * 1000 + 9 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};
export const shortAddr = (a: string): string => (a && a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a || '');

/* ───────── 이동 사건의 뜻(매도 추정과 분리) ───────── */
export type SemCode = 'cex' | 'cex_med' | 'dex_swap' | 'dex_move' | 'dex_unk' | 'bridge' | 'move';
export type Sem = { code: SemCode; label: string; /** 매도로 볼 수 있나: swap=확인 스왑, no=아님(이동), unverified=미확인 */ sale: 'swap' | 'no' | 'unverified'; tone: 'bad' | 'warn' | 'mut' };
export function evSem(e: Pick<Ev, 'kind' | 'swap' | 'dest'>): Sem {
  switch (e.kind) {
    case 'cex': return { code: 'cex', label: '거래소 도착', sale: 'unverified', tone: 'bad' };
    case 'cex_med': return { code: 'cex_med', label: '거래소 도착(입금주소 추정)', sale: 'unverified', tone: 'warn' };
    case 'dex':
      if (e.swap === true) return { code: 'dex_swap', label: '확인 스왑(대금 회수)', sale: 'swap', tone: 'bad' };
      if (e.swap === false) return { code: 'dex_move', label: '컨트랙트로 이동(스왑 아님)', sale: 'no', tone: 'mut' };
      return { code: 'dex_unk', label: 'DEX 도착(스왑 미확인)', sale: 'unverified', tone: 'warn' };
    case 'bridge': return { code: 'bridge', label: '브리지', sale: 'no', tone: 'mut' };
    default: return { code: 'move', label: '이동', sale: 'no', tone: 'mut' };
  }
}
/** 사건 한 줄 "어디로" 글자 — 원본 dexWhere 와 같은 사실을, 매도 단정 없이 */
export function evWhere(e: Ev): string {
  const s = evSem(e);
  const hops = isNum(e.hops) && e.hops >= 2 ? `${e.hops}홉 → ` : '';
  if (s.code === 'move') return e.dest;
  if (s.code === 'bridge') return hops + '브리지';
  return `${hops}${e.dest} · ${s.label}`;
}

/* ───────── 소유 근거 등급(라벨 ≠ 소유 증거) ───────── */
export type OwnerCls = 'confirmed' | 'external' | 'inferred' | 'labeled' | 'watch' | 'unverified';
export type OwnerGroup = 'team' | 'mm' | 'cluster';
export type Owner = {
  cls: OwnerCls; group: OwnerGroup; ko: string; groupKo: string;
  /** 근거 출처 이름·시각(없으면 '출처 없음') */ source: string; asof: string | null;
  registry?: RegistryEntry; audit?: AuditEntry; note?: string;
};
export const CLS_KO: Record<OwnerCls, string> = {
  confirmed: '확정(근거 등록부)', external: '외부 태그 · 소유 미확증', inferred: '추정(내부 휴리스틱)', labeled: '라벨상 · 근거 미표시', watch: '관찰 대상', unverified: '미확정',
};
export const GROUP_KO: Record<OwnerGroup, string> = { team: '팀 · 락 · 내부자', mm: 'MM(마켓메이커)', cluster: '미확정 클러스터 · 관찰' };
export const GROUP_ORDER: OwnerGroup[] = ['team', 'mm', 'cluster'];

const MMISH = /wintermute|\bmm\b|마켓\s*메이커|봇|bot|데스크/i;
export function ownerClass(chain: string, addr: string, cat?: string | null, label?: string | null): Owner {
  const a = (addr || '').toLowerCase();
  const key = `${chain}:${a}`;
  const au = AUDIT.entries[key];
  if (au) {
    const mm = /^mm/.test(au.actor);
    const cls: OwnerCls = au.class === 'external-claimed' ? 'external' : au.class === 'inferred' ? 'inferred' : 'unverified';
    const group: OwnerGroup = mm ? 'mm' : 'cluster';
    return { cls, group, ko: CLS_KO[cls], groupKo: GROUP_KO[group], source: AUDIT.file, asof: AUDIT.asof, audit: au, note: au.caveat };
  }
  const reg = REGISTRY.entries.find((r) => r.chain === chain && r.addr.toLowerCase() === a);
  if (reg) return { cls: 'confirmed', group: 'team', ko: CLS_KO.confirmed, groupKo: GROUP_KO.team, source: REGISTRY.file, asof: REGISTRY.date, registry: reg, note: reg.note };
  const c = (cat || '').toLowerCase();
  if (c === 'team' || c === 'insider' || c === 'lock') return { cls: 'labeled', group: 'team', ko: CLS_KO.labeled, groupKo: GROUP_KO.team, source: '출처 없음(엔진 라벨 cat=' + c + ')', asof: null };
  if (c === 'mm' || MMISH.test(label || '')) return { cls: 'unverified', group: 'mm', ko: CLS_KO.unverified, groupKo: GROUP_KO.mm, source: '출처 없음(라벨 글자만)', asof: null };
  if (c === 'watch') return { cls: 'watch', group: 'cluster', ko: CLS_KO.watch, groupKo: GROUP_KO.cluster, source: '출처 없음(관찰 목록)', asof: null };
  return { cls: 'unverified', group: 'cluster', ko: CLS_KO.unverified, groupKo: GROUP_KO.cluster, source: '출처 없음', asof: null };
}

/* ───────── 주소 단위로 합치기(지갑 목록 + 사건 출발지) ───────── */
export type Entity = {
  addr: string; chain: string; sym: string;
  /** 원문 라벨 전부(지갑 목록 라벨 + 사건의 잘린 라벨) — 하나도 고치지 않는다 */ labels: string[];
  cat: string | null; /** null = 잔고 조회 실패 또는 잔고 미추적 */ bal: number | null; inWallets: boolean;
  owner: Owner; events: Ev[]; lastTs: number | null;
  sums: Record<SemCode, { n: number; amt: number; usd: number }>;
};
const emptySums = (): Entity['sums'] => ({ cex: z(), cex_med: z(), dex_swap: z(), dex_move: z(), dex_unk: z(), bridge: z(), move: z() });
const z = () => ({ n: 0, amt: 0, usd: 0 });

export function entities(c: Coin): Entity[] {
  const by = new Map<string, Entity>();
  const get = (addr: string, label: string | null, cat: string | null, inW: boolean, bal: number | null) => {
    const k = addr.toLowerCase();
    let e = by.get(k);
    if (!e) {
      e = { addr, chain: c.chain, sym: c.sym, labels: [], cat, bal, inWallets: inW, owner: ownerClass(c.chain, addr, cat, label), events: [], lastTs: null, sums: emptySums() };
      by.set(k, e);
    }
    if (label && !e.labels.includes(label)) e.labels.push(label);
    if (inW) { e.inWallets = true; e.bal = bal; if (cat) e.cat = cat; e.owner = ownerClass(c.chain, addr, e.cat, e.labels[0] || label); }
    return e;
  };
  for (const w of c.wallets || []) get(w.addr, w.label, w.cat ?? null, true, isNum(w.bal) ? w.bal : null);
  for (const ev of c.events || []) {
    if (!ev.src) continue;
    const e = get(ev.src, ev.wallet, null, false, null);
    e.events.push(ev);
    const s = evSem(ev).code;
    e.sums[s].n++; e.sums[s].amt += isNum(ev.amt) ? ev.amt : 0; e.sums[s].usd += isNum(ev.usd) ? ev.usd : 0;
    e.lastTs = Math.max(e.lastTs ?? 0, ev.ts || 0) || null;
  }
  const rank: Record<OwnerGroup, number> = { team: 0, mm: 1, cluster: 2 };
  return [...by.values()].sort((x, y) => rank[x.owner.group] - rank[y.owner.group] || (y.lastTs ?? 0) - (x.lastTs ?? 0) || (y.bal ?? -1) - (x.bal ?? -1));
}
export function groupEntities(list: Entity[]): { group: OwnerGroup; ko: string; items: Entity[] }[] {
  return GROUP_ORDER.map((g) => ({ group: g, ko: GROUP_KO[g], items: list.filter((e) => e.owner.group === g) })).filter((g) => g.items.length);
}

/* ───────── 관찰 수량: 분모를 밝히고, 모르면 비율을 만들지 않는다 ───────── */
export type Seg = { k: 'held' | 'cex' | 'swap' | 'dexmove' | 'other'; ko: string; amt: number; share: number | null };
export type Coverage = {
  /** 분모(추적 잔고 + 7일 유출) — 0 이하면 null */ denom: number | null; denomKo: string;
  heldNow: number | null; remaining: number | null; remainingNote: string | null;
  nTracked: number; nListed: number; nBalKnown: number; nBalFailed: number; nNotListed: number;
  segs: Seg[]; note: string | null;
};
export function coverage(c: Coin): Coverage {
  const ws = c.wallets || [];
  const nBalKnown = ws.filter((w) => isNum(w.bal)).length;
  const nBalFailed = ws.length - nBalKnown;
  const nNotListed = Math.max(0, (c.n_wallets || 0) - ws.length);
  const total = isNum(c.total) && c.total > 0 ? c.total : null;
  const held = isNum(c.held_now) ? c.held_now : null;
  const parts: [Seg['k'], string, number][] = [
    ['held', '추적 잔고(남음)', held ?? 0], ['cex', '거래소 도착', c.cex || 0], ['swap', '확인 스왑', c.dex_sell || 0],
    ['dexmove', 'DEX 이동·미확인', (c.dex_move || 0) + (c.dex_unk || 0)], ['other', '그 밖·브리지', (c.other || 0) + (c.bridge || 0)],
  ];
  const segs: Seg[] = parts.map(([k, ko, amt]) => ({ k, ko, amt, share: total ? amt / total : null }));
  const remaining = isNum(c.remaining) ? c.remaining : null;
  const remainingNote = remaining !== null && held !== null && Math.abs(remaining - held) > 1 ? '남음 = 설정된 일부 지갑 합(추적 잔고와 다름)' : null;
  let note: string | null = null;
  if (!total) note = nBalFailed > 0 ? `관찰 수량 0 — 잔고 조회 실패 ${nBalFailed}곳(0 아님) · 7일 이동 없음` : ws.length === 0 ? '잔고 추적 지갑 없음 · 7일 이동 없음' : '추적 잔고 0 · 7일 이동 없음';
  else if (nBalFailed > 0) note = `잔고 조회 실패 ${nBalFailed}곳은 분모에 빠짐(0 아님)`;
  return {
    denom: total, denomKo: `추적 ${ws.length}곳 잔고 + ${7}일 유출 · 공급 아님`, heldNow: held, remaining, remainingNote,
    nTracked: c.n_wallets || 0, nListed: ws.length, nBalKnown, nBalFailed, nNotListed, segs, note,
  };
}

/* ───────── 관찰 요약(엔진 '매도 중' 판정과 분리) ───────── */
export type Obs = { n48: number; n7: number; nSwap7: number; usdCex7: number; usdSwap7: number; lastTs: number | null; chip: string; tone: 'bad' | 'warn' | 'ok' };
export function observe(c: Coin, nowSec: number): Obs {
  const evs = (c.events || []).filter((e) => e.role !== 'routine');
  const arrive = evs.filter((e) => ['cex', 'cex_med', 'dex_unk', 'dex_swap'].includes(evSem(e).code));
  const n48 = arrive.filter((e) => nowSec - e.ts <= 48 * 3600).length;
  const n7 = arrive.filter((e) => nowSec - e.ts <= 7 * 86400).length;
  const sw7 = evs.filter((e) => evSem(e).code === 'dex_swap' && nowSec - e.ts <= 7 * 86400);
  const cx7 = evs.filter((e) => ['cex', 'cex_med'].includes(evSem(e).code) && nowSec - e.ts <= 7 * 86400);
  const lastTs = evs.reduce<number | null>((m, e) => (m === null || e.ts > m ? e.ts : m), null);
  const chip = n48 ? `48시간 거래소·DEX 도착 ${n48}건` : n7 ? `7일 도착 ${n7}건` : lastTs ? `7일 도착 없음 · 마지막 ${hm(lastTs)}` : '30일 이동 기록 없음';
  return { n48, n7, nSwap7: sw7.length, usdCex7: cx7.reduce((s, e) => s + (isNum(e.usd) ? e.usd : 0), 0), usdSwap7: sw7.reduce((s, e) => s + (isNum(e.usd) ? e.usd : 0), 0), lastTs, chip, tone: n48 ? 'bad' : n7 ? 'warn' : 'ok' };
}
/** 엔진 status 글자의 색(원본 tone) — 판정 자체는 엔진 것, 화면은 '엔진 판정' 이라 적는다 */
export const engineTone = (st: string) => (st === '매도 중' ? 'bad' : st === '매도 뜸함' ? 'warn' : 'ok');

/* ───────── 정렬·필터 ───────── */
export type SortKey = 'recent' | 'cex7' | 'swap7' | 'held' | 'sym';
export const SORT_KO: Record<SortKey, string> = { recent: '최근 도착순', cex7: '7일 거래소 도착($)', swap7: '7일 확인 스왑($)', held: '추적 잔고 큰 순', sym: '이름순' };
export type Filter = 'all' | 'moving' | 'held' | 'swap' | 'nodenom' | 'unverified';
export const FILTER_KO: Record<Filter, string> = { all: '전체', moving: '7일 도착 있음', held: '보유 코인', swap: '확인 스왑 있음', nodenom: '잔고 모름', unverified: 'MM·미확정 이동' };

export function applyView(coins: Coin[], o: { q: string; sort: SortKey; filter: Filter; chain: string | null; nowSec: number }): Coin[] {
  const q = o.q.trim().toLowerCase();
  let list = coins.filter((c) => !o.chain || c.chain === o.chain);
  if (q) list = list.filter((c) => c.sym.toLowerCase().includes(q) || (c.wallets || []).some((w) => w.label.toLowerCase().includes(q) || w.addr.toLowerCase().includes(q)) || (c.events || []).some((e) => e.wallet.toLowerCase().includes(q) || e.dest.toLowerCase().includes(q)));
  const ob = new Map(list.map((c) => [c, observe(c, o.nowSec)] as const));
  const cv = new Map(list.map((c) => [c, coverage(c)] as const));
  switch (o.filter) {
    case 'moving': list = list.filter((c) => (ob.get(c)!.n7 || 0) > 0); break;
    case 'held': list = list.filter((c) => c.held); break;
    case 'swap': list = list.filter((c) => (ob.get(c)!.nSwap7 || 0) > 0); break;
    case 'nodenom': list = list.filter((c) => cv.get(c)!.denom === null); break;
    case 'unverified': list = list.filter((c) => entities(c).some((e) => e.owner.group !== 'team' && e.events.length)); break;
  }
  const cmp: Record<SortKey, (a: Coin, b: Coin) => number> = {
    recent: (a, b) => (ob.get(b)!.lastTs ?? 0) - (ob.get(a)!.lastTs ?? 0),
    cex7: (a, b) => ob.get(b)!.usdCex7 - ob.get(a)!.usdCex7,
    swap7: (a, b) => ob.get(b)!.usdSwap7 - ob.get(a)!.usdSwap7,
    held: (a, b) => (cv.get(b)!.heldNow ?? -1) - (cv.get(a)!.heldNow ?? -1),
    sym: (a, b) => a.sym.localeCompare(b.sym),
  };
  return [...list].sort((a, b) => cmp[o.sort](a, b) || a.sym.localeCompare(b.sym));
}

/** 전 종목 최근 이동(옆 목록) — 뜻별로 갈라 담는다 */
export type Rec = { e: Ev; sym: string; chain: string; ex: string; sem: Sem };
export function recentAcross(coins: Coin[], n = 30): { arrive: Rec[]; swap: Rec[]; move: Rec[] } {
  const all: Rec[] = coins.flatMap((c) => (c.events || []).filter((e) => e.role !== 'routine').map((e) => ({ e, sym: c.sym, chain: c.chain, ex: c.explorer, sem: evSem(e) })))
    .sort((a, b) => (b.e.ts || 0) - (a.e.ts || 0));
  return {
    arrive: all.filter((r) => r.sem.code === 'cex' || r.sem.code === 'cex_med').slice(0, n),
    swap: all.filter((r) => r.sem.code === 'dex_swap').slice(0, n),
    move: all.filter((r) => r.sem.code === 'dex_unk' || r.sem.code === 'dex_move').slice(0, n),
  };
}

/** 라벨 근거 집계(띠) */
export function evidenceCounts(coins: Coin[]): Record<OwnerCls, number> {
  const seen = new Set<string>();
  const out: Record<OwnerCls, number> = { confirmed: 0, external: 0, inferred: 0, labeled: 0, watch: 0, unverified: 0 };
  for (const c of coins) for (const e of entities(c)) { const k = `${e.chain}:${e.addr.toLowerCase()}`; if (seen.has(k)) continue; seen.add(k); out[e.owner.cls]++; }
  return out;
}

/** 탐색기 주소/tx 링크 — explorer 가 비면 체인별 공개 탐색기 */
const PUB: Record<string, string> = { ethereum: 'https://etherscan.io', bsc: 'https://bscscan.com', base: 'https://basescan.org', arbitrum: 'https://arbiscan.io', polygon: 'https://polygonscan.com', solana: 'https://solscan.io' };
export const explorerBase = (c: Pick<Coin, 'explorer' | 'chain'>) => c.explorer || PUB[c.chain] || null;
