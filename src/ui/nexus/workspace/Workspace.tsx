/**
 * 코인 작업대 — 운전 종목(/coins) · 팀 물량(/coins/team) · 감시(/watch) · 보유자 지도(/coins/bubble)를 한 화면에 합친다.
 *  A. 목록(감시 표 + 판정 + 팀%·거래소% + 자료 나이)  B. 종목 상세 = 지도 중심 + 한 줄 판정 + 연결 근거(디떱·운전) + 팀·보유 + 사건 + KOL·탐색기.
 *  자료는 전부 읽기만(:3005 기존 API) — 없는 칸은 "미측정/미관측"이지 0 이 아니다. 옛 화면은 ?legacy=1 과 옛 라우트로 그대로 연다.
 */
import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import Shell from '@nexus-dash/components/v2/Shell';
import { useJson as _useJson, Loading, Failed } from '@nexus-dash/components/v2/ui';
import { useGraph, Graph, Sheet, Legend, LiveCard } from '@nexus-dash/app/coins/bubble/page';
import { SourceHealth } from '@nexus-dash/app/watch/page';
import BasketPage from '@nexus-dash/app/coins/page';
import Link from '../shims/link';
import { NexusRouterContext } from '../router';
import LegacyStrip from './LegacyStrip';
import EvidenceGraph, { BADGE_COL, KIND_COL } from './EvidenceGraph';
import { buildEvidence, addrLink, KIND_KO, type EvNode } from './evidence';
import {
  mergeRows, filterRows, sortRows, defaultOrder, ageTone, ageTxt, fmtPx, fmtUsd, fmtPct, chainKo, recentActivity, isImportant, nowLine,
  PICK_KO, VERDICTS, SORT_KO, verdictEvidence, type Pick, type Row, type SortKey,
} from './merge';
import { coverage, observe, entities, groupEntities, evSem, evWhere, ownerClass, CLS_KO, kr, usd as usdKo, hm, shortAddr, isNum, explorerBase, type Coin as TeamCoin, type TeamApi } from '../team/team';
import './workspace.css';

const useJson = _useJson as <T = any>(url: string | null, everyMs?: number) => { data: T | null; err: string | null; at: number | null; loading: boolean };

/* ───────── 주소줄: ?sym=&chain=&legacy= (허브 nx= 안에서도) ───────── */
type Q = { sym: string | null; chain: string | null; legacy: boolean; sel: string | null };
function parseQ(): Q {
  const out: Q = { sym: null, chain: null, legacy: false, sel: null };
  try {
    const u = new URL(window.location.href);
    let p = u.searchParams;
    const nx = p.get('nx');
    if (nx && nx.includes('?')) p = new URLSearchParams(nx.slice(nx.indexOf('?') + 1));
    out.sym = (p.get('sym') || u.searchParams.get('sym') || '').toUpperCase() || null;
    out.chain = (p.get('chain') || u.searchParams.get('chain') || '').toLowerCase() || null;
    out.sel = (p.get('sel') || '').toLowerCase() || null;
    out.legacy = p.get('legacy') === '1' || u.searchParams.get('legacy') === '1';
  } catch { /* SSR/테스트 */ }
  return out;
}
function useQuery(): [Q, (next: Partial<Q>, replace?: boolean) => void] {
  const ctx = useContext(NexusRouterContext);
  const [q, setQ] = useState<Q>(() => parseQ());
  useEffect(() => { setQ(parseQ()); }, [ctx?.tick]);
  useEffect(() => {
    const on = () => setQ(parseQ());
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const go = (next: Partial<Q>, replace = false) => {
    const n = { ...q, ...next };
    const sp = new URLSearchParams();
    if (n.sym) sp.set('sym', n.sym);
    if (n.chain) sp.set('chain', n.chain);
    if (n.sel) sp.set('sel', n.sel);
    const href = '/coins' + (sp.toString() ? '?' + sp.toString() : '');
    if (ctx) ctx.navigate(href, { replace });
    else {
      try {
        const u = new URL(window.location.href);
        if (u.searchParams.has('nx')) u.searchParams.set('nx', href); else { u.search = sp.toString(); }
        window.history[replace ? 'replaceState' : 'pushState'](null, '', u.toString());
      } catch { /* ignore */ }
    }
    setQ(n);
  };
  return [q, go];
}
function useWide(mq = '(min-width: 1100px)') {
  const [w, setW] = useState(() => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(mq).matches : true));
  useEffect(() => {
    if (!window.matchMedia) return;
    const m = window.matchMedia(mq); const on = () => setW(m.matches);
    m.addEventListener?.('change', on); return () => m.removeEventListener?.('change', on);
  }, [mq]);
  return w;
}
function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => { const i = setInterval(() => setNow(Date.now() / 1000), everyMs); return () => clearInterval(i); }, [everyMs]);
  return now;
}

const GRADES = ['A', 'B', 'C', 'D', 'E', 'F'];
const GRADE_COL: Record<string, string> = { A: '#f85149', B: '#f0883e', C: '#d29922', D: '#9DB2DE', E: '#5A6E9C', F: '#3A4B73' };
const SEV_KO: Record<string, string> = { critical: '치명', high: '높음', warn: '주의', info: '알림' };
const sevTone = (s: string | null) => (s === 'critical' || s === 'high' ? 'bad' : s === 'warn' ? 'warn' : 'mut');
const gradeTone = (g: string | null) => (g === 'A' || g === 'B' ? 'bad' : g === 'C' || g === 'D' ? 'warn' : 'mut');
const hours = (s: number) => (s < 3600 ? `${Math.max(0, Math.round(s / 60))}분` : s < 86400 * 2 ? `${Math.floor(s / 3600)}시간` : `${Math.floor(s / 86400)}일`);
const p2 = (x: unknown, d = 2) => (isNum(x) ? x.toFixed(d) + '%' : '미측정');
/** 지도 칩용 — 0 은 "그 범주 라벨 지갑이 상위 보유자에 없음"이지 잰 0% 가 아니다(애드덤 §1) */
const pz = (x: unknown, d = 2) => { if (!isNum(x) || x <= 0) return '미측정'; const unit = Math.pow(10, -d); return x < unit / 2 ? `<${unit}%` : x.toFixed(d) + '%'; };
const STALE_S = 7 * 86400;
/** 문자열이어야 할 칸에 객체가 오면({라벨: 양}) 그대로 글자로 풀어 쓴다 — React #31 방지 */
const txt = (v: unknown): string => v == null ? '' : typeof v === 'string' ? v : typeof v === 'number' ? String(v) : Array.isArray(v) ? v.map(txt).filter(Boolean).join(', ') : typeof v === 'object' ? Object.entries(v as Record<string, unknown>).map(([k, x]) => isNum(x) ? `${k} ${kr(x)}` : k).join(' · ') : String(v);
const dateKo = (ts: number | null | undefined) => (isNum(ts) ? new Date(ts * 1000).toLocaleDateString('ko-KR', { month: '2-digit', day: '2-digit' }) : '날짜 미기록');
/** MM-DD(2026) → 지금까지 일수 */
const daysSince = (md: string | null, now: number) => { if (!md) return null; const m = /^(\d\d)-(\d\d)$/.exec(md); if (!m) return null; const t = Date.UTC(2026, +m[1]! - 1, +m[2]!) / 1000 - 9 * 3600; return Math.max(0, Math.floor((now - t) / 86400)); };
const TX_URL: Record<string, string> = { ethereum: 'https://etherscan.io/tx/', bsc: 'https://bscscan.com/tx/', base: 'https://basescan.org/tx/', arbitrum: 'https://arbiscan.io/tx/' };
const txLink = (chain: string | null | undefined, tx: string | null | undefined, explorer?: string | null) => (tx ? (explorer ? `${explorer}/tx/${tx}` : chain && TX_URL[chain] ? TX_URL[chain] + tx : null) : null);

/* ───────── 본체 ───────── */
export default function Workspace() {
  const [q, go] = useQuery();
  if (q.legacy) return <><LegacyStrip from="운전 종목(옛 /coins)" sym={q.sym} /><BasketPage /></>;
  return <WorkspaceBody q={q} go={go} />;
}

