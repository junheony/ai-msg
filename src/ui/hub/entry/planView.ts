/**
 * 타점 화면의 순수 계산 절반 — 가격 자(ladder), 근거 묶음(받쳐주는 것 · 걸리는 것 · 참고 수치), 남은 시간.
 * 화면은 이 파일이 준 모양만 그린다. 숫자는 새로 만들지 않는다(진입·손절·목표·현재가에서 위치만 계산).
 *
 * 필드가 빠지거나 새로 생겨도 깨지지 않게 쓴다: 모르는 필드는 읽지 않고, 있어도 숫자가 아니면 건너뛴다.
 * 제안 생성기가 나중에 `evidence` 배열이나 R:R 점수를 보내면(`extraEvidence`, `readScore`) 그대로 얹어 보여 준다.
 */
import type { EntryCoin, EntryScenario } from './entryModel';

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/* ───────── 가격 자 ───────── */

export type LadderId = 'sl' | 'entry' | 't1' | 't2' | 'now';
export interface LadderMark { id: LadderId; label: string; price: number; /** 0–100 (왼쪽이 싼 값) */ at: number; /** 라벨이 앞 눈금과 겹치면 둘째 줄 */ row: 0 | 1 }
export interface Ladder { marks: LadderMark[]; risk: { from: number; to: number } | null; reward: { from: number; to: number } | null }
const LABEL: Record<LadderId, string> = { sl: '손절', entry: '진입', t1: '1차', t2: '2차', now: '지금' };

/** 손절·진입·목표(와 현재가)를 한 줄 가격 눈금에 놓는다. 값이 둘 미만이거나 범위가 0이면 null. 위치는 값에서만 나온다. */
export function ladder(s: Pick<EntryScenario, 'entry' | 'sl' | 't1' | 't2'>, price?: number | null): Ladder | null {
  const raw: [LadderId, unknown][] = [['sl', s.sl], ['entry', s.entry], ['t1', s.t1], ['t2', s.t2], ['now', price]];
  const pts = raw.filter((p): p is [LadderId, number] => fin(p[1]));
  if (pts.length < 2) return null;
  const lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1]));
  if (!(hi > lo)) return null;
  const pad = (hi - lo) * 0.06, a = lo - pad, span = hi - lo + pad * 2;
  const at = (v: number): number => ((v - a) / span) * 100;
  const marks: LadderMark[] = pts.map(([id, v]) => ({ id, label: LABEL[id], price: v, at: at(v), row: 0 as const }));
  // 라벨 충돌: 위치 순으로 훑으면서 앞 라벨과 13% 안이면 둘째 줄로 (지금 눈금은 라벨이 없다)
  const named = marks.filter((m) => m.id !== 'now').sort((x, y) => x.at - y.at);
  let lastAt = -Infinity, lastRow: 0 | 1 = 1;
  for (const m of named) { if (m.at - lastAt < 13) m.row = lastRow === 0 ? 1 : 0; else m.row = 0; lastAt = m.at; lastRow = m.row; }
  const entry = at(s.entry);
  const far = [s.t1, s.t2].filter(fin).map(at).reduce((best, v) => (Math.abs(v - entry) > Math.abs(best - entry) ? v : best), at(s.t1));
  const slAt = at(s.sl);
  return {
    marks,
    risk: fin(s.sl) ? { from: Math.min(slAt, entry), to: Math.max(slAt, entry) } : null,
    reward: fin(s.t1) ? { from: Math.min(entry, far), to: Math.max(entry, far) } : null,
  };
}

/* ───────── 남은 시간 ───────── */

/** 「5시간 40분 남음」 / 「만료됨」. 잘못된 값이면 null. */
export function expiryLeft(expiresAt: unknown, now: number): string | null {
  if (!fin(expiresAt) || !fin(now)) return null;
  const left = expiresAt - now;
  if (left <= 0) return '만료됨';
  const min = Math.round(left / 60_000), h = Math.floor(min / 60), m = min % 60;
  return h > 0 ? `${h}시간${m ? ` ${m}분` : ''} 남음` : `${Math.max(1, m)}분 남음`;
}

