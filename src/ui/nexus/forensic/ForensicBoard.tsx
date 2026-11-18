/**
 * NEXUS > 지갑·온체인 > 포렌식·대량이동 (허브 전용 화면, 2026-11-17 오너 "Msg 에 예쁘게 좀 정리해놔").
 * /forensic-board.json 한 장(scripts/forensic-board-build.py — 감사 LEDGER + SPACE 잡 4개 + curated.json)을 읽기만 한다.
 *
 * 순서: 한 줄 → 정하실 일 → 코인별 판정 → 등급 카드(확인·반박·미확인) → 7일 대형 이동 → 보유 집중·흐름 → 놓친 이유·개선안.
 * 한 항목은 한 곳에만: 판정 문장은 맨 위 줄에만, SPACE 08시 급락 매도자는 흐름 패널에만(타임라인에서 뺌, 생성기).
 * 헤드라인 숫자(대형 이동 N건·재검증 수)는 아래 표가 쓰는 같은 배열에서 센다 — ForensicBoard.test.tsx 가 고정.
 * 2026-11-18: JSON 은 매시 다시 만든다(forensic-board-gen.timer). 맨 위 줄에 업데이트 시각(generated_at), 창 길이(일)는 window 에서 센다.
 */
import { useEffect, useMemo, useState } from 'react';
import './forensic.css';
import { ownerText } from '../../../shared/devtext';

/** 라벨 DB·감사 글자를 오너 말로: 긴 소수는 정수로, 맨 hex 조각(지갑 앞자리)은 화면의 0x1234 꼴로, 나머지는 공용 ownerText. */
const say = (t: string): string => ownerText(t.replace(/(?<![\d.])(\d{1,3}(?:,\d{3})+|\d{5,})\.\d+/g, (m) => Math.round(Number(m.replace(/,/g, ''))).toLocaleString('en-US')).replace(/(?<![0-9a-zA-Z])(?=[0-9a-f]*[a-f])[0-9a-f]{8,}(?![0-9a-zA-Z])/g, (m) => `0x${m.slice(0, 4)}`));

export type MoveType = 'cex_in' | 'cex_out' | 'dex_buy' | 'dex_sell' | 'bridge' | 'transfer' | 'internal';
export interface Move {
  id: string; coin: string; kst: string; chain: string; type: MoveType;
  from: string; from_label: string; from_unl: boolean; to: string; to_label: string; to_unl: boolean;
  amount: number; usd: number; pct_supply: number | null; link: string; link_kind: 'tx' | 'address'; note: string; src: string;
}
interface Claim { claim: string; src: string; addr?: string; v?: boolean } // v = 감사 재검증 21건에서 온 줄(헤드라인 숫자와 같은 집합)
interface Bar { label: string; pct: number; note?: string; addr?: string; chain?: string }
interface Coin {
  sym: string; chain: string; grade: string | null; grade_why: string; verdict: string; watch: string;
  extra_confirmed?: Claim[]; confirmed?: Claim[]; contradicted?: Claim[]; unverified?: Claim[]; gaps: string[];
  flow?: { title: string; bars: Bar[]; facts: string[]; unknown: string };
  dwf?: { wallets: { n: number; addr: string; bal: number; note?: string }[]; total: number; pct_supply: number; still_since: string;
    waterfall: { label: string; v: number; note?: string }[]; june_relays: { addr: string; usd: number }[]; src: string };
  concentration?: { base: string; parts: { label: string; pct: number; was?: number }[]; top10: number; src: string };
  bithumb?: { confirmed: string; collector: string; unverified: string; src: string };
  crash?: { kst: string; drop_pct: number; px_from: number; px_to: number; fut_usd: number; oi_from: number; oi_to: number; taker: number;
    dex_net_sell: number; dex_usd: number; src: string; sellers: { addr: string; label: string; amount: number; usd: number; note: string; link: string }[] };
}
export interface ForensicData {
  ver: string; generated_at?: string; generated_kst: string; window: [string, string]; audit_kst: string; sources: string[];
  headline: string; decisions: { text: string; src: string; approval: string }[];
  coins: Coin[];
  verify: Record<string, { confirmed: Claim[]; contradicted: Claim[]; unverified: Claim[] }>;
  spark: Record<string, { t0: number; step: number; close: number[]; chg: number }>;
  misses: {
    detectors: { name: string; why: string }[]; leads: { who: string; h: number; note?: string }[]; similar: string[];
    proposals: { n: number; title: string; rule: string; fp: string }[]; ops: string[];
  };
  common_gaps: string[];
  timeline: Move[];
}

