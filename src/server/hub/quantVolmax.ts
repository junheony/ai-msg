/**
 * QUANT 탭 '빗썸 메이저 수수료 이벤트' (owner 2026-11-12): the paper multi-account volume run, read live from the job's
 * dashboard file (2nd edition; the 1st only as a fallback) on every request (no cache, no restart). Three parts in the owner's layout — 전략 상태판 (one board row),
 * 표 두 장 (손익 · 주 거래대금), 갈래별로 묶고 합계 줄 포함, 진행 로그 (folded, newest first). Read-only; a missing or
 * broken file gives one "데이터 준비 중" text section. Keys follow DASHBOARD_SPEC (schema_version 2); paths and ids never reach the screen.
 */
import path from 'node:path';
import type { HubSection } from '../../shared/hub-types';
import { arr, isObj, num, objs, scrub, sec, toIso, type HubDeps } from './shared';
import { HAN_INV_TIP, hanSection } from './quantHan';
import { EVENT_SYMBOLS, NO_DECISION, ORANGE_GOAL_KRW } from './quantOwnerFacts';

export const VOLMAX_FILE = 'jobs/bithumb-volmax-20261112/out/dashboard_v2.json';
/** The 1st-edition file: read only when the 2nd is missing or broken, and then shown as 옛 자료. */
export const VOLMAX_FILE_V1 = 'jobs/bithumb-volmax-20261112/out/dashboard.json';
const MAX_ROWS = 60;
const MAX_LOG = 200;
const PAPER_NOTE = '모의 운용 · 실제 주문 없음';
/** The paper event table; it sits inside the 모의 group (EVENT_GROUP), which carries the 「모의 · 실돈 아님」 badge. */
const EVENT_TITLE = '갈래별 요약';
/** The folded group that holds every paper number of the fee event, below the real-account Han card (owner 2026-11-14 23:41). */
export const EVENT_GROUP = '빗썸 수수료 이벤트';
export const SIM_BADGE = '모의 · 실돈 아님';
const STALE_MS = 10 * 60_000;
/** Engine `track` (machine name) → screen wording (owner's names). Only a track this table does not know uses the file's `track_label`, without its leading number. Missing → '—'. */
const TRACK_LABEL: Record<string, string> = { major_return: '복귀 메이저', new_api: '신규 API', owner_hft: '수수료 가정 테스트(실돈 아님)' };
const TRACK_ORDER = Object.keys(TRACK_LABEL);
export const trackLabel = (v: unknown, given?: unknown): string => {
  if (typeof v === 'string' && Object.hasOwn(TRACK_LABEL, v)) return TRACK_LABEL[v] ?? '—';
  const g = typeof given === 'string' ? scrub(given, 40).replace(/^\d+\s*/, '').trim() : '';
  return g || '—';
};

const pick = (o: Record<string, unknown>, ...keys: string[]): unknown => { for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return undefined; };
const text = (v: unknown, max = 300): string => (typeof v === 'string' ? scrub(v, max).trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const toNum = (v: unknown): number | null => { const n = num(v); if (n !== null) return n; if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v); return null; };
/** Whole won with thousands commas (owner rule: never 억/만 shorthand in the tables). */
const krw = (n: number): string => `${Math.round(n).toLocaleString('en-US')}원`;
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

/**
 * `top` = one folded 모의 group (갈래별 요약 + 계정별 상세 둘); `rest` = folded detail (진행 기록, 상태 정보).
 * `headline` = the page's first line, from the real-account Han card (the paper numbers stay inside the group).
 */
export interface VolmaxRead { /** 실계좌 LIVE card: always first, above `top`. */ live: HubSection[]; top: HubSection[]; rest: HubSection[]; headline: string; decision: string; accounts: number }

/** The 모의 group: grey, dashed, badged, folded by default. */
const simGroup = (sections: HubSection[], lead: string): HubSection => ({ kind: 'group', title: EVENT_GROUP, badge: SIM_BADGE, sim: true, open: false, lead, sections });

