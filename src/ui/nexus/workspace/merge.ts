/**
 * 코인 작업대 목록 — 네 원천을 종목 기준으로 합친다(읽기 전용, 숫자 재계산 없음).
 *  /api/watch(22종: 가격·등급·척추·라벨·알림) ∪ /api/v2/bubble/list(63종: 판정·엔진 사유·가격·칩·30일 팀 이동·디떱 등급·자료 시각)
 *  ∪ /api/v2/flow/team(93종: 엔진 판정·7일 거래소·보유) ∪ /api/v2/basket(14종: 포렌식 판정·보유 구성·가격 대체)
 *  빈 칸은 0 이 아니라 null → 화면에서 "미측정"/"미관측". 판정 우선순위: 보유자 지도 → 바스켓 포렌식 → (없음).
 *  가격 우선순위: 감시(실시간 24H·거래대금) → 지도 첫 체인 price(E1, 11-14) → 바스켓.
 */
export type Verdict = '운전' | '분배' | '매집' | '방치' | '멈춤' | string;
export type Row = {
  sym: string;
  /** 지도·팀·감시에 적힌 체인들(중복 제거) */ chains: string[];
  /** 지도 기본 체인(첫 체인) 또는 감시 체인 */ chain: string | null;
  ca: string | null;
  verdict: Verdict | null; verdictSrc: 'bubble' | 'basket' | null; verdictSub: string | null;
  /** 엔진 판정 사유 원문(지도 첫 체인 reasons) */ reasons: string[];
  px: number | null; chg: number | null; vol: number | null; priceReason: string | null; pxSrc: 'watch' | 'bubble' | 'basket' | null;
  grade: string | null; score: number | null; crimeReason: string | null; riskN: number;
  teamPct: number | null; /** 팀% 분해(총공급 기준) — 바스켓 구성(팀/락·베스팅/내부자) 또는 지도 칩(팀·금고만) */ teamBreak: { team: number | null; lock: number | null; insider: number | null; mm: number | null; src: 'bubble' | 'basket' } | null; cexPct: number | null; dwfPct: number | null; drivePct: number | null; mmPct: number | null; dormantPct: number | null;
  /** 30일 팀 묶음 → 거래소+DEX % */ team30: number | null; /** 그 중 거래소만 % */ team30Cex: number | null; /** 지도 운전 칩 지갑 수 */ driveN: number | null;
  dwfTier: string | null; held: boolean; isFinale: boolean;
  spine: { ts: number | null; title: string | null; tier: string | null; watcher: string | null; reason: string | null } | null;
  tags: string[]; tagReason: string | null;
  lastAlert: { ts: number | null; tsExact: boolean; severity: string | null; watcher: string | null; title: string | null } | null;
  teamStatus: string | null; teamLine: string | null; teamCex7: number | null; teamDex7: number | null;
  basketStatus: string | null; basketTier: string | null; basketAct: string | null; /** 바스켓 판정 딱지의 판정일(why 의 [MM-DD …]) — 10-20 이후 갱신 없음(감사 11-09) */ basketVerdictDate: string | null; /** 바스켓 홀더 스냅샷 낡음(stale) */ basketStale: boolean | null; basketHoldAge: number | null;
  /** 자료 시각(초) — 지도 배치 ts 우선, 없으면 팀 요약 ts */ ts: number | null; tsSrc: 'bubble' | 'team' | null;
  in: { watch: boolean; bubble: boolean; team: boolean; basket: boolean };
};
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const up = (s: unknown) => String(s || '').toUpperCase();