export const TYPE_LABEL: Record<MoveType, string> = {
  cex_in: 'CEX 입금', cex_out: 'CEX 출금', dex_buy: 'DEX 매수', dex_sell: 'DEX 매도', bridge: '브리지', transfer: '지갑 이동', internal: '거래소 내부',
};
const TYPE_ORDER: MoveType[] = ['cex_in', 'cex_out', 'dex_buy', 'dex_sell', 'bridge', 'transfer', 'internal'];
const MIN_USD = [0, 10_000, 50_000, 100_000, 1_000_000];
const PAGE = 40;

// ── 숫자 ─────────────────────────────────────────────────────────────
export const usd = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1e6) return `$${(v / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`;
  return `$${Math.round(v).toLocaleString('en-US')}`;
};
export const qty = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(a >= 1e8 ? 0 : a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
};
const short = (a: string) => (a && a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
const hhmm = (kst: string) => kst.slice(5).replace('-', '/'); // 2026-11-17 08:33 → 11/17 08:33
const firstLabel = (l: string) => l.split(' | ')[0]!;
const STALE_H = 2; // 매시 갱신인데 이만큼 안 바뀌면 멈춘 것

/** 업데이트 시각: generated_at(KST ISO) → "11-18 10:00", 몇 시간 지났는지. 옛 파일은 generated_kst. */
export function updatedAt(b: Pick<ForensicData, 'generated_at' | 'generated_kst'>, now = Date.now()): { text: string; staleH: number } {
  const iso = b.generated_at ?? `${b.generated_kst.replace(' ', 'T')}:00+09:00`;
  const t = Date.parse(iso);
  const text = Number.isNaN(t) ? b.generated_kst.slice(5) : new Date(t + 9 * 3600_000).toISOString().slice(5, 16).replace('T', ' ');
  const h = Number.isNaN(t) ? 0 : (now - t) / 3600_000;
  return { text, staleH: h >= STALE_H ? Math.floor(h) : 0 };
}
/** 창 길이(일). 새 원장이 창 끝을 늘리면 "8일" 처럼 따라간다. */
export const windowDays = (w: [string, string]) => Math.max(1, Math.round((Date.parse(w[1].replace(' ', 'T') + ':00Z') - Date.parse(w[0].replace(' ', 'T') + ':00Z')) / 86_400_000) || 7);

/** 헤드라인과 표가 같이 쓰는 기본 집합: 거래소 내부 이동을 뺀 7일 대형 이동. */
export const meaningful = (t: Move[]) => t.filter((m) => m.type !== 'internal');
export const touchesUnlabeled = (m: Move) => (m.from_unl && !!m.from) || (m.to_unl && !!m.to);

// ── 작은 그림 ─────────────────────────────────────────────────────────
function Spark({ s }: { s: ForensicData['spark'][string] }) {
  const c = s.close;
  const lo = Math.min(...c), hi = Math.max(...c);
  const W = 168, H = 36;
  const pts = c.map((v, i) => `${((i / (c.length - 1)) * W).toFixed(1)},${(H - 2 - ((v - lo) / (hi - lo || 1)) * (H - 4)).toFixed(1)}`).join(' ');
  return (
    <svg className={'fx-spark ' + (s.chg < 0 ? 'dn' : 'up')} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`7일 ${s.chg > 0 ? '+' : ''}${s.chg}%`}>
      <polyline points={pts} />
    </svg>
  );
}

function Addr({ a, label, unl, chain }: { a: string; label: string; unl: boolean; chain: string }) {
  if (!a) return <span className="fx-lab pool">{label}</span>;
  if (unl) return <span className="fx-lab unl" title={`${a} · 라벨 없음 (${chain})`}><b>무라벨</b> <code>{short(a)}</code></span>;
  return <span className="fx-lab" title={`${say(label)}\n${a}`}>{say(firstLabel(label))}</span>;
}