/* ───────── 근거 ───────── */

export type EvTone = 'pro' | 'con' | 'ref';
export interface EvItem { id: string; tone: EvTone; label: string; value: string; /** 값 옆의 보조 숫자(현재가 대비 % 같은) */ note?: string }
export interface EvidenceGroups { pro: EvItem[]; con: EvItem[]; ref: EvItem[] }
export interface SrView { state: 'loading' | 'ok' | 'none' | 'stale' | 'missing' | 'error'; support: number; resistance: number; /** 사람이 읽는 한 줄 */ text: string }

const TREND_WORD: Record<string, string> = { up: '상승', down: '하락', flat: '횡보' };
const ANCHOR_KO: Record<'poc' | 'val' | 'vah', string> = { poc: 'POC(매물 최다 가격)', val: 'VAL(가치영역 하단)', vah: 'VAH(가치영역 상단)' };
/** 펀딩이 이 값(%)을 넘으면 같은 방향 쏠림으로 적는다. */
export const FUNDING_CROWDED = 0.03;
/** 진입·목표가 매물대 레벨과 이 ATR 안이면 「같은 자리」로 본다. */
const ANCHOR_ATR = 0.25;

const vs = (v: number, price: number): string | undefined => (price > 0 ? `${v >= price ? '+' : '−'}${(Math.abs(v / price - 1) * 100).toFixed(1)}%` : undefined);

export interface EvidenceInput {
  coin: Pick<EntryCoin, 'price' | 'atr' | 'trend' | 'poc' | 'val' | 'vah' | 'rsi4h' | 'rsi1h' | 'funding' | 'oi_chg_24h' | 'hot'>;
  /** 계획이 없는 코인이면 null — 방향이 없으니 받쳐주는/걸리는 판단 없이 참고 수치만 나온다. */
  s: (Pick<EntryScenario, 'dir' | 'entry' | 't1' | 't2' | 'warn'> & Partial<Pick<EntryScenario, 'frozen'>>) | null;
  sr: SrView;
  /** 차트 피드의 흐름 말(정배열 ↑ …) — 없으면 추세만. */
  flow: string | null;
  fmt: (v: number) => string;
}

