/**
 * 크라임 레이더 시각 근거 — 시각 정렬·표본 유틸 (순수 함수, 테스트 있음).
 *  - 모든 시각은 epoch 초로 통일. ms(>1e11) 는 /1000. 문자열 'YYYY-MM-DD HH:mm[:ss]' 는 한국시간(+09:00)으로 읽는다.
 *  - 사건은 [봉 시작, 봉 시작+tf) 에 속할 때만 그 봉에 붙인다. 창 밖 사건은 null — 가장자리로 당기지 않는다.
 *  - 빠진 봉·널 표본은 0으로 채우지 않는다. 선은 널에서 끊고, 시간축은 선형이라 빈 봉은 빈칸으로 남는다.
 */
export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
export type Pt = { t: number; v: number | null };
export const KST_OFFSET_S = 9 * 3600;

export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** epoch(초·ms)·ISO·'YYYY-MM-DD HH:mm[:ss]'(KST) → 초. 못 읽으면 null. */
export function toSec(t: unknown): number | null {
  if (isNum(t)) {
    if (t <= 0) return null;
    return t > 1e11 ? Math.floor(t / 1000) : Math.floor(t);
  }
  if (typeof t !== 'string' || !t.trim()) return null;
  const s = t.trim();
  if (/^\d+(\.\d+)?$/.test(s)) return toSec(Number(s));
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
  if (m) {
    const [, y, mo, d, h, mi, se, tz] = m as unknown as [string, string, string, string, string, string, string | undefined, string | undefined];
    const utc = Date.UTC(+y, +mo - 1, +d, +h, +mi, se ? +se : 0) / 1000;
    if (!tz) return utc - KST_OFFSET_S; // 시간대 없는 문자열은 전부 한국시간 표기 — 대시보드 *_kst 규약
    if (tz === 'Z') return utc;
    const sign = tz[0] === '-' ? -1 : 1;
    const hh = +tz.slice(1, 3), mm = +tz.slice(-2);
    return utc - sign * (hh * 3600 + mm * 60);
  }
  const p = Date.parse(s);
  return Number.isFinite(p) ? Math.floor(p / 1000) : null;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** 'MM-DD HH:mm' (한국시간) */
export function kst(tSec: number | null | undefined, withYear = false): string {
  if (!isNum(tSec)) return '—';
  const d = new Date((tSec + KST_OFFSET_S) * 1000);
  const md = `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return withYear ? `${d.getUTCFullYear()}-${md}` : md;
}
export function kstDate(tSec: number): string {
  const d = new Date((tSec + KST_OFFSET_S) * 1000);
  return `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
export function kstTime(tSec: number): string {
  const d = new Date((tSec + KST_OFFSET_S) * 1000);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** 사건 시각이 속한 봉의 인덱스 — [t_i, t_i+tf). 창 밖(첫 봉 전·마지막 봉 끝 이후)이면 null. 빠진 봉 자리면 null. */
export function bucketIndex(tSec: number | null | undefined, candles: Candle[], tfSec: number): number | null {
  if (!isNum(tSec) || !candles.length || !isNum(tfSec) || tfSec <= 0) return null;
  // 이진 탐색: t_i <= tSec 인 가장 큰 i
  let lo = 0, hi = candles.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid]!.t <= tSec) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (found < 0) return null;
  return tSec < candles[found]!.t + tfSec ? found : null;
}

/** 봉 표본 범위: 기대 봉 수(선형 시간축 기준) vs 실제, 빠진 봉 수, 최대 공백. 0 채움 없음. */
export function candleCoverage(candles: Candle[], tfSec: number): { n: number; expected: number; missing: number; spanS: number; first: number | null; last: number | null; maxGapS: number } {
  const n = candles.length;
  if (!n || !isNum(tfSec) || tfSec <= 0) return { n, expected: 0, missing: 0, spanS: 0, first: null, last: null, maxGapS: 0 };
  const first = candles[0]!.t, last = candles[n - 1]!.t;
  const spanS = last - first + tfSec;
  const expected = Math.round(spanS / tfSec);
  let maxGapS = 0;
  for (let i = 1; i < n; i++) maxGapS = Math.max(maxGapS, candles[i]!.t - candles[i - 1]!.t);
  return { n, expected, missing: Math.max(0, expected - n), spanS, first, last, maxGapS };
}

/** 소형캡 보드 series(t0 + i*step) → 점. 널은 그대로. */
export function seriesPoints(t0: unknown, step: unknown, arr: unknown): Pt[] {
  const t = toSec(t0);
  if (t == null || !isNum(step) || step <= 0 || !Array.isArray(arr)) return [];
  return arr.map((v, i) => ({ t: t + i * (step as number), v: isNum(v) ? v : null }));
}

/** 마지막 n초 창만 */
export function tailWindow(pts: Pt[], windowS: number): Pt[] {
  if (!pts.length) return pts;
  const end = pts[pts.length - 1]!.t;
  return pts.filter((p) => p.t > end - windowS);
}

/** 널로 끊긴 연속 구간 — 선은 구간 안에서만 잇는다 */
export function segments(pts: Pt[]): { t: number; v: number }[][] {
  const out: { t: number; v: number }[][] = [];
  let cur: { t: number; v: number }[] = [];
  for (const p of pts) {
    if (p.v == null) { if (cur.length) out.push(cur); cur = []; }
    else cur.push({ t: p.t, v: p.v });
  }
  if (cur.length) out.push(cur);
  return out;
}

/** 선형 시간축 */
export function xScale(t0: number, t1: number, w: number): (t: number) => number {
  const span = Math.max(1, t1 - t0);
  return (t) => ((t - t0) / span) * w;
}
export function yScale(lo: number, hi: number, h: number): (v: number) => number {
  const span = hi - lo || Math.abs(hi) || 1;
  return (v) => h - ((v - lo) / span) * h;
}

/** 눈금 시각: 창을 n 등분하되 tf 배수로 맞춘다 */
export function timeTicks(t0: number, t1: number, n: number, tfSec: number): number[] {
  if (t1 <= t0 || n < 1) return [];
  const raw = (t1 - t0) / n;
  const step = Math.max(tfSec, Math.ceil(raw / tfSec) * tfSec);
  const out: number[] = [];
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) out.push(t);
  return out;
}

