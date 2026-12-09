/**
 * 「감시 중 / 진입자리」 (SR 페이퍼 카드 맨 위, 2026-12-10 오너: 「너무 길어서 시각적으로 디벨롭 · 차트랑 같이 보이게 · 기존꺼랑 합쳐서」).
 * 표를 쌓지 않고 한 화면: ① 맨 위 한 줄 — BTC 국면 · SR 파일 · 감시 갱신 · 상태 막대 · 가상 포지션
 *   ② 내 감시 코인 8개 칩  ③ 왼쪽 목록(진입자리 · 근접, 현재가가 손절~목표 어디쯤인지 막대로) + 오른쪽 차트
 *   (SR 구간 띠 위에 진입 · 손절 · 목표 가로선, 고른 코인의 숫자와 사유)  ④ 최근 알림 한 줄 + 접힌 자세히(가상 포지션 · 알림 전체).
 * 코인을 고르면 차트와 숫자가 바뀐다 (보기만 — 주문·변경 없음). 차트 자료는 기존 SR 차트와 같은 읽기 전용 두 가지(캔들 · SR 구간).
 * 낡음(2시간 넘음) · 파일 없음은 맨 위 띠로 말한다.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SrWatchClosed, SrWatchExitStatus, SrWatchRow, SrWatchSetup, SrWatchView, SrWatchVpos } from '../../shared/sr-watch';
import { vposCounts, watchAgeH, watchIsStale } from '../../shared/sr-watch';
import type { ReplayCandle } from '../../shared/replay-types';
import type { SrRange } from '../../shared/sr-types';
import { readReplayPrefs } from './replay/history';
import { liveSrApi, type SrApi } from './sr/api';
import { SrChart, type SrChartLevel } from './sr/SrChart';
import './sr/sr.css';
import { fmtAge, fmtPx, fmtR, tone } from './srFmt';

const SIDE_KO = { long: '롱', short: '숏' } as const;
const EXIT_KO: Record<SrWatchExitStatus, string> = { tp: '목표 도달', sl: '손절', be: '본절', time: '보유 만료', expired: '미체결 만료' };
/** `2026-12-10 02:16 KST` → `12/10 02:16` */
export const watchStamp = (s: string | null): string => (s && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) ? `${s.slice(5, 7)}/${s.slice(8, 10)} ${s.slice(11, 16)}` : '—');
const etaText = (h: number | null): string | null => (h === null ? null : h <= 1 ? '진입 1시간 안' : h >= 48 ? `진입 ~${Math.round(h / 24)}일` : `진입 ~${Math.round(h)}시간`);
const joinPx = (xs: number[]): string => (xs.length === 0 ? '—' : xs.map(fmtPx).join(' · '));

const TREND_KO = { up: '상승', down: '하락', flat: '횡보' } as const;
const TREND_MARK = { up: '▲', down: '▼', flat: '■' } as const;
const CHART_BARS = 140;

/* ───────── 순수 계산 (시험 공용) ───────── */

