/**
 * 크라임 레이더 — 허브 네이티브 시각 근거판 (nexus-native.vite.ts OVERRIDES: app/crime/radar.tsx → 이 파일).
 *  원본(대시보드 b8b1207 app/crime/radar.tsx)의 자료·규칙·탭은 그대로 쓰고, "왜 떴는지"를 글 카드 벽 대신
 *  실제 봉 차트 + 사건 시각 표식 + 요소별 원값/임계값 + 별도 품질 표시로 보여준다.
 *  활동 점수 0–100(score.ts): 측정된 활동의 규칙 세기를 한 숫자로 — 목록 기본 정렬 = 점수, 상위 8 '지금 볼 것' + 나머지 접힘(REPORT-CRIME-SCORE).
 *  승률·기대수익·추천이 아니다(검증: crime-score/validation.json — 점수가 높을수록 그 뒤 24h 고저 폭이 컸지만 방향(부호 수익)은 설명하지 못했다).
 *  보존: 딥링크 ?sym=&dtab= · 5탭(#cr-tab-*) · 주체/언급 알림 구분(원본 DetailPane) · 활동≠보유 · 유니버스 수 · 검색·칩·배경 필터 · 옛 화면 링크.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Age, Failed, Head, Shell, Waiting, useFeedAt as _useFeedAt } from '@nexus-dash/components/obs/kit';

/* @nexus-dash/* 는 any 로 들어온다(dash.d.ts) — 여기서만 쓰는 좁은 타입을 입힌다. */
type Feed<T> = { data: T | null; err: string | null; age: number | null; okAt: number | null; tries: number; recvAge: number | null };
const useFeedAt = _useFeedAt as <T>(url: string, ms: number) => Feed<T>;
import { DTABS, DTAB_LABEL, normSym, pickDtab } from '@nexus-dash/lib/crime/handoff';
import { ACT_LABEL, ACT_PARAMS, ageLabel, fmtFundPct, fmtShare, fmtX } from '@nexus-dash/lib/crime/activity';
import { ChartPane, DetailPane, LiqPane } from '@nexus-dash/app/crime/radar';
import { BookTab, TurnTab } from '@nexus-dash/app/crime/symtabs';
import { EvidenceChart, type Focus, type OiPt } from './EvidenceChart';
import { Spark } from './Spark';
import { MARK_LABEL, bucketIndex, collectMarks, isNum, kst, toSec, type Candle, type Mark } from './align';
import { CONF_LABEL, SCORE_TH, SCORE_W, fmtScore, scoreRow, type Score } from './score';
import { MOVED_TH, earlyScore, movedWhy, rankEarly, type Rets } from './moved';
import './crime-vis.css';

/* ───────── 타입(원본 radar.tsx 의 부분집합) ───────── */
export type DTab = 'chart' | 'book' | 'turn' | 'wallet' | 'alert';
type ActCode = 'surge_up' | 'surge_dn' | 'buy_flow' | 'sell_flow' | 'conflict' | 'rising' | 'thin_move' | 'quiet' | 'idle' | 'stale' | 'nodata';
type Ev = { state: 'hit' | 'none' | 'na'; text: string };
export type Row = {
  sym: string; badge: string; badge_reason: string; badge_kind: string; px: number | null; ret_1h: number | null; ret_24h: number | null;
  ret_15m: number | null; ret_4h: number | null; taker_1h: number | null; vol_x: number | null; qv_1h: number | null; oi_1h: number | null; oi_4h: number | null;
  ls: number | null; bid_depth: number | null; ask_depth: number | null; spread_bp: number | null; perp: string | null; listed: string[]; src_venue: string | null;
  act_code: ActCode; act_label: string; act_rank: number; act_actionable: boolean; act_measured: boolean; act_reasons: string[];
  act_ev: { price: Ev; flow: Ev; volume: Ev; oi: Ev }; act_strength: number; act_thin: boolean;
  oi_usd: number | null; funding: number | null; operator_pct: number | null; operator_grade: string; cex_inflow_24h_pct: number | null;
  state_labels: string[]; chain: string | null; tier: string | null; in_crime: boolean; in_small: boolean; row_kst?: string | null;
};
type LabEntry = { id: string; symbol: string; base: string; venue_ko: string; side_ko: string; entry_lo: number | null; entry_hi: number | null; stop: number | null; tp1: number | null; tp2: number | null; invalid: string; valid_until_kst: string | null; rationale: string; badge: string; ts_kst?: string | null; source?: string; mode?: string };
type Cand = { sym: string; first_on_ts?: number | null; first_on_kst: string | null; kinds?: string[]; kind_labels?: string[]; act_label?: string; px_at_on?: number | null; px_now?: number | null; chg_since_pct: number | null; ret_1h?: number | null; ret_24h?: number | null; vol_x?: number | null; oi_1h?: number | null; reasons?: string[]; channel_mentioned: boolean; channel_kst?: string | null; channel_url?: string | null; drawup_30d_pct?: number | null; vol_max_30d_x?: number | null; lab?: LabEntry[] };
type Standby = { sym: string; px_now: number | null; ret_4h?: number | null; ret_24h?: number | null; reason?: string; channel_kst?: string | null; channel_n?: number; channel_url?: string | null; drawup_30d_pct?: number | null; vol_max_30d_x?: number | null; lab?: LabEntry[] };
type Driving = { sym: string; px_now: number | null; ret_1h?: number | null; ret_4h?: number | null; ret_24h?: number | null; target1?: number | null; target2?: number | null; invalid_below?: number | null; why?: string[]; reason?: string; channel_kst?: string | null; channel_n?: number; channel_url?: string | null; lab?: LabEntry[] };
export type Radar = {
  ok: boolean; n: number; n_crime: number; n_small: number; counts: Record<string, number>; act_counts: Record<string, number>; rows: Row[]; detail: any;
  coverage: { universe: number; with_activity_row: number; without_activity_row: number; measured: number; feature_present: Record<string, number> };
  freshness: { board_age_s: number | null; stale_after_s: number; windows: string; params: Record<string, number>; note: string };
  sources_mtime: Record<string, number | string | null>;
  signal_first?: { ts: number | null; ts_kst: string | null; n: number; note: string | null; board_age_s: number | null; candidates: Cand[]; standby?: Standby[]; driving?: Driving[] };
  lab_entries?: { ok: boolean; n_visible: number; n_hidden_expired: number; n_hidden_nonpaper: number; n_total: number; mtime: number | null; attached_n: number; orphan: LabEntry[]; note?: string | null };
  note?: string;
};
type ChartResp = { ok: boolean; sym: string; venue?: string; symbol?: string; via?: string; tf: string; tf_sec?: number; candles: Candle[]; oi?: OiPt[]; events?: any[]; snapshot_ts?: number | null; snapshot_age_s?: number | null; errors?: string[]; unsupported?: { reason_code: string; reason: string; alt?: { label: string; href: string }[] } | null; error?: string };

/* ───────── 상수·포맷 ───────── */
const BADGES = ['보유의심', '주의', '후보', '관찰', '마무리', '종료'] as const;
const BCLS: Record<string, string> = { 보유의심: 'b-run', 주의: 'b-warn', 후보: 'b-cand', 관찰: 'b-obs', 마무리: 'b-fin', 종료: 'b-end' };
/* 활동 칩 — 열한 가지 상태를 방향 세 묶음으로 줄였다(owner 12/07 "칩이 너무 많다"). 0개인 묶음은 숨기고, 고른 묶음은 남긴다. 측정 못 함은 전체 보기에서만 칩 하나. */
const DIR_CHIPS: { id: string; label: string; codes: ActCode[] }[] = [
  { id: 'up', label: '오르는 쪽', codes: ['surge_up', 'buy_flow'] }, { id: 'dn', label: '내리는 쪽', codes: ['surge_dn', 'sell_flow'] }, { id: 'mx', label: '엇갈림·기타', codes: ['conflict', 'rising', 'thin_move'] },
];
const MISS_CODES: ActCode[] = ['nodata', 'stale'];
const ACLS: Record<ActCode, string> = { surge_up: 'a-up', surge_dn: 'a-dn', buy_flow: 'a-up', sell_flow: 'a-dn', conflict: 'a-mix', rising: 'a-rise', thin_move: 'a-thin', quiet: 'a-quiet', idle: 'a-quiet', stale: 'a-miss', nodata: 'a-miss' };
const TFS: { tf: string; sec: number; limit: number; label: string }[] = [{ tf: '15m', sec: 900, limit: 160, label: '15분·40h' }, { tf: '1h', sec: 3600, limit: 168, label: '1시간·7일' }, { tf: '4h', sec: 14400, limit: 180, label: '4시간·30일' }];
const PAGE = 60;
const fmtUsd = (v: number | null | undefined) => !isNum(v) ? '—' : v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(0)}K` : `$${v.toFixed(0)}`;
/* 반올림해 0 이 되는 값은 부호 없이 0 — "-0.0%" 를 빨갛게 그리지 않는다. */
const fmtPct = (v: number | null | undefined, d = 1) => !isNum(v) ? '—' : Number(v.toFixed(d)) === 0 ? `${(0).toFixed(d)}%` : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`;
const fmtPx = (v: number | null | undefined) => !isNum(v) ? '—' : v >= 100 ? v.toFixed(1) : v >= 1 ? v.toFixed(3) : v >= 0.01 ? v.toFixed(4) : v.toPrecision(3);
const tone = (v: number | null | undefined) => (!isNum(v) || v === 0 ? '' : v > 0 ? 'up' : 'dn');
const mtimeKst = (v: unknown) => { const s = toSec(v); return s == null ? '시각 모름' : `${kst(s, true)} KST`; };
const ago = (v: unknown, now: number) => { const s = toSec(v); return s == null ? '' : ageLabel(now - s); };

function Empty({ why, next, acts }: { why: string; next: string; acts: { label: string; on: () => void }[] }) {
  return (
    <div className="cv-empty" role="status">
      <b>{why}</b>
      <span>{next}</span>
      {acts.length ? <div className="cv-empty-acts">{acts.map((a) => <button type="button" key={a.label} className="cv-more" onClick={a.on}>{a.label}</button>)}</div> : null}
    </div>
  );
}
function ActChip({ code, title }: { code: ActCode; title?: string }) {
  return <span className={`cr-act ${ACLS[code] || 'a-miss'}`} title={title}>{ACT_LABEL[code] || code}</span>;
}
function Badge({ b, sm }: { b: string; sm?: boolean }) { return <span className={`cr-badge ${sm ? 'sm' : ''} ${BCLS[b] || ''}`}>{b}</span>; }