function empty(reason: string): VolmaxRead {
  const live = hanSection(null, 0);
  return { live: [live], top: [simGroup([sec.text(EVENT_TITLE, `데이터 준비 중 — ${reason}\n${PAPER_NOTE}`, { open: true, note: PAPER_NOTE })], '빗썸 수수료 이벤트 자료를 기다리는 중입니다')], rest: [], headline: live.kind === 'live' ? live.conclusion : '', decision: NO_DECISION, accounts: 0 };
}

const label = (v: unknown): string => text(v, 100);
const pct1 = (v: number): string => `${(Math.min(999, v * 100)).toFixed(1)}%`;
const pct = (v: number): string => `${Math.min(999, Math.round(v * 100))}%`;
const sum = (xs: (number | null)[]): number => xs.reduce<number>((a, x) => a + (x ?? 0), 0);

interface Acct {
  key: string; track: string; name: string; status: string; reason: string; symbols: string[];
  vol: number | null; target: number | null; progress: number | null; month: number | null;
  toPurple: string; toOrange: string; pnl: number | null; wpnl: number | null; invTotal: number | null; invText: string;
  maker: number | null; overlap: number | null; overlapShare: number | null;
  /** Optional engine fields: today's volume, and the day the orange tier is expected (ISO date). */
  todayVol: number | null; orangeEta: string | null;
  /** Optional engine field `week_volume_by_symbol` ({BTC: 원} or [{symbol, volume_krw}]): the week's volume per coin. null = the engine has not switched to the 4-coin sum yet ("전환 중"). */
  bySymbol: Map<string, number> | null;
}

/** `week_volume_by_symbol` in either shape → coin code → won; null when absent or empty. */
function bySymbolOf(v: unknown): Map<string, number> | null {
  const out = new Map<string, number>();
  const put = (k: unknown, n: unknown): void => { const x = toNum(n); if (typeof k === 'string' && k.trim() && x !== null) out.set(k.trim().toUpperCase(), (out.get(k.trim().toUpperCase()) ?? 0) + x); };
  if (Array.isArray(v)) for (const o of objs(v)) put(o.symbol, pick(o, 'volume_krw', 'week_volume_krw', 'krw'));
  else if (isObj(v)) for (const [k, n] of Object.entries(v)) put(k, n);
  return out.size ? out : null;
}

function readAcct(a: Record<string, unknown>, i: number): Acct {
  const g = isObj(a.grade) ? a.grade : {};
  const vol = toNum(a.week_volume_krw);
  const target = toNum(a.week_target_krw);
  const inv = Array.isArray(a.inventory) ? a.inventory : null;
  const tier = (v: unknown): string => { const r = toNum(v); return r === null ? (text(g.current, 20) || '—') : r === 0 ? '달성' : `${krw(r)} 남음`; };
  const track = trackLabel(a.track, a.track_label);
  return {
    key: track === '—' ? '—' : typeof a.track === 'string' && Object.hasOwn(TRACK_LABEL, a.track) ? a.track : track, track,
    name: text(a.name, 60) || `계정 ${i + 1}`, status: text(a.status, 20) || '확인 필요', reason: text(a.status_reason, 200),
    symbols: arr(a.symbols).flatMap((x) => (typeof x === 'string' && x.trim() ? [symKo(x.trim())] : [])).slice(0, 8),
    vol, target, progress: toNum(a.week_progress) ?? (vol !== null && target !== null && target > 0 ? vol / target : null), month: toNum(a.month_volume_krw),
    toPurple: tier(g.to_purple_krw), toOrange: tier(g.to_orange_krw),
    pnl: toNum(a.today_pnl_krw), wpnl: toNum(a.week_pnl_krw),
    invTotal: toNum(a.inventory_krw_total) ?? (inv ? sum(objs(inv).map((x) => toNum(x.krw))) : null),
    invText: inv ? (objs(inv).flatMap((x) => { const k = toNum(x.krw); return k === null || k === 0 ? [] : [`${symKo(scrub(x.symbol, 12))} ${signed(k)}`]; }).join(' · ') || '변동 없음') : inventoryText(a.inventory_krw_total),
    maker: toNum(a.maker_share), overlap: toNum(a.friend_overlap_krw), overlapShare: toNum(a.friend_overlap_share),
    todayVol: toNum(a.today_volume_krw), orangeEta: dateOf(a.orange_eta),
    bySymbol: bySymbolOf(a.week_volume_by_symbol),
  };
}

