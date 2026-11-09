/**
 * 크라임 활동 점수 0–100 — 측정된 활동이 임계값(이미 화면·분류기가 쓰는 값) 대비 얼마나 센가를 한 숫자로.
 *  뜻: 규칙 세기(descriptive). 승률·기대수익·매매 조언·검증된 기회가 아니다. 방향은 점수에 없다(절댓값) — 방향은 활동 칩으로.
 *  식(crime-score/formula.md 와 같다. 조정 구간 A(10-04~10-21)에서 사전 지정 6후보 중 고름, 그 뒤 보류 구간에서 고정):
 *    요소 배수 r:  가격 max(|1h|/3, |15m|/1.5, |4h|/8) · 대금 vol_x/2.5 · OI max(|oi1h|/2, |oi4h|/5) · 체결 |taker−0.5|/0.1 · 펀딩 |funding|/0.0005
 *    요소 세기 s = min(1, log2(1+r)/3)   → 임계값 1배 33% · 3배 67% · 7배↑ 100%
 *    점수 = 100 × Σ(측정된 요소 무게×s) ÷ Σ(측정된 요소 무게)   — 측정 안 된 요소는 분자·분모 모두에서 빠진다(널→0 아님)
 *  점수 없음(판단불가): 보드 오래됨 · 측정 행 없음 · 가격/1h 대금 없음 · 1h 대금 0 · 대금 배수 없음 → 0 을 주지 않고 사유를 적는다.
 *  신뢰(점수와 별개): 측정 무게 ≥85 & 얇지 않음 = 높음 · ≥65 = 보통 · 그 밖(얇은 거래, 가격+대금만) = 낮음.
 */
import { ACT_PARAMS, fmtFundPct, fmtShare, fmtX } from '@nexus-dash/lib/crime/activity';
import { isNum } from './align';

export type CompKey = 'price' | 'volume' | 'oi' | 'flow' | 'fund';
export const COMP_KEYS: CompKey[] = ['price', 'volume', 'oi', 'flow', 'fund'];
export const COMP_LABEL: Record<CompKey, string> = { price: '가격 반응', volume: '거래대금 배수', oi: '미결제약정 변화', flow: '체결 쏠림', fund: '펀딩' };
/** 무게(합 100). 조정 구간에서 고른 값 — 바꾸면 formula.md·validation.json 도 다시. */
export const SCORE_W: Record<CompKey, number> = { price: 45, volume: 20, oi: 20, flow: 10, fund: 5 };
export const SCORE_TH = { MOVE_4H: 8, FUND: 0.0005, SAT: 3, TOPN: 8, CONF_HIGH: 85, CONF_MID: 65 } as const;
export type Conf = 'high' | 'mid' | 'low' | 'none';
export const CONF_LABEL: Record<Conf, string> = { high: '신뢰 높음', mid: '신뢰 보통', low: '신뢰 낮음', none: '점수 없음' };

export type ScoreRow = {
  px: number | null; ret_15m: number | null; ret_1h: number | null; ret_4h: number | null; vol_x: number | null; qv_1h: number | null;
  oi_1h: number | null; oi_4h: number | null; taker_1h: number | null; funding: number | null; src_venue: string | null;
  act_code: string; act_thin: boolean; act_measured?: boolean; in_small?: boolean; row_kst?: string | null;
};
export type Comp = {
  key: CompKey; label: string; weight: number; measured: boolean;
  /** 원값(표시용) · 기준(표시용) · 임계값 대비 배수 · 세기 0~1 · 기여점(점수 단위, 합 = 점수) */
  raw: string; basis: string; ratio: number | null; strength: number | null; contrib: number | null;
  /** 측정 안 됐으면 그 이유 */
  why: string | null; asof: string;
};
export type Score = {
  score: number | null; conf: Conf; coverage: number; comps: Comp[]; missing: string[];
  /** 한 줄 근거(기여 큰 요소 2개) 또는 점수 없음 사유 */
  reason: string; unscorable: string | null;
};
type Params = { MOVE_1H: number; MOVE_15M: number; VOLX: number; OI_1H: number; OI_4H: number; TAKER_BUY: number; THIN_USD: number };

const NOSPLIT = new Set(['upbit', 'bithumb']);
export const strengthOf = (r: number) => Math.min(1, Math.log2(1 + Math.max(0, r)) / SCORE_TH.SAT);
const pct = (v: number | null | undefined, d = 1) => (!isNum(v) ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`);
const usd = (v: number | null | undefined) => (!isNum(v) ? '—' : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(0)}K` : `$${v.toFixed(0)}`);
const r1 = (v: number) => (v >= 10 ? v.toFixed(0) : v.toFixed(1));