export function mergeRows(src: { watch?: any; bubble?: any; team?: any; basket?: any }): Row[] {
  const map = new Map<string, Row>();
  const get = (sym: string): Row => {
    const k = up(sym); let r = map.get(k);
    if (!r) {
      r = { sym: k, chains: [], chain: null, ca: null, verdict: null, verdictSrc: null, verdictSub: null, reasons: [], px: null, chg: null, vol: null, priceReason: null, pxSrc: null, grade: null, score: null, crimeReason: null, riskN: 0,
        teamPct: null, teamBreak: null, cexPct: null, dwfPct: null, drivePct: null, mmPct: null, dormantPct: null, team30: null, team30Cex: null, driveN: null, dwfTier: null, held: false, isFinale: false, spine: null, tags: [], tagReason: null, lastAlert: null,
        teamStatus: null, teamLine: null, teamCex7: null, teamDex7: null, basketStatus: null, basketTier: null, basketAct: null, basketVerdictDate: null, basketStale: null, basketHoldAge: null, ts: null, tsSrc: null, in: { watch: false, bubble: false, team: false, basket: false } };
      map.set(k, r);
    }
    return r;
  };
  const addChain = (r: Row, c: unknown) => { const s = String(c || '').toLowerCase(); if (s && !r.chains.includes(s)) r.chains.push(s); };
  // 1) 보유자 지도 — 판정·칩·시각
  for (const c of src.bubble?.coins || []) {
    const r = get(c.sym); r.in.bubble = true; r.held = !!c.held || r.held; r.dwfTier = c.dwf || r.dwfTier;
    const chs: any[] = c.chains || [];
    for (const ch of chs) addChain(r, ch.chain);
    const ch = chs[0];
    if (ch) {
      r.verdict = ch.verdict || null; r.verdictSrc = ch.verdict ? 'bubble' : null;
      r.reasons = Array.isArray(ch.reasons) ? ch.reasons.filter((x: unknown) => typeof x === 'string' && x.trim()) : [];
      // 판정과 같은 첫 체인의 가격(E1) — 24H·거래대금은 목록에 있을 때만(지어내지 않음). 감시 가격이 있으면 아래 2) 에서 덮는다
      if (isNum(ch.price)) { r.px = ch.price; r.pxSrc = 'bubble'; r.chg = isNum(ch.chg24) ? ch.chg24 : isNum(ch.chg) ? ch.chg : null; r.vol = isNum(ch.vol) ? ch.vol : null; }
      const cp = ch.chips || {};
      // ★0 은 미측정★(애드덤 §1) 지도 칩 0 = 그 범주 라벨 지갑이 상위 보유자에 없다는 뜻이지 잰 0% 가 아니다
      r.teamPct = isNum(cp.team) && cp.team > 0 ? cp.team : null; r.cexPct = isNum(cp.cex) && cp.cex > 0 ? cp.cex : null;
      if (r.teamPct !== null) r.teamBreak = { team: r.teamPct, lock: null, insider: null, mm: isNum(cp.mm) && cp.mm > 0 ? cp.mm : null, src: 'bubble' }; r.dwfPct = isNum(cp.dwf) ? cp.dwf : null; r.drivePct = isNum(cp.drive) ? cp.drive : null; r.mmPct = isNum(cp.mm) ? cp.mm : null; r.dormantPct = isNum(cp.dormant) ? cp.dormant : null;
      r.team30 = isNum(ch.team30_cex) || isNum(ch.team30_dex) ? (ch.team30_cex || 0) + (ch.team30_dex || 0) : null;
      r.team30Cex = isNum(ch.team30_cex) ? ch.team30_cex : null; r.driveN = isNum(ch.drive_n) ? ch.drive_n : null;
      if (isNum(ch.ts)) { r.ts = ch.ts; r.tsSrc = 'bubble'; }
    }
  }
  // 2) 감시 — 가격·등급·척추·라벨·알림
  for (const w of src.watch?.rows || []) {
    const r = get(w.sym); r.in.watch = true; r.ca = w.ca || r.ca; addChain(r, w.chain); r.isFinale = !!w.isFinale;
    // 감시 가격이 있으면 가격·24H·거래대금을 한 묶음으로 감시 것으로(지도 가격과 섞지 않음), 없으면 지도 가격 유지
    if (isNum(w.price?.px)) { r.px = w.price.px; r.pxSrc = 'watch'; r.chg = isNum(w.price?.chg) ? w.price.chg : null; r.vol = isNum(w.price?.vol) ? w.price.vol : null; }
    else if (r.px === null) { r.chg = isNum(w.price?.chg) ? w.price.chg : r.chg; r.vol = isNum(w.price?.vol) ? w.price.vol : r.vol; }
    r.priceReason = r.px === null ? w.price?.reason || null : null;
    r.grade = w.crime?.grade || null; r.score = isNum(w.crime?.score) ? w.crime.score : null; r.crimeReason = w.crime?.reason || null; r.riskN = (w.crime?.localEvents || []).length;
    r.spine = w.spine || null; r.tags = w.binanceTag?.tags || []; r.tagReason = w.binanceTag?.reason || null; r.lastAlert = w.lastAlert || null;
    if (!r.verdict && w.verdict) { r.verdictSub = w.verdictDetail || w.verdict; }
  }
  // 3) 팀 물량 — 엔진 판정·7일
  for (const t of src.team?.coins || []) {
    const r = get(t.sym); r.in.team = true; addChain(r, t.chain); r.held = r.held || !!t.held;
    r.teamStatus = t.status || null; r.teamLine = t.line || null; r.teamCex7 = isNum(t.cex) ? t.cex : null; r.teamDex7 = isNum(t.dex) ? t.dex : null;
    if (r.ts === null && isNum(src.team?.ts)) { r.ts = src.team.ts; r.tsSrc = 'team'; }
  }
  // 4) 바스켓 — 포렌식 판정·가격 대체·보유 구성 대체
  for (const b of src.basket?.coins || []) {
    const r = get(b.sym); r.in.basket = true; r.basketStatus = b.status || null; r.basketTier = b.tier || null; r.basketAct = b.fverdict?.act || null;
    for (const ch of b.chains || []) addChain(r, typeof ch === 'string' ? ch : ch?.chain);
    if (!r.verdict && b.fverdict?.big) { r.verdict = b.fverdict.big; r.verdictSrc = 'basket'; r.verdictSub = b.fverdict.sub || null; }
    if (r.px === null && isNum(b.px)) { r.px = b.px; r.pxSrc = 'basket'; }
    if (r.chg === null && isNum(b.chg24)) r.chg = b.chg24;
    // ★항목 없음 = 미측정★(애드덤 §1: HOME/EDU 거래소, CNPY 팀 — 0% 로 그리지 않는다) · 분해(팀/락/내부자/MM)는 따로 들고 간다
    if (Array.isArray(b.comp)) {
      const g = (k: string) => { const x = b.comp.find((y: any) => y.k === k); return x && isNum(x.pct) && x.pct > 0 ? x.pct : null; };
      const team = g('team'), lock = g('lock'), insider = g('insider'), mm = g('mm'), cex = g('cex');
      if (r.teamPct === null && (team !== null || lock !== null || insider !== null)) { r.teamPct = (team || 0) + (lock || 0) + (insider || 0); r.teamBreak = { team, lock, insider, mm, src: 'basket' }; }
      if (r.cexPct === null && cex !== null) r.cexPct = cex;
    }
    const m = /\[(\d\d-\d\d)[^\]]*\]/.exec(String(b.fverdict?.why || '')); r.basketVerdictDate = m ? m[1]! : null;
    r.basketStale = typeof b.stale === 'boolean' ? b.stale : null; r.basketHoldAge = isNum(b.hold_age) ? b.hold_age : null;
  }
  for (const r of map.values()) r.chain = r.chains[0] || null;
  return [...map.values()];
}

