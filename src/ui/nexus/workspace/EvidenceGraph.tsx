/**
 * 연결 근거 그림 — 세 기둥: 팀·운영허브(왼쪽) → 거래소 입금주소·운전 의심(가운데) ← 디떱(DWF)·MM(오른쪽).
 *  선 = 메모·원장에 적힌 전송(건수·금액·기간 라벨), 실선 확정 · 긴 점선 추정 · 짧은 점선 미확인. 순수 SVG(의존 없음).
 */
import type { Badge, EvEdge, EvNode, Evidence } from './evidence';
import { KIND_KO, fmtAmt } from './evidence';

const COLW = 268, NH = 54, GAP = 14, PADY = 16, W = 1040;
const COLX = [16, 386, 756];
export const KIND_COL: Record<EvNode['kind'], string> = { team: '#58a6ff', cex: '#f85149', mm: '#a371f7', drive: '#f0883e', fund: '#d29922', other: '#8FAEF2' };
export const BADGE_COL: Record<Badge, string> = { 확정: '#3fb950', 추정: '#d29922', 미확인: '#8FAEF2' };
const colOf = (n: EvNode) => (n.kind === 'mm' ? 2 : n.kind === 'cex' || n.kind === 'drive' ? 1 : 0);
const dash = (b: Badge) => (b === '확정' ? undefined : b === '추정' ? '7 5' : '2 4');

