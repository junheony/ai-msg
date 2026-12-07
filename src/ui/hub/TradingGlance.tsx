/**
 * 트레이딩 탭 첫 화면 — 세 계열을 세 카드로 (요약 화면 분리, 2026-11-22 · MSG_SCREEN_SPLIT A/B/C). 한 카드에 붙어 있어 지갑 낙폭이
 * 페이퍼 전략 수익률처럼 보이던 것을 나눈다. 세 카드의 숫자는 서로 더하지 않는다. 읽기 전용: 주문·키·실전 켜기·중단 토글 없음.
 *
 * 값 출처 — 모두 읽기만:
 *  A 바이낸스 지갑: 총 자산 = 내 바이낸스 읽기(없으면 리스크 보기의 같은 값) · 선과 일/주/고점 게이지 = 리스크 보기
 *    (risk-equity.json, 이상치는 서버가 계산에서 뺌). 한도 배너는 이 카드 안에만 — 표시만, 모의 장부 진입과 무관.
 *  B ver2 페이퍼 북: 페이퍼 엔진 /api/paper/state 의 북 합계(실현 · 평가 · 승률과 청산 수) · 원시 탐지 = 만료 전 좋은자리 행 수,
 *    피드 = 서버가 두 청산 목록(core · zoo3 — efv1 은 2026-11-25 에 뺌)을 합친 `paper.fills`. 은퇴 북은 합계·칩·피드에서 빼고 따로 적는다. 없으면 빈 상태 — 예시 행을 지어 넣지 않는다.
 *  C 타점 모의장부 v2: GET /api/hub/entry/paper 의 실시간 북(`live`)만 — 되돌려 본 결과(replay)는 쓰지 않는다. 신규 진입 중단은 여기.
 */
import { useEffect, useId, useState } from 'react';
import type { PaperbookResponse } from '../../shared/paperbook';
import type { LimitRow } from '../../shared/risk-sizing';
import type { TradingMerged, Ver2Book, Ver2Fill } from '../../shared/hub-types';
import { sparkGaps, sparkScale, sparkSegments, type SparkPoint } from '../../shared/spark-segments';
import { stallLine } from '../../shared/engine-stall';
import { CardHead, Notes, type CardTone } from './TradingCard';
import type { BinanceFeed } from './binance/api';
import type { RiskFeed } from './risk/api';
import './trading-glance.css';