function WorkspaceBody({ q, go }: { q: Q; go: (n: Partial<Q>, r?: boolean) => void }) {
  const now = useNow();
  const wide = useWide();
  const watch = useJson<any>('/api/watch', 20_000);
  const bubble = useJson<any>('/api/v2/bubble/list', 120_000);
  const team = useJson<TeamApi>('/api/v2/flow/team', 60_000);
  const basket = useJson<any>('/api/v2/basket', 60_000);
  const rows = useMemo(() => mergeRows({ watch: watch.data, bubble: bubble.data, team: team.data, basket: basket.data }), [watch.data, bubble.data, team.data, basket.data]);
  const loading = !watch.data && !bubble.data && !team.data && !basket.data;
  const fails = [['감시', watch], ['보유자 지도', bubble], ['팀 물량', team], ['바스켓', basket]].filter(([, j]: any) => j.err && !j.data) as [string, any][];
  const row = q.sym ? rows.find((r) => r.sym === q.sym) || null : null;
  const bCoin = q.sym ? (bubble.data?.coins || []).find((c: any) => c.sym === q.sym) : null;
  const bChain = bCoin ? (bCoin.chains.find((x: any) => x.chain === q.chain) || bCoin.chains[0]) : null;
  const chain = q.chain || bChain?.chain || row?.chain || null;
  const right = (
    <details className="ws-links ws-oldlinks">
      <summary>이전 화면</summary>
      <Link href={'/coins?legacy=1' + (q.sym ? `&sym=${q.sym}` : '')} carry={false}>종목</Link>
      <Link href="/watch" carry={false}>감시</Link>
      <Link href={'/coins/team' + (q.sym ? `?sym=${q.sym}` : '')} carry={false}>팀 물량</Link>
      <Link href={'/coins/bubble' + (q.sym ? `?sym=${q.sym}${chain ? `&chain=${chain}` : ''}` : '')} carry={false}>보유자 지도</Link>
      <Link href="/coins/flow" carry={false}>자금 추적</Link>
    </details>
  );
  return (
    <Shell active="coins" title={q.sym ? `${q.sym} 코인 작업대` : '코인 작업대'} q="누가 운전하고(디떱·MM), 팀 물량은 어디로 가며, 지금 감시는 무엇을 보나 — 한 화면." right={right}>
      <div className={'bb ws' + (wide ? ' wide' : '')} data-testid="workspace">
        {fails.map(([k, j]) => <div key={k} className="ws-sub" style={{ color: 'var(--v2-bad)' }}>{k} 자료 못 받음 — {String(j.err)} (칸은 미측정으로 둔다)</div>)}
        {loading && !fails.length ? <Loading what="종목·감시·팀·지도 자료" /> : null}
        {!q.sym ? <NowList rows={rows} now={now} onPick={(r) => go({ sym: r.sym, chain: r.chain, sel: null })} /> : null}
        <CoinList rows={rows} now={now} sel={q.sym} onPick={(r) => go({ sym: r.sym, chain: r.chain, sel: null })} open={!q.sym} />
        <WatchStrip w={watch.data} now={now} open={false} />
        {!q.sym ? <TeamRecent team={team.data || null} now={now} onPick={(sym, chain) => go({ sym, chain, sel: null })} /> : null}
        {q.sym ? (
          <Detail key={q.sym + ':' + (chain || '')} sym={q.sym} chain={chain} row={row} bCoin={bCoin} teamCoin={(team.data?.coins || []).find((c: TeamCoin) => c.sym === q.sym) || null} teamTs={team.data?.ts ?? null} teamMeta={team.data ? { days: team.data.days, label_snapshot: team.data.label_snapshot || team.data._meta?.label_snapshot, rules: team.data.rules, engine: team.data._meta?.engine, age_s: team.data._meta?.age_s } : null} watchRow={(watch.data?.rows || []).find((r: any) => r.sym === q.sym) || null} now={now} wide={wide} sel={q.sel} setSel={(s) => go({ sel: s || null }, true)} setChain={(c) => go({ chain: c, sel: null })} />
        ) : (
          <div className="ws-empty">종목을 고르면 아래에 <b>보유자 지도 · 한 줄 판정 · 디떱(DWF)·운전 연결 근거 · 팀 물량 · 사건 · KOL/탐색기</b>가 한 화면으로 열린다.<br />표의 줄을 누르거나 주소에 <code>?sym=ARIA</code> 를 붙인다.</div>
        )}
      </div>
    </Shell>
  );
}

/* ───────── 감시 '지금' 패널(옛 /watch 머리 그대로) ───────── */
function WatchStrip({ w, now, open }: { w: any; now: number; open: boolean }) {
  const rows: any[] = w?.rows || [];
  const s = w?.summary || {};
  const srcs = w?.sources || {};
  const alertsDown = srcs.alerts && !srcs.alerts.ok;
  const dead = [srcs.board, srcs.radar].filter((x: any) => x && !x.ok && !x.pending);
  const recent = rows.filter((r) => r.lastAlert?.ts != null && now - r.lastAlert.ts < 86400).length;
  const finale = rows.filter((r) => r.isFinale).length;
  const lastTs = rows.reduce((m, r) => Math.max(m, r.lastAlert?.ts || 0), 0);
  const grades = GRADES.map((g) => ({ g, n: rows.filter((r) => r.crime?.grade === g).length }));
  const noGrade = rows.filter((r) => !r.crime?.grade).length;
  const gMax = Math.max(1, noGrade, ...grades.map((x) => x.n));
  const sr = s.spineRound, top = s.topIncident;
  const age = w?.ts ? now - w.ts : null;
  /* 12/07: 비어 있으면(발화 0·막판 0·큰 사건 없음·등급 전부 0·못 재는 칸 없음) 칸 자체를 그리지 않는다. 받는 중에도 안 그린다. */
  const nGraded = rows.length - noGrade;
  const hasSomething = alertsDown || dead.length > 0 || (s.alerts1h ?? 0) > 0 || finale > 0 || !!top || nGraded > 0 || (sr && !sr.ok) || w?.ok === false;
  if (!w || !hasSomething) return null;
  return (
    <details className="ws-fold ws-box" open={open} data-testid="watch-strip">
      <summary>감시 상태 · 워치리스트 {srcs.universe?.n ?? '—'}종 · 최근 1시간 알림 {alertsDown ? '못 잼' : (s.alerts1h ?? '—')} · 막판 {finale}종{age != null ? ` · 자료 ${hours(age)} 전` : ''}</summary>
      {!w ? <div className="ws-sub">감시 자료 대기 중…</div> : !w.ok ? <div className="ws-sub" style={{ color: 'var(--v2-bad)' }}>조립 실패 — 상태 모름: {w.error || '사유 미기록'}</div> : (
        <>
          <div className="ws-sub" title={srcs.universeSource || undefined}>워치리스트 {srcs.universe?.n ?? '—'}종이 지금 각자 어디에 있나? 이 목록 밖은 안 본다 — 0 이 아니라 안 보이는 것.</div>
          <div className="ws-kpis">
            {alertsDown || (s.alerts1h ?? 0) > 0 ? <div className={'ws-kpi' + (alertsDown ? ' na' : '')}><div className="k">최근 1시간 알림</div><div className="v">{alertsDown ? '못 잼' : s.alerts1h ?? '—'}</div><div className="s">{alertsDown ? `알림 소스 실패: ${srcs.alerts?.error || '사유 미기록'}` : `24시간 안 알림 ${recent}종`}</div></div> : null}
            {finale > 0 ? <div className="ws-kpi bad"><div className="k">막판</div><div className="v">{finale}종</div><div className="s">워치리스트 {srcs.universe?.n ?? '—'}종 중</div></div> : null}
            {top ? <div className={'ws-kpi' + (top.severity === 'critical' || top.severity === 'high' ? ' bad' : ' warn')}><div className="k">가장 센 사건</div><div className="v sm">{`${top.sym} · ${SEV_KO[top.severity] || top.severity} · ${top.title}`}</div><div className="s">{top.ts ? hours(now - top.ts) + ' 전' : ''}</div></div> : null}
            {sr && !sr.ok ? <div className="ws-kpi bad" title={sr?.reading || undefined}><div className="k">척추 회차</div><div className="v">실패</div><div className="s">{sr.err || ''}</div></div> : null}
            {dead.length ? <div className="ws-kpi bad"><div className="k">못 재는 칸</div><div className="v">{dead.length}/2</div><div className="s">가격·크라임 중 죽은 상류 — 그 칸 전체가 미상(0 아님)</div></div> : null}
          </div>
          {srcs.board && srcs.radar && srcs.spine && srcs.alerts && srcs.binanceTag ? <div className="ws-row"><SourceHealth s={srcs} /></div> : <div className="ws-sub">원천 상태 칸 미기록</div>}
          {dead.length ? (
            <details className="ws-fold"><summary>못 재는 칸 — 구조 관측 등급이 왜 낡았나</summary>
              <div className="ws-sub">{dead.map((x: any, i: number) => <div key={i}>{x === srcs.board ? '가격(board)' : '크라임(radar)'} 실패: {x.error || '사유 미기록'}{x.ts ? ` · 마지막 ${hours(now - x.ts)} 전` : ''}</div>)}</div>
            </details>) : null}
          {nGraded > 0 ? (
            <div className="ws-sub">
              <b>구조 관측 등급</b> · 규칙 채점 ≠ 혐의 · {nGraded}/{rows.length}
              <div className="ws-grades">
                {grades.filter((x) => x.n > 0).map(({ g, n }) => <GradeBar key={g} label={g} n={n} max={gMax} col={GRADE_COL[g]} />)}
              </div>
            </div>
          ) : null}
        </>
      )}
    </details>
  );
}
function GradeBar({ label, n, max, col, none }: { label: string; n: number; max: number; col?: string; none?: boolean }) {
  return (<><span>{label}</span><span className={'bar' + (none ? ' none' : '')}><i style={{ width: `${(n / max) * 100}%`, background: none ? undefined : col }} /></span><span className="num">{n}</span></>);
}

