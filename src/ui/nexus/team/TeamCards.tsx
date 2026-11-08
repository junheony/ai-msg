/**
 * 팀 물량 — 허브 네이티브 카드 (nexus-native.vite.ts OVERRIDES: app/coins/team/page.tsx → 이 파일).
 *  원본(대시보드 b8b1207 app/coins/team/page.tsx)의 자료(/api/v2/flow/team)·링크·자세히 내용은 전부 남기고,
 *  굵은 문단 + 100% 막대 대신 "관찰(잔고·7일 이동) / 소유 근거 등급 / 매도 추정(스왑 확인)" 을 갈라서 보여준다.
 *  - 라벨은 소유 증거가 아니다: 근거 등록부(11-05)에 있는 주소만 '확정', 감사 분류(11-09)는 '외부 태그·소유 미확증' / '추정', 나머지 '미확정'.
 *  - 거래소 도착 ≠ 매도 · 컨트랙트 이동 ≠ 스왑 · swap=null 은 미확인. 분모(추적 잔고+7일 유출)를 적고, 0 이면 비율을 만들지 않는다.
 *  - 출처 패널: 스냅샷 근거 + 엔진 라벨 출처(/api/v2/dossier, 요청 시) — 읽기만 한다.
 *  보존: ?sym= 딥링크·뒤로 · 종목/자금 추적/보유자 지도 링크 · tx·탐색기·누구·왜·자금 추적 링크 · 엔진 요약문·판정·잠자던 지갑·규칙 메타.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Shell from '@nexus-dash/components/v2/Shell';
import { Failed, Loading, useJson as _useJson } from '@nexus-dash/components/v2/ui';
import Link from '../shims/link';
import { __nxFetch } from '../shims/fetch';
import {
  AUDIT, REGISTRY,
} from './label-evidence';
import {
  CLS_KO, FILTER_KO, SORT_KO, applyView, coverage, engineTone, entities, evSem, evWhere, evidenceCounts, explorerBase, groupEntities, hm, isNum, kr, observe, pct, recentAcross, shortAddr, usd,
  type Coin, type Entity, type Ev, type Filter, type Rec, type SortKey, type TeamApi, type Woke,
} from './team';
import './team-cards.css';

const useJson = _useJson as <T>(url: string | null, everyMs?: number) => { data: T | null; err: string | null; at: number | null; loading: boolean };

/* ───────── 작은 조각 ───────── */
function Chip({ tone, children, title }: { tone?: string; children: ReactNode; title?: string }) {
  return <span className={'tc-chip' + (tone ? ' t-' + tone : '')} title={title}>{children}</span>;
}
const CLS_TONE: Record<string, string> = { confirmed: 'ok', external: 'warn', inferred: 'warn', labeled: 'mut', watch: 'mut', unverified: 'mut' };

/** 사건 한 줄 — 원본 Ev 의 글자(지갑 → 어디로 · 시각 · 개수 · $ · tx · 누구·왜) + 뜻 라벨 */
function EvLine({ e, ex, sym, chain, showSym }: { e: Ev; ex: string | null; sym: string; chain: string; showSym?: boolean }) {
  const s = evSem(e);
  return (
    <div className={'tc-ev k-' + s.code + (e.role === 'routine' ? ' rt' : '')}>
      <div className="l1">{showSym ? <b className="sym">{sym}</b> : null}<span className="w">{e.wallet}</span> → {evWhere(e)}</div>
      <div className="l2">
        {hm(e.ts)} · {kr(e.amt)}개{isNum(e.usd) ? ` (${usd(e.usd)})` : ''}
        {e.tx && ex ? <> · <a href={`${ex}/tx/${e.tx}`} target="_blank" rel="noreferrer">tx({chain})</a></> : null}
        {e.role === 'routine' ? ' · 평상 흐름' : ''}
        {e.src ? <> · <Link href={`/coins/wallet?c=${sym}&a=${e.src}&ch=${chain}`}>누구·왜 →</Link></> : null}
      </div>
    </div>
  );
}