/** The first YYYY-MM-DD in a value, or null. */
const dateOf = (v: unknown): string | null => /\d{4}-\d{2}-\d{2}/.exec(typeof v === 'string' ? v : '')?.[0] ?? null;
const mmdd = (iso: string): string => iso.slice(5).replace('-', '/');

const money = (n: number | null): string => (n === null ? '—' : krw(n));
const smoney = (n: number | null): string => (n === null ? '—' : signed(n));
const SUM_TARGET = (xs: Acct[]): number | null => (xs.length && xs.every((x) => x.target !== null) ? sum(xs.map((x) => x.target)) : null);

/** Rows grouped by 갈래 (known ones first, in the owner's order); each group is followed by its 합계 row, the last row is 전체 합계. `sums` = the sum rows' indexes. */
function grouped(accts: Acct[], rowOf: (a: Acct) => string[], sumOf: (label: string, xs: Acct[]) => string[]): { rows: string[][]; sums: number[] } {
  const keys = [...new Set(accts.map((a) => a.key))].sort((x, y) => { const ix = TRACK_ORDER.indexOf(x), iy = TRACK_ORDER.indexOf(y); return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy); });
  const rows: string[][] = [], sums: number[] = [];
  for (const k of keys) {
    const xs = accts.filter((a) => a.key === k);
    rows.push(...xs.map(rowOf));
    sums.push(rows.length);
    rows.push(sumOf(`${k === '—' ? '갈래 없음' : xs[0]!.track} 합계`, xs));
  }
  sums.push(rows.length);
  rows.push(sumOf('전체 합계', accts));
  return { rows, sums };
}

/** Orange dates the engine only wrote into `key_numbers` ("1주차 오렌지 최단 …, 2026-11-15"): the leading digit names the 갈래 (1 = first track). Used only when an account has no `orange_eta`. */
function orangeFromNumbers(st: Record<string, unknown>): Map<string, string> {
  const out = new Map<string, string>();
  for (const x of arr(st.key_numbers)) {
    if (!isObj(x)) continue;
    const l = text(x.label, 160);
    const d = dateOf(x.value);
    const n = /^([1-9])/.exec(l)?.[1];
    const key = n ? TRACK_ORDER[Number(n) - 1] : undefined;
    if (/오렌지/.test(l) && d && key && !out.has(key)) out.set(key, d);
  }
  return out;
}

/** The sentence over the page: which 갈래 earn this week and which lose, summed from the shown accounts. */
function headlineOf(accts: Acct[], flags: string): string {
  if (!accts.length) return `빗썸 수수료 이벤트: 올라온 계정이 아직 없습니다${flags}`;
  // 맨 위 표의 '오늘 손익' 과 같은 값(갈래별 합)으로 말한다.
  const tracks = [...new Set(accts.map((a) => a.track))].map((t) => ({ t, n: sum(accts.filter((a) => a.track === t).map((a) => a.pnl)) }));
  const gain = tracks.filter((x) => x.n >= 0), loss = tracks.filter((x) => x.n < 0);
  const part = (xs: typeof tracks, word: string): string => `${xs.map((x) => x.t).join('·')}는 ${word}(${xs.map((x) => signed(x.n)).join(', ')})`;
  const body = [gain.length ? part(gain, '오늘 모의 수익') : '', loss.length ? part(loss, '오늘 모의 손실') : ''].filter(Boolean).join(', ');
  return `${body}입니다${flags}`;
}