/** 값 눈금 (그럴듯한 단계) */
export function valueTicks(lo: number, hi: number, n = 4): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-12; v += step) out.push(+v.toPrecision(12));
  return out;
}

/* ───────── 사건 표식 ───────── */
export type MarkKind = 'signal' | 'stage' | 'turn' | 'alert' | 'flow' | 'episode' | 'channel' | 'lab';
export const MARK_LABEL: Record<MarkKind, string> = {
  signal: '우리 신호', stage: '소형캡 단계', turn: '보드 전환점', alert: '알림 발송', flow: '→ 거래소 유입', episode: '바스켓 에피소드', channel: '채널 언급', lab: '모의 자리',
};
export type Mark = { kind: MarkKind; t: number; t1?: number; label: string; src: string; detail?: string; px?: number | null };

/** 여러 출처의 사건을 초 단위로 모아 시각순 정렬. 시각 못 읽는 항목은 버리고 개수만 돌려준다. */
export function collectMarks(src: {
  signal?: { first_on_ts?: unknown; first_on_kst?: unknown; kind_labels?: string[]; channel_kst?: unknown; channel_url?: unknown } | null;
  smallEvents?: { ts?: unknown; stage?: string; names?: string[]; px?: number | null }[] | null;
  smallMarkers?: { t?: unknown; kind?: string; label?: string }[] | null;
  chartEvents?: { t?: unknown; type?: string; level?: number | null; px?: number | null; held24h?: boolean }[] | null;
  episodes?: { t0?: unknown; t1?: unknown; dir?: string; ret?: number | null; who?: string[] | string | null }[] | null;
  alerts?: { ts?: unknown; src?: string; head?: string; sent?: boolean; multi?: boolean }[] | null;
  flows?: { ts?: unknown; ts_kst?: unknown; from_label?: string; from?: string; to_label?: string; to?: string; pct?: number | null }[] | null;
  lab?: { ts_kst?: unknown; venue_ko?: string; side_ko?: string; entry_lo?: number | null; entry_hi?: number | null; rationale?: string }[] | null;
}): { marks: Mark[]; dropped: number } {
  const marks: Mark[] = [];
  let dropped = 0;
  const push = (t: number | null, m: Omit<Mark, 't'>) => { if (t == null) { dropped++; return; } marks.push({ ...m, t }); };
  const s = src.signal;
  if (s) {
    push(toSec(s.first_on_ts) ?? toSec(s.first_on_kst), { kind: 'signal', label: `처음 켜짐 · ${(s.kind_labels || []).join('·') || '신호'}`, src: '/api/crime/radar signal_first.candidates.first_on_ts' });
    if (s.channel_kst) push(toSec(s.channel_kst), { kind: 'channel', label: '채널 언급', src: 'signal_first.channel_kst', detail: typeof s.channel_url === 'string' ? s.channel_url : undefined });
  }
  for (const e of src.smallEvents || []) push(toSec(e.ts), { kind: 'stage', label: `${e.stage || '단계'} · ${(e.names || []).join(',') || '—'}`, src: '/api/smallcap/{sym} detail.events.ts', px: e.px ?? null });
  for (const m of src.smallMarkers || []) push(toSec(m.t), { kind: 'stage', label: `${m.kind || ''} ${m.label || ''}`.trim(), src: '/api/smallcap/{sym} markers.t' });
  for (const e of src.chartEvents || []) push(toSec(e.t), { kind: 'turn', label: `${e.type || '전환점'}${isNum(e.level) ? ` @${e.level}` : ''}${e.held24h === true ? ' · 24h 유지' : e.held24h === false ? ' · 24h 미유지' : ''}`, src: '/api/obs/chart events.t (turning_points)', px: e.px ?? null });
  for (const ep of src.episodes || []) {
    const t0 = toSec(ep.t0), t1 = toSec(ep.t1);
    if (t0 == null) { dropped++; continue; }
    const who = Array.isArray(ep.who) ? ep.who.join(',') : ep.who || '';
    marks.push({ kind: 'episode', t: t0, t1: t1 ?? undefined, label: `${ep.dir || ''} ${isNum(ep.ret) ? `${ep.ret > 0 ? '+' : ''}${ep.ret.toFixed(1)}%` : ''}${who ? ` · ${who}` : ''}`.trim(), src: '/api/basket coins[].episodes t0/t1' });
  }
  for (const a of src.alerts || []) push(toSec(a.ts), { kind: 'alert', label: `${a.sent ? '발송' : '원장만'}${a.multi ? ' · 여러 종목' : ''} · ${a.src || ''}`, src: '/api/crime/radar?sym detail.alerts.ts (tg_sent)', detail: a.head });
  for (const f of src.flows || []) push(toSec(f.ts) ?? toSec(f.ts_kst), { kind: 'flow', label: `${(f.from_label || f.from || '').slice(0, 14)} → ${(f.to_label || f.to || '').slice(0, 16)}${isNum(f.pct) ? ` ${f.pct}%` : ''}`, src: 'detail.flows_24h.top_to_cex.ts_kst' });
  for (const l of src.lab || []) push(toSec(l.ts_kst), { kind: 'lab', label: `모의 ${l.venue_ko || ''} ${l.side_ko || ''} ${isNum(l.entry_lo) ? l.entry_lo : ''}~${isNum(l.entry_hi) ? l.entry_hi : ''}`.trim(), src: 'lab_entry_zones ts_kst', detail: l.rationale });
  marks.sort((a, b) => a.t - b.t || a.kind.localeCompare(b.kind));
  return { marks, dropped };
}

/** 표식을 창 안/밖으로 나누고 봉 인덱스를 붙인다 */
export function placeMarks(marks: Mark[], candles: Candle[], tfSec: number): { inWin: (Mark & { idx: number })[]; before: Mark[]; after: Mark[] } {
  const inWin: (Mark & { idx: number })[] = [], before: Mark[] = [], after: Mark[] = [];
  if (!candles.length) return { inWin, before: marks, after };
  const t0 = candles[0]!.t, tEnd = candles[candles.length - 1]!.t + tfSec;
  for (const m of marks) {
    const idx = bucketIndex(m.t, candles, tfSec);
    if (idx != null) inWin.push({ ...m, idx });
    else if (m.t < t0) before.push(m);
    else if (m.t >= tEnd) after.push(m);
    else inWin.push({ ...m, idx: -1 }); // 창 안이지만 빠진 봉 자리 — 선은 긋되 봉 값은 없음
  }
  return { inWin, before, after };
}
