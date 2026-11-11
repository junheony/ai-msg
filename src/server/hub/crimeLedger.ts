/**
 * 운전 역분해 (크라임 원장) — a READ-ONLY window on the crime driver ledger another job writes under `~/job-crime-driver-ledger`
 * (`cases_ledger.json` + `cases/<id>.json`, `walkforward.json`, `predictions/*.jsonl`, `REPORT.md`, `charts/*.png`). Nothing is copied
 * into app config/state; nothing in that folder is written. The root is fixed when the service is made, only the named files are
 * opened, case ids and chart names must match a strict pattern, real paths must stay inside their folder, and sizes are capped.
 * The case study's phase rows are normalised here: sorted by start, overlapping rows (the "hour before the peak" summary) leave the timeline.
 */
import { open, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { CrimeBoard, CrimeBadge, CrimePredKind, CrimePredRow, CrimePredStatus, CrimeCaseDetail, CrimeCaseRow, CrimeDisplayKind, CrimeFact, CrimePhase, CrimePhaseKey, CrimePredictionCard, CrimeRuleCard, CrimeSideMetric, CrimeView } from '../../shared/crime-types';

export const CRIME_PATH = '/api/hub/crime-ledger';
export const CRIME_CASE_PREFIX = `${CRIME_PATH}/case/`;
export const CRIME_CHART_PREFIX = `${CRIME_PATH}/chart/`;
export const CASE_ID_RE = /^[\p{L}\p{N}]{1,24}(?:_[\p{L}\p{N}]{1,16}){1,3}$/u;
export const CRIME_CHART_RE = /^[\p{L}\p{N}]{1,24}_\d{8}_(?:flow|price_oi_fund)\.png$/u;
const MAX_JSON = 2_000_000, MAX_REPORT = 400_000, MAX_CHART = 4_000_000, MAX_TAIL = 1_500_000, SECTION_MAX = 20_000, TEXT_MAX = 600;
const SECRET_LINE = /(token|secret|api[_-]?key|password|passwd|authorization)\s*[:=]/i;

export interface CrimeService { view(): Promise<CrimeView>; detail(id: string): Promise<CrimeCaseDetail | null>; chart(name: string): Promise<Buffer | null> }

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown, max = TEXT_MAX): string | null => (typeof v === 'string' ? v.slice(0, max) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The two class definitions the page opens with — the real screen criteria (selection.md), no variable names. */
export const DEFINITIONS = {
  sustained: '지속 펌핑 = 72시간 안에 저점에서 고가까지 +50% 이상 오르고, 오른 폭의 절반 이상을 지킨 1시간 봉이 3개 이상. 한두 봉짜리 급등은 뺍니다.',
  spike: '단발 스파이크 = 그 기준을 못 채운 급등. 예) 24시간 안에 +30~50% 올랐다가 8시간 뒤 대부분 되돌린 경우, 또는 DOS처럼 +219% 라도 한 봉 윅이 거의 전부라 가격이 머물지 않은 경우. 오른 폭이 커도 가격이 머물지 못했으면 이 분류예요.',
} as const;
const DISPLAY: Record<string, CrimeDisplayKind> = { '지속 펌핑': '지속 펌핑', '단발 스파이크': '단발 스파이크', 급락: '급락' };
const PHASES: CrimePhaseKey[] = ['setup', 'ignition', 'markup', 'distribution', 'unwind'];
const PHASE_LABEL: Record<CrimePhaseKey, string> = { setup: '준비', ignition: '점화', markup: '끌어올리기', distribution: '분산', unwind: '마무리' };
const SIDE_SUBS = new Set(['pre_peak_1h']);
const SIDE_LABEL: Record<string, string> = { pre_peak_1h: '고점 직전 1시간 요약' };

const factOf = (x: unknown): CrimeFact | null => {
  const r = rec(x);
  if (!r || typeof r.label !== 'string' || typeof r.text !== 'string') return null;
  return { label: r.label.slice(0, 80), text: r.text.slice(0, TEXT_MAX), tag: r.tag === '실측' ? '실측' : '추정' };
};
const factsOf = (v: unknown): CrimeFact[] => arr(v).flatMap((f) => { const o = factOf(f); return o ? [o] : []; }).slice(0, 14);
const ms = (s: string | null): number => (s ? Date.parse(s) : NaN);

/**
 * Phase rows → a strict, time-ordered, non-overlapping timeline + side metrics. Rows marked as a summary sub-window
 * (`sub: pre_peak_1h`) go to `side`; the rest are sorted by start and any row that starts before the previous one ends is dropped.
 */
export function normalizePhases(raw: unknown): { phases: CrimePhase[]; side: CrimeSideMetric[] } {
  const side: CrimeSideMetric[] = [], seq: CrimePhase[] = [];
  for (const x of arr(raw)) {
    const r = rec(x);
    if (!r) continue;
    const key = PHASES.find((k) => k === r.key), start = str(r.start_kst ?? r.startKst, 40), end = str(r.end_kst ?? r.endKst, 40);
    const sub = typeof r.sub === 'string' ? r.sub : null;
    if (sub && SIDE_SUBS.has(sub)) { side.push({ label: SIDE_LABEL[sub] ?? '요약', startKst: start, endKst: end, facts: factsOf(r.facts) }); continue; }
    if (!key || !start || !end || !(ms(start) <= ms(end))) continue;
    seq.push({ key, label: PHASE_LABEL[key], startKst: start, endKst: end, facts: factsOf(r.facts) });
  }
  seq.sort((a, b) => ms(a.startKst) - ms(b.startKst) || ms(a.endKst) - ms(b.endKst));
  const phases: CrimePhase[] = [];
  for (const p of seq) {
    const prev = phases[phases.length - 1];
    if (prev && ms(p.startKst) < ms(prev.endKst)) continue;    // overlaps the previous sequential phase
    phases.push(p);
  }
  return { phases, side };
}

function rowOf(x: unknown): CrimeCaseRow | null {
  const r = rec(x);
  if (!r || typeof r.id !== 'string' || !CASE_ID_RE.test(r.id) || typeof r.symbol !== 'string' || !/^[\p{L}\p{N}]{1,24}$/u.test(r.symbol)) return null;
  const dk = DISPLAY[String(r.display_kind)] ?? '단발 스파이크';
  return {
    id: r.id, symbol: r.symbol, coin: r.symbol.replace(/USDT$/, ''), displayKind: dk, strategyLabel: str(r.strategy_label_ko, 40) ?? '분류 보류', strategyWhy: str(r.strategy_why) ?? '',
    lowKst: str(r.low_kst, 40), ignitionKst: str(r.ignition_kst, 40), peakKst: str(r.peak_kst, 40), peakGainPct: num(r.peak_gain_pct), hoursToPeak: num(r.hours_to_peak), retracePct: num(r.retrace_pct),
    spark: arr(r.sparkline).flatMap((v) => { const n = num(v); return n === null ? [] : [n]; }).slice(0, 80), source: r.source === 'casestudy' ? 'casestudy' : 'detector', inPeriod: r.in_collection_period !== false,
    chartNames: arr(r.charts).flatMap((c) => { const n = typeof c === 'string' ? path.posix.basename(c) : ''; return CRIME_CHART_RE.test(n) ? [n] : []; }).slice(0, 4),
  };
}

const pctText = (v: number | null, d = 1): string => (v === null ? '—' : `${(v * 100).toFixed(d)}%`);
function badgeOf(v: unknown): CrimeBadge { return v === '통과' || v === '실패' ? v : '검증전'; }
/** Three rule cards from walkforward.json — plain-Korean name and condition, the out-of-sample 24h hit rate vs the base rate. */
export function ruleCards(wf: Rec | null): CrimeRuleCard[] {
  const defs: { id: CrimeRuleCard['id']; key: string; name: string; condition: string }[] = [
    { id: 'watch', key: 'W', name: '미리 쌓이는 중', condition: '한 시간 마감 때 6시간 전보다 미결제약정이 8% 이상 늘었는데 가격은 6시간에 +5% 이하. 지켜보기만 하는 신호예요.' },
    { id: 'ignite', key: 'I', name: '불붙었다', condition: '한 시간 거래대금이 지난 7일 중앙값의 5배 이상이면서 그 한 시간에 +4% 이상 오름.' },
    { id: 'exhaust', key: 'X', name: '고점에서 힘 빠짐', condition: '+50% 오른 뒤 방금 신고가인데, 미결제약정이 줄고 테이커가 순매도로 바뀜.' },
  ];
  const rules = rec(wf?.rules) ?? {};
  return defs.map((d) => {
    const r = rec(rules[d.key]), o = rec(r?.['뒤 구간(OOS)']), h = rec(o?.['24h']), ev = rec(o?.['ev_24h']);
    const n = num(h?.n_scored) ?? 0, hits = num(h?.hits) ?? 0;
    const target = d.id === 'exhaust' ? '24시간 안에 -10% 이상 빠짐' : '24시간 안에 +30% 이상 더 오름';
    return {
      id: d.id, name: d.name, condition: d.condition, badge: r ? badgeOf(r.badge) : '검증전', badgeWhy: str(r?.badge_reason, 400) ?? '워크포워드 결과가 아직 없어요',
      n, hits, hitPct: num(h?.precision), basePct: num(h?.base_rate_all_hours), condBasePct: num(h?.base_rate_cond), netEvPct: num(ev?.net_mean),
      caption: `신호 후 ${target} · 뒤 구간 ${n}번 중 ${hits}번`,
    };
  });
}

/** Three plain lines from the ledger counts and the walk-forward numbers. */
export function conclusionLines(counts: CrimeView['counts'], cards: CrimeRuleCard[], periodText: string): string[] {
  const ign = cards.find((c) => c.id === 'ignite');
  const l1 = `${periodText} 전 종목에서 급등·급락 ${counts.inPeriod}건을 찾았어요 — 지속 펌핑 ${counts.sustained}건, 단발 스파이크 ${counts.spike}건, 급락 ${counts.dump}건.`;
  const l2 = ign && ign.hitPct !== null && ign.basePct !== null
    ? `「불붙었다」 신호는 24시간 안에 +30% 가는 비율이 ${pctText(ign.hitPct, 0)}로 평소 ${pctText(ign.basePct)}보다 훨씬 높지만${ign.netEvPct !== null ? `, 수수료·슬리피지를 빼면 평균 ${(ign.netEvPct * 100).toFixed(1)}%라 그대로 따라 사기엔 부족해요` : ''}.`
    : '「불붙었다」 신호의 검증 결과가 아직 없어요.';
  const l3 = '호가(벽) 기록은 서버에 18개 종목뿐이라, 벽을 얼마나 먹었는지는 「추정」 표시로만 보여 줘요. 실제로 잰 숫자는 「실측」으로 구분해요.';
  return [l1, l2, l3];
}

interface PredLine { id?: unknown; frozen_kst?: unknown; rule?: unknown; symbol?: unknown }
async function readTailLines(file: string): Promise<string[] | null> {
  try {
    const s = await stat(file);
    if (!s.isFile()) return null;
    const fh = await open(file, 'r');
    try {
      const len = Math.min(s.size, MAX_TAIL), buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, s.size - len);
      const lines = buf.toString('utf8').split('\n');
      if (s.size > len) lines.shift();                       // first line may be cut
      return lines.filter(Boolean);
    } finally { await fh.close(); }
  } catch { return null; }
}
const jsonLines = (ls: string[] | null): Rec[] => (ls ?? []).flatMap((l) => { try { const r = rec(JSON.parse(l)); return r ? [r] : []; } catch { return []; } });

