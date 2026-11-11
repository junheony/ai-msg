/** L1 — the frozen proposals from `predictions.jsonl` as one line each (추정). Expired / closed ones are not drawn at all. */
import type { FlowProposal } from '../../../shared/flow-types';
import { ACTIVE_STATUS } from '../../../shared/flow-proposals';
import { levelText } from './flowVerdict';

const KST_MS = 9 * 3_600_000, DAY = 86_400_000;
const two = (n: number) => String(n).padStart(2, '0');
/** `02:40` when it is within a day, else `11-12 02:40` (KST). */
export function validText(until: number, now: number): string {
  const d = new Date(until + KST_MS), hm = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
  return until - now < DAY ? hm : `${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())} ${hm}`;
}

const SIDE = { short: '숏 추천', long: '롱 추천', range: '박스권 콜' } as const;
/** `0.28 숏 추천 · 조건 충족 0.28 · 손절 0.2885 · 목표 0.27/0.255 · 대기 · 유효 02:40` — a range call: `P1 박스권 콜 · 박스 0.255~0.28 · 피벗 0.27 · 대기`. */
export function proposalText(p: FlowProposal, now: number): string {
  const lv = (n: number | null) => (n === null ? null : levelText(n));
  const parts: (string | null)[] = p.side === 'range' && p.box
    ? [`${p.id} ${SIDE.range}`, `박스 ${levelText(p.box.lo)}~${levelText(p.box.hi)}`, p.box.pivot === null ? null : `피벗 ${levelText(p.box.pivot)}`]
    : [`${lv(p.entry) ?? p.id} ${SIDE[p.side]}`, lv(p.entry) === null ? null : `조건 충족 ${lv(p.entry)}`, lv(p.stop) === null ? null : `손절 ${lv(p.stop)}`, p.t1 === null && p.t2 === null ? null : `목표 ${[p.t1, p.t2].filter((x): x is number => x !== null).map(levelText).join('/')}`];
  return [...parts, p.status, p.validUntil === null ? null : `유효 ${validText(p.validUntil, now)}`].filter(Boolean).join(' · ');
}

/** Why a still-open card is a leftover rather than a call to act on; null = live. Closed statuses (손절·목표·취소 …) are not cards at all. */
export const STALE_MS = 3 * 3_600_000;
export const FROZEN_STATUS = ['동결', 'frozen'];
export function staleReason(p: FlowProposal, now: number, px: number | null): string | null {
  if (FROZEN_STATUS.includes(p.status.toLowerCase())) return '동결 상태';
  if (p.validUntil !== null) { if (p.validUntil <= now) return '유효 시간 지남'; }
  else if (p.created !== null && now - p.created > STALE_MS) return '만든 지 오래됨';
  if (px !== null) {
    if (p.side === 'range' && p.box && (px < p.box.lo || px > p.box.hi)) return '박스권 이탈';
    if (p.stop !== null && (p.side === 'short' ? px >= p.stop : p.side === 'long' ? px <= p.stop : false)) return '손절가 이탈';
  }
  return null;
}
export const isStaleProposal = (p: FlowProposal, now: number, px: number | null = null): boolean => staleReason(p, now, px) !== null;

/** `px`: the live price, so a call whose box / stop price has already left is folded too. */
export function ProposalCards({ list, symbol, now, px = null }: { list: readonly FlowProposal[]; symbol: string; now: number; px?: number | null }) {
  const all = list.filter((p) => (p.symbol === '' || p.symbol === symbol) && (ACTIVE_STATUS.includes(p.status) || FROZEN_STATUS.includes(p.status.toLowerCase())));
  const cards = all.filter((p) => !isStaleProposal(p, now, px)), stale = all.filter((p) => isStaleProposal(p, now, px));
  if (all.length === 0) return null;
  const card = (p: FlowProposal, old: boolean) => (
    <div key={p.id} className={`fw-prop ${p.side} ${p.status === '발동' ? 'on' : ''} ${old ? 'old' : ''}`.trim().replace(/ +/g, ' ')} data-testid={old ? 'fw-prop-old' : 'fw-prop'} title={`${p.id} · ${p.type} · ${old ? staleReason(p, now, px) + ' · ' : ''}동결 — 다시 계산하지 않아요 (추정)`}>
      <i>{old ? '오래됨' : '동결'}</i><span>{proposalText(p, now)}</span>
    </div>
  );
  return (
    <section className="fw-props" aria-label="동결 제안 (추정)" data-testid="fw-props">
      {cards.map((p) => card(p, false))}
      {stale.length > 0 && <details className="fw-stale" data-testid="fw-stale"><summary>오래된 고정 {stale.length}건</summary><div className="fw-props">{stale.map((p) => card(p, true))}</div></details>}
    </section>
  );
}