/* ───────── 출처 패널(주소 하나) ───────── */
type Dossier = { ok?: boolean; who?: { role?: string; label?: string; conf?: number; conf_ko?: string; how?: string[]; forensic?: { cls?: string; name?: string; conf?: string; ev?: string[] } | null }; why?: { code?: string; ko?: string; conf?: string; ev?: string } | null; ts?: number };
function Provenance({ ent }: { ent: Entity }) {
  const o = ent.owner;
  const [dos, setDos] = useState<{ state: 'idle' | 'loading' | 'ok' | 'err'; d?: Dossier; err?: string }>({ state: 'idle' });
  const load = async () => {
    setDos({ state: 'loading' });
    try {
      const r = await __nxFetch(`/api/v2/dossier?c=${encodeURIComponent(ent.sym)}&a=${encodeURIComponent(ent.addr)}&ch=${encodeURIComponent(ent.chain)}`);
      const j = (await r.json()) as Dossier;
      if (!r.ok || j?.ok === false) setDos({ state: 'err', err: `HTTP ${r.status}` });
      else setDos({ state: 'ok', d: j });
    } catch (e: any) { setDos({ state: 'err', err: String(e?.message || e) }); }
  };
  const ex = (o.audit?.external || {}) as Record<string, string | boolean | null>;
  return (
    <div className="tc-prov" data-testid={`prov-${ent.addr.slice(-4)}`}>
      <div className="tc-prov-row"><span className="k">근거 등급</span><span>{o.ko} · 묶음 {o.groupKo}</span></div>
      <div className="tc-prov-row"><span className="k">원문 라벨</span><span>{ent.labels.length ? ent.labels.map((l, i) => <code key={i}>{l}</code>) : <i>없음</i>}{ent.events.length && !ent.inWallets ? ' (사건 라벨은 20자 잘림)' : ''}</span></div>
      <div className="tc-prov-row"><span className="k">출처 · 시각</span><span>{o.source}{o.asof ? ` · ${o.asof}` : ' · 시각 없음'}</span></div>
      {o.registry ? (
        <div className="tc-prov-row"><span className="k">확정 근거</span><span>{o.registry.cat} · {o.registry.type} · <a href={o.registry.ref} target="_blank" rel="noreferrer">원문</a> · {o.registry.note} · {REGISTRY.approved}</span></div>
      ) : null}
      {o.audit ? (<>
        <div className="tc-prov-row"><span className="k">감사 분류</span><span>{o.audit.class} · 주체 {o.audit.actor} · 팀 가정 {o.audit.team_assumption}{ex.owner_verified === false ? ' · 소유 확인 안 됨' : ''}</span></div>
        <div className="tc-prov-row"><span className="k">외부 태그</span><span>{Object.entries(ex).filter(([k]) => k !== 'url').map(([k, v]) => `${k}=${v === null ? '없음' : String(v)}`).join(' · ') || '없음'}{typeof ex.url === 'string' ? <> · <a href={ex.url} target="_blank" rel="noreferrer">탐색기</a></> : null}</span></div>
        <div className="tc-prov-row"><span className="k">내부 라벨 출처</span><ul>{o.audit.sources.map((s, i) => <li key={i}>{[s.file, s.line !== undefined ? `L${s.line}` : null, s.cat ? `cat=${s.cat}` : null, s.conf ? `conf=${s.conf}` : null, s.date || s.relabeled || s.relabel || s.first_commit || s.label_ts || null, s.git || null, s.prev_label ? `이전 '${s.prev_label}'` : null, s.note || s.basis || null].filter(Boolean).join(' · ')}</li>)}</ul></div>
        <div className="tc-prov-row"><span className="k">주의</span><span>{o.audit.caveat}</span></div>
        <div className="tc-prov-row"><span className="k">감사 기준</span><span>{AUDIT.asof} · 라벨 스냅샷 {AUDIT.label_snapshot}</span></div>
      </>) : null}
      {!o.registry && !o.audit ? <div className="tc-prov-row"><span className="k">확신 · 사유</span><span>알 수 없음 — 등록부·감사에 없는 주소. 라벨 글자만 있고 소유 증거는 표시된 것이 없다.</span></div> : null}
      <div className="tc-prov-row"><span className="k">엔진 라벨 출처</span><span>
        {dos.state === 'idle' ? <button type="button" className="tc-btn" onClick={load}>불러오기(/api/v2/dossier)</button> : null}
        {dos.state === 'loading' ? '불러오는 중…' : null}
        {dos.state === 'err' ? <>못 읽음 — {dos.err} <button type="button" className="tc-btn" onClick={load}>다시</button></> : null}
        {dos.state === 'ok' && dos.d ? (
          <span className="tc-dos">
            <div>엔진 라벨 <code>{dos.d.who?.label || '—'}</code> · 역할 {dos.d.who?.role || '—'} · 라벨 식별 확신 {dos.d.who?.conf_ko || '—'} <i>(라벨이 맞다는 확신이지 소유 증거 아님)</i></div>
            {dos.d.who?.how?.length ? <ul>{dos.d.who.how.map((h, i) => <li key={i}>{h}</li>)}</ul> : <div>출처 문장 없음</div>}
            {dos.d.who?.forensic?.ev?.length ? <div>포렌식 {dos.d.who.forensic.cls || ''}/{dos.d.who.forensic.conf || ''}: {dos.d.who.forensic.ev.join(' · ')}</div> : null}
            {dos.d.why?.ko ? <div>엔진 해석: {dos.d.why.ko} · 확신 {dos.d.why.conf || '—'}{dos.d.why.ev ? ` — ${dos.d.why.ev}` : ''}</div> : null}
            <div className="dim">받은 시각 {hm(dos.d.ts)} KST</div>
          </span>
        ) : null}
      </span></div>
    </div>
  );
}

