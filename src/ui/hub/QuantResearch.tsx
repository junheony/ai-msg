/**
 * QUANT 탭 연구 카드: 결론 한 줄, 큰 숫자, 코인별 막대, 다음 일정, 자세한 숫자는 접기.
 * 숫자는 카드 자료에 적힌 값만 보여 준다. 코드명(규칙 번호는 쉬운 말로 이미 바뀐 채)은 자료에서 걸러 둔다.
 */
import type { QrBar, QrCard, QrEvent, QrMetric, QrPrec, QrTone, QuantResearchView } from '../../shared/quant-research';
import { pnlSign } from '../../shared/pnlSign';
import { quantNames } from '../../shared/quant-names';
import { kst } from './QuantCollect';
import './quant-research.css';
import { GameBoard } from './QuantGame';

function meta(c: QrCard): string {
  return [c.strategy, c.source, c.at ? kst(c.at) : ''].filter(Boolean).join(' · ');
}

export function pctLabel(n: number): string {
  if (n === 0) return '0%';
  if (Math.abs(n) >= 1) return `${n.toFixed(1)}%`;
  return `${n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}%`;
}

/** 0~100% 고정 축. 최댓값으로 나누지 않는다. */
export function barWidth(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return '0%';
  return `${Math.min(100, pct)}%`;
}

function metricTone(m: QrMetric): QrTone {
  return m.tone ?? 'none';
}

/** More than four boxes: one or two key figures (실현 손익 · 체결율 first) get a wide, large box; the rest stay small. */
const KEY_METRIC = /실현\s*손익|체결\s*[율률]|오늘\s*합/;
export function keyMetrics(metrics: QrMetric[]): Set<string> {
  if (metrics.length <= 4) return new Set();
  const hits = metrics.filter((m) => KEY_METRIC.test(m.label)).slice(0, 2).map((m) => m.label);
  return new Set(hits.length ? hits : [metrics[0]!.label]);
}

function Metrics({ metrics }: { metrics: QrMetric[] }) {
  if (!metrics?.length) return null;
  const keys = keyMetrics(metrics);
  return (
    <ul className="qr-metrics">
      {metrics.map((m) => {
        const tone = metricTone(m);
        const sign = pnlSign(m.value);
        return (
          <li key={m.label} className={`qr-metric${keys.has(m.label) ? ' key' : ''}`}>
            <p className="qr-metric-lab">{quantNames(m.label)}{tone === 'warn' && <span className="qr-badge warn">주의</span>}</p>
            <p className={`qr-metric-val num${sign !== 'zero' ? ` ${sign}` : ''}`}>{m.value}</p>
            {m.compare && <p className="qr-metric-cmp">{m.compare}</p>}
            {m.note && <p className="qr-metric-note">{quantNames(m.note)}</p>}
          </li>
        );
      })}
    </ul>
  );
}

function BarLine({ kind, pct, suffix }: { kind: 'sig' | 'ctl'; pct: number; suffix?: string }) {
  const w = barWidth(pct);
  return (
    <span className="qr-bar-line">
      <span className="qr-bar-axis">
        <i className={kind} style={{ width: w }} />
        <span className="qr-bar-n num" style={{ left: w }}>{suffix ? `${suffix} ${pctLabel(pct)}` : pctLabel(pct)}</span>
      </span>
    </span>
  );
}

