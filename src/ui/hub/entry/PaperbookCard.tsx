/**
 * 모의장부 성과 — the new paper book that trades only the corrected 타점 cards (hub/paperbook.ts). PAPER ONLY: the server has
 * no order path, this card has no control. The live record (cards made after the book started) and the replay of older
 * cards are shown apart and never added together. The headline counts come from the same lists the folds render
 * (`bookCounts`, pinned by a test).
 */
import type { BookHalt, BookTrade, BookView, HaltReason, PaperbookResponse } from '../../../shared/paperbook';
import { saidError } from '../plain';
import { precisionOf } from '../replay/ReplayChart';

const SHOWN = 8;
const DIR_KO = { LONG: '롱', SHORT: '숏' } as const;
export const HALT_KO: Record<HaltReason, string> = { day_loss: '하루 손실 −3%', loss_streak: '3연속 손실' };
const OUT_KO: Record<BookTrade['outcome'], string> = { waiting: '대기', no_fill: '미체결', invalidated: '무효', dropped: '탈락', open: '보유 중', stop: '손절', target: '목표 도달', timeout: '기간 만료 청산' };

const kst = (ms: number): string => { const t = new Date(ms + 9 * 3_600_000).toISOString(); return `${t.slice(5, 7)}/${t.slice(8, 10)} ${t.slice(11, 16)}`; };
const rr = (v: number | null): string => (v === null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}R`);
const usd = (v: number): string => `${v >= 0 ? '+' : '−'}$${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
const pc = (v: number | null, d = 0): string => (v === null ? '—' : `${(v * 100).toFixed(d)}%`);
const spc = (v: number): string => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(2)}%`;
const px = (v: number): string => v.toLocaleString('en-US', { minimumFractionDigits: precisionOf(v), maximumFractionDigits: precisionOf(v) });

/** What the headline and the folds show, from the same trade list. */
export function bookCounts(v: BookView) {
  const open = v.trades.filter((t) => t.status === 'open'), closed = v.trades.filter((t) => t.status === 'closed'), skipped = v.trades.filter((t) => t.status === 'skipped');
  return { open: open.length, closed: closed.length, skipped: skipped.length, wins: closed.filter((t) => (t.realizedR ?? 0) > 0).length, halts: v.halts.length };
}

/** One plain sentence for the live book. */
export function bookVerdict(v: BookView): string {
  const c = bookCounts(v);
  const halted = v.today.halted ? `오늘은 거래 정지 (${HALT_KO[v.today.halted]}) · ` : '';
  if (c.closed === 0) return `${halted}${c.open > 0 ? `모의 거래 ${c.open}건 진행 중 · 아직 끝난 거래 없음` : '새 모의장부 · 아직 체결된 카드 없음'}`;
  return `${halted}끝난 모의 거래 ${c.closed}건 · 누적 ${spc(v.score.pnlPct)}${c.open > 0 ? ` · 진행 ${c.open}건` : ''}`;
}

function Score({ v, testid }: { v: BookView; testid: string }) {
  const s = v.score, c = bookCounts(v);
  return (
    <div className="ep-count pb-score" data-testid={testid}>
      <span>종결 <b>{c.closed}</b></span>
      <span>승률 <b>{pc(s.winRate)}</b>{c.closed > 0 && <small> ({c.wins}승 {c.closed - c.wins}패)</small>}</span>
      <span>평균 <b className={s.avgR !== null && s.avgR < 0 ? 'neg' : ''}>{rr(s.avgR)}</b></span>
      <span>누적 <b className={s.pnlUsd < 0 ? 'neg' : ''}>{usd(s.pnlUsd)}</b> <small>({spc(s.pnlPct)})</small></span>
      <span>최대 낙폭 <b className={s.maxDdUsd > 0 ? 'neg' : ''}>{s.maxDdUsd > 0 ? `−${(s.maxDdPct * 100).toFixed(2)}%` : '0%'}</b></span>
      <span>정지 <b>{c.halts}</b><small>회</small></span>
    </div>
  );
}

function Trade({ t }: { t: BookTrade }) {
  return (
    <li className={`pb-trade s-${t.status}`}>
      <b className="en-sym">{t.sym}</b>
      <span className={`en-dir ${t.dir.toLowerCase()}`}>{DIR_KO[t.dir]}</span>
      <span>진입 {kst(t.fillAt)} · <b>{px(t.fillPx)}</b></span>
      <span className="tr-dim">순 {rr(t.netR)} 계획</span>
      {t.status === 'skipped'
        ? <span className="tr-dim">건너뜀 · 그날 정지 ({t.skipReason ? HALT_KO[t.skipReason] : '정지'})</span>
        : t.status === 'open'
          ? <span>보유 중</span>
          : <span className={(t.realizedR ?? 0) >= 0 ? 'pos' : 'neg'}>{OUT_KO[t.outcome]} {rr(t.realizedR)} · {usd(t.pnlUsd ?? 0)}</span>}
    </li>
  );
}

function Trades({ v, title, testid }: { v: BookView; title: string; testid: string }) {
  if (!v.trades.length) return null;
  return (
    <details className="sr-fold en-fold" data-testid={testid}>
      <summary><span className="sr-fold-title">{title} {v.trades.length}</span></summary>
      <ol className="pb-trades">{v.trades.slice(0, SHOWN).map((t) => <Trade key={t.id} t={t} />)}</ol>
      {v.trades.length > SHOWN && (
        <details className="sr-fold en-fold"><summary><span className="sr-fold-title">더 보기 {v.trades.length - SHOWN}</span></summary>
          <ol className="pb-trades">{v.trades.slice(SHOWN).map((t) => <Trade key={t.id} t={t} />)}</ol>
        </details>
      )}
    </details>
  );
}

const haltLine = (h: BookHalt) => <li key={`${h.day}${h.reason}`}>{kst(h.at)} · {HALT_KO[h.reason]} → 그날 남은 카드는 건너뜀</li>;

/** How far the re-check got over this book's cards (the replay fills in over several minutes after a restart). */
const progress = (v: BookView): string => {
  const k = v.cards;
  if (k.total === 0) return '카드 없음';
  const todo = k.total - k.evaluated;
  return `카드 ${k.total}장${todo > 0 ? ` · 확인 전 ${todo}` : ' 모두 확인'} · 체결 대기 ${k.waiting} · 탈락 ${k.dropped} · 미체결 ${k.noFill} · 무효 ${k.invalidated}${k.dup ? ` · 같은 코인·방향 중복 ${k.dup}` : ''}`;
};

export function PaperbookCard({ data, error }: { data: PaperbookResponse | null; error: string | null }) {
  if (!data) return <section className="ep pb" data-testid="pb" aria-label="모의장부 성과"><div className="en-state">{error ? <span className="tr-down">모의장부 응답 없음 · {saidError(error)}</span> : <span>모의장부 읽는 중…</span>}</div></section>;
  const { live, replay, rules } = data;
  return (
    <section className="ep pb" data-testid="pb" aria-label="모의장부 성과">
      <h2 className="ep-verdict" data-testid="pb-verdict">{bookVerdict(live)}</h2>
      <div className="ep-head">
        <Score v={live} testid="pb-live" />
        <span className="hs-badge" data-testid="pb-badge">모의 · 실제 주문 없음</span>
      </div>
      <p className="ep-note tr-dim">
        {kst(data.startedAt)}부터 고친 타점 카드만 받습니다. 거래마다 장부의 {pc(rules.riskPct)} 위험 · 하루 −{pc(rules.dayLossPct)} 또는 {rules.lossStreak}연속 손실이면 그날 정지 ·
        카드가 생긴 뒤 열린 봉에서만 체결 · 수수료·슬리피지(들어갈 때와 나올 때)·펀딩 반영. 시작 장부 ${rules.startEquity.toLocaleString('en-US')} · 지금 ${Math.round(live.equity).toLocaleString('en-US')}.
        {data.lastError ? ` 확인 오류 · ${saidError(data.lastError)}` : ''}
      </p>
      <p className="ep-note tr-dim" data-testid="pb-today">오늘({live.today.day}) {usd(live.today.pnlUsd)} · 연속 손실 {live.today.streak} · {progress(live)}</p>
      <Trades v={live} title="실시간 모의 거래" testid="pb-trades" />
      {live.halts.length > 0 && <details className="sr-fold en-fold" data-testid="pb-halts"><summary><span className="sr-fold-title">정지 이력 {live.halts.length}</span></summary><ul className="pb-halts">{live.halts.map(haltLine)}</ul></details>}
      <details className="sr-fold pb-replay" data-testid="pb-replay">
        <summary><span className="sr-fold-title">과거 카드로 되돌려 본 결과</span><span className="sr-fold-note">실시간 기록과 따로 · 종결 {bookCounts(replay).closed} · 누적 {spc(replay.score.pnlPct)}</span></summary>
        <p className="ep-note tr-dim">장부가 시작되기 전에 만들어진 카드를 같은 규칙으로 다시 돌린 결과입니다. 위 실시간 성과에는 더하지 않습니다. {progress(replay)}</p>
        <Score v={replay} testid="pb-replay-score" />
        <Trades v={replay} title="되돌려 본 거래" testid="pb-replay-trades" />
        {replay.halts.length > 0 && <details className="sr-fold en-fold"><summary><span className="sr-fold-title">정지 이력 {replay.halts.length}</span></summary><ul className="pb-halts">{replay.halts.map(haltLine)}</ul></details>}
      </details>
    </section>
  );
}