export default function EvidenceGraph({ ev, onPick, sel }: { ev: Evidence; onPick?: (n: EvNode) => void; sel?: string | null }) {
  const cols: EvNode[][] = [[], [], []];
  for (const n of ev.nodes) cols[colOf(n)]!.push(n);
  const rows = Math.max(1, ...cols.map((c) => c.length));
  const H = PADY * 2 + rows * (NH + GAP) + 40;
  const pos = new Map<string, { x: number; y: number; c: number }>();
  cols.forEach((c, ci) => {
    const total = c.length * (NH + GAP) - GAP;
    const y0 = PADY + 40 + Math.max(0, (rows * (NH + GAP) - GAP - total) / 2);
    c.forEach((n, i) => pos.set(n.id, { x: COLX[ci]!, y: y0 + i * (NH + GAP), c: ci }));
  });
  const maxAmt = Math.max(1, ...ev.edges.map((e) => e.amt || 0));
  // 같은 출발 상자에서 여러 선이 나가면 라벨을 곡선 위 다른 지점(t)에 놓아 겹치지 않게 한다
  const bySrc = new Map<string, string[]>();
  for (const e of ev.edges) { const a = bySrc.get(e.s) || []; a.push(e.id); bySrc.set(e.s, a); }
  const tOf = (e: EvEdge) => { const a = bySrc.get(e.s) || []; const k = a.length, i = a.indexOf(e.id); return k > 1 ? 0.22 + 0.56 * (i / (k - 1)) : 0.5; };
  const bez = (a: number, b: number, c: number, d: number, t: number) => { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d; };
  const path = (e: EvEdge) => {
    const s = pos.get(e.s), t = pos.get(e.t); if (!s || !t) return null;
    const sx = s.c <= t.c ? s.x + COLW : s.x, tx = s.c <= t.c ? t.x : t.x + COLW;
    const sy = s.y + NH / 2, ty = t.y + NH / 2;
    if (s.c === t.c) { const bx = s.x + COLW + 60; return { d: `M${s.x + COLW},${sy} C${bx},${sy} ${bx},${ty} ${t.x + COLW},${ty}`, mx: bx - 20, my: (sy + ty) / 2 }; }
    const mx = (sx + tx) / 2; const tt = tOf(e);
    return { d: `M${sx},${sy} C${mx},${sy} ${mx},${ty} ${tx},${ty}`, mx: bez(sx, mx, mx, tx, tt), my: bez(sy, sy, ty, ty, tt) };
  };
  const heads = ['팀 · 운영허브 · 자금원', '거래소 입금주소 · 운전 의심', '디떱(DWF) · MM'];
  return (
    <svg className="ws-evsvg" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="연결 근거 그림" data-testid="ev-graph">
      <defs>
        <marker id="ws-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#9aa6c8" /></marker>
      </defs>
      {heads.map((h, i) => <text key={h} x={COLX[i]! + COLW / 2} y={PADY + 14} className="ws-evhead">{h}</text>)}
      <g className="ws-evedges">
        {ev.edges.map((e) => {
          const p = path(e); if (!p) return null;
          const w = 1.2 + 3.5 * Math.log1p(e.amt || 0) / Math.log1p(maxAmt);
          const lab = [e.n ? `${e.n}건` : '', e.amt ? `${fmtAmt(e.amt)}${e.unit ? ' ' + e.unit : ''}` : '', e.label && !e.n && !e.amt ? e.label : ''].filter(Boolean).join(' · ');
          return (
            <g key={e.id} data-testid="ev-edge" data-badge={e.badge}>
              <path d={p.d} fill="none" stroke={BADGE_COL[e.badge]} strokeWidth={w} strokeDasharray={dash(e.badge)} strokeOpacity={0.85} markerEnd="url(#ws-arr)" />
              {lab ? <text x={p.mx} y={p.my - 5} className="ws-evlab">{lab}</text> : null}
              {e.period || (e.label && (e.n || e.amt)) ? <text x={p.mx} y={p.my + 11} className="ws-evlab sm">{[e.label, e.period].filter(Boolean).join(' · ')}</text> : null}
            </g>
          );
        })}
      </g>
      <g className="ws-evnodes">
        {ev.nodes.map((n) => {
          const p = pos.get(n.id)!;
          const on = !!sel && (n.mapId === sel || n.full === sel);
          return (
            <g key={n.id} transform={`translate(${p.x},${p.y})`} className={'ws-evn' + (on ? ' on' : '') + (n.mapId ? ' pick' : '')} data-testid="ev-node" data-kind={n.kind} data-badge={n.badge} onClick={() => onPick?.(n)} role={n.mapId ? 'button' : undefined} tabIndex={n.mapId ? 0 : undefined}>
              <rect width={COLW} height={NH} rx={10} className="ws-evbox" stroke={on ? '#fff' : KIND_COL[n.kind]} />
              <rect width={5} height={NH} rx={2} fill={KIND_COL[n.kind]} />
              <text x={14} y={22} className="ws-evname">{n.label.length > 26 ? n.label.slice(0, 25) + '…' : n.label}</text>
              <text x={14} y={42} className="ws-evaddr">{n.addr ? (n.addr.length > 14 ? n.addr.slice(0, 6) + '…' + n.addr.slice(-4) : n.addr) : '주소 미기록'}{n.pct != null ? ` · ${n.pct.toFixed(2)}%` : ''}{n.mapId ? ' · 지도 ↗' : ''}</text>
              <rect x={COLW - 58} y={10} width={48} height={20} rx={10} fill={BADGE_COL[n.badge]} fillOpacity={0.18} stroke={BADGE_COL[n.badge]} />
              <text x={COLW - 34} y={24} className="ws-evbadge" fill={BADGE_COL[n.badge]}>{n.badge}</text>
              <title>{KIND_KO[n.kind]} · {n.label}{n.full ? ` · ${n.full}` : n.addr ? ` · ${n.addr}` : ''}{n.note ? ` · ${n.note}` : ''}</title>
            </g>
          );
        })}
      </g>
      {ev.cross.length ? (
        <g transform={`translate(${COLX[2]!},${H - 30})`}>
          <text x={0} y={0} className="ws-evlab">교차 토큰: {ev.cross.map((c) => `${c.syms.join('·')} → ${c.n}곳`).join(' · ')}</text>
          {ev.conclusion ? <text x={0} y={16} className="ws-evlab sm">→ {ev.conclusion}</text> : null}
        </g>
      ) : null}
    </svg>
  );
}