/** 열린 예측 수 · 채점된 적중률(24h/72h) · 가장 최근 동결 시각. Empty files say so plainly. */
export function predictionCard(preds: Rec[], scores: Rec[]): CrimePredictionCard {
  const ids = new Set(preds.flatMap((p) => (typeof (p as PredLine).id === 'string' ? [(p as PredLine).id as string] : [])));
  const by = (w: number) => {
    const m = new Map<string, boolean>();
    for (const s of scores) if (typeof s.id === 'string' && ids.has(s.id) && s.window === w && typeof s.hit === 'boolean') m.set(s.id, s.hit);
    const n = m.size, hits = [...m.values()].filter(Boolean).length;
    return { n, hits, pct: n ? hits / n : null };
  };
  const hit24 = by(24), hit72 = by(72);
  const scored72 = new Set(scores.flatMap((s) => (s.window === 72 && typeof s.id === 'string' ? [s.id] : [])));
  const open = [...ids].filter((i) => !scored72.has(i)).length;
  const latest = preds.map((p) => str(p.frozen_kst, 40)).filter((x): x is string => !!x).sort().pop() ?? null;
  const counts = new Map<string, number>();
  for (const p of preds) { const r = str(p.rule, 4); if (r) counts.set(r, (counts.get(r) ?? 0) + 1); }
  const RULE_KO: Record<string, string> = { W: '미리 쌓이는 중', I: '불붙었다', X: '고점에서 힘 빠짐' };
  return {
    state: ids.size ? 'running' : 'empty', total: ids.size, open, hit24, hit72, latestKst: latest,
    note: ids.size ? '5분마다 훑어 신호가 나면 그 시각 값으로 얼려 두고, 24시간·72시간 뒤에 자동 채점해요. 주문은 없어요.' : '아직 얼려 둔 예측이 없어요 — 5분 점검은 돌고 있고, 신호가 나오면 여기에 쌓여요.',
    byRule: [...counts].map(([rule, total]) => ({ rule: RULE_KO[rule] ?? rule, total })),
  };
}