export type Pick = 'all' | 'watch' | 'held' | 'basket' | 'dwf' | 'team';
export const PICK_KO: Record<Pick, string> = { all: '전체', watch: '워치리스트', held: '보유', basket: '바스켓', dwf: '디떱 감시', team: '팀 물량' };
export const VERDICTS = ['운전', '분배', '매집', '방치', '멈춤'] as const;
export function filterRows(rows: Row[], o: { q?: string; pick?: Pick; verdict?: string | null }): Row[] {
  const q = (o.q || '').trim().toUpperCase();
  return rows.filter((r) => {
    if (q && !r.sym.includes(q) && !(r.ca || '').toUpperCase().includes(q)) return false;
    switch (o.pick || 'all') {
      case 'watch': if (!r.in.watch) return false; break;
      case 'held': if (!r.held) return false; break;
      case 'basket': if (!r.in.basket) return false; break;
      case 'dwf': if (!r.dwfTier) return false; break;
      case 'team': if (!r.in.team) return false; break;
    }
    if (o.verdict === '미측정') return !r.verdict;
    if (o.verdict && r.verdict !== o.verdict) return false;
    return true;
  });
}
/** 판정 근거 한 줄 — 먼저 보이는 줄은 엔진 사유 원문(reasons[0], E1). 칩으로 판정 규칙(redo.py 367-388)을 되짚은 문장은 title(툴팁) 보조.
 *  · 사유가 없을 때만 칩 되짚기 문장을 한 줄로 쓴다
 *  · 운전은 사유 원문 대신 '온체인 운전 …' / '이월 · 온체인 운전 …' 문장(이월·분배 겹침을 드러내야 해서)
 *  · 분배 문턱은 30일 0.5%(E2, 11-14) → 0.5% 미만이면 '소량' 표시(판정은 그대로, 크기를 같이 보여 줌)
 *  · 운전은 '온체인 운전 칩 ≥0.5%' 일 때만 새로 나온다 → 칩이 0.5% 미만이면 이전 판정(10-19 바스켓 시장 미시구조) 이월이 규칙상 확실
 *  · 운전 줄에 팀→거래소 0.5% 이상이 같이 있으면 '분배 신호 같이 있음' — 운전 덮어쓰기가 분배를 가린다 */
