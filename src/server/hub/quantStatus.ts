/**
 * QUANT 탭 「지금 상태」 (owner 2026-11-20 01:39): the Quant bot's own feed `~/quant-status/status.json` (schema_version 1,
 * rewritten every 5 min by its collector) read fresh on every request — no cache, no restart. Han · 천억 · OKX each say
 * whether they are alive, today's / total PnL with 매매 and 재고평가 apart, fills, inventory, loss against the day limit;
 * Compact owner account cards and AWS collection cards lead. Detailed accounting, research, inventory, quality and work logs are collapsed below. UI inserts friends between accounts and AWS. Read-only.
 * A missing or broken file reads 「자료 없음」; an old one keeps its numbers but says how old (the age is always on screen).
 * A value the feed does not have is 「확인 불가」 or '—', never 0.
 */
import path from 'node:path';
import type { HubCardItem, HubSection } from '../../shared/hub-types';
import { fmtInt, fmtKst, isObj, num, objs, scrub, sec, toIso, type HubDeps } from './shared';
import { isRealMode } from './quantHan';
import { ownerText } from '../../shared/devtext';

export const QUANT_STATUS_FILE = 'quant-status/status.json';
export const QUANT_COLLECTORS_FILE = 'quant-status/collectors.json';
export const QUANT_DATA_QUALITY_FILE = 'quant-status/data_quality.json';
/** Older than this the feed is 「갱신 안 됨」: its numbers stay on screen with the age next to them. */
export const FEED_STALE_MS = 30 * 60_000;
const ENGINES = ['han', 'cheon', 'okx'] as const;
const MAX_LOG = 40;
const MAX_JOBS = 30;
const NA = '확인 불가';

export interface QuantStatusRead {
  /** Sections for the top of the tab, in order. */
  sections: HubSection[];
  headline: string;
  /** Minutes since generated_at; null when the file is missing or has no time. */
  ageMin: number | null;
  stale: boolean;
  /** Why there is no data (file missing, broken, other schema), or null. */
  missing: string | null;
  /** Han sends real orders (feed `mode`). */
  real: boolean;
  issues: number;
}

const text = (v: unknown, max = 300): string => (typeof v === 'string' ? scrub(v, max).trim() : '');
const sign = (n: number): string => (n > 0 ? '+' : n < 0 ? '−' : '');
/** KRW whole won / USD cents, from the feed's `currency`. `signed` puts + / − in front. */
/**
 * 매매(수수료 전) + 재고평가 + 수수료 [+ 분리 전 · 기타] = 손익 (collect.py add_pnl_cols, 2026-11-23). 피드에 값이 있을 때만 새 열을 낸다.
 * 옛 피드(fees_signed 키 없음)는 기존 '매매'·'재고평가' 두 줄 그대로. 값 없는 열은 '확인 불가' — 0으로 꾸미지 않는다.
 */
function pnlColumns(win: string, w: Record<string, unknown>, cur: string): HubCardItem['rows'] {
  const out: HubCardItem['rows'] = [];
  const gross = num(w.trading_gross);
  const hasCols = 'fees_signed' in w;
  if (gross !== null) out.push({ label: `${win} · 매매(수수료 전)`, value: money(gross, cur) });
  else out.push({ label: hasCols ? `${win} · 매매(수수료 후)` : `${win} · 매매`, value: money(w.trading, cur) });
  out.push({ label: `${win} · 재고평가`, value: money(w.inventory_reval, cur) });
  if (hasCols) out.push({ label: `${win} · 수수료`, value: money(w.fees_signed, cur) });
  if (num(w.unsplit) !== null) out.push({ label: `${win} · 분리 전`, value: money(w.unsplit, cur) });
  const resid = num(w.residual);
  if (resid !== null && Math.abs(resid) >= (cur === 'USD' ? 0.005 : 0.5)) out.push({ label: `${win} · 기타(입출금 평가 등)`, value: money(resid, cur) });
  const exRe = num(w.ex_reval);
  if (hasCols && exRe !== null && gross !== null) out.push({ label: `${win} · 재고평가 제외`, value: `${money(exRe, cur)} (${text(w.ex_reval_sign, 2) || '—'})` });
  return out;
}

function money(v: unknown, cur: string, signed = true): string {
  const n = num(v);
  if (n === null) return NA;
  if (cur === 'USD') { const r = Math.round(n * 100) / 100; return `${signed ? sign(r) : r < 0 ? '−' : ''}$${Math.abs(r).toFixed(2)}`; }
  const r = Math.round(n);
  return `${signed ? sign(r) : r < 0 ? '−' : ''}${fmtInt(Math.abs(r))}원`;
}
const pct = (v: unknown): string => { const n = num(v); return n === null ? NA : `${n.toFixed(1)}%`; };
const minutesAgo = (iso: string | null, now: number): number | null => (iso === null ? null : Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000)));
const ageText = (min: number | null): string => (min === null ? '시각 모름' : `${fmtInt(min)}분 전`);
const stateTone = (alive: unknown): 'ok' | 'bad' | 'warn' => (alive === true ? 'ok' : alive === false ? 'bad' : 'warn');

interface Engine { key: string; name: string; cur: string; e: Record<string, unknown> }


/** `2026-11-30 04:45:32 ~ 2026-12-01 17:57:09` → `11/30 04:45–12/1 17:57`. 못 읽으면 원문. */
function shortRange(v: unknown): string {
  const s = text(v, 80);
  const m = s.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}:\d{2})(?::\d{2})?[^\d]{1,5}(\d{4})-(\d{2})-(\d{2})[ T](\d{2}:\d{2})/);
  if (!m) return s;
  const left = `${Number(m[2])}/${Number(m[3])} ${m[4]}`;
  const sameDay = m[1] === m[5] && m[2] === m[6] && m[3] === m[7];
  const right = sameDay ? m[8] : `${Number(m[6])}/${Number(m[7])} ${m[8]}`;
  return `${left}–${right}`;
}