const KST_MS = 9 * 3600_000;
export const kstIso = (ms: number): string => `${new Date(ms + KST_MS).toISOString().slice(0, 19)}+09:00`;
const KIND_OF: Record<string, CrimePredKind> = { I: 'ignite', W: 'oi', X: 'exhaust' };
/** 적중 = any scored window hit; 실패 = 72h scored, none hit; 만료 = 72h passed (+6h) with no 72h score; else 진행 중. */
export function predStatus(closeMs: number | null, wins: { w: number; hit: boolean }[], nowMs: number): CrimePredStatus {
  if (wins.some((x) => x.hit)) return '적중';
  if (wins.some((x) => x.w === 72)) return '실패';
  return closeMs !== null && nowMs > closeMs + 78 * 3600_000 ? '만료' : '진행 중';
}
/** The 예측 기록 table: frozen predictions joined with their scores. 7일·고점 대비·점수 are not recorded by the frozen cron → null (shown 「—」). */
export function boardOf(preds: Rec[], scores: Rec[], proposals: Rec[], nowMs: number, cronT: string | null, entryT: string | null): CrimeBoard {
  const sc = new Map<string, Rec[]>();
  for (const s of scores) if (typeof s.id === 'string') sc.set(s.id, [...(sc.get(s.id) ?? []), s]);
  const rows: CrimePredRow[] = [];
  for (const p of preds) {
    const id = str(p.id, 80), kind = KIND_OF[str(p.rule, 2) ?? ''], frozen = str(p.frozen_kst, 40), symbol = str(p.symbol, 24);
    if (!id || !kind || !frozen || !symbol) continue;
    const mine = sc.get(id) ?? [], f = rec(p.features), entry = num(p.entry_price), close = num(p.signal_close_ms);
    const last = [...mine].sort((a, b) => (num(b.window) ?? 0) - (num(a.window) ?? 0))[0];
    const ret = last ? num(last.ret_close) : null;
    rows.push({
      id, kind, coin: symbol.replace(/USDT$/, ''), day: frozen.slice(0, 10), frozenKst: frozen, signalPrice: entry, fromHighPct: null, weekPct: null, volX: num(f?.qv_x_median168), score: null,
      nowPrice: entry !== null && ret !== null ? entry * (1 + ret) : null, netPct: kind === 'oi' ? null : num(last?.net_ev),
      status: predStatus(close, mine.flatMap((s) => (typeof s.hit === 'boolean' && num(s.window) !== null ? [{ w: num(s.window)!, hit: s.hit }] : [])), nowMs),
    });
  }
  for (const p of proposals) {
    const id = str(p.id, 80) ?? `E-${rows.length}`, symbol = str(p.symbol, 24), frozen = str(p.created_kst, 40) ?? str(p.frozen_kst, 40);
    if (!symbol || !frozen) continue;
    rows.push({ id, kind: 'entry', coin: symbol.replace(/USDT$/, ''), day: frozen.slice(0, 10), frozenKst: frozen, signalPrice: num(p.entry), fromHighPct: null, weekPct: null, volX: null, score: null, nowPrice: null, netPct: null, status: '진행 중' });
  }
  rows.sort((a, b) => b.frozenKst.localeCompare(a.frozenKst));
  return { todayKst: kstIso(nowMs).slice(0, 10), updatedKst: cronT, entryUpdatedKst: entryT, entryState: proposals.length ? 'ready' : 'none', rows };
}