/** Pure: the dashboard JSON (DASHBOARD_SPEC schema_version 2; a 1st-edition file reads the same way, shown as 옛 자료) → the sections. Every total is summed from the shown rows, so headline and table agree. */
export function volmaxSections(data: unknown, now: number, legacy = false): VolmaxRead {
  if (!isObj(data)) return empty('화면에 쓸 자료가 아직 올라오지 않았습니다.');
  const st = isObj(data.strategy) ? data.strategy : {};
  const asof = toIso(pick(data, 'generated_at', 'updated_at', 'asof'));
  const old = asof !== null && now - Date.parse(asof) > STALE_MS;
  const flags = `${old ? ' · 갱신 안 됨' : ''}${legacy ? ' · 옛 자료' : ''}`;
  const goal = toNum(st.orange_goal_krw) ?? ORANGE_GOAL_KRW;
  const accts = objs(data.accounts).slice(0, MAX_ROWS).map(readAcct);
  const count = (xs: Acct[], word: string): number => xs.filter((a) => a.status === word).length;
  const state = (xs: Acct[]): string => `정지 ${count(xs, '정지')} · 대기 ${count(xs, '대기')} · 쉼 ${count(xs, '쉼')}`;
  const total = { vol: sum(accts.map((a) => a.vol)), pnl: sum(accts.map((a) => a.pnl)), inv: sum(accts.map((a) => a.invTotal)) };
  const note = `${PAPER_NOTE}${flags}`;

  /* 맨 위 표: 갈래당 한 줄 + 전체 합계. 목표 대비 = 주 누적 ÷ 오렌지 기준. */
  const eta = orangeFromNumbers(st);
  const trackKeys = [...new Set(accts.map((a) => a.key))].sort((x, y) => { const ix = TRACK_ORDER.indexOf(x), iy = TRACK_ORDER.indexOf(y); return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy); });
  const statusOf = (xs: Acct[]): string => {
    const words = [...new Set(xs.map((a) => a.status))];
    return words.length === 1 ? words[0]! : words.map((w) => `${w} ${count(xs, w)}`).join(' · ');
  };
  const etaOf = (xs: Acct[], key: string): string => {
    const own = xs.map((a) => a.orangeEta).filter((d): d is string => d !== null).sort()[0];
    if (own) return mmdd(own);
    const fromNumbers = eta.get(key);
    return fromNumbers ? `${mmdd(fromNumbers)} (최단)` : '—';
  };
  const eventRow = (label: string, xs: Acct[], key: string | null): string[] => {
    const v = sum(xs.map((a) => a.vol));
    // 목표(100억) 대비 % 는 뺐다 (owner 2026-11-14): 계정 여럿을 더한 합계 줄이 200% 를 넘어 실적처럼 읽혔다.
    return [label, statusOf(xs), xs.some((a) => a.todayVol !== null) ? krw(sum(xs.map((a) => a.todayVol))) : '—', krw(v), signed(sum(xs.map((a) => a.pnl))), key === null ? '' : etaOf(xs, key)];
  };
  const eventRows = accts.length ? [...trackKeys.map((k) => eventRow(accts.find((a) => a.key === k)!.track, accts.filter((a) => a.key === k), k)), eventRow('전체 합계', accts, null)] : [];
  const symbols = [...new Set([...EVENT_SYMBOLS.map(symKo), ...accts.flatMap((a) => a.symbols)])];
  const event = accts.length
    ? sec.table(EVENT_TITLE, ['갈래', '상태', '오늘 거래대금', '주 누적 거래대금', '오늘 손익', '오렌지 예상일'], eventRows, {
      open: true, num: [2, 3, 4], strong: [3, 4], fold: [0, 3, 4], sum: [eventRows.length - 1], note: `${asof ? `갱신 ${kst(asof)} · ` : ''}${note}`,
      lead: `대상 종목 ${symbols.join(' · ')} (4종목 모두 사용) · 오렌지 기준 주 거래대금 ${krw(goal)}`,
    })
    : sec.text(EVENT_TITLE, '아직 올라온 계정이 없습니다.', { open: true, note });

  /* 접힌 상세: 이전 작업의 두 표(재고·메이커 비중·친구 겹침 등)는 그대로 둔다. */
  const pnlTab = grouped(accts, (a) => [a.name, a.track, a.reason ? `${a.status} — ${a.reason}` : a.status, smoney(a.pnl), smoney(a.wpnl), a.symbols.join(' · ') || '—', a.invText, a.maker === null ? '—' : pct(a.maker), money(a.overlap), a.overlapShare === null ? '—' : pct1(a.overlapShare)],
    (l, xs) => [l, '', `계정 ${xs.length}개${[['정지', count(xs, '정지')], ['대기', count(xs, '대기')], ['쉼', count(xs, '쉼')]].filter(([, n]) => n).map(([w, n]) => ` · ${w} ${n}`).join('')}`, signed(sum(xs.map((a) => a.pnl))), signed(sum(xs.map((a) => a.wpnl))), '', signed(sum(xs.map((a) => a.invTotal))), '', krw(sum(xs.map((a) => a.overlap))), '']);
  /* 목표는 계정마다 같은 오렌지 기준(첫 주 계정당 100억, 4종목 합산). 자료의 계정별 week_target_krw 는 옛 50억 값이라 쓰지 않는다. */
  const symList = [...new Set([...EVENT_SYMBOLS, ...accts.flatMap((a) => [...(a.bySymbol?.keys() ?? [])])])];
  const SWITCHING = '전환 중';
  const symCell = (m: Map<string, number> | null): string => (m ? symList.map((k) => `${symKo(k)} ${m.has(k) ? krw(m.get(k)!) : '없음'}`).join(' · ') : SWITCHING);
  const symSum = (xs: Acct[]): string => (xs.length && xs.every((a) => a.bySymbol) ? symCell(new Map(symList.map((k) => [k, sum(xs.map((a) => a.bySymbol!.get(k) ?? 0))]))) : SWITCHING);
  const ofGoal = (v: number | null, n: number): string => (v === null ? '—' : `${krw(v)} / ${krw(goal * n)}`);
  // 이번 달 = 이번 주와 모든 계정에서 같으면(첫 주라 아직 달 기준이 따로 없음) 칸을 숨긴다.
  const monthSame = accts.length > 0 && accts.every((a) => a.month === a.vol);
  const volCols = ['계정', '갈래', `이번 주 거래대금 / 목표(${Math.round(goal / 1e8)}억)`, '진행', ...(monthSame ? [] : ['이번 달 거래대금']), '퍼플까지', '오렌지까지', '종목별 거래대금 (이번 주)'];
  const volTab = grouped(accts, (a) => [a.name, a.track, ofGoal(a.vol, 1), a.vol === null || goal <= 0 ? '—' : pct1(a.vol / goal), ...(monthSame ? [] : [money(a.month)]), a.toPurple, a.toOrange, symCell(a.bySymbol)],
    (l, xs) => { const v = sum(xs.map((a) => a.vol)); return [l, '', ofGoal(v, xs.length), goal > 0 ? pct1(v / (goal * xs.length)) : '—', ...(monthSame ? [] : [krw(sum(xs.map((a) => a.month)))]), '', '', symSum(xs)]; });
  const vi = (i: number): number => (monthSame && i > 3 ? i - 1 : i);
  const details: HubSection[] = accts.length
    ? [
      sec.table(`계정별 상세 · 손익 (계정 ${accts.length}개)`, ['계정', '갈래', '상태', '오늘 손익', '이번 주 손익', '종목', '순포지션 (코인별, 원화)', '메이커 비중', '친구와 겹친 거래대금', '친구와 겹친 비율'], pnlTab.rows, {
        open: false, num: [3, 4, 8, 9], wrap: [0, 1, 2, 5, 6], fold: [0, 2, 3], sum: pnlTab.sums, tips: { 6: INV_TIP }, note,
        lead: `합계: 계정 ${accts.length}개 · 오늘 손익 ${signed(total.pnl)} · 순포지션 ${signed(total.inv)} · ${state(accts)} — ${INV_TIP}`,
      }),
      sec.table('계정별 상세 · 주 거래대금', volCols, volTab.rows, {
        open: false, num: [2, 3, ...(monthSame ? [] : [4])], wrap: [0, 1, vi(7)], fold: [0, 2, 3], strong: [2, 3], sum: volTab.sums, note,
        lead: `합계: 이번 주 거래대금 ${krw(total.vol)} / 목표 ${krw(goal * accts.length)} (계정 ${accts.length}개 × ${krw(goal)}, ${symList.map(symKo).join('·')} 합산)${monthSame ? ' · 이번 달 거래대금은 이번 주와 같아 숨김 (12월 적용 기준)' : ''}`,
      }),
    ]
    : [];
  const logs = objs(data.log).slice(0, MAX_LOG).map((l) => {
    const at = toIso(pick(l, 'ts', 'at', 'time'));
    return { at: at ? kst(at) : '시각 미상', ms: at ? Date.parse(at) : 0, text: text(pick(l, 'text', 'title', 'event'), 300) || '기록' };
  }).sort((x, y) => y.ms - x.ms).slice(0, 50);
  const log: HubSection = {
    kind: 'log', title: `빗썸 진행 기록 (${logs.length}건)`, open: false, note: '최신순 · 펼쳐서 보기',
    rows: logs.map((l) => ({ at: l.at, title: l.text, result: '기록', tone: 'info' as const, numbers: [], detail: [] })),
  };
  const h = isObj(data.health) ? data.health : null;
  const rest: HubSection[] = logs.length ? [log] : [];
  if (h) rest.push(healthSection(h));
  const live = hanSection(data, now);
  return { live: [live], top: [simGroup([event, ...details], headlineOf(accts, flags))], rest, headline: live.kind === 'live' ? live.conclusion : '', decision: NO_DECISION, accounts: accts.length };
}