/* ───────── A. 목록 ───────── */
/** 옛 /coins/team 옆 패널(T11): 전 종목 7일 도착 요약 + 거래소 도착 / 확인 스왑 / DEX 미확인·컨트랙트 이동 최근 30건 */
function TeamRecent({ team, now, onPick }: { team: TeamApi | null; now: number; onPick: (sym: string, chain: string | null) => void }) {
  const all = useMemo(() => {
    if (!team?.coins) return [];
    const out: Array<{ sym: string; chain: string; explorer: string; ev: TeamCoin['events'][number] }> = [];
    for (const c of team.coins) for (const ev of c.events || []) if (ev && isNum(ev.ts) && now - ev.ts <= 30 * 86400) out.push({ sym: c.sym, chain: c.chain, explorer: c.explorer, ev });
    return out.sort((a, b) => b.ev.ts - a.ev.ts);
  }, [team, now]);
  if (!team) return null;
  const arrived7 = new Set(all.filter((x) => now - x.ev.ts <= 7 * 86400 && (evSem(x.ev).code === 'cex' || evSem(x.ev).code === 'cex_med')).map((x) => x.sym));
  const lists: Array<[string, (c: string) => boolean]> = [['거래소 도착', (c) => c === 'cex' || c === 'cex_med'], ['확인 스왑', (c) => c === 'dex_swap'], ['DEX 미확인·컨트랙트 이동', (c) => c === 'dex_move' || c === 'dex_unk' || c === 'bridge' || c === 'move']];
  return (
    <details className="ws-fold" data-testid="team-recent">
      <summary>팀 지갑 최근 이동(전 종목 · 30일) — 7일 거래소 도착 {arrived7.size}종목{arrived7.size ? ` (${[...arrived7].slice(0, 6).join(' · ')}${arrived7.size > 6 ? ' …' : ''})` : ''} · 사건 {all.length}건 · 팀 요약 {team.ts ? hours(now - team.ts) + ' 전' : '시각 미기록'}</summary>
      <div className="ws-two">
        {lists.map(([title, f]) => { const xs = all.filter((x) => f(evSem(x.ev).code)); return (
          <div key={title} className="ws-box"><h3>{title} <span className="cnt">{xs.length}건</span></h3>
            {xs.length ? <ul className="ws-list">{xs.slice(0, 30).map((x, i) => { const sem = evSem(x.ev); return <li key={x.sym + x.ev.ts + i}><a href="#" onClick={(e) => { e.preventDefault(); onPick(x.sym, x.chain); }} className="sym">{x.sym}</a><span className={'ws-chip sm t-' + sem.tone}>{sem.label}</span><span>{x.ev.wallet} → {evWhere(x.ev)}</span><span className="m">{hm(x.ev.ts)}</span><span className="r">{kr(x.ev.amt)} · {usdKo(x.ev.usd)}</span>{x.ev.tx ? txLink(x.explorer, x.ev.tx) : null}</li>; })}</ul> : <div className="ws-na">30일 안 없음</div>}
          </div>); })}
      </div>
    </details>
  );
}
/* ───────── 지금 봐야 할 것 (12/07) — 운전·분배 + 최근 새 움직임이 있는 종목만. 없으면 한 줄로 '없음'. 4칸 요약띠는 뺐다. ───────── */
function NowList({ rows, now, onPick }: { rows: Row[]; now: number; onPick: (r: Row) => void }) {
  const items = rows.filter((r) => isImportant(r, now)).sort((a, b) => (recentActivity(b, now)?.ts ?? now) - (recentActivity(a, now)?.ts ?? now)).slice(0, 8);
  if (!rows.length) return null;
  return (
    <section className="ws-now ws-box" data-testid="now-list" aria-label="지금 봐야 할 것">
      <h3>지금 봐야 할 것 <span className="cnt">{items.length}종</span></h3>
      {items.length === 0 ? <p className="ws-na">지금 새로 움직인 운전·분배 종목은 없어요. (최근 48시간 알림·사건 기준)</p> : (
        <ul className="ws-nowl">
          {items.map((r) => { const rec = recentActivity(r, now)!; return (
            <li key={r.sym}>
              <button type="button" className="ws-nowb" onClick={() => onPick(r)}>
                <b className="sym">{r.sym}</b>
                <span className={'ws-vd v-' + r.verdict}>{r.verdict}</span>
                <span className="ws-nowt">{nowLine(r, rec, rec.ts != null ? hours(now - rec.ts) : '')}</span>
              </button>
            </li>
          ); })}
        </ul>
      )}
    </section>
  );
}