function reportSections(md: string): { title: string; body: string }[] {
  const out: { title: string; body: string }[] = [];
  let cur: { title: string; lines: string[] } | null = null;
  for (const line of md.split('\n')) {
    const h = /^##\s+(.+)$/.exec(line);
    if (h) { if (cur) out.push({ title: cur.title, body: cur.lines.join('\n').trim().slice(0, SECTION_MAX) }); cur = { title: h[1]!.slice(0, 120), lines: [] }; }
    else if (cur && !SECRET_LINE.test(line)) cur.lines.push(line);
  }
  if (cur) out.push({ title: cur.title, body: cur.lines.join('\n').trim().slice(0, SECTION_MAX) });
  return out.slice(0, 24);
}
async function readText(file: string, max: number): Promise<string | null> {
  try { const s = await stat(file); if (!s.isFile() || s.size > max) return null; return await readFile(file, 'utf8'); } catch { return null; }
}
async function readJson(file: string): Promise<Rec | null> {
  const t = await readText(file, MAX_JSON);
  if (t === null) return null;
  try { return rec(JSON.parse(t)); } catch { return null; }
}
async function insideFile(dir: string, name: string): Promise<string | null> {
  try {
    const real = await realpath(path.join(dir, name)), base = await realpath(dir);
    return path.dirname(real) === base ? real : null;
  } catch { return null; }
}