/** 받쳐주는 것 / 걸리는 것 / 참고 수치로 가른다. 가르는 기준은 모두 화면에 보이는 값에서 나온다. */
export function buildEvidence({ coin, s, sr, flow, fmt }: EvidenceInput): EvidenceGroups {
  const g: EvidenceGroups = { pro: [], con: [], ref: [] };
  if (!s) return referenceOnly(coin, sr, flow, fmt);
  const long = s.dir === 'LONG';
  const price = coin.price;
  const trendWord = TREND_WORD[coin.trend];
  const against = (long && coin.trend === 'down') || (!long && coin.trend === 'up');
  const along = (long && coin.trend === 'up') || (!long && coin.trend === 'down');
  const warns = (s.warn ?? []).filter((w) => typeof w === 'string' && w.trim());
  if (along) g.pro.push({ id: 'trend', tone: 'pro', label: '추세 일치', value: `${trendWord} (4h EMA50 ${coin.trend === 'up' ? '위' : '아래'})` });
  if (against || warns.includes('추세 역행')) g.con.push({ id: 'trend', tone: 'con', label: '추세 역행', value: trendWord ? `${trendWord} (4h EMA50 ${coin.trend === 'up' ? '위' : '아래'})` : '방향과 반대' });
  for (const w of warns) if (w !== '추세 역행') g.con.push({ id: `warn:${w}`, tone: 'con', label: w, value: '' });
  if (coin.hot && !warns.some((w) => /RSI|과열/.test(w))) g.con.push({ id: 'hot', tone: 'con', label: '과열', value: fin(coin.rsi4h) ? `RSI 4h ${coin.rsi4h.toFixed(0)}` : '' });
  const crowded = fin(coin.funding) && (long ? coin.funding >= FUNDING_CROWDED : coin.funding <= -FUNDING_CROWDED);
  if (crowded) g.con.push({ id: 'funding', tone: 'con', label: long ? '롱 쏠림' : '숏 쏠림', value: `펀딩 ${coin.funding!.toFixed(4)}%` });

  // 레벨과 같은 자리
  const near = (v: number | null | undefined, ref: unknown): boolean => fin(v) && fin(ref) && coin.atr > 0 && Math.abs(v - ref) <= coin.atr * ANCHOR_ATR;
  for (const k of ['val', 'poc', 'vah'] as const) {
    const lv = coin[k];
    if (near(s.entry, lv)) { g.pro.push({ id: `entry@${k}`, tone: 'pro', label: '진입 자리', value: `${ANCHOR_KO[k]} ${fmt(lv!)}와 같은 자리` }); break; }
  }
  for (const [name, t] of [['2차', s.t2], ['1차', s.t1]] as const) {
    const hit = (['poc', 'vah', 'val'] as const).find((k) => near(t as number | null, coin[k]));
    if (hit) { g.pro.push({ id: `target@${hit}`, tone: 'pro', label: '목표 자리', value: `${name} 목표가 ${ANCHOR_KO[hit]}와 같은 자리` }); break; }
  }

  // SR
  const sideCount = long ? sr.support : sr.resistance;
  if (sr.state === 'ok' && sideCount > 0) g.pro.push({ id: 'sr', tone: 'pro', label: long ? 'SR 지지' : 'SR 저항', value: sr.text });
  else if (sr.state === 'ok') g.ref.push({ id: 'sr', tone: 'ref', label: 'SR', value: sr.text });
  else if (sr.state === 'loading') g.ref.push({ id: 'sr', tone: 'ref', label: 'SR', value: sr.text });
  else g.con.push({ id: 'sr', tone: 'con', label: 'SR 근거 없음', value: sr.text });

  g.ref.push(...referenceRows(coin, flow, fmt));
  for (const e of extraEvidence(s)) g[e.tone].push(e);
  return g;
}

/** 판단 없이 값만: 흐름 · POC/VAH/VAL(현재가 대비) · 펀딩 · OI · RSI. */
function referenceRows(coin: EvidenceInput['coin'], flow: string | null, fmt: (v: number) => string): EvItem[] {
  const out: EvItem[] = [];
  const trendWord = TREND_WORD[coin.trend];
  out.push({ id: 'flow', tone: 'ref', label: '흐름', value: flow ?? (trendWord ? `추세 ${trendWord}` : '—') });
  for (const k of ['poc', 'vah', 'val'] as const) { const v = coin[k]; if (fin(v)) out.push({ id: k, tone: 'ref', label: k.toUpperCase(), value: fmt(v), note: vs(v, coin.price) }); }
  if (fin(coin.funding)) out.push({ id: 'funding-ref', tone: 'ref', label: '펀딩', value: `${coin.funding.toFixed(4)}%` });
  if (fin(coin.oi_chg_24h)) out.push({ id: 'oi', tone: 'ref', label: 'OI 24h', value: `${coin.oi_chg_24h > 0 ? '+' : coin.oi_chg_24h < 0 ? '−' : ''}${Math.abs(coin.oi_chg_24h).toFixed(1)}%` });
  if (fin(coin.rsi4h)) out.push({ id: 'rsi', tone: 'ref', label: 'RSI 4h', value: coin.rsi4h.toFixed(0), note: fin(coin.rsi1h) ? `1h ${coin.rsi1h.toFixed(0)}` : undefined });
  return out;
}

function referenceOnly(coin: EvidenceInput['coin'], sr: SrView, flow: string | null, fmt: (v: number) => string): EvidenceGroups {
  return { pro: [], con: [], ref: [{ id: 'sr', tone: 'ref', label: 'SR', value: sr.text }, ...referenceRows(coin, flow, fmt)] };
}

