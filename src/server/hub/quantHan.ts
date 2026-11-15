/**
 * QUANT 「실계좌 LIVE · Han」 (owner 2026-11-14): the real-money account's own card, read from the `han` block of the job's
 * dashboard file (read-only). Kept apart from the paper tables: its own section kind, its own badge, and a number the engine has not
 * written yet reads 「수집 전」 — never a guess. Pure: the caller passes `now`.
 */
import type { HubSection } from '../../shared/hub-types';
import { isObj, num, scrub, toIso } from './shared';

/** The 5억 floor and its deadline (2026-11-16 24:00 KST = 11-17 00:00 KST). */
export const HAN_FLOOR_KRW = 500_000_000;
export const HAN_DEADLINE_MS = Date.parse('2026-11-17T00:00:00+09:00');
export const HAN_STALE_MS = 5 * 60_000;
const NOT_YET = '수집 전';
/** 오늘 손익은 엔진이 today_pnl_krw 를 쓸 때까지 「집계 중」 — 누적값을 대신 쓰지 않는다. */
const PENDING = '집계 중';
/** 순포지션 explanation, shared with the paper tables (quantVolmax INV_TIP). */
export const HAN_INV_TIP = '순포지션 = 시작할 때 들고 있던 코인 대비 늘거나 줄어든 양을 원화로 바꾼 값(+ 더 샀음, − 더 팔았음). 보유 코인 전체 평가액이 아님';
/** Han card inventory note: one line under the coin table. Holdings (stock), not profit — the price gain/loss lives in 「재고 평가 손익」 above. */
export const HAN_STOCK_TIP = '지금 가격으로 환산한 금액 · 차이 + 는 기준보다 더 들고 있음, − 는 덜 들고 있음 (손익 아님)';
/** Header badge for the QUANT tab while the real account is live. */
export const HAN_LIVE_TAG = 'Han 실계좌 LIVE';
/** 「현재 전략」 default until the engine writes strategy_summary / strategy_note into the han block. */
export const HAN_STRATEGY_DEFAULT = '기준 재고보다 적으면 메이커 매수, 많으면 메이커 매도로 스프레드 수익. 바이낸스 가격 가드 켜짐. 20bp 급락 때만 초과 재고 IOC 축소. XRP 가드 0.5bp·호가 15만. BTC 1틱 앞서기 끔(22:58).';
export const HAN_STRATEGY_BASIS = '22:58 기준';
const SYMS_KO: Record<string, string> = { BTC: '비트코인', ETH: '이더리움', XRP: '리플', SOL: '솔라나' };

