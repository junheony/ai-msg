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
/** 순포지션 explanation, shared with the paper tables (quantVolmax INV_TIP). */
export const HAN_INV_TIP = '순포지션 = 시작할 때 들고 있던 코인 대비 늘거나 줄어든 양을 원화로 바꾼 값(+ 더 샀음, − 더 팔았음). 보유 코인 전체 평가액이 아님';
/** Han card inventory note: this table is holdings (stock), not profit — the loss/gain lives in 「재고 평가 손익」 above. */
export const HAN_STOCK_TIP = '이 표는 손익이 아니라 보유 재고 금액입니다. 부호는 시작 때보다 늘었는지(+)·줄었는지(−)일 뿐이며, 재고 가격 변동으로 생긴 손익은 위 「오늘 실제 손익」의 「재고 평가 손익」입니다';
/** Header badge for the QUANT tab while the real account is live. */
export const HAN_LIVE_TAG = 'Han 실계좌 LIVE';
/** 「현재 전략」 default until the engine writes strategy_summary / strategy_note into the han block. */
export const HAN_STRATEGY_DEFAULT = '기준 재고보다 적으면 메이커 매수, 많으면 메이커 매도로 스프레드 수익. 바이낸스 가격 가드 켜짐. 20bp 급락 때만 초과 재고 IOC 축소. XRP 가드 0.5bp·호가 15만. BTC 1틱 앞서기 끔(22:58).';
export const HAN_STRATEGY_BASIS = '22:58 기준';
const SYMS_KO: Record<string, string> = { BTC: '비트코인', ETH: '이더리움', XRP: '리플', SOL: '솔라나' };

const toNum = (v: unknown): number | null => { const n = num(v); if (n !== null) return n; return typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null; };
const krw = (n: number): string => `${Math.round(n).toLocaleString('en-US')}원`;
const signed = (n: number): string => `${Math.round(n) > 0 ? '+' : Math.round(n) < 0 ? '−' : ''}${krw(Math.abs(n))}`;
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

/** Open-order count of one coin: the first of the three field names the engine may use that holds a count (a list counts its length). */
function openOrdersOf(per: unknown): number | null {
  if (!isObj(per)) return null;
  for (const k of ['open_orders', 'open_order_count', 'open_orders_count']) {
    const v = per[k];
    const n = Array.isArray(v) ? v.length : toNum(v);
    if (n !== null && n >= 0) return Math.round(n);
  }
  return null;
}

export function hanSection(data: unknown, now: number): HubSection {
  const han = isObj(data) && isObj(data.han) ? data.han : null;
  const title = '실계좌 LIVE · Han';
  if (!han) {
    return { kind: 'live', title, open: true, real: false, badge: '실거래 시작 전 · 모의', warn: '', conclusion: `실계좌 자료 ${NOT_YET} — 엔진이 아직 Han 자료를 올리지 않았습니다`, nums: [], engine: { state: NOT_YET, tone: 'warn', reason: '', uptime: NOT_YET }, inventory: null, strategy: strategyOf(null) };
  }
  const real = isRealMode(han.mode, han);
  const asof = toIso(han.generated_at);
  const stale = asof === null || now - Date.parse(asof) > HAN_STALE_MS;
  const ageMin = asof === null ? null : Math.max(0, Math.floor((now - Date.parse(asof)) / 60_000));
  const warn = stale ? `데이터 멈춤 — ${ageMin === null ? '갱신 시각을 알 수 없습니다' : `마지막 갱신 ${ageMin}분 전`}. 아래 숫자를 믿지 마세요` : '';

  // 거래 손익 + 시작 재고 평가손익. The engine's own split (session_pnl_krw / inventory_mtm_krw) wins; the older dryrun file has today_pnl_krw + baseline.pnl_krw.
  const session = toNum(han.session_pnl_krw ?? han.today_pnl_krw);
  const base = toNum(han.inventory_mtm_krw) ?? (isObj(han.baseline) && han.baseline.complete !== false ? toNum(han.baseline.pnl_krw) : null);
  const total = session === null ? toNum(han.today_real_pnl_krw) : session + (base ?? 0);
  const todayVol = toNum(han.today_volume_krw);
  const weekVol = toNum(han.week_volume_krw);
  const fees = toNum(han.fees_paid_krw ?? han.today_fees_krw);

  const ratio = weekVol === null ? null : weekVol / HAN_FLOOR_KRW;
  const left = HAN_DEADLINE_MS - now;
  const hoursLeft = left / 3_600_000;
  const remain = weekVol === null ? null : Math.max(0, HAN_FLOOR_KRW - weekVol);
  const floorSub = ratio === null ? '' : left <= 0 ? '마감이 지났습니다' : remain === 0 ? '5억 달성' : `남은 ${hoursText(hoursLeft)} · 시간당 ${krw((remain ?? 0) / hoursLeft)} 필요`;

  const lead = real ? '실계좌' : '실거래 시작 전(모의)';
  const conclusion = `${lead} 오늘 ${total === null ? NOT_YET : signed(total)}, 5억 하한까지 ${ratio === null ? NOT_YET : `${pct1(ratio)} 채움`} (11/16 24시 마감)`;

  const pnlSub = session === null ? '' : `거래 ${signed(session)} + 재고 평가 손익 ${base === null ? NOT_YET : signed(base)}`;
  const nums = [
    { label: '오늘 실제 손익', value: total === null ? NOT_YET : signed(total), sub: pnlSub, missing: total === null },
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

  const invList = Array.isArray(han.inventory) ? han.inventory.filter(isObj) : null;
  const invTotal = toNum(han.inventory_krw_total) ?? (invList ? invList.reduce((a, x) => a + (toNum(x.krw) ?? 0), 0) : null);
  const inventory = invList === null && invTotal === null ? null : {
    rows: (invList ?? []).map((x): [string, string] => { const k = toNum(x.krw); const s = typeof x.symbol === 'string' ? x.symbol : ''; return [SYMS_KO[s] ?? scrub(s, 12), k === null ? NOT_YET : signed(k)]; }),
    total: invTotal === null ? NOT_YET : signed(invTotal), tip: HAN_STOCK_TIP,
    openOrders: (() => { const per = isObj(han.per_symbol) ? han.per_symbol : {}; const o = (invList ?? []).map((x) => openOrdersOf(typeof x.symbol === 'string' ? per[x.symbol] : null)); return o.some((n) => n !== null) ? o : null; })(),
  };
  return { kind: 'live', title, open: true, real, badge: real ? '실계좌 · 실돈' : '실거래 시작 전 · 모의', warn, conclusion, nums, engine, inventory, strategy: strategyOf(han), note: asof ? undefined : '갱신 시각 없음' };
}