const ok = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);
export const usd = (n: number, signed = false): string =>
  `${signed ? (n > 0 ? '+' : n < 0 ? '−' : '') : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hue = (s: string): number => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

/* ───────── 칩: 북 합계 (헤드라인 숫자와 피드가 같은 집합 — 청산 수 = 피드 원본 수) ───────── */

export interface GlanceChips { realized: number | null; unrealized: number | null; winPct: number | null; closes: number | null; raw: number | null }
/** 은퇴 북은 헤드라인 합계에서 빼고 따로 적는다 — 칩·피드·요약 목록이 같은 집합을 쓴다 (서버 parseFills 도 같은 북을 뺌). */
export const activeBooks = (books: readonly Ver2Book[]): Ver2Book[] => books.filter((x) => !x.retired);
export const retiredBooks = (books: readonly Ver2Book[]): Ver2Book[] => books.filter((x) => x.retired);
export function glanceChips(t: TradingMerged): GlanceChips {
  const b = activeBooks(t.ver2.paper.books);
  const sum = (k: 'realized' | 'unrealized' | 'nTrades' | 'wins'): number | null => (b.some((x) => ok(x[k])) ? b.reduce((s, x) => s + (x[k] ?? 0), 0) : null);
  const n = sum('nTrades'), w = sum('wins');
  return { realized: sum('realized'), unrealized: sum('unrealized'), winPct: ok(n) && n > 0 && ok(w) ? Math.round((w / n) * 100) : null, closes: n, raw: t.lab?.zones.valid ?? null };
}

/* ───────── 피드 낱말 ───────── */

const REASON: Record<Ver2Fill['reason'], string> = { stop: '손절', tp: '익절', partial: '일부 익절', 'partial-stop': '일부 익절 뒤 손절', other: '청산' };
/** 북 id → 전략 이름 (목업 2차와 같은 말). */
export function bookName(id: string): string {
  if (id.startsWith('kpb')) return `피벗 돌파 ${id.split('_')[1] ?? ''}`.trim();
  if (id.startsWith('fcv')) return `흐름 따라가기 ${id.split('_')[1] ?? ''}`.trim();
  if (id.startsWith('entry_finder')) return '타점 찾기 4h';
  if (id.startsWith('zoo3')) return `전진 검증 ${id.split('_').pop() ?? ''}`.trim();
  return id;
}
/** 청산 시각: 장부의 오늘이면 시:분만, 아니면 월/일 시:분. */
export const fillTime = (f: Ver2Fill, todayKst: string | null): string => (todayKst && f.exitKst.slice(0, 10) === todayKst.slice(0, 10) ? f.exitKst.slice(11, 16) : `${+f.exitKst.slice(5, 7)}/${+f.exitKst.slice(8, 10)} ${f.exitKst.slice(11, 16)}`);
export const fillWhat = (f: Ver2Fill): string => `${REASON[f.reason]} · ${bookName(f.book)}`;
const isStop = (f: Ver2Fill): boolean => f.reason === 'stop' || f.reason === 'partial-stop';

/* ───────── 게이지 ───────── */

const NAME: Record<LimitRow['key'], string> = { day: '오늘', week: '이번 주', drawdown: '고점 대비' };
/** 채움 색: 50% 미만 초록 · 50–80% 노랑 · 80% 초과 빨강 (확정). */
export const gaugeTone = (usedPct: number): 'ok' | 'warn' | 'bad' => (usedPct < 50 ? 'ok' : usedPct <= 80 ? 'warn' : 'bad');
const pct = (v: number): string => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(1)}%`;
const limTxt = (r: LimitRow): string => `한도 −${Math.round(Math.abs(r.limit) * 100)}%`;

function Gauge({ r }: { r: LimitRow }) {
  const off = r.state === 'off' || r.value === null || !!r.gap;
  const used = off ? 0 : Math.max(0, Math.min(100, Math.round((r.used ?? 0) * 100)));
  // 처음엔 비워 두었다가 다음 프레임에 채운다 → 600ms ease-out 으로 차오름 (움직임 줄이기면 CSS 가 전환을 끈다)
  const [shown, setShown] = useState(0);
  useEffect(() => { const id = requestAnimationFrame(() => setShown(used)); return () => cancelAnimationFrame(id); }, [used]);
  return (
    <div className="tg-gauge" data-testid={`tg-gauge-${r.key}`} data-used={used} data-state={r.state}>
      <div className="tg-dial">
        <svg viewBox="0 0 120 68" aria-hidden="true">
          <path className="tg-track" d="M10 62a50 50 0 0 1 100 0" pathLength={100} />
          {used > 0 && <path className={`tg-fill ${gaugeTone(used)}`} d="M10 62a50 50 0 0 1 100 0" pathLength={100} style={{ strokeDashoffset: 100 - shown }} />}
        </svg>
        <b className="num">{r.gap ? '기록 공백' : off ? '기록 없음' : pct(r.value!)}</b>
      </div>
      <span className="tg-gk">{NAME[r.key]}</span>
      {/* 「한도 −3%」 한 줄 아래에 「NN% 사용」 칩을 따로 (1440·390 같음) — 실제 사용률, 0% 도 0% 로 */}
      <span className="tg-lim num" data-testid={r.gap ? `tg-gap-${r.key}` : undefined}>{r.gap ? `기록 공백 (${r.gap.label})` : off ? '기록이 쌓이면 켜져요' : limTxt(r)}</span>
      {!off && <span className="tg-used num" data-testid={`tg-used-${r.key}`}>{used}% 사용</span>}
    </div>
  );
}

