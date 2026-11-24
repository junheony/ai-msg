/**
 * 리스크 / 포지션 크기 — 표시·알림 전용 순수 계산. 주문·이체·청산 없음(이 파일은 I/O 가 없다).
 *
 * 정책(오너·NEXUS $45k 배분, 표시용 · 정책/추정): 거래 슬리브 = 총 자산의 40%. 타점마다 위험 0.5–1% of 슬리브.
 * 한도: 일 −3%, 주 −8%, 고점 대비 −20% 면 슬리브 절반. 한도에 닿으면 새 크기 0(또는 절반) — 배너만, 강제 청산 없음.
 * 실잔고·실손익은 실측, 정책 비율은 정책(추정).
 */

export const SLEEVE_PCT = 0.4;
export const RISK_PCT_MIN = 0.005;
export const RISK_PCT_MAX = 0.01;
export const LIMIT_DAY = -0.03;
export const LIMIT_WEEK = -0.08;
export const LIMIT_DRAWDOWN = -0.2;
/** 한도의 이 비율을 넘으면 접근 경고. */
export const NEAR_FRACTION = 0.8;
/** 상관 묶음 하나가 슬리브에서 차지할 수 있는 notional 상한(정책 · 추정). */
export const GROUP_CAP_PCT = 0.25;
/** 실측 상관이 이 값 이상이면 같은 묶음. */
export const CORR_LINK = 0.7;
/** 코어 홀드 3종: 실측 전 기본 한 묶음(추정). */
export const CORE_HOLD = ['ARIA', 'YGG', 'ELSA'] as const;

export type LimitState = 'ok' | 'near' | 'hit' | 'off';
export type LimitKey = 'day' | 'week' | 'drawdown';

export interface EquityPoint { t: number; equity: number }

export interface LimitRow {
  key: LimitKey;
  /** 정책 한도(음수 비율). */
  limit: number;
  /** 현재 손익률 또는 낙폭(음수가 손실). null = 시계열 부족. */
  value: number | null;
  /** 소진율 0..1+ (한도 대비). null = 비활성. */
  used: number | null;
  state: LimitState;
  /** 기록 공백: the record has a hole inside this row's window, so no limit state is given (value/used are null, state off). */
  gap?: { from: number; to: number; label: string };
}

export interface LimitsView {
  rows: LimitRow[];
  /** 가장 나쁜 상태. */
  worst: LimitState;
  /** 새 제안 크기에 곱할 배수: 일/주 한도 도달 = 0, 고점 대비 한도 = 0.5, 그 외 1. */
  sleeveMultiplier: number;
  /** 일/주 한도 도달로 새 크기가 0 인가. */
  halted: boolean;
  /** 배너 문구(쉬운 말). 없으면 null. */
  banner: string | null;
}

export const sleeveOf = (totalAssets: number | null): number | null => (totalAssets !== null && totalAssets > 0 ? totalAssets * SLEEVE_PCT : null);

const stateOf = (used: number | null): LimitState => (used === null ? 'off' : used >= 1 ? 'hit' : used >= NEAR_FRACTION ? 'near' : 'ok');
const rank: Record<LimitState, number> = { off: 0, ok: 1, near: 2, hit: 3 };

/**
 * 일/주 손익과 고점 대비 낙폭의 한도 상태. 기준값이 없으면(시계열 부족) 그 한도는 'off'(비활성) — 가짜 0% 로 채우지 않는다.
 * @param equityNow 지금 총 자산(실측)
 * @param dayStart 오늘 0시(KST) 직전 자산, weekStart 이번 주 시작 자산, peak 기록된 최고 자산
 */