/** 피드 ioc_test → 지난 시험 / 오늘 시험 줄. 코드명 없이, 실현 왕복만. */
function iocTestRows(ioc: Record<string, unknown> | null, cur: string, pnlTone: (v: unknown) => 'ok' | 'bad' | undefined): HubCardItem['rows'] {
  if (!ioc) return [];
  const rows: HubCardItem['rows'] = [];
  const closed = num(ioc.closed_pnl);
  const left = num(ioc.leftover_pnl);
  const fills = num(ioc.fills);
  const period = shortRange(ioc.period);
  const bits = [period, fills === null ? '' : `${fmtInt(fills)}건`].filter(Boolean);
  if (closed !== null && left !== null) bits.push(`시험 중 왕복 ${money(closed, cur)}, 나중에 판 재고 ${money(left, cur)} (평균 매입가)`);
  if (num(ioc.pnl) !== null) {
    rows.push({ label: '지난 시험 손익', value: money(ioc.pnl, cur) + (bits.length ? ` · ${bits.join(' · ')}` : ''), ...(pnlTone(ioc.pnl) ? { status: pnlTone(ioc.pnl) } : {}) });
  }
  const today = num(ioc.today_flow);
  if (today !== null) {
    const tbits = [shortRange(ioc.today_period), num(ioc.today_fills) === null ? '' : `${fmtInt(num(ioc.today_fills)!)}건`].filter(Boolean);
    rows.push({ label: '오늘 시험 손익', value: money(today, cur) + (tbits.length ? ` · ${tbits.join(' · ')}` : ''), ...(pnlTone(today) ? { status: pnlTone(today) } : {}) });
  }
  const tune = text(ioc.tune, 240);
  if (tune) rows.push({ label: '지금 튜닝', value: tune });
  return rows;
}

function engineCard(x: Engine): HubCardItem {
  const { e, cur } = x;
  const t = isObj(e.today) ? e.today : {};
  const tot = isObj(e.total) ? e.total : {};
  const lim = isObj(e.limits) ? e.limits : {};
  const lp = isObj(e.loss_pct) ? e.loss_pct : {};
  const kpiAge = num(e.kpi_age_s);
  const state = text(e.state, 20) || NA;
  const detail = text(e.state_detail, 80);
  const err = e.ok === false ? text(e.error, 160) || '수집 실패' : '';
  const rows: HubCardItem['rows'] = [];
  const pnlTone = (v: unknown): 'ok' | 'bad' | undefined => { const n = num(v); return n === null || Math.round(n * 100) === 0 ? undefined : n > 0 ? 'ok' : 'bad'; };
  rows.push({ label: '오늘 손익', value: money(t.pnl, cur), ...(pnlTone(t.pnl) ? { status: pnlTone(t.pnl) } : {}) });
  rows.push(...pnlColumns('오늘', t, cur));
  const fills = num(t.fills);
  rows.push({ label: '오늘 체결', value: fills === null ? `${NA}${text(t.fills_note, 60) ? ` — ${text(t.fills_note, 60)}` : ''}` : `${fmtInt(fills)}건` });
  rows.push({ label: '오늘 거래대금', value: money(t.volume, cur, false) });
  const dayLim = num(lim.day_loss);
  rows.push({ label: '일 한도 대비 손실', value: `${pct(lp.day)}${dayLim === null ? '' : ` (한도 ${money(dayLim, cur, false)})`}`, ...(num(lp.day) !== null && num(lp.day)! >= 50 ? { status: num(lp.day)! >= 80 ? 'bad' as const : 'warn' as const } : {}) });
  const symPct = isObj(lp.symbols) ? Object.entries(lp.symbols).flatMap(([k, v]) => { const n = num(v); return n === null ? [] : [{ k, n }]; }).sort((a, b) => b.n - a.n) : [];
  const symLim = isObj(lim.symbol_day_loss) ? lim.symbol_day_loss : {};
  if (symPct.length) rows.push({ label: '코인별 한도 대비 최대', value: `${scrub(symPct[0]!.k, 12)} ${symPct[0]!.n.toFixed(1)}%${num(symLim[symPct[0]!.k]) !== null ? ` (한도 ${money(symLim[symPct[0]!.k], cur, false)})` : ''}` });
  const since = toIso(tot.since);
  const ioc = isObj(e.ioc_test) ? e.ioc_test : null;
  const makerLabel = x.key === 'han' ? `누적 손익 (메이커만${since ? `, ${fmtKst(since)}부터` : ''})` : `누적 손익${since ? ` (${fmtKst(since)}부터)` : ''}`;
  rows.push({ label: makerLabel, value: money(tot.pnl, cur), ...(pnlTone(tot.pnl) ? { status: pnlTone(tot.pnl) } : {}) });
  rows.push(...pnlColumns('누적', tot, cur));
  if (x.key === 'han') rows.push(...iocTestRows(ioc, cur, pnlTone));
  const tf = num(tot.fills);
  rows.push({ label: '누적 체결', value: tf === null ? '—' : `${fmtInt(tf)}건` });
  if (num(e.transfers_excluded) !== null) rows.push({ label: '손익에서 뺀 입출금', value: money(e.transfers_excluded, cur) });
  const inv = objs(e.inventory);
  const invSum = inv.length && inv.every((i) => num(i.value) !== null) ? inv.reduce((a, i) => a + num(i.value)!, 0) : null;
  const invLim = num(e.inventory_total_limit);
  const invNote = text(e.inventory_note, 160) || (e.inventory_stale === true ? '마지막 스냅샷 · 이후 미확인' : '');
  rows.push({ label: '재고', value: (inv.length ? `${inv.length}종 · ${invSum === null ? '평가액 일부 없음' : money(invSum, cur, false)}${invLim === null ? '' : ` / 한도 ${money(invLim, cur, false)}`}` : Array.isArray(e.inventory) ? '없음' : NA) + (invNote ? ` · ${invNote}` : '') });
  if (num(e.exposure) !== null) rows.push({ label: '노출', value: money(e.exposure, cur, false) });
  const cal = isObj(e.calibration) ? e.calibration : null;
  if (cal && text(cal.status, 20)) rows.push({ label: '체결 모델 교정', value: `${text(cal.status, 20)}${text(cal.text, 200) ? ` — ${text(cal.text, 200)}` : ''}`, status: 'warn' });
  const e10 = num(e.errors_10m), rj = num(e.rejects);
  rows.push({ label: '오류 10분 · 거절', value: `${e10 === null ? '—' : fmtInt(e10)} · ${rj === null ? '—' : fmtInt(rj)}` });
  const CODEY = /split_v2|out_live|han_only|coid|orders\.jsonl|apply_ioc/i;
  const notes = [text(t.split_note, 120), text(tot.split_note, 160)].filter((s) => s && !CODEY.test(s));
  const loop = isObj(e.loop) ? text(e.loop.last_change, 160) : '';
  if (loop) notes.push(`자동 조정: ${loop}`);
  return {
    title: `${x.name} · ${text(e.venue, 20) || '—'}`, badge: state, badgeTone: stateTone(e.alive),
    sub: [err || detail, text(e.mode, 40), `지표 ${kpiAge === null ? '시각 모름' : `${fmtInt(Math.floor(kpiAge / 60))}분 전`}`].filter(Boolean).join(' · '),
    rows, ...(notes.length ? { note: notes.join(' · ') } : {}),
  };
}

