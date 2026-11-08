/**
 * NEXUS 홈 > 지금 — 허브 요약(복원). 908fad9 의 src/ui/hub/NexusHome.tsx(외부 링크 판)를 네이티브 안으로 옮긴 것.
 * 순서는 그때 그대로: 허브 리드(한 줄 상황·다음 결정) · KPI · 주의 · 데이터 나이 · 시장 한 줄 · 오늘 요약 · 크라임 · 소형주 ·
 * 갭 기회(검증된 것만) · 지갑 움직임 · 연구소 모의 카드 · 감시 방법 · 최근 활동 · 화면 바로가기 · 서버 묶음(전략/리스크·킬스위치/거래소·체인) ·
 * 접힌 전체 보기(할 일 카드 · 오늘 12시간 · 상장 · 지갑 흐름 · 신호 성적표 · 운영 메모).
 * 자료는 `mode.nexus`(서버 src/server/hub/nexus.ts 가 /api/v2/home·엔진·상태 파일을 읽어 비밀을 걷은 것) — 여기서는 모양만.
 * 링크는 전부 네이티브(Link 심 → `/?nx=…`, 종목 유지). 새 지표 없음: 지표마다 출처와 나이가 적혀 있고, 원시 신호와 '검증됨'은 다른 말로 쓴다.
 * 대시보드 CSS 가 `.nxr .v/.t/.n/.b/.lead` 같은 맨 클래스를 가두어 쓰므로 허브의 .sec/.kpi/.att 를 그대로 못 쓴다 — 이 화면은 nxo-/nx- 이름만 쓴다.
 */
import { Suspense, lazy, useState, type ReactNode } from 'react';
import type { HubAlert, HubKpi, HubMode, HubSection, NexusAction, NexusFeedItem, NexusHome as NexusHomeData, NexusOp } from '../../shared/hub-types';
import { parseNexusNative } from '../../shared/nexus-native';
import { pctBp, usd1kBp } from '../../shared/bp';
import { routeKo } from '../../shared/nexus-words';
import { decisionOf, headlineOf, kpisOf } from '../hub/modeFacts';
import { stateClass } from '../hub/modes';
import { isTechnical, plain, plainLine } from '../hub/plain';
import { relTime } from '../hub/time';
import Link from './shims/link';
import './nexus-overview.css';

/* ───────── formatting (908fad9 그대로) ───────── */

const KST = 'Asia/Seoul';
const HHMM = new Intl.DateTimeFormat('en-GB', { timeZone: KST, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const MDHM = new Intl.DateTimeFormat('en-GB', { timeZone: KST, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit' });
const ms = (iso: string | null | undefined): number | null => { if (!iso) return null; const t = Date.parse(iso); return Number.isFinite(t) ? t : null; };
/** `21:49` in Seoul time; '—' when unknown. */
export const kst = (iso: string | null | undefined): string => { const t = ms(iso); return t === null ? '—' : HHMM.format(new Date(t)); };
/** `21:49` today, `어제 21:49`, otherwise `10/28 21:49` (Seoul). */
export function kstDay(iso: string | null | undefined, now: number): string {
  const t = ms(iso);
  if (t === null) return '—';
  const a = DAY.format(new Date(t)), b = DAY.format(new Date(now));
  if (a === b) return HHMM.format(new Date(t));
  const dd = Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);
  if (dd === -1) return `어제 ${HHMM.format(new Date(t))}`;
  if (dd === 1) return `내일 ${HHMM.format(new Date(t))}`;
  return MDHM.format(new Date(t)).replace(',', '');
}
/** `N초 전` under a minute, then relTime's 분/시간/일. */
export function ageOf(iso: string | null | undefined, now: number): string {
  const t = ms(iso);
  if (t === null) return '시각 모름';
  const s = Math.max(0, Math.round((now - t) / 1000));
  return s < 60 ? `${s}초 전` : relTime(iso, now);
}
/** Seconds of source age → `N초 전` / `N분 전` / `N시간 전`; '나이 모름' for null. */
export const secAgo = (s: number | null | undefined): string => (s === null || s === undefined ? '나이 모름' : s < 120 ? `${Math.round(s)}초 전` : s < 7200 ? `${Math.round(s / 60)}분 전` : `${(s / 3600).toFixed(1)}시간 전`);
export const sgn = (v: number | null | undefined, d = 2): string => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}%`);
export const usd = (v: number | null | undefined): string => {
  if (v === null || v === undefined) return '—';
  const a = Math.abs(v), s = v < 0 ? '−' : '';
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e4) return `${s}$${Math.round(a / 1e3)}K`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(1)}K`;
  return `${s}$${a >= 100 ? Math.round(a) : a.toFixed(a >= 10 ? 1 : 2)}`;
};
/** A signal's name without the ledger key the dashboard appends (`국내↔국내 갭(kr_gap)`). */
const stripKey = (s: string) => s.replace(/\s*\([^)]*\)\s*$/, '');
const won = (v: number | null | undefined, digits = 0): string => (v === null || v === undefined ? '—' : `₩${v.toLocaleString('en-US', { maximumFractionDigits: digits })}`);
const toneOf = (v: number | null | undefined): string => (v === null || v === undefined ? '' : v > 0 ? ' pos' : v < 0 ? ' neg' : '');
const VKO: Record<string, string> = { bithumb: '빗썸', upbit: '업비트', coinone: '코인원', korbit: '코빗', binance: '바이낸스', bybit: '바이빗', okx: 'OKX', gate: '게이트', bitget: '비트겟', mexc: 'MEXC', htx: 'HTX', kucoin: '쿠코인' };
const vko = (v: string | null | undefined): string => (v ? VKO[v] ?? v : '—');
const SRC_KO: Record<string, string> = { gap_exec: '갭이송', kr_gap: '국내갭', blocked: '막힌경로', crime_cex: '팀→CEX', listing: '상장', listing_live: '상장 진행', alert_broken: '알람', ops: '운영', missed: '놓침', near: '근접' };
const KIND_KO: Record<string, string> = { kol: 'KOL', team: '팀', deposit: '입금' };
/** Dashboard tones (go/bad/warn/info/q) → state classes. */
const TONE_CLS: Record<string, string> = { go: 'ok', ok: 'ok', bad: 'bad', warn: 'warn', q: 'info', info: '' };
const toneCls = (t: string): string => TONE_CLS[t] ?? '';
const TONE_RANK: Record<string, number> = { go: 0, bad: 1, warn: 2, q: 3, info: 4 };
/** Stale thresholds (s), as the dashboard's home_shape STALE_S. */
const STALE = { pulse: 300, peg: 300, kol: 900, bins: 600 } as const;
/** Past this point of the band the 지금 label hangs left of its line, or a phone-width track would cut it off. */
const NOW_FLIP_PCT = 70;

