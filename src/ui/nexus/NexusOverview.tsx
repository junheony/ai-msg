/**
 * NEXUS 홈 > 지금 — 허브 요약(복원). 908fad9 의 src/ui/hub/NexusHome.tsx(외부 링크 판)를 네이티브 안으로 옮긴 것.
 * 맨 위는 「지금 뭐 해?」(2026-11-15, HomeNow): 지금 할 일 하나 · 다음 2~3개 · 기다리는 트리거 · 숫자 세 개와 '그래서',
 * 그 아래 접힌 '승인함 · 차트 · 원숫자'(승인 한 줄 · 차트 세 장 · 위험/라이브 준비 · KPI 칸). 그 다음은 예전 순서 그대로: 데이터 나이 · 시장 한 줄 · 오늘 요약 · 크라임 · 소형주 ·
 * 갭 기회(검증된 것만) · 지갑 움직임 · 주장 검증(X 포스트 판정, VerifySec) · 빗썸 펌핑 전조(모의, PrepumpSec) · 연구소 모의 카드 · 감시 방법 · 최근 활동 · 화면 바로가기 · 서버 묶음(전략/리스크·킬스위치/거래소·체인) ·
 * 접힌 전체 보기(할 일 카드 · 오늘 12시간 · 상장 · 지갑 흐름 · 신호 성적표 · 운영 메모).
 * 자료는 `mode.nexus`(서버 src/server/hub/nexus.ts 가 /api/v2/home·엔진·상태 파일을 읽어 비밀을 걷은 것) — 여기서는 모양만.
 * 링크는 전부 네이티브(Link 심 → `/?nx=…`, 종목 유지). 새 지표 없음: 지표마다 출처와 나이가 적혀 있고, 원시 신호와 '검증됨'은 다른 말로 쓴다.
 * 대시보드 CSS 가 `.nxr .v/.t/.n/.b/.lead` 같은 맨 클래스를 가두어 쓰므로 허브의 .sec/.kpi/.att 를 그대로 못 쓴다 — 이 화면은 nxo-/nx- 이름만 쓴다.
 */
import { Suspense, lazy, useState, type ReactNode } from 'react';
import { withChunkRetry } from '../chunkReload';
import type { HubAlert, HubKpi, HubMode, HubSection, NexusAction, NexusFeedItem, NexusHome as NexusHomeData, NexusOp } from '../../shared/hub-types';
import { pctBp, usd1kBp } from '../../shared/bp';
import { routeKo } from '../../shared/nexus-words';
import { decisionOf, headlineOf, kpisOf } from '../hub/modeFacts';
import { isFixAction, nexusPill } from '../hub/nexusCalm';
import { coveredAlert, homeKpis, homeStale, splitActions, type HomeKpi } from './homeVerdict';
import { stateClass } from '../hub/modes';
import { isTechnical, plain, plainLine } from '../hub/plain';
import { relTime } from '../hub/time';
import { HHMM, ms, kst, kstDay, ageOf, secAgo, sgn, toneOf, usd } from '../hub/nexusFmt';
import { CoinsSec } from '../hub/NexusCoins';
import { Empty, Go, Sec, dashPath } from '../hub/nexusParts';
import { TabChoice } from '../hub/controls/TabButtons';
import { DESK_CHOICES, MODE as DESK_MODE, deskIdOfAction, deskKey, deskOptions } from './desk/deskChoices';
import { LiveReady, RiskFold } from './TodayLook';
import { VerifySec } from './VerifySec';
import { PrepumpSec } from './PrepumpSec';
import { Inflows, WeekPnl, WeekSignals } from './HomeHero';
import { HomeNow, HomeNumbers, useNowApprovals } from './HomeNow';
import { nowPlan } from './homeNow';
import { ApprovalInbox, type ApprovalExtra } from '../hub/controls/Approvals';
import './nexus-overview.css';

/* ───────── formatting (908fad9 그대로) ───────── */

export { ageOf, kst, kstDay, secAgo, sgn, usd } from '../hub/nexusFmt';
/** A signal's name without the ledger key the dashboard appends (`국내↔국내 갭(kr_gap)`). */
const stripKey = (s: string) => s.replace(/\s*\([^)]*\)\s*$/, '');
const won = (v: number | null | undefined, digits = 0): string => (v === null || v === undefined ? '—' : `₩${v.toLocaleString('en-US', { maximumFractionDigits: digits })}`);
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

export { dashPath };

