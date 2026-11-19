/**
 * QUANT 탭 「지금 상태」 (owner 2026-11-20 01:39): the Quant bot's own feed `~/quant-status/status.json` (schema_version 1,
 * rewritten every 5 min by its collector) read fresh on every request — no cache, no restart. Han · 천억 · OKX each say
 * whether they are alive, today's / total PnL with 매매 and 재고평가 apart, fills, inventory, loss against the day limit;
 * then 확인할 일 (issues), the research jobs (IOC first) and the work log (무엇을 · 어디까지). Read-only.
 * A missing or broken file reads 「자료 없음」; an old one keeps its numbers but says how old (the age is always on screen).
 * A value the feed does not have is 「확인 불가」 or '—', never 0.
 */
import path from 'node:path';
import type { HubCardItem, HubSection } from '../../shared/hub-types';
import { fmtInt, fmtKst, isObj, num, objs, scrub, sec, toIso, type HubDeps } from './shared';
import { isRealMode } from './quantHan';

export const QUANT_STATUS_FILE = 'quant-status/status.json';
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
function money(v: unknown, cur: string, signed = true): string {
  const n = num(v);
  if (n === null) return '—';
  if (cur === 'USD') { const r = Math.round(n * 100) / 100; return `${signed ? sign(r) : r < 0 ? '−' : ''}$${Math.abs(r).toFixed(2)}`; }
  const r = Math.round(n);
  return `${signed ? sign(r) : r < 0 ? '−' : ''}${fmtInt(Math.abs(r))}원`;
}
const pct = (v: unknown): string => { const n = num(v); return n === null ? NA : `${n.toFixed(1)}%`; };
const minutesAgo = (iso: string | null, now: number): number | null => (iso === null ? null : Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000)));
const ageText = (min: number | null): string => (min === null ? '시각 모름' : `${fmtInt(min)}분 전`);
const stateTone = (alive: unknown): 'ok' | 'bad' | 'warn' => (alive === true ? 'ok' : alive === false ? 'bad' : 'warn');

interface Engine { key: string; name: string; cur: string; e: Record<string, unknown> }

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
  rows.push({ label: '오늘 · 매매', value: money(t.trading, cur) });
  rows.push({ label: '오늘 · 재고평가', value: money(t.inventory_reval, cur) });
  if (num(t.unsplit) !== null) rows.push({ label: '오늘 · 분리 전', value: money(t.unsplit, cur) });
  const fills = num(t.fills);
  rows.push({ label: '오늘 체결', value: fills === null ? `${NA}${text(t.fills_note, 60) ? ` — ${text(t.fills_note, 60)}` : ''}` : `${fmtInt(fills)}건` });
  rows.push({ label: '오늘 거래대금', value: money(t.volume, cur, false) });
  const dayLim = num(lim.day_loss);
  rows.push({ label: '일 한도 대비 손실', value: `${pct(lp.day)}${dayLim === null ? '' : ` (한도 ${money(dayLim, cur, false)})`}`, ...(num(lp.day) !== null && num(lp.day)! >= 50 ? { status: num(lp.day)! >= 80 ? 'bad' as const : 'warn' as const } : {}) });
  const symPct = isObj(lp.symbols) ? Object.entries(lp.symbols).flatMap(([k, v]) => { const n = num(v); return n === null ? [] : [{ k, n }]; }).sort((a, b) => b.n - a.n) : [];
  const symLim = isObj(lim.symbol_day_loss) ? lim.symbol_day_loss : {};
  if (symPct.length) rows.push({ label: '코인별 한도 대비 최대', value: `${scrub(symPct[0]!.k, 12)} ${symPct[0]!.n.toFixed(1)}%${num(symLim[symPct[0]!.k]) !== null ? ` (한도 ${money(symLim[symPct[0]!.k], cur, false)})` : ''}` });
  const since = toIso(tot.since);
  rows.push({ label: `누적 손익${since ? ` (${fmtKst(since)}부터)` : ''}`, value: money(tot.pnl, cur), ...(pnlTone(tot.pnl) ? { status: pnlTone(tot.pnl) } : {}) });
  rows.push({ label: '누적 · 매매', value: money(tot.trading, cur) });
  rows.push({ label: '누적 · 재고평가', value: money(tot.inventory_reval, cur) });
  if (num(tot.unsplit) !== null) rows.push({ label: '누적 · 분리 전', value: money(tot.unsplit, cur) });
  const tf = num(tot.fills);
  rows.push({ label: '누적 체결', value: tf === null ? '—' : `${fmtInt(tf)}건` });
  if (num(e.transfers_excluded) !== null) rows.push({ label: '손익에서 뺀 입출금', value: money(e.transfers_excluded, cur) });
  const inv = objs(e.inventory);
  const invSum = inv.length && inv.every((i) => num(i.value) !== null) ? inv.reduce((a, i) => a + num(i.value)!, 0) : null;
  const invLim = num(e.inventory_total_limit);
  rows.push({ label: '재고', value: inv.length ? `${inv.length}종 · ${invSum === null ? '평가액 일부 없음' : money(invSum, cur, false)}${invLim === null ? '' : ` / 한도 ${money(invLim, cur, false)}`}` : '없음' });
  if (num(e.exposure) !== null) rows.push({ label: '노출', value: money(e.exposure, cur, false) });
  const e10 = num(e.errors_10m), rj = num(e.rejects);
  rows.push({ label: '오류 10분 · 거절', value: `${e10 === null ? '—' : fmtInt(e10)} · ${rj === null ? '—' : fmtInt(rj)}` });
  const notes = [text(t.split_note, 120), text(tot.split_note, 160)].filter(Boolean);
  const loop = isObj(e.loop) ? text(e.loop.last_change, 160) : '';
  if (loop) notes.push(`자동 조정: ${loop}`);
  return {
    title: `${x.name} · ${text(e.venue, 20) || '—'}`, badge: state, badgeTone: stateTone(e.alive),
    sub: [err || detail, text(e.mode, 40), `지표 ${kpiAge === null ? '시각 모름' : `${fmtInt(Math.floor(kpiAge / 60))}분 전`}`].filter(Boolean).join(' · '),
    rows, ...(notes.length ? { note: notes.join(' · ') } : {}),
  };
}