/**
 * 제안 생성기가 시나리오에 붙일 수 있는 `evidence: [{ group?: 'pro'|'con'|'ref', label, value?, note? }]`.
 * 모양이 다르면 그 항목만 건너뛴다. group 이 없거나 모르는 값이면 참고 수치로 둔다.
 */
export function extraEvidence(s: object): EvItem[] {
  const raw = (s as { evidence?: unknown }).evidence;
  if (!Array.isArray(raw)) return [];
  const out: EvItem[] = [];
  raw.forEach((x, i) => {
    if (!x || typeof x !== 'object') return;
    const o = x as Record<string, unknown>;
    if (typeof o.label !== 'string' || !o.label.trim()) return;
    const tone: EvTone = o.group === 'pro' || o.group === 'con' ? o.group : 'ref';
    out.push({ id: `x${i}:${o.label}`, tone, label: o.label, value: typeof o.value === 'string' || typeof o.value === 'number' ? String(o.value) : '', note: typeof o.note === 'string' ? o.note : undefined });
  });
  return out;
}

/** 새 생성기의 R:R 점수 (있을 때만). 이름이 정해지기 전이라 흔한 세 이름을 읽는다. */
export function readScore(s: object): number | null {
  const o = s as Record<string, unknown>;
  for (const k of ['rrScore', 'rr_score', 'score']) if (fin(o[k])) return o[k] as number;
  return null;
}

/** NEXUS 줄의 한 줄 요약(접힌 제목 옆): 라벨 첫 마디만 겹침 없이. */
export function nexusDigest(signals: readonly { label: string }[]): string {
  const seen: string[] = [];
  for (const s of signals) { const w = (s.label ?? '').split(' · ')[0]!.trim(); if (w && !seen.includes(w)) seen.push(w); }
  return seen.length ? `${signals.length}건 · ${seen.slice(0, 3).join(' · ')}${seen.length > 3 ? ' …' : ''}` : '관측 없음';
}

/* ───────── 예약 슬롯: 새 제안 생성기(이벤트 제안)의 추가 필드 ─────────
 * 아직 오너 승인 전 초안(tr-fusion analysis/plan, 94e51d1)이라 연결하지 않는다. 필드가 오면 자리가 채워지고, 없으면 아무것도 안 그려진다.
 * 점수·이유·검증 상태는 tr-fusion 이 계산한 값을 그대로 보여 줄 뿐 MSG 는 계산하지 않는다. */
export type VerifyState = 'prereg' | 'shadow' | 'validated' | 'failed';
export const VERIFY_KO: Record<VerifyState, string> = { prereg: '사전등록', shadow: '섀도우 관찰', validated: '검증됨', failed: '검증 실패' };
export interface Extras {
  family: string | null; verify: VerifyState | null; reasons: string[]; holdH: number | null; exitRule: string | null;
  score: { expNetPct: number | null; lo95Pct: number | null; maePctP80: number | null; rr: number | null; nHist: number | null } | null;
}
const num = (v: unknown): number | null => (fin(v) ? v : null);
/** 시나리오에 새 필드가 하나라도 있으면 읽어서 돌려주고, 없으면 null. 모양이 틀린 필드는 그 필드만 건너뛴다. */
export function readExtras(s: object): Extras | null {
  const o = s as Record<string, unknown>;
  const family = typeof o.family === 'string' && o.family.trim() ? o.family : null;
  const verify = typeof o.verify === 'string' && o.verify in VERIFY_KO ? (o.verify as VerifyState) : null;
  const reasons = Array.isArray(o.reasons) ? o.reasons.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 3) : [];
  const sc = o.score && typeof o.score === 'object' ? (o.score as Record<string, unknown>) : null;
  const score = sc ? { expNetPct: num(sc.expNetPct), lo95Pct: num(sc.lo95Pct), maePctP80: num(sc.maePctP80), rr: num(sc.rr), nHist: num(sc.nHist) } : null;
  const holdH = num(o.holdH), exitRule = typeof o.exitRule === 'string' ? o.exitRule : null;
  if (!family && !verify && !reasons.length && !score && holdH === null) return null;
  return { family, verify, reasons, holdH, exitRule, score };
}