export function limitStates(i: { equityNow: number | null; dayStart: number | null; weekStart: number | null; peak: number | null }): LimitsView {
  const { equityNow: eq } = i;
  const pctOf = (base: number | null): number | null => (eq !== null && base !== null && base > 0 ? eq / base - 1 : null);
  const day = pctOf(i.dayStart), week = pctOf(i.weekStart);
  const dd = eq !== null && i.peak !== null && i.peak > 0 ? Math.min(0, eq / i.peak - 1) : null;
  const row = (key: LimitKey, limit: number, value: number | null): LimitRow => {
    const used = value === null ? null : Math.max(0, Math.round((value / limit) * 1e9) / 1e9);
    return { key, limit, value, used, state: stateOf(used) };
  };
  const rows = [row('day', LIMIT_DAY, day), row('week', LIMIT_WEEK, week), row('drawdown', LIMIT_DRAWDOWN, dd)];
  const by = (k: LimitKey) => rows.find((r) => r.key === k)!;
  const halted = by('day').state === 'hit' || by('week').state === 'hit';
  const sleeveMultiplier = halted ? 0 : by('drawdown').state === 'hit' ? 0.5 : 1;
  const worst = rows.reduce<LimitState>((w, r) => (rank[r.state] > rank[w] ? r.state : w), 'off');
  const names: Record<LimitKey, string> = { day: '오늘 손실 한도', week: '이번 주 손실 한도', drawdown: '고점 대비 낙폭 한도' };
  const hot = rows.filter((r) => r.state === 'hit' || r.state === 'near');
  const banner = hot.length === 0 ? null
    : halted ? `${hot.filter((r) => r.state === 'hit' && r.key !== 'drawdown').map((r) => names[r.key]).join('·')}에 닿음 — 새 제안 크기는 0 으로 표시합니다 (주문은 나가지 않음)`
    : by('drawdown').state === 'hit' ? '고점 대비 −20% 에 닿음 — 거래 슬리브를 절반으로 줄여 표시합니다 (주문은 나가지 않음)'
    : `${hot.map((r) => names[r.key]).join('·')}에 가까워짐 — 한도의 ${Math.round(NEAR_FRACTION * 100)}% 넘음`;
  return { rows, worst, sleeveMultiplier, halted, banner };
}

/** 자산 시계열에서 한도 기준값을 뽑는다. dayStartMs/weekStartMs 는 그 구간 시작(KST 0시 · 월요일 0시)의 epoch ms. */
export function baselines(points: readonly EquityPoint[], dayStartMs: number, weekStartMs: number): { dayStart: number | null; weekStart: number | null; peak: number | null; since: number | null } {
  const pts = points.filter((p) => Number.isFinite(p.t) && Number.isFinite(p.equity) && p.equity > 0).sort((a, b) => a.t - b.t);
  if (pts.length === 0) return { dayStart: null, weekStart: null, peak: null, since: null };
  // 구간 시작 직전(또는 같은 시각) 마지막 점; 없으면 구간 안 첫 점(= 데이터 시작 이후). 구간 시작이 기록 시작보다 이른데 첫 점이 구간 밖이면 비활성이 아니라 첫 점.
  const startOf = (ms: number): number | null => {
    const before = [...pts].reverse().find((p) => p.t <= ms);
    if (before) return before.equity;
    const first = pts.find((p) => p.t > ms);
    return first ? first.equity : null;
  };
  return { dayStart: startOf(dayStartMs), weekStart: startOf(weekStartMs), peak: Math.max(...pts.map((p) => p.equity)), since: pts[0]!.t };
}

/* ───────── 이상치 (2026-11-22, 11/18 $0.02) ───────── */