export const SMALL_PCT = 0.5;
export type Evidence = { line: string; flag: '소량' | '이월' | '분배 겹침' | null; conf: '확인' | '추정' | null; title: string };
export function verdictEvidence(r: Row): Evidence | null {
  const ev = ruleEvidence(r);
  if (!ev || r.verdictSrc !== 'bubble' || r.verdict === '운전' || !r.reasons.length) return ev;
  return { ...ev, line: r.reasons[0]!, title: `엔진 사유: ${r.reasons.join(' · ')}\n규칙 되짚기: ${ev.line} — ${ev.title}` };
}
function ruleEvidence(r: Row): Evidence | null {
  if (!r.verdict) return null;
  if (r.verdictSrc === 'basket') return { line: '바스켓 딱지' + (r.basketVerdictDate ? ` ${r.basketVerdictDate}` : ''), flag: null, conf: '추정', title: '보유자 지도에 없음 — 10-19 바스켓 판정 딱지(10-20 이후 갱신 없음)' };
  const t30 = r.team30, p = (x: number | null) => fmtPct(x, 2);
  switch (r.verdict) {
    case '분배': {
      if (t30 == null || t30 === 0) return { line: 'MM 순유출 또는 7일 이동', flag: null, conf: '추정', title: '30일 팀→거래소·DEX 없음 — 7일 이동(≥0.05%) 또는 MM 순유출(≥0.5%) 규칙. 수치는 줄을 눌러 상세' };
      const small = t30 < SMALL_PCT;
      return { line: `30일 팀→ ${p(t30)}`, flag: small ? '소량' : null, conf: '확인', title: `팀 묶음이 30일간 거래소 ${p(r.team30Cex)} · DEX ${p(t30 - (r.team30Cex || 0))} 로 보냄(총공급 기준). 분배 문턱 ${SMALL_PCT}%${small ? ` — ${SMALL_PCT}% 미만 소량` : ''}` };
    }
    case '운전': {
      const d = r.drivePct, carried = d == null || d < SMALL_PCT;
      const base = carried ? `이월 · 온체인 운전 ${p(d)}` : `온체인 운전 ${p(d)}${r.driveN ? ` · 지갑 ${r.driveN}` : ''}`;
      if (t30 != null && t30 >= SMALL_PCT) return { line: `${base} · 팀→ ${p(t30)}`, flag: '분배 겹침', conf: carried ? '추정' : '확인', title: `운전 판정이 덮어써 분배 신호(30일 팀→거래소·DEX ${p(t30)})가 가려져 있다${carried ? ' · 운전은 이전 판정 이월' : ''}` };
      return { line: carried ? `온체인 운전 ${p(d)}` : base, flag: carried ? '이월' : null, conf: carried ? '추정' : '확인', title: carried ? `온체인 운전 칩 ${p(d)}(0.5% 미만) — 규칙상 이전 판정(10-19 바스켓 시장 미시구조)을 이어받은 운전. 새 온체인 근거 아님` : '운전 지갑 묶음이 쥔 공급(총공급 기준) ≥0.5% + 높은 신뢰 지갑' };
    }
    case '매집': return { line: t30 ? `30일 팀→ ${p(t30)}` : '팀 인출·매집 지갑 순유입', flag: null, conf: '추정', title: '팀 인출 − 30일 팀→ ≥0.5% 또는 매집 지갑 순유입 ≥0.5%. 수치는 상세' };
    default: return { line: t30 == null ? '30일 팀 이동 미측정' : t30 ? `30일 팀→ ${p(t30)}` : '30일 팀 이동 0', flag: null, conf: t30 == null ? null : '확인', title: '분배·매집·운전 문턱 미달' };
  }
}
/** 화면에 보이는 줄 중 가격·크라임 점수가 있는 수 — 커버리지 한 줄 */
export function coverageOf(rows: Row[]) { return { n: rows.length, px: rows.filter((r) => r.px != null).length, score: rows.filter((r) => r.score != null || !!r.grade).length }; }
export type SortKey = 'sym' | 'verdict' | 'px' | 'chg' | 'vol' | 'score' | 'teamPct' | 'cexPct' | 'team30' | 'spine' | 'alert' | 'ts';
export const SORT_KO: Record<SortKey, string> = { sym: '종목', verdict: '판정', px: '현재가', chg: '24H', vol: '거래대금', score: '점수', teamPct: '팀%', cexPct: '거래소%', team30: '30일 팀→거래소·DEX', spine: '척추', alert: '알림', ts: '자료' };
const VORD: Record<string, number> = { 운전: 0, 분배: 1, 매집: 2, 방치: 3, 멈춤: 4 };
export function sortRows(rows: Row[], key: SortKey, dir: 1 | -1 = -1): Row[] {
  const val = (r: Row): number | string | null => {
    switch (key) {
      case 'sym': return r.sym;
      case 'verdict': return r.verdict ? (VORD[r.verdict] ?? 9) : null;
      case 'px': return r.px; case 'chg': return r.chg; case 'vol': return r.vol; case 'score': return r.score;
      case 'teamPct': return r.teamPct; case 'cexPct': return r.cexPct; case 'team30': return r.team30;
      case 'spine': return r.spine?.ts ?? null; case 'alert': return r.lastAlert?.ts ?? null; case 'ts': return r.ts;
    }
  };
  return [...rows].sort((a, b) => {
    const x = val(a), y = val(b);
    if (x === null && y === null) return a.sym.localeCompare(b.sym);
    if (x === null) return 1; if (y === null) return -1; // 미측정은 항상 뒤
    if (typeof x === 'string' || typeof y === 'string') return String(x).localeCompare(String(y)) * (key === 'sym' ? -dir : dir);
    if (key === 'verdict') return (x - y) * -dir;
    return (y - x) * -dir * -1;
  });
}
/** 기본 정렬: 운전 → 분배 → … 그 안에서 30일 팀 이동 큰 순, 판정 없는 종목은 뒤 */
export function defaultOrder(rows: Row[]): Row[] {
  return [...rows].sort((a, b) => {
    const va = a.verdict ? (VORD[a.verdict] ?? 9) : 99, vb = b.verdict ? (VORD[b.verdict] ?? 9) : 99;
    if (va !== vb) return va - vb;
    if (a.in.watch !== b.in.watch) return a.in.watch ? -1 : 1;
    return (b.team30 ?? -1) - (a.team30 ?? -1) || a.sym.localeCompare(b.sym);
  });
}