const LEVEL: Record<string, 'bad' | 'warn'> = { stop: 'bad', warn: 'warn' };

/** Pure: the parsed feed → the sections. `now` decides the age only. */
export function quantStatusSections(data: unknown, now: number): QuantStatusRead {
  if (!isObj(data) || data.schema_version !== 1) {
    const why = !isObj(data) ? '피드 파일이 없거나 읽지 못했습니다' : `모르는 형식(schema_version ${scrub(String(data.schema_version), 8)})`;
    return { sections: [sec.text('엔진 상태', `자료 없음 — ${why}. 숫자를 보여 주지 않습니다.`, { open: true, note: 'Quant 수집기 5분 주기' })], headline: `Quant 상태 자료 없음 — ${why}`, ageMin: null, stale: true, missing: why, real: false, issues: 0 };
  }
  const gen = toIso(data.generated_at);
  const ageMin = minutesAgo(gen, now);
  const stale = gen === null || now - Date.parse(gen) > FEED_STALE_MS;
  const age = `${ageText(ageMin)}${stale ? ' · 30분 넘게 갱신 안 됨' : ''}`;
  const eng = isObj(data.engines) ? data.engines : {};
  const engines: Engine[] = ENGINES.flatMap((k) => { const e = eng[k]; return isObj(e) ? [{ key: k, name: text(e.name, 20) || k, cur: e.currency === 'USD' ? 'USD' : 'KRW', e }] : []; });
  const asOf = `피드 ${gen ? fmtKst(gen) : '시각 모름'} · ${age}`;
  const cards = engines.length
    ? sec.cards(`엔진 ${engines.length}개 — 지금 상태`, engines.map(engineCard), { cols: 3, open: true, note: `${asOf} · 매매와 재고평가는 따로 · 입출금 제외` })
    : sec.text('엔진 상태', `피드에 엔진 자료가 없습니다 · ${asOf}`, { open: true });

  const issues = objs(data.issues);
  const issueSec = sec.list(`확인할 일 ${issues.length}건`, issues.length
    ? issues.map((i) => ({ text: `${text(i.engine, 20) || '—'} · ${text(i.text, 300) || '내용 없음'}`, level: LEVEL[String(i.level)] ?? 'warn' }))
    : [{ text: '확인할 일 없음', level: 'ok' as const }], { open: true, note: asOf });

  const invRows = engines.flatMap((x) => objs(x.e.inventory).map((i) => {
    const q = num(i.qty);
    return [x.name, scrub(i.symbol, 16) || '—', q === null ? '—' : q.toLocaleString('en-US', { maximumFractionDigits: Math.abs(q) >= 100 ? 2 : 8 }), money(i.value, x.cur, false), num(i.base_value) === null ? '—' : money(i.base_value, x.cur, false), num(i.limit) === null ? '—' : money(i.limit, x.cur, false)];
  }));
  const invSec = sec.table(`재고 — 코인 ${invRows.length}개`, ['엔진', '코인', '수량', '평가액', '기준액', '한도'], invRows, { open: false, num: [2, 3, 4, 5], fold: [0, 1, 3], note: `평가액 = 지금 기준가 환산 · ${asOf}` });

  const RANK: Record<string, number> = { '진행 중': 0, '멈춤(보고서 없음)': 1 };
  const jobs = objs(data.jobs).map((j) => ({ j, at: toIso(j.updated_at ?? j.report_at) })).sort((a, b) => (RANK[text(a.j.state)] ?? 2) - (RANK[text(b.j.state)] ?? 2) || (b.at ? Date.parse(b.at) : 0) - (a.at ? Date.parse(a.at) : 0)).slice(0, MAX_JOBS);
  const iocN = jobs.filter(({ j }) => j.kind === 'IOC').length;
  const runN = jobs.filter(({ j }) => j.alive === true).length;
  const jobRows = jobs.map(({ j, at }) => [text(j.kind, 10) || '—', text(j.title, 120) || text(j.id, 60) || '—', [text(j.state, 20), text(j.status, 20)].filter(Boolean).join(' · ') || '—', text(j.progress, 200) || text(j.summary, 200) || '—', at ? fmtKst(at) : '—']);
  const jobSec = sec.table(`연구 · 작업 잡 ${jobs.length}개 (IOC ${iocN} · 진행 중 ${runN})`, ['종류', '작업', '상태', '어디까지', '갱신'], jobRows, { open: true, wrap: [1, 3], fold: [1, 2], note: asOf });

  const wl = isObj(data.work_log) ? data.work_log : {};
  const log = objs(wl.recent).slice(0, MAX_LOG).map((w) => { const at = toIso(w.ts); return [at ? fmtKst(at) : '—', text(w.engine, 20) || '—', text(w.what, 200) || '—', text(w.progress, 200) || '—', text(w.source, 20) || '—']; });
  const logSec = sec.table(`작업 기록 — 최신순 ${log.length}건`, ['시각', '엔진', '무엇을', '어디까지', '출처'], log, { open: true, wrap: [2, 3], fold: [0, 2], note: asOf });

  const han = engines.find((x) => x.key === 'han');
  const real = !!han && isRealMode(han.e.mode);
  const say = (x: Engine): string => { const t = isObj(x.e.today) ? x.e.today : {}; return `${x.name} ${text(x.e.state, 20) || NA} 오늘 ${money(t.pnl, x.cur)}`; };
  const headline = `Quant 상태 ${age} · ${engines.map(say).join(' · ') || '엔진 자료 없음'} · 확인할 일 ${issues.length}건`;
  return { sections: [cards, issueSec, logSec, jobSec, invSec], headline, ageMin, stale, missing: null, real, issues: issues.length };
}

/** Reads the feed fresh each call (no cache: the collector rewrites it every 5 min). Never throws. */
export async function readQuantStatus(deps: HubDeps, now: number): Promise<QuantStatusRead> {
  let data: unknown = null;
  try {
    const raw = await deps.readText(path.join(deps.home, QUANT_STATUS_FILE));
    if (raw !== null && raw.length <= 4_000_000) data = JSON.parse(raw) as unknown;
  } catch { data = null; }
  return quantStatusSections(data, now);
}

