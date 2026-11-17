/**
 * 목록용 작은 선 — 소형캡 보드 5분 표본(/api/smallcap/{sym} detail.series.px, t0+i*step).
 *  - 보이는 행만(IntersectionObserver) · 동시 3개 · 모듈 캐시 → 421개 동시 로드 없음.
 *  - 널은 끊김으로 그린다. 표본 없음/실패는 글로 말한다. 합성·보간 없음.
 */
import { useEffect, useRef, useState } from 'react';
import { __nxFetch } from '../shims/fetch';
import { kst, segments, seriesPoints, tailWindow, type Pt } from './align';

export type SparkData = { pts: Pt[]; n: number; nulls: number; step: number | null; last: number | null; empty: boolean; err?: string };
const cache = new Map<string, SparkData | Promise<SparkData>>();
let running = 0; const queue: (() => void)[] = []; const MAX = 3;
const next = () => { while (running < MAX && queue.length) { running++; queue.shift()!(); } };

async function fetchSpark(sym: string, windowS: number): Promise<SparkData> {
  const r = await __nxFetch(`/api/smallcap/${encodeURIComponent(sym)}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  if (!j || j.ok === false) throw new Error(String(j?.error || 'ok:false'));
  const d = j.detail;
  if (!d || j.empty || !d.series?.px) return { pts: [], n: 0, nulls: 0, step: null, last: null, empty: true };
  const all = seriesPoints(d.t0, d.step, d.series.px);
  const pts = tailWindow(all, windowS);
  return { pts, n: pts.length, nulls: pts.filter((p) => p.v == null).length, step: d.step ?? null, last: all.length ? all[all.length - 1]!.t : null, empty: false };
}
export function loadSpark(sym: string, windowS = 86400): Promise<SparkData> {
  const key = `${sym}|${windowS}`;
  const c = cache.get(key); if (c) return Promise.resolve(c);
  const p = new Promise<SparkData>((res) => {
    queue.push(() => fetchSpark(sym, windowS).catch((e) => ({ pts: [], n: 0, nulls: 0, step: null, last: null, empty: false, err: String(e?.message || e) } as SparkData)).then((d) => { cache.set(key, d); running--; next(); res(d); }));
    next();
  });
  cache.set(key, p);
  return p;
}
/** 테스트용 */
export function _resetSparkCache() { cache.clear(); queue.length = 0; running = 0; }

export function Spark({ sym, w = 96, h = 26, windowS = 86400 }: { sym: string; w?: number; h?: number; windowS?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [vis, setVis] = useState(typeof IntersectionObserver === 'undefined');
  const [d, setD] = useState<SparkData | null>(null);
  useEffect(() => {
    if (vis || !ref.current) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setVis(true); io.disconnect(); } }, { rootMargin: '200px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [vis]);
  useEffect(() => { if (!vis) return; let on = true; loadSpark(sym, windowS).then((x) => { if (on) setD(x); }); return () => { on = false; }; }, [vis, sym, windowS]);
  if (!vis || !d) return <span ref={ref} className="cv-sp wait" aria-label="표본 받는 중">{vis ? '…' : ''}</span>;
  if (d.err) return <span ref={ref} className="cv-sp na" title={d.err}>자료 없음</span>;
  if (d.empty || !d.pts.length) return <span ref={ref} className="cv-sp na">표본 없음</span>;
  const vals = d.pts.filter((p) => p.v != null).map((p) => p.v as number);
  if (!vals.length) return <span ref={ref} className="cv-sp na" title={`${d.n}점 전부 널`}>전부 널</span>;
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || Math.abs(hi) || 1;
  const t0 = d.pts[0]!.t, t1 = d.pts[d.pts.length - 1]!.t || t0 + 1;
  const X = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * (w - 2) + 1;
  const Y = (v: number) => h - 2 - ((v - lo) / span) * (h - 4);
  const first = vals[0]!, last = vals[vals.length - 1]!;
  const tone = last > first ? 'up' : last < first ? 'dn' : 'flat';
  const title = `${sym} 5분 표본 ${d.n - d.nulls}/${d.n}점 (${windowS / 3600}h)${d.nulls ? ` · 널 ${d.nulls}` : ''} · 마지막 ${kst(d.last)} KST · 소형캡 보드`;
  return (
    <span ref={ref} className={`cv-sp ${tone}`} title={title}>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={title}>
        {segments(d.pts).map((s, i) => s.length === 1
          ? <circle key={i} cx={X(s[0]!.t)} cy={Y(s[0]!.v)} r={1.2} />
          : <polyline key={i} vectorEffect="non-scaling-stroke" points={s.map((p) => `${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ')} />)}
      </svg>
      {d.nulls ? <small className="cv-spn" title={`널 ${d.nulls}점`}>{d.nulls}∅</small> : null}
    </span>
  );
}