/** 1 USDT 밑은 잔고가 아니라 읽기 오류로 본다. */
export const OUTLIER_FLOOR = 1;
/** 직전 유효점의 절반 이하 또는 두 배 이상이면 점프(입출금 · 읽기 오류) — 손익이 아니다. */
export const OUTLIER_JUMP = 2;
export interface EquityOutlier { t: number; v: number; why: 'low' | 'jump' }
export interface CleanEquity {
  /** 한도·스파크에 쓰는 점: 마지막 단절 점(새 수준의 첫 점)부터의 유효점만, 시간순. */
  current: EquityPoint[];
  /** 계산에서 뺀 점 (기록 파일엔 그대로 남는다). */
  outliers: EquityOutlier[];
  /** 마지막으로 수준이 바뀐 단절 점의 시각 — 이 점부터 `current`. 없으면 null. */
  shiftAt: number | null;
}
const jumped = (v: number, ref: number): boolean => v / ref <= 1 / OUTLIER_JUMP || v / ref >= OUTLIER_JUMP;
/**
 * 기록을 지우지 않고 계산에서만 뺀다: 1 USDT 밑 점은 이상치. 직전 유효점 대비 점프는 다음 점이 그 점프 수준에
 * 머물면(입출금처럼 수준이 바뀜) 그 점부터 새 구간이 되어 이전 구간의 기준값(일·주·고점)은 쓰지 않는다 — 이상치가 아니다.
 * 한 점만 튀고 돌아오면(읽기 오류) 그 점만 이상치로 빠진다. 아직 확인 안 된 마지막 점프도 이상치. 순수.
 */
export function cleanEquity(points: readonly EquityPoint[]): CleanEquity {
  const pts = points.filter((p) => Number.isFinite(p.t) && Number.isFinite(p.equity)).slice().sort((a, b) => a.t - b.t);
  const outliers: EquityOutlier[] = [];
  let current: EquityPoint[] = [], ref: number | null = null, shiftAt: number | null = null;
  pts.forEach((p, i) => {
    if (p.equity < OUTLIER_FLOOR) { outliers.push({ t: p.t, v: p.equity, why: 'low' }); return; }
    if (ref !== null && jumped(p.equity, ref)) {
      const next = pts.slice(i + 1).find((q) => q.equity >= OUTLIER_FLOOR);
      // 다음 점이 같은 수준이면 단절(입출금): 이 점이 새 구간의 첫 유효점이다 (브리프 4 보완 — 11/21 $19,474.39 에서 다시 잡음).
      if (next && !jumped(next.equity, p.equity)) { current = [p]; ref = p.equity; shiftAt = p.t; return; }
      outliers.push({ t: p.t, v: p.equity, why: 'jump' });
      return;
    }
    current.push(p); ref = p.equity;
  });
  return { current, outliers, shiftAt };
}
/** 지금 잔고가 정리된 기록의 마지막 유효점 대비 이상치인가 (한도 계산에 넣지 않는다). */
export const isOutlierNow = (total: number, clean: CleanEquity): boolean => {
  if (total < OUTLIER_FLOOR) return true;
  const last = clean.current[clean.current.length - 1];
  return !!last && jumped(total, last.equity);
};

/* ───────── 크기 공식 ───────── */

export interface SizeInput {
  side: 'long' | 'short';
  entry: number | null;
  /** 손절가. 없으면 크기를 제안하지 않는다. */
  stop: number | null;
  /** 거래 슬리브(USDT, 실잔고 × 40%). */
  sleeve: number | null;
  /** 0.005–0.01. 범위 밖이면 범위로 자른다. */
  riskPct?: number;
  /** 한도 상태에서 온 슬리브 배수(0 / 0.5 / 1). */
  sleeveMultiplier?: number;
  /** 레버리지(마진 계산용). */
  leverage?: number;
  /** 같은 상관 묶음에 이미 잡힌 notional(USDT). */
  groupUsedNotional?: number;
  /** 거래소 최소 계약 단위. 있으면 내림. */
  qtyStep?: number;
}

export type SizeResult =
  | { ok: true; notional: number; contracts: number; margin: number; riskUsd: number; riskPctOfSleeve: number; stopDistPct: number; leverage: number; capped: 'group' | null }
  | { ok: false; reason: string };

/**
 * notional = 위험금액 / 손절 거리(비율). 위험금액 = 슬리브 × 위험% × 배수.
 * 손절이 없거나 진입가와 같거나 방향이 반대면 크기를 주지 않는다. 한도로 슬리브 배수가 0 이면 크기 0(이유 포함).
 */