/** 한 행의 점수. boardAsof = 소형캡 보드 시각(KST 문자열), stale = 보드가 기준보다 오래됨. */
export function scoreRow(r: ScoreRow | null | undefined, opts: { stale: boolean; boardAsof: string | null; params?: Partial<Params> }): Score {
  const P = { ...(ACT_PARAMS as Params), ...(opts.params || {}) };
  const board = opts.boardAsof ? `${opts.boardAsof} KST` : '보드 시각 모름';
  const none = (why: string): Score => ({ score: null, conf: 'none', coverage: 0, comps: [], missing: COMP_KEYS.map((k) => COMP_LABEL[k]), reason: `점수 없음 — ${why}`, unscorable: why });
  if (!r) return none('측정 행 없음');
  if (opts.stale || r.act_code === 'stale') return none('보드 자료 오래됨(판독 안 함)');
  if (r.act_code === 'nodata' || r.in_small === false || r.act_measured === false) return none('활동 보드 밖(측정 행 없음)');
  if (!isNum(r.px) || !isNum(r.ret_1h) || !isNum(r.qv_1h)) return none('가격 또는 1h 대금 없음');
  if (r.qv_1h <= 0) return none('1h 대금 $0(거래 없음)');
  if (!isNum(r.vol_x)) return none('대금 배수(48h 기준) 없음');
  const thin = r.act_thin || r.qv_1h < P.THIN_USD;

  const comps: Comp[] = [];
  // 가격: 15m·4h 가 없어도 1h 만으로 측정(있는 창만 본다)
  const rPs = [Math.abs(r.ret_1h) / P.MOVE_1H, isNum(r.ret_15m) ? Math.abs(r.ret_15m) / P.MOVE_15M : -1, isNum(r.ret_4h) ? Math.abs(r.ret_4h) / SCORE_TH.MOVE_4H : -1];
  comps.push(mk('price', true, Math.max(...rPs), `15m ${pct(r.ret_15m)} · 1h ${pct(r.ret_1h)} · 4h ${pct(r.ret_4h)}`, `1h ±${P.MOVE_1H}% / 15m ±${P.MOVE_15M}% / 4h ±${SCORE_TH.MOVE_4H}% 중 최대 배수`, null, board));
  comps.push(mk('volume', true, Math.max(0, r.vol_x) / P.VOLX, `${fmtX(r.vol_x)} (1h ${usd(r.qv_1h)} ÷ 48h 시간평균)`, `${P.VOLX}배`, null, board));
  const hasO1 = isNum(r.oi_1h), hasO4 = isNum(r.oi_4h);
  if (hasO1 || hasO4) comps.push(mk('oi', true, Math.max(hasO1 ? Math.abs(r.oi_1h as number) / P.OI_1H : 0, hasO4 ? Math.abs(r.oi_4h as number) / P.OI_4H : 0), `1h ${pct(r.oi_1h)} · 4h ${pct(r.oi_4h)}`, `1h ±${P.OI_1H}% / 4h ±${P.OI_4H}% 중 최대 배수`, null, board));
  else comps.push(mk('oi', false, null, '—', `1h ±${P.OI_1H}% / 4h ±${P.OI_4H}%`, '선물 OI 없음(미상장 또는 미수집)', board));
  const nosplit = NOSPLIT.has(r.src_venue || '');
  if (nosplit) comps.push(mk('flow', false, null, '—', `|매수비율 − 50%| ÷ 10%p`, `${r.src_venue} 는 테이커 매수/매도 구분 자료 없음`, board));
  else if (thin) comps.push(mk('flow', false, null, isNum(r.taker_1h) ? `매수 ${fmtShare(r.taker_1h)} (참고만)` : '—', `|매수비율 − 50%| ÷ 10%p · 대금 ≥ $${P.THIN_USD / 1e3}K`, `얇은 거래(1h ${usd(r.qv_1h)} < $${P.THIN_USD / 1e3}K) — 비율 판독 안 함`, board));
  else if (!isNum(r.taker_1h)) comps.push(mk('flow', false, null, '—', `|매수비율 − 50%| ÷ 10%p`, '테이커 비율 없음', board));
  else comps.push(mk('flow', true, Math.abs(r.taker_1h - 0.5) / (P.TAKER_BUY - 0.5), `매수 ${fmtShare(r.taker_1h)} / 매도 ${fmtShare(1 - r.taker_1h)}`, `|매수비율 − 50%| ÷ 10%p`, null, board));
  const fundAsof = r.row_kst ? `${r.row_kst} KST (크라임 보드 행)` : board;
  if (isNum(r.funding)) comps.push(mk('fund', true, Math.abs(r.funding) / SCORE_TH.FUND, fmtFundPct(r.funding), `±${(SCORE_TH.FUND * 100).toFixed(2)}%`, null, fundAsof));
  else comps.push(mk('fund', false, null, '—', `±${(SCORE_TH.FUND * 100).toFixed(2)}%`, '펀딩 없음(선물 미상장 또는 미수집)', fundAsof));

  const den = comps.reduce((s, c) => s + (c.measured ? c.weight : 0), 0);
  let num = 0;
  for (const c of comps) if (c.measured && c.strength != null) num += c.weight * c.strength;
  const score = (100 * num) / den;
  for (const c of comps) c.contrib = c.measured && c.strength != null ? (100 * c.weight * c.strength) / den : null;
  const coverage = den; // 무게 합이 100 이라 그대로 %
  const conf: Conf = thin || coverage < SCORE_TH.CONF_MID ? 'low' : coverage >= SCORE_TH.CONF_HIGH ? 'high' : 'mid';
  const missing = comps.filter((c) => !c.measured).map((c) => c.label);
  const top = comps.filter((c) => c.measured && c.contrib != null).sort((a, b) => (b.contrib as number) - (a.contrib as number)).slice(0, 2);
  const reason = top.map((c) => `${c.label} ${short(c, r)} 기준 ${r1(c.ratio as number)}배`).join(' · ') + (missing.length ? ` · 미측정 ${missing.length}개` : '') + (thin ? ' · 얇은 거래' : '');
  return { score, conf, coverage, comps, missing, reason, unscorable: null };
}

