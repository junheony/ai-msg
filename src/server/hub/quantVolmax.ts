/**
 * QUANT 탭 '빗썸 메이저 수수료 이벤트' (owner 2026-11-12): the paper multi-account volume run, read live from the job's
 * dashboard file on every request (no cache, no restart). Three parts in the owner's layout — 전략 상태판 (one board row),
 * 계정별 표 (one row per account in the data, however many), 진행 로그 (folded, newest first). Read-only; a missing or
 * broken file gives one "데이터 준비 중" text section. Keys follow DASHBOARD_SPEC (schema_version 1); paths and ids never reach the screen.
 */
import path from 'node:path';
import type { HubSection } from '../../shared/hub-types';
import { arr, fmtKrw, isObj, num, objs, scrub, sec, toIso, type HubDeps } from './shared';

export const VOLMAX_FILE = 'jobs/bithumb-volmax-20261112/out/dashboard.json';
const MAX_ROWS = 60;
const MAX_LOG = 200;
const WEEK_GOAL = 5_000_000_000;
const PURPLE = 1_000_000_000;
const ORANGE = 10_000_000_000;
const PAPER_NOTE = '모의 운용 · 실제 주문 없음';
const STALE_MS = 10 * 60_000;
/** Engine `track` (machine name) → screen wording. Missing or unknown → '—'. */
const TRACK_LABEL: Record<string, string> = { major_event: '복귀 메이저', newuser_api: '신규 API', own_hft: '본인 HFT' };
export const trackLabel = (v: unknown): string => (typeof v === 'string' && Object.hasOwn(TRACK_LABEL, v) ? (TRACK_LABEL[v] ?? '—') : '—');

const pick = (o: Record<string, unknown>, ...keys: string[]): unknown => { for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return undefined; };
const text = (v: unknown, max = 300): string => (typeof v === 'string' ? scrub(v, max).trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const toNum = (v: unknown): number | null => { const n = num(v); if (n !== null) return n; if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v); return null; };
/** 억 / 만 원 — shared fmtKrw has no 만, and 20,000,000원 reads worse than 2,000만원. */
const krw = (n: number): string => (Math.abs(n) >= 1e4 && Math.abs(n) < 1e8 ? `${Math.round(n / 1e4).toLocaleString('en-US')}만원` : fmtKrw(n));
const signed = (n: number): string => `${n > 0 ? '+' : n < 0 ? '−' : ''}${krw(Math.abs(n))}`;
const kst = (iso: string | null): string => (iso ? new Date(Date.parse(iso) + 9 * 3_600_000).toISOString().slice(5, 16).replace('T', ' ') : '시각 미상');


/** The inventory cell: a text, or amount(s) per coin, or one KRW sum. */
function inventoryText(v: unknown): string {
  if (typeof v === 'string') return text(v, 80) || '—';
  const n = toNum(v);
  if (n !== null) return n === 0 ? '없음' : krw(n);
  if (isObj(v)) {
    const parts = Object.entries(v).flatMap(([k, x]) => { const a = toNum(x); return a === null || a === 0 ? [] : [`${scrub(k, 12)} ${krw(a)}`]; });
    return parts.length ? parts.join(' · ') : '없음';
  }
  return '—';
}

export interface VolmaxRead { sections: HubSection[]; decision: string | null; accounts: number }

function empty(reason: string): VolmaxRead {
  return { sections: [sec.text('빗썸 메이저 수수료 이벤트', `데이터 준비 중 — ${reason}\n${PAPER_NOTE}`, { open: true, note: PAPER_NOTE })], decision: null, accounts: 0 };
}

const label = (v: unknown): string => text(v, 100);
const pct = (v: number): string => `${Math.min(999, Math.round(v * 100))}%`;
const sum = (xs: (number | null)[]): number => xs.reduce<number>((a, x) => a + (x ?? 0), 0);