export function createCrimeLedger(deps: { root: string; proposalsRoot?: string; now?: () => number }): CrimeService {
  const root = path.resolve(deps.root), propRoot = deps.proposalsRoot ? path.resolve(deps.proposalsRoot) : null, nowMs = deps.now ?? Date.now;
  const empty = (state: 'missing' | 'pending', note: string): CrimeView => ({
    state, note, generatedKst: null, periodText: '', universeText: '', definitions: { ...DEFINITIONS }, conclusion: [], rules: ruleCards(null),
    predictions: predictionCard([], []), board: boardOf([], [], [], nowMs(), null, null), counts: { total: 0, inPeriod: 0, sustained: 0, spike: 0, dump: 0, byStrategy: [] }, cases: [], report: [],
  });
  return {
    async view() {
      const [lj, wf, rep, pl, sl, cl, el] = await Promise.all([
        readJson(path.join(root, 'cases_ledger.json')), readJson(path.join(root, 'walkforward.json')), readText(path.join(root, 'REPORT.md'), MAX_REPORT),
        readTailLines(path.join(root, 'predictions', 'predictions.jsonl')), readTailLines(path.join(root, 'predictions', 'scores.jsonl')),
        readTailLines(path.join(root, 'predictions', 'cron.log')), propRoot ? readTailLines(path.join(propRoot, 'predictions', 'predictions.jsonl')) : Promise.resolve(null),
      ]);
      if (!lj) return empty('missing', '분석 진행 중 — 아직 원장 파일이 없어요');
      const cases = arr(lj.cases).flatMap((c) => { const o = rowOf(c); return o ? [o] : []; });
      const inP = cases.filter((c) => c.inPeriod);
      const strat = new Map<string, number>();
      for (const c of inP) strat.set(c.strategyLabel, (strat.get(c.strategyLabel) ?? 0) + 1);
      const counts = {
        total: cases.length, inPeriod: inP.length, sustained: inP.filter((c) => c.displayKind === '지속 펌핑').length,
        spike: inP.filter((c) => c.displayKind === '단발 스파이크').length, dump: inP.filter((c) => c.displayKind === '급락').length,
        byStrategy: [...strat].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n),
      };
      const per = rec(lj.period), uni = rec(lj.universe);
      const startKst = str(per?.start_kst, 40), endKst = str(per?.end_kst, 40);
      const periodText = startKst && endKst ? `${startKst.slice(5, 10)} ~ ${endKst.slice(5, 10)} (KST)` : '수집 이후';
      const cards = ruleCards(wf);
      return {
        state: cases.length ? 'ready' : 'pending', note: cases.length ? null : '원장이 비어 있어요', generatedKst: str(lj.generated_kst, 40), periodText,
        universeText: `크라임 레이더 선물 ${num(uni?.n_perp_snapshot) ?? '—'}종목 스냅샷(${str(uni?.snapshot, 20) ?? '—'}) + 별도 상장 종목 · 데이터 있는 ${num(uni?.n_symbols_with_data) ?? '—'}종목, 소형주 포함 전부 동일 규칙`,
        definitions: { ...DEFINITIONS }, conclusion: conclusionLines(counts, cards, periodText), rules: cards,
        predictions: predictionCard(jsonLines(pl), jsonLines(sl)), counts,
        board: boardOf(jsonLines(pl), jsonLines(sl), jsonLines(el), nowMs(), str(jsonLines(cl).pop()?.t, 40), str(jsonLines(el).pop()?.frozen_kst, 40)), cases, report: rep ? reportSections(rep) : [],
      };
    },
    async detail(id) {
      if (!CASE_ID_RE.test(id)) return null;
      const f = await insideFile(path.join(root, 'cases'), `${id}.json`);
      if (!f) return null;
      const j = await readJson(f), row = rowOf(j);
      if (!j || !row) return null;
      const { phases, side } = normalizePhases(j.phases);
      const sideRaw = arr(j.side_metrics).flatMap((s) => { const r = rec(s); return r ? [{ label: str(r.label, 80) ?? '요약', startKst: str(r.start_kst, 40), endKst: str(r.end_kst, 40), facts: factsOf(r.facts) }] : []; });
      return { ...row, phases, side: [...side, ...sideRaw], note: str(j.note) ?? '' };
    },
    async chart(name) {
      if (!CRIME_CHART_RE.test(name)) return null;
      const f = await insideFile(path.join(root, 'charts'), name);
      if (!f) return null;
      try { const s = await stat(f); return s.isFile() && s.size <= MAX_CHART ? await readFile(f) : null; } catch { return null; }
    },
  };
}
