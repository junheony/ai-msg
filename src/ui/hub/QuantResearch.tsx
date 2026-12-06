/**
 * QUANT 탭 연구 카드: Quant 가 쓴 점검 결과(제목 · 상태 · 한 줄 결론 · 숫자 · 다음). 카드가 없으면 그리지 않는다.
 * 토큰은 quant.css 의 qo-/q- 를 그대로 쓰고, 「검증 중」은 노란 점(주의) — 아직 결론이 아니므로 초록 금지.
 */
import type { QrCard, QuantResearchView } from '../../shared/quant-research';
import { kst } from './QuantCollect';
import './quant-research.css';

function meta(c: QrCard): string {
  return [c.strategy, c.source, c.at ? kst(c.at) : ''].filter(Boolean).join(' · ');
}

function ResearchCard({ c }: { c: QrCard }) {
  return (
    <article className="qr-card" data-testid="quant-research-card" data-card={c.id}>
      <div className="qr-card-head">
        <h3>{c.title}</h3>
        {c.status && <span className={`qr-badge ${c.tone}`}><i aria-hidden="true" />{c.status}</span>}
      </div>
      {meta(c) && <p className="qr-meta">{meta(c)}</p>}
      {c.conclusion && <p className="qr-conclusion">{c.conclusion}</p>}
      {c.findings.length > 0 && <ul className="qr-findings">{c.findings.map((f, i) => <li key={`${c.id}-${i}`}>{f}</li>)}</ul>}
      {c.next && <p className="qr-next"><span className="qr-next-k">다음</span>{c.next}</p>}
    </article>
  );
}

export function QuantResearchCards({ v }: { v: QuantResearchView }) {
  if (v.cards.length === 0) return null;
  return (
    <section className="qr-wrap" aria-label="연구 점검" data-testid="quant-research">
      <div className="qo-heading">
        <h2>연구 점검</h2>
      </div>
      {v.cards.map((c) => <ResearchCard key={c.id} c={c} />)}
    </section>
  );
}
