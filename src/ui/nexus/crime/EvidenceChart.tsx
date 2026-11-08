/**
 * 근거 차트 — 선택 종목의 실제 봉(/api/obs/chart) 위에 사건 시각을 찍는다.
 *  - 시간축 선형: 빠진 봉은 빈칸(0 채움 없음). 거래량·OI 는 받은 점만 그린다.
 *  - 표식(lane) 클릭/터치 → 부모가 "이 사건" 설명을 보여준다. 봉 위 포인터 → 읽기줄(툴팁 아님, 글자 14px 이상).
 *  - SVG 는 실제 픽셀 폭으로 그린다(ResizeObserver) — 390px 에서도 글자가 늘어나지 않는다.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { MARK_LABEL, candleCoverage, isNum, kst, kstDate, kstTime, placeMarks, timeTicks, valueTicks, xScale, yScale, type Candle, type Mark, type MarkKind } from './align';

export type OiPt = { t: number; v: number };
export type Focus = { kind: MarkKind; t: number } | null;

const fmtPx = (v: number | null | undefined) => !isNum(v) ? '—' : v >= 100 ? v.toFixed(1) : v >= 1 ? v.toFixed(3) : v >= 0.01 ? v.toFixed(4) : v.toPrecision(3);
const fmtVol = (v: number | null | undefined) => !isNum(v) ? '—' : v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : v.toFixed(0);
export const LANE_ORDER: MarkKind[] = ['signal', 'stage', 'turn', 'alert', 'flow', 'channel', 'lab', 'episode'];

export function EvidenceChart({ sym, candles, tfSec, tfLabel, oi, marks, focus, onFocus, venueLabel }: {
  sym: string; candles: Candle[]; tfSec: number; tfLabel: string; oi: OiPt[]; marks: Mark[]; focus: Focus; onFocus: (f: Focus) => void; venueLabel: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const set = () => setW(Math.max(280, Math.floor(el.getBoundingClientRect().width)));
    set();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(set); ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const narrow = w < 560;
  const padL = 6, padR = narrow ? 78 : 86, padB = 26; // 오른쪽: 가격 눈금 + 레인 이름(표식과 겹치지 않게 축 쪽에)
  const placed = useMemo(() => placeMarks(marks, candles, tfSec), [marks, candles, tfSec]);
  const lanes = useMemo(() => LANE_ORDER.filter((k) => k !== 'episode' && placed.inWin.some((m) => m.kind === k)), [placed]);
  const laneH = 22, laneTop = 4;
  const priceTop = laneTop + lanes.length * laneH + 8;
  const priceH = narrow ? 170 : 220, volH = narrow ? 44 : 56, oiH = oi.length ? (narrow ? 40 : 48) : 0, gap = 8;
  const volTop = priceTop + priceH + gap, oiTop = volTop + volH + gap;
  const H = oiTop + oiH + padB;
  const plotW = Math.max(10, w - padL - padR);

  const t0 = candles.length ? candles[0]!.t : 0, tEnd = candles.length ? candles[candles.length - 1]!.t + tfSec : 1;
  const X = xScale(t0, tEnd, plotW);
  const lo = candles.length ? Math.min(...candles.map((c) => c.l)) : 0, hi = candles.length ? Math.max(...candles.map((c) => c.h)) : 1;
  const Y = yScale(lo, hi, priceH);
  const vMax = candles.length ? Math.max(...candles.map((c) => c.v), 1e-9) : 1;
  const VY = yScale(0, vMax, volH);
  const oiIn = oi.filter((p) => p.t >= t0 && p.t < tEnd);
  const oiLo = oiIn.length ? Math.min(...oiIn.map((p) => p.v)) : 0, oiHi = oiIn.length ? Math.max(...oiIn.map((p) => p.v)) : 1;
  const OY = yScale(oiLo, oiHi, oiH);
  const cw = Math.max(1, (tfSec / Math.max(1, tEnd - t0)) * plotW * 0.72);
  const cov = candleCoverage(candles, tfSec);
  const multiDay = tEnd - t0 > 86400;
  const tt = timeTicks(t0, tEnd, Math.max(2, Math.min(6, Math.floor(plotW / (multiDay ? 125 : 70)))), tfSec); // 그림 폭에 맞춘 눈금 수(390 여러 날 → 2개, 1440 판 → 3개) — 겹쳐 생략되는 것보다 낫다
  const pt = valueTicks(lo, hi, narrow ? 3 : 4);

  const idxAt = (clientX: number) => {
    const el = box.current; if (!el || !candles.length) return null;
    const x = clientX - el.getBoundingClientRect().left - padL;
    const t = t0 + (x / plotW) * (tEnd - t0);
    let best = 0, bd = Infinity;
    for (let i = 0; i < candles.length; i++) { const d = Math.abs(candles[i]!.t + tfSec / 2 - t); if (d < bd) { bd = d; best = i; } }
    return bd <= tfSec ? best : null; // 빠진 봉 자리에서는 읽기줄 없음
  };
  const h = hover != null ? candles[hover] : null;
  const oiAt = (c: Candle | null | undefined) => (c ? oiIn.find((p) => p.t >= c.t && p.t < c.t + tfSec)?.v ?? null : null);
  const focused = focus ? placed.inWin.find((m) => m.kind === focus.kind && m.t === focus.t) : null;

  return (
    <div className="cv-chart" ref={box}>
      <div className="cv-read" aria-live="polite">
        {h ? (
          <>
            <b>{kst(h.t)} KST</b> <span>시 {fmtPx(h.o)} · 고 {fmtPx(h.h)} · 저 {fmtPx(h.l)} · 종 <b>{fmtPx(h.c)}</b></span> <span>거래량 {fmtVol(h.v)}</span>{oiH ? <span> · OI {fmtVol(oiAt(h))}</span> : null}
          </>
        ) : (
          <>
            <b>{sym}</b> <span>{venueLabel} · {tfLabel} 봉 {cov.n}개{cov.missing ? ` (빠진 봉 ${cov.missing})` : ''} · {cov.first != null ? `${kst(cov.first, true)} ~ ${kst(cov.last)} KST` : '봉 없음'}</span>
            <span className="cv-dim"> · 봉 위에 올리거나 눌러 값 읽기</span>
          </>
        )}
      </div>
      {w > 0 && candles.length ? (
        <svg width={w} height={H} role="img" aria-label={`${sym} ${tfLabel} 봉 차트와 사건 표식`}
          onPointerMove={(e) => setHover(idxAt(e.clientX))} onPointerLeave={() => setHover(null)} onPointerDown={(e) => setHover(idxAt(e.clientX))}>
          <g transform={`translate(${padL},0)`}>
            {/* 에피소드 구간 */}
            {placed.inWin.filter((m) => m.kind === 'episode').map((m, i) => {
              const x0 = X(Math.max(m.t, t0)), x1 = X(Math.min(m.t1 ?? m.t + tfSec, tEnd));
              const on = focus?.kind === 'episode' && focus.t === m.t;
              return <rect key={`ep${i}`} className={`cv-ep ${on ? 'on' : ''}`} x={x0} y={priceTop} width={Math.max(2, x1 - x0)} height={priceH} onClick={() => onFocus(on ? null : { kind: 'episode', t: m.t })}><title>{MARK_LABEL.episode} {kst(m.t)}~{m.t1 ? kst(m.t1) : '?'} {m.label}</title></rect>;
            })}
            {/* 가격 눈금 */}
            {pt.map((v) => <g key={`p${v}`}><line className="cv-grid" x1={0} x2={plotW} y1={priceTop + Y(v)} y2={priceTop + Y(v)} /><text className="cv-ax" x={plotW + 6} y={priceTop + Y(v) + 5}>{fmtPx(v)}</text></g>)}
            {/* 시간 눈금 */}
            {tt.map((t, i) => {
              // 날짜 글자는 그림 밖으로 나가지 않게 안쪽으로 민다(왼쪽 끝 '11-03' 이 잘리던 문제) · 이웃 눈금과 겹치면 글자만 생략
              const lab = multiDay ? `${kstDate(t)} ${kstTime(t)}` : kstTime(t); const lw = lab.length * 7.8;
              const lx = Math.min(Math.max(X(t), lw / 2 - padL), plotW + padR - lw / 2);
              const prev = i > 0 ? tt[i - 1]! : null; const prevLab = prev == null ? '' : multiDay ? `${kstDate(prev)} ${kstTime(prev)}` : kstTime(prev);
              const overlap = prev != null && Math.abs(X(prev) - X(t)) < (prevLab.length * 7.8 + lw) / 2 + 4;
              return <g key={`t${t}`}><line className="cv-grid" x1={X(t)} x2={X(t)} y1={priceTop} y2={oiTop + oiH} />{overlap ? null : <text className="cv-ax" x={lx} y={H - 8} textAnchor="middle">{lab}</text>}</g>;
            })}
            {/* 봉 */}
            {candles.map((c, i) => {
              const x = X(c.t + tfSec / 2); const up = c.c >= c.o;
              return <g key={c.t} className={`cv-c ${up ? 'up' : 'dn'} ${hover === i ? 'hov' : ''}`}>
                <line x1={x} x2={x} y1={priceTop + Y(c.h)} y2={priceTop + Y(c.l)} />
                <rect x={x - cw / 2} y={priceTop + Math.min(Y(c.o), Y(c.c))} width={cw} height={Math.max(1, Math.abs(Y(c.o) - Y(c.c)))} />
                <rect className="cv-v" x={x - cw / 2} y={volTop + VY(c.v)} width={cw} height={Math.max(1, volH - VY(c.v))} />
              </g>;
            })}
            {/* OI 선 — 받은 점만 */}
            {oiH ? <>
              <text className="cv-ax" x={plotW + 6} y={oiTop + 12}>OI</text>
              <text className="cv-ax" x={plotW + 6} y={oiTop + oiH}>{fmtVol(oiLo)}</text>
              <polyline className="cv-oi" points={oiIn.map((p) => `${X(p.t).toFixed(1)},${(oiTop + OY(p.v)).toFixed(1)}`).join(' ')} />
            </> : null}
            <text className="cv-ax" x={plotW + 6} y={volTop + 12}>거래량</text>
            {/* 표식 레인 — 같은 봉 안 같은 종류 표식은 하나로 묶고 건수를 적는다(개별 선택은 아래 목록에서) */}
            {lanes.map((k, li) => {
              const y = laneTop + li * laneH + laneH / 2;
              // 같은 봉 → 한 묶음, 그리고 화면에서 겹치는(14px 안) 이웃 묶음끼리도 합친다 — 겹친 원 무더기 대신 건수 하나
              const groups = new Map<number, Mark[]>();
              for (const m of placed.inWin) { if (m.kind !== k) continue; const key = m.idx >= 0 ? m.idx : Math.floor((m.t - t0) / tfSec); const g = groups.get(key); if (g) g.push(m); else groups.set(key, [m]); }
              const clusters: Mark[][] = [];
              for (const [, ms] of [...groups.entries()].sort((a, b) => a[0] - b[0])) { const last = clusters[clusters.length - 1]; if (last && X(ms[0]!.t) - X(last[0]!.t) < 14) last.push(...ms); else clusters.push([...ms]); }
              return <g key={k} className={`cv-lane k-${k}`}>
                <text className="cv-lanelab" x={plotW + 6} y={y + 5}>{MARK_LABEL[k]}</text>
                {clusters.map((ms) => { const key = ms[0]!.t;
                  const m0 = ms[0]!; const x = X(m0.t); const n = ms.length;
                  const on = focus?.kind === k && ms.some((m) => m.t === focus.t);
                  const tgt = on ? null : { kind: k, t: m0.t };
                  const label = n > 1 ? `${MARK_LABEL[k]} ${n}건 · ${kst(m0.t)}~${kst(ms[n - 1]!.t)} KST` : `${MARK_LABEL[k]} · ${kst(m0.t, true)} KST · ${m0.label}`;
                  return <g key={`${k}${key}`} className={`cv-mk ${on ? 'on' : ''} ${n > 1 ? 'multi' : ''}`} onClick={(e) => { e.stopPropagation(); onFocus(tgt); }} role="button" tabIndex={0} aria-label={label}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onFocus(tgt); } }}>
                    <rect className="cv-hit" x={x - 10} y={y - 11} width={20} height={22} />
                    <circle cx={x} cy={y} r={n > 1 ? 9 : on ? 7 : 5} />
                    {n > 1 ? <text className="cv-mkn" x={x} y={y + 5} textAnchor="middle">{n > 9 ? '+' : n}</text> : null}
                    <title>{label}</title>
                  </g>;
                })}
              </g>;
            })}
            {/* 초점 사건 수직선 */}
            {focused && focused.kind !== 'episode' ? <line className="cv-focus" x1={X(focused.t)} x2={X(focused.t)} y1={laneTop} y2={oiTop + oiH} /> : null}
            {h ? <line className="cv-cross" x1={X(h.t + tfSec / 2)} x2={X(h.t + tfSec / 2)} y1={priceTop} y2={oiTop + oiH} /> : null}
          </g>
        </svg>
      ) : null}
      {(placed.before.length || placed.after.length) ? (
        <p className="cv-dim cv-out">창 밖 사건: 이전 {placed.before.length}건{placed.before.length ? ` (가장 최근 ${kst(placed.before[placed.before.length - 1]!.t, true)} KST ${MARK_LABEL[placed.before[placed.before.length - 1]!.kind]})` : ''} · 이후 {placed.after.length}건 — 더 긴 봉으로 바꾸면 보인다</p>
      ) : null}
    </div>
  );
}
