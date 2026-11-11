/**
 * 사후분석 — pure. Every proposal that closes or expires gets one record: its net R, and why. A loss carries failure tags
 * (휩쏘 · 벽 철회 · 흐름 반전 · OI 역행 · 유효기한 내 미도달) with the numbers behind them; a win says what carried it. The wall tag needs a
 * live depth look at the close (`wallGone`), which the backtest cannot have — null there, never guessed.
 */
import type { PostMortem, Proposal } from '../../../shared/proposal-types';

export const TAG = { whipsaw: '휩쏘', wall: '벽 철회', flow: '흐름 반전', oi: 'OI 역행', noreach: '유효기한 내 미도달' } as const;
export interface ExitView {
  /** Taker-buy share over the last bars at the close (null = unknown). */ flow: number | null;
  /** OI change from the fire to the close (null = unknown). */ oiChg: number | null;
  /** The wall noted at creation is gone at the close (null = not checked). */ wallGone: boolean | null;
}
const pct = (v: number) => `${Math.round(v * 100)}%`;
const sgnPct = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`;

export function postmortem(p: Proposal, x: ExitView): PostMortem {
  const r = p.result;
  if (!r) return { verdict: 'unfired', tags: [TAG.noreach], note: `${p.status === 'invalidated' ? '발동 전 무효' : '유효기한 내 조건 미충족'} · 진입 없음` };
  const long = p.dir === 'LONG', fmt = `${r.r >= 0 ? '+' : '−'}${Math.abs(r.r).toFixed(2)}R (MFE ${r.mfeR.toFixed(1)}R · ${r.holdBars}봉)`;
  const againstFlow = x.flow !== null && (long ? x.flow < 0.5 : x.flow > 0.5);
  if (r.outcome === 'target') {
    const tags: string[] = [];
    if (p.ctx.flow !== null && (long ? p.ctx.flow >= 0.54 : p.ctx.flow <= 0.46)) tags.push(`플로우 합의 ${pct(long ? p.ctx.flow : 1 - p.ctx.flow)}`);
    if (p.ctx.oiChg !== null && p.ctx.oiChg > 0) tags.push(`OI 증가 ${sgnPct(p.ctx.oiChg)}`);
    if (r.holdBars <= 6) tags.push('T1 빠른 도달');
    if (!tags.length) tags.push('구조 수준 반응');
    return { verdict: 'win', tags, note: `익절 ${fmt} · ${p.kind}` };
  }
  const tags: string[] = [];
  if (r.outcome === 'timeout') {
    tags.push(TAG.noreach);
  } else {
    if (r.holdBars <= 3 && r.mfeR < 0.3) tags.push(TAG.whipsaw);
    if (x.wallGone === true) tags.push(TAG.wall);
    if (againstFlow) tags.push(TAG.flow);
    if (x.oiChg !== null && x.oiChg < -0.005) tags.push(TAG.oi);
  }
  const bits = [x.flow !== null ? `종료 시 테이커 매수 ${pct(x.flow)}` : null, x.oiChg !== null ? `OI ${sgnPct(x.oiChg)}` : null].filter(Boolean).join(' · ');
  return { verdict: r.outcome === 'timeout' ? 'noreach' : 'loss', tags: tags.length ? tags : ['기타(원인 미분류)'], note: `${r.outcome === 'timeout' ? '시간 종료' : '손절'} ${fmt}${bits ? ` · ${bits}` : ''}` };
}
