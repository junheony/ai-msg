/**
 * UPDOWN 모의거래 기록 (forward paper): the strategies the owner approved for a 90-day paper window — C1·T009 (round 3),
 * N1·N2·A (round 4) and round 5 — shown as the UPDOWN page's main content. The feed is one small JSON file written
 * every minute by a user timer outside this repo (~/jobs/…-updown-msg-feed/updown_forward_feed.py, which reads the
 * paper jobs' own status script and ledgers, read-only). This module only reads that file: bounded, validated, never
 * executed. No order, no key. A missing file means "not installed" (the page keeps its old content); a broken or late
 * file says so in 주의.
 */
import path from 'node:path';
import type { HubAlert, HubCardItem, HubKpi, HubMetricValue, HubSection, HubState } from '../../shared/hub-types';
import { agoFrom, fmtInt, fmtKst, isObj, kpi, num, objs, scrub, sec, str, type HubDeps } from './shared';
import { boundedRead } from './quantResearch';
import type { UdPoint, UdStrategy, UpdownPaperView } from '../../shared/updown-paper';

export const FORWARD_FILE = '.local/state/updown_forward_paper.json';
const MAX_FEED = 262_144;
/** The timer runs every minute: five minutes without a new file is late. */
export const FORWARD_STALE_MS = 5 * 60_000;
const MAX_STRATS = 40;
const STAKE = 100;

export interface FwdJob { key: string; title: string; runner: string | null; inWindow: boolean | null; heartbeatS: number | null; pending: number | null; windowStart: string | null; windowEnd: string | null; unitsOk: boolean | null; paperOnly: boolean | null; ordersEnabled: boolean | null; quotesAgeS: number | null }
export interface FwdStrategy {
  job: string; sid: string; label: string; rule: string; lane: string; blurb: string; shadow: boolean; stopN: number | null;
  n: number; w: number; l: number; winRate: number | null; pnl: number; pnlKelly: number; ev: number | null; candidates: number;
  lastSignal: string | null; flags: string[]; skips: number; todayN: number; todayW: number; todayPnl: number;
  avgPayout: number | null; recent: number[];
}
export interface FwdUnique { n: number; w: number; pnl: number }
export interface FwdFeed { asOf: string; windowStart: string; windowEnd: string; jobs: FwdJob[]; strategies: FwdStrategy[]; series: UdPoint[]; unique: FwdUnique | null }
export interface ForwardRead { feed: FwdFeed | null; reason: string | null }

const nz = (v: unknown): number => num(v) ?? 0;
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

export function parseForwardFeed(data: unknown): FwdFeed | null {
  if (!isObj(data) || data.schema !== 1) return null;
  const asOf = str(data.as_of, 40);
  if (!asOf || !Number.isFinite(Date.parse(asOf))) return null;
  const w = isObj(data.window) ? data.window : {};
  const jobs: FwdJob[] = objs(data.jobs).slice(0, 6).map((j) => {
    const units = isObj(j.units) ? Object.values(j.units) : [];
    const feeds = isObj(j.feed_age_s) ? j.feed_age_s : {};
    const jw = isObj(j.window) ? j.window : {};
    return {
      key: scrub(j.key, 16), title: scrub(j.title, 40), runner: str(j.runner_status, 16), inWindow: bool(j.in_window), heartbeatS: num(j.heartbeat_age_s), pending: num(j.pending),
      windowStart: str(jw.start, 40), windowEnd: str(jw.end, 40),
      unitsOk: units.length ? units.every((u) => u === 'active') : null, paperOnly: bool(j.paper_only), ordersEnabled: bool(j.orders_enabled), quotesAgeS: num(feeds.quotes),
    };
  });
  const strategies: FwdStrategy[] = objs(data.strategies).slice(0, MAX_STRATS).map((s) => ({
    job: scrub(s.job, 16), sid: scrub(s.sid, 16), label: scrub(s.label, 16) || scrub(s.sid, 16), rule: scrub(s.rule, 120), lane: scrub(s.lane, 20), blurb: scrub(s.blurb, 80) ?? '', shadow: s.shadow === true, stopN: num(s.stop_n),
    n: nz(s.n), w: nz(s.W), l: nz(s.L), winRate: num(s.win_rate), pnl: nz(s.pnl), pnlKelly: nz(s.pnl_kelly), ev: num(s.ev), candidates: nz(s.candidates),
    lastSignal: str(s.last_signal_kst, 20), flags: isObj(s.flags) ? Object.keys(s.flags).slice(0, 6).map((k) => scrub(k, 40)) : [],
    skips: isObj(s.skips) ? Object.values(s.skips).reduce<number>((a, v) => a + (num(v) ?? 0), 0) : 0,
    todayN: nz(s.today_n), todayW: nz(s.today_w), todayPnl: nz(s.today_pnl),
    avgPayout: num(s.avg_payout),
    recent: Array.isArray(s.recent) ? objs(s.recent).slice(-12).map((r) => num(r.p)).filter((v): v is number => v !== null) : [],
  })).filter((s) => s.sid && s.job);
  if (!strategies.length) return null;
  const series: UdPoint[] = Array.isArray(data.series) ? objs(data.series).slice(-300).flatMap((r) => { const t = num(r.t), v = num(r.cum); return t !== null && v !== null ? [{ t: t * 1000, v }] : []; }) : [];
  const u = isObj(data.unique) ? data.unique : null;
  const unique: FwdUnique | null = u && num(u.n) !== null && num(u.W) !== null && num(u.pnl) !== null ? { n: nz(u.n), w: nz(u.W), pnl: nz(u.pnl) } : null;
  return { asOf, windowStart: str(w.start, 40) ?? '', windowEnd: str(w.end, 40) ?? '', jobs, strategies, series, unique };
}

