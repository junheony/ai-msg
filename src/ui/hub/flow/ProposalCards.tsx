/** L1 — the frozen proposals from `predictions.jsonl` as one line each (추정). Expired / closed ones are not drawn at all. */
import type { FlowProposal } from '../../../shared/flow-types';
import { activeProposals } from '../../../shared/flow-proposals';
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

export function ProposalCards({ list, symbol, now }: { list: readonly FlowProposal[]; symbol: string; now: number }) {
  const cards = activeProposals(list, symbol, now);
  if (cards.length === 0) return null;
  return (
    <section className="fw-props" aria-label="동결 제안 (추정)" data-testid="fw-props">
      {cards.map((p) => (
        <div key={p.id} className={`fw-prop ${p.side} ${p.status === '발동' ? 'on' : ''}`} data-testid="fw-prop" title={`${p.id} · ${p.type} · 동결 — 다시 계산하지 않아요 (추정)`}>
          <i>동결</i><span>{proposalText(p, now)}</span>
        </div>
      ))}
    </section>
  );
}