/** Only owner-facing words; raw feed identifiers never become screen copy. */
const ownerLine = (v: unknown): string => ownerText(text(v))
  .replace(/\bHan\b/gi, '한').replace(/\bIOC\b/g, '즉시 체결 시험')
  .replace(/\b(?:G\d+[a-z]?|C\d+|E\d+|F\d+|V\d+)\b/g, '검증 규칙')
  .replace(/\bR\s*\/\s*P\b/g, '잡은 비율 / 맞힌 비율')
  .replace(/\b(?:holdout|loop)\b/gi, (word) => word.toLowerCase() === 'loop' ? '자동 점검' : '추가 검증')
  .replace(/\bPID\b/g, '실행 번호');
const ENGINE_NAMES: Record<string, string> = { han: '한', cheon: '천억', okx: 'OKX' };

function ownerEngineCard(x: Engine, stale: boolean, now?: number): HubCardItem {
  const { e, cur } = x;
  const updated = toIso(e.updated_at);
  stale ||= (num(e.kpi_age_s) ?? 0) * 1000 > FEED_STALE_MS || !!(updated && now !== undefined && now - Date.parse(updated) > FEED_STALE_MS);
  const today = isObj(e.today) ? e.today : {};
  const total = isObj(e.total) ? e.total : {};
  const ioc = isObj(e.ioc_test) ? e.ioc_test : {};
  const inv = Array.isArray(e.inventory) ? objs(e.inventory) : null;
  const invSum = inv?.length && inv.every(i => num(i.value) !== null) ? inv.reduce((n, i) => n + num(i.value)!, 0) : null;
  const errors = num(e.errors_10m);
  const state = e.ok === false ? '상태 확인 불가' : e.alive === true ? '돌아가는 중' : e.alive === false ? '멈춤' : NA;
  const rows: HubCardItem['rows'] = [
    { label: '오늘 손익', value: money(today.pnl, cur) },
    { label: x.key === 'han' ? '누적 손익 · 시험 제외' : '누적 손익', value: money(total.pnl, cur) },
    ...(x.key === 'han' && num(ioc.today_flow) !== null ? [{ label: '오늘 시험 손익', value: money(ioc.today_flow, cur) }] : []),
    { label: '오늘 체결', value: num(today.fills) === null ? NA : `${fmtInt(num(today.fills)!)}건` },
    { label: '보유 재고', value: e.inventory_stale === true ? '마지막 확인 이후 미확인' : inv === null ? NA : inv.length === 0 ? '없음' : invSum === null ? `${inv.length}종 · ${NA}` : money(invSum, cur, false) },
    { label: '최근 10분 오류', value: errors === null ? NA : `${fmtInt(errors)}건` },
  ];
  const real = isRealMode(e.mode, e);
  const modeLabel = real ? '실계좌 · 읽기 전용' : `${text(e.mode) ? '' : '거래 방식 확인 불가 · '}PAPER ONLY · 읽기 전용`;
  return {
    title: ENGINE_NAMES[x.key]!, badge: stale && e.alive != null ? `이전 상태 · ${state}` : state,
    badgeTone: stale || e.ok === false ? 'warn' : stateTone(e.alive),
    sub: `${modeLabel}${e.ok === false ? ' · 수집 실패' : stale ? ' · 자료 갱신 확인 필요' : ''}`,
    rows: rows.map(r => ({ ...r, ...(/^[−-]/.test(r.value) ? { status: 'bad' as const } : /^\+/.test(r.value) ? { status: 'ok' as const } : {}) })),
  };
}