/** '순포지션' (예전 '재고'): engine `inv` = coin held now − coin held at the start, × mark price; + = bought more than sold, − = sold more. Not the value of all coins held. */
const INV_TIP = HAN_INV_TIP;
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

/** Parsed JSON object from a file under home, or null (missing, too big, broken). */
async function loadJson(deps: HubDeps, file: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = await deps.readText(path.join(deps.home, file));
    if (raw === null || raw.length > 2_000_000) return null;
    const v = JSON.parse(raw) as unknown;
    return isObj(v) ? v : null;
  } catch { return null; }
}

/** Reads the 2nd-edition file fresh each call; only when that is missing or broken does it read the 1st-edition file (shown as 옛 자료). Any failure is the empty state, never a throw. */
/**
 * 마지막으로 읽은 자료 (deps 별): 실계좌 머리가 「모의 · 수집 전」으로 깜박이지 않게 LAST_GOOD_MS 안에서는 직전 것을 쓴다.
 * 두 경우: 파일을 다시 쓰는 순간 못 읽음(직전 자료 전체), 모의 엔진이 `han` 없이 같은 파일을 다시 씀(직전 `han` 만,
 * 2026-11-15 확인 — 1분마다 12KB/22KB 가 번갈아 씀). 오래됐는지는 `han` 안의 시각으로 hanSection 이 따로 경고한다.
 */
