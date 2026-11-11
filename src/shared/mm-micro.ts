/**
 * MM 미시구조 신호 — 표시·알림 전용 순수 계산. I/O·네트워크·키 없음.
 * 화면에는 한국어 라벨(flowLabel·tiltLabel·fundingPressure.label)만 쓴다. 내부 변수명은 화면에 노출하지 않는다.
 */

export type Side = 'buy' | 'sell';
export interface Trade { t: number; side: Side; usd: number; px: number }
export interface PricePoint { t: number; px: number }

// ───── 1. 체결 이후 가격(markout) ─────

export const MARKOUT_WINDOWS_MS = [60_000, 300_000] as const;
/** 방향성 판정 임계(%) — 추정. */
export const FLOW_THRESHOLD_PCT = 0.1;
/** 5분 후 되돌림 비율이 이 값을 넘으면 청산성 체결(추정). */
export const FLOW_REVERT_RATIO = 0.5;

export interface Markout {
  windowMs: number;
  state: 'pending' | 'done';
  /** 체결 방향(매수 +상승) 기준 부호 있는 수익률(%). pending 이면 null. */
  retPct: number | null;
  /** 가격 변화율(%) 원값(상승 +). */
  rawPct: number | null;
}

/** trade.t+w 시점 이전 마지막 가격으로 계산. 아직 안 지났거나 그 이전 가격이 없으면 pending(집계 중). */
export function markout(trade: Trade, prices: PricePoint[], nowMs: number, windows: readonly number[] = MARKOUT_WINDOWS_MS): Markout[] {
  return windows.map(w => {
    const end = trade.t + w;
    if (end > nowMs || !(trade.px > 0)) return { windowMs: w, state: 'pending' as const, retPct: null, rawPct: null };
    let px: number | null = null, bestT = -Infinity;
    for (const p of prices) if (p.t <= end && p.t >= bestT) { bestT = p.t; px = p.px; }
    if (px == null) return { windowMs: w, state: 'pending' as const, retPct: null, rawPct: null };
    const rawPct = (px - trade.px) / trade.px * 100;
    return { windowMs: w, state: 'done' as const, retPct: trade.side === 'buy' ? rawPct : -rawPct, rawPct };
  });
}

export type FlowClass = 'informed' | 'liquidation' | 'noise' | 'pending';

/** markouts = [1분, 5분] 순. informed: 둘 다 체결 방향으로 임계 이상 지속. liquidation: liq 플래그 또는 1분은 이어졌으나 5분에 절반 넘게 되돌림. */
export function classifyFlow(markouts: Markout[], liq = false): FlowClass {
  if (liq) return 'liquidation';
  const m1 = markouts[0], m5 = markouts[1];
  if (!m1 || !m5 || m1.state !== 'done' || m5.state !== 'done') return 'pending';
  const r1 = m1.retPct as number, r5 = m5.retPct as number;
  if (r1 >= FLOW_THRESHOLD_PCT && r5 < r1 * (1 - FLOW_REVERT_RATIO)) return 'liquidation';
  if (r1 >= FLOW_THRESHOLD_PCT && r5 >= FLOW_THRESHOLD_PCT) return 'informed';
  return 'noise';
}

export function flowLabel(c: FlowClass): string {
  switch (c) {
    case 'informed': return '정보 있는 체결 — 체결 뒤에도 가격이 그 방향으로 이어짐';
    case 'liquidation': return '청산성 체결 — 5분 안에 되돌림';
    case 'noise': return '의미 없는 체결';
    default: return '집계 중';
  }
}

// ───── 2. 호가 벽 수명 ─────
// 주의: flow-redesign 작업에 자체 「벽 지속성」이 있다면 UI 는 둘 중 하나만 재사용해 두 개를 띄우지 않는다.
// 이 모듈은 그 공유 계산식이다.

export type Level = [px: number, usd: number];
export interface BookSnap { t: number; mid: number; bids: Level[]; asks: Level[] }

/** 벽 유지 기준: 최고치 대비 이 비율 이상(추정). */
export const WALL_KEEP_RATIO = 0.5;
/** 가격이 벽에 이 비율 안으로 접근하면 '접근'(%, 추정). */
export const WALL_APPROACH_PCT = 0.3;
/** 이 초보다 짧게 살다 사라지면 가짜 벽(추정). */
export const FAKE_WALL_LIFE_S = 30;

export interface Wall {
  side: 'bid' | 'ask';
  px: number;
  firstT: number;
  /** 마지막으로 살아 있던 스냅샷 시각. */
  lastT: number;
  lifeS: number;
  peakUsd: number;
  /** 마지막 스냅샷에서 사라졌는지(false = 아직 존재). */
  vanished: boolean;
  /** 가격이 벽 0.3% 안으로 접근한 상태에서, 체결로 뚫리지 않았는데 사라짐. */
  pulledOnApproach: boolean;
}

