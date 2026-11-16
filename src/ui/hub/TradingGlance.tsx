/**
 * 트레이딩 탭 첫 화면 (디자이너 목업 2차 적용, 2026-11-16): 바이낸스 카드(총 자산 · 스파크라인 · 칩 4개) · 리스크 카드(반원 게이지 3개)
 * · 모의 거래 라이브(장부 실제 청산 최신 4건). 읽기 전용: 버튼은 접기와 새로고침뿐, 주문·키·실전 켜기는 여기 없다.
 *
 * 값 출처 — 모두 읽기만:
 *  - 총 자산: 내 바이낸스 읽기(없으면 리스크 보기의 같은 값). 스파크라인: 리스크 보기의 `spark`(risk-equity.json 기록 그대로).
 *  - 칩: 페이퍼 엔진 /api/paper/state 의 북 합계(실현 · 평가 · 승률과 청산 수) · 원시 탐지 = 만료 전 좋은자리 행 수.
 *  - 피드: 서버가 8771 의 세 청산 목록(core · zoo3 · efv1)을 합친 `paper.fills`. 없으면 빈 상태 — 예시 행을 지어 넣지 않는다.
 */
import { useEffect, useId, useState } from 'react';
import type { LimitRow } from '../../shared/risk-sizing';
import type { TradingMerged, Ver2Fill } from '../../shared/hub-types';
import { sparkGaps, sparkScale, sparkSegments, type SparkPoint } from '../../shared/spark-segments';
import { Why } from './HudParts';
import type { BinanceFeed } from './binance/api';
import type { RiskFeed } from './risk/api';
import './trading-glance.css';

const ok = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);
export const usd = (n: number, signed = false): string =>
  `${signed ? (n > 0 ? '+' : n < 0 ? '−' : '') : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hue = (s: string): number => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

/* ───────── 칩: 북 합계 (헤드라인 숫자와 피드가 같은 집합 — 청산 수 = 피드 원본 수) ───────── */

export interface GlanceChips { realized: number | null; unrealized: number | null; winPct: number | null; closes: number | null; raw: number | null }
export function glanceChips(t: TradingMerged): GlanceChips {
  const b = t.ver2.paper.books;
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
  const off = r.state === 'off' || r.value === null;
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
        <b className="num">{off ? '기록 없음' : pct(r.value!)}</b>
      </div>
      <span className="tg-gk">{NAME[r.key]}</span>
      {/* 「한도 −3%」 한 줄 아래에 「NN% 사용」 칩을 따로 (1440·390 같음) — 실제 사용률, 0% 도 0% 로 */}
      <span className="tg-lim num">{off ? '기록이 쌓이면 켜져요' : limTxt(r)}</span>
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
        <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#5c9dff" stopOpacity="0.12" /><stop offset="1" stopColor="#5c9dff" stopOpacity="0" /></linearGradient></defs>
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
    <section className="tg-card tg-feed" aria-labelledby="tg-feed-h" data-testid="tg-feed" data-rows={groups.length} data-fills={shown} data-total={total ?? ''}>
      <h2 id="tg-feed-h"><span className="tg-live" aria-hidden="true" />모의 거래 라이브<span className="tg-grow" />
        <span className="tg-meta num">{shown ? `최근 청산 ${shown}건` : '청산 기록 없음'}</span></h2>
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
    </section>
  );
}

/* ───────── 묶음 ───────── */

export function TradingGlance({ t, binance, risk, guest }: { t: TradingMerged; binance: BinanceFeed | null; risk: RiskFeed; guest?: boolean }) {
  const c = glanceChips(t);
  const total = binance?.view?.data?.summary.totalUsdt ?? risk.view?.totalUsdt ?? null;
  const connected = binance?.view?.state === 'ok';
  const rows = risk.view?.limits.rows ?? [];
  const calm = calmText(rows, risk.view?.limits.banner ?? null);
  const p = t.ver2.paper;
  const tone = (v: number | null): string => (v === null ? '' : v < 0 ? 'down' : v > 0 ? 'up' : '');
  return (
    <div className="tg" data-testid="tr-glance">
      <div className="tg-grid">
        {!guest && (
          <section className="tg-card tg-bn" aria-labelledby="tg-bn-h" data-testid="tg-binance">
            <h2 id="tg-bn-h">바이낸스<span className="tg-grow" /><span className="tg-lock" title="읽기 전용 키 · 주문은 나가지 않아요">주문 잠김</span>
              <span className={`tg-conn ${connected ? 'on' : 'off'}`} role="img" aria-label={connected ? '연결됨' : '연결 안 됨'} title={connected ? '연결됨' : '연결 안 됨'} /></h2>
            <div className="tg-hero">
              <span className="tg-v num" data-testid="tg-total">{ok(total) ? usd(total) : '—'}</span><span className="tg-k">총 자산</span>
              <Why testid="tg-why">선물 지갑과 현물 스테이블 합계예요. 다른 현물 코인은 달러 합계에 넣지 않았어요. 선은 이 화면이 읽어 둔 자산 기록이고, 기록이 없는 구간은 점선이에요.</Why>
              {risk.view?.spark && <Spark points={risk.view.spark} />}
            </div>
            <div className="tg-chips" data-testid="tg-chips">
              <span className="tg-chip" title="모의 장부 청산 손익 합계"><span className="k">실현</span><span className={`v num ${tone(c.realized)}`}>{ok(c.realized) ? usd(c.realized, true) : '—'}</span></span>
              <span className="tg-chip" title="열린 모의 포지션 평가 손익"><span className="k">평가</span><span className={`v num ${tone(c.unrealized)}`}>{ok(c.unrealized) ? usd(c.unrealized, true) : '—'}</span></span>
              <span className="tg-chip"><span className="k">승률</span><span className="v num">{ok(c.winPct) ? `${c.winPct}%` : '—'}</span>{ok(c.closes) && <span className="k num" data-testid="tg-closes">{c.closes.toLocaleString('ko-KR')}건</span>}</span>
              <span className="tg-chip" title="만료 전 좋은자리 원시 탐지 (미검증 · 추천 아님)"><span className="k">원시 탐지</span><span className="v num">{ok(c.raw) ? c.raw : '—'}</span></span>
            </div>
          </section>
        )}
        <section className={`tg-card tg-risk tg-${calm.tone}`} aria-labelledby="tg-risk-h" data-testid="tg-risk">
          <h2 id="tg-risk-h">리스크</h2>
          {rows.length === 3
            ? <div className="tg-gauges">{rows.map((r) => <Gauge key={r.key} r={r} />)}</div>
            : <p className="tg-empty">{risk.error ? '리스크를 읽지 못했어요' : '불러오는 중…'}</p>}
          {rows.length === 3 && <p className="tg-calm" data-testid="tg-calm">{calm.text}</p>}
        </section>
      </div>
      <Feed fills={p.fills ?? []} total={p.fillTotal ?? null} todayKst={p.nowKst} />
    </div>
  );
}