function Claims({ k, items }: { k: 'ok' | 'no' | 'q'; items: Claim[] }) {
  if (!items.length) return null;
  const head = { ok: '확인', no: '반박', q: '미확인' }[k];
  return (
    <div className={`fx-cl ${k}`}>
      <h5>{head} <em>{items.length}</em></h5>
      <ul>{items.map((c, i) => <li key={i} data-v={c.v ? k : undefined}>{say(c.claim)}</li>)}</ul>
    </div>
  );
}

// ── 구획 ─────────────────────────────────────────────────────────────
function Timeline({ rows, days }: { rows: Move[]; days: number }) {
  const [coin, setCoin] = useState('all');
  const [types, setTypes] = useState<Set<MoveType>>(new Set());
  const [min, setMin] = useState(0);
  const [internal, setInternal] = useState(false);
  const [n, setN] = useState(PAGE);
  const base = internal ? rows : meaningful(rows);
  const coins = useMemo(() => [...new Set(rows.map((r) => r.coin))], [rows]);
  const shown = base.filter((r) => (coin === 'all' || r.coin === coin) && (!types.size || types.has(r.type)) && r.usd >= min);
  const total = shown.reduce((s, r) => s + r.usd, 0);
  const typeCount = (t: MoveType) => base.filter((r) => (coin === 'all' || r.coin === coin) && r.type === t && r.usd >= min).length;
  const flip = (t: MoveType) => { const s = new Set(types); if (s.has(t)) s.delete(t); else s.add(t); setTypes(s); setN(PAGE); };
  return (
    <section className="fx-sec" data-testid="fx-timeline" aria-labelledby="fx-tl-h">
      <header className="fx-sh">
        <h3 id="fx-tl-h">{days}일 대형 이동</h3>
        <p className="fx-sum" data-testid="fx-tl-count"><b>{shown.length}</b>건 · {usd(total)}{internal ? '' : <span className="fx-faint"> · 거래소 내부 {rows.length - base.length}건 숨김</span>}</p>
      </header>
      <div className="fx-filters" role="group" aria-label="걸러 보기">
        <div className="fx-seg" role="radiogroup" aria-label="코인">
          {['all', ...coins].map((c) => (
            <button key={c} type="button" role="radio" aria-checked={coin === c} className={coin === c ? 'on' : ''} onClick={() => { setCoin(c); setN(PAGE); }}>{c === 'all' ? '전체' : c}</button>
          ))}
        </div>
        <div className="fx-chips" aria-label="유형">
          {TYPE_ORDER.filter((t) => t !== 'internal' || internal).map((t) => {
            const k = typeCount(t);
            return (
              <button key={t} type="button" aria-pressed={types.has(t)} className={`fx-chip t-${t}` + (types.has(t) ? ' on' : '')} disabled={!k && !types.has(t)} onClick={() => flip(t)}>
                {TYPE_LABEL[t]} <em>{k}</em>
              </button>
            );
          })}
        </div>
        <label className="fx-min">최소 <select value={min} onChange={(e) => { setMin(Number(e.target.value)); setN(PAGE); }} aria-label="최소 금액">
          {MIN_USD.map((v) => <option key={v} value={v}>{v ? usd(v) : '전부'}</option>)}
        </select></label>
        <label className="fx-tog"><input type="checkbox" checked={internal} onChange={(e) => { setInternal(e.target.checked); setN(PAGE); }} /> 거래소 내부 이동도</label>
      </div>
      <div className="fx-tl" role="table" aria-label={`${days}일 대형 이동`}>
        <div className="fx-tr fx-th" role="row">
          <span role="columnheader">시각 KST</span><span role="columnheader">코인</span><span role="columnheader">유형</span>
          <span role="columnheader">보낸 곳 → 받는 곳</span><span role="columnheader" className="r">수량</span><span role="columnheader" className="r">$</span><span role="columnheader" className="r">링크</span>
        </div>
        {shown.slice(0, n).map((r) => (
          <div key={r.id} className={'fx-tr' + (touchesUnlabeled(r) ? ' unl' : '') + (r.type === 'internal' ? ' int' : '')} role="row" data-testid="fx-row">
            <span className="fx-t" role="cell">{hhmm(r.kst)}</span>
            <span className="fx-c" role="cell">{r.coin}</span>
            <span role="cell"><i className={`fx-b t-${r.type}`}>{TYPE_LABEL[r.type]}</i></span>
            <span className="fx-ft" role="cell">
              <Addr a={r.from} label={r.from_label} unl={r.from_unl} chain={r.chain} />
              <span className="fx-ar" aria-hidden="true">→</span>
              <Addr a={r.to} label={r.to_label} unl={r.to_unl} chain={r.chain} />
              {r.note ? <small className="fx-note">{r.note}</small> : null}
            </span>
            <span className="fx-q r" role="cell">{qty(r.amount)}{r.pct_supply != null && r.pct_supply >= 0.1 ? <small>공급 {r.pct_supply >= 1 ? r.pct_supply.toFixed(1) : r.pct_supply.toFixed(2)}%</small> : null}</span>
            <span className="fx-u r" role="cell">{usd(r.usd)}</span>
            <span className="r" role="cell"><a className="fx-x" href={r.link} target="_blank" rel="noopener noreferrer" aria-label={r.link_kind === 'tx' ? '탐색기에서 거래 보기' : '탐색기에서 주소 보기'}>{r.link_kind === 'tx' ? 'tx' : '주소'} ↗</a></span>
          </div>
        ))}
        {!shown.length ? <p className="fx-empty">이 조건에 맞는 이동 없음</p> : null}
      </div>
      {shown.length > n ? <button type="button" className="fx-more" onClick={() => setN(n + PAGE)}>{Math.min(PAGE, shown.length - n)}건 더 보기 <span className="fx-faint">({n}/{shown.length})</span></button> : null}
    </section>
  );
}