/** 현재가가 손절(0)~목표(1) 사이 어디쯤인지, 진입가는 어디인지. 방향과 상관없이 왼쪽=손절, 오른쪽=목표. 범위 밖이면 0~1 로 자른다. */
export function rangeMarks(s: Pick<SrWatchSetup, 'entries' | 'sl' | 'tp'>, price: number | null): { entry: number; price: number | null } | null {
  if (s.sl === null || s.tp === null || s.entries.length === 0 || s.sl === s.tp) return null;
  const at = (x: number): number => Math.min(1, Math.max(0, (x - s.sl!) / (s.tp! - s.sl!)));
  const entry = s.entries.reduce((a, b) => a + b, 0) / s.entries.length;
  return { entry: at(entry), price: price === null ? null : at(price) };
}
/** 현재가에서 진입가까지 % (평균 진입가 기준). 부호 있음: 롱은 보통 −, 숏은 보통 +. */
export function entryGapPct(s: Pick<SrWatchSetup, 'entries'>, price: number | null): number | null {
  if (price === null || price === 0 || s.entries.length === 0) return null;
  const e = s.entries.reduce((a, b) => a + b, 0) / s.entries.length;
  return ((e - price) / price) * 100;
}
const fmtSigned = (v: number | null, d = 1): string => (v === null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}%`);

/** 차트에 올릴 가로선: 진입(2분할이면 둘) · 손절 · 목표(1차가 있으면 둘) · 체결가. */
export function chartLevels(row: SrWatchRow, vpos: readonly SrWatchVpos[]): SrChartLevel[] {
  const s = row.setup; const out: SrChartLevel[] = [];
  if (s) {
    s.entries.forEach((p, i) => out.push({ price: p, label: s.entries.length > 1 ? `진입 ${i + 1}` : '진입', tone: 'entry' }));
    if (s.sl !== null) out.push({ price: s.sl, label: '손절', tone: 'sl' });
    if (s.tp !== null) out.push({ price: s.tp, label: '목표', tone: 'tp' });
  }
  for (const p of vpos) if (p.status === 'open' && p.avgFill !== null) out.push({ price: p.avgFill, label: '가상 체결', tone: 'fill' });
  return out;
}

/** 차트 뒤에 깔 SR 구간: 가격 범위(캔들 · 가로선)와 겹치는 3등급 이상 중 등급 높고 현재가 가까운 순 4개. */
export function pickRanges(ranges: readonly SrRange[], candles: readonly ReplayCandle[], levels: readonly SrChartLevel[], max = 4): SrRange[] {
  if (candles.length === 0) return [];
  const last = candles[candles.length - 1]!.c;
  const lo = Math.min(...candles.map((c) => c.l), ...levels.map((l) => l.price));
  const hi = Math.max(...candles.map((c) => c.h), ...levels.map((l) => l.price));
  return ranges.filter((r) => r.tier >= 3 && r.high >= lo && r.low <= hi)
    .sort((a, b) => b.tier - a.tier || Math.abs(a.mid - last) - Math.abs(b.mid - last)).slice(0, max);
}

/** 가장 최근 알림 한 줄: 코인 · 방향 · 종류까지만 (숫자는 자세히에). */
export function alertHeadline(text: string): string { return text.split(' · ').slice(0, 2).join(' · '); }

/* ───────── 조각 ───────── */

function SideChip({ side }: { side: 'long' | 'short' }) { return <span className={`sp-side ${side}`}>{SIDE_KO[side]}</span>; }

function Cell({ k, children, tid }: { k: string; children: React.ReactNode; tid?: string }) {
  return <span className="sw-c num" data-k={k} data-testid={tid}>{children}</span>;
}

/** 손절 ─ 진입 ─ 목표 막대 위에 현재가 점. 왼쪽 빨강 · 오른쪽 초록 · 점은 지금 위치. */
function RangeBar({ setup, price }: { setup: SrWatchSetup; price: number | null }) {
  const m = rangeMarks(setup, price);
  if (!m) return null;
  return (
    <span className="sw-bar" aria-hidden="true" data-testid="sw-bar">
      <i className="sw-bar-loss" style={{ width: `${m.entry * 100}%` }} />
      <i className="sw-bar-gain" style={{ left: `${m.entry * 100}%`, width: `${(1 - m.entry) * 100}%` }} />
      <b className="sw-bar-entry" style={{ left: `${m.entry * 100}%` }} />
      {m.price !== null && <b className="sw-bar-now" style={{ left: `${m.price * 100}%` }} />}
    </span>
  );
}

function Pick({ row, on, onPick }: { row: SrWatchRow; on: boolean; onPick: (b: string) => void }) {
  const s = row.setup;
  return (
    <button type="button" className="sw-pick" aria-pressed={on} data-state={row.state} data-testid="sw-pick" data-base={row.base} onClick={() => onPick(row.base)}>
      <span className="sw-pick-top">
        <b className="sw-sym">{row.base}</b>
        {s && <SideChip side={s.side} />}
        {row.crimeFlag && <span className="sw-flag" data-testid="sw-crime-flag">크라임 경보</span>}
        <span className="sw-pick-r num">{s?.rr == null ? row.state : <>손익비 <b>{s.rr.toFixed(2)}</b></>}</span>
      </span>
      {s ? <RangeBar setup={s} price={row.price} /> : <span className="sw-pick-why">{row.trend ? `4시간 ${TREND_KO[row.trend]}` : row.reason}</span>}
    </button>
  );
}

function MineChip({ row, on, onPick }: { row: SrWatchRow; on: boolean; onPick: (b: string) => void }) {
  return (
    <button type="button" className="sw-mine" aria-pressed={on} data-state={row.state} data-testid="sw-mine" data-base={row.base} onClick={() => onPick(row.base)} title={`${row.base} · ${row.state}`}>
      <i className="sw-dot" aria-hidden="true" />
      <b className="sw-sym">{row.base}</b>
      <span className="sw-mine-st">{row.state === '관망' && row.trend ? `${TREND_MARK[row.trend]} ${TREND_KO[row.trend]}` : row.state}</span>
    </button>
  );
}

const meter = (score: number | null): number => (score === null ? 0 : Math.min(100, Math.max(0, score)));

function Stage({ row, vpos, api, candleColors, now }: { row: SrWatchRow; vpos: readonly SrWatchVpos[]; api: SrApi; candleColors: ReturnType<typeof readReplayPrefs>['candleColors']; now: number }) {
  const s = row.setup;
  const [candles, setCandles] = useState<ReplayCandle[] | null>(null);
  const [ranges, setRanges] = useState<SrRange[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    const id = ++seq.current;
    setCandles(null); setRanges(null); setErr(null);
    api.klines(row.symbol).then((c) => { if (seq.current === id) setCandles(c.slice(-CHART_BARS)); }, () => { if (seq.current === id) setErr('캔들을 받지 못했어요'); });
    api.sr(row.symbol).then((r) => { if (seq.current === id) setRanges(r.ranges); }, () => { if (seq.current === id) setRanges([]); });
  }, [api, row.symbol]);
  const mine = vpos.filter((p) => p.base === row.base);
  const levels = useMemo(() => chartLevels(row, mine), [row, vpos]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (candles && ranges ? pickRanges(ranges, candles, levels) : []), [candles, ranges, levels]);
  const gap = s ? entryGapPct(s, row.price) : null;
  return (
    <div className="sw-stage" data-testid="sw-stage" data-base={row.base} data-state={row.state}>
      <header className="sw-coin">
        <b className="sw-coin-sym" data-testid="sw-coin-sym">{row.base}</b>
        {s && <SideChip side={s.side} />}
        <span className="sw-state" data-state={row.state}>{row.state}</span>
        {row.watched && <span className="sw-own" data-testid="sw-own">내 감시</span>}
        {row.crimeFlag && <span className="sw-flag" data-testid="sw-crime-flag">크라임 경보</span>}
        <span className="sw-coin-px num"><span className="k">현재가</span><b>{fmtPx(row.price)}</b>{gap !== null && <span className="sw-gap" data-testid="sw-gap">진입가까지 {fmtSigned(gap)}</span>}</span>
      </header>
      {s ? (
        <div className="sw-nums" data-testid="sw-nums">
          <Cell k={s.entries.length > 1 ? '진입 (2분할)' : '진입'} tid="sw-entry"><b className="sw-v-entry">{s.entries.map(fmtPx).join(' · ')}</b></Cell>
          <Cell k="손절" tid="sw-sl"><b className="sw-v-sl">{fmtPx(s.sl)}</b></Cell>
          <Cell k="목표" tid="sw-tp"><b className="sw-v-tp">{fmtPx(s.tp)}</b></Cell>
          <Cell k="손익비" tid="sw-rr"><b>{s.rr === null ? '—' : s.rr.toFixed(2)}</b></Cell>
          <Cell k="점수" tid="sw-score"><b>{s.score === null ? '—' : Math.round(s.score)}</b><i className="sw-meter" aria-hidden="true"><u style={{ width: `${meter(s.score)}%` }} /></i></Cell>
          <Cell k="북" tid="sw-book"><b>{s.books.length > 0 ? s.books.join(' · ') : '—'}</b></Cell>
        </div>
      ) : (
        <div className="sw-nums sw-nums-none" data-testid="sw-nums">
          <Cell k="4시간 추세"><b>{row.trend ? `${TREND_MARK[row.trend]} ${TREND_KO[row.trend]}` : '—'}</b></Cell>
          <Cell k="가장 가까운 존"><b>{row.zoneAtr === null ? '—' : row.zoneAtr < 0.05 ? '존 안' : `${row.zoneAtr.toFixed(1)}ATR`}</b></Cell>
          <Cell k="지금은"><b>진입 셋업 없음</b></Cell>
        </div>
      )}
      <div className="sw-chart" data-testid="sw-chart-box">
        {candles && candles.length > 0 && <SrChart candles={candles} ranges={shown} candleColors={candleColors} height={250} levels={levels} />}
        {candles && candles.length === 0 && <p className="sw-chart-wait" role="status">이 코인의 캔들이 없어요</p>}
        {!candles && err && <p className="sw-chart-wait" role="status" data-testid="sw-chart-err">{err}. 숫자만 보여줘요.</p>}
        {!candles && !err && <p className="sw-chart-wait" role="status">차트 준비 중…</p>}
        <p className="sw-legend" aria-hidden="true">{s && <><i className="entry" />진입 <i className="sl" />손절 <i className="tp" />목표 </>}<i className="band" />SR 구간 · 1시간봉 · 지금 {watchNow(now)}</p>
      </div>
      <p className="sw-why" data-testid="sw-why">{row.reason || '사유 없음'}{s && etaText(s.entryEtaH) ? ` · ${etaText(s.entryEtaH)}` : ''}{row.crimePhase ? ` · 크라임 단계 ${row.crimePhase}` : ''}</p>
      {mine.length > 0 && (
        <ul className="sw-mypos" data-testid="sw-mypos">
          {mine.map((p, i) => (
            <li key={`${i}-${p.createdKst}-${p.side}`}><b>가상</b> {SIDE_KO[p.side]} · <span className="sw-state" data-state={p.status === 'open' ? 'open' : 'pending'}>{p.status === 'open' ? (p.tp1Done ? '절반 익절' : '체결') : '체결 대기'}</span>
              {p.status === 'open' ? ` · 평균 ${fmtPx(p.avgFill)}` : ` · ${watchStamp(p.expiryKst)}까지`}{p.legsTotal > 1 ? ` · ${p.legsFilled}/${p.legsTotal} 체결` : ''}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
const watchNow = (now: number): string => new Date(now).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function VposRow({ p }: { p: SrWatchVpos }) {
  const filled = p.status === 'open';
  const tps = p.tp1 !== null ? `${fmtPx(p.tp1)} → ${fmtPx(p.tp)}` : fmtPx(p.tp);
  return (
    <li className="sw-tr sw-vpos" data-testid="sw-vpos">
      <span className="sw-who">
        <b className="sw-sym">{p.base}</b><SideChip side={p.side} />
        <span className="sw-state" data-state={filled ? 'open' : 'pending'}>{filled ? (p.tp1Done ? '절반 익절' : '체결') : '체결 대기'}</span>
        {p.legsTotal > 1 && <span className="sw-phase">{p.legsFilled}/{p.legsTotal} 체결</span>}
        {p.books.length > 0 && <span className="sw-phase">{p.books.join(' · ')}</span>}
        {p.dup && <span className="sw-phase sw-dup" data-testid="sw-dup" title="같은 코인·방향이 이미 열려 있어 겹쳐 만들어진 건이라 건수와 합계에서 뺐어요">중복</span>}
      </span>
      <Cell k={filled ? '평균 체결' : '진입'}>{filled ? fmtPx(p.avgFill) : joinPx(p.entries)}</Cell>
      <Cell k={p.tp1Done ? '손절 (본절로 이동)' : '손절'}>{fmtPx(p.sl)}</Cell>
      <Cell k={p.tp1 !== null ? '목표 (1차 → 2차)' : '목표'}>{tps}</Cell>
      <Cell k={filled ? '보유 만료' : '미체결 만료'}>{watchStamp(filled ? p.holdUntilKst : p.expiryKst)}</Cell>
      {filled && <p className="sw-why">확정 손익 {fmtR(p.realizedR)}{p.netR !== null && <> · 수수료 뺀 <b className={tone(p.netR)} data-testid="sw-vnet">{fmtR(p.netR)}</b></>}</p>}
    </li>
  );
}

function ClosedRow({ c }: { c: SrWatchClosed }) {
  return (
    <li className="sw-crow" data-testid="sw-closed">
      <b className="sw-sym">{c.base}</b><SideChip side={c.side} />
      <span className="sw-state" data-state={c.status}>{EXIT_KO[c.status]}</span>
      <span className={`num ${tone(c.r)}`}>{c.status === 'expired' ? '체결 없음' : fmtR(c.r)}</span>
      {c.status !== 'expired' && c.netR !== null && <span className="sw-net num" data-testid="sw-cnet">수수료 뺀 <b className={tone(c.netR)}>{fmtR(c.netR)}</b></span>}
      {c.dup && <span className="sw-phase sw-dup" data-testid="sw-cdup">중복</span>}
      <span className="sw-at">{watchStamp(c.atKst)}</span>
    </li>
  );
}


const VPOS_HEAD = ['코인', '진입', '손절', '목표', '만료'];

export function SrWatchSection({ watch, now, api = liveSrApi }: { watch: SrWatchView | null | undefined; now: number; api?: SrApi }) {
  if (watch === undefined) return null; // 이 필드를 모르는 예전 서버
  const head = (
    <header className="sw-h"><h3 className="sp-h">감시 중 / 진입자리 <span className="sp-badge" title="실거래 꺼짐 · 읽기 전용 · 주문 없음" data-testid="sw-paper">모의 거래만</span></h3></header>
  );
  if (watch === null) {
    return (
      <section className="sp-sec sw" aria-label="감시 중 / 진입자리" data-testid="sw" data-stale="1">
        {head}
        <p className="sp-warn bad" role="alert" data-testid="sw-stale">낡음 — 감시 기록을 읽지 못했어요. 감시가 멈췄거나 파일이 아직 없어요. 숫자를 보여주지 않아요.</p>
      </section>
    );
  }
  return <Board watch={watch} now={now} api={api} head={head} />;
}

function Board({ watch, now, api, head }: { watch: SrWatchView; now: number; api: SrApi; head: React.ReactNode }) {
  const age = watchAgeH(watch, now);
  const stale = watchIsStale(watch, now);
  const picks = watch.rows.filter((r) => r.state === '진입자리' || (r.state === '근접' && !r.watched));
  const mine = watch.rows.filter((r) => r.watched);
  const first = watch.rows.find((r) => r.state === '진입자리') ?? mine[0] ?? watch.rows[0] ?? null;
  const [sel, setSel] = useState<string | null>(first?.base ?? null);
  const row = watch.rows.find((r) => r.base === sel) ?? first;
  const candleColors = useMemo(() => readReplayPrefs().candleColors, []);
  const v = watch.virtual; const sm = v.summary; const vc = vposCounts(v);
  const latest = watch.alerts[0] ?? null;
  const dist = watch.btc.distPct;
  return (
    <section className="sp-sec sw" aria-label="감시 중 / 진입자리" data-testid="sw" data-stale={stale ? '1' : '0'}>
      {head}
      {stale && <p className="sp-warn bad" role="alert" data-testid="sw-stale">낡음 — 감시 기록이 {age === null ? '언제 만든 건지 몰라요' : `${fmtAge(age)} 값이에요`}. 감시가 멈췄을 수 있어요. 아래는 그때 기준이에요.</p>}
      {watch.errorCount > 0 && <p className="sp-warn warn" role="status" data-testid="sw-errors">감시 중 일부 확인에 실패했어요 ({watch.errorCount}건).</p>}

      <div className="sw-kpis" data-testid="sw-market">
        <div className="sw-kpi" data-testid="sw-btc" data-tone={watch.btc.regime ?? 'none'}>
          <span className="k">BTC 국면</span>
          <b className="sw-kpi-v">{watch.btc.label}</b>
          <span className="sw-kpi-s num">200일선 대비 {dist === null ? '—' : fmtSigned(dist)} · {fmtPx(watch.btc.price)}</span>
        </div>
        <div className="sw-kpi" data-testid="sw-sr" data-tone={watch.srStale ? 'bad' : 'ok'}>
          <span className="k">SR 파일</span>
          <b className="sw-kpi-v">{watch.srStale ? '낡음' : '정상'}</b>
          <span className="sw-kpi-s num">{fmtAge(watch.srAgeH)}{watch.srStale ? ' · 진입자리 판정 쉬는 중' : ''}</span>
        </div>
        <div className="sw-kpi" data-testid="sw-updated" data-tone={stale ? 'bad' : 'ok'}>
          <span className="k">감시 갱신</span>
          <b className="sw-kpi-v">{stale ? '낡음' : '정상'}</b>
          <span className="sw-kpi-s num">{watchStamp(watch.generatedAtKst)} · 매시 15분</span>
        </div>
        <div className="sw-kpi sw-kpi-wide" data-testid="sw-counts">
          <span className="k">지금 상태</span>
          <b className="sw-kpi-v num">진입자리 {watch.counts.entry}<span className="sw-kpi-sub"> · 근접 {watch.counts.near} · 관망 {watch.counts.wait}</span></b>
          <span className="sw-seg" aria-hidden="true"><i className="e" style={{ flexGrow: watch.counts.entry }} /><i className="n" style={{ flexGrow: watch.counts.near }} /><i className="w" style={{ flexGrow: watch.counts.wait }} /></span>
        </div>
        <div className="sw-kpi" data-testid="sw-vsum">
          <span className="k">가상 포지션 (모의)</span>
          <b className="sw-kpi-v num">진행 {vc.active}<span className="sw-kpi-sub"> · 체결 {vc.open} · 대기 {vc.pending}</span></b>
          {vc.dups > 0 && <span className="sw-kpi-s sw-dupnote" data-testid="sw-vdup">중복 {vc.dups}개 제외</span>}
          <span className="sw-kpi-s num">종료 {sm.closedFilled}건 · 합계 <b className={tone(sm.totalR)}>{fmtR(sm.totalR)}</b>{sm.totalNetR !== null && <> · 수수료 뺀 <b className={tone(sm.totalNetR)} data-testid="sw-vnet-total">{fmtR(sm.totalNetR)}</b></>}</span>
        </div>
      </div>

      <div className="sw-minebar" data-testid="sw-mine-list">
        <span className="sw-minebar-k">내 감시 {mine.length}</span>
        {mine.map((r) => <MineChip key={r.base} row={r} on={row?.base === r.base} onPick={setSel} />)}
      </div>

      {row ? (
        <div className="sw-board">
          <div className="sw-rail" role="group" aria-label="코인 고르기">
            <p className="sw-rail-h" data-testid="sw-entry-h">진입자리 <span className="num">{watch.rows.filter((r) => r.state === '진입자리').length}</span></p>
            {picks.filter((r) => r.state === '진입자리').map((r) => <Pick key={r.base} row={r} on={row.base === r.base} onPick={setSel} />)}
            {watch.counts.entry === 0 && <p className="sp-empty" data-testid="sw-entry-empty">지금은 진입자리가 없어요.</p>}
            {picks.some((r) => r.state === '근접') && <p className="sw-rail-h" data-testid="sw-near-h">근접 <span className="num">{picks.filter((r) => r.state === '근접').length}</span></p>}
            {picks.filter((r) => r.state === '근접').map((r) => <Pick key={r.base} row={r} on={row.base === r.base} onPick={setSel} />)}
          </div>
          <Stage row={row} vpos={v.open} api={api} candleColors={candleColors} now={now} />
        </div>
      ) : <p className="sp-empty" data-testid="sw-entry-empty">감시 코인 기록이 없어요.</p>}

      <div className="sw-foot">
        {latest
          ? <p className="sw-latest" data-testid="sw-latest"><span className="k">최근 알림</span><span className="num">{watchStamp(latest.atKst)}</span><b>{alertHeadline(latest.text)}</b>{!latest.delivered && <span className="sw-flag" data-testid="sw-undelivered">전송 못 함</span>}</p>
          : <p className="sw-latest" data-testid="sw-alerts-empty"><span className="k">최근 알림</span>없어요</p>}
        <details className="sw-more" data-testid="sw-more">
          <summary>자세히 · 가상 포지션 {v.open.length} · 종료 {v.closed.length} · 알림 {watch.alerts.length}</summary>
          <h4 className="sw-sub">가상 포지션 <span className="sp-dim">· 진입자리 알림이 나가면 가상으로 따라가요 (모의)</span></h4>
          {v.open.length > 0
            ? <ul className="sw-list" data-testid="sw-vopen"><li className="sw-th sw-vpos" aria-hidden="true">{VPOS_HEAD.map((c) => <span key={c}>{c}</span>)}</li>{v.open.map((p, i) => <VposRow key={`${i}-${p.base}-${p.createdKst}-${p.side}`} p={p} />)}</ul>
            : <p className="sp-empty" data-testid="sw-vopen-empty">진행 중인 가상 포지션이 없어요.</p>}
          <h4 className="sw-sub">최근 종료</h4>
          {v.closed.length > 0
            ? <ul className="sw-clist" data-testid="sw-vclosed">{v.closed.slice(0, 6).map((c, i) => <ClosedRow key={`${c.base}-${c.atKst}-${i}`} c={c} />)}</ul>
            : <p className="sp-empty" data-testid="sw-vclosed-empty">아직 끝난 건이 없어요.</p>}
          <h4 className="sw-sub">최근 알림</h4>
          {watch.alerts.length > 0
            ? <ul className="sw-alerts" data-testid="sw-alerts">{watch.alerts.slice(0, 6).map((a, i) => (
              <li key={`${a.atKst}-${i}`}><span className="sw-at num">{watchStamp(a.atKst)}</span><span>{a.text}</span>{!a.delivered && <span className="sw-flag">전송 못 함</span>}</li>
            ))}</ul>
            : <p className="sp-empty">최근 알림이 없어요.</p>}
        </details>
      </div>
    </section>
  );
}