export function sizePosition(i: SizeInput): SizeResult {
  const { entry, stop, sleeve } = i;
  if (sleeve === null || !(sleeve > 0)) return { ok: false, reason: '자산을 아직 못 읽어 크기를 못 정함' };
  if (entry === null || !(entry > 0)) return { ok: false, reason: '진입가 없음 — 크기를 제안하지 않음' };
  if (stop === null || !(stop > 0)) return { ok: false, reason: '손절가가 없어 크기를 제안하지 않음' };
  if (i.side === 'long' ? stop >= entry : stop <= entry) return { ok: false, reason: '손절가가 진입가 반대쪽이 아니라 크기를 제안하지 않음' };
  const mult = i.sleeveMultiplier ?? 1;
  if (mult <= 0) return { ok: false, reason: '손실 한도에 닿아 새 크기는 0 (주문은 나가지 않음)' };
  const rp = Math.min(RISK_PCT_MAX, Math.max(RISK_PCT_MIN, i.riskPct ?? RISK_PCT_MIN));
  const stopDist = Math.abs(entry - stop) / entry;
  const riskUsd = sleeve * mult * rp;
  let notional = riskUsd / stopDist;
  let capped: 'group' | null = null;
  if (i.groupUsedNotional !== undefined) {
    const room = Math.max(0, sleeve * mult * GROUP_CAP_PCT - i.groupUsedNotional);
    if (notional > room) { notional = room; capped = 'group'; }
    if (notional <= 0) return { ok: false, reason: '같이 움직이는 묶음 한도가 이미 찼음 — 새 크기 0' };
  }
  let contracts = notional / entry;
  if (i.qtyStep && i.qtyStep > 0) { contracts = Math.floor(contracts / i.qtyStep) * i.qtyStep; notional = contracts * entry; if (contracts <= 0) return { ok: false, reason: '최소 계약 단위보다 작아 크기를 못 정함' }; }
  const lev = i.leverage && i.leverage > 0 ? i.leverage : 1;
  const realRisk = notional * stopDist;
  return { ok: true, notional, contracts, margin: notional / lev, riskUsd: realRisk, riskPctOfSleeve: realRisk / (sleeve * mult), stopDistPct: stopDist * 100, leverage: lev, capped };
}

/* ───────── 상관 묶음 ───────── */

export interface Exposure { symbol: string; notional: number }
export interface Group { members: string[]; notional: number; measured: boolean; capUsd: number | null; used: number | null }