/** Four exchanges, choosing AWS collectors only. Mirrors cannot certify AWS health. */
export function awsCollectorCards(data: unknown, now: number): HubSection {
  const source = isObj(data) ? data : {};
  const gen = toIso(source.generated_at);
  const stale = gen === null || now - Date.parse(gen) > FEED_STALE_MS;
  const groups: [string, string[]][] = [['빗썸', ['bithumb']], ['업비트', ['upbit']], ['바이낸스', ['binance_usdm', 'binance_spot']], ['OKX', ['okx_spot', 'okx_swap', 'okx']]];
  const rows = objs(source.rows);
  const rank: Record<string, number> = { ok: 0, quiet: 1, unknown: 1, stale: 2, loop: 2, dead: 3 };
  const items = groups.map(([title, venues]): HubCardItem => {
    const candidates = rows.filter(r => venues.includes(String(r.venue)) && String(r.host ?? '').startsWith('ob-collector') && r.stream !== 'process');
    const worst = candidates.length ? Math.max(...candidates.map(r => rank[String(r.status)] ?? 1)) : null;
    const last = candidates.map(r => toIso(r.last_update)).filter((t): t is string => t !== null).sort().at(-1);
    const state = worst === null ? NA : stale ? '이전 자료' : worst === 0 ? '정상' : worst === 1 ? '점검 중' : worst === 2 ? '지연' : '멈춤';
    return { title, badge: state, badgeTone: worst === null || stale ? 'warn' : worst === 0 ? 'ok' : worst === 3 ? 'bad' : 'warn', rows: [
      { label: '마지막 수신', value: last ? fmtKst(last) : NA },
      { label: '오늘 빠진 시간', value: NA },
    ] };
  });
  return sec.cards('AWS 수집 상태', items, { cols: 3, open: true, note: gen ? `점검 ${fmtKst(gen)} · ${ageText(minutesAgo(gen, now))}${stale ? ' · 갱신 확인 필요' : ''}` : '수집 자료 확인 불가' });
}

const LEVEL: Record<string, 'bad' | 'warn'> = { stop: 'bad', warn: 'warn' };


const COLLECT_TONE: Record<string, string> = { ok: '정상', quiet: '점검중', stale: '지연', dead: '중단', loop: '재시작루프', unknown: '모름' };

/** Pure: ~/quant-status/collectors.json → 「수집 상태」 table, or null when the file is absent. */
export function collectorStatusSection(data: unknown, now: number): HubSection | null {
  if (!isObj(data)) return null;
  const rows = objs(data.rows);
  const gen = toIso(data.generated_at);
  const ageMin = minutesAgo(gen, now);
  const asOf = `수집 ${gen ? fmtKst(gen) : '시각 모름'} · ${ageText(ageMin)}`;
  const sum = isObj(data.summary) ? data.summary : {};
  const n = (k: string): number => num(sum[k]) ?? 0;
  const title = `수집 상태 ${n('ok')}정상 · ${n('quiet')}점검중 · ${n('stale')}지연 · ${n('dead')}중단`;
  const table = rows.map((r) => {
    const lag = num(r.lag_s);
    const last = toIso(r.last_update);
    return [
      `${text(r.venue, 40) || '—'} / ${text(r.stream, 40) || '—'}`,
      text(r.host, 28) || '—',
      last ? fmtKst(last) : '—',
      lag === null ? '—' : lag < 60 ? `${fmtInt(lag)}초` : `${fmtInt(Math.floor(lag / 60))}분`,
      `${(COLLECT_TONE[String(r.status)] ?? text(r.status, 16)) || '모름'}${text(r.note, 80) ? ` · ${text(r.note, 80)}` : ''}`,
    ];
  });
  return sec.table(title, ['거래소·스트림', '호스트', '마지막 갱신', '지연', '상태'], table.length ? table : [['—', '—', '—', '—', '자료 없음']], { open: true, wrap: [0, 4], fold: [0, 2], note: asOf });
}


const DQ_TITLE = '수집 품질 (오더북 판매용)';
/** The file is rewritten every 5 minutes; past 15 minutes (three misses) it is marked 오래됨. */
const DQ_STALE_MIN = 15;
const DQ_OVERALL: Record<string, string> = { ok: '정상', breach: '기준 미달', warn: '주의', unknown: '모름' };
const DQ_MODE: Record<string, string> = { listing: '상장 기준', highwater: '최고 기록 기준' };
const DQ_STATUS: Record<string, string> = { ok: '정상', breach: '기준 미달', warn: '주의', stale: '지연' };
const DQ_ACTIVE: Record<string, string> = { active: '돌아가고 있어요', inactive: '멈춰 있어요', failed: '실패했어요', activating: '시작하는 중', deactivating: '멈추는 중', unknown: '모름' };

const dqWord = (table: Record<string, string>, v: unknown): string => { const s = text(v, 40); return s ? (table[s] ?? s) : '—'; };
const dqPct = (n: number | null, digits = 1): string => (n === null ? '—' : `${(Math.round(n * 10 ** digits) / 10 ** digits).toFixed(digits)}%`);
/** Quant stores coverage/volume thresholds as 0–1 ratios. */
const dqRatioPct = (v: unknown): string => { const n = num(v); return n === null ? '—' : dqPct(Math.abs(n) <= 1.5 ? n * 100 : n); };
const dqGb = (n: number): string => (n >= 2000 ? `${(n / 1000).toFixed(1)}TB` : n >= 10 ? `${fmtInt(Math.round(n))}GB` : `${n.toFixed(1)}GB`);

function dqDisk(sys: Record<string, unknown>): string {
  const free = num(sys.disk_free_gb), used = num(sys.disk_pct);
  if (free === null && used === null) return '—';
  return [used === null ? '' : `${dqPct(used)} 사용`, free === null ? '' : `남은 ${dqGb(free)}`].filter(Boolean).join(' · ');
}
function dqMem(sys: Record<string, unknown>): string {
  const mb = num(sys.mem_avail_mb);
  if (mb === null) return '—';
  return mb >= 1000 ? `남은 ${(mb / 1000).toFixed(1)}GB` : `남은 ${fmtInt(Math.round(mb))}MB`;
}
function dqLoad(sys: Record<string, unknown>): string { const n = num(sys.load1); return n === null ? '—' : n.toFixed(1); }
function dqRuntime(v: unknown): string { const n = num(v); return n === null ? '—' : `${n < 10 ? n.toFixed(1) : fmtInt(Math.round(n))}초`; }