/** Pure: the dashboard JSON (DASHBOARD_SPEC schema_version 1) → the sections. Totals are summed from the shown rows, so headline and table agree. */
export function volmaxSections(data: unknown, now: number): VolmaxRead {
  if (!isObj(data)) return empty('화면에 쓸 자료가 아직 올라오지 않았습니다.');
  const st = isObj(data.strategy) ? data.strategy : {};
  const asof = toIso(pick(data, 'generated_at', 'updated_at', 'asof'));
  const old = asof !== null && now - Date.parse(asof) > STALE_MS;
  const numbers = arr(st.key_numbers).flatMap((x) => {
    if (typeof x === 'string') return [text(x, 160)];
    if (!isObj(x)) return [];
    const l = label(x.label), v = text(x.value, 100);
    return l || v ? [l && v ? `${l} ${v}` : l || v] : [];
  }).filter(Boolean).slice(0, 16);
  const decisions = arr(st.owner_decisions).map((x) => text(x, 300)).filter(Boolean);
  const decide = decisions.join('\n');
  const board: HubSection = {
    kind: 'board', title: '빗썸 메이저 수수료 이벤트 — 전략 상태판', open: true,
    note: `${PAPER_NOTE} · 읽기 전용${old ? ' · 오래된 값' : ''}`, decideFirst: true,
    rows: [{
      name: text(st.name, 80) || '수수료 무료 거래량 전략', stage: `${text(st.stage, 200) || '단계 정보 없음'}${asof ? ` · 갱신 ${kst(asof)}` : ''}`, tone: old ? 'warn' : 'info',
      conclusion: text(st.headline, 600) || '아직 결론이 올라오지 않았습니다.',
      numbers: numbers.map((t) => ({ text: t, ...(old ? { stale: `지난 값 (${kst(asof)})` } : {}) })),
      next: text(st.next_step, 400) || '정해진 것 없음', decide,
    }],
  };
  const accts = objs(data.accounts).slice(0, MAX_ROWS).map((a, i) => {
    const g = isObj(a.grade) ? a.grade : {};
    const vol = toNum(a.week_volume_krw);
    const goal = toNum(a.week_target_krw) ?? WEEK_GOAL;
    const month = toNum(a.month_volume_krw);
    const left = (v: unknown, tier: number): number | null => toNum(v) ?? (month === null ? null : Math.max(0, tier - month));
    const tier = (r: number | null): string => (r === null ? '—' : r === 0 ? '달성' : `${krw(r)} 남음`);
    const pnl = toNum(a.today_pnl_krw);
    const wpnl = toNum(a.week_pnl_krw);
    const inv = Array.isArray(a.inventory) ? a.inventory : null;
    const invTotal = toNum(a.inventory_krw_total) ?? (inv ? sum(objs(inv).map((x) => toNum(x.krw))) : null);
    const status = text(a.status, 20) || '확인 필요';
    const reason = text(a.status_reason, 200);
    const share = toNum(a.maker_share);
    return {
      vol, pnl, inv: invTotal, stopped: status === '정지', waiting: status === '대기', resting: status === '쉼',
      row: [
        text(a.name, 60) || `계정 ${i + 1}`,
        trackLabel(a.track),
        reason ? `${status} — ${reason}` : status,
        vol === null ? '—' : `${krw(vol)} / ${krw(goal)}${goal > 0 ? ` (${pct(vol / goal)})` : ''}`,
        month === null ? '—' : krw(month),
        tier(left(g.to_purple_krw, PURPLE)),
        tier(left(g.to_orange_krw, ORANGE)),
        pnl === null ? '—' : signed(pnl),
        wpnl === null ? '—' : signed(wpnl),
        inv ? (objs(inv).flatMap((x) => { const k = toNum(x.krw); return k === null || k === 0 ? [] : [`${scrub(x.symbol, 12)} ${signed(k)}`]; }).join(' · ') || '변동 없음') : inventoryText(a.inventory_krw_total),
        share === null ? '—' : pct(share),
      ],
    };
  });
  const total = { vol: sum(accts.map((a) => a.vol)), pnl: sum(accts.map((a) => a.pnl)), inv: sum(accts.map((a) => a.inv)), stopped: accts.filter((a) => a.stopped).length, waiting: accts.filter((a) => a.waiting).length, resting: accts.filter((a) => a.resting).length };
  const table = accts.length
    ? sec.table(`계정별 현황 (${accts.length}개)`, ['계정', '갈래', '상태', '이번 주 거래대금 / 목표(50억)', '이번 달 거래대금', '퍼플까지', '오렌지까지', '오늘 손익', '이번 주 손익', '재고 (코인별, 원화)', '메이커 비중'], accts.map((a) => a.row), {
      open: true, num: [], wrap: [0, 1, 2, 9], fold: [0, 2, 3, 7], // phone: 계정 · 상태 · 진행 · 오늘 손익, the rest opens on tap
      note: PAPER_NOTE,
      lead: `합계: 계정 ${accts.length}개 · 이번 주 거래대금 ${krw(total.vol)} · 오늘 손익 ${signed(total.pnl)} · 재고 ${signed(total.inv)} · 정지 ${total.stopped} · 대기 ${total.waiting} · 쉼 ${total.resting}`,
    })
    : sec.text('계정별 현황', '아직 올라온 계정이 없습니다.', { open: true, note: PAPER_NOTE });
  const logs = objs(data.log).slice(0, MAX_LOG).map((l) => {
    const at = toIso(pick(l, 'ts', 'at', 'time'));
    return { at: at ? kst(at) : '시각 미상', ms: at ? Date.parse(at) : 0, text: text(pick(l, 'text', 'title', 'event'), 300) || '기록' };
  }).sort((x, y) => y.ms - x.ms).slice(0, 50);
  const log: HubSection = {
    kind: 'log', title: `진행 기록 (${logs.length}건)`, open: false, note: '최신순 · 펼쳐서 보기',
    rows: logs.map((l) => ({ at: l.at, title: l.text, result: '기록', tone: 'info' as const, numbers: [], detail: [] })),
  };
  const h = isObj(data.health) ? data.health : null;
  const sections: HubSection[] = [board, table, ...(logs.length ? [log] : [])];
  if (h) sections.push(healthSection(h));
  return { sections, decision: decisions.length ? `빗썸 수수료 이벤트: ${decisions[0]}${decisions.length > 1 ? ` 외 ${decisions.length - 1}건` : ''}` : null, accounts: accts.length };
}

