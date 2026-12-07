/**
 * "이미 튄 것" 판정 + 초기 신호 점수 (owner 12/07 "이미 급등한건 머하러 띄움").
 *  이미 튄 것 = 지금 사러/볼 대상이 아니라 '지난 일'. 아래 중 하나라도 넘으면 목록 맨 위에서 빼고 접힌 '이미 튄 것'으로 보낸다.
 *    15분 +8% · 1시간 +12% · 4시간 +20% · 24시간 +35%  (오른 쪽만 — 급락은 따로 본다)
 *    우리 신호가 처음 켜진 뒤 가격이 +10% 이상 오름
 *  초기 신호 점수 = 기존 활동 점수에서 '가격 반응' 요소를 빼고 다시 센 것(대금·미결제약정·체결·펀딩).
 *    가격이 움직이기 전에 거래대금·미결제약정이 먼저 쌓이는 종목이 위로 오게 한다. 승률·추천이 아니다.
 *  표시만 거르고 순서만 바꾼다 — 자료·판정 규칙은 그대로.
 */
import { isNum } from './align';
import { COMP_LABEL, type Comp, type Score } from './score';

export const MOVED_TH = { M15: 8, H1: 12, H4: 20, H24: 35, SINCE_SIGNAL: 10 } as const;
export type Rets = { ret_15m?: number | null; ret_1h?: number | null; ret_4h?: number | null; ret_24h?: number | null };

/** 이미 튀었으면 이유 한 줄('15분 +23.6%'), 아니면 null. 가장 크게 넘은 창을 적는다. */
export function movedWhy(r: Rets | null | undefined, chgSinceSignal?: number | null): string | null {
  const hits: [number, string][] = [];
  const add = (v: number | null | undefined, th: number, label: string) => { if (isNum(v) && v >= th) hits.push([v / th, `${label} +${v.toFixed(1)}%`]); };
  if (r) { add(r.ret_15m, MOVED_TH.M15, '15분'); add(r.ret_1h, MOVED_TH.H1, '1시간'); add(r.ret_4h, MOVED_TH.H4, '4시간'); add(r.ret_24h, MOVED_TH.H24, '하루'); }
  add(chgSinceSignal, MOVED_TH.SINCE_SIGNAL, '신호 뒤');
  return hits.length ? hits.sort((a, b) => b[0] - a[0])[0]![1] : null;
}

const SHORT: Record<string, string> = { volume: '거래대금', oi: '미결제약정', flow: '체결', fund: '펀딩', price: '가격' };
/** 초기 신호 점수 — 가격 요소 제외. 측정된 요소가 하나도 없으면 score null. */
export function earlyScore(s: Score): Score {
  if (s.score == null) return s;
  const comps: Comp[] = s.comps.filter((c) => c.key !== 'price');
  const meas = comps.filter((c) => c.measured && c.strength != null);
  const den = meas.reduce((a, c) => a + c.weight, 0);
  if (!den) return { ...s, score: null, conf: 'none', coverage: 0, comps, reason: '점수 없음 — 가격 말고 잰 요소 없음', unscorable: '가격 말고 잰 요소 없음' };
  let num = 0;
  for (const c of meas) num += c.weight * (c.strength as number);
  const score = (100 * num) / den;
  const withContrib = comps.map((c) => (c.measured && c.strength != null ? { ...c, contrib: (100 * c.weight * c.strength) / den } : c));
  const top = withContrib.filter((c) => c.contrib != null).sort((a, b) => (b.contrib as number) - (a.contrib as number)).slice(0, 2);
  /* 원값에서 가장 센 창 하나만(미결제약정 '1h -9.9% · 4h +7.7%' → '1h -9.9%'). 문턱: 1h 2% · 4h 5% */
  const val = (c: Comp) => {
    const raw = String(c.raw).replace(/\s*\(.*$/, '').replace(/^매수\s*/, '매수 ');
    if (c.key !== 'oi') return raw;
    const segs = raw.split(' · ').map((x) => ({ x, r: Math.abs(parseFloat(x.replace(/^\S+\s/, ''))) / (x.startsWith('4h') ? 5 : 2) }));
    return segs.sort((a, b) => (isNaN(b.r) ? -1 : b.r) - (isNaN(a.r) ? -1 : a.r))[0]!.x;
  };
  const reason = top.map((c) => `${SHORT[c.key] || COMP_LABEL[c.key]} ${val(c)}`).join(' · ');
  return { ...s, score, comps: withContrib, reason, coverage: den };
}

/** 정렬: 초기 점수 있는 것(내림차순) → 점수 없는 것. tie 는 호출쪽 순서. */
export function rankEarly<T>(items: T[], es: (x: T) => Score, tie: (a: T, b: T) => number): T[] {
  return items.map((x, i) => ({ x, i, s: es(x) })).sort((a, b) => (a.s.score == null ? 1 : 0) - (b.s.score == null ? 1 : 0) || (b.s.score ?? -1) - (a.s.score ?? -1) || tie(a.x, b.x) || a.i - b.i).map((o) => o.x);
}