const toNum = (v: unknown): number | null => { const n = num(v); if (n !== null) return n; return typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null; };
const krw = (n: number): string => `${Math.round(n).toLocaleString('en-US')}원`;
const signed = (n: number): string => `${Math.round(n) > 0 ? '+' : Math.round(n) < 0 ? '−' : ''}${krw(Math.abs(n))}`;
/** The coin table: whole won with commas, no unit per cell (the table caption says 원) so four amounts fit a 390 screen. */
const won = (n: number): string => `${Math.round(n) < 0 ? '−' : ''}${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
const swon = (n: number): string => `${Math.round(n) > 0 ? '+' : Math.round(n) < 0 ? '−' : ''}${won(Math.abs(n))}`;
const pct1 = (r: number): string => `${(r * 100).toFixed(1)}%`;

/**
 * Real money only when the mode text says so AND nothing says test: fails closed (paper) on any doubt.
 * 「모의 실주문(전송 안 함)」 contains 실주문 but is paper; `dryrun: true` or an engine mode with dry/paper/모의 also wins.
 */
export function isRealMode(mode: unknown, han: Record<string, unknown> = {}): boolean {
  if (typeof mode !== 'string') return false;
  if (han.real_money === false) return false;
  if (han.dryrun !== false && han.dryrun !== undefined) return false;
  const engine = typeof han.engine_mode === 'string' ? han.engine_mode : '';
  if (/dry|paper|sim|모의|페이퍼/i.test(engine)) return false;
  if (/모의|페이퍼|전송\s*안|시뮬|테스트|dry|paper|sim/i.test(mode)) return false;
  return /실주문|실거래|실계좌|live/i.test(mode);
}

function uptimeText(min: number | null): string {
  if (min === null) return NOT_YET;
  const m = Math.round(min);
  return m < 60 ? `${m}분째` : `${Math.floor(m / 60)}시간 ${m % 60}분째`;
}

const hoursText = (h: number): string => (h >= 24 ? `${Math.floor(h / 24)}일 ${Math.floor(h % 24)}시간` : `${Math.floor(h)}시간 ${Math.floor((h % 1) * 60)}분`);

function strategyOf(han: Record<string, unknown> | null): { text: string; basis: string | null } {
  for (const k of ['strategy_summary', 'strategy_note']) {
    const t = han ? scrub(han[k], 300).trim() : '';
    if (t) return { text: t, basis: null };
  }
  return { text: HAN_STRATEGY_DEFAULT, basis: HAN_STRATEGY_BASIS };
}

const BUY = /^(?:buy|bid|b|매수)$/i;
const SELL = /^(?:sell|ask|s|매도)$/i;
/**
 * Open orders of one coin, split by side when the engine says which side: a list of orders with `side`, an object
 * `{buy, sell}` / `{bid, ask}`, or `open_buy_orders`/`open_sell_orders`. A bare count (or a list without sides) is the total only.
 */
export function openOrdersOf(per: unknown): { buy: number; sell: number } | { total: number } | null {
  if (!isObj(per)) return null;
  const nb = toNum(per.open_buy_orders ?? per.open_orders_buy), ns = toNum(per.open_sell_orders ?? per.open_orders_sell);
  if (nb !== null || ns !== null) return { buy: Math.round(nb ?? 0), sell: Math.round(ns ?? 0) };
  for (const k of ['open_orders', 'open_order_count', 'open_orders_count']) {
    const v = per[k];
    if (Array.isArray(v)) {
      const sides = v.map((o) => (isObj(o) ? String(o.side ?? o.type ?? '').trim() : ''));
      if (v.length && sides.every((x) => BUY.test(x) || SELL.test(x))) return { buy: sides.filter((x) => BUY.test(x)).length, sell: sides.filter((x) => SELL.test(x)).length };
      return { total: v.length };
    }
    if (isObj(v)) {
      const b = toNum(v.buy ?? v.bid), sl = toNum(v.sell ?? v.ask);
      if (b !== null || sl !== null) return { buy: Math.round(b ?? 0), sell: Math.round(sl ?? 0) };
      continue;
    }
    const n = toNum(v);
    if (n !== null && n >= 0) return { total: Math.round(n) };
  }
  return null;
}
const ordersText = (o: ReturnType<typeof openOrdersOf>): string => (o === null ? '—' : 'total' in o ? `${o.total}건` : `매수 ${o.buy} · 매도 ${o.sell}`);

/** 「손익 맞춤 차이」 (엔진이 계산한 손익과 계좌 평가액이 어긋난 원화): 이 이상이면 주의색. 지금 값은 0원 근처. */
export const HAN_RESIDUAL_WARN_KRW = 1000;
const KST_MS = 9 * 3_600_000;
const p2 = (n: number): string => String(n).padStart(2, '0');
/** 한국시간 「MM-DD HH:MM」, now 와 같은 날이면 「HH:MM」만. 읽을 수 없으면 null. */
function kstText(v: unknown, now: number): string | null {
  const iso = toIso(v);
  if (iso === null) return null;
  const k = new Date(Date.parse(iso) + KST_MS), n = new Date(now + KST_MS);
  const hm = `${p2(k.getUTCHours())}:${p2(k.getUTCMinutes())}`;
  return k.getUTCFullYear() === n.getUTCFullYear() && k.getUTCMonth() === n.getUTCMonth() && k.getUTCDate() === n.getUTCDate() ? hm : `${p2(k.getUTCMonth() + 1)}-${p2(k.getUTCDate())} ${hm}`;
}

function residualOf(han: Record<string, unknown>): { text: string; tone: 'quiet' | 'warn' } | null {
  const r = toNum(han.pnl_residual_krw);
  if (r === null || Math.round(r) === 0) return null;
  const big = Math.abs(r) >= HAN_RESIDUAL_WARN_KRW;
  return { text: `손익 맞춤 차이 ${signed(r)}${big ? ' — 거래 손익과 계좌 평가액이 어긋났습니다. 확인 필요' : ''}`, tone: big ? 'warn' : 'quiet' };
}

const qty = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 2 : 8 });
/** 기준 재고 변경 기록, 최근 것부터. 「전」은 기록에 있으면 그것, 없으면 바로 앞 기록의 기준, 그것도 없으면 「—」. */
function baseChangesOf(han: Record<string, unknown>, now: number): { count: number; rows: { at: string; coin: string; before: string; after: string }[] } | null {
  if (!Array.isArray(han.base_changes)) return null;
  const items = han.base_changes.filter(isObj).flatMap((e) => { const t = toIso(e.at); return t && isObj(e.base) ? [{ t, ms: Date.parse(t), after: e.base, before: [e.before, e.prev_base, e.old_base].find(isObj) ?? null }] : []; }).sort((a, b) => a.ms - b.ms);
  if (!items.length) return null;
  const rank = (x: string): number => { const i = SYM_ORDER.indexOf(x); return i < 0 ? 99 : i; };
  const rows = items.flatMap((it, i) => {
    const prev = it.before ?? (i > 0 ? items[i - 1]!.after : null);
    return Object.keys(it.after).sort((x, y) => rank(x) - rank(y)).flatMap((sym) => {
      const a = toNum(it.after[sym]), b = prev ? toNum(prev[sym]) : null;
      if (a === null || (b !== null && b === a)) return [];
      return [{ ms: it.ms, at: kstText(it.t, now) ?? '', coin: SYMS_KO[sym] ?? scrub(sym, 12), before: b === null ? '—' : qty(b), after: qty(a) }];
    });
  });
  return rows.length ? { count: items.length, rows: rows.sort((a, b) => b.ms - a.ms).slice(0, 24).map(({ ms: _ms, ...r }) => r) } : null;
}

const LOOP_REVERT = /revert|rollback|되돌/i;
const LOOP_KEEP = /keep|kept|hold|adopt|accept|유지|정상|ok/i;
/** 「자동 조정」: 최근 변경 · 유지/되돌림 · 다음 점검. 엔진 필드 이름이 아직 정해지지 않아 흔한 이름들을 받고, 읽을 것이 없으면 null(줄 없음). */
function loopOf(han: Record<string, unknown>, now: number): { change: string; verdict: string | null; next: string | null } | null {
  const lp = han.loop;
  if (typeof lp === 'string') { const t = scrub(lp, 200).trim(); return t ? { change: t, verdict: null, next: null } : null; }
  if (!isObj(lp)) return null;
  const pick = (...ks: string[]): unknown => ks.map((k) => lp[k]).find((v) => v !== undefined && v !== null && v !== '');
  const ch = pick('last_change', 'change', 'summary', 'text', 'note', 'message');
  let change = '';
  if (typeof ch === 'string') change = scrub(ch, 200).trim();
  else if (isObj(ch)) {
    const name = scrub(ch.param ?? ch.name ?? ch.key ?? '', 40).trim(), from = ch.from ?? ch.old, to = ch.to ?? ch.new;
    const arrow = from !== undefined && to !== undefined ? `${scrub(String(from), 24)} → ${scrub(String(to), 24)}` : '';
    change = scrub(ch.text ?? ch.summary ?? [name, arrow].filter(Boolean).join(' '), 200).trim();
  }
  const raw = pick('verdict', 'decision', 'result', 'state', 'status');
  const rawText = typeof raw === 'string' ? raw : raw === true ? 'keep' : '';
  const verdict = LOOP_REVERT.test(rawText) ? '되돌림' : LOOP_KEEP.test(rawText) ? '유지' : rawText ? scrub(rawText, 20).trim() || null : null;
  const next = kstText(pick('next_check_at', 'next_check', 'next_at', 'next_review_at'), now);
  return change || verdict || next ? { change: change || '변경 내용 수집 전', verdict, next } : null;
}

const SYM_ORDER = ['BTC', 'ETH', 'XRP', 'SOL'];
type HanInv = NonNullable<Extract<HubSection, { kind: 'live' }>['inventory']>;
/** Per coin: 보유액 (holding_qty × mid) / 기준액 (base_qty × mid) / 차이 / 미체결. A coin with no quantities falls back to the older `inventory[].krw` (the held amount) for 보유액. */
function inventoryOf(han: Record<string, unknown>): HanInv | null {
  const per = isObj(han.per_symbol) ? han.per_symbol : {};
  const oldKrw = new Map((Array.isArray(han.inventory) ? han.inventory.filter(isObj) : []).flatMap((x) => (typeof x.symbol === 'string' ? [[x.symbol, toNum(x.krw)] as const] : [])));
  const rank = (x: string): number => { const i = SYM_ORDER.indexOf(x); return i < 0 ? 99 : i; };
  const syms = [...new Set([...Object.keys(per), ...oldKrw.keys()])].sort((x, y) => rank(x) - rank(y)).slice(0, 12);
  if (!syms.length) return null;
  const vals = syms.map((sym) => {
    const p = isObj(per[sym]) ? per[sym] : {};
    const mid = toNum(p.mid), hq = toNum(p.holding_qty), bq = toNum(p.base_qty);
    // Rounded per row, so the 합계 row is exactly the sum of the rows on screen.
    const r = (x: number | null | undefined): number | null => (x === null || x === undefined ? null : Math.round(x));
    const hold = mid !== null && hq !== null ? r(hq * mid) : r(oldKrw.get(sym));
    const base = mid !== null && bq !== null ? r(bq * mid) : null;
    return { sym, hold, base, diff: hold !== null && base !== null ? hold - base : null, orders: openOrdersOf(p) };
  });
  // A total only when every coin has the value: a partial sum would read as the whole.
  const tot = (xs: (number | null)[]): number | null => (xs.every((x) => x !== null) ? xs.reduce<number>((a, x) => a + (x ?? 0), 0) : null);
  const h = tot(vals.map((v) => v.hold)), b = tot(vals.map((v) => v.base)), d = tot(vals.map((v) => v.diff));
  return {
    rows: vals.map((v) => ({ coin: SYMS_KO[v.sym] ?? scrub(v.sym, 12), hold: v.hold === null ? NOT_YET : won(v.hold), base: v.base === null ? NOT_YET : won(v.base), diff: v.diff === null ? NOT_YET : swon(v.diff), orders: ordersText(v.orders) })),
    total: { hold: h === null ? NOT_YET : won(h), base: b === null ? NOT_YET : won(b), diff: d === null ? NOT_YET : swon(d) },
    showOrders: vals.some((v) => v.orders !== null), tip: HAN_STOCK_TIP,
  };
}

export function hanSection(data: unknown, now: number): HubSection {
  const han = isObj(data) && isObj(data.han) ? data.han : null;
  const title = '실계좌 LIVE · Han';
  if (!han) {
    return { kind: 'live', title, open: true, real: false, badge: '실거래 시작 전 · 모의', warn: '', conclusion: `실계좌 자료 ${NOT_YET} — 엔진이 아직 Han 자료를 올리지 않았습니다`, nums: [], engine: { state: NOT_YET, tone: 'warn', reason: '', uptime: NOT_YET }, inventory: null, strategy: strategyOf(null), residual: null, loop: null, baseChanges: null };
  }
  const real = isRealMode(han.mode, han);
  const asof = toIso(han.generated_at);
  const stale = asof === null || now - Date.parse(asof) > HAN_STALE_MS;
  const ageMin = asof === null ? null : Math.max(0, Math.floor((now - Date.parse(asof)) / 60_000));
  const warn = stale ? `데이터 멈춤 — ${ageMin === null ? '갱신 시각을 알 수 없습니다' : `마지막 갱신 ${ageMin}분 전`}. 아래 숫자를 믿지 마세요` : '';

  // 거래 손익 + 시작 재고 평가손익. The engine's own split (session_pnl_krw / inventory_mtm_krw) wins; the older dryrun file has today_pnl_krw + baseline.pnl_krw.
  // 오늘 손익 = today_pnl_krw (한국시간 0시부터)만. 거래 + 재고 평가 손익(session + inventory_mtm)은 라이브 시작부터의 누적이라 「누적 손익」으로만 쓴다.
  const session = toNum(han.session_pnl_krw);
  const base = toNum(han.inventory_mtm_krw) ?? (isObj(han.baseline) && han.baseline.complete !== false ? toNum(han.baseline.pnl_krw) : null);
  const cumulative = session === null ? toNum(han.today_real_pnl_krw) : session + (base ?? 0);
  const today = toNum(han.today_pnl_krw);
  const todayVol = toNum(han.today_volume_krw);
  const weekVol = toNum(han.week_volume_krw);
  const fees = toNum(han.fees_paid_krw ?? han.today_fees_krw);

  const ratio = weekVol === null ? null : weekVol / HAN_FLOOR_KRW;
  const left = HAN_DEADLINE_MS - now;
  const hoursLeft = left / 3_600_000;
  const remain = weekVol === null ? null : Math.max(0, HAN_FLOOR_KRW - weekVol);
  const floor = ratio === null ? null : { ratio, hoursLeft: Math.max(0, hoursLeft), perHour: left > 0 && remain ? remain / hoursLeft : null };
  const floorSub = ratio === null ? '' : left <= 0 ? '마감이 지났습니다' : remain === 0 ? '5억 달성' : `남은 ${hoursText(hoursLeft)} · 시간당 ${krw((remain ?? 0) / hoursLeft)} 필요`;

  // The QUANT tab's headline: the same three values as the tiles below (오늘 실제 손익 · 오늘 거래대금 · 5억 하한 진행률).
  const lead = real ? '실계좌 Han' : '실거래 시작 전(모의) Han';
  const conclusion = `${lead} 오늘 ${today === null ? PENDING : signed(today)} · 거래대금 ${todayVol === null ? NOT_YET : krw(todayVol)} · 5억 하한 ${ratio === null ? NOT_YET : `${pct1(ratio)} 채움`}`;

  // 누적 손익은 따로 한 칸: QUANT 머리(히어로)가 오늘 · 누적 두 숫자를 크게 쓴다.
  const cumSub = cumulative === null || session === null ? '' : `거래 ${signed(session)} + 재고 평가 ${base === null ? NOT_YET : signed(base)}`;
  const nums = [
    { label: '오늘 실제 손익', value: today === null ? PENDING : signed(today), sub: '', missing: today === null },
    { label: '누적 손익', value: cumulative === null ? NOT_YET : signed(cumulative), sub: cumSub, missing: cumulative === null },
    { label: '오늘 거래대금', value: todayVol === null ? NOT_YET : krw(todayVol), sub: '', missing: todayVol === null },
    { label: '이번 주 거래대금', value: weekVol === null ? NOT_YET : krw(weekVol), sub: '', missing: weekVol === null },
    { label: '5억 하한 진행률', value: ratio === null ? NOT_YET : pct1(ratio), sub: floorSub, missing: ratio === null },
    { label: '실제 부과 수수료', value: fees === null ? NOT_YET : krw(fees), sub: '', missing: fees === null },
  ];

  const health = isObj(han.health) ? han.health : {};
  const stopped = han.kill_switch === true || (isObj(han.risk) && isObj(han.risk.HAN) && han.risk.HAN.stopped === true);
  const statusWord = typeof han.status === 'string' ? scrub(han.status, 20).trim() : '';
  const okState = !stopped && statusWord === '정상';
  const riskReason = isObj(han.risk) && isObj(han.risk.HAN) && typeof han.risk.HAN.reason === 'string' ? han.risk.HAN.reason : '';
  const reason = scrub(typeof han.status_reason === 'string' && han.status_reason ? han.status_reason : riskReason, 200).trim() || (han.kill_switch === true ? '긴급 정지 켜짐' : '');
  const engine = { state: stopped ? '정지' : statusWord || '확인 필요', tone: okState ? 'ok' as const : 'bad' as const, reason, uptime: uptimeText(toNum(health.engine_up_minutes) ?? toNum(han.engine_up_minutes)) };

  const inventory = inventoryOf(han);
  return { kind: 'live', title, open: true, real, badge: real ? '실계좌 · 실돈' : '실거래 시작 전 · 모의', warn, conclusion, nums, engine, inventory, strategy: strategyOf(han), residual: residualOf(han), floor, loop: loopOf(han, now), baseChanges: baseChangesOf(han, now), note: asof ? undefined : '갱신 시각 없음' };
}