/* ───────── 주체 한 줄 ───────── */
function EntityRow({ ent, ex }: { ent: Entity; ex: string | null }) {
  const o = ent.owner;
  const s = ent.sums;
  const parts: string[] = [];
  if (s.cex.n || s.cex_med.n) parts.push(`거래소 도착 ${s.cex.n + s.cex_med.n}건 ${usd(s.cex.usd + s.cex_med.usd) || kr(s.cex.amt + s.cex_med.amt) + '개'}`);
  if (s.dex_swap.n) parts.push(`확인 스왑 ${s.dex_swap.n}건 ${usd(s.dex_swap.usd) || kr(s.dex_swap.amt) + '개'}`);
  if (s.dex_unk.n) parts.push(`DEX 미확인 ${s.dex_unk.n}건`);
  if (s.dex_move.n) parts.push(`컨트랙트 이동 ${s.dex_move.n}건`);
  if (s.move.n || s.bridge.n) parts.push(`이동 ${s.move.n + s.bridge.n}건`);
  const bal = ent.inWallets ? (ent.bal === null ? <span className="t-warn">잔고 조회 실패(0 아님)</span> : <>{kr(ent.bal)}개</>) : <span className="dim">잔고 미추적(이동만 관찰)</span>;
  return (
    <details className="tc-ent">
      <summary>
        <Chip tone={CLS_TONE[o.cls]}>{o.ko}</Chip>
        <span className="lbl" title={ent.labels.join(' / ')}>{ent.labels[0] || shortAddr(ent.addr)}</span>
        {ent.labels.length > 1 ? <span className="dim">+{ent.labels.length - 1}라벨</span> : null}
        <span className="bal">{bal}</span>
        <span className="sum">{parts.length ? parts.join(' · ') : '7일 이동 없음'}{ent.lastTs ? ` · 마지막 ${hm(ent.lastTs)}` : ''}</span>
        {ex ? <a className="addr" href={`${ex}/address/${ent.addr}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{shortAddr(ent.addr)}</a> : <span className="addr">{shortAddr(ent.addr)}</span>}
      </summary>
      <Provenance ent={ent} />
    </details>
  );
}

/* ───────── 종목 카드 ───────── */
function CoinCard({ c, open, nowSec }: { c: Coin; open: boolean; nowSec: number }) {
  const ex = explorerBase(c);
  const cv = useMemo(() => coverage(c), [c]);
  const ob = useMemo(() => observe(c, nowSec), [c, nowSec]);
  const ents = useMemo(() => entities(c), [c]);
  const groups = useMemo(() => groupEntities(ents), [ents]);
  const evs = c.events || [];
  const first = evs.find((e) => e.role !== 'routine' && ['cex', 'cex_med', 'dex_unk', 'dex_swap'].includes(evSem(e).code)) || evs[0];
  const nTeamConfirmed = ents.filter((e) => e.owner.cls === 'confirmed').length;
  const nMmEv = ents.filter((e) => e.owner.group === 'mm').reduce((n, e) => n + e.events.length, 0);
  return (
    <section className={'tc-card t-' + ob.tone} id={`tc-${c.sym}`} data-testid={`card-${c.sym}`}>
      <header className="tc-head">
        <div className="tc-title">
          <Link href={`/coins/team?sym=${c.sym}`} carry={false}><b>{c.sym}</b></Link><span className="chain">{c.chain}</span>
          {c.held ? <Chip tone="acc" title="우리가 보유한 코인(규칙 held)">보유</Chip> : null}
        </div>
        <div className="tc-obs-chip">
          <Chip tone={ob.tone}>{ob.chip}</Chip>
          <Chip tone={engineTone(c.status)} title="엔진 규칙(≥$20K 거래소·DEX 도착, 스왑 미확인 포함) — 매도 확인이 아님">엔진 판정 · {c.status}</Chip>
        </div>
      </header>

      <div className="tc-grid">
        <div className="tc-cell"><span className="k">추적 잔고</span><b>{cv.heldNow === null ? '모름' : kr(cv.heldNow) + '개'}</b><span className="s">지갑 {cv.nBalKnown}/{cv.nListed}곳 조회{cv.nNotListed ? ` · 미표시 ${cv.nNotListed}곳(MM·초과)` : ''}</span></div>
        <div className="tc-cell"><span className="k">7일 거래소 도착</span><b>{kr(c.cex)}개</b><span className="s">{ob.usdCex7 ? usd(ob.usdCex7) + ' · ' : ''}입금 ≠ 매도</span></div>
        <div className="tc-cell"><span className="k">7일 확인 스왑</span><b>{kr(c.dex_sell)}개</b><span className="s">{ob.nSwap7 ? `${ob.nSwap7}건 ${usd(ob.usdSwap7)}` : '대금 회수 확인된 것 없음'}</span></div>
        <div className="tc-cell"><span className="k">7일 DEX 이동·미확인</span><b>{kr((c.dex_move || 0) + (c.dex_unk || 0))}개</b><span className="s">이동 {kr(c.dex_move)} · 미확인 {kr(c.dex_unk)}</span></div>
      </div>

      {cv.denom !== null ? (
        <div className="tc-barw" data-testid={`bar-${c.sym}`}>
          <div className="tc-bar" role="img" aria-label={`분모 ${kr(cv.denom)}개`}>{cv.segs.map((s) => (s.share !== null && s.share > 0.002 ? <i key={s.k} className={'s-' + s.k} style={{ width: s.share * 100 + '%' }} /> : null))}</div>
          <div className="tc-leg">
            {cv.segs.filter((s) => s.amt > 0).map((s) => <span key={s.k}><i className={'d s-' + s.k} />{s.ko} {pct(s.share)}</span>)}
            <span className="den">분모 {kr(cv.denom)}개 = {cv.denomKo}</span>
          </div>
          {cv.remainingNote ? <div className="tc-note">{cv.remainingNote}: 남음 {kr(cv.remaining)}개 / 추적 잔고 {kr(cv.heldNow)}개</div> : null}
          {cv.note ? <div className="tc-note t-warn">{cv.note}</div> : null}
        </div>
      ) : (
        <div className="tc-nodenom" data-testid={`nodenom-${c.sym}`}>비율 없음 — {cv.note}</div>
      )}

      {c.dormant?.n ? (
        <div className={'tc-dorm' + (c.dormant.woke?.length ? ' woke' : '')}>
          잠자던 지갑 {c.dormant.still}곳 그대로 · {kr(c.dormant.amt)}개{isNum(c.dormant.pct) ? ` (공급 ${c.dormant.pct.toFixed(1)}% · 분모 = 총공급)` : ''}
          {c.dormant.woke?.length ? <b> · 30일 깨어남 {c.dormant.woke.length}곳</b> : null}
        </div>
      ) : null}

      <div className="tc-ents">
        <div className="tc-sec">주체 {ents.length}곳 · 확정 {nTeamConfirmed} · MM 쪽 이동 {nMmEv}건 <span className="dim">(라벨 ≠ 소유 증거 · 열면 출처)</span></div>
        {groups.map((g) => {
          // 목록 화면은 간결하게: 7일 이동이 있거나 근거 등급이 있는 주체만 펼치고, 관찰만 하는 지갑은 접는다(한 종목 화면은 전부).
          const lead = open ? g.items : g.items.filter((e) => e.events.length || e.owner.cls === 'confirmed' || e.owner.cls === 'external' || e.owner.cls === 'inferred');
          const rest = open ? [] : g.items.filter((e) => !lead.includes(e));
          return (
            <div key={g.group} className={'tc-group g-' + g.group}>
              <div className="tc-gh">{g.ko} <span className="dim">{g.items.length}</span></div>
              {lead.map((e) => <EntityRow key={e.addr} ent={e} ex={ex} />)}
              {rest.length ? (
                <details className="tc-more-ents">
                  <summary>{rest.length}곳 더(7일 이동 없음 · 근거 등급 없음) · 잔고 {kr(rest.reduce((n, e) => n + (e.bal ?? 0), 0))}개{rest.some((e) => e.inWallets && e.bal === null) ? ` · 조회 실패 ${rest.filter((e) => e.inWallets && e.bal === null).length}곳` : ''}</summary>
                  {rest.map((e) => <EntityRow key={e.addr} ent={e} ex={ex} />)}
                </details>
              ) : null}
            </div>
          );
        })}
        {!ents.length ? <div className="tc-none">추적 지갑·이동 없음</div> : null}
      </div>

      {first ? <div className="tc-last">최근: <EvLine e={first} ex={ex} sym={c.sym} chain={c.chain} /></div> : <div className="tc-last none">최근 30일 이동 기록 없음</div>}

      <details className="tc-det" open={open}>
        <summary>엔진 요약문 · 이동 {evs.length}건 · 지갑 {c.wallets?.length || 0}곳 자세히</summary>
        <div className="tc-sec">엔진 요약문(원문)</div>
        <div className="tc-raw"><code>{c.line}</code><div className="dim">판정 <b className={'t-' + engineTone(c.status)}>{c.status}</b> — 규칙: 거래소·DEX 도착 ≥$20K(스왑 미확인 포함, MM 포함) 48시간/7일. 매도 확인 아님.</div></div>
        <div className="tc-sec">최근 이동(30일, $5K 이상)</div>
        {evs.length ? evs.map((e, i) => <EvLine key={i} e={e} ex={ex} sym={c.sym} chain={c.chain} />) : <div className="tc-none">없음</div>}
        {c.dormant?.woke?.length ? (<>
          <div className="tc-sec">잠자던 지갑 깨어남(30일)</div>
          {c.dormant.woke.map((w: Woke, i: number) => {
            const s = evSem({ kind: w.kind, swap: w.swap ?? null, dest: w.dest });
            return (
              <div key={i} className={'tc-ev k-' + s.code}>
                <div className="l1"><b>{w.label}{isNum(w.days) ? ` (${Math.round(w.days)}일)` : ''}</b> → {w.dest}{s.code !== 'move' ? ` · ${s.label}` : ''} {isNum(w.usd) ? usd(w.usd) : ''}</div>
                <div className="l2">{hm(w.ts)} · {ex ? <a href={`${ex}/address/${w.addr}`} target="_blank" rel="noreferrer">{shortAddr(w.addr)}</a> : shortAddr(w.addr)}{w.follow ? ' · ' + w.follow : ''}</div>
              </div>
            );
          })}
        </>) : null}
        <div className="tc-sec">추적 지갑 잔고(엔진 목록 · 최대 12곳 · MM 제외)</div>
        {(c.wallets || []).map((w) => (
          <div key={w.addr} className="tc-w">
            <Link href={`/coins/flow?tok=${c.chain}:${c.sym}&addr=${w.addr}&win=7d`}>{w.label}</Link>
            <span>{w.bal === null || w.bal === undefined ? <span className="t-warn">조회 실패</span> : kr(w.bal) + '개'} · {ex ? <a href={`${ex}/address/${w.addr}`} target="_blank" rel="noreferrer">{shortAddr(w.addr)}</a> : shortAddr(w.addr)}</span>
          </div>
        ))}
        {!(c.wallets || []).length ? <div className="tc-none">없음</div> : null}
        {!open ? <div className="tc-more"><Link href={`/coins/team?sym=${c.sym}`} carry={false}>{c.sym} 한 화면으로 →</Link></div> : null}
      </details>
    </section>
  );
}

/* ───────── 옆 목록(전 종목 최근 이동, 뜻별) ───────── */
function RecList({ title, items, hint }: { title: string; items: Rec[]; hint: string }) {
  return (
    <div className="tc-sidebox">
      <h3>{title} <span className="dim">{hint}</span></h3>
      {items.length ? items.map((r, i) => <EvLine key={i} e={r.e} ex={r.ex} sym={r.sym} chain={r.chain} showSym />) : <div className="tc-none">30일 안 없음</div>}
    </div>
  );
}

function useWide(q = '(min-width: 1100px)') {
  const [w, setW] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return; // jsdom 등 — 한 줄 배치
    const m = window.matchMedia(q); const f = () => setW(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f);
  }, [q]);
  return w;
}
/** 허브 주소 `/?hub=nexus&nx=/coins/team&sym=YGG` 또는 원본 `/coins/team?sym=` 에서 종목 */
function readSym(): string {
  try {
    const u = new URL(window.location.href);
    const direct = u.searchParams.get('sym');
    if (direct) return direct.toUpperCase();
    const nx = u.searchParams.get('nx');
    if (nx) { const i = nx.indexOf('?'); if (i >= 0) { const s = new URLSearchParams(nx.slice(i + 1)).get('sym'); if (s) return s.toUpperCase(); } }
  } catch { /* non-browser */ }
  return '';
}

export default function TeamCards() {
  const wide = useWide();
  const [coin, setCoin] = useState<string>('');
  useEffect(() => {
    const f = () => setCoin(readSym());
    f();
    window.addEventListener('popstate', f);
    return () => window.removeEventListener('popstate', f);
  }, []);
  const d = useJson<TeamApi>('/api/v2/flow/team' + (coin ? '?coin=' + coin : ''), 60_000);
  const coins: Coin[] = d.data?.coins || [];
  const m = d.data?._meta;
  const nowSec = isNum(d.data?.ts) ? (d.data!.ts as number) : Math.floor(Date.now() / 1000);

  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>('recent');
  const [filter, setFilter] = useState<Filter>('all');
  const [chain, setChain] = useState<string | null>(null);
  const chains = useMemo(() => [...new Set(coins.map((c) => c.chain))].sort(), [coins]);
  const view = useMemo(() => applyView(coins, { q, sort, filter, chain, nowSec }), [coins, q, sort, filter, chain, nowSec]);
  const counts = useMemo(() => evidenceCounts(coins), [coins]);
  const rec = useMemo(() => recentAcross(view), [view]);
  const nMoving = useMemo(() => coins.filter((c) => observe(c, nowSec).n7 > 0).length, [coins, nowSec]);
  const nSwap = useMemo(() => coins.filter((c) => observe(c, nowSec).nSwap7 > 0).length, [coins, nowSec]);
  const nNoDenom = useMemo(() => coins.filter((c) => coverage(c).denom === null).length, [coins]);

  return (
    <Shell active="coins" title={coin ? `${coin} 팀 물량` : '팀 물량'} q="팀·MM·금고 라벨 지갑의 돈이 거래소·DEX 로 가나 — 라벨 근거와 매도 확인을 갈라 본다"
      right={<span className="tc-nav"><Link href="/coins" carry={false}>← 종목</Link> · <Link href="/coins/flow">자금 추적</Link> · <Link href="/coins/bubble">보유자 지도</Link></span>}>
      <div className="tc">
        {coin ? <div className="tc-back"><Link href="/coins/team" carry={false}>← 전체 종목</Link></div> : null}
        {d.loading && !d.data ? <Loading what="팀 물량" /> : d.err && !d.data ? <Failed why={d.err} /> : null}
        {d.data ? (
          <div className="tc-band" data-testid="band">
            <div className="tc-band-l">
              <b>라벨은 소유 증거가 아니다.</b> 주소 {Object.values(counts).reduce((a, b) => a + b, 0)}곳 중 확정 {counts.confirmed}(근거 등록부 {REGISTRY.date}) · 외부 태그·소유 미확증 {counts.external} · 추정 {counts.inferred} · 라벨상 팀·락 {counts.labeled} · 관찰 {counts.watch} · 미확정 {counts.unverified}
              <span className="dim"> · 감사 {AUDIT.asof}</span>
            </div>
            <div className="tc-band-r">거래소 도착 ≠ 매도 · 컨트랙트 이동 ≠ 스왑 · 비율 분모 = 추적 지갑 잔고+7일 유출(공급 아님) · 잔고 조회 실패는 0 아님</div>
          </div>
        ) : null}
        {d.data ? (
          <div className="tc-tools" data-testid="tools">
            <input className="tc-q" type="search" placeholder="종목·라벨·주소 검색" value={q} onChange={(e) => setQ(e.target.value)} aria-label="검색" />
            <label className="tc-sort">정렬 <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="정렬">{(Object.keys(SORT_KO) as SortKey[]).map((k) => <option key={k} value={k}>{SORT_KO[k]}</option>)}</select></label>
            <div className="tc-chips" role="group" aria-label="필터">
              {(Object.keys(FILTER_KO) as Filter[]).map((k) => {
                const n = k === 'all' ? coins.length : k === 'moving' ? nMoving : k === 'held' ? coins.filter((c) => c.held).length : k === 'swap' ? nSwap : k === 'nodenom' ? nNoDenom : null;
                return <button key={k} type="button" className={'tc-fchip' + (filter === k ? ' on' : '')} aria-pressed={filter === k} onClick={() => setFilter(k)}>{FILTER_KO[k]}{n !== null ? <span className="n">{n}</span> : null}</button>;
              })}
            </div>
            {chains.length > 1 ? (
              <div className="tc-chips" role="group" aria-label="체인">
                <button type="button" className={'tc-fchip' + (chain === null ? ' on' : '')} aria-pressed={chain === null} onClick={() => setChain(null)}>모든 체인</button>
                {chains.map((ch) => <button key={ch} type="button" className={'tc-fchip' + (chain === ch ? ' on' : '')} aria-pressed={chain === ch} onClick={() => setChain(ch)}>{ch}</button>)}
              </div>
            ) : null}
            <span className="tc-count">{view.length}/{coins.length}종목</span>
          </div>
        ) : null}
        {d.data && !view.length ? <div className="tc-none">조건에 맞는 종목 없음</div> : null}
        {wide && view.length ? (
          <div className="tc-desk">
            <div className={'tc-cards' + (coin ? ' one' : '')}>{view.map((c) => <CoinCard key={c.chain + c.sym} c={c} open={!!coin} nowSec={nowSec} />)}</div>
            <aside className="tc-side">
              <div className="tc-sum">
                <b>7일 거래소·DEX 도착 {nMoving}종목</b>
                <span>확인 스왑 {nSwap} · 잔고 모름 {nNoDenom} · 전체 {coins.length} <i className="dim">(도착 ≠ 매도)</i></span>
              </div>
              <RecList title="거래소 도착" items={rec.arrive} hint="입금 ≠ 매도 · 최근 30건" />
              <RecList title="확인 스왑" items={rec.swap} hint="같은 tx 대금 회수" />
              <RecList title="DEX 미확인 · 컨트랙트 이동" items={rec.move} hint="스왑 아님/미확인" />
            </aside>
          </div>
        ) : (
          <div className="tc-cards">{view.map((c) => <CoinCard key={c.chain + c.sym} c={c} open={!!coin} nowSec={nowSec} />)}</div>
        )}
        {m || d.data ? (
          <div className="tc-meta" data-testid="meta">
            요약 {hm(d.data?.ts)} KST{m ? ` (${m.age_s}초 전${m.complete ? '' : ' · 오래됨 — 수집 미완료'})` : ''} · 창 {d.data?.days ?? 7}일 · 라벨 스냅샷 {m?.label_snapshot || d.data?.label_snapshot || '—'} · 엔진 {m?.engine || '—'}
            {' · '}규칙: 보유 코인·잠자던 지갑 알림 ≥$20K/공급 0.1% · 그 밖 DEX ≥$250K/일 · 사건 ≥$5K 30일 · 추세 그래프 없음(이력 API 없음)
            {d.at ? ` · 받음 ${hm(Math.floor(d.at / 1000))} KST` : ''}
          </div>
        ) : null}
      </div>
    </Shell>
  );
}