function calmText(rows: readonly LimitRow[], banner: string | null): { tone: string; text: string } {
  if (banner) return { tone: rows.some((r) => r.state === 'hit') ? 'bad' : 'warn', text: banner };
  if (rows.some((r) => r.state === 'hit')) return { tone: 'bad', text: '한도에 닿은 게 있어요' };
  if (rows.some((r) => r.state === 'near')) return { tone: 'warn', text: '한도에 가까운 게 있어요' };
  if (rows.every((r) => r.state === 'off')) return { tone: 'off', text: '기록이 쌓이는 중이에요' };
  return { tone: 'ok', text: '세 한도 모두 안쪽이에요' };
}

/* ───────── 스파크라인 ───────── */

const W = 160, H = 40;
const kstMd = (t: number): string => { const d = new Date(t + 9 * 3_600_000); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
export function Spark({ points }: { points: readonly SparkPoint[] }) {
  const gid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  if (points.length < 2) return null;
  const segs = sparkSegments(points);
  const all = segs.flatMap((s) => s.pts);
  const xy = sparkScale(all, W, H);
  const line = (pts: readonly SparkPoint[]): string => pts.map((p, i) => { const [x, y] = xy(p); return `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; }).join(' ');
  const area = (pts: readonly SparkPoint[]): string => { const [x0] = xy(pts[0]!); const [x1] = xy(pts[pts.length - 1]!); return `${line(pts)} L${x1.toFixed(1)} ${H} L${x0.toFixed(1)} ${H} Z`; };
  const first = all[0]!, last = all[all.length - 1]!;
  const chg = ((last.v - first.v) / first.v) * 100;
  const from = new Date(first.t + 9 * 3_600_000);
  const fromLabel = `${from.getUTCMonth() + 1}/${from.getUTCDate()}`;
  const cap = `${fromLabel}부터 ${chg >= 0 ? '+' : '−'}${Math.abs(chg).toFixed(1)}%`;
  const [ex, ey] = xy(last);
  const gaps = sparkGaps(segs);
  return (
    <span className="tg-spark" data-testid="tg-spark" data-gaps={gaps.length}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`총 자산 ${cap}${gaps.length ? ` · 기록 없는 구간 ${gaps.length}곳은 점선` : ''}`}>
        <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#5B9DFF" stopOpacity="0.12" /><stop offset="1" stopColor="#5B9DFF" stopOpacity="0" /></linearGradient></defs>
        {segs.map((s, i) => s.kind === 'solid'
          ? s.pts.length > 1 && <path key={`a${i}`} className="tg-area" d={area(s.pts)} fill={`url(#${gid})`} />
          : null)}
        {segs.map((s, i) => s.kind === 'gap'
          ? <path key={`g${i}`} className="tg-gap" d={line(s.pts)} data-testid="tg-spark-gap" />
          : <path key={`s${i}`} className="tg-ln" d={line(s.pts)} />)}
        <path className="tg-pt" d={`M${ex.toFixed(1)} ${ey.toFixed(1)}h0`} />
      </svg>
      <span className="tg-cap num">{cap}</span>
    </span>
  );
}

/* ───────── 피드 ───────── */

const Coin = ({ c }: { c: string }) => <span className="tg-coin"><span className="tg-cicon" style={{ background: `hsl(${hue(c)} 55% 70%)` }} aria-hidden="true">{c[0]}</span>{c}</span>;
const Side = ({ s }: { s: Ver2Fill['side'] }) => <span className={`tg-side ${s}`}>{s === 'long' ? '매수' : '매도'}</span>;
const Pnl = ({ p }: { p: number }) => <span className={`tg-pnl num ${p < 0 ? 'down' : p > 0 ? 'up' : ''}`}>{usd(p, true)}</span>;

/** 엔진이 멈췄을 때만: 페이퍼 엔진 · 원장 각각 한 줄 (danger). 마지막 확인 시각은 엔진이 말한 값으로만 센다. */
export function Stalls({ p, l }: { p: TradingMerged['ver2']['paper']; l: TradingMerged['ver2']['ledger']['stall'] }) {
  if (!p.stall && !l) return null;
  return (
    <div className="tg-stalls" data-testid="tg-stalls" role="alert">
      {p.stall && <p className="tg-stall" data-testid="tg-stall-paper">{stallLine('페이퍼 엔진', p.stall)}</p>}
      {l && <p className="tg-stall" data-testid="tg-stall-ledger">{stallLine('원장', l)}</p>}
    </div>
  );
}

/** 은퇴 북: 헤드라인 합계에 안 들어간다. 열린 포지션은 숨기지 않고 보여 준다. */
export function RetiredBooks({ books, open }: { books: readonly Ver2Book[]; open: readonly TradingMerged['ver2']['paper']['open'][number][] }) {
  const r = retiredBooks(books);
  if (r.length === 0) return null;
  const ids = new Set(r.map((b) => b.id));
  const pos = open.filter((x) => ids.has(x.book));
  return (
    <div className="tg-retired" data-testid="tg-retired">
      <p className="tg-hint"><b>은퇴 북 {r.length}개</b> · 위 합계·승률·피드에 안 넣어요{pos.length ? ` · 열린 포지션 ${pos.length}건은 그대로 남아 있어요` : ''}</p>
      {pos.length > 0 && <ul className="tg-rpos">{pos.map((x, i) => <li key={`${x.book}${x.sym}${i}`} className="num">{bookName(x.book)} · {x.sym} {x.side === 'long' ? '매수' : '매도'}{x.upnl !== null ? ` · ${usd(x.upnl, true)}` : ''}</li>)}</ul>}
    </div>
  );
}

export const FEED_ROWS = 4;
/** 같은 시각(분)·같은 사유의 연속 청산은 한 묶음 — 합계는 그 건들의 손익 합. 한 건이면 묶지 않는다. */
export interface FeedGroup { key: string; fills: Ver2Fill[]; pnl: number }
/** 화면에 보이는 행 손익(센트로 반올림) — 묶음 합계는 이 값들의 합이라 펼친 행을 더하면 항상 같다. */
export const shownCents = (p: number): number => Math.round(p * 100);
export function groupFills(fills: readonly Ver2Fill[]): FeedGroup[] {
  const out: FeedGroup[] = [];
  for (const f of fills) {
    const k = `${f.exitKst.slice(0, 16)}|${f.reason}`;
    const last = out[out.length - 1];
    if (last && last.key === k) { last.fills.push(f); last.pnl = (shownCents(last.pnl) + shownCents(f.pnl)) / 100; } else out.push({ key: k, fills: [f], pnl: shownCents(f.pnl) / 100 });
  }
  return out;
}
const fillKey = (f: Ver2Fill): string => `${f.src}${f.exitTs}${f.sym}${f.book}`;
function FillRow({ f, todayKst, nested }: { f: Ver2Fill; todayKst: string | null; nested?: boolean }) {
  return (
    <li className={`${isStop(f) ? 'stop' : ''}${nested ? ' nested' : ''}`.trim() || undefined} data-testid={nested ? 'tg-feed-sub' : 'tg-feed-row'}>
      <time className="num">{fillTime(f, todayKst)}</time><Coin c={f.sym} /><Side s={f.side} /><span className="tg-what">{fillWhat(f)}</span><Pnl p={f.pnl} />
    </li>
  );
}
export function Feed({ fills, total, todayKst }: { fills: readonly Ver2Fill[]; total: number | null; todayKst: string | null }) {
  const groups = groupFills(fills).slice(0, FEED_ROWS);
  const shown = groups.reduce((n, g) => n + g.fills.length, 0);
  // 전체 청산 수는 칩(승률 옆 N건)이 이미 보여 준다 — 같은 숫자를 두 번 쓰지 않고 data-total 로만 남겨 대조한다
  return (
    <div className="tg-feed" aria-labelledby="tg-feed-h" role="group" data-testid="tg-feed" data-rows={groups.length} data-fills={shown} data-total={total ?? ''}>
      <h3 id="tg-feed-h"><span className="tg-live" aria-hidden="true" />최근 모의 청산<span className="tg-grow" />
        <span className="tg-meta num">{shown ? `${shown}건` : '청산 기록 없음'}</span></h3>
      {groups.length === 0
        ? <p className="tg-empty">모의 장부에 아직 청산이 없어요</p>
        : <ol className="tg-rows">
          {groups.map((g) => g.fills.length === 1
            ? <FillRow key={fillKey(g.fills[0]!)} f={g.fills[0]!} todayKst={todayKst} />
            : (
              <li key={g.key} className={`tg-group${isStop(g.fills[0]!) ? ' stop' : ''}`} data-testid="tg-feed-row" data-group={g.fills.length}>
                <details>
                  <summary>
                    <time className="num">{fillTime(g.fills[0]!, todayKst)}</time>
                    <span className="tg-gwhat">{REASON[g.fills[0]!.reason]} {g.fills.length}건</span>
                    <Pnl p={g.pnl} />
                  </summary>
                  <ol className="tg-sub">{g.fills.map((f) => <FillRow key={fillKey(f)} f={f} todayKst={todayKst} nested />)}</ol>
                </details>
              </li>
            ))}
        </ol>}
    </div>
  );
}

/* ───────── C: 타점 모의장부 v2 ───────── */

export interface EntryPaperFeed { data: PaperbookResponse | null; error: string | null }
const spc = (v: number): string => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(1)}%`;
const TODAY_HALT: Record<string, string> = { day_loss: '오늘 하루 손실 −3%로 정지', loss_streak: '오늘 3연속 손실로 정지' };
/** 장부가 마지막으로 쓴 시각 (KST 월/일 시:분) — 없으면 비워 둔다. */
const kstAt = (ms: number | null | undefined): string | null => {
  if (!ms) return null;
  const d = new Date(ms + 9 * 3_600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};
/** 실시간 북만 (되돌려 본 결과는 실적이 아니다). 중단 여부를 모르는 응답이면 「확인 불가」 — 정상으로 보이지 않게. */
export function EntryPaperCard({ feed }: { feed: EntryPaperFeed | undefined }) {
  const d = feed?.data ?? null;
  const v = d?.live;
  const halt = d ? (d.halt ? (d.halt.on ? 'on' : 'off') : 'unknown') : feed?.error ? 'unknown' : 'loading';
  const todayHalt = v?.today.halted ? (TODAY_HALT[v.today.halted] ?? '오늘 정지') : null;
  return (
    <section className="tg-card tc tg-entry" aria-labelledby="tg-entry-h" data-testid="tg-entry" data-halt={halt}>
      <CardHead id="tg-entry-h" title="타점 모의장부 v2" time={kstAt(d?.updatedAt)} timeLabel="기록">
        {/* 상태 한 마디: 신규 진입 중단이면 그것, 모르면 「확인 불가」 — 정상으로 보이지 않게 */}
        {halt === 'on' && <span className="tc-state warn" data-testid="tg-halted" title="새 체결만 막아요 · 열린 거래는 손절·목표·시간 만료까지 그대로"><i aria-hidden="true" />신규 진입 중단</span>}
        {halt === 'unknown' && <span className="tc-state warn" data-testid="tg-halt-unknown"><i aria-hidden="true" />신규 진입 중단 여부 확인 불가</span>}
        {halt === 'off' && <span className="tc-state ok"><i aria-hidden="true" />신규 진입 받는 중</span>}
      </CardHead>
      {!v
        ? <p className="tg-empty">{feed?.error ? '타점 모의장부를 읽지 못했어요' : '불러오는 중…'}</p>
        : <>
          <div className="tc-fig">
            <span className={`tc-fig-v ${v.score.pnlPct < 0 ? 'down' : ''}`} data-testid="tg-entry-pnl">{spc(v.score.pnlPct)}</span><span className="tc-fig-k">시작 장부 대비</span>
          </div>
          {todayHalt && <p className="tg-today" data-testid="tg-today-halt">{todayHalt}</p>}
          <div className="tg-chips" data-testid="tg-entry-chips">
            <span className="tg-chip"><span className="k">끝난 거래</span><span className="v num" data-testid="tg-entry-closed">{v.score.closed}건</span></span>
            <span className="tg-chip"><span className="k">승률</span><span className="v num">{v.score.winRate === null ? '—' : `${Math.round(v.score.winRate * 100)}%`}</span></span>
            <span className="tg-chip"><span className="k">진행 중</span><span className="v num" data-testid="tg-entry-open">{v.score.open}건</span></span>
          </div>
        </>}
      <Notes testid="tg-entry-notes" count={halt === 'on' ? 3 : 2}>
        {halt === 'on' && <p>신규 진입 중단 · 열린 거래는 그대로 정리 (손절·목표·시간 만료까지)</p>}
        <p className="tg-hint">고친 타점 카드만 받는 모의 장부 · 페이퍼 북과 따로 · 자세한 건 타점 탭</p>
        <p>숫자는 실시간 장부만 · 되돌려 본 결과는 넣지 않음</p>
      </Notes>
    </section>
  );
}

/* ───────── 묶음 ───────── */

const WALLET_NOTE = '표시만 · 주문·강제 청산 없음 · 페이퍼 북 합이 아님 · 입출금은 손익이 아님';
const CALM_TONE: Record<string, CardTone> = { ok: 'ok', warn: 'warn', bad: 'bad', off: 'off' };

export function TradingGlance({ t, binance, risk, entry, guest }: { t: TradingMerged; binance: BinanceFeed | null; risk: RiskFeed; entry?: EntryPaperFeed; guest?: boolean }) {
  const c = glanceChips(t);
  const total = binance?.view?.data?.summary.totalUsdt ?? risk.view?.totalUsdt ?? null;
  const connected = binance?.view?.state === 'ok';
  const rows = risk.view?.limits.rows ?? [];
  const calm = calmText(rows, risk.view?.limits.banner ?? null);
  const outliers = risk.view?.outliers ?? [];
  const shiftAt = risk.view?.shiftAt ?? null;
  const p = t.ver2.paper;
  const tone = (v: number | null): string => (v === null ? '' : v < 0 ? 'down' : v > 0 ? 'up' : '');
  const paperState: { text: string; tone: CardTone } = !p.ok ? { text: '엔진 응답 없음', tone: 'bad' } : p.stall ? { text: '엔진 멈춤', tone: 'bad' } : { text: '엔진 정상', tone: 'ok' };
  return (
    <div className="tg" data-testid="tr-glance">
      <div className="tg-grid">
        <section className={`tg-card tc tg-wallet tg-${calm.tone}`} aria-labelledby="tg-wallet-h" data-testid="tg-wallet">
          <CardHead id="tg-wallet-h" title="바이낸스 지갑">
            {rows.length === 3 && <span className={`tc-state ${CALM_TONE[calm.tone] ?? ''}`} data-testid="tg-calm"><i aria-hidden="true" />{calm.text}</span>}
            {!guest && <span className="tc-time tg-connw"><span className={`tg-conn ${connected ? 'on' : 'off'}`} aria-hidden="true" />{connected ? '연결됨' : '연결 안 됨'}</span>}
          </CardHead>
          {!guest && (
            <div className="tc-fig tg-hero" data-testid="tg-binance">
              <span className="tc-fig-v" data-testid="tg-total">{ok(total) ? usd(total) : '—'}</span><span className="tc-fig-k">내 바이낸스 잔고 (입출금 포함)</span>
              {risk.view?.spark && <Spark points={risk.view.spark} />}
            </div>
          )}
          <div className="tg-risk" data-testid="tg-risk">
            {rows.length === 3
              ? <div className="tg-gauges">{rows.map((r) => <Gauge key={r.key} r={r} />)}</div>
              : <p className="tg-empty">{risk.error ? '한도를 읽지 못했어요' : '불러오는 중…'}</p>}
          </div>
          <Notes testid="tg-wallet-notes" count={2 + (guest ? 0 : 1) + (outliers.length > 0 ? 1 : 0) + (shiftAt !== null ? 1 : 0)}>
            <p data-testid="tg-wallet-note">{WALLET_NOTE}</p>
            <p>읽기 전용 키 · 주문은 나가지 않아요</p>
            {!guest && <p data-testid="tg-why">선물 지갑과 현물 스테이블 합계예요. 다른 현물 코인은 달러 합계에 넣지 않았어요. 선은 이 화면이 읽어 둔 잔고 기록이고, 기록이 없는 구간은 점선이에요. 입금·출금도 잔고를 바꿔요.</p>}
            {outliers.length > 0 && (
              <p data-testid="tg-outliers">
                튄 잔고 {outliers.length}개({outliers.slice(-3).map((o) => kstMd(o.t)).join(', ')})는 이상치로 보고 한도·선 계산에서 뺐어요 · 입출금이나 읽기 오류일 수 있어요{risk.view?.outlierNow ? ' · 지금 잔고도 튀어 한도를 잠시 껐어요' : ''}
              </p>
            )}
            {shiftAt !== null && (
              <p data-testid="tg-shift">{kstMd(shiftAt)}에 잔고 수준이 크게 바뀌어(입출금일 수 있어요) 한도·선을 그때부터 다시 재요</p>
            )}
          </Notes>
        </section>
        <section className="tg-card tc tg-paper" aria-labelledby="tg-paper-h" data-testid="tg-paper">
          <CardHead id="tg-paper-h" title="ver2 페이퍼 북" state={paperState.text} tone={paperState.tone} />
          <div className="tc-fig" data-testid="tg-realized">
            <span className={`tc-fig-v ${tone(c.realized)}`}>{ok(c.realized) ? usd(c.realized, true) : '—'}</span><span className="tc-fig-k">실현 손익 · 모의 장부 청산 합계</span>
          </div>
          <div className="tg-chips" data-testid="tg-chips">
            <span className="tg-chip" title="열린 모의 포지션 평가 손익"><span className="k">평가</span><span className={`v num ${tone(c.unrealized)}`}>{ok(c.unrealized) ? usd(c.unrealized, true) : '—'}</span></span>
            <span className="tg-chip"><span className="k">승률</span><span className="v num">{ok(c.winPct) ? `${c.winPct}%` : '—'}</span>{ok(c.closes) && <span className="k num" data-testid="tg-closes">{c.closes.toLocaleString('ko-KR')}건</span>}</span>
            <span className="tg-chip" title="만료 전 좋은자리 원시 탐지 (미검증 · 추천 아님)"><span className="k">원시 탐지</span><span className="v num">{ok(c.raw) ? c.raw : '—'}</span></span>
          </div>
          <Stalls p={p} l={t.ver2.ledger.stall ?? null} />
          <Feed fills={p.fills ?? []} total={p.fillTotal ?? null} todayKst={p.nowKst} />
          <RetiredBooks books={p.books} open={p.open} />
          <Notes testid="tg-paper-notes" count={2}>
            <p data-testid="tg-winrate-hint">승률은 청산만 · 열린 평가 제외 · 북별로 보면 다름</p>
            <p>평가는 열린 모의 포지션 평가 손익 · 원시 탐지는 만료 전 좋은자리 원시 탐지 (미검증 · 추천 아님)</p>
          </Notes>
        </section>
        <EntryPaperCard feed={entry} />
      </div>
    </div>
  );
}