/** 서버가 준 href 는 허브 주소(`/?hub=nexus&nx=/sys`)일 수도, 대시보드 길(`/sys`)일 수도 있다 → 대시보드 길로 통일(Link 가 종목을 얹고 허브 주소로 바꾼다). */
export function dashPath(href: string | null | undefined): string | null {
  if (!href) return null;
  if (href.startsWith('/?')) {
    try {
      const p = parseNexusNative(new URL(href, 'http://nx.local'));
      const qs = p.search.toString();
      return `${p.path}${qs ? `?${qs}` : ''}${p.hash}`;
    } catch { return null; }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return null; // 바깥 주소는 요약에서 안 쓴다
  return href;
}

/* ───────── building blocks ───────── */

/** 화면 안 링크 — 네이티브 라우터(종목 유지, 뒤로가기 보존). */
const Go = ({ href, children, className = 'nx-ext', title }: { href: string; children: ReactNode; className?: string; title?: string }) => {
  const p = dashPath(href);
  if (!p) return null;
  return <Link href={p} className={className} title={title}>{children}<span className="nx-chev" aria-hidden="true">›</span></Link>;
};
const Empty = ({ text }: { text: string }) => <div className="nx-empty">{text}</div>;
const Sec = ({ title, note, right, children, testid }: { title: string; note?: ReactNode; right?: ReactNode; children: ReactNode; testid: string }) => (
  <section className="nxo-sec" data-testid={testid}>
    <div className="nxo-sh"><span className="nxo-title">{title}</span>{note !== undefined && <span className="nxo-note">{note}</span>}{right !== undefined && <span className="nxo-right">{right}</span>}</div>
    <div className="nxo-body">{children}</div>
  </section>
);

/* ───────── 허브 리드 · KPI · 주의 (HubPage 의 Lead/Kpi/Attention 과 같은 글·논리, 이름만 nxo-) ───────── */

function OvLead({ mode }: { mode: HubMode }) {
  const headline = plain(headlineOf(mode));
  const decision = decisionOf(mode);
  return (
    <div className={`nxo-lead ${stateClass(mode.state)}`} data-testid="nx-ov-lead">
      <p className={`nxo-h${headline.length > 56 ? ' long' : ''}`}>{headline}</p>
      <p className="nxo-d"><span className="nxo-dk">다음 결정</span> {isTechnical(decision) ? <>아래 주의 항목 확인 <details className="nx-raw"><summary>자세히</summary><pre>{decision}</pre></details></> : plain(decision)}</p>
    </div>
  );
}

function OvKpi({ k }: { k: HubKpi }) {
  const value = plain(k.value) || k.value;
  const { hint } = plainLine('', k.hint);
  const width = Array.from(value).reduce((n, ch) => n + (/[ᄀ-ᇿ　-鿿가-힯＀-￯]/.test(ch) ? 1.8 : 1), 0) + (k.unit?.length ?? 0) * 0.7;
  const size = width > 13 ? ' xxs' : width > 11 ? ' xs' : width > 8 ? ' sm' : '';
  return (
    <div className={`nxo-kpi ${k.status ?? ''}`}>
      <span className="nxo-kl" title={k.label}>{plain(k.label)}</span>
      <span className={`nxo-kv${size}`} title={`${k.value}${k.unit ?? ''}`}>{value}{k.unit && <span className="nxo-ku">{k.unit}</span>}</span>
      {hint && <span className={`nxo-kh ${k.status ?? ''}`} title={k.hint}>{hint}</span>}
    </div>
  );
}

function OvAttention({ alerts, now }: { alerts: HubAlert[]; now: number }) {
  if (alerts.length === 0) return <div className="nxo-att empty">주의 없음</div>;
  return (
    <ul className="nxo-att" aria-label="주의">
      {alerts.map((a, i) => {
        const p = plainLine(a.text, a.hint);
        return (
          <li key={i} className={a.level}>
            <i className={`nxo-dot ${a.level}`} />
            <span className="nxo-t">
              {p.text}
              {p.hint && <span className="nxo-hint">→ {p.hint}</span>}
              {p.detail && <details className="nx-raw"><summary>자세히</summary><pre>{p.detail}</pre></details>}
            </span>
            <span className="nxo-at">{a.at ? relTime(a.at, now) : ''}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** 서버 묶음(전략 표 · 리스크·킬스위치 · 거래소·체인): kv/table/list/text 만 — NEXUS 가 주는 종류가 이 넷이다. 다른 종류는 이름만 적고 숨기지 않는다. */
function OvSection({ s }: { s: HubSection }) {
  const [open, setOpen] = useState(!!s.open);
  const count = s.kind === 'kv' ? s.rows.length : s.kind === 'table' ? s.rows.length : s.kind === 'list' ? s.items.length : null;
  return (
    <details className={`nxo-sec nxo-fold-sec sec-${s.kind}`} open={open} data-testid={`nx-ov-sec-${s.kind}`}>
      <summary className="nxo-sh" onClick={(e) => { e.preventDefault(); setOpen((o) => !o); }}>
        <span className="nxo-title">{s.title}</span>
        {s.note && <span className="nxo-note" title={s.note}>{plain(s.note)}</span>}
        {count !== null && <span className="nxo-cnt">{count}</span>}
      </summary>
      <div className="nxo-body">
        {s.kind === 'kv' && (s.rows.length === 0 ? <Empty text="자료 없음" /> : <div className="nxo-kvs">{s.rows.map(([k, v], i) => <div key={i}><span>{k}</span><b>{v}</b></div>)}</div>)}
        {s.kind === 'table' && (s.rows.length === 0 ? <Empty text="자료 없음" /> : (
          <div className="nxo-twrap">
            <table className="nxo-table">
              <thead><tr>{s.columns.map((c, i) => <th key={i} className={s.num?.includes(i) ? 'num' : ''}>{c}</th>)}</tr></thead>
              <tbody>{s.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={[s.num?.includes(j) ? 'num' : '', s.wrap?.includes(j) ? 'nx-wrap' : ''].filter(Boolean).join(' ')}>{c}</td>)}</tr>)}</tbody>
            </table>
          </div>
        ))}
        {s.kind === 'list' && (s.items.length === 0 ? <Empty text="항목 없음" /> : (
          <ul className="nxo-att inner">
            {s.items.map((it, i) => <li key={i} className={it.level ?? ''}><i className={`nxo-dot ${it.level ?? 'none'}`} /><span className="nxo-t">{plain(it.text)}{it.hint && <span className="nxo-hint">→ {plain(it.hint)}</span>}</span><span className="nxo-at">{it.at ? it.at.slice(0, 16).replace('T', ' ') : ''}</span></li>)}
          </ul>
        ))}
        {s.kind === 'text' && <pre className="nxo-text">{s.body}</pre>}
        {s.kind !== 'kv' && s.kind !== 'table' && s.kind !== 'list' && s.kind !== 'text' && <Empty text={`이 묶음(${s.kind})은 요약이 그리지 못한다`} />}
      </div>
    </details>
  );
}

/* ───────── parts (908fad9) ───────── */

/** 데이터 나이 한 줄 — KILL·무장·유닛 실패는 허브 머리(NexusHeadPills)에 이미 있어 여기서는 안 되풀이한다. */
function Fresh({ home, now }: { home: NexusHomeData; now: number }) {
  return (
    <div className="nx-fresh" data-testid="nx-fresh">
      <span className={`nx-fr-st ${home.late ? 'warn' : 'ok'}`}><i />데이터 {ageOf(home.ts, now)}{home.late ? ' · 지연' : ''}</span>
      {home.late && home.late_what?.length ? <span className="nx-dim">{home.late_what.join(', ')} 불러오는 중</span> : null}
      <span className="nx-dim">대시보드 /api/v2/home · 엔진 상태 · 검증 파일 — 읽기만</span>
    </div>
  );
}

/** The one-line 시장 summary. */
function Market({ home }: { home: NexusHomeData }) {
  const M = home.market, P = home.peg;
  const kStale = M.pulse_age_s !== null && M.pulse_age_s > STALE.pulse;
  const pStale = P.age_s !== null && P.age_s > STALE.peg;
  const stop = (age: number | null) => <span className="nx-stop">멈춤 {secAgo(age)}</span>;
  const item = (k: string, v: ReactNode, s?: ReactNode) => <span className="nx-mk"><span className="k">{k}</span><b>{v}</b>{s !== undefined && <span className="s">{s}</span>}</span>;
  const blocked = M.blocked_n;
  return (
    <div className="nx-market" data-testid="nx-market">
      {item('BTC', kStale ? stop(M.pulse_age_s) : M.btc.px === null ? '모름' : `$${Math.round(M.btc.px).toLocaleString('en-US')}`, M.btc.v !== null && !kStale ? <span className={toneOf(M.btc.v)}>{sgn(M.btc.v, 1)} 24h</span> : undefined)}
      {item(`알트${M.alt.n !== null ? ` ${M.alt.n}종` : ''}`, kStale ? stop(M.pulse_age_s) : <span className={toneOf(M.alt.v)}>{sgn(M.alt.v, 1)}</span>, '중앙 24h')}
      {item('김프', kStale ? stop(M.pulse_age_s) : pctBp(M.kimp.v), M.kimp.n !== null ? `${M.kimp.n}종` : undefined)}
      {item('테더김프', pStale ? stop(P.age_s) : pctBp(P.tprem), P.bank !== null ? `업비트 ${won(P.upbit_usdt)} ÷ 은행 ${won(P.bank, 1)}` : '은행 환율 모름')}
      {item('입출금 중단', home.halts.length ? `${home.halts.length}건` : '없음', home.halts.length ? home.halts.slice(0, 3).join(' · ') : '12시간')}
      {blocked && (blocked.upbit !== null || blocked.bithumb !== null) ? item('막힘', `업비트 ${blocked.upbit ?? '?'} · 빗썸 ${blocked.bithumb ?? '?'}`, '경로') : M.blocked === true ? item('막힘', '있음') : null}
      {item('24h 최고', home.best_24h ?? '—', '원시 갭 · 검증 아님')}
      {item('국내갭 최고', home.kr.fresh === false ? <span className="nx-stop">자료 낡음 {secAgo(home.kr.age_s)}</span> : <>{pctBp(home.kr.best_net)}{home.kr.best_sym ? ` ${home.kr.best_sym}` : ''}</>, home.kr.min_net !== null ? `실행 기준 ${pctBp(home.kr.min_net, false)}` : undefined)}
    </div>
  );
}

function Card({ a }: { a: NexusAction }) {
  return (
    <article className={`nx-card t-${a.tone}`} data-testid="nx-card">
      <div className="nx-ch">
        {a.verdict && <span className={`nx-badge ${toneCls(a.tone)}`}>{a.verdict}</span>}
        <b className="nx-title">{a.title}</b>
        <span className="nx-dim">{SRC_KO[a.source] ?? a.source}</span>
        {a.href && <Go href={a.href} className="nx-ext nx-open">열기</Go>}
      </div>
      {a.action && <div className="nx-act">→ {a.action}</div>}
      {a.nums.length > 0 && <div className="nx-nums">{a.nums.map((n, i) => <span key={i}>{n}</span>)}</div>}
      {a.detail && <div className="nx-detail">{a.detail}</div>}
    </article>
  );
}

function Todo({ home }: { home: NexusHomeData }) {
  const f = home.funnel;
  const open = home.actions.filter((a) => a.fold !== 'fix').sort((a, b) => (TONE_RANK[a.tone] ?? 9) - (TONE_RANK[b.tone] ?? 9));
  const fix = home.actions.filter((a) => a.fold === 'fix');
  const steps: [string, number | null][] = [['전체', f.total], ['경로', f.route], ['식별', f.ident], ['깊이', f.depth], ['순익', f.net], ['통과', f.pass]];
  return (
    <Sec title="할 일" testid="nx-todo" note={<>{open.length ? `카드 ${open.length}` : '카드 없음'}{fix.length ? ` · 고칠 것 ${fix.length}` : ''}{home.near.length ? ` · 근접 ${home.near.length}` : ''}</>} right={<Go href="/arb">갭 전체</Go>}>
      <div className="nx-funnel" title="국내갭 깔때기: 전체 → 경로 → 식별 → 깊이 → 순익 → 통과">
        {steps.map(([k, v], i) => <span key={k} className="nx-fs">{i > 0 && <i>→</i>}<span className="k">{k}</span><b>{v ?? '—'}</b></span>)}
        {f.pass === 0 && <span className="nx-dim nx-funnel-note">통과 0 — 지금 실행 가능한 갭은 없다</span>}
      </div>
      {open.length === 0 && fix.length === 0 ? <Empty text="남은 할 일 없음 — 전부 처리했거나 조용함" /> : null}
      <div className="nx-cards">{open.map((a) => <Card key={a.id} a={a} />)}</div>
      {fix.length > 0 && (
        <details className="nx-fold">
          <summary><b>고칠 것 {fix.length}</b> <span className="nx-dim">고장·허수 알람</span></summary>
          <div className="nx-cards">{fix.map((a) => <Card key={a.id} a={a} />)}</div>
        </details>
      )}
      {home.near.length > 0 && (
        <details className="nx-fold">
          <summary><b>근접 {home.near.length}</b> <span className="nx-dim">문턱 아래·경로 막힘 — 카드 아님</span></summary>
          <ul className="nx-near">
            {home.near.map((n) => (
              <li key={n.id}><b>{n.title}</b>{n.verdict && <span className={`nx-badge ${toneCls(n.tone)}`}>{n.verdict}</span>}<span className="nx-nums">{n.nums.map((x, i) => <span key={i}>{x}</span>)}</span>{n.action && <span className="nx-dim">{n.action}</span>}{n.detail && <span className="nx-dim">{n.detail}</span>}</li>
            ))}
          </ul>
        </details>
      )}
    </Sec>
  );
}

/** 오늘 12시간: the 국내갭 10-minute band (bar = max gap before fees), the now marker, and the day's '진짜' scored list. */
function Band({ home, now }: { home: NexusHomeData; now: number }) {
  const B = home.band;
  const t0 = ms(B.t0), t1 = ms(B.t1), tn = ms(B.now) ?? now;
  const span = t0 !== null && t1 !== null && t1 > t0 ? t1 - t0 : null;
  const pct = (t: number): number => (span === null || t0 === null ? 0 : Math.max(0, Math.min(100, ((t - t0) / span) * 100)));
  const bins = B.bins.map((b) => ({ ...b, tm: ms(b.t) })).filter((b): b is typeof b & { tm: number } => b.tm !== null);
  const cap = Math.max(0.01, ...bins.map((b) => b.max ?? 0));
  const binW = span !== null && B.bin_s ? Math.max(0.2, ((B.bin_s * 1000) / span) * 100) : 1;
  const ticks: number[] = [];
  if (t0 !== null && t1 !== null && span !== null) { const H = 3_600_000; for (let t = Math.ceil((t0 + 9 * H) / (2 * H)) * 2 * H - 9 * H; t <= t1; t += 2 * H) ticks.push(t); }
  const stale = B.bins_age_s !== null && B.bins_age_s > STALE.bins;
  const real = home.today.real;
  const sum = `국내갭 10분 칸 ${bins.length}개${bins.length ? ` · 최대 ${pctBp(cap)} (수수료 전)` : ''} · 놓침 ${real.length}`;
  return (
    <Sec title="오늘 12시간" testid="nx-band" note={sum}>
      {span === null || bins.length === 0 ? <Empty text={span === null ? '띠 자료 없음' : '국내갭 기록 없음 (12시간)'} /> : (
        <div className="nx-band" role="img" aria-label={sum}>
          <div className="nx-band-tr" data-testid="nx-band-track">
            {bins.map((b) => (
              <span key={b.t} className="nx-bin" style={{ left: `${pct(b.tm)}%`, width: `calc(${binW.toFixed(3)}% - 1px)`, height: `${Math.max(4, Math.min(100, ((b.max ?? 0) / cap) * 100)).toFixed(0)}%` }}
                title={`${kst(b.t)} ${b.sym ?? '?'} ${vko(b.buy)}→${vko(b.sell)} 최대 ${pctBp(b.max)}`} />
            ))}
            {real.map((r, i) => { const t = ms(r.t); return t === null ? null : <span key={i} className="nx-miss" style={{ left: `${pct(t)}%` }} title={`${kst(r.t)} ${r.sym} 놓침 순익 ${usd1kBp(r.net1k)} ${r.why}`} />; })}
            <span className="nx-fut" style={{ left: `${pct(tn)}%` }} />
            <span className={`nx-now${pct(tn) > NOW_FLIP_PCT ? ' end' : ''}`} style={{ left: `${pct(tn)}%` }}><em>지금 {kst(B.now ?? new Date(tn).toISOString())}</em></span>
            {stale && <span className="nx-stop nx-band-stop">스캔 멈춤 {secAgo(B.bins_age_s)}</span>}
          </div>
          <div className="nx-axis">{ticks.map((t) => <span key={t} style={{ left: `${pct(t)}%` }}>{HHMM.format(new Date(t))}</span>)}</div>
        </div>
      )}
      <div className="nx-bsub">오늘 놓친 것 <b>{real.length}</b>{home.today.armed_n !== null ? <span className="nx-dim"> · 잡은 것 {home.today.armed_n === 0 ? '0 (자동 실거래 꺼짐 · 무장 0)' : `모름 (무장 ${home.today.armed_n})`}</span> : null}</div>
      {real.length === 0 ? <Empty text="오늘 '진짜'로 채점된 따리 없음" /> : (
        <ul className="nx-list">{real.map((r, i) => <li key={i}><span className="nx-t">{kst(r.t)}</span><b>{r.sym}</b><span>{routeKo(r.route)}</span><span className={`nx-num${toneOf(r.net1k)}`}>순익 {usd1kBp(r.net1k)}</span>{r.why && <span className="nx-dim">{r.why}</span>}</li>)}</ul>
      )}
    </Sec>
  );
}

function Listing({ home, now }: { home: NexusHomeData; now: number }) {
  const L = home.listing;
  const note = L.ok === false ? '상장 감시 못 읽음' : `공지 ${L.n_seen !== null ? `${L.n_seen}건` : '?건'} 감시 · 예정 ${L.upcoming ?? 0} · 미정 ${L.pending ?? 0} · ${secAgo(L.age_s)} 확인`;
  return (
    <Sec title="상장" testid="nx-listing" note={note} right={<Go href="/listing">상장 전체</Go>}>
      <div className="nxo-twrap">
        <table className="nxo-table nx-t">
          <thead><tr><th>거래소</th><th>종목</th><th>종류</th><th>망</th><th>공지</th><th>개장</th><th>헷지</th><th className="num">10분</th><th className="num">30분</th></tr></thead>
          <tbody>
            {L.recent.length === 0 ? <tr><td colSpan={9} className="nx-none">없음</td></tr> : L.recent.map((r, i) => (
              <tr key={i}>
                <td>{vko(r.ex)}</td><td><b>{r.sym}</b></td><td>{r.kind || '—'}</td><td>{r.network || '—'}</td><td>{kstDay(r.notice_ts, now)}</td><td className={ms(r.open_ts) !== null && ms(r.open_ts)! > now ? 'nxo-ok' : ''}>{kstDay(r.open_ts, now)}</td><td>{r.hedge_perp ?? '모름'}</td>
                <td className={`num${toneOf(r.m10)}`}>{r.m10 === null ? '미측정' : sgn(r.m10)}</td><td className={`num${toneOf(r.m30)}`}>{r.m30 === null ? '미측정' : sgn(r.m30)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Sec>
  );
}

function Flows({ home, now }: { home: NexusHomeData; now: number }) {
  const W = home.flows;
  const kStale = W.kol_age_s !== null && W.kol_age_s > STALE.kol;
  const shown = W.feed.slice(0, 8), rest = W.feed.slice(8);
  const row = (w: typeof W.feed[number], i: number) => (
    <tr key={i}>
      <td className="nx-t">{kst(w.t)}</td><td><span className={`nx-badge ${w.kind === 'team' ? 'warn' : w.kind === 'deposit' ? 'info' : ''}`}>{KIND_KO[w.kind] ?? w.kind}</span></td><td className="nx-wrap"><b>{w.who || '—'}</b></td><td>{w.sym}</td>
      <td className="num">{usd(w.usd)}</td><td>{vko(w.venue)}{w.kr === true ? <span className="nx-tag">국내</span> : null}</td><td className="nx-dim">{ageOf(w.t, now)}</td>
    </tr>
  );
  const note = W.ok === false ? '원천 못 읽음' : <>{`12시간 ${W.feed.length}건`}{W.persons24 !== null ? ` · 24h KOL ${W.persons24}명${W.usd24 !== null ? ` ${usd(W.usd24)}` : ''}` : ''}{W.kol_ok === false ? ' · KOL 원천 못 읽음' : ''}{kStale ? <span className="nx-stop"> KOL 멈춤 {secAgo(W.kol_age_s)}</span> : null}</>;
  return (
    <Sec title="지갑 흐름" testid="nx-flows" note={note} right={<Go href="/coins">지갑 전체</Go>}>
      <div className="nxo-twrap">
        <table className="nxo-table nx-t">
          <thead><tr><th>시각</th><th>종류</th><th>누가</th><th>종목</th><th className="num">금액</th><th>어디로</th><th></th></tr></thead>
          <tbody>{shown.length === 0 ? <tr><td colSpan={7} className="nx-none">없음 — 12시간 안에 KOL 입금·팀 지갑 알림·거래소 유입 없음</td></tr> : shown.map(row)}</tbody>
        </table>
      </div>
      {rest.length > 0 && (
        <details className="nx-fold"><summary><b>나머지 {rest.length}건</b></summary>
          <div className="nxo-twrap"><table className="nxo-table nx-t"><tbody>{rest.map(row)}</tbody></table></div>
        </details>
      )}
      <div className="nx-coins">
        {W.coins.length > 0 ? <><span className="nx-dim">물리는 코인 · KOL 24h 국내 입금: </span>{W.coins.map((c) => <span key={c.sym} className="nx-chip"><b>{c.sym}</b> {c.persons ?? '?'}명{c.usd !== null ? ` ${usd(c.usd)}` : ''}</span>)}</> : <span className="nx-dim">물리는 코인 없음</span>}
        {W.deposits_hidden_n !== null && W.deposits_hidden_n > 0 ? <span className="nx-dim"> · 입금 {W.deposits_hidden_n}건 숨김 (&lt; {usd(W.deposits_min_usd ?? 50_000)})</span> : null}
      </div>
    </Sec>
  );
}

function Score({ home }: { home: NexusHomeData }) {
  const S = home.score;
  const vcls = (v: string) => (/허수|안 ?된다|폐기/.test(v) ? 'nxo-bad' : /된다|돈 됐다/.test(v) ? 'nxo-ok' : '');
  return (
    <Sec title="신호 성적표" testid="nx-score" note={S.ok === false ? '못 읽음' : `7일 · 알림 결과 원장 · ${secAgo(S.age_s)} 채점`} right={<Go href="/alerts">성적 전체</Go>}>
      <div className="nxo-twrap">
        <table className="nxo-table nx-t">
          <thead><tr><th>신호</th><th className="num">맞음</th><th className="num">채점</th><th className="num">맞음%</th><th className="num">순익 중앙</th><th>판정</th><th>정책</th></tr></thead>
          <tbody>
            {S.rows.length === 0 ? <tr><td colSpan={7} className="nx-none">없음</td></tr> : S.rows.map((r, i) => (
              <tr key={i}>
                <td className="nx-wrap"><b>{stripKey(r.name)}</b>{r.sig && <span className="nx-dim nx-mono"> {r.sig}</span>}</td><td className="num">{r.hit ?? '?'}</td><td className="num">{r.scored ?? '?'}</td><td className="num">{r.hit_pct === null ? '—' : `${Math.round(r.hit_pct)}%`}</td>
                <td className={`num${toneOf(r.med_usd_1k)}`}>{usd1kBp(r.med_usd_1k)}</td><td className={vcls(r.verdict)}>{r.verdict || '—'}</td><td className="nx-dim">{r.policy === 'ledger_only' ? '기록만' : r.policy || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Sec>
  );
}

function Ops({ ops, now }: { ops: NexusOp[]; now: number }) {
  return (
    <Sec title="운영 메모" testid="nx-ops" note={ops.length ? `${ops.length}건 · 여기서는 읽기만` : '읽기만'}>
      {ops.length === 0 ? <Empty text="없음" /> : (
        <ul className="nxo-att inner nx-ops">
          {ops.map((o, i) => (
            <li key={i} className={toneCls(o.tone)}>
              <i className={`nxo-dot ${toneCls(o.tone) || 'none'}`} />
              <span className="nxo-t">{o.cat && <span className="nx-badge">{o.cat}</span>}{o.title}{o.detail && <span className="nxo-hint">{o.detail}</span>}{o.href && <span className="nxo-hint"><Go href={o.href}>대시보드에서 보기</Go></span>}</span>
              <span className="nxo-at">{o.ts ? `${kst(o.ts)} · ${relTime(o.ts, now)}` : ''}</span>
            </li>
          ))}
        </ul>
      )}
    </Sec>
  );
}

const CAT_KO: Record<string, string> = { listing: '상장', ddari: '따리', team: '팀/지갑', gap: '갭', crime: '크라임', pulse: '펌프', ops: '장애', alert: '알람' };
const CAT_TONE: Record<string, string> = { listing: 'info', ddari: 'ok', team: 'warn', gap: 'ok', crime: 'bad', pulse: 'warn', ops: 'bad', alert: 'warn' };

function fmtPx(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 100) return v.toFixed(2);
  if (a >= 1) return v.toFixed(4);
  if (a >= 0.01) return v.toFixed(5);
  return v.toFixed(8).replace(/0+$/, '0');
}

/** 검증된 기회 = 검증 파일(gap_verify_grades) 의 '검증됨' 가족. 없으면 성적표의 '된다' 판정을 세되 '안 된다/허수'는 뺀다 — 원시 신호 수가 아니다. */
const verifiedRows = (home: NexusHomeData) => home.panel?.opps ?? home.score.rows.filter((r) => /된다|검증/.test(r.verdict) && !/안 ?된다|허수/.test(r.verdict)).map((r) => ({ name: r.name, hit_pct: r.hit_pct, med_usd_1k: r.med_usd_1k, n: r.scored, verdict: r.verdict }));

function SummaryStrip({ home }: { home: NexusHomeData }) {
  const s = home.summary ?? { listings: null, ddari_pnl_usd: null, ddari_realized_usd: null, ddari_unrealized_usd: null, ddari_label: null, alerts_important: null, system_issues: null };
  const p = home.panel;
  const ddariMain = s.ddari_label || (s.ddari_pnl_usd == null ? '—' : usd(s.ddari_pnl_usd));
  const verified = verifiedRows(home).length;
  const cells = [
    { k: '엔진', v: p ? `${p.engineMode} · ${p.engineNote}` : '응답 없음', cls: p ? '' : ' neg', h: '엔진 /api/status' },
    { k: '운전', v: p ? `${p.crimeDriving.length}개` : '—', cls: p && p.crimeDriving.length ? ' pos' : '', h: '원시 판독 · 매매 지시 아님' },
    { k: '대기', v: p ? `${p.crimeWaiting.length}개` : '—', cls: '', h: '원시 판독' },
    { k: '우리 신호 먼저', v: p ? `${p.signalFirst.length}개` : '—', cls: p && p.signalFirst.length ? ' pos' : '', h: '원시 신호 · 검증 아님' },
    { k: '검증된 기회', v: `${verified}건`, cls: verified ? ' pos' : '', h: p?.oppsAsof ? `${p.oppsAsof} 채점` : '검증 파일 기준' },
    { k: '오늘 알림', v: s.alerts_important == null ? '—' : `${s.alerts_important}건`, cls: (s.alerts_important ?? 0) > 0 ? ' neg' : '', h: '중요 알림' },
    { k: '지갑 움직임', v: home.flows.ok === false ? '못 읽음' : home.flows.persons24 != null ? `24시간 ${home.flows.persons24}명` : `${home.flows.feed.length}건`, cls: home.flows.ok === false ? ' neg' : '', h: 'KOL·팀 지갑 감시' },
    { k: '따리 모의 실현/미실현', v: ddariMain, cls: toneOf(s.ddari_realized_usd ?? s.ddari_pnl_usd), h: '모의 · 실거래 없음' },
  ];
  return (
    <Sec title="오늘 요약" testid="nx-summary" note="한눈에 · 읽기만 · 원시 신호와 검증은 다른 칸">
      <div className="nx-kpis">
        {cells.map((c) => (
          <div key={c.k} className="nx-kpi">
            <div className="nx-dim">{c.k}</div>
            <div className={`nx-sum-v${c.cls}`}>{c.v}</div>
            <div className="nx-dim nx-src">{c.h}</div>
          </div>
        ))}
      </div>
    </Sec>
  );
}

function CoinCard({ c, kind }: { c: NonNullable<NexusHomeData['panel']>['crimeDriving'][number]; kind: 'drive' | 'wait' }) {
  return (
    <article className={`nx-tile ${kind === 'drive' ? 'on' : ''}`}>
      <div className="nx-tile-h">
        <Go href={`/crime?sym=${encodeURIComponent(c.sym)}`} className="nx-ext nx-sym"><b>{c.sym}</b></Go>
        {c.stage && <span className="nx-badge">{c.stage}</span>}
        {c.ret24h != null && <span className={`nx-num${toneOf(c.ret24h)}`}>{sgn(c.ret24h, 1)} 하루</span>}
      </div>
      <div className="nx-tile-n">
        <span>지금 {fmtPx(c.px)}</span>
        {c.target1 != null && <span>목표 {fmtPx(c.target1)}{c.target2 != null ? ` · ${fmtPx(c.target2)}` : ''}</span>}
        {c.invalid != null && <span>무효 {fmtPx(c.invalid)} 아래</span>}
      </div>
      {c.why && <div className="nx-detail">{c.why}</div>}
    </article>
  );
}

function CrimeSec({ home }: { home: NexusHomeData }) {
  const p = home.panel;
  if (!p) return null;
  return (
    <Sec title="크라임" testid="nx-crime" note={`운전 ${p.crimeDriving.length} · 대기 ${p.crimeWaiting.length} · 우리 신호 먼저 ${p.signalFirst.length} · 원시 판독`} right={<Go href="/crime">크라임 전체</Go>}>
      {p.crimeDriving.length === 0 ? <Empty text="지금 운전 중인 종목 없음" /> : <div className="nx-tiles">{p.crimeDriving.map((c) => <CoinCard key={c.sym} c={c} kind="drive" />)}</div>}
      {p.crimeWaiting.length > 0 && (
        <details className="nx-fold" open={p.crimeWaiting.length <= 6}>
          <summary><b>대기 {p.crimeWaiting.length}</b> <span className="nx-dim">아직 안 움직임</span></summary>
          <div className="nx-tiles">{p.crimeWaiting.map((c) => <CoinCard key={c.sym} c={c} kind="wait" />)}</div>
        </details>
      )}
      {p.signalFirst.length > 0 && (
        <div className="nx-chips">
          <span className="nx-dim">우리 신호 먼저</span>
          {p.signalFirst.map((s) => <span key={s.sym} className="nx-chip"><b>{s.sym}</b> {s.label}{s.ret1h != null ? ` ${sgn(s.ret1h, 1)}` : ''}</span>)}
        </div>
      )}
    </Sec>
  );
}

function SmallSec({ home }: { home: NexusHomeData }) {
  const p = home.panel;
  if (!p) return null;
  return (
    <Sec title="소형주" testid="nx-small" note={p.small.length ? `강한 자리 ${p.small.length} · 판독기 v2` : '강한 자리 없음'} right={<Go href="/smallcap">소형주 전체</Go>}>
      {p.small.length === 0 ? <Empty text="지금 눈에 띄는 소형주 없음" /> : (
        <div className="nx-tiles">
          {p.small.map((s) => (
            <article key={s.sym} className="nx-tile">
              <div className="nx-tile-h"><Go href={`/smallcap?sym=${encodeURIComponent(s.sym)}`} className="nx-ext nx-sym"><b>{s.sym}</b></Go>{s.stage && <span className="nx-badge">{s.stage}</span>}{s.ret1h != null && <span className={`nx-num${toneOf(s.ret1h)}`}>{sgn(s.ret1h, 1)} 1시간</span>}</div>
              {s.card && <div className="nx-detail">{s.card.split('\n')[0]}</div>}
            </article>
          ))}
        </div>
      )}
    </Sec>
  );
}

function OppSec({ home }: { home: NexusHomeData }) {
  const p = home.panel;
  const rows = verifiedRows(home);
  const pass = home.funnel.pass;
  return (
    <Sec title="갭 기회" testid="nx-opps" note={<>{p?.oppsAsof ? `${p.oppsAsof} 채점 · 검증된 가족만` : '검증된 가족만'}{pass !== null ? ` · 지금 깔때기 통과 ${pass}` : ''}</>} right={<Go href="/arb">갭 전체</Go>}>
      {pass === 0 && <div className="nx-callout nx-callout-warn">검증된 가족은 지난 성적이다. 지금 깔때기를 통과한 갭은 0 — 당장 실행할 수 있는 수익은 없다.</div>}
      {rows.length === 0 ? <Empty text="검증된 기회 없음" /> : (
        <div className="nx-tiles">
          {rows.map((r) => (
            <article key={r.name} className="nx-tile on">
              <div className="nx-tile-h"><b>{stripKey(r.name)}</b><span className="nx-badge ok">검증됨</span></div>
              <div className="nx-tile-n">
                {r.hit_pct != null && <span>맞음 {Math.round(r.hit_pct)}%</span>}
                {r.med_usd_1k != null && <span className={`nx-num${toneOf(r.med_usd_1k)}`}>순익 중앙 {usd1kBp(r.med_usd_1k)}</span>}
                {r.n != null && <span>{r.n}건 채점</span>}
              </div>
            </article>
          ))}
        </div>
      )}
    </Sec>
  );
}

function WalletSec({ home, now }: { home: NexusHomeData; now: number }) {
  const W = home.flows;
  const shown = W.feed.slice(0, 6);
  return (
    <Sec title="지갑 움직임" testid="nx-wallets" note={W.ok === false ? '원천 못 읽음' : `최근 ${W.feed.length}건${W.persons24 != null ? ` · 24시간 ${W.persons24}명` : ''}`} right={<Go href="/coins">지갑 전체</Go>}>
      {shown.length === 0 ? <Empty text="최근 감시 지갑 이동 없음" /> : (
        <div className="nx-tiles">
          {shown.map((w, i) => (
            <article key={i} className="nx-tile">
              <div className="nx-tile-h">
                <b>{w.sym}</b>
                <span className="nx-badge">{KIND_KO[w.kind] === 'KOL' ? '감시 지갑' : (KIND_KO[w.kind] ?? w.kind)}</span>
                <span className="nx-num">{usd(w.usd)}</span>
              </div>
              <div className="nx-tile-n">
                <span>{w.who || '—'}</span>
                <span>{vko(w.venue)}{w.kr === true ? ' · 국내' : ''}</span>
                <span className="nx-dim">{ageOf(w.t, now)}</span>
              </div>
            </article>
          ))}
        </div>
      )}
    </Sec>
  );
}

function LabSec({ home }: { home: NexusHomeData }) {
  const p = home.panel;
  if (!p) return null;
  return (
    <Sec title="연구소 모의 카드" testid="nx-lab" note={`모의 ${p.labN}장 · 실거래 없음`} right={<Go href="/smallcap">연구소 자리</Go>}>
      {p.lab.length === 0 ? <Empty text="유효한 모의 카드 없음" /> : (
        <div className="nx-tiles">
          {p.lab.map((c) => (
            <article key={`${c.sym}-${c.entry}`} className="nx-tile">
              <div className="nx-tile-h"><b>{c.sym}</b><span className="nx-badge">{c.side}</span><span className="nx-dim">{c.venue}</span></div>
              <div className="nx-tile-n">
                {c.entry && <span>자리 {c.entry}</span>}
                {c.stop && <span>손절 {c.stop}</span>}
                {c.tp && <span>목표 {c.tp}</span>}
              </div>
              {c.note && <div className="nx-detail">{c.note}</div>}
            </article>
          ))}
        </div>
      )}
    </Sec>
  );
}

function StratSec({ home }: { home: NexusHomeData }) {
  const p = home.panel;
  if (!p) return null;
  const live = p.strategies.filter((s) => s.running);
  const stopped = p.strategies.filter((s) => !s.running);
  return (
    <Sec title="감시 방법" testid="nx-strats" note={`실행 ${live.length} · 중지 ${stopped.length}`} right={<Go href="/sys">시스템</Go>}>
      {p.scanNote && <div className="nx-callout">{p.scanNote}</div>}
      {live.length === 0 ? <Empty text="실행 중인 감시 없음" /> : (
        <ul className="nx-strat">
          {live.map((s) => (
            <li key={s.id}><b>{s.name}</b><span className="nx-dim">{s.lastAgo}</span><span className="nx-dim">신호 {s.signals} · 체결 {s.execs}</span></li>
          ))}
        </ul>
      )}
      {stopped.length > 0 && (
        <details className="nx-fold">
          <summary><b>중지 {stopped.length}</b> <span className="nx-dim">지금은 안 돌아감</span></summary>
          <ul className="nx-strat">
            {stopped.map((s) => <li key={s.id}><b>{s.name}</b><span className="nx-dim">중지</span></li>)}
          </ul>
        </details>
      )}
    </Sec>
  );
}

function ActivityFeed({ home, now }: { home: NexusHomeData; now: number }) {
  const rows: NexusFeedItem[] = home.activity || [];
  const fail = rows.filter((r) => r.cat === 'ops' || /실패|장애/.test(r.title));
  const rest = rows.filter((r) => !fail.includes(r));
  const item = (r: NexusFeedItem, i: number, forced?: string) => {
    const tone = forced ?? (toneCls(r.tone) || toneCls(CAT_TONE[r.cat] || 'info'));
    return (
      <li key={i} className={tone}>
        <i className={`nxo-dot ${tone || 'none'}`} />
        <span className="nxo-t">
          <span className="nx-badge">{forced ? '장애' : CAT_KO[r.cat] || r.cat}</span>
          {!forced && r.venue ? <span className="nx-badge">{r.venue}</span> : null}
          {!forced && r.coin ? <b>{r.coin} </b> : null}
          {r.title}
          {!forced && r.confirmed === false ? <span className="nxo-hint">미확정</span> : !forced && r.confirmed === true ? <span className="nxo-hint">확정</span> : null}
          {r.summary ? <span className="nxo-hint">{r.summary}</span> : null}
          {r.href ? <span className="nxo-hint"><Go href={r.href}>상세</Go></span> : null}
        </span>
        <span className="nxo-at">{r.ts ? `${kstDay(r.ts, now)} · ${relTime(r.ts, now)}` : ''}</span>
      </li>
    );
  };
  return (
    <Sec title="최근 활동" testid="nx-activity" note={rows.length ? `최근 ${rest.length}건 · 24시간` : '최근 24시간 사건 없음'} right={<Go href="/notify">알림 전체</Go>}>
      {rest.length === 0 && fail.length === 0 ? <Empty text="최근 활동 없음 — 상장·갭·지갑 이동이 여기 쌓입니다" /> : (
        <ul className="nxo-att inner nx-ops">{rest.map((r, i) => item(r, i))}</ul>
      )}
      {fail.length > 0 && (
        <details className="nx-fold">
          <summary><b>장애 {fail.length}건, 펼치기</b> <span className="nx-dim">요약에서 접어 둠</span></summary>
          <ul className="nxo-att inner nx-ops">{fail.map((r, i) => item(r, i, 'bad'))}</ul>
        </details>
      )}
    </Sec>
  );
}

/** 자세한 화면으로 가는 길 — 전부 네이티브(새 탭·:3005 없음). */
const DASH_PAGES: [string, string, string][] = [
  ['/basket', '바스켓 분석', '종목별 크라임·SR·매매 카드·온체인'],
  ['/smallcap', '소형캡 판독', '상시 감시 + 크라임 판독기 v2'],
  ['/crime', '크라임', '단계·근거·과거 같은 패턴 결과'],
  ['/paper-pnl', '모의 손익', '모의 실행 가상 매매 성적'],
  ['/notify', '알림', '알림 피드·성적·흐름'],
  ['/sys', '시스템', '고장·수집·엔진·키 상태'],
];

function DashLinks({ home }: { home: NexusHomeData }) {
  const open = home.actions.filter((a) => a.fold !== 'fix').length;
  const fix = home.actions.filter((a) => a.fold === 'fix').length;
  return (
    <Sec title="화면 바로가기" testid="nx-links" note={`할 일 ${open}${fix ? ` · 고칠 것 ${fix}` : ''} · 모두 허브 안에서 열림`}>
      <div className="nx-coins nx-links">
        {DASH_PAGES.map(([path, label, hint]) => <Go key={path} href={path} title={hint} className="nx-ext nx-link-chip">{label}</Go>)}
      </div>
    </Sec>
  );
}

/* ───────── 대시보드 원본 받은편지함(InboxPage): 접어서, 펼칠 때만 올린다 ───────── */
const Inbox = lazy(() => import('@nexus-dash/app/page'));
function InboxFold() {
  const [open, setOpen] = useState(false);
  return (
    <details className="nxo-sec nxo-fold-sec nxo-inbox" open={open} data-testid="nx-ov-inbox">
      <summary className="nxo-sh" onClick={(e) => { e.preventDefault(); setOpen((o) => !o); }}>
        <span className="nxo-title">대시보드 받은편지함 원본</span>
        <span className="nxo-note">행동 카드(사고·팔고·피할 것)·긴급·시장 띠 — 대시보드 홈 그대로, 읽기 전용</span>
      </summary>
      <div className="nxo-body nxo-inbox-b">
        {open && <Suspense fallback={<div className="nx-note">받은편지함 불러오는 중…</div>}><Inbox /></Suspense>}
      </div>
    </details>
  );
}

/* ───────── the view ───────── */

export function NexusOverview({ mode, now }: { mode: HubMode; now: number }) {
  const home = mode.nexus;
  const kpis = kpisOf(mode);
  const sections = mode.page?.sections ?? [];
  const full = typeof location !== 'undefined' && new URLSearchParams(location.search).get('full') === '1';
  return (
    <div className="nx-ov" data-testid="nexus-overview">
      <OvLead mode={mode} />
      {kpis.length > 0 && <div className="nxo-kpis" data-testid="nx-ov-kpis">{kpis.map((k, i) => <OvKpi key={i} k={k} />)}</div>}
      <section className="nxo-sec" aria-label="주의" data-testid="nx-ov-att">
        <div className="nxo-sh"><span className="nxo-title">주의</span><span className="nxo-cnt">{mode.alerts.length}</span></div>
        <OvAttention alerts={mode.alerts} now={now} />
      </section>
      {home ? (
        <>
          <Fresh home={home} now={now} />
          <Market home={home} />
          <SummaryStrip home={home} />
          <CrimeSec home={home} />
          <SmallSec home={home} />
          <OppSec home={home} />
          <WalletSec home={home} now={now} />
          <LabSec home={home} />
          <StratSec home={home} />
          <ActivityFeed home={home} now={now} />
          <DashLinks home={home} />
        </>
      ) : (
        <div className="nx-empty" data-testid="nx-ov-nohome">대시보드 요약(/api/v2/home)을 아직 못 받았다 — 허브 상태의 NEXUS 원천을 확인.</div>
      )}
      {sections.map((s, i) => <OvSection key={`${s.title}#${i}`} s={s} />)}
      {home && (
        <details className="nxo-sec nxo-fold-sec nxo-full" open={full} data-testid="nx-ov-full">
          <summary className="nxo-sh"><span className="nxo-title">전체 보기</span><span className="nxo-note">할 일 카드 · 오늘 12시간 · 상장 · 지갑 흐름 · 신호 성적표 · 운영 메모 — 위 요약의 상세</span></summary>
          <div className="nxo-body nxo-full-b">
            <Todo home={home} />
            <Band home={home} now={now} />
            <Listing home={home} now={now} />
            <Flows home={home} now={now} />
            <Score home={home} />
            <Ops ops={home.ops} now={now} />
          </div>
        </details>
      )}
      <InboxFold />
    </div>
  );
}
export default NexusOverview;