/** systemd `since` is usually `Fri 2026-12-04 06:47:26 UTC` — shown in KST. Unparsed values stay as written (trimmed). */
export function dqSinceKst(v: unknown): string {
  const s = text(v, 80);
  if (!s) return '—';
  const m = s.match(/(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\s*UTC)?/);
  if (m) {
    const t = Date.parse(`${m[1]}T${m[2]}Z`);
    if (Number.isFinite(t)) return fmtKst(new Date(t).toISOString());
  }
  const iso = toIso(s);
  return iso ? fmtKst(iso) : s;
}

function dqThresholds(th: Record<string, unknown>): string {
  const parts = [
    num(th.coverage_ratio_listing) !== null ? `상장 ${dqRatioPct(th.coverage_ratio_listing)}` : '',
    num(th.coverage_ratio_highwater) !== null ? `최고 기록 ${dqRatioPct(th.coverage_ratio_highwater)}` : '',
    num(th.volume_vs_baseline) !== null ? `거래량 ${dqRatioPct(th.volume_vs_baseline)}` : '',
    num(th.gap_alert_s) !== null ? `끊김 ${fmtInt(Math.round(num(th.gap_alert_s)!))}초` : '',
    num(th.confirm_runs) !== null ? `확인 ${fmtInt(Math.round(num(th.confirm_runs)!))}번` : '',
    num(th.volume_confirm_runs) !== null ? `거래량 확인 ${fmtInt(Math.round(num(th.volume_confirm_runs)!))}번` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : '—';
}

function dqCoverage(sym: Record<string, unknown>, mode: string, th: Record<string, unknown>): string {
  const nowN = num(sym.now), exp = num(sym.expected), ratio = num(sym.ratio);
  const lists = num(sym.exchange_lists);
  const bar = nowN === null && exp === null ? '—' : `${nowN === null ? '—' : fmtInt(Math.round(nowN))} / ${exp === null ? '—' : fmtInt(Math.round(exp))}`;
  const thv = mode === 'highwater' ? num(th.coverage_ratio_highwater) : mode === 'listing' ? num(th.coverage_ratio_listing) : null;
  const r = ratio === null && nowN !== null && exp && exp > 0 ? nowN / exp : ratio;
  const vs = r === null ? '' : (thv === null ? dqRatioPct(r) : `${dqRatioPct(r)} (기준 ${dqRatioPct(thv)})`);
  const extra = lists !== null && (exp === null || Math.round(lists) !== Math.round(exp)) ? `상장 ${fmtInt(Math.round(lists))}개` : '';
  return [bar, vs, extra].filter(Boolean).join(' · ') || '—';
}

function dqStreams(raw: unknown): string {
  const rows = objs(raw).slice(0, 40);
  if (rows.length === 0) return '—';
  const bad = rows.filter((s) => { const st = text(s.status, 20); return st !== '' && st !== 'ok'; });
  if (bad.length) return `${fmtInt(bad.length)}개 이상 · ${bad.map((s) => text(s.key ?? s.name, 40) || '—').join(', ')}`;
  return `${fmtInt(rows.length)}개 정상`;
}

function dqAlerts(raw: unknown): string {
  if (!Array.isArray(raw)) return '—';
  if (raw.length === 0) return '없음';
  return raw.slice(0, 20).map((x) => (typeof x === 'string' ? text(x, 160) : isObj(x) ? text(x.text ?? x.message ?? x.what, 160) : '') || '—').join(' · ');
}

/**
 * Pure: ~/quant-status/data_quality.json (Quant schema, rewritten every 5 min) → QUANT 탭 「수집 품질」 sections.
 * Official keys: generated_kst, overall, summary, collector_sys, procs[], markets[] (symbols + streams + issues),
 * open_issues[], alerts_sent_this_run[], thresholds, runtime_s. A missing figure is 「—」, never 0.
 * The file may not exist yet: then one empty-state text section is returned, never an empty table.
 */
export function dataQualitySections(data: unknown, now: number): HubSection[] {
  const empty = (why: string): HubSection[] => [sec.text(DQ_TITLE, why, { open: true, note: '거래소별 커버리지(지금/기준, 비율) · 열린 문제 · 수집 프로세스 상태를 보여줘요. 읽기만 해요.' })];
  if (data === null || data === undefined) return empty('아직 자료가 없어요. Quant 가 data_quality.json 을 쓰면 여기에 나와요.');
  if (!isObj(data)) return empty('자료 파일 모양이 달라서 읽지 못했어요.');
  const markets = objs(data.markets);
  const procs = objs(data.procs);
  const issues = objs(data.open_issues);
  const hasShape = markets.length > 0 || procs.length > 0 || issues.length > 0 || isObj(data.collector_sys) || data.overall != null || data.summary != null;
  if (!hasShape) return empty('자료 파일은 있는데 시장·프로세스 항목이 아직 비어 있어요.');

  const gen = toIso(data.generated_kst ?? data.generated_at ?? data.as_of);
  const ageMin = minutesAgo(gen, now);
  const stale = ageMin !== null && ageMin > DQ_STALE_MIN;
  const overall = dqWord(DQ_OVERALL, data.overall);
  const summary = text(data.summary, 200);
  const th = isObj(data.thresholds) ? data.thresholds : {};
  const sys = isObj(data.collector_sys) ? data.collector_sys : {};
  const title = `${DQ_TITLE} · ${overall}${summary ? ` · ${summary}` : ''}${stale ? ' · 자료가 오래됐어요' : ''}`;
  const head = sec.kv(title, [
    ['점검 시각', gen ? `${fmtKst(gen)} · ${ageText(ageMin)}` : '—'],
    ['한줄', summary || '—'],
    ['수집기 디스크', dqDisk(sys)],
    ['수집기 메모리', dqMem(sys)],
    ['수집기 부하', dqLoad(sys)],
    ['기준', dqThresholds(th)],
    ['이번 점검 알림', dqAlerts(data.alerts_sent_this_run)],
    ['점검에 걸린 시간', dqRuntime(data.runtime_s)],
  ], { open: true, note: 'Quant 수집 품질 피드(data_quality.json)를 읽기만 해요. 숫자는 그 파일의 값입니다.' });

  const issueSec = issues.length === 0 ? null : sec.list(`열린 문제 ${fmtInt(issues.length)}건`, issues.slice(0, 40).map((it) => ({
    text: text(it.text, 200) || '—',
    hint: it.alerted === true ? '알림 보냄' : it.alerted === false ? '아직 알림 안 보냄' : undefined,
    at: text(it.since_kst, 40) || undefined,
    level: 'warn' as const,
  })), { open: true });

  const marketRows = markets.slice(0, 40).map((m) => {
    const mode = text(m.mode, 20);
    const sym = isObj(m.symbols) ? m.symbols : {};
    const issueText = Array.isArray(m.issues)
      ? m.issues.map((x) => (typeof x === 'string' ? text(x, 160) : isObj(x) ? text(x.text, 160) : '')).filter(Boolean).join(' · ')
      : '';
    return [
      text(m.name, 40) || text(m.id, 40) || '—',
      dqWord(DQ_STATUS, m.status),
      dqCoverage(sym, mode, th),
      dqWord(DQ_MODE, mode),
      dqStreams(m.streams),
      issueText || '—',
    ];
  });
  const marketSec = markets.length === 0 ? null : sec.table(
    `시장 커버리지 ${fmtInt(marketRows.length)}곳`,
    ['시장', '상태', '지금 / 기준 · 비율', '방식', '스트림', '문제'],
    marketRows,
    { open: true, wrap: [2, 5], fold: [0, 1, 2], note: '지금 / 기준은 받는 코인 수와 기대 수. 비율이 방식별 기준(상장·최고 기록)보다 낮으면 기준 미달이에요.' },
  );

  const procRows = procs.slice(0, 40).map((p) => [
    text(p.name, 40) || text(p.proc, 40) || '—',
    dqWord(DQ_ACTIVE, p.active),
    num(p.n_restarts) === null ? '—' : `${fmtInt(Math.round(num(p.n_restarts)!))}회`,
    dqSinceKst(p.since),
    num(p.pid) === null ? '—' : fmtInt(Math.round(num(p.pid)!)),
  ]);
  const procSec = procs.length === 0 ? null : sec.table(
    `수집 프로세스 ${fmtInt(procRows.length)}개`,
    ['프로세스', '상태', '재시작', '시작', 'PID'],
    procRows,
    { open: true, num: [2, 4], note: '시작 시각은 한국 시간. 재시작 0회는 실제로 안 재시작한 거예요.' },
  );

  return [head, issueSec, marketSec, procSec].filter((x): x is HubSection => x !== null);
}

/** One section (the heading / empty state). Prefer `dataQualitySections` when laying out the tab. */
export function dataQualitySection(data: unknown, now: number): HubSection {
  return dataQualitySections(data, now)[0]!;
}

function rp(v: unknown): string {
  if (typeof v === 'number' && Number.isFinite(v)) {
    const s = v.toFixed(3);
    return s.startsWith('0.') ? s.slice(1) : s.startsWith('-0.') ? '-' + s.slice(2) : s;
  }
  const s = text(v, 8);
  return s || '—';
}

/** 디떱봇 퀀트 현황 — status.json `dwf` (collector auto-reads FREEZE/val files + split_v2). */

/** 0–1 또는 이미 %인 숫자를 한 자리 퍼센트로. */
function pct1(v: unknown): string {
  const n = num(v);
  if (n === null) return '—';
  const p = Math.abs(n) <= 1 ? n * 100 : n;
  return `${p.toFixed(1)}%`;
}

function catchHit(row: Record<string, unknown>): string {
  const r = num(row.R_num) ?? num(row.R);
  const p = num(row.P_num) ?? num(row.P);
  if (r === null && p === null) return '—';
  return `잡은 비율 ${pct1(r)} · 맞힌 비율 ${pct1(p)}`;
}

function dwfSection(data: Record<string, unknown>, asOf: string): HubSection | null {
  const dwf = isObj(data.dwf) ? data.dwf : null;
  if (!dwf) return null;
  const c3 = isObj(dwf.c3) ? dwf.c3 : {};
  const v7 = isObj(c3.val_1107) ? c3.val_1107 : {};
  const v2 = isObj(c3.val_1111_12) ? c3.val_1111_12 : {};
  const eBest = isObj(dwf.e_best) ? dwf.e_best : {};
  const fBest = isObj(dwf.f_best) ? dwf.f_best : {};
  const e7 = isObj(eBest.val_1107) ? eBest.val_1107 : {};
  const e2 = isObj(eBest.val_1111_12) ? eBest.val_1111_12 : {};
  const f7 = isObj(fBest.val_1107) ? fBest.val_1107 : {};
  const f2 = isObj(fBest.val_1111_12) ? fBest.val_1111_12 : {};
  const target = isObj(dwf.target_50) ? dwf.target_50 : {};
  const enginesFeed = isObj(data.engines) ? data.engines : {};
  const hanIoc = isObj(enginesFeed.han) && isObj((enginesFeed.han as Record<string, unknown>).ioc_test)
    ? ((enginesFeed.han as Record<string, unknown>).ioc_test as Record<string, unknown>)
    : {};
  const ioc = { ...hanIoc, ...(isObj(dwf.ioc_live) ? dwf.ioc_live : {}) };
  const han = isObj(dwf.han_maker) ? dwf.han_maker : {};
  const sh = isObj(dwf.shadow) ? dwf.shadow : {};
  const next = Array.isArray(dwf.next_steps) ? dwf.next_steps.map((x) => text(x, 200)).filter(Boolean) : [];
  const latest = isObj(dwf.latest) ? dwf.latest : {};
  const rows: string[][] = [];
  if (num(latest.gap_fire_pct) !== null) {
    const rnd = num(latest.gap_fire_random_pct);
    rows.push([
      '최신 · 갭 5bp 이상일 때 주문',
      pct1(latest.gap_fire_pct) + (rnd === null ? '' : ` (무작위 ${pct1(rnd)})`),
      text(latest.gap_note, 240) || '같은 상황에서 무작위로 쏘면 나오는 비율과 비교',
    ]);
  }
  if (num(latest.hit_pct) !== null) {
    rows.push(['최신 · 맞힌 비율', pct1(latest.hit_pct), text(latest.hit_def, 240) || '신호가 뜬 뒤 200ms 안에 같은 방향 첫 주문이 나온 비율']);
  }
  if (num(latest.catch_pct) !== null) {
    rows.push(['최신 · 잡은 비율', pct1(latest.catch_pct), text(latest.catch_def, 240) || '실제 첫 주문 가운데, 그 신호가 200ms 전에 있었던 비율']);
  }
  if (num(v7.R_num) !== null || num(v7.R) !== null) rows.push(['이전 검증 11/07 · 기본 규칙', catchHit(v7), '같은 200ms 창']);
  if (num(v2.R_num) !== null || num(v2.R) !== null) rows.push(['이전 검증 11/11–12 · 기본 규칙', catchHit(v2), '같은 채점, 두 번째 검증일']);
  if (num(e7.P_num) !== null || num(e7.P) !== null) rows.push(['이전 검증 11/07 · 맞힌 비율이 가장 높았던 규칙', catchHit(e7), '']);
  if (num(e2.P_num) !== null || num(e2.P) !== null) rows.push(['이전 검증 11/11–12 · 맞힌 비율이 가장 높았던 규칙', catchHit(e2), '']);
  if (num(f7.P_num) !== null || num(f7.P) !== null) rows.push(['이전 검증 11/07 · 맞힌 비율 50%를 잠깐 넘긴 규칙', catchHit(f7), '']);
  if (num(f2.P_num) !== null || num(f2.P) !== null) rows.push(['이전 검증 11/11–12 · 위 규칙의 두 번째 검증', catchHit(f2), '']);
  rows.push(
    ['맞힌 비율 50% 목표', text(target.status, 40) || '—', text(target.note, 300) || ''],
    ['한 메이커만 손익', money(han.pnl, 'KRW'), '시험 주문·입출금은 빼 둠'],
    ['지난 시험 손익', money(ioc.pnl ?? ioc.flow, 'KRW'), [
      shortRange(ioc.period),
      num(ioc.fills) === null ? '' : `${fmtInt(num(ioc.fills)!)}건`,
      num(ioc.closed_pnl) !== null && num(ioc.leftover_pnl) !== null
        ? `시험 중 왕복 ${money(ioc.closed_pnl, 'KRW')}, 나중에 판 재고 ${money(ioc.leftover_pnl, 'KRW')} (평균 매입가)`
        : '',
    ].filter(Boolean).join(' · ') || '청산까지 실현 왕복'],
    ['종이 신호 (주문 없음)', sh.running_c3 === true ? `실행 중 · 신호 ${fmtInt(num(sh.fires) ?? 0)} · 통과 ${fmtInt(num(sh.c3_pass) ?? 0)}` : '확인 불가', text(sh.note, 160) || ''],
    ['다음', next[0] || '—', next.slice(1).join(' / ')],
  );
  if (num(ioc.today_flow) !== null) {
    const at = rows.findIndex((r) => r[0] === '지난 시험 손익');
    const todayRow = ['오늘 시험 손익', money(ioc.today_flow, 'KRW'), [
      shortRange(ioc.today_period),
      num(ioc.today_fills) === null ? '' : `${fmtInt(num(ioc.today_fills)!)}건`,
    ].filter(Boolean).join(' · ') || '오늘 튜닝 시험 실현 왕복'];
    if (at >= 0) rows.splice(at + 1, 0, todayRow);
    else rows.push(todayRow);
  }
  const note = [ownerLine(dwf.one_liner), asOf].filter(Boolean).join(' · ');
  return sec.table('디떱봇 퀀트 현황', ['항목', '숫자', '설명'], rows.map(row => row.map(ownerLine)), { open: false, wrap: [1, 2], fold: [0], note });
}

/** Pure: the parsed feed → the sections. `now` decides the age only. */
/** `dataQuality`: undefined = this caller does not ask for the 수집 품질 card; null = the file is not there (empty state); else its JSON. */
export function quantStatusSections(data: unknown, now: number, collectors?: unknown, dataQuality?: unknown): QuantStatusRead {
  if (!isObj(data) || data.schema_version !== 1) {
    const why = !isObj(data) ? '상태 자료를 읽지 못했습니다' : '지원하지 않는 자료 형식입니다';
    return { sections: [sec.cards('우리 계정 3개', ENGINES.map(key => ownerEngineCard({ key, name: ENGINE_NAMES[key]!, cur: key === 'okx' ? 'USD' : 'KRW', e: {} }, true)), { cols: 3, open: true, note: `확인 불가 · ${why}` }), awsCollectorCards(collectors, now)], headline: `계정 상태 확인 불가 · ${why}`, ageMin: null, stale: true, missing: why, real: false, issues: 0 };
  }
  const gen = toIso(data.generated_at);
  const ageMin = minutesAgo(gen, now);
  const stale = gen === null || now - Date.parse(gen) > FEED_STALE_MS;
  const age = `${ageText(ageMin)}${stale ? ' · 30분 넘게 갱신 안 됨' : ''}`;
  const eng = isObj(data.engines) ? data.engines : {};
  const engines: Engine[] = ENGINES.map((k) => { const e = isObj(eng[k]) ? eng[k] : {}; return { key: k, name: ENGINE_NAMES[k]!, cur: e.currency === 'USD' || k === 'okx' ? 'USD' : 'KRW', e }; });
  const asOf = `피드 ${gen ? fmtKst(gen) : '시각 모름'} · ${age}`;
  const cards = sec.cards('우리 계정 3개', engines.map(x => ownerEngineCard(x, stale, now)), { cols: 3, open: true, note: asOf });
  const detailCards = sec.cards('계정 손익 상세', engines.map(engineCard), { cols: 3, open: false, note: '시험 주문 손익은 기본 거래 손익과 별도 · 입출금 제외' });

  const collectorObj = isObj(collectors) ? collectors : null;
  const issues = [...objs(data.issues), ...objs(collectorObj?.issues)];
  const issueSec = sec.list(`확인할 일 ${issues.length}건`, issues.length
    ? issues.map((i) => ({ text: `${ownerLine(i.engine) || '수집'} · ${ownerLine(i.text) || '내용 확인 불가'}`, level: LEVEL[String(i.level)] ?? 'warn' }))
    : [{ text: '확인할 일 없음', level: 'ok' as const }], { open: true, note: asOf });

  const invRows = engines.flatMap((x) => objs(x.e.inventory).map((i) => {
    const q = num(i.qty);
    return [x.name, scrub(i.symbol, 16) || '—', q === null ? '—' : q.toLocaleString('en-US', { maximumFractionDigits: Math.abs(q) >= 100 ? 2 : 8 }), money(i.value, x.cur, false), num(i.base_value) === null ? '—' : money(i.base_value, x.cur, false), num(i.limit) === null ? '—' : money(i.limit, x.cur, false)];
  }));
  const invSec = sec.table(`재고 — 코인 ${invRows.length}개`, ['엔진', '코인', '수량', '평가액', '기준액', '한도'], invRows, { open: false, num: [2, 3, 4, 5], fold: [0, 1, 3], note: `평가액 = 지금 기준가 환산 · ${asOf}` });

  const RANK: Record<string, number> = { '진행 중': 0, '멈춤(보고서 없음)': 1 };
  const jobs = objs(data.jobs).map((j) => ({ j, at: toIso(j.updated_at ?? j.report_at) })).sort((a, b) => (RANK[text(a.j.state)] ?? 2) - (RANK[text(b.j.state)] ?? 2) || (b.at ? Date.parse(b.at) : 0) - (a.at ? Date.parse(a.at) : 0)).slice(0, MAX_JOBS);
  const runN = jobs.filter(({ j }) => j.alive === true).length;
  const jobRows = jobs.map(({ j, at }) => [ownerLine(j.kind) || NA, ownerLine(j.title) || '작업 이름 확인 불가', [text(j.state, 20), text(j.status, 20)].filter(Boolean).join(' · ') || '—', ownerLine(j.progress) || ownerLine(j.summary) || NA, at ? fmtKst(at) : '—']);
  const jobSec = sec.table(`연구 작업 ${jobs.length}개 · 진행 중 ${runN}`, ['종류', '작업', '상태', '어디까지', '갱신'], jobRows, { open: true, wrap: [1, 3], fold: [1, 2], note: asOf });

  const wl = isObj(data.work_log) ? data.work_log : {};
  const log = objs(wl.recent).slice(0, MAX_LOG).map((w) => { const at = toIso(w.ts); return [at ? fmtKst(at) : '—', ownerLine(w.engine) || NA, ownerLine(w.what) || NA, ownerLine(w.progress) || NA, ownerLine(w.source) || NA]; });
  const logSec = sec.table(`작업 기록 — 최신순 ${log.length}건`, ['시각', '엔진', '무엇을', '어디까지', '출처'], log, { open: false, wrap: [2, 3], fold: [0, 2], note: `${asOf} · 아래쪽에 접어 둠 (반복 점검 로그는 수집기가 한 줄로 합침)` });

  const han = engines.find((x) => x.key === 'han');
  const real = !!han && isRealMode(han.e.mode, han.e);
  const say = (x: Engine): string => { const t = isObj(x.e.today) ? x.e.today : {}; return `${x.name} ${text(x.e.state, 20) || NA} 오늘 ${money(t.pnl, x.cur)}`; };
  const headline = `계정 상태 ${age} · ${engines.map(say).join(' · ') || '엔진 자료 없음'} · 확인할 일 ${issues.length}건`;
  const collectSec = collectorStatusSection(collectors, now);
  // Owner layout: compact facts first; full accounting and research remain available in folded details.
  const dwfSec = dwfSection(data, asOf);
  const folded = [detailCards, ...(dwfSec ? [dwfSec] : []), issueSec, jobSec, invSec, ...(dataQuality === undefined ? [] : dataQualitySections(dataQuality, now)), ...(collectSec ? [collectSec] : []), logSec]
    .map(s => ({ ...s, open: false }));
  return { sections: [cards, awsCollectorCards(collectors, now), ...folded], headline, ageMin, stale, missing: null, real, issues: issues.length };
}

/** Reads the feed fresh each call (no cache: the collector rewrites it every 5 min). Never throws. */
export async function readQuantStatus(deps: HubDeps, now: number): Promise<QuantStatusRead> {
  let data: unknown = null;
  let collectors: unknown = null;
  let dq: unknown = null;
  try {
    const raw = await deps.readText(path.join(deps.home, QUANT_STATUS_FILE));
    if (raw !== null && raw.length <= 4_000_000) data = JSON.parse(raw) as unknown;
  } catch { data = null; }
  try {
    const raw = await deps.readText(path.join(deps.home, QUANT_COLLECTORS_FILE));
    if (raw !== null && raw.length <= 4_000_000) collectors = JSON.parse(raw) as unknown;
  } catch { collectors = null; }
  try {
    const raw = await deps.readText(path.join(deps.home, QUANT_DATA_QUALITY_FILE));
    if (raw !== null && raw.length <= 4_000_000) dq = JSON.parse(raw) as unknown;
  } catch { dq = null; }
  return quantStatusSections(data, now, collectors, dq);
}