export const AGE_WARN_S = 16 * 3600;
export function ageTone(ts: number | null, nowSec: number): 'ok' | 'warn' | 'bad' | 'na' {
  if (!isNum(ts)) return 'na';
  const a = nowSec - ts;
  return a >= AGE_WARN_S * 2 ? 'bad' : a >= AGE_WARN_S ? 'warn' : 'ok';
}
export function ageTxt(ts: number | null, nowSec: number): string {
  if (!isNum(ts)) return '미관측';
  const s = Math.max(0, nowSec - ts);
  if (s < 90) return '방금';
  if (s < 3600) return `${Math.round(s / 60)}분 전`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)}시간 전`;
  return `${Math.round(s / 86400)}일 전`;
}
export const fmtPx = (x: number | null): string => {
  if (!isNum(x)) return '미측정';
  if (x >= 100) return x.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (x >= 1) return x.toFixed(3);
  if (x >= 0.001) return x.toFixed(4);
  return x.toPrecision(3);
};
export const fmtUsd = (x: number | null): string => {
  if (!isNum(x)) return '미측정';
  if (x >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
  if (x >= 1e6) return '$' + (x / 1e6).toFixed(1) + 'M';
  if (x >= 1e3) return '$' + (x / 1e3).toFixed(0) + 'K';
  return '$' + x.toFixed(0);
};
/** 0 은 안 그린다(미측정) · 반올림해 0 이 될 만큼 작은 값은 "<0.1%" (잰 값과 안 잰 값을 섞지 않는다) */
export const fmtPct = (x: number | null, d = 1): string => { if (!isNum(x)) return '미측정'; const unit = Math.pow(10, -d); if (x !== 0 && Math.abs(x) < unit / 2) return `${x < 0 ? '>-' : '<'}${unit}%`; return (Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(d)) + '%'; };
export const VTONE: Record<string, string> = { 분배: 'bad', 운전: 'drive', 매집: 'ok', 멈춤: 'mut', 방치: 'mut' };
export const CHAIN_KO: Record<string, string> = { ethereum: '이더리움', bsc: 'BSC', base: 'Base', arbitrum: '아비트럼', solana: '솔라나', polygon: '폴리곤' };
export const chainKo = (c: string | null) => (c ? CHAIN_KO[c] || c : '미관측');

/* ───────── 12/07 '지금 봐야 할 것' — 운전·분배 판정 + 최근 48시간 안 새 알림/사건이 있는 종목만 ───────── */
export const RECENT_S = 48 * 3600;
export type Recent = { ts: number | null; text: string; src: 'alert' | 'spine' | 'finale' };
/** 가장 최근 활동 한 줄. 알림·사건(척추)은 48시간 안, 막판은 시각 없이. 없으면 null — 0 이 아니라 '새 움직임 없음'. */
export function recentActivity(r: Row, now: number): Recent | null {
  const c: Recent[] = [];
  if (r.lastAlert?.ts != null && now - r.lastAlert.ts < RECENT_S) c.push({ ts: r.lastAlert.ts, text: r.lastAlert.title || '알림', src: 'alert' });
  if (r.spine?.ts != null && now - r.spine.ts < RECENT_S) c.push({ ts: r.spine.ts, text: r.spine.title || '사건', src: 'spine' });
  if (c.length) return c.sort((a, b) => (b.ts as number) - (a.ts as number))[0]!;
  return r.isFinale ? { ts: null, text: '막판 신호', src: 'finale' } : null;
}
/** 목록 기본 표에 올릴 종목: 판정이 운전·분배이고 최근 움직임이 있다. */
export const isImportant = (r: Row, now: number): boolean => (r.verdict === '운전' || r.verdict === '분배') && recentActivity(r, now) != null;
/** 한 줄 쉬운 말 — '디떱·MM 손이 만지는 중' / '팀 물량이 거래소로 나가는 중' + 최근 활동 */
export function nowLine(r: Row, rec: Recent, hoursTxt: string): string {
  const what = r.verdict === '분배' ? '팀 물량이 거래소로 나가는 중' : '디떱·MM 손이 만지는 중';
  return `${what} · ${rec.text}${hoursTxt ? ` (${hoursTxt} 전)` : ''}`;
}
