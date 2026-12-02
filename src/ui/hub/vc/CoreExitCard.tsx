/**
 * Trading room · 코어 홀드 출구 사다리 (ARIA · YGG · ELSA). 읽기 전용 계획 카드 — 매도 주문은 나가지 않는다.
 * L1 한 줄, L2 코인별 카드(현재가 · 실측 보유 · 유통/FDV · 첫 단계), L3(접힘) 단계표. 수량은 제안(오너 미확정), 가격 단계는 기본 규칙(추정).
 */
import { NO_ORDER_NOTE } from '../../../shared/otc-exit-ladder';
import type { EdgeVcFeed, EdgeVcView } from './api';
import { CardHead, Notes } from '../TradingCard';
import { fmtKstFull } from '../time';
import '../trading-tokens.css';
import './vc.css';

const ok = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);
const px = (v: number): string => (v >= 100 ? v.toFixed(2) : v >= 1 ? v.toFixed(3) : v.toPrecision(4));
const usd = (v: number | null): string => (ok(v) ? `$${Math.round(v).toLocaleString('en-US')}` : '—');
const qty = (v: number | null): string => (ok(v) ? v.toLocaleString('en-US', { maximumFractionDigits: v >= 100 ? 0 : 2 }) : '—');

/** Sub-lines shown under a coin's key number before the rest fold away (2026-11-15 P0 2차: 3줄 넘게 쌓이지 않게). */
export const VC_SUB_SHOWN = 2;

function Coin({ c }: { c: EdgeVcView['core'][number] }) {
  const first = c.ladder?.steps[0];
  const subs: { text: string; id?: string }[] = [
    first ? { text: `${first.basisLabel} · ${first.label}${first.scrapeCostBps !== null ? ` · 그 가격까지 호가 비용 약 ${Math.round(first.scrapeCostBps)}bp(추정)` : ''}` } : null,
    { text: `보유 ${c.holdingQty === null ? '잔고를 못 읽음' : `${qty(c.holdingQty)}개 (실측)`}` },
    c.fdv?.label ? { text: c.fdv.label, id: `vc-fdv-${c.symbol}` } : null,
    c.unlock ? { text: c.unlock, id: `vc-unlock-${c.symbol}` } : null,
  ].filter((x): x is { text: string; id?: string } => !!x);
  const sub = (x: { text: string; id?: string }) => <small key={x.id ?? x.text} data-testid={x.id}>{x.text}</small>;
  const rest = subs.slice(VC_SUB_SHOWN);
  return (
    <div className="vc-m" data-testid={`vc-${c.symbol}`}>
      <span className="k">{c.symbol}{ok(c.price) ? ` · 현재가 ${px(c.price)}` : ''}</span>
      <b>{first ? `1단계 ${px(first.targetPx)} (+${first.pctFromPrice.toFixed(1)}%)` : c.ladderNote ?? '사다리 없음'}</b>
      {subs.slice(0, VC_SUB_SHOWN).map(sub)}
      {rest.length > 0 && <details className="vc-more"><summary>{rest.length}줄 더 보기</summary>{rest.map(sub)}</details>}
    </div>
  );
}

export function CoreExitCard({ feed }: { feed: EdgeVcFeed }) {
  const v = feed.view;
  if (!v) return feed.error ? <section className="sec vc tc" data-testid="vc-card" data-state="error"><CardHead title="코어 홀드 출구 사다리" state="읽지 못함" tone="bad" /><p className="vc-l1">{feed.error}</p></section> : null;
  const have = v.core.filter((c) => c.ladder);
  return (
    <section className="sec vc tc" data-testid="vc-card" aria-label="코어 홀드 출구 사다리">
      {/* 상태 한 마디는 「계획만」 — 원래 문장(실제 매도 주문은 나가지 않습니다 · 계획 카드)은 맨 아래 접힘에 그대로 */}
      <CardHead title="코어 홀드 출구 사다리" state={have.length ? '계획만 · 주문 없음' : '사다리 없음'} tone={have.length ? 'ok' : 'warn'} time={v.generatedAt ? fmtKstFull(v.generatedAt).replace(/^\d{4}-/, '').replace(' KST', '') : null} timeLabel="기준" />
      <div className="vc-l2">{v.core.map((c) => <Coin key={c.symbol} c={c} />)}</div>
      {have.length > 0 && (
        <details className="vc-l3" data-testid="vc-steps">
          <summary>단계별 계획 <span className="tr-dim">{v.policyNote}</span></summary>
          <div className="vc-tw"><table className="t tr-t" aria-label="출구 사다리 단계">
            <thead><tr><th>코인</th><th className="n">단계</th><th className="n">목표가</th><th>근거</th><th className="n">수량 (제안)</th><th className="n">금액</th><th className="n">호가 비용</th></tr></thead>
            <tbody>
              {have.flatMap((c) => c.ladder!.steps.map((s) => (
                <tr key={`${c.symbol}${s.n}`}><td><b>{c.symbol}</b></td><td className="n">{s.n}</td><td className="n">{px(s.targetPx)} (+{s.pctFromPrice.toFixed(1)}%)</td><td>{s.basisLabel}</td><td className="n">{s.qty === null ? `${s.pct}%` : `${qty(s.qty)} (${s.pct}%)`}</td><td className="n">{usd(s.usd)}</td><td className="n">{s.scrapeCostBps === null ? '—' : `${Math.round(s.scrapeCostBps)}bp`}</td></tr>
              )))}
            </tbody>
          </table></div>
          <p className="vc-note">{have.map((c) => c.ladder!.liquidity.label).filter(Boolean).join(' · ')}</p>
          <p className="vc-note" data-testid="vc-unlock-note">언락 일정: {v.unlock.note}</p>
        </details>
      )}
      <Notes testid="vc-notes" count={2}>
        <p>{NO_ORDER_NOTE}</p>
        <p className="vc-l1" data-testid="vc-l1">{have.length ? `${have.map((c) => c.symbol).join('·')} — 단계별 목표가와 호가 비용만 보여 줍니다. 수량은 제안, 가격 단계는 기본 규칙(추정)입니다.` : '시세를 못 읽어 사다리를 못 만듦'}</p>
      </Notes>
    </section>
  );
}