function Bars({ bars }: { bars: QrBar[] }) {
  if (!bars?.length) return null;
  const hasCtl = bars.some((b) => b.control_pct !== null);
  return (
    <div className="qr-bars">
      <div className="qr-block-head">
        <p className="qr-block-h">코인별 재현율</p>
        {hasCtl && (
          <p className="qr-legend">
            <i className="qr-swatch sig" aria-hidden="true" />신호
            <i className="qr-swatch ctl" aria-hidden="true" />대조
          </p>
        )}
      </div>
      <ul>
        {bars.map((b) => {
          const empty = b.signal_pct === null && b.control_pct === null;
          return (
            <li key={b.label}>
              <span className="qr-bar-lab">{quantNames(b.label)}</span>
              {empty ? (
                <span className="qr-bar-miss">{b.note ? quantNames(b.note) : '—'}</span>
              ) : (
                <span className="qr-bar-tracks">
                  {b.signal_pct !== null ? <BarLine kind="sig" pct={b.signal_pct} /> : <span className="qr-bar-miss">—</span>}
                  {hasCtl && (b.control_pct !== null
                    ? <BarLine kind="ctl" pct={b.control_pct} suffix="대조" />
                    : <span className="qr-bar-miss">대조 —</span>)}
                  {b.note ? <span className="qr-bar-miss">{quantNames(b.note)}</span> : null}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** 정밀도 표. 없는 칸은 — 로만 두고, 배수는 자료에 있을 때만 칸을 연다. */
function oppOf(note: string): { opp: string; rest: string } {
  const m = note.match(/^(반대 방향\s+)(.+)$/);
  if (!m) return { opp: '', rest: note };
  return { opp: (m[2] ?? '').trim(), rest: '' };
}

function Precision({ rows, title }: { rows: QrPrec[]; title: string }) {
  if (!rows?.length) return null;
  const parsed = rows.map((r) => ({ ...r, ...oppOf(r.note), mul: r.mul }));
  const hasOpp = parsed.some((r) => r.opp);
  const hasMul = parsed.some((r) => r.mul);
  const recall = /재현율/.test(title);
  const headName = recall ? '조건' : '규칙';
  const headVal = recall ? '재현율' : '정밀도';
  return (
    <div className="qr-prec">
      <p className="qr-block-h">{title || '정밀도'}</p>
      <table className="qr-prec-table">
        <thead>
          <tr>
            <th>{headName}</th>
            <th>{headVal}</th>
            {hasOpp && <th>반대 방향</th>}
            {hasMul && <th>배수</th>}
          </tr>
        </thead>
        <tbody>
          {parsed.map((r) => (
            <tr key={r.label}>
              <th scope="row">{quantNames(r.label)}</th>
              <td className="num">{r.value}</td>
              {hasOpp && <td className={`num${r.opp ? '' : ' miss'}`}>{r.opp || '—'}</td>}
              {hasMul && <td className={`num${r.mul ? '' : ' miss'}`}>{r.mul || '—'}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export type QrEventPhase = 'past' | 'now' | 'next';

export function eventPhase(e: QrEvent, now: number, all: QrEvent[]): QrEventPhase {
  const t = e.at ? Date.parse(e.at) : NaN;
  if (Number.isFinite(t) && t <= now) return 'past';
  if (Number.isFinite(t) && t > now) return 'next';
  const hasPast = all.some((x) => x.at && Date.parse(x.at) <= now);
  const hasFuture = all.some((x) => x.at && Date.parse(x.at) > now);
  if (hasPast && hasFuture) return 'now';
  return 'next';
}

function sortEvents(events: QrEvent[], now: number): QrEvent[] {
  const rank = (e: QrEvent): number => {
    const p = eventPhase(e, now, events);
    if (p === 'past') return Date.parse(e.at ?? '') || 0;
    if (p === 'now') return now;
    return e.at ? Date.parse(e.at) : now + 1e15;
  };
  return [...events].sort((a, b) => rank(a) - rank(b));
}

function Events({ events, now, fallback }: { events: QrEvent[]; now: number; fallback: string }) {
  if (!events?.length) {
    if (!fallback) return null;
    return <p className="qr-next"><span className="qr-next-k">다음</span>{fallback}</p>;
  }
  const ordered = sortEvents(events, now);
  const phaseWord: Record<QrEventPhase, string> = { past: '지나감', now: '지금', next: '예정' };
  return (
    <div className="qr-times">
      <p className="qr-block-h">다음</p>
      <ol>
        {ordered.map((e, i) => {
          const phase = eventPhase(e, now, events);
          return (
            <li key={`${e.label}-${i}`} data-phase={phase}>
              <i className="qr-time-dot" aria-hidden="true" />
              <span className="qr-time-when num">{e.at ? kst(e.at) : phaseWord[phase]}</span>
              <span className="qr-time-lab">{quantNames(e.label)}</span>
              <span className="qr-time-ph">{phaseWord[phase]}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** 일정은 접어 두고, 접힌 줄에 가장 가까운 다음 일정 하나만 보인다. */
function EventsFold({ events, now, fallback }: { events: QrEvent[]; now: number; fallback: string }) {
  if (!events?.length) return fallback ? <p className="qr-next"><span className="qr-next-k">다음</span>{fallback}</p> : null;
  const ordered = sortEvents(events, now);
  const nxt = ordered.find((e) => eventPhase(e, now, events) !== 'past') ?? ordered[ordered.length - 1]!;
  return (
    <details className="qr-more qr-fold">
      <summary>
        <span>일정 {events.length}개</span>
        <span className="qr-fold-hint num">다음 {nxt.at ? kst(nxt.at) : ''} {nxt.label}</span>
      </summary>
      <Events events={events} now={now} fallback="" />
    </details>
  );
}

/** 게임판이 이미 크게 보여 주는 숫자는 칸으로 다시 그리지 않는다. */
const GAME_DUP = /^(실현 손익|최종 손익|오늘 손익|승률|연승|매수 시간)$/;

function ResearchCard({ c, now }: { c: QrCard; now: number }) {
  return (
    <article className={`qr-card${c.game?.kind === 'live' ? ' qg-live' : c.game?.kind === 'done' ? ' qg-done' : ''}${c.game?.kind === 'strip' ? ' qr-strip' : ''}`} data-testid="quant-research-card" data-card={c.id}>
      <div className="qr-card-head">
        <h3>{quantNames(c.title)}</h3>
        {c.game?.kind === 'live' && <span className="qg-live-dot">LIVE</span>}
      </div>
      {(c.period || meta(c)) && (
        <p className="qr-sub">
          {c.period && <span className="qr-period">{c.period}</span>}
          {meta(c) && <span className="qr-meta">{meta(c)}</span>}
        </p>
      )}
      {c.conclusion && !['strip', 'accounts'].includes(c.game?.kind ?? '') && (
        <p className="qr-conclusion">
          {c.status && <span className={`qr-badge ${c.tone}`}>{c.status}</span>}
          {quantNames(c.conclusion)}
        </p>
      )}
      {c.game && <GameBoard g={c.game} />}
      {!(c.game && ['roadmap', 'lights', 'missions', 'strip', 'accounts'].includes(c.game.kind)) && <Metrics metrics={c.game ? c.metrics.filter((m) => !GAME_DUP.test(m.label)) : c.metrics} />}
      {(c.bars?.length > 0 || c.precision?.length > 0) && (
        <details className="qr-more qr-fold">
          <summary>표 · 막대 보기</summary>
          <Bars bars={c.bars} />
          <Precision rows={c.precision} title={c.precision_title} />
        </details>
      )}
      <EventsFold events={c.events} now={now} fallback={c.next} />
      {c.findings?.length > 0 && !['missions', 'roadmap'].includes(c.game?.kind ?? '') && (
        <details className="qr-more">
          <summary>자세히</summary>
          <ul className="qr-findings">{c.findings.map((f, i) => <li key={`${c.id}-${i}`}>{f}</li>)}</ul>
        </details>
      )}
    </article>
  );
}

export function QuantResearchCards({ v, now }: { v: QuantResearchView; now?: number }) {
  if (!v?.cards?.length) return null;
  const t = now ?? Date.now();
  return (
    <section className="qr-wrap" aria-label="연구 점검" data-testid="quant-research">
      <div className="qo-heading">
        <h2>QUANT 지금</h2>
      </div>
      {v.cards.map((c) => <ResearchCard key={c.id} c={c} now={t} />)}
    </section>
  );
}