/* ───────── A. 목록 ───────── */
type Mode = '중요' | '전체' | (typeof VERDICTS)[number];
function CoinList({ rows, now, sel, onPick, open }: { rows: Row[]; now: number; sel: string | null; onPick: (r: Row) => void; open: boolean }) {
  const [mode, setMode] = useState<Mode>('중요');
  const [scope, setScope] = useState<Pick>('all');
  const [qs, setQs] = useState('');
  const [sort, setSort] = useState<{ k: SortKey | null; dir: 1 | -1 }>({ k: null, dir: -1 });
  const [showRest, setShowRest] = useState(false);
  const scoped = useMemo(() => filterRows(rows, { q: qs, pick: scope, verdict: null }), [rows, qs, scope]);
  const imp = useMemo(() => scoped.filter((r) => isImportant(r, now)), [scoped, now]);
  const impSet = useMemo(() => new Set(imp.map((r) => r.sym)), [imp]);
  const cnt = (v: string) => scoped.filter((r) => r.verdict === v).length;
  const base = mode === '중요' ? imp : mode === '전체' ? scoped : scoped.filter((r) => r.verdict === mode);
  const rest = mode === '중요' ? scoped.filter((r) => !impSet.has(r.sym)) : [];
  const order = (xs: Row[]) => (sort.k ? sortRows(xs, sort.k, sort.dir) : defaultOrder(xs));
  const main = useMemo(() => order(base), [base, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const restS = useMemo(() => order(rest), [rest, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const th = (k: SortKey, cls = '', label?: string) => (
    <th className={cls + (sort.k === k ? ' on' : '')} onClick={() => setSort((s) => ({ k, dir: s.k === k ? (s.dir === 1 ? -1 : 1) : -1 }))} title="눌러 정렬">{label || SORT_KO[k]}{sort.k === k ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</th>
  );
  const chip = (m: Mode, n: number) => <button key={m} data-v={m} className={'ws-chip' + (mode === m ? ' on' : '')} onClick={() => { setMode(m); setShowRest(false); }}>{m} <span className="mut">{n}</span></button>;
  const vds = VERDICTS.filter((v) => cnt(v) > 0 || mode === v);
  const table = (xs: Row[]) => (
    <div className="ws-tblw">
      <table className="ws-tbl">
        <thead><tr>{th('sym')}{th('verdict', '', '판정')}{th('px', 'num', '가격 · 24H')}{th('teamPct', 'num', '팀 %')}{th('alert', '', '최근 활동')}</tr></thead>
        <tbody>{xs.map((r) => <RowTr key={r.sym} r={r} now={now} on={sel === r.sym} onPick={onPick} />)}</tbody>
      </table>
    </div>
  );
  return (
    <details className="ws-fold ws-box" open={open} data-testid="coin-list">
      <summary>종목 목록 · {rows.length}종 <span className="mut">줄을 누르면 아래에 상세</span></summary>
      <div className="ws-filt ws-filt1" data-testid="chips-verdict">
        <span className="ws-chips">
          {chip('중요', imp.length)}
          {vds.map((v) => chip(v, cnt(v)))}
          {chip('전체', scoped.length)}
        </span>
        <select className="ws-chip ws-scope" aria-label="범위" value={scope} onChange={(e) => { setScope(e.target.value as Pick); setShowRest(false); }}>
          {(Object.keys(PICK_KO) as Pick[]).map((k) => <option key={k} value={k}>{k === 'all' ? '범위: 전체' : PICK_KO[k]}</option>)}
        </select>
        <input className="ws-chip ws-q" placeholder="종목·주소 찾기" value={qs} onChange={(e) => setQs(e.target.value)} aria-label="종목 찾기" />
      </div>
      {mode === '중요' && !main.length ? <p className="ws-na" data-testid="no-important">지금 새로 움직인 운전·분배 종목은 없어요. 나머지는 아래에서 펼치거나 ‘전체’를 누르세요.</p> : table(main)}
      {rest.length ? (
        <>
          <button className="ws-chip sm" style={{ marginTop: 8 }} data-testid="rest-toggle" aria-expanded={showRest} onClick={() => setShowRest((v) => !v)}>{showRest ? '나머지 접기' : `나머지 ${rest.length}종 펼치기`}</button>
          {showRest ? table(restS) : null}
        </>
      ) : null}
      <details className="ws-fold"><summary>읽는 법</summary>
        <div className="ws-howto">
          <b>중요</b> 판정이 운전(디떱·MM 손)·분배(팀→거래소)이고 최근 48시간 안에 알림·사건이 있는 종목. <b>판정</b> 보유자 지도(일 1회 배치) 우선, 없으면 바스켓 판정. 칸에 올리면 근거. <b>미측정</b>은 안 잰 것이지 0 이 아니다.<br />
          <b>팀 %</b> 총공급 기준 팀·락·내부자 물량(칸에 올리면 분해). 거래소 %·30일 팀→·자료 나이·크라임 점수는 <b>종목을 누르면</b> 아래 상세에서 본다. 자료가 16시간 넘으면 날짜가 경고색.
        </div>
      </details>
    </details>
  );
}
const NA = ({ why }: { why: string }) => <span className="dim na" title={why}>—</span>;
/** 판정 옆에 붙이는 꼬리표는 최대 하나 — 막판 > 보유 > 디떱 > 보조 */
function oneTag(r: Row): ReactNode {
  if (r.isFinale) return <span className="ws-chip sm t-bad">막판</span>;
  if (r.held) return <span className="ws-chip sm t-ok">보유</span>;
  if (r.dwfTier) return <span className="ws-chip sm" style={{ color: '#a371f7' }}>{dwfKo(r.dwfTier)}</span>;
  if (r.basketTier === 'secondary') return <span className="ws-chip sm t-dim" title="바스켓 보조 종목">보조</span>;
  return null;
}
/* 디떱 등급 라벨(DWF_CORE 등)을 쉬운 말로 — 모르는 값은 '디떱 기타'(원문은 화면에 안 띄움) */
const DWF_KO: Record<string, string> = { DWF_CORE: '디떱 핵심', DWF_WATCH: '디떱 감시', DWF_EXT: '디떱 주변', ONCHAIN: '디떱 온체인' };
export const dwfKo = (t: string) => DWF_KO[t] || '디떱 기타';
function RowTr({ r, now, on, onPick }: { r: Row; now: number; on: boolean; onPick: (r: Row) => void }) {
  const ev = verdictEvidence(r);
  const pxWhy = r.priceReason ? `가격 못 잼 · ${r.priceReason}` : r.in.watch ? '가격 미측정' : '가격 미측정 — 감시·보유자 지도·바스켓 어디에도 가격 없음';
  const rec = recentActivity(r, now);
  const detail = [
    r.cexPct != null ? `거래소 ${fmtPct(r.cexPct)}` : null,
    r.team30 != null ? `30일 팀→거래소·DEX ${r.team30 === 0 ? '이동 0' : fmtPct(r.team30, 2)}` : null,
    r.ts ? `자료 ${ageTxt(r.ts, now)}` : null,
    r.chains.length ? r.chains.map(chainKo).join('·') : null,
  ].filter(Boolean).join(' · ');
  return (
    <tr className={on ? 'on' : ''} onClick={() => onPick(r)} data-testid="coin-row" data-sym={r.sym} title={detail || undefined}>
      <td><span className="sym">{r.sym}</span> {oneTag(r)}</td>
      <td className="vd" data-testid="verdict-cell"><span className={'ws-vd v-' + (r.verdict || '미측정')} title={ev ? `${ev.line}\n${ev.title}` : r.verdictSub || undefined} data-testid={ev ? 'verdict-ev' : undefined}>{r.verdict || '미측정'}</span></td>
      <td className="num" title={r.pxSrc === 'bubble' ? '보유자 지도 가격(배치 시각) — 24H 없음' : r.pxSrc === 'basket' ? '바스켓 가격' : undefined}>{r.px == null && r.chg == null ? <NA why={pxWhy} /> : <>{fmtPx(r.px)}<span className={'sub ' + (r.chg == null ? 'dim' : r.chg >= 0 ? 'up' : 'down')}>{fmtPct(r.chg)}</span></>}</td>
      <td className="num tp" title={r.teamBreak ? `총공급 기준 — 팀 ${fmtPct(r.teamBreak.team)} · 락·베스팅 ${fmtPct(r.teamBreak.lock)} · 내부자 ${fmtPct(r.teamBreak.insider)} · MM ${fmtPct(r.teamBreak.mm)}` : '팀·락·내부자 라벨 지갑 없음 — 미측정(0 아님)'}>{r.teamPct == null ? <span className="dim">—</span> : fmtPct(r.teamPct)}</td>
      <td className="clip">{rec ? <>{rec.ts != null ? <span className="ws-chip sm t-mut">{hours(now - rec.ts)} 전</span> : null} <span title={rec.text}>{rec.text}</span></> : <span className="dim">{r.in.watch ? '새 움직임 없음' : '—'}</span>}</td>
    </tr>
  );
}

/* ───────── B. 상세 ───────── */
type DetailProps = { sym: string; chain: string | null; row: Row | null; bCoin: any; teamCoin: TeamCoin | null; teamTs: number | null; teamMeta: { days?: number; label_snapshot?: string; rules?: Record<string, unknown>; engine?: string; age_s?: number } | null; watchRow: any; now: number; wide: boolean; sel: string | null; setSel: (s: string | null) => void; setChain: (c: string) => void };
function Detail({ sym, chain, row, bCoin, teamCoin, teamTs, teamMeta, watchRow, now, wide, sel, setSel, setChain }: DetailProps) {
  const url = bCoin && chain ? `/api/v2/bubble/coin?sym=${sym}&chain=${chain}` : null;
  const cd = useJson<any>(url, 60_000);
  const d = cd.data && cd.data.sym === sym && cd.data.chain === chain ? cd.data : null;
  const g = useGraph(d);
  const lvRaw = useJson<any>(url ? `/api/v2/bubble/live?sym=${sym}&chain=${chain}` : null, 60_000);
  const lv = { data: lvRaw.data?.sym === sym ? lvRaw.data : null, err: lvRaw.err };
  const ev = useMemo(() => buildEvidence(d, { owner: (ch, a, cat, label) => ownerClass(ch, a, cat, label) }), [d]);
  const ts = d?.ts ?? row?.ts ?? null;
  const tone = ageTone(ts, now);
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  const ca = d?.ca || row?.ca || null;
  const explorer = d?.explorer || (teamCoin ? explorerBase(teamCoin) : null);
  const node = useMemo(() => {
    if (!d || !sel) return null;
    const f = (d.nodes || []).find((x: any) => x.id === sel); if (f) return f;
    const o = (d.dormant || []).find((x: any) => x.addr === sel) || (d.woke || []).find((x: any) => x.addr === sel) || (d.drive || []).find((x: any) => x.addr === sel)
      || (d.team_flows?.['30d']?.by_src || []).find((x: any) => x.addr === sel) || (d.dwf?.feeders || []).find((x: any) => x.addr === sel);
    return { id: sel, pct: o?.pct ?? (isNum(o?.bal) && d.supply ? (o.bal / d.supply) * 100 : 0), bal: o?.bal ?? o?.amount ?? 0, cls: o?.cls || 'other', name: o?.name || shortAddr(sel), conf: o?.conf, ev: o?.ev || [], moves: [], url: `${d.explorer}/address/${sel}` };
  }, [d, sel]);
  const c = d?.chips || {};
  const t7 = d?.team_flows?.['7d'] || {}, t30 = d?.team_flows?.['30d'] || {}, t90 = d?.team_flows?.['90d'] || {};
  const verdict = d?.verdict || row?.verdict || null;
  const oneLine = [
    verdict ? `${sym} ${verdict}` : `${sym} 판정 미측정`,
    d?.reasons?.[0] || row?.verdictSub || (d ? '특이 이동 없음' : null),
    row?.teamLine ? `팀 ${row.teamStatus ? row.teamStatus + ' · ' : ''}${row.teamLine}` : row?.teamStatus ? `팀 ${row.teamStatus}` : null,
    ev.recent, row?.basketAct ? `할 일 ${row.basketAct}` : null,
  ].filter(Boolean).join(' — ');
  const chains: string[] = Array.from(new Set([...(bCoin?.chains || []).map((x: any) => x.chain), ...(row?.chains || [])]));
  return (
    <div data-testid="detail">
      <div className="ws-head">
        <h2>{sym}</h2>
        <span className="ws-chips">{chains.map((ch) => <button key={ch} className={'ws-chip' + (ch === chain ? ' on' : '')} onClick={() => setChain(ch)}>{chainKo(ch)}</button>)}{!chains.length ? <span className="ws-na">체인 미관측</span> : null}</span>
        <span className={'ws-age ' + tone} data-testid="freshness" title={ts ? new Date(ts * 1000).toLocaleString('ko-KR') : undefined}>자료 {ageTxt(ts, now)}{d ? ' · 일 1회 05:10 배치' : row?.tsSrc === 'team' ? ' · 팀 요약' : ''}{tone === 'warn' || tone === 'bad' ? ' · 낡음(배치 확인)' : ''}</span>
        <span className="ws-links">
          <Link href={`/kol?sym=${sym}`} carry={false}>KOL 레이더</Link>
          {ca && chain ? <Link href={`/explorer/token/${chain}/${ca}`} carry={false}>탐색기</Link> : <span className="lg" title="컨트랙트 주소 미관측">탐색기(ca 없음)</span>}
          <Link href={`/coins/flow?sym=${sym}`} carry={false}>자금 추적</Link>
          <Link href={`/crime?sym=${sym}`} carry={false}>크라임</Link>
          {ca && host ? <a href={`https://${host}:8443/coin/${sym}?ca=${ca}`} target="_blank" rel="noopener noreferrer">온체인 레이더 ↗</a> : null}
          {explorer && ca ? <a href={`${explorer}/token/${ca}`} target="_blank" rel="noopener noreferrer">체인 탐색기 ↗</a> : null}
        </span>
      </div>
      <div className="ws-box" data-testid="one-line"><h3>한 줄 판정</h3><div className="ws-big"><span className={'ws-vd v-' + (verdict || '미측정')}>{verdict || '미측정'}</span> — {oneLine}</div>
        {d?.prev?.big && d.prev.big !== d.verdict ? <div className="ws-sub">이전 판정 {d.prev.big}{d.prev.why ? ` · ${d.prev.why}` : ''}{d.prev.act ? ` · ${d.prev.act}` : ''}</div> : null}
        {d?.reasons?.length > 1 ? <div className="ws-sub">{d.reasons.slice(1).join(' · ')}</div> : null}
      </div>

      {!bCoin ? <div className="ws-box"><h3>보유자 지도</h3><div className="ws-na">이 종목은 보유자 지도(bubble) 배치에 없다 — 미관측. 팀 물량·감시·바스켓 칸만 아래에 보인다.</div></div> : null}
      {url && !d && !cd.err ? <Loading what="보유자 지도" /> : null}
      {url && cd.err && !d ? <Failed why={cd.err} /> : null}
      {d && g ? (
        <div className={wide ? 'bb-desk' : ''}>
          <div className="bb-left">
            <div className="bb-mapw"><Graph d={d} g={g} sel={sel || ''} setSel={(s: string) => setSel(s)} wide={wide} /></div>
            <Legend g={g} />
            <div className="bb-note">원 크기 = 공급 비중 · 지갑 {d.nodes?.length ?? 0}곳 · 묶음 {g.hulls?.length ?? g.clusters?.length ?? '—'}개{d.cov_note ? ` · 원장 ${d.cov_note}` : ''}</div>
          </div>
          <div className="bb-side">
            <LiveCard lv={lv} />
            <div className={'bb-verdict v-' + (({ 분배: 'bad', 운전: 'drive', 매집: 'ok' } as any)[d.verdict] || 'mut')}>
              <div className="bb-v1"><b>{d.sym} {d.verdict}</b>{d.prev?.big && d.prev.big !== d.verdict ? <span className="bb-prev"> (이전 {d.prev.big})</span> : null}</div>
              <div className="bb-v2">{d.reasons?.[0] || '특이 이동 없음'}</div>
              {d.reasons?.length > 1 ? <div className="bb-v3">{d.reasons.slice(1, 3).join(' · ')}</div> : null}
            </div>
            <div className="ws-sub" data-testid="supply-basis">공급 % = <b>총공급 기준</b>(유통량 아님 · 공급 {isNum(d.supply) ? kr(d.supply) : '미기록'}) · 홀더 스냅샷 {dateKo(d.ts)}{isNum(d.ts) && now - d.ts > STALE_S ? <span className="ws-chip sm t-warn">스냅샷 7일+ 낡음</span> : null} · 0 은 그리지 않는다(라벨 지갑 없음 = 미측정)</div>
            <div className="bb-chips" data-testid="chips7">
              <span className="bb-chip" style={{ borderColor: KIND_COL.team }}>{(d.team_proxy || []).length ? '큰손(팀 대용)' : '팀·금고'} <b>{pz(c.team, 1)}</b></span>
              <span className="bb-chip" style={{ borderColor: KIND_COL.mm }}>디떱 <b>{pz(c.dwf)}</b></span>
              <span className="bb-chip" style={{ borderColor: KIND_COL.drive }}>운전 <b>{(d.drive || []).length ? `${d.drive.length}곳 ${pz(c.drive)}` : '미측정'}</b></span>
              <span className="bb-chip" style={{ borderColor: '#c08cff' }}>MM <b>{pz(c.mm)}</b></span>
              <span className="bb-chip" style={{ borderColor: KIND_COL.cex }}>거래소 <b>{pz(c.cex, 1)}</b></span>
              <span className="bb-chip dorm">잠자는 물량 <b>{p2(c.dormant, 1)}</b></span>
              <span className="bb-chip">팀→거래소·DEX 30일 <b>{isNum(t30.cex_pct) || isNum(t30.dex_pct) ? ((t30.cex_pct || 0) + (t30.dex_pct || 0) === 0 ? '이동 0' : p2((t30.cex_pct || 0) + (t30.dex_pct || 0))) : '미측정'}</b></span>
            </div>
            {node ? <Sheet n={node} d={d} g={g} onClose={() => setSel(null)} inline /> : <div className="bb-hint">지도의 원이나 아래 연결 근거의 상자를 누르면 지갑 상세(이름·배지·잔고·근거·이동·링크)가 여기에 열린다.</div>}
          </div>
        </div>
      ) : null}

      <EvidencePanel ev={ev} d={d} sym={sym} chain={chain} sel={sel} setSel={setSel} explorer={explorer} hasMap={!!bCoin} />
      <TeamPanel d={d} tc={teamCoin} teamTs={teamTs} teamMeta={teamMeta} row={row} now={now} t7={t7} t30={t30} t90={t90} setSel={setSel} explorer={explorer} chain={chain} />
      <EventsPanel d={d} tc={teamCoin} watchRow={watchRow} row={row} now={now} explorer={explorer} chain={chain} sym={sym} />
    </div>
  );
}

/* ───────── 연결 근거(디떱·운전) — 1급 시각 ───────── */
function EvidencePanel({ ev, d, sym, chain, sel, setSel, explorer, hasMap }: { ev: ReturnType<typeof buildEvidence>; d: any; sym: string; chain: string | null; sel: string | null; setSel: (s: string | null) => void; explorer: string | null; hasMap: boolean }) {
  const [more, setMore] = useState(false);
  const items = more ? ev.items : ev.items.slice(0, 8);
  const onPick = (n: EvNode) => { if (n.mapId) setSel(n.mapId); };
  return (
    <div className="ws-box ws-ev" data-testid="evidence">
      <h3>연결 근거 — 디떱(DWF)·운전·거래소 입금주소 <span className="q">누가 누구에게 보냈나 · 건수·금액 · 확정/추정/미확인</span>
        <span className="cnt">{ev.empty ? '근거 없음' : `확정 ${ev.counts.확정} · 추정 ${ev.counts.추정} · 미확인 ${ev.counts.미확인}${ev.watchTier ? ` · 디떱 감시 ${ev.watchTier}` : ''}`}</span></h3>
      {ev.empty ? (
        <div className="ws-evempty">{!hasMap ? '보유자 지도 배치에 없는 종목 — 디떱·운전 연결은 미관측.' : d ? `${sym}(${chainKo(chain)}) 지도에 디떱·MM·운전 지갑이나 메모가 없다 — 연결 없음이 아니라 아직 못 본 것(미관측).` : '지도 자료 대기 중…'}</div>
      ) : (
        <>
          {ev.nodes.length ? <EvidenceGraph ev={ev} onPick={onPick} sel={sel} /> : null}
          <div className="ws-evlegend">
            {(Object.keys(KIND_KO) as EvNode['kind'][]).map((k) => <span key={k}><b style={{ background: KIND_COL[k] }} />{KIND_KO[k]}</span>)}
            <span><i style={{ borderColor: BADGE_COL.확정 }} />확정(원장·라벨 승인)</span><span><i className="dash" style={{ borderColor: BADGE_COL.추정 }} />추정(메모·클러스터)</span><span><i className="dot" style={{ borderColor: BADGE_COL.미확인 }} />미확인</span>
            <span>· 상자를 누르면 지도에서 그 지갑을 고른다</span>
          </div>
          {ev.conclusion ? <div className="ws-evconc">→ {ev.conclusion}</div> : null}
          {ev.cross.length ? <div className="ws-chips" style={{ marginTop: 8 }}>{ev.cross.map((x) => <span key={x.raw} className="ws-chip b-추정" title={x.raw}>교차 토큰 {x.syms.join('·')} → 같은 입금주소 {x.n}곳</span>)}</div> : null}
          <ul className="ws-evlist" data-testid="ev-items">
            {items.map((it, i) => (
              <li key={i}><span className={'ws-chip sm b-' + it.badge}>{it.badge}</span>
                <span><b>{it.title}</b>{it.detail ? <span className="d"> — {it.detail}</span> : null}<span className="s">{it.src}</span>
                  {it.mapId && hasMap ? <a href="#" onClick={(e) => { e.preventDefault(); setSel(it.mapId!); }}>지도에서 보기</a> : null}
                  {it.link ? <a href={it.link} target="_blank" rel="noopener noreferrer">탐색기 ↗</a> : it.addr && it.addr.length > 20 && addrLink(explorer, chain, it.addr) ? <a href={addrLink(explorer, chain, it.addr)!} target="_blank" rel="noopener noreferrer">탐색기 ↗</a> : null}
                  {it.tx ? <a href={txLink(chain, it.tx, explorer) || '#'} target="_blank" rel="noopener noreferrer">tx ↗</a> : null}
                </span></li>
            ))}
          </ul>
          {ev.items.length > 8 ? <button className="ws-chip sm" style={{ marginTop: 8 }} onClick={() => setMore((v) => !v)}>{more ? '접기' : `더보기 (${ev.items.length - 8}건 더)`}</button> : null}
          {ev.note ? <details className="ws-fold" open><summary>분석 메모 원문(dwf_note)</summary><div className="ws-evnote" data-testid="dwf-note">{ev.note}</div></details> : null}
          {d?.dwf ? <div className="ws-sub">디떱 지갑 {d.dwf.n_wallets ?? '—'}곳 · 접촉 {d.dwf.touches ?? '—'}건 · 받은 양 {isNum(d.dwf.in_amt) ? kr(d.dwf.in_amt) : '—'} ({p2(d.dwf.in_pct)}) · 마지막 {d.dwf.last ? hm(d.dwf.last) : '없음'}</div> : null}
          {d?.drive?.length ? <div className="ws-sub">운전 의심 {d.drive.length}곳 · 기준 a 팀·MM 직수령 · b 거래소⇄지갑 순환 · c 펌프 전 매집→후 매도 · d 공통 자금원</div> : d ? <div className="ws-sub">온체인 운전 지갑 못 찾음(규칙 a~d 모두 미해당) — 메모 근거만</div> : null}
        </>
      )}
    </div>
  );
}

/* ───────── 팀·보유 ───────── */
function Tile({ k, v, s, dim }: { k: string; v: ReactNode; s?: ReactNode; dim?: boolean }) {
  return <div className="ws-cell"><div className="k">{k}</div><div className={'v' + (dim ? ' dim' : '')}>{v}</div>{s ? <div className="s">{s}</div> : null}</div>;
}
function TeamPanel({ d, tc, teamTs, teamMeta, row, now, t7, t30, t90, setSel, explorer, chain }: { d: any; tc: TeamCoin | null; teamTs: number | null; teamMeta: { days?: number; label_snapshot?: string; rules?: Record<string, unknown>; engine?: string; age_s?: number } | null; row: Row | null; now: number; t7: any; t30: any; t90: any; setSel: (s: string) => void; explorer: string | null; chain: string | null }) {
  const [moreSrc, setMoreSrc] = useState(false);
  const [moreEnt, setMoreEnt] = useState<Record<string, boolean>>({});
  const [moreDorm, setMoreDorm] = useState(false);
  const cov = tc ? coverage(tc) : null;
  const obs = tc ? observe(tc, now) : null;
  const groups = tc ? groupEntities(entities(tc)) : [];
  const c = d?.chips || {};
  const stack = [['team', '팀·금고', c.team], ['dwf', '디떱', c.dwf], ['drive', '운전', c.drive], ['mm', 'MM', c.mm], ['cex', '거래소', c.cex]] as [EvNode['kind'], string, number | undefined][];
  const stackSum = stack.reduce((s, [, , v]) => s + (isNum(v) ? v : 0), 0);
  const dormTop = (d?.dormant || []).slice().sort((a: any, b: any) => (b.pct || 0) - (a.pct || 0));
  const bySrc: any[] = t30.by_src || [];
  const flowTile = (lab: string, t: any) => <Tile key={lab} k={`${lab} 팀→거래소·DEX`} v={isNum(t.cex_pct) || isNum(t.dex_pct) ? ((t.cex_pct || 0) + (t.dex_pct || 0) === 0 ? '이동 0' : p2((t.cex_pct || 0) + (t.dex_pct || 0))) : '미측정'} s={isNum(t.cex_pct) || isNum(t.dex_pct) ? `거래소 ${p2(t.cex_pct)} · DEX ${p2(t.dex_pct)}${isNum(t.wd_pct) ? ` · 출금 ${p2(t.wd_pct)}` : ''}${t.partial ? ' · 원장 일부' : ''}` : '지도 배치 없음'} dim={!(isNum(t.cex_pct) || isNum(t.dex_pct))} />;
  return (
    <div className="ws-box" data-testid="team-panel">
      <h3>팀 물량 · 보유 구성 <span className="q">누가 쥐고, 7일간 어디로 갔나</span><span className="cnt">{tc ? `팀 요약 ${teamTs ? ageTxt(teamTs, now) : '시각 미기록'} · ${tc.status || ''}` : '팀 물량 추적 밖(미관측)'}</span></h3>
      {d ? (<>
        <div className="ws-stack" title="보유자 지도 칩(공급 %)">{stack.map(([k, ko, v]) => isNum(v) && v > 0 ? <i key={k} style={{ width: `${Math.max(1, (v / Math.max(stackSum, 1)) * 100)}%`, background: KIND_COL[k] }} title={`${ko} ${v.toFixed(2)}%`} /> : null)}{isNum(c.dormant) && c.dormant > 0 ? <i style={{ width: `${Math.min(30, c.dormant)}%`, background: 'repeating-linear-gradient(45deg,#5A6E9C 0 4px,transparent 4px 8px)' }} title={`잠자는 ${c.dormant.toFixed(1)}%`} /> : null}</div>
        <div className="ws-chips">{stack.map(([k, ko, v]) => <span key={k} className="ws-chip sm" style={{ borderColor: KIND_COL[k] }}>{ko} {pz(v, k === 'team' || k === 'cex' ? 1 : 2)}</span>)}<span className="ws-chip sm t-dim">총공급 기준 · 0 = 미측정</span><span className="ws-chip sm">잠자는 {p2(c.dormant, 1)}</span></div>
      </>) : null}
      <div className="ws-two">
        <div>
          <div className="ws-sub"><b>팀 묶음 → 거래소·DEX (지도 배치)</b></div>
          <div className="ws-cells">{d ? [flowTile('7일', t7), flowTile('30일', t30), flowTile('90일', t90)] : <Tile k="팀 묶음 흐름" v="미관측" s="지도 배치 없는 종목" dim />}</div>
          {bySrc.length ? (<>
            <div className="ws-sub">30일 보낸 쪽(by_src) {bySrc.length}곳</div>
            <ul className="ws-list">{(moreSrc ? bySrc : bySrc.slice(0, 3)).map((s: any) => <li key={s.addr}><a href="#" onClick={(e) => { e.preventDefault(); setSel(s.addr); }}>{s.name || shortAddr(s.addr)}</a><span className="m ws-mono">{shortAddr(s.addr)}</span><span className="r">{isNum(s.amt) ? kr(s.amt) : '—'} · {p2(s.pct)}</span></li>)}</ul>
            {bySrc.length > 3 ? <button className="ws-chip sm" onClick={() => setMoreSrc((v) => !v)}>{moreSrc ? '접기' : `더보기 (${bySrc.length - 3}곳)`}</button> : null}
          </>) : null}
          {t30.cex_by && Object.keys(t30.cex_by).length ? <div className="ws-sub">거래소별 30일(개수): {Object.entries(t30.cex_by).map(([k, v]) => `${k} ${kr(v)}`).join(' · ')}</div> : null}
          {d?.mm_flows ? <div className="ws-sub">MM 흐름 30일(개수): 바깥 {kr(d.mm_flows['30d']?.ext)} · 거래소 {kr(d.mm_flows['30d']?.cex)}{isNum(d.mm_flows['30d']?.cex_pct) ? ` (공급 ${p2(d.mm_flows['30d'].cex_pct)})` : ''} · DEX {kr(d.mm_flows['30d']?.dex)} · 보유 유지 {kr(d.mm_flows['30d']?.retained)}{d.mm_flows['30d']?.partial ? ' · 원장 일부' : ''}</div> : null}
          {d?.market ? <div className="ws-sub">시장 순유입 7일 {p2(d.market['7d']?.net_pct)} · 30일 {p2(d.market['30d']?.net_pct)} · 90일 {p2(d.market['90d']?.net_pct)}</div> : null}
          {d?.pumps?.length ? <div className="ws-sub">펌프 {d.pumps.length}회: {d.pumps.slice(0, 3).map((p: any) => `${hm(p.start)}→${hm(p.peak)} ${isNum(p.ret) ? (p.ret * 100).toFixed(0) + '%' : ''}`).join(' · ')}</div> : null}
        </div>
        <div>
          <div className="ws-sub"><b>팀 물량 추적(7일 원장)</b>{tc?.line ? ` · ${tc.line}` : ''}</div>
          {tc && cov && obs ? (<>
            <div className="ws-cells">
              <Tile k="추적 잔고(남음)" v={cov.heldNow != null ? kr(cov.heldNow) : '미측정'} s={`${cov.nBalKnown}/${cov.nListed}곳 잔고 확인${cov.nBalFailed ? ` · 조회 실패 ${cov.nBalFailed}곳(0 아님)` : ''}${cov.nNotListed ? ` · 미열람 ${cov.nNotListed}곳` : ''}`} dim={cov.heldNow == null} />
              <Tile k="7일 거래소 도착" v={kr(tc.cex || 0)} s={`${obs.n7}건 · ${usdKo(obs.usdCex7)}`} />
              <Tile k="7일 확인 스왑" v={kr(tc.dex_sell || 0)} s={`${obs.nSwap7}건 · ${usdKo(obs.usdSwap7)}`} />
              <Tile k="DEX 이동·미확인" v={kr((tc.dex_move || 0) + (tc.dex_unk || 0))} s={`브리지·그 밖 ${kr((tc.bridge || 0) + (tc.other || 0))}`} />
            </div>
            {cov.denom ? <div className="ws-stack" title={cov.denomKo}>{cov.segs.map((s) => s.share && s.share > 0 ? <i key={s.k} style={{ width: `${s.share * 100}%`, background: { held: '#58a6ff', cex: '#f85149', swap: '#f0883e', dexmove: '#d29922', other: '#5A6E9C' }[s.k] }} title={`${s.ko} ${kr(s.amt)} (${(s.share * 100).toFixed(1)}%)`} /> : null)}</div> : null}
            <div className="ws-sub">{cov.denomKo}{cov.note ? ` · ${cov.note}` : ''}{cov.remainingNote ? ` · ${cov.remainingNote}` : ''} · 관찰 <span className={'ws-chip sm t-' + obs.tone}>{obs.chip}</span> 48h {obs.n48}건</div>
            {tc.dormant ? <div className="ws-sub">잠자는 물량(팀 원장): {tc.dormant.n}곳 중 {tc.dormant.still}곳 아직 · {kr(tc.dormant.amt)} ({isNum(tc.dormant.pct) ? `공급 ${tc.dormant.pct.toFixed(1)}% · 분모 = 총공급` : '비율 미측정'})</div> : null}
            {groups.map((gp) => (
              <div key={gp.group}>
                <div className="ws-sub"><b>{gp.ko}</b> {gp.items.length}곳</div>
                <ul className="ws-list">{(moreEnt[gp.group] ? gp.items : gp.items.slice(0, 3)).map((e) => (
                  <li key={e.addr}><span className={'ws-chip sm b-' + (e.owner.cls === 'confirmed' || e.owner.cls === 'labeled' ? '확정' : e.owner.cls === 'external' || e.owner.cls === 'unverified' ? '미확인' : '추정')} title={`${e.owner.ko} · ${e.owner.source}`}>{CLS_KO[e.owner.cls]}</span>
                    <span>{e.labels[0] || shortAddr(e.addr)}</span><span className="m ws-mono">{shortAddr(e.addr)}</span>
                    <span className="r">{e.bal != null ? kr(e.bal) : '잔고 미조회'}{e.sums.cex.n ? ` · 거래소 ${e.sums.cex.n}건` : ''}{e.sums.dex_swap.n ? ` · 스왑 ${e.sums.dex_swap.n}건` : ''}</span></li>))}</ul>
                {gp.items.length > 3 ? <button className="ws-chip sm" onClick={() => setMoreEnt((m) => ({ ...m, [gp.group]: !m[gp.group] }))}>{moreEnt[gp.group] ? '접기' : `더보기 (${gp.items.length - 3}곳)`}</button> : null}
              </div>
            ))}
          </>) : <div className="ws-na">팀 물량 추적(/api/v2/flow/team)에 이 종목이 없다 — 미관측.</div>}
          {teamMeta ? <div className="ws-sub" data-testid="team-meta">팀 요약 {teamTs ? hours(now - teamTs) + ' 전' : '시각 미기록'} · 창 {teamMeta.days ?? '—'}일 · 라벨 스냅샷 {teamMeta.label_snapshot || '미기록'}{teamMeta.engine ? ` · 엔진 ${teamMeta.engine}` : ''}{teamMeta.rules && Object.keys(teamMeta.rules).length ? ` · 규칙 ${Object.entries(teamMeta.rules).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ')}` : ''}</div> : null}
        </div>
      </div>
      {d ? (
        <details className="ws-fold" open={dormTop.length > 0}><summary>잠자는 물량(지도) {dormTop.length}곳 · 공급 {p2(c.dormant, 1)} · 다시 움직임 {(d.woke || []).length}곳</summary>
          {dormTop.length ? <ul className="ws-list">{(moreDorm ? dormTop : dormTop.slice(0, 5)).map((x: any) => <li key={x.addr}><a href="#" onClick={(e) => { e.preventDefault(); setSel(x.addr); }} className="ws-mono">{shortAddr(x.addr)}</a><span className="m">← {x.src_label || x.src || '출처 미기록'} · {x.idle_days ?? '—'}일 · {x.kind || ''}</span><span className="r">{kr(x.amount)} · {p2(x.pct)}</span></li>)}</ul> : <div className="ws-na">잠자는 지갑 없음(기준: 90일 미이동)</div>}
          {dormTop.length > 5 ? <button className="ws-chip sm" onClick={() => setMoreDorm((v) => !v)}>{moreDorm ? '접기' : `더보기 (${dormTop.length - 5}곳)`}</button> : null}
          {(d.woke || []).length ? <ul className="ws-list">{d.woke.map((x: any) => <li key={x.addr + x.first_ts}><span className="ws-chip sm t-warn">다시 움직임</span><a href="#" onClick={(e) => { e.preventDefault(); setSel(x.addr); }} className="ws-mono">{shortAddr(x.addr)}</a><span className="m">{x.idle_before ?? '—'}일 자다가 · {x.first_ts ? hm(x.first_ts) : ''} → {txt(x.to) || '미기록'}</span><span className="r">{kr(x.amt)} · {p2(x.pct)}</span></li>)}</ul> : null}
        </details>) : null}
      {tc?.dormant?.woke?.length ? <ul className="ws-list">{tc.dormant.woke.slice(0, 5).map((w) => <li key={w.addr + w.ts}><span className="ws-chip sm t-warn">팀 원장 깨어남</span><span>{w.label || shortAddr(w.addr)}</span><span className="m">{w.days ?? '—'}일 · {hm(w.ts)} → {txt(w.dest) || '미기록'}{w.swap ? ' · 스왑' : ''}</span><span className="r">{w.usd != null ? usdKo(w.usd) : '—'}</span></li>)}</ul> : null}
      {tc?.wallets?.length ? <details className="ws-fold"><summary>추적 지갑 {tc.wallets.length}곳 전체</summary><ul className="ws-list">{tc.wallets.map((w) => <li key={w.addr}><span>{w.label}</span><span className="m ws-mono">{shortAddr(w.addr)}{w.cat ? ` · ${w.cat}` : ''}</span><span className="r">{w.bal != null ? kr(w.bal) : '잔고 미조회'}</span>{addrLink(explorer, chain || tc.chain, w.addr) ? <a href={addrLink(explorer, chain || tc.chain, w.addr)!} target="_blank" rel="noopener noreferrer" className="ws-lnk">탐색기 ↗</a> : null}</li>)}</ul></details> : null}
    </div>
  );
}

/* ───────── 사건 · 알림 · 바스켓 ───────── */
function EventsPanel({ d, tc, watchRow, row, now, explorer, chain, sym }: { d: any; tc: TeamCoin | null; watchRow: any; row: Row | null; now: number; explorer: string | null; chain: string | null; sym: string }) {
  const [more, setMore] = useState(false);
  const [openBasket, setOpenBasket] = useState(false);
  const bk = useJson<any>(openBasket && row?.in.basket ? `/api/v2/basket?sym=${sym}` : null, 0);
  const evs = (tc?.events || []).slice().sort((a, b) => b.ts - a.ts);
  const shown = more ? evs : evs.slice(0, 5);
  return (
    <div className="ws-box" data-testid="events-panel">
      <h3>사건 · 알림 <span className="q">팀 원장 7일 이동 · 감시 척추 · 마지막 알림 · 바스켓 사건</span><span className="cnt">{evs.length}건 팀 이동</span></h3>
      <div className="ws-two">
        <div>
          <div className="ws-sub"><b>팀 지갑 이동(7일 원장)</b></div>
          {tc ? (shown.length ? (<>
            <ul className="ws-list">{shown.map((e, i) => { const sem = evSem(e); return (
              <li key={e.tx || i}><span className="m">{hm(e.ts)}</span><span className={'ws-chip sm t-' + sem.tone}>{sem.label}</span><span>{e.src || shortAddr(e.wallet)} → {evWhere(e)}</span>{e.hops ? <span className="m">{e.hops}홉</span> : null}<span className="r">{e.amt != null ? kr(e.amt) : '—'}{e.usd != null ? ` · ${usdKo(e.usd)}` : ''}</span>{txLink(chain || tc.chain, e.tx, explorer) ? <a href={txLink(chain || tc.chain, e.tx, explorer)!} target="_blank" rel="noopener noreferrer" className="ws-lnk">tx ↗</a> : null}</li>); })}</ul>
            {evs.length > 5 ? <button className="ws-chip sm" onClick={() => setMore((v) => !v)}>{more ? '접기' : `더보기 (${evs.length - 5}건)`}</button> : null}
          </>) : <div className="ws-na">7일간 팀 지갑 이동 없음{tc.last_risky ? ` · 마지막 위험 이동 ${hm(tc.last_risky)}` : ''}</div>) : <div className="ws-na">팀 물량 추적 밖 — 미관측</div>}
        </div>
        <div>
          <div className="ws-sub"><b>감시 통합</b></div>
          {watchRow ? (<ul className="ws-list">
            <li><span className="m">척추 최근</span>{watchRow.spine?.title ? <span>{watchRow.spine.title}<span className="m"> · {[watchRow.spine.tier, watchRow.spine.watcher, watchRow.spine.ts ? hours(now - watchRow.spine.ts) + ' 전' : ''].filter(Boolean).join(' · ')}</span></span> : <span className="ws-na">{watchRow.spine?.reason || '없음'}</span>}</li>
            <li><span className="m">마지막 알림</span>{watchRow.lastAlert?.ts ? <span><span className={'ws-chip sm t-' + sevTone(watchRow.lastAlert.severity)}>{SEV_KO[watchRow.lastAlert.severity] || watchRow.lastAlert.severity}</span> {watchRow.lastAlert.title}<span className="m"> · {watchRow.lastAlert.watcher || ''} · {hours(now - watchRow.lastAlert.ts)} 전{watchRow.lastAlert.tsExact ? '' : '(추정)'}</span></span> : <span className="ws-na">{watchRow.lastAlert?.reason || '없음'}</span>}</li>
            <li><span className="m">크라임 점수</span>{watchRow.crime?.grade ? <span><span className={'ws-chip sm t-' + gradeTone(watchRow.crime.grade)}>{watchRow.crime.grade} · {watchRow.crime.score}</span><span className="m"> {watchRow.crime.detail || watchRow.crime.reason || ''}</span></span> : <span className="ws-na">{watchRow.crime?.reason || '미측정'}</span>}</li>
            {watchRow.crime?.localEvents?.length ? <li><span className="m">위험 사건</span><span>{watchRow.crime.localEvents.map((x: any, i: number) => <span key={i} className="ws-chip sm t-bad">{typeof x === 'string' ? x : x.title || x.type || JSON.stringify(x)}</span>)}</span></li> : null}
            <li><span className="m">바이낸스 라벨</span>{watchRow.binanceTag?.tags?.length ? <span>{watchRow.binanceTag.tags.map((t: string) => <span key={t} className="ws-chip sm">{t}</span>)}<span className="m"> {watchRow.binanceTag.direction || ''} · {watchRow.binanceTag.updatedTs ? hours(now - watchRow.binanceTag.updatedTs) + ' 전' : ''}</span></span> : <span className="ws-na">{watchRow.binanceTag?.reason || watchRow.binanceTag?.state || '없음'}</span>}</li>
            <li><span className="m">가격</span>{watchRow.price?.px != null ? <span>{fmtPx(watchRow.price.px)} · 24H {fmtPct(watchRow.price.chg)} · 거래대금 {fmtUsd(watchRow.price.vol)}<span className="m"> · 출처 {watchRow.price.detail || '가격판(board) — 거래소·마켓 미기록(바이낸스 현물로 단정하지 않음)'}</span></span> : <span className="ws-na">{watchRow.price?.reason || '미측정'}</span>}</li>
          </ul>) : <div className="ws-na">워치리스트 밖 — 감시 통합은 이 종목을 보지 않는다(0 아님·안 봄).</div>}
        </div>
      </div>
      {row?.in.basket ? (
        <details className="ws-fold" onToggle={(e) => setOpenBasket((e.target as HTMLDetailsElement).open)}><summary>바스켓(옛 운전 종목 화면) 상세 — 판정 딱지 {row.verdict || row.basketStatus || ''}{row.basketTier ? ` · ${row.basketTier}` : ''} · 판정일 {row.basketVerdictDate || '미기록'}{(daysSince(row.basketVerdictDate, now) ?? 99) > 7 ? ` (${daysSince(row.basketVerdictDate, now) ?? '?'}일 정체 · 사건·비율은 갱신돼도 딱지는 그대로)` : ''}{row.basketStale ? ' · 홀더 스냅샷 낡음' : ''}{row.basketAct ? ` · 할 일 ${row.basketAct}` : ''}</summary>
          <div className="ws-sub">운전 14종 = config/watch_basket.json 수동 목록(10-19) · 판정 딱지 = basket_verdicts_20261019.json(10-20 이후 갱신 없음) · 비율은 총공급 기준.</div>
          {!openBasket ? null : !bk.data && !bk.err ? <Loading what="바스켓 상세" /> : bk.err ? <Failed why={bk.err} /> : <BasketDetail b={bk.data} now={now} />}
        </details>) : <div className="ws-sub">바스켓(운전 종목) 밖 — 바스켓 판정·구성 미관측</div>}
    </div>
  );
}
const CAT_KO: Record<string, string> = { cex: '거래소', team: '팀', lock: '락·베스팅', mm: 'MM', insider: '내부자·관련', infra: 'LP·브리지·라우터', contract: '컨트랙트(미상)', unknown: '미분류', unmeasured: '미측정', burn: '소각' };
const CAT_COL: Record<string, string> = { cex: '#f85149', team: '#58a6ff', lock: '#2f81f7', mm: '#a371f7', insider: '#d29922', infra: '#9DB2DE', contract: '#5A6E9C', unknown: '#3A4B73', unmeasured: 'transparent', burn: '#2A3C66' };
function BasketDetail({ b, now }: { b: any; now: number }) {
  const c = b?.coin; if (!c) return <div className="ws-na">바스켓 상세 없음</div>;
  const fv = c.fverdict || {};
  return (
    <div data-testid="basket-detail">
      <div className="ws-sub">바스켓 자료 {b.age_s != null ? hours(b.age_s) + ' 전' : '시각 미기록'}{b.watch ? ` · 감시 ${b.watch.live ? '살아 있음' : '죽음'}${b.watch.stale ? '(낡음)' : ''}` : ''}</div>
      <div className="ws-sub">{c.status ? <>엔진 상태 <b>{c.status}</b> · </> : null}체인 {Array.isArray(c.chains) && c.chains.length ? c.chains.join(', ') : '미기록'}{Array.isArray(c.hold_src) && c.hold_src.length ? ` · 홀더 원천 ${c.hold_src.join(', ')}` : ''}{c.tier ? ` · ${c.tier === 'secondary' ? '보조' : '주'} 바스켓` : ''}</div>
      <div className="ws-mid"><span className={'ws-vd v-' + (fv.big || '미측정')}>{fv.big || c.verdict || '미측정'}</span>{fv.sub ? ` · ${fv.sub}` : ''}{fv.why ? <div className="ws-sub">{fv.why}</div> : null}{fv.act ? <div className="ws-sub"><b>할 일</b> {fv.act}</div> : null}{fv.confirm ? <div className="ws-sub"><b>바뀌는 신호</b> {fv.confirm}</div> : null}</div>
      <div className="ws-sub">보유 구성 — <b>총공급 기준</b>(유통량 아님) · 홀더 스냅샷 {c.hold_age != null ? hours(c.hold_age) + ' 전' : '없음'}{c.stale || (c.hold_age != null && c.hold_age > STALE_S) ? <span className="ws-chip sm t-warn">낡음(7일+ 또는 미사용)</span> : null} · 미측정 칸은 빗금(0 아님)</div>
      {c.comp?.length ? (<><div className="ws-stack">{c.comp.map((x: any) => isNum(x.pct) && x.pct > 0 ? <i key={x.k} style={{ width: `${x.pct}%`, background: CAT_COL[x.k] || '#5A6E9C', outline: x.k === 'unmeasured' ? '1px dashed #5A6E9C' : undefined }} title={`${CAT_KO[x.k] || x.k} ${x.pct.toFixed(1)}%`} /> : null)}</div>
        <div className="ws-chips">{c.comp.map((x: any) => <span key={x.k} className="ws-chip sm" style={{ borderColor: CAT_COL[x.k] }}>{CAT_KO[x.k] || x.k} {fmtPct(x.pct)}</span>)}</div></>) : null}
      <div className="ws-cells">
        <Tile k="상위 10 · 20" v={`${fmtPct(c.top10)} · ${fmtPct(c.top20)}`} s={c.top20_cov != null ? `덮개 ${fmtPct(c.top20_cov)}` : undefined} />
        <Tile k="라벨 지갑" v={c.lab ? `${c.lab.n}곳 ${fmtPct(c.lab.pct)}` : '미측정'} s={c.lab ? `잔고 있음 ${c.lab.n_bal} · 0 ${c.lab.n_zero} · 움직임 ${c.lab.n_moved}` : undefined} dim={!c.lab} />
        <Tile k="시총 · FDV" v={`${fmtUsd(c.mc)} · ${fmtUsd(c.fdv)}`} s={c.px != null ? `${fmtPx(c.px)} · 24H ${fmtPct(c.chg24)}` : undefined} />
        <Tile k="24h 사건" v={c.ev_n24 ?? '—'} s={c.ev_top ? String(c.ev_top) : isNum(c.ev_last?.ts ?? c.ev_last) ? `마지막 ${hours(now - (c.ev_last?.ts ?? c.ev_last))} 전${c.ev_last?.title ? ` · ${c.ev_last.title}` : ''}` : '사건 기록 없음'} />
      </div>
      {c.flags?.length ? <div className="ws-chips">{c.flags.map((f: any, i: number) => <span key={i} className={'ws-chip sm t-' + (f.lv === 'bad' || f.lv === 'hard' ? 'bad' : f.lv === 'warn' ? 'warn' : 'mut')}>{f.t}</span>)}</div> : null}
      {c.flows ? <div className="ws-sub">흐름 1일 들어옴 {fmtUsd(c.flows.d1?.in_usd)}({c.flows.d1?.in_n ?? 0}) · 나감 {fmtUsd(c.flows.d1?.out_usd)}({c.flows.d1?.out_n ?? 0}) · 7일 들어옴 {fmtUsd(c.flows.d7?.in_usd)} · 나감 {fmtUsd(c.flows.d7?.out_usd)}</div> : <div className="ws-sub">흐름 미측정{b.flows_note ? ` · ${b.flows_note}` : ''}</div>}
      {c.flows?.last?.length ? <div className="ws-sub">최근 거래소 입금: {c.flows.last.slice(0, 6).map((l: any) => `${hm(l.t)} ${l.w || ''} ${CAT_KO[l.cat] || l.cat || ''}→${l.venue || '?'} ${fmtUsd(l.usd)}`).join(' · ')}</div> : null}
      {c.flows?.by?.length ? <ul className="ws-list">{c.flows.by.slice(0, 6).map((x: any, i: number) => <li key={i}><span>{CAT_KO[x.cat] || x.cat}{x.venue ? ` · ${x.venue}` : ''}</span><span className="r">7일 {fmtUsd(x.usd7)} ({x.n7}건) · 1일 {fmtUsd(x.usd1)}</span></li>)}</ul> : null}
      {c.events?.length ? (<><div className="ws-sub"><b>사건</b> {c.events.length}건</div><ul className="ws-list">{c.events.slice(0, 8).map((e: any, i: number) => <li key={i}><span className="m">{hm(e.ts)}</span><span className={'ws-chip sm t-' + (e.sev === 'bad' || e.sev === 'high' || e.sev === 'critical' || e.sev >= 3 ? 'bad' : e.sev === 'warn' || e.sev === 2 ? 'warn' : 'mut')}>{e.rule || e.sev}</span><span>{e.title}{e.who ? ` · ${e.who}` : ''}</span><span className="m">{e.meaning || e.what || ''}</span>{e.first_ts ? <span className="m" title="최근 묶음(최대 12건)의 첫 시각 — 최초 발생이 아니다. 더 이른 급증은 팀 원장 사건·자금 추적에서 본다">묶음 시작 {hm(e.first_ts)}(최근 {e.n || 1}건 중 첫 · 최초 아님)</span> : null}{e.rule === 'X3' || /거래량/.test(e.title || '') ? <span className="m" title="사건 문구의 거래소 이름은 API 문구 그대로 — 가격 원천(price_1h.db 거래소·마켓)은 사건에 기록돼 있지 않다">소스 라벨은 사건 문구 그대로(가격 원천 미기록)</span> : null}<span className="r">{e.usd != null ? fmtUsd(e.usd) : ''}{e.pct != null ? ` · ${fmtPct(e.pct)}` : ''}{e.n > 1 ? ` · ${e.n}회` : ''}</span></li>)}</ul></>) : null}
      {c.moved?.length ? (<><div className="ws-sub"><b>움직인 라벨 지갑</b> {c.moved.length}곳</div><ul className="ws-list">{c.moved.slice(0, 6).map((m: any) => <li key={m.a}><span>{m.name || shortAddr(m.a)}</span><span className="m ws-mono">{shortAddr(m.a)} · {m.ch}</span><span>→ {m.where}</span><span className="r">{m.out != null ? kr(m.out) : ''}</span>{m.follow?.length ? <span className="m">따라감 {m.follow.map((f: any) => f.name || shortAddr(f.a)).join(', ')}</span> : null}</li>)}</ul></>) : null}
      {c.top?.length ? <details className="ws-fold"><summary>상위 보유 {c.top.length}곳</summary><ul className="ws-list">{c.top.map((t: any) => <li key={t.a}>{(() => { const o = ownerClass(t.ch, t.a, t.cat, t.lab); const b = o.cls === 'confirmed' ? '확정' : o.cls === 'external' || o.cls === 'unverified' ? '미확인' : '추정'; return <span className={'ws-chip sm b-' + b} title={`${o.ko} · ${o.source}${t.conf ? ` · 엔진 확신 ${t.conf}` : ''} — 확정은 라벨 근거 등록부만`}>{b} · {CAT_KO[t.cat] || t.cat}</span>; })()}<span>{t.lab || shortAddr(t.a)}</span><span className="m ws-mono">{t.a_short || shortAddr(t.a)} · {t.ch}</span><span className="r">{fmtPct(t.pct)}{t.ov ? ' · 수동' : ''}</span></li>)}</ul></details> : null}
      {c.hold?.length ? <div className="ws-sub">보유 원천: {c.hold.map((h: any) => `${h.src} ${h.chain}${h.ts ? ' ' + hours(now - h.ts) + ' 전' : ''}${h.partial ? '(일부)' : ''}`).join(' · ')}</div> : null}
      {c.valid ? <div className="ws-sub">라벨 검증 {c.valid.ok ? '통과' : '문제'} · 심각 {c.valid.hard_n ?? 0} · 주의 {c.valid.warn_n ?? 0}{c.valid.items?.length ? ` · ${c.valid.items.slice(0, 3).map((x: any) => `${x.chk} ${x.a_short || ''}${x.ev ? ` (${x.ev})` : ''}`).join(', ')}` : ''}</div> : null}
      {c.notes?.length ? <div className="ws-sub">{c.notes.join(' · ')}</div> : null}
    </div>
  );
}