/** 로그 수익률 두 시리즈의 피어슨 상관(앞에서 맞춘 길이). 표본이 8 미만이면 null. */
export function correlation(a: readonly number[], b: readonly number[]): number | null {
  const n = Math.min(a.length, b.length);
  if (n < 8) return null;
  const x = a.slice(a.length - n), y = b.slice(b.length - n);
  const mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = x[i]! - mx, dy = y[i]! - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

export const returnsOf = (closes: readonly number[]): number[] => closes.slice(1).map((c, i) => (closes[i]! > 0 && c > 0 ? Math.log(c / closes[i]!) : 0));

/**
 * 노출을 묶음으로 합산. 실측 수익률이 있는 쌍은 상관 ≥ 0.7 이면 같은 묶음(measured). 코어 홀드 3종은 실측이 없으면
 * 기본 한 묶음(추정). 묶음 하나를 한 포지션처럼 보고 슬리브 대비 상한(25%, 정책·추정)과 비교한다.
 */
export function groupExposure(exposures: readonly Exposure[], opts: { sleeve: number | null; returns?: Readonly<Record<string, readonly number[]>> }): Group[] {
  const syms = [...new Set(exposures.map((e) => e.symbol.toUpperCase()))];
  const parent = new Map(syms.map((s) => [s, s]));
  const find = (s: string): string => { let r = s; while (parent.get(r) !== r) r = parent.get(r)!; return r; };
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  const measuredPairs = new Set<string>();
  const ret = opts.returns ?? {};
  for (let i = 0; i < syms.length; i++) for (let j = i + 1; j < syms.length; j++) {
    const ra = ret[syms[i]!], rb = ret[syms[j]!];
    const c = ra && rb ? correlation(ra, rb) : null;
    if (c !== null && c >= CORR_LINK) { union(syms[i]!, syms[j]!); measuredPairs.add(syms[i]!); measuredPairs.add(syms[j]!); }
  }
  // 코어 홀드: 서로의 실측이 모두 있으면 실측을 따르고, 하나라도 없으면 기본 한 묶음.
  const core = syms.filter((s) => (CORE_HOLD as readonly string[]).includes(s));
  for (let i = 0; i < core.length; i++) for (let j = i + 1; j < core.length; j++) {
    const ra = ret[core[i]!], rb = ret[core[j]!];
    if (!ra || !rb || correlation(ra, rb) === null) union(core[i]!, core[j]!);
  }
  const buckets = new Map<string, { members: string[]; notional: number }>();
  for (const s of syms) { const r = find(s); const b = buckets.get(r) ?? { members: [], notional: 0 }; b.members.push(s); buckets.set(r, b); }
  for (const e of exposures) buckets.get(find(e.symbol.toUpperCase()))!.notional += Math.abs(e.notional);
  return [...buckets.values()].map((b) => {
    const capUsd = opts.sleeve !== null && opts.sleeve > 0 ? opts.sleeve * GROUP_CAP_PCT : null;
    return { members: b.members.sort(), notional: b.notional, measured: b.members.length > 1 && b.members.every((m) => measuredPairs.has(m)), capUsd, used: capUsd ? b.notional / capUsd : null };
  }).sort((a, b) => b.notional - a.notional);
}

/** 이 심볼이 속한 묶음에 이미 잡힌 notional(자신 제외 아님 — 신규 제안 전 기존 노출). */
export function groupUsedFor(symbol: string, groups: readonly Group[]): number {
  const s = symbol.toUpperCase().replace(/USDT$/, '');
  return groups.find((g) => g.members.includes(s))?.notional ?? 0;
}

/* ───────── 기록 공백 (2026-11-25: 자산 기록은 트레이딩 요약이 열릴 때만 쌓여 11/23 이후 비어 있었다) ───────── */

/** 이보다 오래 기록이 끊기면 그 사이는 공백이다. */
export const GAP_MS = 60 * 60_000;
/** 고점 게이지가 보는 기간: 이보다 오래된 공백은 고점 판정에 더 이상 영향을 주지 않는다. */
export const PEAK_WINDOW_MS = 7 * 86_400_000;
export interface RecordGap { from: number; to: number }

/** 연속한 점 사이, 그리고 마지막 점과 지금 사이에서 GAP_MS 넘게 빈 구간. 점은 시간순이어야 한다. */
export function recordGaps(points: readonly EquityPoint[], nowMs: number): RecordGap[] {
  const out: RecordGap[] = [];
  for (let i = 1; i < points.length; i++) if (points[i]!.t - points[i - 1]!.t > GAP_MS) out.push({ from: points[i - 1]!.t, to: points[i]!.t });
  const last = points[points.length - 1];
  if (last && nowMs - last.t > GAP_MS) out.push({ from: last.t, to: nowMs });
  return out;
}

/** 창(windowStart~지금)과 겹치는 가장 나중 공백. 없으면 null. */
export const gapIn = (gaps: readonly RecordGap[], windowStartMs: number): RecordGap | null => [...gaps].reverse().find((g) => g.to > windowStartMs) ?? null;

/** 「HH:MM~HH:MM」(KST). 날이 다르면 앞에 「M/D 」를 붙인다. */
export function gapLabel(g: RecordGap): string {
  const k = (ms: number) => new Date(ms + 9 * 3_600_000);
  const a = k(g.from), b = k(g.to);
  const hm = (d: Date) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  const md = (d: Date) => `${d.getUTCMonth() + 1}/${d.getUTCDate()} `;
  const sameDay = a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth() && a.getUTCDate() === b.getUTCDate();
  return sameDay ? `${hm(a)}~${hm(b)}` : `${md(a)}${hm(a)}~${md(b)}${hm(b)}`;
}