function SpaceFlow({ c }: { c: Coin }) {
  const d = c.dwf!, k = c.concentration!, bt = c.bithumb!, cr = c.crash!;
  const recv = d.waterfall.filter((w) => w.v > 0).reduce((s, w) => s + w.v, 0);
  const outs = d.waterfall.filter((w) => w.v < 0);
  const maxBal = Math.max(...d.wallets.map((w) => w.bal));
  const other = Math.max(0, 100 - k.parts.reduce((s, p) => s + p.pct, 0));
  const sellTot = cr.sellers.reduce((s, x) => s + x.usd, 0);
  return (
    <article className="fx-flow space" data-testid="fx-flow-SPACE">
      <h4>SPACE</h4>
      <div className="fx-fgrid">
        <div className="fx-blk">
          <h5>DWF 5지갑 <b className="fx-num">{d.total.toLocaleString('en-US', { minimumFractionDigits: 1 })}M</b> <span className="fx-faint">공급 {d.pct_supply}% · {d.still_since} 이후 무이동</span></h5>
          <ul className="fx-hbars">
            {d.wallets.map((w) => (
              <li key={w.n}><span className="k">#{w.n} <code>{w.addr}</code></span><span className="bar"><i style={{ width: `${(w.bal / maxBal) * 100}%` }} /></span><span className="v">{w.bal.toFixed(1)}M</span>{w.note ? <small>{w.note}</small> : null}</li>
            ))}
          </ul>
        </div>
        <div className="fx-blk">
          <h5>받은 {recv.toLocaleString('en-US', { minimumFractionDigits: 1 })}M → 남은 {d.total.toLocaleString('en-US', { minimumFractionDigits: 1 })}M</h5>
          <div className="fx-stack" role="img" aria-label={`보유 ${d.total}M, ${outs.map((o) => `${o.label} ${-o.v}M`).join(', ')}`}>
            <i className="keep" style={{ flexGrow: d.total }} />
            {outs.map((o) => <i key={o.label} className={o.label.includes('매도') ? 'sold' : 'out'} style={{ flexGrow: -o.v }} />)}
          </div>
          <ul className="fx-legend">
            {d.waterfall.filter((w) => w.v > 0).map((w) => <li key={w.label}><i className="in" />{w.label} <b>+{w.v.toLocaleString('en-US', { minimumFractionDigits: 1 })}M</b>{w.note ? <span className="fx-faint"> {w.note}</span> : null}</li>)}
            {outs.map((w) => <li key={w.label}><i className={w.label.includes('매도') ? 'sold' : 'out'} />{w.label} <b>{w.v.toLocaleString('en-US', { minimumFractionDigits: 1 })}M</b>{w.note ? <span className="fx-faint"> {w.note}</span> : null}</li>)}
          </ul>
          <p className="fx-faint fx-small">6월 매도 중계: {d.june_relays.map((r) => `${r.addr} ${usd(r.usd)}`).join(' · ')}</p>
        </div>
        <div className="fx-blk">
          <h5>누가 쥐고 있나 <span className="fx-faint">{k.base} · 상위 10 {k.top10}%</span></h5>
          <div className="fx-stack conc" role="img" aria-label={k.parts.map((p) => `${p.label} ${p.pct}%`).join(', ')}>
            {k.parts.map((p, i) => <i key={p.label} className={`p${i}`} style={{ flexGrow: p.pct }} />)}
            <i className="rest" style={{ flexGrow: other }} />
          </div>
          <ul className="fx-legend">
            {k.parts.map((p, i) => <li key={p.label}><i className={`p${i}`} />{p.label} <b>{p.pct}%</b>{p.was != null ? <span className="fx-faint"> (처음 {p.was}%)</span> : null}</li>)}
            <li><i className="rest" />기타 <b>{other.toFixed(1)}%</b></li>
          </ul>
          <h5 className="fx-mt">빗썸</h5>
          <p className="fx-small">{bt.confirmed}</p>
          <p className="fx-small fx-q-line"><i className="fx-qtag">미확인</i> {bt.unverified}</p>
        </div>
        <div className="fx-blk crash" data-testid="fx-crash">
          <h5>{hhmm('2026-' + cr.kst)} 급락 <b className="fx-num dn">{cr.drop_pct}%</b> <span className="fx-faint">{cr.px_from} → {cr.px_to}</span></h5>
          <div className="fx-vs">
            <div><span className="k">선물 거래대금</span><span className="bar"><i style={{ width: '100%' }} /></span><span className="v">{usd(cr.fut_usd)}</span></div>
            <div><span className="k">DEX 순매도</span><span className="bar"><i className="dex" style={{ width: `${Math.max(0.6, (cr.dex_usd / cr.fut_usd) * 100)}%` }} /></span><span className="v">{usd(cr.dex_usd)} <small>{((cr.dex_usd / cr.fut_usd) * 100).toFixed(1)}%</small></span></div>
          </div>
          <p className="fx-small">OI {usd(cr.oi_from)} → {usd(cr.oi_to)} <b className="dn">({(((cr.oi_to / cr.oi_from) - 1) * 100).toFixed(0)}%)</b> · 테이커 매수 비율 {cr.taker}</p>
          <h5 className="fx-mt">그 시간 DEX 매도 상위 <span className="fx-faint">{usd(sellTot)}</span></h5>
          <ol className="fx-sellers">
            {cr.sellers.map((s) => (
              <li key={s.addr}>
                <a href={s.link} target="_blank" rel="noopener noreferrer" className={s.label === 'unlabeled' ? 'unl' : ''} title={s.addr}>{s.label === 'unlabeled' ? <><b>무라벨</b> <code>{short(s.addr)}</code></> : say(firstLabel(s.label))}</a>
                <span className="v">{qty(s.amount)} · {usd(s.usd)}</span>
                <span className="fx-faint">{s.note.replace('그 시간 DEX 순매도의 ', '')}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </article>
  );
}

function CoinFlow({ c, rows }: { c: Coin; rows: Move[] }) {
  const f = c.flow!;
  const mine = rows.filter((r) => r.coin === c.sym);
  const by = TYPE_ORDER.map((t) => ({ t, n: mine.filter((r) => r.type === t).length, usd: mine.filter((r) => r.type === t).reduce((s, r) => s + r.usd, 0) })).filter((x) => x.n);
  return (
    <article className="fx-flow" data-testid={`fx-flow-${c.sym}`}>
      <h4>{c.sym}</h4>
      <ul className="fx-types" aria-label={`${c.sym} 7일 이동 유형`}>
        {by.map((x) => <li key={x.t}><i className={`fx-b t-${x.t}`}>{TYPE_LABEL[x.t]}</i> <b>{x.n}</b> <span className="fx-faint">{usd(x.usd)}</span></li>)}
      </ul>
      {f.bars.length ? (
        <ul className="fx-hbars pct">
          {f.bars.map((b) => (
            <li key={b.label}><span className="k">{b.label}</span><span className="bar"><i style={{ width: `${Math.min(100, (b.pct / 10) * 100)}%` }} /></span><span className="v">{b.pct}%</span>{b.note ? <small>{b.note}</small> : null}</li>
          ))}
        </ul>
      ) : null}
      {f.bars.length ? <p className="fx-faint fx-small">막대: 공급 대비 %, 끝 = 10%</p> : null}
      <ul className="fx-facts">{f.facts.map((x) => <li key={x}>{x}</li>)}</ul>
      {f.unknown ? <p className="fx-small fx-q-line"><i className="fx-qtag">미확인</i> {f.unknown}</p> : null}
    </article>
  );
}

function Misses({ m }: { m: ForensicData['misses'] }) {
  const maxH = Math.max(...m.leads.map((l) => l.h), 1);
  return (
    <section className="fx-sec" data-testid="fx-miss" aria-labelledby="fx-miss-h">
      <header className="fx-sh"><h3 id="fx-miss-h">놓친 이유·개선안</h3><p className="fx-sum fx-faint">감사가 이번 7일 데이터로 센 값 · 전부 제안, 적용 안 함</p></header>
      <div className="fx-mgrid">
        <div>
          <h5>왜 못 봤나</h5>
          <dl className="fx-det">{m.detectors.map((d) => <div key={d.name}><dt>{d.name}</dt><dd>{d.why}</dd></div>)}</dl>
          <h5 className="fx-mt">잡았으면 얼마나 먼저</h5>
          <ul className="fx-hbars lead">
            {m.leads.map((l) => <li key={l.who}><span className="k">{l.who}</span><span className="bar"><i style={{ width: `${(l.h / maxH) * 100}%` }} /></span><span className="v">{l.h ? `${l.h}h` : '0'}</span>{l.note ? <small>{l.note}</small> : null}</li>)}
          </ul>
          <h5 className="fx-mt">비슷한 하락</h5>
          <ul className="fx-facts">{m.similar.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
        <div>
          <h5>개선안 <span className="fx-faint">하루 추가 알림(FP)</span></h5>
          <ol className="fx-props">
            {m.proposals.map((p) => <li key={p.n}><span className="n">{p.n}</span><div><b>{p.title}</b><p>{p.rule}</p></div><span className="fp">{p.fp}</span></li>)}
          </ol>
          <h5 className="fx-mt">운영 메모</h5>
          <ul className="fx-facts">{m.ops.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      </div>
    </section>
  );
}

export function ForensicView({ b }: { b: ForensicData }) {
  const all = b.timeline;
  const big = meaningful(all);
  const unl = big.filter(touchesUnlabeled);
  const v = Object.values(b.verify).reduce((s, x) => ({ ok: s.ok + x.confirmed.length, no: s.no + x.contradicted.length, q: s.q + x.unverified.length }), { ok: 0, no: 0, q: 0 });
  const approvals = [...new Set(b.decisions.map((d) => d.approval))];
  const space = b.coins.find((c) => c.dwf);
  const days = windowDays(b.window);
  const up = updatedAt(b);
  return (
    <div className="fx" data-testid="fx-board">
      <header className="fx-head">
        <p className="fx-kicker">지갑·온체인 · 포렌식 <span className="fx-faint">감사 {b.audit_kst} · 창 {b.window[0].slice(5)} ~ {b.window[1].slice(5)} KST</span>
          <span className={'fx-faint fx-upd' + (up.staleH ? ' stale' : '')} data-testid="fx-updated">업데이트 시각 {up.text} KST{up.staleH ? ` · ${up.staleH}시간째 안 바뀜` : ''}</span></p>
        <h2 className="fx-h1">{b.headline}</h2>
        <ul className="fx-stats" data-testid="fx-stats">
          <li><b>{big.length}</b> {days}일 대형 이동 <span className="fx-faint">(거래소 내부 {all.length - big.length} 제외)</span></li>
          <li><b>{unl.length}</b> 무라벨 지갑이 낀 이동</li>
          <li><b>{v.ok + v.no + v.q}</b> 재검증 <span className="fx-faint">확인 {v.ok} · 반박 {v.no} · 미확인 {v.q}</span></li>
        </ul>
      </header>

      <section className="fx-dec" data-testid="fx-decide" aria-label="정하실 일">
        <h3>정하실 일</h3>
        <ol>{b.decisions.map((d) => <li key={d.text}>{d.text}</li>)}</ol>
        <details className="fx-faint fx-small fx-appr">
          <summary>MSG 승인함에 올라가 있어요 — 승인 번호</summary>
          {approvals.map((a) => <code key={a}>{a}</code>)}
        </details>
      </section>

      <section className="fx-sec" aria-labelledby="fx-v-h">
        <h3 id="fx-v-h" className="fx-vis">코인별 판정</h3>
        <ul className="fx-verdicts" data-testid="fx-verdicts">
          {b.coins.map((c) => (
            <li key={c.sym} data-testid={`fx-verdict-${c.sym}`}>
              <span className="sym">{c.sym}</span>
              <span className="txt">{c.verdict}</span>
              <span className="watch"><span className="fx-faint">볼 것</span> {c.watch}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="fx-sec" aria-labelledby="fx-g-h">
        <header className="fx-sh"><h3 id="fx-g-h">포렌식 등급</h3><p className="fx-sum fx-faint">감사의 재검증(자체 노드) + 코인별 잡 결과 · 회색 = 미확인</p></header>
        <div className="fx-cards">
          {b.coins.map((c) => {
            const raw = b.verify[c.sym] ?? { confirmed: [], contradicted: [], unverified: [] };
            const mark = (xs: Claim[]) => xs.map((x) => ({ ...x, v: true }));
            const vv = { confirmed: mark(raw.confirmed), contradicted: mark(raw.contradicted), unverified: mark(raw.unverified) };
            const ok = [...vv.confirmed, ...(c.extra_confirmed ?? []), ...(c.confirmed ?? [])];
            const no = [...vv.contradicted, ...(c.contradicted ?? [])];
            const q = [...vv.unverified, ...(c.unverified ?? []), ...c.gaps.map((g) => ({ claim: g, src: '빈 곳' }))];
            const sp = b.spark[c.sym];
            return (
              <article key={c.sym} className="fx-card" data-testid={`fx-card-${c.sym}`}>
                <header>
                  <span className={`fx-grade g-${c.grade ?? 'none'}`} aria-label={c.grade ? `등급 ${c.grade}` : '등급 없음(참고)'}>{c.grade ?? '—'}</span>
                  <div className="id"><b>{c.sym}</b><span className="fx-faint">{c.chain}{c.grade ? '' : ' · 등급 없음(참고)'}</span></div>
                  {sp ? <div className="px"><Spark s={sp} /><span className={sp.chg < 0 ? 'dn' : 'up'}>{sp.chg > 0 ? '+' : ''}{sp.chg}%</span></div> : null}
                </header>
                <p className="why">{c.grade_why}</p>
                <Claims k="ok" items={ok} />
                <Claims k="no" items={no} />
                <Claims k="q" items={q} />
              </article>
            );
          })}
        </div>
      </section>

      <Timeline rows={all} days={days} />

      <section className="fx-sec" aria-labelledby="fx-f-h">
        <header className="fx-sh"><h3 id="fx-f-h">보유 집중·흐름</h3></header>
        {space ? <SpaceFlow c={space} /> : null}
        <div className="fx-flows">{b.coins.filter((c) => c.flow).map((c) => <CoinFlow key={c.sym} c={c} rows={all} />)}</div>
      </section>

      <Misses m={b.misses} />

      <footer className="fx-foot">
        <p><i className="fx-qtag">미확인</i> {b.common_gaps.join(' · ')}</p>
        <p className="fx-faint">매시 다시 만듦 · 읽기 전용 · 주문·라벨 쓰기 없음</p>
        <details className="fx-faint fx-small">
          <summary>근거 조사 {b.sources.length}건</summary>
          {b.sources.join(' · ')}
        </details>
      </footer>
    </div>
  );
}

export default function ForensicBoard() {
  const [b, setB] = useState<ForensicData | null | 'none'>(null);
  useEffect(() => {
    let on = true;
    fetch('/forensic-board.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : 'none'))
      .then((j) => { if (on) setB(j === 'none' || !Array.isArray(j?.timeline) ? 'none' : j); })
      .catch(() => { if (on) setB('none'); });
    return () => { on = false; };
  }, []);
  if (b === null) return <div className="fx fx-wait">불러오는 중…</div>;
  if (b === 'none') return <div className="fx fx-wait" data-testid="fx-none">forensic-board.json 없음 — <code>scripts/forensic-board-build.py</code> 를 돌리면 생김</div>;
  return <ForensicView b={b} />;
}