/* ───────── 허브 리드 · KPI · 주의 (HubPage 의 Lead/Kpi/Attention 과 같은 글·논리, 이름만 nxo-) ───────── */

/**
 * 맨 위 — 「지금 뭐 해?」(오너 2026-11-15): 주 행동 하나 · 다음 2~3개 · 다음 트리거(HomeNow), 그 아래 숫자 세 개와 '그래서'(HomeNumbers).
 * 서버 헤드라인(숫자 줄)·다음 결정은 '원문'에 접어 둔다. 홈 자료가 없으면 서버 헤드라인 그대로.
 */
/** r13: 「NEXUS 유닛 실패 9」 — 실패 숫자만 40px/600/tabular-nums 로 키운다(.nxo-fail-n). 다른 말은 그대로. */
export function failHeadline(h: string): ReactNode {
  const m = /^(NEXUS 유닛 실패 )(\d+)(.*)$/.exec(h);
  return m ? <>{m[1]}<span className="nxo-fail-n" data-testid="nx-fail-n">{m[2]}</span>{m[3]}</> : h;
}

/** r13b: 히어로 왼쪽 막대는 머리 알약과 같은 판정(nexusPill)을 따른다 — 알약이 '주의'면 막대도 warn. */
export const leadBarClass = (mode: HubMode): string => stateClass(nexusPill(mode).state);

function OvLead({ mode, now }: { mode: HubMode; now: number }) {
  const headline = plain(headlineOf(mode));
  const decision = decisionOf(mode);
  if (!mode.nexus) {
    return (
      <div className={`nxo-lead ${leadBarClass(mode)}`} data-testid="nx-ov-lead">
        <p className={`nxo-h${headline.length > 56 ? ' long' : ''}`}>{failHeadline(headline)}</p>
        <p className="nxo-d"><span className="nxo-dk">다음 결정</span> {isTechnical(decision) ? <>아래 주의 항목 확인 <details className="nx-raw"><summary>자세히</summary><pre>{decision}</pre></details></> : plain(decision)}</p>
      </div>
    );
  }
  const raw = (
    <details className="nx-raw nxo-rawline hnw-raw">
      <summary>원문</summary>
      <p className="nxo-h-raw">{headline}</p>
      <p className="nxo-d"><span className="nxo-dk">다음 결정</span> {isTechnical(decision) ? <pre>{decision}</pre> : plain(decision)}</p>
    </details>
  );
  return (
    <>
      <HomeNow home={mode.nexus} now={now} raw={raw} />
      <HomeNumbers home={mode.nexus} now={now} />
    </>
  );
}

/**
 * 승인 한 줄(오너 2026-11-11 "승인함 · 다음 할 일 · 정하실 일 · 할 일 보기가 세 군데 반복"): 허브 승인함 + NEXUS 정하실 일 + 할 일을
 * 같은 `승인 N건 ›` 한 줄로. 펼치면 정하실 일(책상 결정은 버튼) → 할 일 전체 링크 → 허브 승인 쪽지 순서.
 */
function ApproveLine({ home, now, top = [] }: { home: NexusHomeData | undefined; now: number; top?: string[] }) {
  // 홈 자료가 없어도(NEXUS 응답 없음) 승인함 줄은 그린다 — 승인 요청이 사라져 보이면 안 됨
  if (!home) return <div className="nxh-approve" data-testid="nx-approve"><ApprovalInbox mode="nexus" now={now} extra={{ count: 0, note: '', body: null }} /></div>;
  const { decide, open } = splitActions(home.actions);
  // 맨 위 '지금 할 일'에 이미 나온 정하실 일은 여기서 되풀이하지 않는다(같은 것 두 번 금지) — 나머지만 버튼째로.
  const here = decide.filter((a) => !top.includes(a.id));
  const atTop = decide.length - here.length;
  const extra: ApprovalExtra = {
    count: decide.length,
    note: [decide.length ? `정하실 일 ${decide.length}` : '', open.length ? `할 일 ${open.length}` : ''].filter(Boolean).join(' · '),
    body: (
      <div className="nxo-decide" data-testid="nx-decide">
        {here.length > 0 && <ul>{here.map((a) => <li key={a.id}><b>{a.title}</b>{a.href && <Go href={a.href}>열기</Go>}<DeskActionChoice a={a} /></li>)}</ul>}
        <p className="nx-dim">{atTop ? `정하실 일 ${atTop}건은 맨 위 '지금 할 일'에 · ` : ''}{open.length ? `열린 할 일 ${open.length}건` : '열린 할 일 없음'} · <Go href="/notify">할 일 전체 보기</Go></p>
      </div>
    ),
  };
  return <div className="nxh-approve" data-testid="nx-approve"><ApprovalInbox mode="nexus" now={now} extra={extra} /></div>;
}