/** The parsed feed, bounded read, no cache of its own (the hub's own cache sits above it). */
export async function readForward(deps: HubDeps): Promise<ForwardRead> {
  const r = await boundedRead(deps, path.join(deps.home, FORWARD_FILE), MAX_FEED);
  if (r.text === null) return { feed: null, reason: r.reason ?? '파일 없음' };
  try {
    const feed = parseForwardFeed(JSON.parse(r.text) as unknown);
    return feed ? { feed, reason: null } : { feed: null, reason: '형식 오류' };
  } catch { return { feed: null, reason: '형식 오류 (잘린 파일?)' }; }
}

/* ───────── words ───────── */

const MINUS = '\u2212';
export const fmtUsd = (v: number): string => `${v > 0 ? '+' : v < 0 ? MINUS : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtEv = (v: number | null): string => (v === null ? '—' : `${v > 0 ? '+' : v < 0 ? MINUS : ''}${(Math.abs(v) * 100).toFixed(1)}%`);
const fmtRate = (v: number | null): string => (v === null ? '—' : `${(v * 100).toFixed(1)}%`);
const tone = (v: number): 'ok' | 'bad' | 'info' => (v > 0 ? 'ok' : v < 0 ? 'bad' : 'info');
const mmdd = (iso: string): string => (iso.length >= 16 ? `${iso.slice(5, 7)}-${iso.slice(8, 10)} ${iso.slice(11, 16)}` : '—');
/** A stop flag in the owner's words. Flags are notes only: nothing stops by itself. */
export function flagWord(k: string): string {
  if (/STOP/i.test(k)) return '중지 규칙 도달 (알림만)';
  if (/E_PASS/i.test(k)) return '기대값 0 초과 증거 (알림)';
  if (/E_FAIL/i.test(k)) return '기대값 +5% 미달 증거 (알림)';
  return '알림';
}
const flagsOf = (s: FwdStrategy): string => (s.flags.length ? [...new Set(s.flags.map(flagWord))].join(' · ') : s.stopN === null ? '없음' : `없음 (n ${s.stopN}부터 판단)`);
const mark = (s: FwdStrategy): string => (s.shadow ? `${s.label} (그림자)` : s.label);

export interface ForwardPage {
  state: HubState; headline: string; decision: string; kpis: HubKpi[]; sections: HubSection[]; alerts: HubAlert[]; metrics: Record<string, HubMetricValue>; view: UpdownPaperView;
}

/** The win rate at which an average payout breaks even (stake 1, win pays `p`): 1 / (1 + p). */
export const breakEvenRate = (avgPayout: number | null): number | null => (avgPayout !== null && avgPayout > 0 ? 1 / (1 + avgPayout) : null);

const toUd = (s: FwdStrategy): UdStrategy => ({
  id: s.sid, label: s.label.replace(/\s*[\u3252\u325F\u32B5]\s*/g, ' · ').replace(/_/g, '-'), rule: s.rule, blurb: s.blurb, lane: s.lane, compare: s.shadow, n: s.n, w: s.w, l: s.l, winRate: s.winRate, pnl: s.pnl, ev: s.ev, avgPayout: s.avgPayout,
  lastSignal: s.lastSignal ? s.lastSignal.replace(/^(\d\d-\d\d) (\d\d:\d\d).*$/, '$1 $2') : null,
  stop: s.flags.some((k) => /STOP/i.test(k)), stopFrom: s.stopN, todayN: s.todayN, todayPnl: s.todayPnl, recent: s.recent,
});

/** The page's own view: totals count the main strategies only (compare rows repeat a main row), sorted best first. */
export function buildView(feed: FwdFeed, now: number): UpdownPaperView {
  const main = feed.strategies.filter((s) => !s.shadow);
  const sum = (f: (s: FwdStrategy) => number): number => main.reduce((a, s) => a + f(s), 0);
  const n = sum((s) => s.n), w = sum((s) => s.w);
  const payoutN = main.filter((s) => s.n > 0 && s.avgPayout !== null).reduce((a, s) => a + s.n, 0);
  const avgPayout = payoutN > 0 ? main.reduce((a, s) => a + (s.n > 0 && s.avgPayout !== null ? s.n * s.avgPayout : 0), 0) / payoutN : null;
  const winStart = Date.parse(feed.windowStart), winEnd = Date.parse(feed.windowEnd);
  const phase: UpdownPaperView['phase'] = Number.isFinite(winStart) && now < winStart ? 'before' : Number.isFinite(winEnd) && now >= winEnd ? 'after' : 'running';
  const byPnl = (a: UdStrategy, b: UdStrategy): number => b.pnl - a.pnl || b.n - a.n || a.label.localeCompare(b.label);
  const rows = feed.strategies.map(toUd);
  const hot = rows.filter((r) => !r.compare);
  const runnersOk = feed.jobs.every((j) => (j.runner === null || j.runner === 'RUNNING' || j.runner === 'DONE') && j.unitsOk !== false && !(j.runner === 'RUNNING' && j.heartbeatS !== null && j.heartbeatS > 120) && j.ordersEnabled !== true && j.paperOnly !== false);
  const late = now - Date.parse(feed.asOf) > FORWARD_STALE_MS;
  const pending = feed.jobs.reduce((a, j) => a + (j.pending ?? 0), 0);
  const u = feed.unique && feed.unique.n > 0 && feed.unique.n < n ? feed.unique : null;
  return {
    phase, windowText: `${mmdd(feed.windowStart)} ~ ${mmdd(feed.windowEnd)}`, asOf: feed.asOf,
    hero: {
      pnl: sum((s) => s.pnl), todayPnl: sum((s) => s.todayPnl), todayN: sum((s) => s.todayN), n, w, l: sum((s) => s.l), winRate: n > 0 ? w / n : null,
      breakEven: breakEvenRate(avgPayout), uniqueN: u ? u.n : null, uniqueW: u ? u.w : null, uniquePnl: u ? u.pnl : null,
    },
    series: feed.series, active: hot.filter((r) => r.n > 0).sort(byPnl), idle: hot.filter((r) => r.n === 0), compare: rows.filter((r) => r.compare).sort(byPnl),
    runner: { ok: runnersOk && !late, text: late ? '기록 갱신 멈춤' : runnersOk ? `러너 ${feed.jobs.length}개 정상` : '러너 확인 필요', pending },
  };
}

/** The page's main content from the feed. Totals leave the 그림자 rows out (they repeat a main row). */
export function buildForward(feed: FwdFeed, now: number): ForwardPage {
  const alerts: HubAlert[] = [];
  let state: HubState = 'ok';
  const warn = (text: string, hint?: string): void => { alerts.push({ level: 'warn', text, ...(hint ? { hint } : {}) }); state = 'warn'; };
  const late = now - Date.parse(feed.asOf) > FORWARD_STALE_MS;
  if (late) warn(`모의거래 기록 갱신 멈춤 · 마지막 ${agoFrom(feed.asOf, now)}`, '1분마다 도는 기록 갱신이 멈췄는지 확인');
  for (const j of feed.jobs) {
    if (j.runner !== null && j.runner !== 'RUNNING' && j.runner !== 'DONE') warn(`${j.title} 모의거래 러너 ${j.runner}`);
    else if (j.unitsOk === false) warn(`${j.title} 모의거래 유닛 멈춤`);
    else if (j.heartbeatS !== null && j.heartbeatS > 120 && j.runner === 'RUNNING') warn(`${j.title} 모의거래 심박 ${Math.round(j.heartbeatS)}초 전`);
    if (j.ordersEnabled === true || j.paperOnly === false) warn(`${j.title}: 모의 전용 표시가 풀림 — 즉시 확인`);
  }
  const mainRows = feed.strategies.filter((s) => !s.shadow);
  const sum = (f: (s: FwdStrategy) => number): number => mainRows.reduce((a, s) => a + f(s), 0);
  const n = sum((s) => s.n), w = sum((s) => s.w), l = sum((s) => s.l), pnl = sum((s) => s.pnl), todayN = sum((s) => s.todayN), todayPnl = sum((s) => s.todayPnl), todayW = sum((s) => s.todayW);
  const rate = n > 0 ? w / n : null;
  const stops = feed.strategies.filter((s) => s.flags.some((k) => /STOP/i.test(k)));
  const allZero = feed.strategies.every((s) => s.n === 0);
  const windowText = `${mmdd(feed.windowStart)} ~ ${mmdd(feed.windowEnd)}`;
  const winStart = Date.parse(feed.windowStart), winEnd = Date.parse(feed.windowEnd);
  const before = Number.isFinite(winStart) && now < winStart, after = Number.isFinite(winEnd) && now >= winEnd;
  const headline = before ? `모의거래 ${feed.strategies.length}개 대기 중 — ${mmdd(feed.windowStart)}에 시작`
    : after ? `모의거래 기간 끝 — 거래 ${fmtInt(n)}건 · ${fmtUsd(pnl)}`
    : allZero ? `모의거래 ${feed.strategies.length}개 가동 중 — 아직 정산된 거래 없음`
    : `모의거래 ${feed.strategies.length}개 가동 중 — 거래 ${fmtInt(n)}건 · 승률 ${fmtRate(rate)} · ${fmtUsd(pnl)}`;
  const decision = stops.length ? `중지 규칙 도달: ${stops.map((s) => s.label).join(' · ')} — 기록만 남김, 중단 여부는 오너 결정`
    : alerts.some((a) => a.level === 'warn') ? '모의거래 러너 상태 확인 필요 (주의 참고)'
    : '조치 없음 · 실주문 없음 · 주문 코드도 없음';
  const view = buildView(feed, now);
  const kpis: HubKpi[] = [
    kpi('정산 거래', fmtInt(n), { status: 'info', hint: `승 ${fmtInt(w)} · 패 ${fmtInt(l)} · 그림자 제외` }),
    kpi('승률', fmtRate(rate), { status: rate === null ? 'info' : rate >= (view.hero.breakEven ?? 0.5) ? 'ok' : 'bad', hint: n > 0 ? '무승부는 패 · 그림자 제외' : '정산된 거래가 쌓이면 표시' }),
    kpi('누적 손익', fmtUsd(pnl), { unit: '$100 고정', status: tone(pnl), hint: '가상 손익 · 전략별 합산(겹치는 거래 포함) · 그림자 제외' }),
    kpi('오늘', fmtUsd(todayPnl), { unit: '$100 고정', status: tone(todayPnl), hint: `거래 ${fmtInt(todayN)}건 · 승 ${fmtInt(todayW)} 패 ${fmtInt(todayN - todayW)} · KST 오늘` }),
  ];

  const sections: HubSection[] = [];
  const rows = feed.strategies.map((s) => [
    mark(s), s.lane, fmtInt(s.n), `${fmtInt(s.w)}-${fmtInt(s.l)}`, fmtRate(s.winRate), fmtUsd(s.pnl), fmtUsd(s.pnlKelly), fmtEv(s.ev),
    s.todayN > 0 ? `${fmtUsd(s.todayPnl)} (${fmtInt(s.todayN)}건)` : '—', s.lastSignal ? s.lastSignal.replace(/^(\d\d-\d\d) (\d\d:\d\d).*$/, '$1 $2') : '—', flagsOf(s),
  ]);
  sections.push(sec.table(`전략별 기록 · ${feed.strategies.length}개`, ['전략', '레인', '거래', '승-패', '승률', `손익 ($${STAKE} 고정)`, '켈리 손익 (참고)', '기대값 (1달러당)', '오늘', '마지막 신호 (KST)', '중지 깃발'], rows, {
    open: true, num: [2, 4, 5, 6, 7], strong: [3, 5], wrap: [10], fold: [0, 2, 3, 5],
    note: `기간 ${windowText} (KST) · 가상 $${STAKE} 고정 진입 · 켈리 손익은 같은 신호에 상한 $50 켈리 1/4을 걸었을 때(참고) · 그림자는 비교용이라 합계에서 뺌 · 중지 깃발은 기록만 하고 스스로 멈추지 않음`,
    tips: { 4: '정산된 거래 중 이긴 비율 (무승부는 패)', 7: '거래당 1달러를 걸었을 때 평균 손익' },
  }));
  const cards: HubCardItem[] = feed.jobs.map((j) => {
    const mine = feed.strategies.filter((s) => s.job === j.key);
    const main = mine.filter((s) => !s.shadow);
    const jn = main.reduce((a, s) => a + s.n, 0), jp = main.reduce((a, s) => a + s.pnl, 0);
    const ok = j.runner === 'RUNNING' && j.unitsOk !== false && (j.heartbeatS === null || j.heartbeatS <= 120);
    return {
      title: j.title, badge: '모의', state: j.runner === 'DONE' ? 'idle' : ok ? 'ok' : 'warn', sub: `전략 ${mine.map((s) => s.label).join(' · ')}`,
      rows: [
        { label: '러너', value: j.runner === 'RUNNING' ? '가동 중' : j.runner === 'DONE' ? '기간 끝' : j.runner ?? '확인 불가', status: ok ? 'ok' as const : j.runner === 'DONE' ? 'info' as const : 'bad' as const },
        { label: '정산 거래', value: fmtInt(jn) },
        { label: '손익', value: fmtUsd(jp), status: tone(jp) },
        { label: '기록 갱신', value: j.heartbeatS === null ? '—' : `${Math.round(j.heartbeatS)}초 전` },
        // A bundle that started later than the main window shows its own period (a late start is not a gap).
        ...(j.windowStart && j.windowStart !== feed.windowStart ? [{ label: '기간 (KST)', value: `${mmdd(j.windowStart)} ~ ${j.windowEnd ? mmdd(j.windowEnd) : '—'}` }] : []),
      ],
    };
  });
  sections.push(sec.cards(`가동 상태 · 모의거래 ${feed.jobs.length}묶음`, cards, { cols: 3, open: true, note: '주문 없음 · 모의 전용 · 러너는 오너 지시 없이 멈추지 않음' }));
  sections.push(sec.text('집계 기준', [
    `기간 ${windowText} (KST), 90일. 기간 안에 닫히는 봉의 신호만 기록합니다. 나중에 시작한 묶음은 위 카드의 기간 줄에 따로 적습니다.`,
    `진입은 신호 봉이 닫힌 뒤 1.3초 이후 첫 호가, 하락 쪽은 매도호가·상승 쪽은 매수호가 기준. 정산은 만기 시점의 1초 가격이고 같으면 패입니다.`,
    `손익은 가상 $${STAKE} 고정. 켈리 손익은 참고용 별도 열입니다. 그림자 전략은 합계에서 뺍니다.`,
    '중지 깃발이 서도 러너는 멈추지 않고, 중단 여부는 오너가 정합니다.',
    '아래 접힌 칸의 히트 점수는 UPDOWN 게임 레인의 기록이라 이 표와 합치지 않습니다.',
  ].join('\n'), { open: false }));

  const metrics: Record<string, HubMetricValue> = {
    '모의 전략': `${feed.strategies.length}개 가동`, '정산 거래': n, '승률': fmtRate(rate), '누적 손익': `${fmtUsd(pnl)} ($${STAKE} 고정)`, '오늘': fmtUsd(todayPnl),
  };
  return { state, headline, decision, kpis, sections, alerts, metrics, view };
}