const SYMS_KO: Record<string, string> = { BTC: '비트코인', ETH: '이더리움', XRP: '리플', SOL: '솔라나' };
const symKo = (k: string): string => SYMS_KO[k] ?? scrub(k, 12);

/** 상태 정보 (folded): how fresh the prices are, order counts, blocked self-trades. */
function healthSection(h: Record<string, unknown>): HubSection {
  const feed = isObj(h.feed_age_s) ? h.feed_age_s : {};
  const ages = (v: unknown): string => (isObj(v) ? Object.entries(v).flatMap(([k, x]) => { const n = toNum(x); return n === null ? [] : [`${symKo(k)} ${n.toFixed(1)}초`]; }).join(' · ') : '') || '—';
  const age1 = (v: unknown): string => { const n = toNum(v); return n === null ? '—' : `${n.toFixed(1)}초`; };
  const orders = isObj(h.orders) ? Object.entries(h.orders).flatMap(([k, o]) => (isObj(o) ? [`${symKo(k)} 주문 ${toNum(o.new) ?? 0} · 취소 ${toNum(o.cancel) ?? 0} · 즉시체결형 ${toNum(o.ioc) ?? 0} · 거절 ${toNum(o.reject) ?? 0} · 제한 걸림 ${toNum(o.ratelimited) ?? 0}`] : [])) : [];
  const up = toNum(h.engine_up_minutes);
  return sec.kv('상태 정보', [
    ['엔진 가동', up === null ? '—' : `${Math.round(up)}분째`],
    ['빗썸 호가 마지막 수신', ages(feed.bithumb_book_age_s)],
    ['빗썸 체결 마지막 수신', ages(feed.bithumb_trade_age_s)],
    ['바이낸스 시세 마지막 수신', age1(feed.binance_age_s)],
    ...orders.map((o): [string, string] => ['모의 주문 횟수', o]),
    ['맞체결 막은 횟수', `${toNum(h.selftrade_skips) ?? 0}회`],
  ], { open: false, note: `${PAPER_NOTE} · 모의 주문 횟수는 실제 주문이 아닙니다` });
}

/** Reads the file fresh each call; any failure is the empty state, never a throw. */
export async function readVolmax(deps: HubDeps, now: number): Promise<VolmaxRead> {
  try {
    const raw = await deps.readText(path.join(deps.home, VOLMAX_FILE));
    if (raw === null) return empty('자료 파일이 아직 만들어지지 않았습니다.');
    if (raw.length > 2_000_000) return empty('자료가 너무 커서 읽지 않았습니다.');
    return volmaxSections(JSON.parse(raw) as unknown, now);
  } catch { return empty('자료를 읽지 못했습니다. 잠시 뒤 다시 확인합니다.'); }
}