function mk(key: CompKey, measured: boolean, ratio: number | null, raw: string, basis: string, why: string | null, asof: string): Comp {
  return { key, label: COMP_LABEL[key], weight: SCORE_W[key], measured, raw, basis, ratio, strength: measured && ratio != null ? strengthOf(ratio) : null, contrib: null, why, asof };
}
/** 한 줄 근거용 짧은 원값 — 가격은 배수를 만든 창 하나만 */
function short(c: Comp, r: ScoreRow): string {
  if (c.key === 'price') {
    const P = ACT_PARAMS as Params;
    const cands: [number, string][] = [[Math.abs(r.ret_1h as number) / P.MOVE_1H, `1h ${pct(r.ret_1h)}`]];
    if (isNum(r.ret_15m)) cands.push([Math.abs(r.ret_15m) / P.MOVE_15M, `15m ${pct(r.ret_15m)}`]);
    if (isNum(r.ret_4h)) cands.push([Math.abs(r.ret_4h) / SCORE_TH.MOVE_4H, `4h ${pct(r.ret_4h)}`]);
    return cands.sort((a, b) => b[0] - a[0])[0]![1];
  }
  if (c.key === 'volume') return fmtX(r.vol_x);
  if (c.key === 'oi') {
    const P = ACT_PARAMS as Params;
    const o1 = isNum(r.oi_1h) ? Math.abs(r.oi_1h) / P.OI_1H : -1, o4 = isNum(r.oi_4h) ? Math.abs(r.oi_4h) / P.OI_4H : -1;
    return o1 >= o4 ? `1h ${pct(r.oi_1h)}` : `4h ${pct(r.oi_4h)}`;
  }
  if (c.key === 'flow') return `매수 ${fmtShare(r.taker_1h)}`;
  return fmtFundPct(r.funding);
}

/** 목록 순서: 점수 있고 신뢰 낮음 아님(점수 내림차순) → 신뢰 낮음(점수 내림차순) → 점수 없음(원래 순서). 같은 점수는 tie(원래 순서) 유지. */
export function rankByScore<T>(items: T[], sc: (x: T) => Score, tie: (a: T, b: T) => number): T[] {
  const grp = (s: Score) => (s.score == null ? 2 : s.conf === 'low' ? 1 : 0);
  return items.map((x, i) => ({ x, i, s: sc(x) })).sort((a, b) => grp(a.s) - grp(b.s) || (b.s.score ?? -1) - (a.s.score ?? -1) || tie(a.x, b.x) || a.i - b.i).map((o) => o.x);
}
/** '지금 볼 것' 수: 신뢰 낮음 아닌 점수 행 중 상위 TOPN */
export function topCount<T>(ranked: T[], sc: (x: T) => Score, n: number = SCORE_TH.TOPN): number {
  let k = 0;
  for (const x of ranked) { const s = sc(x); if (s.score == null || s.conf === 'low') break; k++; if (k >= n) break; }
  return k;
}
export const fmtScore = (s: Score) => (s.score == null ? '—' : String(Math.round(s.score)));