/* ───────── 화면 ───────── */
export default function CrimeRadar() {
  const { data: d, err, age, tries } = useFeedAt<Radar>('/api/crime/radar', 30000);
  const [view, setView] = useState<'now' | 'all'>('now');
  const [chip, setChip] = useState<string>('전체');
  const [bgChip, setBgChip] = useState<string>('전체');
  const [q, setQ] = useState('');
  const [hideEst, setHideEst] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [dtab, setDtab] = useState<DTab>('chart');
  const [limit, setLimit] = useState(PAGE);
  const [showMoved, setShowMoved] = useState(false);
  const [showRest, setShowRest] = useState(false);
  const deep = useRef(false);

  /* ?sym=&dtab= 딥링크 — 마운트 시 한 번(원본과 같은 규약). */
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const s = normSym(sp.get('sym'));
    if (s) { setSel(s); deep.current = true; setView('all'); }
    setDtab(pickDtab(sp.get('dtab')));
  }, []);
  const syncUrl = (sym: string | null, tab: DTab) => {
    try {
      const u = new URL(window.location.href);
      if (sym) u.searchParams.set('sym', sym); else u.searchParams.delete('sym');
      if (sym && tab !== 'chart') u.searchParams.set('dtab', tab); else u.searchParams.delete('dtab');
      window.history.replaceState(null, '', u.toString());
    } catch { /* 주소를 못 바꿔도 화면은 바뀐다 */ }
  };
  /** 선택 판이 보이게 — 목록은 안쪽 스크롤러가 없으니(한 스크롤) 판이 화면 밖이면 판 머리로 옮긴다(붙박이 머리 높이는 CSS scroll-margin). */
  const showPanel = () => requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>('.cv-sel');
    if (!el) return;
    const r = el.getBoundingClientRect();
    if ((r.top < 0 || r.top > window.innerHeight * 0.5) && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start' });
  });
  const pickSym = (sym: string) => { setSel(sym); syncUrl(sym, dtab); showPanel(); };
  const pickTab = (t: DTab) => { setDtab(t); syncUrl(sel, t); };

  const byAct = (a: Row, b: Row) => a.act_rank - b.act_rank || b.act_strength - a.act_strength || a.sym.localeCompare(b.sym);
  /* 활동 점수 — 행마다 한 번(보드 신선도·보드 시각은 전 행 공통). API 는 그대로, 화면에서 같은 행 값으로 계산한다. */
  const boardStale = !!d && isNum(d.freshness.board_age_s) && d.freshness.board_age_s > d.freshness.stale_after_s;
  const boardAsof = (d?.sources_mtime?.smallcap_kst as string | undefined) ?? null;
  const scores = useMemo(() => {
    const m = new Map<string, Score>();
    for (const r of d?.rows || []) m.set(r.sym, scoreRow(r, { stale: boardStale, boardAsof, params: d?.freshness.params }));
    return m;
  }, [d, boardStale, boardAsof]);
  const scoreOf = (sym: string): Score => scores.get(sym) || scoreRow(null, { stale: boardStale, boardAsof });
  const sc = (r: Row) => scoreOf(r.sym);
  const es = (r: Row) => earlyScore(sc(r));
  const order = (list: Row[]) => rankEarly(list, es, byAct);
  const inChip = (r: Row) => chip === '전체' || (chip === 'miss' ? MISS_CODES.includes(r.act_code) : !!DIR_CHIPS.find((g) => g.id === chip)?.codes.includes(r.act_code));
  const rows = useMemo(() => {
    const ql = q.trim().toUpperCase();
    return order((d?.rows || []).filter(inChip).filter((r) => bgChip === '전체' || r.badge === bgChip).filter((r) => !ql || r.sym.includes(ql)).filter((r) => !hideEst || r.operator_grade !== '추정'));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, chip, bgChip, q, hideEst, scores]);
  const live = useMemo(() => {
    const ql = q.trim().toUpperCase();
    return order((d?.rows || []).filter((r) => r.act_actionable && (!ql || r.sym.includes(ql))).filter(inChip));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, chip, q, scores]);
  useEffect(() => { setLimit(PAGE); setShowRest(false); }, [chip, bgChip, q, hideEst, view]);
  /* '지금 볼 것' = 이미 튄 것(movedWhy)을 뺀 나머지를 초기 신호 점수순으로 — 신뢰 낮음이 아닌 상위 8. 그 밖은 '나머지 N개'로 접는다(2개 이하 남으면 접지 않음).
   * 이미 튄 것은 따로 접힌 칸으로 간다(owner 12/07 "이미 급등한건 머하러 띄움"). */
  const listBoth = view === 'now' ? live : rows;
  const listAll = listBoth.filter((r) => !movedWhy(r));
  const movedList = listBoth.filter((r) => !!movedWhy(r));
  const topN = (xs: Row[]) => { let k = 0; for (const r of xs) { const x = es(r); if (x.score == null || x.conf === 'low') break; k++; if (k >= SCORE_TH.TOPN) break; } return k; };
  /* 상세 판정용 '지금 볼 것' 집합 — 보기와 무관하게 지금 활동 목록(이미 튄 것 제외)의 초기 신호 상위. */
  const liveFresh = live.filter((r) => !movedWhy(r));
  const topSet = new Set(liveFresh.slice(0, topN(liveFresh)).map((r) => r.sym));
  const nTop = topN(listAll);
  const collapsible = nTop > 0 && listAll.length > nTop + 2;
  const collapsed = collapsible && !showRest;
  /* 딥링크 행이 보이도록: 접힘 풀고 페이지 늘리고 스크롤 */
  useEffect(() => {
    if (!sel || !d || !deep.current) return;
    const mi = movedList.findIndex((r) => r.sym === sel);
    if (mi >= 0 && !showMoved) { setShowMoved(true); return; }
    const i = listAll.findIndex((r) => r.sym === sel);
    if (i >= nTop && collapsed) { setShowRest(true); return; }
    if (i >= limit) { setLimit(Math.ceil((i + 1) / PAGE) * PAGE); return; }
    deep.current = false;
    showPanel(); // 딥링크: 행은 목록에 켜져 있고, 보이는 건 근거 판이어야 한다
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, d, rows, limit, collapsed, showMoved, movedList.length]);

  const head = (a: ReactNode) => (
    <Head name="크라임 레이더" kicker="CRIME RADAR" age={a} question={<b>지금 실제로 움직이는 종목은 어디인가? 그 근거(봉·체결·대금·OI·사건 시각)는 얼마나 최신이고, 어디까지 측정됐나?</b>} />
  );
  if (!d) {
    return <Shell on="/crime">{head(<Age sec={null} />)}{err ? <Failed what="크라임 레이더(/api/crime/radar)" error={err} /> : <Waiting what="crime/radar" tries={tries} err={err} />}</Shell>;
  }
  const row = sel ? d.rows.find((r) => r.sym === sel) || null : null;
  const bAge = d.freshness.board_age_s;
  const stale = isNum(bAge) && bAge > d.freshness.stale_after_s;
  const ac = d.act_counts;
  const unmeasured = (ac.nodata || 0) + (ac.stale || 0);
  const list = listAll;
  const shown = collapsed ? list.slice(0, nTop) : list.slice(0, limit);

  return (
    <Shell on="/crime">
      {head(null)}
      <div className="cr-radar cv">
        <StatusLine d={d} stale={stale} respAge={age} />
        <Records d={d} sel={sel} pickSym={pickSym} scoreOf={scoreOf} stale={stale} />
        <div className="cr-bar cv-bar">
          <div className="cr-views" role="tablist" aria-label="보기">
            <button role="tab" aria-selected={view === 'now'} className={view === 'now' ? 'on' : ''} onClick={() => setView('now')}>지금 볼 것 <b>{liveFresh.length}</b></button>
            <button role="tab" aria-selected={view === 'all'} className={view === 'all' ? 'on' : ''} onClick={() => setView('all')}>전체 {d.n}종</button>
          </div>
          <div className="cr-chips" role="group" aria-label="움직임 방향">
            <button className={`cr-chip ${chip === '전체' ? 'on' : ''}`} onClick={() => setChip('전체')}>전체</button>
            {DIR_CHIPS.map((g) => {
              const n = (view === 'now' ? d.rows.filter((r) => r.act_actionable) : d.rows).filter((r) => g.codes.includes(r.act_code)).length;
              return n > 0 || chip === g.id ? <button key={g.id} className={`cr-chip ${g.id === 'up' ? 'a-up' : g.id === 'dn' ? 'a-dn' : 'a-mix'} ${chip === g.id ? 'on' : ''}`} onClick={() => setChip(g.id)}>{g.label} <b>{n}</b></button> : null;
            })}
            {view === 'all' && (unmeasured > 0 || chip === 'miss') ? <button type="button" className={`cr-chip a-miss ${chip === 'miss' ? 'on' : ''}`} title="측정 못 한 종목 — 정상/조용이 아님" onClick={() => setChip('miss')}>측정 못 함 <b>{unmeasured}</b></button> : null}
          </div>
          <input className="cr-search" placeholder="심볼 검색" value={q} onChange={(e) => setQ(e.target.value)} aria-label="심볼 검색" />
          <a className="cr-leg" href="/crime?legacy=1">옛 화면</a>
        </div>
        <div className={`cr-grid cv-layout${sel ? '' : ' solo'}`}>
          <section className="cr-p cv-list" aria-label="종목 목록">
            <div className="cv-scorebar" aria-label="정렬 기준">
              {nTop > 0 ? <b className="cv-topl">지금 볼 것 <i>{nTop}</i></b> : <b className="cv-topl dim">지금 볼 것 없음</b>}
              <span className="cr-sub">가격이 오르기 전에 거래대금·미결제약정이 먼저 쌓이는 순서</span>
              <span className="cv-info" tabIndex={0} role="note" aria-label="순서 읽는 법" title={`초기 신호 점수 0–100 = 거래대금·미결제약정·체결 쏠림·펀딩이 평소의 몇 배인가(가격 반응은 뺐다). 승률 아님. 이미 튄 것(15분 +${MOVED_TH.M15}% · 1시간 +${MOVED_TH.H1}% · 4시간 +${MOVED_TH.H4}% · 하루 +${MOVED_TH.H24}% 중 하나)은 맨 아래 접힌 칸으로 뺐다.`}>ⓘ</span>
            </div>
            {view === 'all' ? (
              <details className="cr-subbar cv-bgf">
                <summary className="cr-sub">배경 라벨로 거르기(활동 아님){bgChip !== '전체' || hideEst ? ' · 적용 중' : ''}</summary>
                {['전체', ...BADGES].map((b) => <button key={b} className={`cr-chip sm ${BCLS[b] || ''} ${bgChip === b ? 'on' : ''}`} onClick={() => setBgChip(b)}>{b} <b>{b === '전체' ? d.n : d.counts[b] || 0}</b></button>)}
                <label className="cr-tog"><input type="checkbox" checked={hideEst} onChange={(e) => setHideEst(e.target.checked)} /> 추정 숨김</label>
              </details>
            ) : null}
            {!list.length ? (
              <Empty why={view === 'now' ? (stale ? `보드 자료가 오래돼(${isNum(bAge) ? ageLabel(bAge) : '시각 미상'}) 판독하지 않았다 — 판단 보류` : d.coverage.measured === 0 ? '측정된 종목이 없다 — 판단 보류' : movedList.length ? `막 움직이기 시작한 종목 없음 — 이미 튄 ${movedList.length}종은 아래 접힌 칸` : `기준을 넘은 종목 없음 — 측정된 ${d.coverage.measured}종 모두 기준 미달`) : '조건에 맞는 종목 없음'}
                next={view === 'now' ? (stale || d.coverage.measured === 0 ? '30초마다 다시 확인한다. 보드가 들어오면 이 자리에 바로 뜬다.' : '30초마다 다시 확인한다.') : '거르기를 풀거나 검색어를 지워 보세요.'}
                acts={view === 'now' ? [{ label: `전체 ${d.n}종 보기`, on: () => setView('all') }, ...(unmeasured > 0 ? [{ label: `측정 못 한 ${unmeasured}종 보기`, on: () => { setView('all'); setChip('miss'); } }] : [])]
                  : [{ label: '거르기 풀기', on: () => { setChip('전체'); setBgChip('전체'); setQ(''); setHideEst(false); } }]} />
            ) : (
              <table className="cv-tbl">
                <thead>
                  <tr><th className="c-n">#</th><th className="c-sym">종목</th><th className="c-act">지금 상태</th><th className="scth" title="초기 신호 점수 0–100 — 거래대금·미결제약정·체결·펀딩이 평소의 몇 배인가(가격 반응은 뺌). 승률·기대수익 아님">초기 신호</th><th className="c-why">이유</th></tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => { const s = es(r); return (
                    <tr key={r.sym} id={`cr-row-${r.sym}`} className={`${sel === r.sym ? 'sel' : ''} ${r.act_measured ? '' : 'unm'}`} onClick={() => pickSym(r.sym)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') pickSym(r.sym); }}>
                      <td className="c-n">{i + 1}</td>
                      <td className="sym" title={r.sym}>{r.sym}</td>
                      <td className="c-act"><ActChip code={r.act_code} title={r.act_reasons.join(' · ')} /></td>
                      <td className="sct"><ScoreCell s={s} compact /></td>
                      <td className="c-why" title={s.score != null ? s.reason : sc(r).reason}>{s.score != null ? s.reason : whyLine(sc(r))}</td>
                    </tr>
                  ); })}
                </tbody>
              </table>
            )}
            <div className="cr-foot cv-foot">
              <span title="순서: 초기 신호 점수(가격 반응 뺀 규칙 세기 0–100, 승률 아님) → 신뢰 낮음 → 점수 없음 · 측정 못 한 행은 흐리게">{shown.length}/{list.length}종 표시</span>
              {collapsed ? <button type="button" className="cv-more cv-rest" onClick={() => setShowRest(true)}>나머지 {list.length - nTop}개 펼치기</button>
                : collapsible ? <button type="button" className="cv-more" onClick={() => { setShowRest(false); setLimit(PAGE); }}>지금 볼 것 {nTop}개만</button> : null}
              {!collapsed && list.length > limit ? <button type="button" className="cv-more" onClick={() => setLimit(limit + PAGE)}>더 보기 (+{Math.min(PAGE, list.length - limit)})</button> : null}
            </div>
            {movedList.length ? (
              <div className="cv-moved">
                <button type="button" className="cv-more cv-movedbtn" aria-expanded={showMoved} onClick={() => setShowMoved(!showMoved)}>이미 튄 것 {movedList.length}종 {showMoved ? '접기' : '펼치기'}</button>
                <span className="cr-sub"> 이미 올라서 지금 따라 사는 자리가 아니다</span>
                {showMoved ? (
                  <table className="cv-tbl cv-tbl-moved">
                    <tbody>
                      {movedList.map((r) => (
                        <tr key={r.sym} id={`cr-row-${r.sym}`} className={sel === r.sym ? 'sel' : ''} onClick={() => pickSym(r.sym)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') pickSym(r.sym); }}>
                          <td className="sym" title={r.sym}>{r.sym}</td>
                          <td className="c-act"><ActChip code={r.act_code} title={r.act_reasons.join(' · ')} /></td>
                          <td className="c-why"><b className="up">{movedWhy(r)}</b> 이미 오름</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
              </div>
            ) : null}
          </section>
          {sel ? (
            <section className="cr-symp cv-sel" aria-label="선택 종목">
              <SymPanel key={sel} sym={sel} row={row} d={d} dtab={dtab} setDtab={pickTab} boardAge={bAge} stale={stale} score={scoreOf(sel)} top={topSet.has(sel)} />
            </section>
          ) : null}
        </div>
        <ReverseBook sel={sel} pickSym={pickSym} />
      </div>
    </Shell>
  );
}

/* ───────── 상태 한 줄 + 자세히(출처 시각·측정 범위·읽는 법) ─────────
   화면 맨 위에는 판정 한 줄만 둔다. 출처 시각 6개·측정 범위·방법론은 '자세히' 서랍 — 숨기지 않고 한 번 누르면 다 보인다. */
const agoShort = (sec: number | null | undefined) => (isNum(sec) ? ageLabel(sec).replace(/\s*전$/, '') : '시각 미상');
export function statusText(d: Radar, stale: boolean): { tone: 'bad' | 'ok'; verdict: string; note: string } {
  const bAge = d.freshness.board_age_s;
  if (stale) return { tone: 'bad', verdict: `보드 ${agoShort(bAge)} 지연 · 판단 보류`, note: '조용한 게 아니라 못 읽은 것' };
  if (d.coverage.measured === 0) return { tone: 'bad', verdict: '측정된 종목 없음 · 판단 보류', note: '조용한 게 아니라 못 읽은 것' };
  return { tone: 'ok', verdict: `보드 ${isNum(bAge) ? ageLabel(bAge) : '시각 미상'} · ${d.coverage.measured}/${d.coverage.universe}종 측정`, note: '' };
}
function StatusLine({ d, stale, respAge }: { d: Radar; stale: boolean; respAge: number | null }) {
  const [open, setOpen] = useState(false);
  const st = statusText(d, stale);
  return (
    <section className={`cv-status ${st.tone}`} aria-label="자료 상태">
      <div className="cv-status-row">
        <i className="cv-status-dot" aria-hidden="true" />
        <b className="cv-status-v" role="status">{st.verdict}</b>
        {st.note ? <span className="cv-status-n">{st.note}</span> : null}
        <button type="button" className="cv-status-more" aria-expanded={open} aria-controls="cv-status-detail" onClick={() => setOpen(!open)}>{open ? '닫기' : '자세히'}</button>
      </div>
      {open ? <FreshDetail d={d} stale={stale} respAge={respAge} /> : null}
    </section>
  );
}
function FreshDetail({ d, stale, respAge }: { d: Radar; stale: boolean; respAge: number | null }) {
  const now = Date.now() / 1000;
  const bAge = d.freshness.board_age_s;
  const m = d.sources_mtime || {};
  const srcs: [string, unknown][] = [['소형캡 보드 (활동 측정)', m.smallcap_kst ?? m.smallcap], ['크라임 보드 (배경 라벨)', m.crime_board_kst ?? m.crime_board], ['우리 신호', d.signal_first?.ts_kst ?? m.signal_first], ['바스켓', m.basket_full], ['연구소 모의', m.lab_entry_zones]];
  const cov: [string, ReactNode][] = [
    ['측정됨', <>{d.coverage.measured}/{d.coverage.universe}종</>], ['자료 오래됨', <>{d.act_counts.stale || 0}종</>], ['데이터부족', <>{d.act_counts.nodata || 0}종</>],
    ['활동 보드 밖 (배경 라벨만)', <>{d.coverage.without_activity_row}종</>], ['체결비율 있음', <>{d.coverage.feature_present.taker_1h ?? 0}종</>], ['OI 있음', <>{d.coverage.feature_present.oi_1h ?? 0}종</>],
  ];
  return (
    <div className="cv-status-detail" id="cv-status-detail">
      <div className="cv-sd-col">
        <h4>출처 시각 (KST)</h4>
        <dl className="cv-sd-dl">
          {srcs.map(([k, v]) => <div key={k}><dt>{k}</dt><dd><span className="mono">{mtimeKst(v)}</span>{ago(v, now) ? <small> {ago(v, now)}</small> : null}</dd></div>)}
          <div><dt>응답 받은 지 (자료 시각과 다름)</dt><dd><span className="mono">{isNum(respAge) ? ageLabel(respAge) : '—'}</span></dd></div>
        </dl>
      </div>
      <div className="cv-sd-col">
        <h4>측정 범위</h4>
        <dl className="cv-sd-dl">{cov.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="mono">{v}</dd></div>)}</dl>
        <p className="cv-sd-p">활동 자료 = 소형캡 보드 {isNum(bAge) ? ageLabel(bAge) : '시각 미상'} 값{m.smallcap_kst ? ` (${m.smallcap_kst} KST)` : ''} · 기준 {Math.round(d.freshness.stale_after_s / 60)}분.{stale ? ' 수집이 늦어 현재 활동으로 판독하지 않는다. "조용함"이 아니다.' : ''}</p>
      </div>
      <div className="cv-sd-col">
        <h4>읽는 법</h4>
        <ul className="cv-sd-ul">
          <li>측정 창: {d.freshness.windows}. 기준은 휴리스틱(분포 관측 기반)이다.</li>
          <li>활동 점수 0–100 = 임계값 대비 배수를 무게(가격 {SCORE_W.price}·대금 {SCORE_W.volume}·OI {SCORE_W.oi}·체결 {SCORE_W.flow}·펀딩 {SCORE_W.fund})로 합친 규칙 세기. 승률·기대수익·추천이 아니다.</li>
          <li>측정 안 된 요소는 0 이 아니라 제외하고, 신뢰 배지로 따로 표시한다.</li>
          <li>체결 우세는 테이커 체결 비율일 뿐, "누가" 샀는지가 아니다.</li>
          <li>우리 쪽 기록은 근거 참조용이지 추천이 아니다. 실행가능 기회 검증 통과 0건. 모의 자리는 가상·미검증.</li>
        </ul>
      </div>
    </div>
  );
}

/* ───────── 우리 쪽 기록 — 추천 아님 ───────── */
function Records({ d, sel, pickSym, scoreOf, stale }: { d: Radar; sel: string | null; pickSym: (s: string) => void; scoreOf: (sym: string) => Score; stale: boolean }) {
  const sf = d.signal_first; const lab = d.lab_entries;
  const [open, setOpen] = useState<'cand' | 'standby' | 'driving' | 'lab'>('cand');
  const [candAll, setCandAll] = useState(false);
  const [openSym, setOpenSym] = useState<string | null>(null);
  /* 우리 신호 가격도 보드에서 온다 — 보드가 늦으면 '이후 가격'은 지연값이라 굵은 0.0% 대신 흐리게 '지연'. */
  const pxLate = stale || (isNum(sf?.board_age_s) && sf!.board_age_s! > d.freshness.stale_after_s);
  /* 우리 신호 먼저 — 초기 신호 점수순(가격 반응 뺀 같은 레이더 행 값), 이미 튄 것은 따로 접고, 위 5개 + 나머지 접힘. 긴 글 사유 대신 한 줄 근거. */
  const rowOf = useMemo(() => new Map((d.rows || []).map((r) => [r.sym, r] as const)), [d]);
  const ES = (sym: string) => earlyScore(scoreOf(sym));
  const movedOfCand = (c: Cand) => movedWhy(rowOf.get(c.sym) ?? { ret_1h: c.ret_1h, ret_24h: c.ret_24h }, c.chg_since_pct);
  const rankedCands = useMemo(() => rankEarly(sf?.candidates || [], (c) => ES(c.sym), (a, b) => (b.first_on_ts || 0) - (a.first_on_ts || 0)), [sf, scoreOf]);
  const cands = rankedCands.filter((c) => !movedOfCand(c));
  const candMoved = rankedCands.filter((c) => !!movedOfCand(c));
  const standAll = sf?.standby || [], driveAll = sf?.driving || [];
  const movedOfRet = (c: { sym: string } & Rets) => movedWhy(rowOf.get(c.sym) ?? c);
  const stand = standAll.filter((c) => !movedOfRet(c)), standMoved = standAll.filter((c) => !!movedOfRet(c));
  const drive = driveAll.filter((c) => !movedOfRet(c)), driveMoved = driveAll.filter((c) => !!movedOfRet(c));
  const [movedOpen, setMovedOpen] = useState(false);
  const CAND_TOP = 5;
  const candTop = Math.min(CAND_TOP, cands.length);
  const candCollapsed = cands.length > candTop + 2 && !candAll;
  const candShown = candCollapsed ? cands.slice(0, candTop) : cands;
  const groups: { id: 'cand' | 'standby' | 'driving' | 'lab'; label: string; n: number }[] = [
    { id: 'cand', label: '우리 신호 먼저', n: cands.length }, { id: 'standby', label: '크라임 대기', n: stand.length }, { id: 'driving', label: '운전 중', n: drive.length }, { id: 'lab', label: '연구소 모의 자리', n: lab?.orphan?.length || 0 },
  ];
  const cls = (s: string) => `cv-rec ${sel === s ? 'sel' : ''}`;
  const movedBox = (items: { sym: string; why: string | null; note: string }[]) => (items.length ? (
    <div className="cv-moved">
      <button type="button" className="cv-more cv-movedbtn" aria-expanded={movedOpen} onClick={() => setMovedOpen(!movedOpen)}>이미 튄 것 {items.length}개 {movedOpen ? '접기' : '펼치기'}</button>
      <span className="cr-sub"> 이미 올라서 지금 따라 사는 자리가 아니다</span>
      {movedOpen ? (
        <ul className="cv-reclist cv-movedlist">
          {items.map((m) => (
            <li key={m.sym} className={`cv-mv ${sel === m.sym ? 'sel' : ''}`} tabIndex={0} onClick={() => pickSym(m.sym)} onKeyDown={(e) => { if (e.key === 'Enter') pickSym(m.sym); }}>
              <span><b className="sym">{m.sym}</b></span><span><b className="up">{m.why}</b> 이미 오름</span><span className="cv-dim">{m.note}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  ) : null);
  const labN = (l?: LabEntry[]) => (l?.length ? <span className="cv-tag lab">모의 {l.length}장</span> : null);
  return (
    <section className="cv-recs" aria-label="우리 쪽 기록 (추천 아님)">
      <div className="cr-sf-h cv-recs-h">
        <b>우리 쪽 기록</b>
        <span className="cr-sub">추천 아님 · 모의 자리는 가상</span>
        <span className="cv-info" tabIndex={0} role="note" aria-label="우리 쪽 기록 설명" title={`우리 신호 ${sf?.ts_kst ? `갱신 ${sf.ts_kst} KST` : '자료 없음'} · 실행가능 기회 검증 통과 0건 · 모의 자리는 가상·미검증 — 근거 참조용이지 추천이 아니다. 누르면 아래에서 차트·사건으로 확인.`}>ⓘ</span>
      </div>
      <div className="cv-recs-tabs" role="tablist" aria-label="기록 종류">
        {groups.map((g) => <button key={g.id} role="tab" aria-selected={open === g.id} className={`${open === g.id ? 'on' : ''} ${g.n ? '' : 'zero'}`} onClick={() => setOpen(g.id)}>{g.label} <b>{g.n}</b></button>)}
      </div>
      <div className="cv-recs-body" role="tabpanel">
        {open === 'cand' ? (!cands.length && !candMoved.length ? <p className="cr-hint">지금은 해당하는 종목이 없다.</p> : (
          <>
            {!cands.length ? <p className="cr-hint">막 켜진 신호는 없다 — 이미 튄 {candMoved.length}개는 아래 접힌 칸</p> : <>
            <div className="cv-cand-h"><b>{candCollapsed ? `상위 ${candShown.length}` : `${candShown.length}개`}</b> <span className="cr-sub">{pxLate ? '보드 지연 — 켜진 시각순 · 점수·가격 판독 안 함' : `초기 신호 점수순(가격 반응 뺀 규칙 세기, 승률 아님)${candCollapsed ? ` · 전체 ${cands.length}개` : ''}`}</span></div>
            <ol className="cv-rank" aria-label="우리 신호 순위">
              <li className="cv-rk head" aria-hidden="true"><span>#</span><span>종목</span><span>시그널</span><span>시각</span><span className="cv-px">이후 가격</span><span>근거</span></li>
              {candShown.map((c, i) => { const s = scoreOf(c.sym); const se = ES(c.sym); const ex = openSym === c.sym; const why = c.reasons?.length ? c.reasons : []; return (
                <li key={c.sym} className={`cv-rk ${sel === c.sym ? 'sel' : ''} ${ex ? 'ex' : ''}`} tabIndex={0} onClick={() => pickSym(c.sym)} onKeyDown={(e) => { if (e.key === 'Enter') pickSym(c.sym); }}>
                  <span className="cv-rk-n">{i + 1}</span>
                  <span className="cv-rk-sym"><b className="sym">{c.sym}</b>{c.channel_mentioned ? <span className="cv-tag ch" title={`채널 언급 ${c.channel_kst || ''}`}>채널</span> : null}{labN(c.lab)}</span>
                  <span className="cv-rk-sig">{(c.kind_labels || []).join(' · ') || '—'}{c.act_label ? <small className="cv-dim"> · 지금 {c.act_label}</small> : null}</span>
                  <span className="cv-rk-t mono" title={c.first_on_kst ? `처음 켜진 시각 ${c.first_on_kst} KST` : undefined}>{c.first_on_kst ? c.first_on_kst.slice(5, 16) : '모름'}</span>
                  <span className="cv-px">{pxLate ? <b className="late" title="보드가 늦어 지금 가격을 판독하지 않았다 — 지연값은 근거 더보기에">지연</b> : <><b className={isNum(c.chg_since_pct) && Number(c.chg_since_pct.toFixed(1)) !== 0 ? tone(c.chg_since_pct) : ''}>{fmtPct(c.chg_since_pct)}</b>{isNum(c.px_at_on) ? <small className="cv-dim">{fmtPx(c.px_at_on)} → {fmtPx(c.px_now)}</small> : null}</>}</span>
                  <span className="cv-rk-why">
                    {se.score != null ? <ScoreCell s={se} compact /> : null}
                    <small className="cv-line1" title={why.length ? `켜질 때 사유: ${why.join(' · ')}` : s.reason}>{se.score != null ? se.reason : why[0] ? `켜질 때 ${why[0]}` : '—'}</small>
                    <button type="button" className="cv-rk-more" aria-expanded={ex} onClick={(e) => { e.stopPropagation(); setOpenSym(ex ? null : c.sym); }}>{ex ? '접기' : '근거 더보기'}</button>
                  </span>
                  {ex ? (
                    <div className="cv-rk-ex" onClick={(e) => e.stopPropagation()}>
                      <dl>
                        <div><dt>켜질 때 사유</dt><dd>{why.length ? why.join(' · ') : '기록 없음'}</dd></div>
                        <div><dt>처음 켜진 시각</dt><dd className="mono">{c.first_on_kst ? `${c.first_on_kst} KST` : '모름'}</dd></div>
                        <div><dt>켜진 가격 → 지금</dt><dd className="mono">{fmtPx(c.px_at_on)} → {fmtPx(c.px_now)} ({fmtPct(c.chg_since_pct)}){pxLate ? ' · 보드 지연값' : ''}</dd></div>
                        <div><dt>1h / 24h · 대금× · OI 1h</dt><dd className="mono">{fmtPct(c.ret_1h)} / {fmtPct(c.ret_24h)} · {fmtX(c.vol_x)} · {fmtPct(c.oi_1h)}</dd></div>
                        <div><dt>30일 최대</dt><dd>{isNum(c.drawup_30d_pct) ? `상승 ${fmtPct(c.drawup_30d_pct)}` : '측정 없음'}{isNum(c.vol_max_30d_x) ? ` · 대금 ${fmtX(c.vol_max_30d_x)}` : ''}</dd></div>
                        <div><dt>채널 언급</dt><dd>{c.channel_mentioned ? (c.channel_url ? <a href={c.channel_url} target="_blank" rel="noreferrer">{c.channel_kst || '있음'}</a> : c.channel_kst || '있음') : '없음'}</dd></div>
                        {c.lab?.length ? <div><dt>연구소 모의 자리</dt><dd>{c.lab.length}장 · 가상 · 미검증 (종목을 고르면 차트에 표시)</dd></div> : null}
                        {s.score != null ? <div><dt>활동 점수</dt><dd>{fmtScore(s)}/100 · {CONF_LABEL[s.conf]} · 규칙 세기, 승률 아님</dd></div> : <div><dt>활동 점수</dt><dd>{s.unscorable || '점수 없음'}</dd></div>}
                      </dl>
                    </div>
                  ) : null}
                </li>
              ); })}
            </ol>
            {candTop > 0 && cands.length > candTop + 2 ? <button type="button" className="cv-more cv-rest" onClick={() => setCandAll(!candAll)}>{candCollapsed ? `신호 나머지 ${cands.length - candTop}개 펼치기` : `신호 상위 ${candTop}개만`}</button> : null}
            </>}
            {movedBox(candMoved.map((c) => ({ sym: c.sym, why: movedOfCand(c), note: `켜진 ${c.first_on_kst ? c.first_on_kst.slice(5, 16) : '모름'} · ${(c.kind_labels || []).join(' · ') || '—'}` })))}
          </>
        )) : open === 'standby' ? (!stand.length && !standMoved.length ? <p className="cr-hint">지금은 해당하는 종목이 없다.</p> : (
          <>
          {!stand.length ? <p className="cr-hint">막 대기에 든 종목은 없다 — 이미 튄 {standMoved.length}개는 아래 접힌 칸</p> : <ul className="cv-reclist">
            <li className="cv-rec head"><span>심볼</span><span>채널 최근 언급(KST)</span><span>왜 대기</span><span>4h / 24h</span><span>30일 최대</span></li>
            {stand.map((c) => (
              <li key={c.sym} className={cls(c.sym)} tabIndex={0} onClick={() => pickSym(c.sym)} onKeyDown={(e) => { if (e.key === 'Enter') pickSym(c.sym); }}>
                <span><b className="sym">{c.sym}</b>{labN(c.lab)}</span>
                <span>{c.channel_url ? <a href={c.channel_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{c.channel_kst || '모름'}</a> : c.channel_kst || '모름'}{c.channel_n ? <small className="cv-dim"> · {c.channel_n}번</small> : null}</span>
                <span>채널에 올랐고 30일 안 큰 운전 흔적 없음</span>
                <span><span className={tone(c.ret_4h)}>{fmtPct(c.ret_4h)}</span> / <span className={tone(c.ret_24h)}>{fmtPct(c.ret_24h)}</span></span>
                <span>{isNum(c.drawup_30d_pct) ? `상승 ${fmtPct(c.drawup_30d_pct)}` : <span className="cr-na">측정 없음</span>}{isNum(c.vol_max_30d_x) ? ` · 대금 ${fmtX(c.vol_max_30d_x)}` : ''}</span>
              </li>
            ))}
          </ul>}
          {movedBox(standMoved.map((c) => ({ sym: c.sym, why: movedOfRet(c), note: `4h ${fmtPct(c.ret_4h)} · 하루 ${fmtPct(c.ret_24h)}` })))}
          </>
        )) : open === 'driving' ? (!drive.length && !driveMoved.length ? <p className="cr-hint">지금은 운전 중으로 보이는 종목이 없다.</p> : (
          <>
          {!drive.length ? <p className="cr-hint">막 운전이 시작된 종목은 없다 — 이미 튄 {driveMoved.length}개는 아래 접힌 칸</p> : <ul className="cv-reclist">
            <li className="cv-rec head"><span>심볼</span><span>근거(측정값)</span><span>1h / 4h / 24h</span><span>2주 고저 추정 (검증 아님)</span><span>채널 언급</span></li>
            {drive.map((c) => (
              <li key={c.sym} className={cls(c.sym)} tabIndex={0} onClick={() => pickSym(c.sym)} onKeyDown={(e) => { if (e.key === 'Enter') pickSym(c.sym); }}>
                <span><b className="sym">{c.sym}</b><span className="cr-act a-up">운전 중</span>{labN(c.lab)}</span>
                <span>{(c.why || []).join(' · ') || c.reason || '—'}</span>
                <span><span className={tone(c.ret_1h)}>{fmtPct(c.ret_1h)}</span> / <span className={tone(c.ret_4h)}>{fmtPct(c.ret_4h)}</span> / <span className={tone(c.ret_24h)}>{fmtPct(c.ret_24h)}</span></span>
                <span>고점 {fmtPx(c.target1)} · {fmtPx(c.target2)} · 저점 {fmtPx(c.invalid_below)} <small className="cv-dim">(최근 2주 고저, 목표/손절 아님)</small></span>
                <span>{c.channel_url ? <a href={c.channel_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{c.channel_kst || '있음'}</a> : c.channel_kst || '없음'}</span>
              </li>
            ))}
          </ul>}
          {movedBox(driveMoved.map((c) => ({ sym: c.sym, why: movedOfRet(c), note: `1h ${fmtPct(c.ret_1h)} · 4h ${fmtPct(c.ret_4h)} · 하루 ${fmtPct(c.ret_24h)}` })))}
          </>
        )) : (!lab?.orphan?.length ? <p className="cr-hint">겹치지 않는 모의 자리가 없다.{lab ? ` (보이는 ${lab.n_visible} · 기한지남 ${lab.n_hidden_expired} · 실거래아님 ${lab.n_hidden_nonpaper})` : ''}</p> : (
          <ul className="cv-reclist">
            <li className="cv-rec head"><span>심볼</span><span>기록 시각(KST)</span><span>모의 자리(가상)</span><span>유효 기한(KST)</span><span>상태</span></li>
            {lab.orphan.map((e) => (
              <li key={e.id} className={cls(e.base)} tabIndex={0} onClick={() => pickSym(e.base)} onKeyDown={(ev) => { if (ev.key === 'Enter') pickSym(e.base); }}>
                <span><b className="sym">{e.base}</b><small className="cv-dim"> {e.venue_ko}</small></span>
                <span>{e.ts_kst ? kst(toSec(e.ts_kst), true) : '모름'}</span>
                <span>{e.side_ko} {fmtPx(e.entry_lo)}~{fmtPx(e.entry_hi)} · 손절 {fmtPx(e.stop)} · 목표 {fmtPx(e.tp1)}/{fmtPx(e.tp2)}</span>
                <span>{e.valid_until_kst ? kst(toSec(e.valid_until_kst), true) : '—'}</span>
                <span><span className="cv-tag lab">가상 · 미검증</span> <small className="cv-dim">{e.source || ''}</small></span>
              </li>
            ))}
          </ul>
        ))}
      </div>
    </section>
  );
}

/* ───────── 선택 종목 ───────── */
function SymPanel({ sym, row, d, dtab, setDtab, boardAge, stale, score, top }: { sym: string; row: Row | null; d: Radar; dtab: DTab; setDtab: (t: DTab) => void; boardAge: number | null; stale: boolean; score: Score; top: boolean }) {
  const f = useFeedAt<Radar>(`/api/crime/radar?sym=${sym}`, 60000);
  const dt = f.data?.detail;
  const sc = useFeedAt<any>(`/api/smallcap/${encodeURIComponent(sym)}`, 120000);
  const bk = useFeedAt<any>('/api/basket', 120000);
  const [tfi, setTfi] = useState(1);
  const tf = TFS[tfi]!;
  const ch = useFeedAt<ChartResp>(`/api/obs/chart?sym=${encodeURIComponent(sym)}&tf=${tf.tf}&limit=${tf.limit}`, 60000);
  const [focus, setFocus] = useState<Focus>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent) => {
    const tabs = DTABS as readonly DTab[];
    const i = tabs.indexOf(dtab);
    const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
    if (n == null) return;
    e.preventDefault();
    const t = tabs[(n + tabs.length) % tabs.length]!;
    setDtab(t);
    requestAnimationFrame(() => tabsRef.current?.querySelector<HTMLElement>(`[data-t="${t}"]`)?.focus());
  };

  const cand = d.signal_first?.candidates?.find((c) => c.sym === sym) || null;
  const labs = [...(d.lab_entries?.orphan || []).filter((e) => e.base === sym), ...(cand?.lab || []), ...((d.signal_first?.standby || []).find((c) => c.sym === sym)?.lab || []), ...((d.signal_first?.driving || []).find((c) => c.sym === sym)?.lab || [])];
  const chart = ch.data;
  const candles: Candle[] = chart?.ok && Array.isArray(chart.candles) ? chart.candles : [];
  const tfSec = isNum(chart?.tf_sec) ? chart!.tf_sec! : tf.sec;
  const episodes = useMemo(() => (bk.data?.coins || []).find((c: any) => (c.sym || c.symbol) === sym)?.episodes || [], [bk.data, sym]);
  const { marks, dropped } = useMemo(() => collectMarks({
    signal: cand, smallEvents: sc.data?.detail?.events, smallMarkers: sc.data?.markers, chartEvents: chart?.events, episodes,
    alerts: (dt?.alerts || []).filter((a: any) => a && a.sent !== undefined), flows: dt?.flows_24h?.status === 'ok' ? dt.flows_24h.top_to_cex : null, lab: labs,
  }), [cand, sc.data, chart?.events, episodes, dt, labs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const venueLabel = chart?.ok && chart.candles?.length ? `${chart.venue || '?'} ${chart.symbol || ''} · ${chart.via === 'board' ? '보드 15종 봉' : '공개 선물 봉(폴백)'}` : '봉 없음';

  return (
    <>
      <div className="cr-p cr-symh cv-symh">
        <div className="cr-ph">
          <h3>{sym}</h3>
          <span className="cr-sub" title={[row?.tier, row?.perp, row?.listed?.join(',')].filter(Boolean).join(' · ') || undefined}>{row?.chain ? chainKo(row.chain) : ''}</span>
        </div>
        {row ? <LookHead s={score} top={top} r={row} /> : <p className="cr-warn">'{sym}' 은(는) 레이더 목록({d.n}종)에 없는 종목이에요. 공개 차트·청산 기록만 보여 줍니다.</p>}
        <div className="cv-tfbar">
          <span className="cr-sub">가격 차트 · 점은 기록된 사건</span>
          <div role="group" aria-label="봉 간격">{TFS.map((t, i) => <button key={t.tf} type="button" className={`cv-tf ${i === tfi ? 'on' : ''}`} aria-pressed={i === tfi} onClick={() => { setTfi(i); setFocus(null); }}>{t.label}</button>)}</div>
        </div>
        {ch.err && !chart ? <p className="cv-nochart" title={ch.err}>차트를 받지 못했어요. 잠시 뒤 다시 시도합니다.</p>
          : !chart ? <p className="cr-hint">차트 받는 중…</p>
          : chart.ok === false ? <p className="cv-nochart" title={chart.error || undefined}>차트 자료 없음</p>
          : chart.unsupported ? <p className="cv-nochart" title={chart.unsupported.reason}>이 종목은 공개 차트가 없어요{chart.unsupported.alt?.length ? <> · 직접 보기 {chart.unsupported.alt.map((a) => <a key={a.href} href={a.href} target="_blank" rel="noreferrer">{a.label}</a>)}</> : null}</p>
          : !candles.length ? <p className="cv-nochart">차트 자료 없음</p>
          : <EvidenceChart sym={sym} candles={candles} tfSec={tfSec} tfLabel={chart.tf || tf.tf} oi={chart.oi || []} marks={marks} focus={focus} onFocus={setFocus} venueLabel={venueLabel} />}
        <MarkList marks={marks} dropped={dropped} candles={candles} tfSec={tfSec} focus={focus} setFocus={setFocus} px={row?.px ?? null} loading={{ small: !sc.data && !sc.err, basket: !bk.data && !bk.err, detail: !dt && !f.err }} errs={{ small: sc.err, basket: bk.err, detail: f.err }} />
        {row ? (
          <details className="cv-why-fold">
            <summary>근거 자세히 <span className="cr-sub">자료 품질 · 점수 계산 · 요소별 판정 · 보유 배경</span></summary>
            <QualityLine r={row} boardAge={boardAge} stale={stale} />
            <ScorePanel s={score} />
            <EvidencePanel r={row} params={{ ...(ACT_PARAMS as Params), ...(d.freshness.params || {}) } as Params} dt={dt} />
            {chart?.errors?.length ? <p className="cr-sub">봉 출처 메모: {chart.errors.join(' · ')}</p> : null}
          </details>
        ) : null}
        <div className="cr-tabs" role="tablist" aria-label="선택 종목 탭" ref={tabsRef} onKeyDown={onKey}>
          {(DTABS as readonly DTab[]).map((t) => (
            <button key={t} id={`cr-tab-${t}`} data-t={t} role="tab" aria-selected={dtab === t} aria-controls="cr-tabpanel" tabIndex={dtab === t ? 0 : -1} className={dtab === t ? 'on' : ''} onClick={() => setDtab(t)}>{DTAB_LABEL[t]}</button>
          ))}
        </div>
      </div>
      <div id="cr-tabpanel" role="tabpanel" aria-labelledby={`cr-tab-${dtab}`} className="cr-tp">
        {dtab === 'chart' ? (
          <>
            {chart?.unsupported ? null : <section className="cr-p cr-chart" aria-label="차트"><ChartPane sym={sym} /></section>}
            <section className="cr-p cr-liq" aria-label="실시간 청산"><LiqPane sym={sym} /></section>
          </>
        ) : dtab === 'book' ? <section className="cr-p" aria-label="호가·체결"><BookTab sym={sym} depth={dt?.small ?? null} /></section>
          : dtab === 'turn' ? <section className="cr-p" aria-label="전환점·이벤트"><TurnTab sym={sym} /></section>
          : dtab === 'wallet' ? <section className="cr-p cr-detail" aria-label="지갑·MM"><DetailPane sym={sym} row={row} part="wallet" dt={dt} err={f.err} /></section>
          : <section className="cr-p cr-detail" aria-label="알림·규칙"><DetailPane sym={sym} row={row} part="alert" dt={dt} err={f.err} /></section>}
      </div>
    </>
  );
}

/* ───────── 활동 점수 — 칸·분해표 ───────── */
const CONF_SHORT: Record<Score['conf'], string> = { high: '높음', mid: '보통', low: '낮음', none: '—' };
/** 목록 한 줄 이유 — 점수 근거 중 가장 센 요소 하나만(나머지는 상세). 점수 없으면 그 사유. */
export function whyLine(s: Score): string {
  if (s.score == null) return s.unscorable ? `판단 보류 · ${s.unscorable}` : '판단 보류';
  return (s.reason.split(' · ')[0] || s.reason).replace(/^가격 반응 /, '가격 ').replace(/^미결제약정 변화 /, '미결제약정 ').replace(/ 기준 ([\d.]+)배$/, ' (기준의 $1배)');
}
/** 상세 맨 위 판정 — '지금 볼 것'(점수 상위) 안이면 볼 만함, 밖이면 우선순위 낮음, 점수 없으면 판단 보류. 목록 머리 숫자와 같은 집합. */
export function lookVerdict(s: Score, top: boolean): { tone: 'hot' | 'calm' | 'na'; label: string } {
  if (s.score == null) return { tone: 'na', label: '판단 보류' };
  if (top) return { tone: 'hot', label: s.conf === 'low' ? '지금 볼 만함 · 거래 얇음' : '지금 볼 만함' };
  return { tone: 'calm', label: '지금은 우선순위 낮음' };
}
/** 점수 칸: 숫자 + 요소별 기여 막대(합 = 점수) + 신뢰. line = 한 줄 근거까지. 점수 없음은 '—' 와 사유(0 아님). */
function ScoreCell({ s, line, compact }: { s: Score; line?: boolean; compact?: boolean }) {
  if (compact) {
    if (s.score == null) return <span className="cv-score none" title={s.reason}><b className="cv-sc-n">—</b></span>;
    const ps = s.comps.filter((c) => c.measured && isNum(c.contrib) && c.contrib > 0);
    return (
      <span className={`cv-score cmp c-${s.conf}`} title={`활동 점수 ${fmtScore(s)}/100 · ${CONF_LABEL[s.conf]} · 규칙 세기, 승률 아님`}>
        <b className="cv-sc-n">{fmtScore(s)}</b>
        <span className="cv-sc-bar" aria-hidden="true">{ps.map((c) => <i key={c.key} className={`k-${c.key}`} style={{ width: `${c.contrib}%` }} />)}</span>
        {s.conf === 'low' ? <em className="cv-conf c-low">신뢰 낮음</em> : null}
      </span>
    );
  }
  if (s.score == null && !line) return <span className="cv-sc-na" title={s.reason}>{/오래됨/.test(s.unscorable || '') ? '판독 안 함' : '점수 없음'}</span>;
  if (s.score == null) return <span className="cv-score none" title={s.reason}><b className="cv-sc-n">—</b><small className="cv-sc-line">{s.unscorable || '점수 없음'}</small></span>;
  const parts = s.comps.filter((c) => c.measured && isNum(c.contrib) && c.contrib > 0);
  return (
    <span className={`cv-score c-${s.conf}`} title={`활동 점수 ${fmtScore(s)}/100 — ${s.reason} · ${CONF_LABEL[s.conf]}(측정 무게 ${s.coverage}%) · 규칙 세기, 승률 아님`}>
      <span className="cv-sc-row">
        <b className="cv-sc-n">{fmtScore(s)}</b>
        <span className="cv-sc-bar" role="img" aria-label={`점수 ${fmtScore(s)}, ${parts.map((c) => `${c.label} ${(c.contrib as number).toFixed(0)}`).join(', ')}`}>
          {parts.map((c) => <i key={c.key} className={`k-${c.key}`} style={{ width: `${c.contrib}%` }} title={`${c.label} ${(c.contrib as number).toFixed(1)}점`} />)}
        </span>
        <em className={`cv-conf c-${s.conf}`} title={`${CONF_LABEL[s.conf]} — 측정된 무게 ${s.coverage}%${s.missing.length ? ` · 미측정 ${s.missing.join(', ')}` : ''}`}>{CONF_SHORT[s.conf]}</em>
      </span>
      {line ? <small className="cv-sc-line">{s.reason}</small> : null}
    </span>
  );
}
const CHAIN_KO: Record<string, string> = { bsc: 'BSC', eth: '이더리움', ethereum: '이더리움', base: 'Base', sol: '솔라나', solana: '솔라나', arb: '아비트럼', arbitrum: '아비트럼' };
const chainKo = (c: string) => CHAIN_KO[c.toLowerCase()] || c;
/** 상세 맨 위 — 지금 볼 만한가 · 점수 · 이유 한 줄 · 24h 흐름. 근거는 아래 '근거 자세히'. */
function LookHead({ s, top, r }: { s: Score; top: boolean; r: Row }) {
  const v = lookVerdict(s, top);
  return (
    <div className={`cv-look t-${v.tone}`} aria-label="지금 볼 만한가">
      <div className="cv-look-top">
        <b className="cv-look-v">{v.label}</b>
        <span className="cv-look-sc">{s.score == null ? '점수 없음' : <><b>{fmtScore(s)}</b><small>/100</small></>}</span>
      </div>
      <p className="cv-look-why">{whyLine(s)}</p>
      <div className="cv-look-meta"><ActChip code={r.act_code} /><span className={tone(r.ret_1h)}>1시간 {fmtPct(r.ret_1h)}</span><span className={tone(r.ret_24h)}>24시간 {fmtPct(r.ret_24h)}</span><span className="cv-look-sp"><Spark sym={r.sym} /></span></div>
    </div>
  );
}
/** 점수 분해표 — 요소 · 원값 · 기준 · 배수 · 세기 · 무게 · 기여점 · 자료 시각 + 빠진 요소 + 신뢰 사유 + 식·검증 요약(접힘). */
function ScorePanel({ s }: { s: Score }) {
  const fx = (v: number | null) => (!isNum(v) ? '—' : v >= 10 ? `${v.toFixed(0)}배` : `${v.toFixed(2)}배`);
  return (
    <div className="cv-scp" id="cv-scp" aria-label="활동 점수 분해">
      <div className="cv-scp-h">
        <b>활동 점수 분해</b> <span className="cv-scp-n">{s.score == null ? '점수 없음' : `${fmtScore(s)} / 100 · ${CONF_LABEL[s.conf]}`}</span>
        <span className="cr-sub">측정된 활동이 기준 대비 얼마나 센가(0–100, 방향 없음). 승률·기대수익·추천·검증된 기회가 아니다. 신뢰는 측정된 무게·거래 두께로 따로 본다.</span>
      </div>
      {s.unscorable ? <p className="cr-warn">점수 없음 — {s.unscorable}. 0 점이 아니라 판단불가다.</p> : null}
      <div className="cv-scp-wrap">
        <table className="cv-scp-t">
          <thead><tr><th>요소 · 원값</th><th>기준(임계값)</th><th className="r">배수</th><th className="r" title="min(1, log2(1+배수)/3): 1배 33% · 3배 67% · 7배↑ 100%">세기</th><th className="r">무게</th><th className="r" title="100 × 무게 × 세기 ÷ 측정된 무게 합. 합 = 점수">기여점</th></tr></thead>
          <tbody>
            {s.comps.map((c) => (
              <tr key={c.key} className={c.measured ? '' : 'na'}>
                <td className="kv"><i className={`cv-sc-dot k-${c.key}`} />{c.label}<span className="raw">{c.measured ? c.raw : <span className="cr-na">{c.why}</span>}</span><small className="asof cv-dim">자료 시각 {c.asof}</small></td>
                <td className="cv-dim">{c.basis}</td>
                <td className="r">{fx(c.ratio)}</td>
                <td className="r">{isNum(c.strength) ? `${Math.round(c.strength * 100)}%` : '—'}</td>
                <td className="r">{c.weight}</td>
                <td className="r">{isNum(c.contrib) ? c.contrib.toFixed(1) : <span className="cr-na">제외</span>}</td>
                              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {s.score != null ? (
        <div className="cv-dim cv-scp-sum">합 <b>{fmtScore(s)}</b> = 100 × Σ(무게 × 세기) ÷ 측정된 무게 <b>{s.coverage}</b>{s.missing.length ? <> · 빠진 요소(분모에서도 제외, 0 아님): <b>{s.missing.join(', ')}</b></> : ' · 다섯 요소 모두 측정'} · <b>{CONF_LABEL[s.conf]}</b>{s.conf === 'low' ? ' — 얇은 거래(1h 대금 < $25K)이거나 측정된 무게 65 미만' : s.conf === 'mid' ? ' — 측정된 무게 65~84' : ''}</div>
      ) : null}
      <details className="cv-scp-f">
        <summary>식·무게·검증 요약</summary>
        <div className="cv-dim">
          <p>요소 배수 r = |원값| ÷ 임계값(가격은 15m/1h/4h 중 최대, OI 는 1h/4h 중 최대). 세기 s = min(1, log₂(1+r) ÷ 3). 점수 = 100 × Σ(무게×s) ÷ Σ(측정된 무게). 무게: 가격 {SCORE_W.price} · 대금 {SCORE_W.volume} · OI {SCORE_W.oi} · 체결 {SCORE_W.flow} · 펀딩 {SCORE_W.fund}. 임계값은 활동 칩이 쓰는 값 그대로(1h ±3% · 15m ±1.5% · 4h ±8% · 대금 2.5배 · OI 1h ±2% / 4h ±5% · 체결 10%p · 펀딩 ±0.05%).</p>
          <p>검증(과거 저장 봉, 봉인된 confluence 열 미사용 · 앞 안 봄): 조정 구간 10-04~10-21 에서 사전 지정 6후보 중 고른 뒤 고정, 보류 구간 10-22~11-01 과 시간 밖 11-02~11-10(수집기 표본)에서 점수 구간이 높을수록 그 뒤 24h 고저 폭 중앙값이 단조 증가(보류: 0–20 7.5% → 80–100 45%). 단 부호 있는 24h 수익은 높은 구간에서 오히려 음수(−4~−11%) — 점수는 "크게 움직일 것"이지 "오를 것"이 아니다. 옛 정렬(상태→세기) 상위 8 대비 개선은 작다. 자세한 표: REPORT-CRIME-SCORE · crime-score/validation.json.</p>
        </div>
      </details>
    </div>
  );
}

/** 품질 한 줄 — 활동 판독 가능 여부와 그 이유. 조용/정상으로 바꿔 부르지 않는다. */
function QualityLine({ r, boardAge, stale }: { r: Row; boardAge: number | null; stale: boolean }) {
  const q: { cls: string; text: string }[] = [];
  if (r.act_code === 'stale' || stale) q.push({ cls: 'bad', text: `판단불가 · 보드 ${isNum(boardAge) ? ageLabel(boardAge) : '시각 미상'} 값(기준 15분) — 현재 활동 판독 안 함` });
  else if (r.act_code === 'nodata' || !r.in_small) q.push({ cls: 'bad', text: '판단불가 · 활동 보드 밖(측정 행 없음) — 배경 라벨만 있음' });
  else q.push({ cls: 'ok', text: `측정됨 · 보드 ${isNum(boardAge) ? ageLabel(boardAge) : '시각 미상'} 값${r.row_kst ? ` · 행 ${r.row_kst} KST` : ''}` });
  if (r.act_thin) q.push({ cls: 'warn', text: `대금 얇음 1h ${fmtUsd(r.qv_1h)} (< $${(ACT_PARAMS as Params).THIN_USD / 1000}K) — 체결비율 판독 안 함` });
  if (!r.src_venue) q.push({ cls: 'warn', text: '측정 거래소 없음' });
  if (r.act_ev.oi.state === 'na') q.push({ cls: 'dim', text: 'OI 없음(선물 미상장)' });
  return (
    <div className="cv-quality" aria-label="자료 품질">
      <span className="cv-qlab">품질</span>
      {q.map((x, i) => <span key={i} className={`cv-q ${x.cls}`}>{x.text}</span>)}
      <span className="cv-q dim">현재 활동 <ActChip code={r.act_code} /> {r.act_reasons[0] || ''}</span>
    </div>
  );
}

/** 사건 목록 — 차트 표식과 같은 자료. 봉이 없어도 남는다. 초점 사건은 상세 설명. */
function MarkList({ marks, dropped, candles, tfSec, focus, setFocus, px, loading, errs }: { marks: Mark[]; dropped: number; candles: Candle[]; tfSec: number; focus: Focus; setFocus: (f: Focus) => void; px: number | null; loading: Record<string, boolean>; errs: Record<string, string | null | undefined> }) {
  const [all, setAll] = useState(false);
  const fm = focus ? marks.find((m) => m.kind === focus.kind && m.t === focus.t) : null;
  const idx = fm ? bucketIndex(fm.t, candles, tfSec) : null;
  const c = idx != null ? candles[idx] : null;
  const recent = all ? marks : marks.slice(-10);
  const pending = Object.entries(loading).filter(([, v]) => v).map(([k]) => ({ small: '소형캡 단계', basket: '바스켓', detail: '알림·유입' }[k] || k));
  const failed = Object.entries(errs).filter(([, v]) => v).map(([k, v]) => `${({ small: '소형캡', basket: '바스켓', detail: '상세' } as Record<string, string>)[k] || k}: ${v}`);
  return (
    <div className="cv-marks">
      <div className="cv-marks-h" title="우리 신호·소형캡 단계·보드 전환점·알림 발송·거래소 유입·바스켓·모의 — 전부 기록된 시각(KST)"><b>사건 {marks.length}건</b>{dropped ? <span className="cr-sub"> · 시각 못 읽은 {dropped}건 제외</span> : null}{pending.length ? <span className="cr-sub"> · 받는 중</span> : null}{failed.length ? <span className="cr-sub" title={failed.join(' · ')}> · 일부 자료 없음</span> : null}</div>
      {fm ? (
        <div className="cv-focus-box" role="status">
          <b>{MARK_LABEL[fm.kind]}</b> <span>{kst(fm.t, true)} KST{fm.t1 ? ` ~ ${kst(fm.t1, true)}` : ''}</span> — {fm.label}
          {fm.detail ? <div className="cv-dim">{/^https?:/.test(fm.detail) ? <a href={fm.detail} target="_blank" rel="noreferrer">{fm.detail}</a> : fm.detail}</div> : null}
          <div className="cv-dim">출처 {fm.src}{isNum(fm.px) ? ` · 기록된 가격 ${fmtPx(fm.px)}` : ''}{c ? ` · 그 봉(${kst(c.t)}) 시 ${fmtPx(c.o)} 고 ${fmtPx(c.h)} 저 ${fmtPx(c.l)} 종 ${fmtPx(c.c)}${isNum(px) && c.c ? ` · 그 봉 종가 대비 지금 ${fmtPct(((px as number) / c.c - 1) * 100)}` : ''}` : candles.length ? ' · 현재 봉 창 밖(또는 빠진 봉)' : ''}</div>
          <button type="button" className="cv-more" onClick={() => setFocus(null)}>초점 해제</button>
        </div>
      ) : null}
      {!marks.length ? <p className="cr-hint">{pending.length ? '사건 자료 받는 중…' : '기록된 사건 없음'}</p> : (
        <ul className="cv-marklist">
          {recent.map((m, i) => {
            const on = focus?.kind === m.kind && focus.t === m.t;
            return <li key={`${m.kind}${m.t}${i}`} className={`k-${m.kind} ${on ? 'on' : ''}`}><button type="button" onClick={() => setFocus(on ? null : { kind: m.kind, t: m.t })} aria-pressed={on}><i className="cv-dot" /><span className="t">{kst(m.t)}</span><span className="k">{MARK_LABEL[m.kind]}</span><span className="l">{m.label}</span></button></li>;
          })}
        </ul>
      )}
      {marks.length > 10 ? <button type="button" className="cv-more" onClick={() => setAll(!all)}>{all ? '최근 10건만' : `전체 ${marks.length}건 보기`}</button> : null}
    </div>
  );
}

/** 요소별 근거 — 원값 vs 임계값, 상태. 점수 없음. 배경(보유)은 따로. */
type Params = { MOVE_1H: number; MOVE_15M: number; TAKER_BUY: number; TAKER_SELL: number; THIN_USD: number; VOLX: number; FLOW_VOLX: number; OI_1H: number; OI_4H: number };
function EvidencePanel({ r, params, dt }: { r: Row; params: Params; dt: any }) {
  const e = r.act_ev;
  const meter = (v: number | null | undefined, th: number) => {
    if (!isNum(v) || !isNum(th) || th <= 0) return null;
    const ratio = Math.min(2, Math.abs(v) / th);
    return <span className="cv-meter" title={`|값| ÷ 임계값 = ${(Math.abs(v) / th).toFixed(2)} (2배에서 자름)`}><i style={{ width: `${(ratio / 2) * 100}%` }} /><em style={{ left: '50%' }} /></span>;
  };
  const items: { k: string; st: Ev; vals: ReactNode; th: string; m: ReactNode }[] = [
    { k: '가격 반응', st: e.price, vals: <>15m {fmtPct(r.ret_15m)} · 1h <b>{fmtPct(r.ret_1h)}</b> · 4h {fmtPct(r.ret_4h)}</>, th: `1h ±${params.MOVE_1H}% / 15m ±${params.MOVE_15M}%`, m: meter(r.ret_1h, params.MOVE_1H) },
    { k: '체결 매수 비율 1h', st: e.flow, vals: <><b>{fmtShare(r.taker_1h)}</b> <small>(대금 {fmtUsd(r.qv_1h)})</small></>, th: `≥${(params.TAKER_BUY * 100).toFixed(0)}% 매수 / ≤${(params.TAKER_SELL * 100).toFixed(0)}% 매도 · 대금 ≥$${params.THIN_USD / 1000}K`, m: isNum(r.taker_1h) ? <span className="cv-meter share" title="0%~100%, 매수 우세 기준선과 매도 우세 기준선"><i style={{ width: `${r.taker_1h * 100}%` }} /><em style={{ left: `${params.TAKER_SELL * 100}%` }} /><em style={{ left: `${params.TAKER_BUY * 100}%` }} /></span> : null },
    { k: '거래대금 배수', st: e.volume, vals: <><b>{fmtX(r.vol_x)}</b> <small>(1h {fmtUsd(r.qv_1h)} ÷ 48h 시간평균)</small></>, th: `≥${params.VOLX}배 (흐름 조합은 ≥${params.FLOW_VOLX}배)`, m: meter(r.vol_x, params.VOLX) },
    { k: '미결제약정(OI)', st: e.oi, vals: <>1h <b>{fmtPct(r.oi_1h)}</b> · 4h {fmtPct(r.oi_4h)} <small>({fmtUsd(r.oi_usd)} · 펀딩 {fmtFundPct(r.funding)} · L/S {isNum(r.ls) ? r.ls.toFixed(2) : '—'})</small></>, th: `1h ±${params.OI_1H}% / 4h ±${params.OI_4H}%`, m: meter(r.oi_1h, params.OI_1H) },
  ];
  const ST: Record<Ev['state'], string> = { hit: '넘음', none: '미달', na: '측정불가' };
  const os = dt?.operator_share; const fl = dt?.flows_24h;
  return (
    <div className="cv-evp" aria-label="요소별 근거">
      <div className="cv-evp-h"><b>왜 이 상태인가</b> <span className="cr-sub">요소별 원값 · 임계값 · 넘음/미달 판정(활동 칩의 근거). 합친 숫자는 위 활동 점수 — 여기선 방향과 판정을 본다. 측정불가는 0이 아니다.</span></div>
      <ul className="cv-evlist">
        {items.map((it) => (
          <li key={it.k} className={`s-${it.st.state}`}>
            <span className="k">{it.k}</span>
            <span className="v">{it.st.state === 'na' ? <span className="cr-na">측정 안 됨</span> : it.vals}</span>
            <span className="m">{it.st.state === 'na' ? null : it.m}<span className="th">기준 {it.th}</span></span>
            <span className={`st s-${it.st.state}`} title={it.st.text}>{ST[it.st.state]}</span>
            <span className="why cv-dim">{it.st.text}</span>
          </li>
        ))}
      </ul>
      <div className="cv-bg">
        <b>배경(보유·집중) — 현재 활동 아님</b> <Badge b={r.badge} sm /> <span>{r.badge_reason}</span>{r.state_labels?.length ? <span className="cv-dim"> · 라벨 {r.state_labels.join(', ')}</span> : null}
        <div className="cv-dim">라벨 신뢰도 {r.operator_grade} · {os ? <>운전주체 의심 보유: <b>관측 {isNum(os.observed_plus_pct) ? `${os.observed_plus_pct.toFixed(2)}%` : '—'}</b> / 추정 {isNum(os.inferred_pct) ? `${os.inferred_pct.toFixed(2)}%` : '—'} (주소 {os.n ?? '—'}) — 관측과 추정은 다른 값이다</> : '보유 추정값 없음'}{dt?.observed_note ? ` · ${dt.observed_note}` : ''}</div>
        <div className="cv-dim">지갑 흐름 24h: {fl?.status === 'ok' ? <>→거래소 {isNum(fl.to_cex_pct) ? `${fl.to_cex_pct.toFixed(3)}%` : '—'} (공급 대비){fl.measured_upto_kst ? ` · 측정 ${fl.measured_upto_kst} KST 까지` : ''}</> : `미측정${fl?.status ? ` (${fl.status})` : ''}`}{dt?.perp?.oi_ts_kst ? ` · OI 시각 ${dt.perp.oi_ts_kst} KST` : ''} — 보유·입출금은 누가 쥐고 있다는 사실이지 지금 사고 있다는 증거가 아니다. 자세한 건 지갑·MM 탭.</div>
      </div>
    </div>
  );
}

/* ───────── 운전 역분해 기록(접힘) ───────── */
type RevPhase = { label: string; found: boolean; ts_kst: string | null; close: number | null; why: string | null };
type RevCoin = { symbol: string; unit: string; drive_direction: string; book_note: string | null; figs: string[]; phases: RevPhase[]; from_low_to_peak_pct: number | null; checklist: string[]; our_signal: { have: boolean; kind: string | null; our_first_kst: string | null; channel_kst: string | null; hours_before_post: number | null; hours_before_pump: number | null; order: string[] } | null };
type ReverseBook = { ok: boolean; asof_kst: string | null; no_book: string[]; note: string | null; coins: RevCoin[]; error?: string };
function ReverseBook({ sel, pickSym }: { sel: string | null; pickSym: (s: string) => void }) {
  const { data: rev } = useFeedAt<ReverseBook>('/api/crime/reverse', 60000);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <details className="cv-rev">
      <summary><b>운전 역분해 기록</b> <span className="cr-sub">{rev?.asof_kst ? `갱신 ${rev.asof_kst} KST` : '자료 없음'} · 예전에 운전된 종목을 출발→긁기→꺾임→재출발→조정 순으로 되짚은 기록{rev?.coins?.length ? ` · ${rev.coins.length}종` : ''}</span></summary>
      {!rev || rev.ok === false ? <p className="cr-hint">{rev?.error || '기록장을 아직 불러오지 못했다.'}</p> : !rev.coins?.length ? <p className="cr-hint">기록된 종목이 없다.</p> : (
        <>
          {rev.note ? <p className="cr-sub">{rev.note}</p> : null}
          <ul className="cr-rev-list">
            {rev.coins.map((c: RevCoin) => {
              const o = open === c.symbol; const sig = c.our_signal;
              return (
                <li key={c.symbol} className={`cr-rev-card ${o ? 'open' : ''} ${sel === c.symbol ? 'sel' : ''}`}>
                  <button type="button" className="cr-rev-h" onClick={() => setOpen(o ? null : c.symbol)}>
                    <b className="sym">{c.symbol}</b><span className="cr-act a-rise">{c.drive_direction || '방향 모름'}</span>
                    {isNum(c.from_low_to_peak_pct) ? <span className="cr-sub">저점→고점 +{c.from_low_to_peak_pct.toFixed(0)}%</span> : null}
                    {sig?.have && isNum(sig.hours_before_post) ? <span className="cr-rev-lead">우리 신호가 채널 글보다 {sig.hours_before_post.toFixed(0)}시간 먼저</span> : <span className="cr-sub">우리 신호 기록 없음</span>}
                    <span className="cr-rev-tog">{o ? '접기' : '펼치기'}</span>
                  </button>
                  {o ? (
                    <div className="cr-rev-body">
                      <ol className="cr-rev-phases">{c.phases.map((ph: RevPhase, i: number) => <li key={i} className={ph.found ? 'ok' : 'miss'}><b>{ph.label || `${i + 1}`}</b>{ph.found ? <span>{ph.ts_kst || '시각 모름'} KST{isNum(ph.close) ? ` · 종가 ${fmtPx(ph.close)}${c.unit || ''}` : ''}{ph.why ? ` — ${ph.why}` : ''}</span> : <span className="cr-sub">특정하지 못함</span>}</li>)}</ol>
                      {sig?.have ? <p className="cr-rev-sig">우리 신호{sig.kind ? `(${sig.kind})` : ''} 처음 켠 시각 <b>{sig.our_first_kst || '모름'}</b>{sig.channel_kst ? <> · 채널 글 <b>{sig.channel_kst}</b></> : null}{isNum(sig.hours_before_pump) ? <> · 펌핑보다 {sig.hours_before_pump.toFixed(0)}시간 먼저</> : null}{sig.order?.length ? <> · 순서 {sig.order.join(' → ')}</> : null}</p> : null}
                      {c.figs?.length ? <div className="cr-rev-figs">{c.figs.map((f: string) => <img key={f} src={`/hub/p/nexus/api/crime/reverse/fig?name=${encodeURIComponent(f)}`} alt={`${c.symbol} 호가 그림`} loading="lazy" />)}</div> : <p className="cr-hint">{c.book_note || '호가 그림 없음'}</p>}
                      {c.checklist?.length ? <div className="cr-rev-check"><b>다음에 알아챌 때</b><ul>{c.checklist.map((t: string, i: number) => <li key={i}>{t}</li>)}</ul></div> : null}
                      <button type="button" className="cr-histbtn" onClick={() => pickSym(c.symbol)}>이 종목을 레이더에서 열기</button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {rev.no_book?.length ? <p className="cr-sub">호가 원본이 없던 종목: {rev.no_book.join(', ')}</p> : null}
        </>
      )}
    </details>
  );
}