const lastGood = new WeakMap<HubDeps, { at: number; data: Record<string, unknown>; v1: boolean }>();
const lastHan = new WeakMap<HubDeps, { at: number; han: unknown }>();
export const LAST_GOOD_MS = 180_000;

function withHan(deps: HubDeps, data: Record<string, unknown>, now: number): Record<string, unknown> {
  if (isObj(data.han)) { lastHan.set(deps, { at: now, han: data.han }); return data; }
  const h = lastHan.get(deps);
  return h && now - h.at <= LAST_GOOD_MS ? { ...data, han: h.han } : data;
}

export async function readVolmax(deps: HubDeps, now: number): Promise<VolmaxRead> {
  const fallback = (reason: string): VolmaxRead => {
    const g = lastGood.get(deps);
    return g && now - g.at <= LAST_GOOD_MS ? volmaxSections(g.data, now, g.v1) : empty(reason);
  };
  try {
    const v2 = await loadJson(deps, VOLMAX_FILE);
    if (v2 && v2.schema_version === 2) { const d = withHan(deps, v2, now); lastGood.set(deps, { at: now, data: d, v1: false }); return volmaxSections(d, now); }
    const v1 = await loadJson(deps, VOLMAX_FILE_V1);
    if (v1) { const d = withHan(deps, v1, now); lastGood.set(deps, { at: now, data: d, v1: true }); return volmaxSections(d, now, true); }
    return fallback('자료 파일이 아직 없거나 읽지 못했습니다. 잠시 뒤 다시 확인합니다.');
  } catch { return fallback('자료를 읽지 못했습니다. 잠시 뒤 다시 확인합니다.'); }
}