function OvKpi({ k }: { k: HomeKpi }) {
  const value = plain(k.value) || k.value;
  const { hint } = plainLine('', k.hint);
  const width = Array.from(value).reduce((n, ch) => n + (/[ᄀ-ᇿ　-鿿가-힯＀-￯]/.test(ch) ? 1.8 : 1), 0) + (k.unit?.length ?? 0) * 0.7;
  const size = width > 13 ? ' xxs' : width > 11 ? ' xs' : width > 8 ? ' sm' : '';
  const body = (
    <>
      <span className="nxo-kl" title={k.label}>{plain(k.label)}{k.tag && k.tag !== '미측정' && <span className={`nxo-tag t-${k.tag}`}>{k.tag}</span>}</span>
      <span className={`nxo-kv${size}${k.tag === '미측정' ? ' miss' : ''}`} title={`${k.value}${k.unit ?? ''}`}>{value}{k.unit && <span className="nxo-ku">{k.unit}</span>}</span>
      {k.bar && k.bar.total > 0 && (
        <span className="nxo-kbar" role="img" aria-label={k.bar.parts.map((p) => `${p.label} ${p.n}`).join(' · ')}>
          {k.bar.parts.filter((p) => p.n > 0).map((p) => <i key={p.label} className={p.cls} style={{ flexGrow: p.n }} title={`${p.label} ${p.n}`} />)}
        </span>
      )}
      {hint && <span className={`nxo-kh ${k.status ?? ''}`} title={k.hint}>{hint}</span>}
    </>
  );
  return k.href
    ? <Go href={k.href} className={`nxo-kpi nxo-kpi-a ${k.status ?? ''}`} title={`${k.label} — 자세히`}>{body}</Go>
    : <div className={`nxo-kpi ${k.status ?? ''}`}>{body}</div>;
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

/** 주의 — 고장 항목(유닛 실패·고장·알람 건수)은 홈에 펼치지 않는다(2026-11-10 오너 원칙): 이름 있는 한 줄 + 시스템 탭 버튼. 다른 항목만 펼쳐 둔다. */
/** 최근 실패한 유닛 N개 (새것부터): 홈의 운영 줄 중 고장·실패만. 이름 · 때 · 한 줄 원인. 홈 자료가 없으면 빈 목록 — 지어내지 않는다. */
export function recentFailedUnits(ops: readonly NexusOp[] | undefined, limit = 3): NexusOp[] {
  return (ops ?? []).filter((o) => o.cat === '고장' || /실패|failed/i.test(o.title))
    .sort((a, b) => (Date.parse(b.ts ?? '') || 0) - (Date.parse(a.ts ?? '') || 0)).slice(0, limit);
}

function FailedUnits({ units, now }: { units: NexusOp[]; now: number }) {
  if (!units.length) return null;
  return (
    <div className="nxo-failed" data-testid="nx-failed-units">
      <p className="nxo-failed-h">최근 실패한 유닛 <span>{units.length}개</span></p>
      <ol>{units.map((o, i) => (
        <li key={i}>
          <b>{plain(o.title)}</b>
          {o.ts && <time dateTime={o.ts}>{relTime(o.ts, now)}</time>}
          {o.detail && <span>{plain(o.detail)}</span>}
        </li>
      ))}</ol>
    </div>
  );
}

export function OvAttSec({ mode, now }: { mode: HubMode; now: number }) {
  const covered = mode.nexus ? mode.alerts.filter(coveredAlert) : [];
  // 홈 자료가 없으면 맨 위 머리글이 서버 헤드라인(예: 「NEXUS 유닛 실패 9」)을 그대로 말한다 — 같은 줄을 주의에 또 쓰지 않는다 (r11).
  const headline = mode.nexus ? null : plain(headlineOf(mode));
  const fresh = mode.alerts.filter((a) => !covered.includes(a) && !(headline && plain(a.text) === headline));
  const failed = recentFailedUnits(mode.nexus?.ops);
  return (
    <section className="nxo-sec nxo-att-sec" aria-label="주의" data-testid="nx-ov-att">
      {fresh.length > 0 || (covered.length === 0 && mode.alerts.length === 0) ? (
        <>
          <div className="nxo-sh"><span className="nxo-title">주의</span><span className="nxo-cnt">{fresh.length}</span></div>
          <OvAttention alerts={fresh} now={now} />
        </>
      ) : null}
      <FailedUnits units={failed} now={now} />
      {covered.length > 0 && (
        <p className="nxo-att-raw" data-testid="nx-att-sys">
          <b>서버 고장 {covered.length}줄</b> <span className="nx-dim">{covered.map((a) => plainLine(a.text, a.hint).text).join(' · ')}</span> <Go href="/sys">시스템 탭에서 고치기</Go>
        </p>
      )}
    </section>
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

/** 데이터 나이 한 줄 — KILL·무장·유닛 실패는 허브 머리(NexusHeadPills)에 이미 있어 여기서는 안 되풀이한다. 30분 넘게 늙으면 작은 '지연' 배지만(왜·어느 칸인지는 위 판정 배너 한 곳이 말한다 — 빨강 아님). */
function Fresh({ home, now }: { home: NexusHomeData; now: number }) {
  const stale = homeStale(home, now);
  return (
    <div className="nx-fresh" data-testid="nx-fresh">
      {stale ? <span className="nx-lag" title={`대시보드 홈 계산이 ${kstDay(home.ts, now)} 에 멈춤 — 아래 시장·지갑·띠 값은 그때 값`}>지연</span> : null}
      <span className={`nx-fr-st ${stale ? 'lag' : home.late ? 'warn' : 'ok'}`}><i />데이터 {ageOf(home.ts, now)}{stale ? ` · ${kstDay(home.ts, now)} 기준` : home.late ? ' · 지연' : ''}</span>
      {home.late && home.late_what?.length ? <span className="nx-dim">{home.late_what.join(', ')} 불러오는 중</span> : null}
      <span className="nx-dim">대시보드 요약 · 엔진 상태 · 검증 기록 — 읽기만</span>
    </div>
  );
}

/** The one-line 시장 summary. */
function Market({ home, stale = false }: { home: NexusHomeData; stale?: boolean }) {
  const M = home.market, P = home.peg;
  const kStale = M.pulse_age_s !== null && M.pulse_age_s > STALE.pulse;
  const pStale = P.age_s !== null && P.age_s > STALE.peg;
  const stop = (age: number | null) => <span className="nx-stop">멈춤 {secAgo(age)}</span>;
  const item = (k: string, v: ReactNode, s?: ReactNode) => <span className="nx-mk"><span className="k">{k}</span><b>{v}</b>{s !== undefined && <span className="s">{s}</span>}</span>;
  const blocked = M.blocked_n;
  const pb = (v: number | null | undefined, signed = true) => (v === null || v === undefined ? '미측정' : pctBp(v, signed));
  return (
    <div className={`nx-market${stale ? ' stale' : ''}`} data-testid="nx-market" title={stale ? '대시보드 홈 계산이 멈춘 때의 값' : undefined}>
      {item('BTC', kStale ? stop(M.pulse_age_s) : M.btc.px === null ? '미측정' : `$${Math.round(M.btc.px).toLocaleString('en-US')}`, M.btc.v !== null && !kStale ? <span className={toneOf(M.btc.v)}>{sgn(M.btc.v, 1)} 24h</span> : undefined)}
      {item(`알트${M.alt.n !== null ? ` ${M.alt.n}종` : ''}`, kStale ? stop(M.pulse_age_s) : <span className={toneOf(M.alt.v)}>{sgn(M.alt.v, 1)}</span>, '중앙 24h')}
      {item('김프', kStale ? stop(M.pulse_age_s) : pb(M.kimp.v), M.kimp.n !== null ? `${M.kimp.n}종` : undefined)}
      {item('테더김프', pStale ? stop(P.age_s) : pb(P.tprem), P.bank !== null ? `업비트 ${won(P.upbit_usdt)} ÷ 은행 ${won(P.bank, 1)}` : '은행 환율 모름')}
      {item('입출금 중단', home.halts.length ? `${home.halts.length}건` : '없음', home.halts.length ? home.halts.slice(0, 3).join(' · ') : '12시간')}
      {blocked && (blocked.upbit !== null || blocked.bithumb !== null) ? item('막힘', `업비트 ${blocked.upbit ?? '?'} · 빗썸 ${blocked.bithumb ?? '?'}`, '경로') : M.blocked === true ? item('막힘', '있음') : null}
      {item('24h 최고', home.best_24h ?? '미측정', '원시 갭 · 검증 아님')}
      {item('국내갭 최고', home.kr.fresh === false ? <span className="nx-stop">자료 낡음 {secAgo(home.kr.age_s)}</span> : <>{pb(home.kr.best_net)}{home.kr.best_sym ? ` ${home.kr.best_sym}` : ''}</>, home.kr.min_net !== null ? `실행 기준 ${pb(home.kr.min_net, false)}` : undefined)}
    </div>
  );
}

/** 책상 결정(`ops:desk:<id>`)이면 그 선택지를 버튼으로 — 책상(/desk) 화면과 같은 키라 어디서 눌러도 같은 답. 모르는 결정은 열기 링크만. */
function DeskActionChoice({ a }: { a: NexusAction }) {
  const id = deskIdOfAction(a.id);
  const known = id ? DESK_CHOICES[id] : undefined;
  if (!id || !known) return null;
  const q = a.title.replace(/^승인 · /, '');
  return <TabChoice mode={DESK_MODE} itemKey={deskKey(id)} question={q} options={deskOptions({ id, q, options: Object.keys(known) })} />;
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
      {a.action && <div className="nx-act">→ {deskIdOfAction(a.id) && DESK_CHOICES[deskIdOfAction(a.id)!] ? "버튼으로 고르는 결정 — 맨 위 '지금 할 일'이나 승인함에서 골라요." : a.action}</div>}
      {a.nums.length > 0 && <div className="nx-nums">{a.nums.map((n, i) => <span key={i}>{n}</span>)}</div>}
      {a.detail && <div className="nx-detail">{a.detail}</div>}
    </article>
  );
}

function Todo({ home }: { home: NexusHomeData }) {
  const f = home.funnel;
  const open = home.actions.filter((a) => !isFixAction(a)).sort((a, b) => (TONE_RANK[a.tone] ?? 9) - (TONE_RANK[b.tone] ?? 9));
  // 고칠 것(유닛 고장·깨진 알람 — isFixAction)은 여기서 안 센다·안 보인다 — 시스템 탭 '고장 N' 접힌 줄과 그 안의 '할 일 고칠 것'(2026-11-10 오너 원칙).
  const steps: [string, number | null][] = [['전체', f.total], ['경로', f.route], ['식별', f.ident], ['깊이', f.depth], ['순익', f.net], ['통과', f.pass]];
  return (
    <Sec title="할 일" testid="nx-todo" note={<>{open.length ? `카드 ${open.length}` : '카드 없음'}{home.near.length ? ` · 근접 ${home.near.length}` : ''}</>} right={<Go href="/arb">갭 전체</Go>}>
      <div className="nx-funnel" title="국내갭 깔때기: 전체 → 경로 → 식별 → 깊이 → 순익 → 통과">
        {steps.map(([k, v], i) => <span key={k} className="nx-fs">{i > 0 && <i>→</i>}<span className="k">{k}</span><b>{v ?? '—'}</b></span>)}
        {f.pass === 0 && <span className="nx-dim nx-funnel-note">통과 0 — 지금 실행 가능한 갭은 없다</span>}
      </div>
      {open.length === 0 ? <Empty text="남은 할 일 없음 — 전부 처리했거나 조용함" /> : null}
      <div className="nx-cards">{open.map((a) => <Card key={a.id} a={a} />)}</div>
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

/** 검증된 기회 = 검증 파일(gap_verify_grades) 의 '검증됨' 가족. 없으면 성적표의 '된다' 판정을 세되 '안 된다/허수'는 뺀다 — 원시 신호 수가 아니다. */
const verifiedRows = (home: NexusHomeData) => home.panel?.opps ?? home.score.rows.filter((r) => /된다|검증/.test(r.verdict) && !/안 ?된다|허수/.test(r.verdict)).map((r) => ({ name: r.name, hit_pct: r.hit_pct, med_usd_1k: r.med_usd_1k, n: r.scored, verdict: r.verdict }));

/** 오늘 요약 — 8칸 숫자 대신 세 묶음: 확인(검증·엔진) / 추정(원시 판독, 쌓은 막대) / 기록(알림·지갑·모의 손익). 색으로 확인·추정·미확인을 나눈다. */
function SummaryStrip({ home }: { home: NexusHomeData }) {
  const s = home.summary ?? { listings: null, ddari_pnl_usd: null, ddari_realized_usd: null, ddari_unrealized_usd: null, ddari_label: null, alerts_important: null, system_issues: null };
  const p = home.panel;
  const ddariMain = s.ddari_label || (s.ddari_pnl_usd == null ? '미측정' : usd(s.ddari_pnl_usd));
  const verified = verifiedRows(home).length;
  const est = p ? [
    { k: '운전 추정', n: p.crimeDriving.length, cls: 'drive' },
    { k: '대기', n: p.crimeWaiting.length, cls: 'wait' },
    { k: '우리 신호 먼저', n: p.signalFirst.length, cls: 'sig' },
  ] : [];
  // 같은 코인이 대기·신호 먼저 둘 다에 있으면 한 번만 센다(코인 관측과 같은 정의: 고유 종목).
  const estN = p ? new Set([...p.crimeDriving, ...p.crimeWaiting, ...p.signalFirst].map((c) => c.sym)).size : 0;
  const estSum = est.reduce((a, b) => a + b.n, 0);
  const cell = (k: string, v: ReactNode, h: string, cls = '') => (
    <div className="nx-sum-c">
      <span className="nx-sum-k">{k}</span><span className={`nx-sum-v${cls}`}>{v}</span>
      <span className="nx-dim nx-src">{h}</span>
    </div>
  );
  return (
    <Sec title="오늘 요약" testid="nx-summary" note="확인 · 추정 · 기록 — 원시 신호와 검증은 다른 묶음">
      <div className="nx-sum">
        <div className="nx-sum-g g-ok">
          <div className="nx-sum-gh"><i />확인<span className="nx-dim">검증 파일·엔진 응답</span></div>
          {cell('검증된 신호', `${verified}개`, `${p?.oppsAsof ? `${p.oppsAsof} 채점 · ` : ''}지난 7일 성적 · 국내갭 지금 통과 ${home.funnel.pass ?? '미측정'}`, verified ? ' pos' : '')}
          {cell('엔진', p ? `${p.engineMode} · ${p.engineNote}` : '응답 없음', '엔진 상태', p ? '' : ' neg')}
        </div>
        <div className="nx-sum-g g-est">
          <div className="nx-sum-gh"><i />추정<span className="nx-dim">원시 판독 · 매매 지시 아님</span></div>
          {p ? (
            <div className="nx-sum-c">
              <span className="nx-sum-k">코인 판독 {estN}종{estSum > estN ? <span className="nx-dim"> (겹침 {estSum - estN} 뺌)</span> : null}</span>
              <span className="nx-stack" role="img" aria-label={est.map((e) => `${e.k} ${e.n}`).join(' · ')}>
                {est.filter((e) => e.n > 0).map((e) => <i key={e.k} className={e.cls} style={{ flexGrow: e.n }} title={`${e.k} ${e.n}`} />)}
              </span>
              <span className="nx-stack-l">{est.map((e) => <span key={e.k}><i className={e.cls} />{e.k} <b>{e.n}</b></span>)}</span>
              <span className="nx-dim nx-src">원시 신호 · 검증 아님</span>
            </div>
          ) : cell('코인 판독', '미측정', '엔진 패널 없음', ' miss')}
        </div>
        <div className="nx-sum-g g-log">
          <div className="nx-sum-gh"><i />기록<span className="nx-dim">알림·지갑·모의 매매</span></div>
          {cell('오늘 알림', s.alerts_important == null ? '미측정' : `${s.alerts_important}건`, '중요 알림 · 알림 탭', s.alerts_important == null ? ' miss' : '')}
          {cell('지갑 움직임', home.flows.ok === false ? '못 읽음' : home.flows.persons24 != null ? `24시간 ${home.flows.persons24}명` : `${home.flows.feed.length}건`, 'KOL·팀 지갑 감시', home.flows.ok === false ? ' neg' : '')}
          {cell('따리 실현/미실현', ddariMain, `오늘 00:00부터 · 모의${s.ddari_ledger_usd != null ? ` · 원장 ${usd(s.ddari_ledger_usd)}(안 판 잔량 0원 처리 — 위험 알림 참고)` : ' · 실거래 없음'}`, toneOf(s.ddari_realized_usd ?? s.ddari_pnl_usd))}
        </div>
      </div>
    </Sec>
  );
}

/** 갭 기회 — 검증된 가족을 '순익 중앙'(1천 달러당) 가로 막대로, 맞음% 는 옆 숫자. 0 기준선 왼쪽은 손해. */
function OppSec({ home }: { home: NexusHomeData }) {
  const p = home.panel;
  const rows = [...verifiedRows(home)].sort((a, b) => (b.med_usd_1k ?? -1e9) - (a.med_usd_1k ?? -1e9));
  const pass = home.funnel.pass;
  const cap = Math.max(0.01, ...rows.map((r) => Math.abs(r.med_usd_1k ?? 0)));
  const neg = rows.some((r) => (r.med_usd_1k ?? 0) < 0);
  return (
    <Sec title="검증된 신호" testid="nx-opps" note={<>{p?.oppsAsof ? `${p.oppsAsof} 채점 · 지난 7일 '검증됨'만` : "지난 7일 '검증됨'만"}{pass !== null ? ` · 국내갭 지금 통과 ${pass}${home.funnel.total !== null ? `/${home.funnel.total}` : ''}` : ''}</>} right={<Go href="/arb">갭 전체</Go>}>
      {pass === 0 && <div className="nx-callout nx-callout-warn">아래는 지난 7일 성적이다(갭이 아닌 신호도 포함). 국내갭 깔때기를 지금 통과한 건 0 — 당장 실행할 갭 수익은 없다.</div>}
      {rows.length === 0 ? <Empty text="검증된 신호 없음" /> : (
        <div className={`nx-obar${neg ? ' has-neg' : ''}`} role="list" aria-label="검증된 신호 가족 · 순익 중앙">
          <div className="nx-obar-h nx-dim"><span>가족</span><span>순익 중앙 (1천 달러당)</span><span className="num">맞음 · 채점</span></div>
          {rows.map((r) => {
            const v = r.med_usd_1k;
            const w = v == null ? 0 : (Math.abs(v) / cap) * 100;
            return (
              <div key={r.name} className="nx-obar-r" role="listitem">
                <b className="nx-obar-n" title={r.name}>{stripKey(r.name)}</b>
                <span className="nx-obar-t">
                  {v == null ? <span className="nx-dim">미측정</span> : <i className={v < 0 ? 'neg' : 'pos'} style={{ width: `${Math.max(2, w).toFixed(1)}%` }} />}
                  <span className={`nx-obar-v nx-num${toneOf(v)}`}>{v == null ? '' : `순익 중앙 ${usd1kBp(v)}`}</span>
                </span>
                <span className="nx-obar-s num">{r.hit_pct != null ? `맞음 ${Math.round(r.hit_pct)}%` : '맞음 미측정'}{r.n != null ? ` · ${r.n}건 채점` : ''}</span>
              </div>
            );
          })}
          <div className="nx-dim nx-src">모두 '검증됨' 가족 · 지난 7일 모의 성적 · 출처 검증 성적 기록</div>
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

/** 긴 목록은 앞 몇 개만 — 나머지는 버튼 하나로 펼친다(버리지 않음). */
function FoldList<T>({ items, first, label, render }: { items: T[]; first: number; label: string; render: (shown: T[]) => ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, first);
  return (
    <>
      {render(shown)}
      {items.length > first && <button type="button" className="nx-more" aria-expanded={all} onClick={() => setAll((x) => !x)}>{all ? '접기' : `${label} ${items.length - first}개 더 보기`}</button>}
    </>
  );
}

function LabSec({ home }: { home: NexusHomeData }) {
  const p = home.panel;
  if (!p) return null;
  return (
    <Sec title="연구소 모의 카드" testid="nx-lab" note={`모의 ${p.labN}장 · 실거래 없음`} right={<Go href="/smallcap">연구소 자리</Go>}>
      {p.lab.length === 0 ? <Empty text="유효한 모의 카드 없음" /> : (
        <FoldList items={p.lab} first={4} label="모의 카드" render={(shown) => <div className="nx-tiles">
          {shown.map((c) => (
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
        </div>} />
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
        <FoldList items={live} first={6} label="실행 중" render={(shown) => <ul className="nx-strat">
          {shown.map((s) => (
            <li key={s.id}><b>{s.name}</b><span className="nx-dim">{s.lastAgo}</span><span className="nx-dim">신호 {s.signals} · 모의 체결 {s.execs}</span></li>
          ))}
        </ul>} />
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
        <FoldList items={rest} first={6} label="활동" render={(shown) => <ul className="nxo-att inner nx-ops">{shown.map((r, i) => item(r, i))}</ul>} />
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

/** 자세한 화면으로 가는 길 — 전부 네이티브(새 탭·:3005 없음). 첫 칸은 코인 작업대(/coins): 홈에서 가장 자주 가는 곳. */
const DASH_PAGES: [string, string, string][] = [
  ['/basket', '바스켓 분석', '종목별 크라임·SR·매매 카드·온체인'],
  ['/smallcap', '소형캡 판독', '상시 감시 + 크라임 판독기 v2'],
  ['/crime', '크라임', '단계·근거·과거 같은 패턴 결과'],
  ['/paper-pnl', '모의 손익', '모의 실행 가상 매매 성적'],
  ['/notify', '알림', '알림 피드·성적·흐름'],
  ['/sys', '시스템', '고장·수집·엔진·키 상태'],
];

function DashLinks() {
  return (
    <nav className="nx-nav" aria-label="화면 바로가기" data-testid="nx-links">
      <Go href="/coins" className="nx-nav-primary" title="코인별 관측·지갑·타점을 한 곳에서">코인 작업대<span className="nx-nav-sub">코인별 관측 · 지갑 · 타점</span></Go>
      <div className="nx-nav-rest">
        {DASH_PAGES.map(([path, label, hint]) => <Go key={path} href={path} title={hint} className="nx-ext nx-link-chip">{label}</Go>)}
      </div>
    </nav>
  );
}

/* ───────── 대시보드 원본 받은편지함(InboxPage): 접어서, 펼칠 때만 올린다 ───────── */
const Inbox = lazy(withChunkRetry(() => import('@nexus-dash/app/page')));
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
  // 할 일 칸은 '승인 N건' 한 줄의 '할 일 K' 와 같은 숫자라 홈에서는 뺀다(같은 것 두 번 금지).
  const kpis = home ? homeKpis(kpisOf(mode), home, home.panel?.engineMode ?? null, now).filter((k) => k.label !== '할 일') : kpisOf(mode);
  const sections = mode.page?.sections ?? [];
  const full = typeof location !== 'undefined' && new URLSearchParams(location.search).get('full') === '1';
  const stale = home ? homeStale(home, now) : false;
  const approvals = useNowApprovals(now);
  const top = home ? [nowPlan(home, approvals, now)].flatMap((p) => [p.primary, ...p.next]).filter((x): x is NonNullable<typeof x> => !!x).map((x) => x.id) : [];
  return (
    <div className="nx-ov" data-testid="nexus-overview">
      <OvLead mode={mode} now={now} />
      {home ? (
        // 승인함 원본 · 차트 · 위험/라이브 준비 · KPI 칸 — 맨 위가 답한 것의 근거와 원숫자. 기본 접힘(숨김, 삭제 아님).
        <details className="hnw-more" data-testid="nx-more">
          <summary><b>승인함 · 차트 · 원숫자</b><span className="nx-dim">7일 기회 · 7일 모의 손익 · 거래소 입금 · 위험 알림 · 라이브 준비 · 숫자 칸</span></summary>
          <div className="hnw-more-b">
            <ApproveLine home={home} now={now} top={top} />
            <div className="nxh-charts" data-testid="nx-charts">
              {home.week && <WeekSignals w={home.week} />}
              {home.week && <WeekPnl w={home.week} />}
              <Inflows home={home} />
            </div>
            <div className="nxh-row">
              <RiskFold look={home.look} alerts={mode.alerts.filter((a) => !coveredAlert(a))} now={now} />
              <LiveReady live={home.look?.live} />
            </div>
            {kpis.length > 0 && <div className="nxo-kpis" data-testid="nx-ov-kpis">{kpis.map((k, i) => <OvKpi key={i} k={k} />)}</div>}
          </div>
        </details>
      ) : (
        <>
          <ApproveLine home={home} now={now} />
          <OvAttSec mode={mode} now={now} />
          {kpis.length > 0 && <div className="nxo-kpis" data-testid="nx-ov-kpis">{kpis.map((k, i) => <OvKpi key={i} k={k} />)}</div>}
        </>
      )}
      {home && <DashLinks />}
      {home ? (
        <>
          <Fresh home={home} now={now} />
          <Market home={home} stale={stale} />
          <SummaryStrip home={home} />
          <CoinsSec home={home} now={now} />
          <OppSec home={home} />
          <WalletSec home={home} now={now} />
          <VerifySec now={now} />
          <PrepumpSec now={now} />
          <LabSec home={home} />
          <StratSec home={home} />
          <ActivityFeed home={home} now={now} />
        </>
      ) : (
        <>
          <div className="nx-empty" data-testid="nx-ov-nohome">대시보드 요약을 아직 못 받았어요. 허브 상태에서 NEXUS 자료가 들어오는지 확인해 주세요.</div>
          {/* 주장 검증 · 펌핑 전조는 대시보드가 아니라 허브가 직접 읽는 파일이라 홈이 없어도 보인다. */}
          <VerifySec now={now} />
          <PrepumpSec now={now} />
        </>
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