export function wallLifetimes(snapshots: BookSnap[], minUsd: number): Wall[] {
  const snaps = [...snapshots].sort((a, b) => a.t - b.t);
  const out: Wall[] = [];
  const open = new Map<string, { w: Wall; startIdx: number }>();
  const key = (s: 'bid' | 'ask', px: number) => `${s}:${px}`;
  const levelUsd = (lv: Level[], px: number) => lv.find(l => l[0] === px)?.[1] ?? 0;

  snaps.forEach((s, i) => {
    // 기존 벽 갱신/종료
    for (const [k, o] of [...open]) {
      const usd = levelUsd(o.w.side === 'bid' ? s.bids : s.asks, o.w.px);
      if (usd >= o.w.peakUsd * WALL_KEEP_RATIO && usd > 0) {
        o.w.lastT = s.t; o.w.lifeS = (s.t - o.w.firstT) / 1000;
        if (usd > o.w.peakUsd) o.w.peakUsd = usd;
      } else {
        o.w.vanished = true;
        const prev = snaps[i - 1];
        const near = prev != null && Math.abs(prev.mid - o.w.px) / o.w.px * 100 <= WALL_APPROACH_PCT;
        let crossed = false;
        for (let j = o.startIdx; j <= i; j++) {
          const m = snaps[j]?.mid ?? NaN;
          if (o.w.side === 'bid' ? m <= o.w.px : m >= o.w.px) crossed = true;
        }
        o.w.pulledOnApproach = near && !crossed;
        out.push(o.w); open.delete(k);
      }
    }
    // 새 벽
    for (const [side, lv] of [['bid', s.bids], ['ask', s.asks]] as const) {
      for (const [px, usd] of lv) {
        if (usd >= minUsd && !open.has(key(side, px))) {
          open.set(key(side, px), { startIdx: i, w: { side, px, firstT: s.t, lastT: s.t, lifeS: 0, peakUsd: usd, vanished: false, pulledOnApproach: false } });
        }
      }
    }
  });
  for (const o of open.values()) out.push(o.w);
  return out.sort((a, b) => a.firstT - b.firstT || a.px - b.px);
}

export function fakeWallFilter(w: Wall): { fake: boolean; reason: string } {
  if (w.pulledOnApproach) return { fake: true, reason: '가격이 다가오자 빠진 벽' };
  if (w.vanished && w.lifeS < FAKE_WALL_LIFE_S) return { fake: true, reason: `${FAKE_WALL_LIFE_S}초도 못 버티고 사라진 벽` };
  return { fake: false, reason: '진짜 벽으로 볼 수 있음' };
}

// ───── 3. 호가 깊이 불균형 ─────

export const TILT_MIN_SKEW = 0.15;

export interface Imbalance { bidUsd: number; askUsd: number; ratio: number; skew: number }

/** mid ±bandPct% 안 호가 합. skew = (bid-ask)/(bid+ask), -1..1 (+ = 아래 호가가 두꺼움). */
export function depthImbalance(bids: Level[], asks: Level[], mid: number, bandPct = 1): Imbalance {
  const lo = mid * (1 - bandPct / 100), hi = mid * (1 + bandPct / 100);
  const bidUsd = bids.reduce((a, [p, u]) => (p >= lo && p <= mid ? a + u : a), 0);
  const askUsd = asks.reduce((a, [p, u]) => (p <= hi && p >= mid ? a + u : a), 0);
  const tot = bidUsd + askUsd;
  return { bidUsd, askUsd, ratio: tot > 0 ? bidUsd / tot : 0.5, skew: tot > 0 ? (bidUsd - askUsd) / tot : 0 };
}

/** 창 안(마지막 점 기준) skew 의 분당 변화. 점이 2개 미만이면 null. */
export function imbalanceVelocity(series: { t: number; skew: number }[], windowMs: number): number | null {
  if (series.length === 0) return null;
  const s = [...series].sort((a, b) => a.t - b.t);
  const end = s[s.length - 1]!.t;
  const w = s.filter(p => p.t >= end - windowMs);
  const first = w[0], last = w[w.length - 1];
  if (w.length < 2 || !first || !last) return null;
  const dt = last.t - first.t;
  return dt > 0 ? (last.skew - first.skew) / (dt / 60_000) : null;
}

/** |skew|<0.15 면 null(화면에 숨김). */
export function tiltLabel(skew: number): string | null {
  if (!(Math.abs(skew) >= TILT_MIN_SKEW)) return null;
  return skew > 0 ? '아래 호가가 두꺼움' : '위 호가가 두꺼움';
}

// ───── 4. 펀딩 쏠림 압력 ─────

/** 펀딩(8h) 절대값 이 이상이면 쏠림 시작(추정). */
export const FUNDING_START = 0.0003;
/** 이 값에서 강도 포화(추정). */
export const FUNDING_SATURATE = 0.001;
/** 프리미엄이 같은 방향이고 이 %p 이상이면 강화(추정). */
export const PREMIUM_AGREE_PCT = 0.05;
/** 미결제약정 증가가 이 % 이상이면 소폭 강화(추정). */
export const OI_RISING_PCT = 2;

export interface FundingPressure {
  dir: 'long_crowded' | 'short_crowded' | 'neutral';
  /** 쏠림의 반대편으로 걸리는 압력 방향. */
  opposing: 'down' | 'up' | null;
  strength: number;
  /** 중립이면 null(화면 숨김). */
  label: string | null;
}

export function fundingPressure(i: { fundingRate: number; premiumPct?: number | null; oiChangePct?: number | null }): FundingPressure {
  const f = i.fundingRate;
  if (!Number.isFinite(f) || Math.abs(f) < FUNDING_START) return { dir: 'neutral', opposing: null, strength: 0, label: null };
  const long = f > 0;
  let s = 0.15 + 0.85 * Math.min(1, (Math.abs(f) - FUNDING_START) / (FUNDING_SATURATE - FUNDING_START));
  const p = i.premiumPct;
  if (p != null && Math.abs(p) >= PREMIUM_AGREE_PCT && (p > 0) === long) s += 0.15;
  if (i.oiChangePct != null && i.oiChangePct >= OI_RISING_PCT) s += 0.1;
  s = Math.min(1, s);
  return long
    ? { dir: 'long_crowded', opposing: 'down', strength: s, label: '롱 쏠림 — 아래쪽(하락) 압력' }
    : { dir: 'short_crowded', opposing: 'up', strength: s, label: '숏 쏠림 — 위쪽(숏 스퀴즈) 압력' };
}
