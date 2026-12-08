/**
 * QUANT 탭 연구 카드 (오너: Quant 결과를 탭에 붙이기). `~/quant-status/research-cards.json` 만 읽는다.
 * 쓰기 · 명령 실행은 없다. 없거나 빈 목록이면 빈 뷰, 깨진 파일은 why 만 남긴다.
 * 필드 이름에 key 를 쓰지 않는다 — 허브 비밀 필터가 지운다.
 * 숫자는 파일에 적힌 값만 옮긴다. 여기서 계산하거나 만들어 내지 않는다.
 */
import path from 'node:path';
import type { QrBar, QrCard, QrChip, QrTable, QrEvent, QrGame, QrGameKind, QrLight, QrMetric, QrPrec, QrTone, QuantResearchView } from '../../shared/quant-research';
import { isObj, scrub, toIso, type HubDeps } from './shared';

export const QR_CARDS_FILE = 'quant-status/research-cards.json';
const MAX_BYTES = 4_000_000;
const MAX_CARDS = 20;
const MAX_FINDINGS = 12;

const text = (v: unknown, max = 400): string => (typeof v === 'string' ? scrub(v, max).replace(/\s+/g, ' ').trim() : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 상태 글자의 점 색. 「검증 중」은 주의(노란 점)이고, 아직 결론이 아니므로 초록을 쓰지 않는다. */
export function toneOf(status: string): QrTone {
  const s = status.replace(/\s+/g, '');
  if (/주의|위험|실패/.test(s)) return 'bad';
  if (/검증\s*중|검토\s*중|진행\s*중/.test(s)) return 'warn';
  if (/좋음|정상|통과/.test(s)) return 'ok';
  return 'none';
}

function qrMetricToneOf(v: unknown): QrTone {
  return v === 'ok' || v === 'warn' || v === 'bad' || v === 'none' ? v : 'none';
}

const empty = (ok: boolean, why: string | null): QuantResearchView => ({ ok, why, cards: [] });

// esbuild가 app.js 한 파일로 묶을 때 artist.ts의 metricsOf와 선언이 겹친다(16:26 SyntaxError). 헬퍼 이름은 qr*로 둔다.
function qrMetricsOf(o: Record<string, unknown>): QrMetric[] {
  const raw = o.metrics;
  if (!Array.isArray(raw)) return [];
  const out: QrMetric[] = [];
  for (const x of raw.slice(0, 8)) {
    if (!isObj(x)) continue;
    const label = text(x.label, 40);
    const value = text(x.value, 40);
    if (!label || !value) continue;
    out.push({ label, value, compare: text(x.compare, 80), note: text(x.note, 120), tone: qrMetricToneOf(x.tone) });
  }
  return out;
}

function qrBarsOf(o: Record<string, unknown>): QrBar[] {
  const raw = o.bars;
  if (!Array.isArray(raw)) return [];
  const out: QrBar[] = [];
  for (const x of raw.slice(0, 16)) {
    if (!isObj(x)) continue;
    const label = text(x.label, 40);
    if (!label) continue;
    out.push({
      label,
      signal_pct: num(x.signal_pct),
      control_pct: num(x.control_pct),
      note: text(x.note, 80),
    });
  }
  return out;
}

function qrPrecisionOf(o: Record<string, unknown>): QrPrec[] {
  const raw = o.precision;
  if (!Array.isArray(raw)) return [];
  const out: QrPrec[] = [];
  for (const x of raw.slice(0, 12)) {
    if (!isObj(x)) continue;
    const label = text(x.label, 40);
    const value = text(x.value, 40);
    if (!label || !value) continue;
    out.push({ label, value, note: text(x.note, 80), mul: text(x.mul, 20) });
  }
  return out;
}

function qrEventsOf(o: Record<string, unknown>): QrEvent[] {
  const raw = o.events;
  if (!Array.isArray(raw)) return [];
  const out: QrEvent[] = [];
  for (const x of raw.slice(0, 8)) {
    if (!isObj(x)) continue;
    const label = text(x.label, 80);
    if (!label) continue;
    out.push({ label, at: toIso(x.at) });
  }
  return out;
}

const QG_KINDS: QrGameKind[] = ['live', 'done', 'roadmap', 'lights', 'missions', 'research', 'strip', 'accounts', 'none'];
const QG_LIGHTS: QrLight[] = ['green', 'yellow', 'red', 'off'];
const arr = (v: unknown, n: number): unknown[] => (Array.isArray(v) ? v.slice(0, n) : []);

function qrTableOf(v: unknown): QrTable | null {
  if (!isObj(v)) return null;
  const head = arr(v.head, 8).map((x) => text(x, 16)).filter(Boolean);
  const rows = arr(v.rows, 10).filter(isObj).map((r) => ({
    label: text(r.label, 24),
    cells: arr(r.cells, 8).map((x) => text(x, 24)),
    bar: num(r.bar) === null ? null : Math.max(0, Math.min(100, num(r.bar)!)),
    spark: arr(r.spark, 14).map((x) => num(x) ?? 0),
    note: text(r.note, 60),
  })).filter((r) => r.label);
  if (!head.length || !rows.length) return null;
  return { head, rows, foot: text(v.foot, 160) };
}

/** 게임판 자료: 모양이 맞는 칸만 옮긴다. 숫자를 새로 만들지 않는다. */
export function qrGameOf(v: unknown): QrGame | null {
  if (!isObj(v)) return null;
  const kind = QG_KINDS.includes(v.kind as QrGameKind) ? (v.kind as QrGameKind) : 'none';
  const p = isObj(v.pnl) ? v.pnl : null;
  const pv = p ? num(p.value) : null;
  const w = isObj(v.winrate) ? v.winrate : null;
  const st = isObj(v.streak) ? v.streak : null;
  const cd = isObj(v.countdown) ? v.countdown : null;
  const cdAt = cd ? toIso(cd.at) : null;
  return {
    kind,
    pnl: pv !== null ? { value: pv, delta: p ? num(p.delta) : null, unit: text(p?.unit, 4) || '원' } : null,
    winrate: w && num(w.wins) !== null && num(w.losses) !== null ? { wins: num(w.wins)!, losses: num(w.losses)! } : null,
    streak: st && num(st.cur) !== null ? { cur: num(st.cur)!, best: num(st.best) ?? 0 } : null,
    gauges: arr(v.gauges, 6).filter(isObj).map((g) => ({ label: text(g.label, 40), value: num(g.value) ?? 0, max: num(g.max) ?? 100, text: text(g.text, 40) })).filter((g) => g.label),
    countdown: cd && cdAt ? { label: text(cd.label, 80), at: cdAt } : null,
    level: num(v.level),
    stages: arr(v.stages, 8).filter(isObj).map((s, i) => ({ n: num(s.n) ?? i + 1, label: text(s.label, 30), state: (s.state === 'done' || s.state === 'now' ? s.state : 'next') as 'done' | 'now' | 'next', note: text(s.note, 60) })).filter((s) => s.label),
    missions: arr(v.missions, 12).filter(isObj).map((m) => ({ label: text(m.label, 80), done: m.done === true })).filter((m) => m.label),
    chips: arr(v.chips, 6).filter(isObj).map((c): QrChip => ({
      label: text(c.label, 24), badge: text(c.badge, 10),
      tone: c.tone === 'ok' || c.tone === 'warn' || c.tone === 'bad' ? c.tone : 'off',
      today: num(c.today), total: num(c.total), unit: text(c.unit, 4) || '원', sub: text(c.sub, 30),
    })).filter((c) => c.label),
    table: qrTableOf(v.table),
    lights: arr(v.lights, 40).filter(isObj).map((l) => ({ label: text(l.label, 30), state: (QG_LIGHTS.includes(l.state as QrLight) ? l.state : 'off') as QrLight, note: text(l.note, 80), main: l.main === true })).filter((l) => l.label),
  };
}

function cardOf(o: unknown, i: number): QrCard | null {
  if (!isObj(o)) return null;
  const title = text(o.title, 160);
  const conclusion = text(o.conclusion, 600);
  if (!title && !conclusion) return null;
  const findings = (Array.isArray(o.findings) ? o.findings : []).map((x) => text(x, 800)).filter(Boolean).slice(0, MAX_FINDINGS);
  const status = text(o.status, 40);
  const id = text(o.id, 80) || `card-${i + 1}`;
  return {
    id,
    title: title || '제목 없음',
    period: text(o.period, 80),
    strategy: text(o.strategy, 40),
    status,
    tone: toneOf(status),
    conclusion,
    findings,
    next: text(o.next, 600),
    source: text(o.source, 80),
    at: toIso(o.at),
    metrics: qrMetricsOf(o),
    bars: qrBarsOf(o),
    precision: qrPrecisionOf(o),
    precision_title: text(o.precision_title, 40),
    events: qrEventsOf(o),
    game: qrGameOf(o.game),
  };
}

/** Pure: the Quant JSON → the view. */
export function researchView(data: unknown): QuantResearchView {
  const list = Array.isArray(data) ? data : isObj(data) && Array.isArray(data.cards) ? data.cards : null;
  if (list === null) return empty(false, '연구 카드 자료의 형식이 맞지 않아요.');
  const cards = list.map((row, i) => cardOf(row, i)).filter((c): c is QrCard => c !== null);
  const dated = cards.filter((c) => c.at);
  const undated = cards.filter((c) => !c.at);
  dated.sort((a, b) => Date.parse(b.at!) - Date.parse(a.at!));
  return { ok: true, why: null, cards: [...dated, ...undated].slice(0, MAX_CARDS) };
}

/** Reads the Quant file fresh each call. Never throws, never writes. */
export async function readQuantResearch(deps: HubDeps): Promise<QuantResearchView> {
  try {
    const raw = await deps.readText(path.join(deps.home, QR_CARDS_FILE));
    if (raw === null) return empty(true, null);
    if (raw.length > MAX_BYTES) return empty(false, '연구 카드 자료가 너무 커서 읽지 못했어요.');
    return researchView(JSON.parse(raw) as unknown);
  } catch {
    return empty(false, '연구 카드 자료를 읽지 못했어요.');
  }
}
